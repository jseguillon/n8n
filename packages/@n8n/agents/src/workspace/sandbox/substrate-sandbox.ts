import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { SandboxServiceError, type SandboxClient } from '@n8n/sandbox-client';
import { z } from 'zod';

import { BaseSandbox } from './base-sandbox';
import type { Logger } from './logger';
import { toShellCommand } from './shell-command';
import { SubstrateControl, substrateConnection } from './substrate-control';
import { SubstrateIdle } from './substrate-idle';
import type { CommandResult, ExecuteCommandOptions, SubstrateSandboxConfig } from './types';

export type DaemonFiles = Pick<
	SandboxClient,
	| 'readFile'
	| 'writeFile'
	| 'writeFiles'
	| 'appendFile'
	| 'mkdir'
	| 'stat'
	| 'listFiles'
	| 'copyFile'
	| 'moveFile'
	| 'deleteFile'
>;
const idle = new SubstrateIdle();
const event = z.discriminatedUnion('type', [
	z.object({ type: z.literal('started') }),
	z.object({ type: z.literal('stdout'), data: z.string() }),
	z.object({ type: z.literal('stderr'), data: z.string() }),
	z.object({ type: z.literal('error'), error: z.string() }),
	z.object({
		type: z.literal('exit'),
		exit_code: z.number(),
		success: z.boolean(),
		execution_time_ms: z.number(),
		timed_out: z.boolean(),
		killed: z.boolean(),
	}),
]);
const fileType = z.enum(['file', 'directory']);
const entry = z.object({
	name: z.string(),
	size: z.number(),
	type: fileType,
	is_dir: z.boolean(),
	mod_time: z.string(),
});
const stat = z.object({
	name: z.string(),
	size: z.number(),
	type: fileType,
	path: z.string(),
	created_at: z.string(),
	modified_at: z.string(),
});

async function* chunks(response: IncomingMessage) {
	let bytes = 0;
	try {
		for await (const chunk of response) {
			const data: Buffer = chunk;
			bytes += data.length;
			if (bytes > 32 * 1024 * 1024) throw new Error('Substrate response exceeds 32 MiB');
			yield data;
		}
	} finally {
		response.destroy();
	}
}

export class SubstrateSandbox extends BaseSandbox {
	readonly name = 'SubstrateSandbox';
	readonly provider = 'substrate';
	readonly id: string;
	private readonly connection = substrateConnection();
	private readonly control: SubstrateControl;
	private readonly timeout: number;
	constructor(
		private config: SubstrateSandboxConfig,
		private logger?: Logger,
	) {
		super();
		this.id = `n8n-${config.id ?? randomUUID()}`;
		if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(this.id))
			throw new Error('Invalid Substrate Actor name');
		this.timeout = config.timeout ?? 300_000;
		this.control = new SubstrateControl(this.connection, this.id, this.timeout);
	}
	private async withActor<T>(operation: () => Promise<T>) {
		return await idle.run(
			this.id,
			async () => {
				await this.control.start(this.config.egress !== 'none');
				const res = await this.request('/healthz');
				res.resume();
			},
			async () => await this.control.suspend(),
			() => this.logger?.warn('Substrate Actor lifecycle request failed', { actorId: this.id }),
			operation,
		);
	}
	async start() {
		await this.withActor(async () => {});
	}
	async stop() {
		/* Remote suspension follows sandbox activity. */
	}
	async destroy() {
		/* The operator owns Actor retention. */
	}
	private async request(
		path: string,
		method = 'GET',
		query: Record<string, string> = {},
		body?: string | Uint8Array,
		signal = AbortSignal.timeout(this.timeout),
	) {
		const url = new URL(this.connection.router);
		url.pathname = url.pathname.replace(/\/$/, '') + path;
		url.search = new URLSearchParams(query).toString();
		const [ca, bundle] = await Promise.all([
			readFile(this.connection.caFile),
			readFile(this.connection.bundleFile),
		]);
		return await new Promise<IncomingMessage>((resolve, reject) => {
			const req = request(
				url,
				{
					method,
					signal,
					agent: false,
					ca,
					cert: bundle,
					key: bundle,
					headers: {
						'ate-target-actor': `${this.connection.atespace}/${this.id}`,
						'content-type': 'application/octet-stream',
					},
				},
				(res) => {
					if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) resolve(res);
					else {
						res.resume();
						reject(
							new SandboxServiceError(
								`Actor router returned ${res.statusCode}`,
								res.statusCode ?? 0,
							),
						);
					}
				},
			);
			req.once('error', reject);
			req.end(body);
		});
	}
	override async executeCommand(
		command: string,
		args: string[] = [],
		options: ExecuteCommandOptions = {},
	): Promise<CommandResult> {
		return await this.withActor(async () => await this.runCommand(command, args, options));
	}

	private async runCommand(
		command: string,
		args: string[],
		options: ExecuteCommandOptions,
	): Promise<CommandResult> {
		const execId = randomUUID();
		const timeout = options.timeout ?? this.timeout;
		const signal = AbortSignal.any([
			AbortSignal.timeout(timeout + 30_000),
			...(options.abortSignal ? [options.abortSignal] : []),
		]);
		try {
			const res = await this.request(
				'/executions',
				'POST',
				{},
				JSON.stringify({
					command: toShellCommand(command, args),
					workdir: options.cwd,
					env: options.env,
					exec_id: execId,
					timeout_ms: timeout,
				}),
				signal,
			);
			let stdout = '',
				stderr = '',
				pending = '';
			const decoder = new TextDecoder();
			for await (const chunk of chunks(res)) {
				pending += decoder.decode(chunk, { stream: true });
				let index;
				while ((index = pending.indexOf('\n')) !== -1) {
					const line = pending.slice(0, index);
					pending = pending.slice(index + 1);
					if (!line.trim()) continue;
					const e = event.parse(JSON.parse(line));
					switch (e.type) {
						case 'stdout':
							stdout += e.data;
							options.onStdout?.(e.data);
							break;
						case 'stderr':
							stderr += e.data;
							options.onStderr?.(e.data);
							break;
						case 'error':
							throw new Error(e.error);
						case 'exit':
							return {
								stdout,
								stderr,
								command,
								args,
								exitCode: e.exit_code,
								success: e.success,
								executionTimeMs: e.execution_time_ms,
								timedOut: e.timed_out,
								killed: e.killed,
							};
					}
				}
			}
			throw new Error('Actor execution stream ended before exit');
		} finally {
			if (signal.aborted)
				await this.request(
					`/executions/${execId}`,
					'DELETE',
					{},
					undefined,
					AbortSignal.timeout(5000),
				)
					.then((r) => r.resume())
					.catch(() => undefined);
		}
	}
	async withClient<T>(
		op: (client: DaemonFiles, id: string) => Promise<T>,
		options: { abortSignal?: AbortSignal },
	) {
		const signal = AbortSignal.any([
			AbortSignal.timeout(this.timeout),
			...(options.abortSignal ? [options.abortSignal] : []),
		]);
		const send = async (
			path: string,
			method: string,
			query: Record<string, string>,
			body?: string | Uint8Array,
		) => {
			const res = await this.request(path, method, query, body, signal);
			const buffers = [];
			for await (const chunk of chunks(res)) buffers.push(chunk);
			return Buffer.concat(buffers);
		};
		const client: DaemonFiles = {
			readFile: async (_, path) => await send('/files/content', 'GET', { path }),
			writeFile: async (_, path, content, overwrite = true) => {
				await send('/files', 'PUT', { path, overwrite: String(overwrite) }, content);
			},
			writeFiles: async (id, files) => {
				for (const f of files) await client.writeFile(id, f.path, f.content);
			},
			appendFile: async (_, path, content) => {
				await send('/files', 'POST', { path }, content);
			},
			mkdir: async (_, path, recursive = false) => {
				await send('/mkdir', 'POST', { path, recursive: String(recursive) });
			},
			deleteFile: async (_, path, o) => {
				await send('/files', 'DELETE', {
					path,
					recursive: String(!!o?.recursive),
					force: String(!!o?.force),
				});
			},
			copyFile: async (_, o) => {
				await send('/files/copy', 'POST', {}, JSON.stringify(o));
			},
			moveFile: async (_, o) => {
				await send('/files/move', 'POST', {}, JSON.stringify(o));
			},
			stat: async (_, path) => {
				const s = stat.parse(JSON.parse((await send('/stat', 'GET', { path })).toString()));
				return { ...s, createdAt: s.created_at, modifiedAt: s.modified_at };
			},
			listFiles: async (_, o) =>
				entry
					.array()
					.parse(JSON.parse((await send('/files', 'GET', { path: o?.path ?? '/' })).toString()))
					.map((s) => ({ ...s, isDir: s.is_dir, modTime: s.mod_time })),
		};
		return await this.withActor(async () => await op(client, this.id));
	}
}
