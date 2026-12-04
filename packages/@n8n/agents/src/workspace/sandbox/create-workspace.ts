import { DaytonaSandbox } from './daytona-sandbox';
import { N8nSandboxServiceSandbox } from './n8n-sandbox-sandbox';
import type {
	CreateSandboxOptions,
	SandboxConfig,
	SandboxFilesystem,
	SandboxInstance,
} from './types';
import type { BaseFilesystemOptions } from '../filesystem/base-filesystem';
import { DaytonaFilesystem } from '../filesystem/daytona-filesystem';
import { N8nSandboxFilesystem, type SandboxFileAccess } from '../filesystem/n8n-sandbox-filesystem';

export async function createSandbox(
	config: SandboxConfig,
	options: CreateSandboxOptions = {},
): Promise<SandboxInstance | undefined> {
	if (config.enabled && config.provider === 'substrate') {
		const { SubstrateSandbox } = await import('./substrate-sandbox.js');
		return new SubstrateSandbox(config, options.logger);
	}
	if (config.provider === 'substrate') return undefined;
	return await Promise.resolve(buildSandbox(config, options));
}

function buildSandbox(
	config: Exclude<SandboxConfig, { enabled: true; provider: 'substrate' }>,
	options: CreateSandboxOptions = {},
): SandboxInstance | undefined {
	if (!config.enabled) return undefined;

	const provider = config.provider;

	if (provider === 'daytona') {
		const mode = config.getAuthToken ? 'proxy' : 'direct';
		const logger = options.logger ?? config.logger;
		return new DaytonaSandbox({
			id: config.id,
			name: config.name,
			apiKey: config.getAuthToken ? undefined : config.daytonaApiKey,
			getAuthToken: config.getAuthToken,
			refreshSkewMs: config.refreshSkewMs,
			logger,
			apiUrl: config.daytonaApiUrl,
			labels: config.labels,
			...(config.egress !== undefined ? { networkBlockAll: config.egress === 'none' } : {}),
			...(config.ephemeral !== undefined ? { ephemeral: config.ephemeral } : {}),
			...(config.autoStopInterval !== undefined
				? { autoStopInterval: config.autoStopInterval }
				: {}),
			...(config.autoArchiveInterval !== undefined
				? { autoArchiveInterval: config.autoArchiveInterval }
				: {}),
			...(config.autoDeleteInterval !== undefined
				? { autoDeleteInterval: config.autoDeleteInterval }
				: {}),
			...(config.image ? { image: config.image } : {}),
			...(config.snapshot ? { snapshot: config.snapshot } : {}),
			language: 'typescript',
			timeout: config.timeout ?? 300_000,
			createTimeoutSeconds: config.createTimeoutSeconds ?? 300,
			...(config.quickStart ? { quickStart: true } : {}),
			errorReporter: options.errorReporter,
			createStrategyMode: mode,
		});
	}

	if (provider === 'n8n-sandbox') {
		return new N8nSandboxServiceSandbox({
			id: config.id,
			egress: config.egress,
			...(config.ephemeral !== undefined ? { ephemeral: config.ephemeral } : {}),
			apiKey: config.apiKey,
			serviceUrl: config.serviceUrl,
			timeout: config.timeout ?? 300_000,
		});
	}

	const exhaustiveProvider: never = provider;
	throw new Error(`Unsupported sandbox provider: ${String(exhaustiveProvider)}`);
}

export function createFilesystem(sandbox: undefined, options?: BaseFilesystemOptions): undefined;
export function createFilesystem(
	sandbox: SandboxInstance,
	options?: BaseFilesystemOptions,
): SandboxFilesystem;
export function createFilesystem(
	sandbox: SandboxInstance | undefined,
	options?: BaseFilesystemOptions,
): SandboxFilesystem | undefined {
	if (!sandbox) return undefined;

	if (sandbox instanceof N8nSandboxServiceSandbox || isDaemonSandbox(sandbox)) {
		return new N8nSandboxFilesystem(sandbox, options);
	}

	if (sandbox instanceof DaytonaSandbox) {
		return new DaytonaFilesystem(sandbox, options);
	}

	throw new Error(`Unsupported sandbox instance: ${sandbox.name}`);
}

function isDaemonSandbox(
	sandbox: SandboxInstance,
): sandbox is SandboxInstance & SandboxFileAccess<'substrate'> {
	return (
		sandbox.provider === 'substrate' &&
		'withClient' in sandbox &&
		typeof sandbox.withClient === 'function'
	);
}
