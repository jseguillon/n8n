import { Client, credentials, Metadata, status } from '@grpc/grpc-js';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import protobuf from 'protobufjs';

// Subset of the Substrate v1 Control API. Only the operator configures destinations and identity.
const schema = protobuf.parse(`syntax = "proto3";
message Ref { string atespace=1; string name=2; }
message Actor { Ref metadata=1; Ref actor_template=2; }
message Template { Snapshot snapshot_config=5; }
message Snapshot { int32 preferred_fidelity=2; }
message GetActorTemplateRequest { Ref actor_template=1; }
message CreateActorRequest { Actor actor=1; }
message GetActorRequest { Ref actor=1; }
message ResumeActorRequest { Ref actor=1; }
message SuspendActorRequest { Ref actor=1; Options options=2; }
message Options { int32 mode=1; }
message Policy { Ref metadata=1; repeated Rule rules=2; }
message Rule { Destination http=1; Destination tls_passthrough=3; }
message Destination { repeated string hostnames=1; Ports ports=2; }
message Ports { Empty all=1; repeated int32 numbers=2; }
message Empty {}
message CreateActorEgressPolicyRequest { Ref actor=1; Policy egress_policy=2; }
message GetActorEgressPolicyRequest { Ref actor=1; string name=2; }`).root;

export type SubstrateConnection = ReturnType<typeof substrateConnection>;
export function substrateConnection() {
	const required = (key: string) => {
		const value = process.env[`SUBSTRATE_${key}`]?.trim();
		if (!value) throw new Error(`Set SUBSTRATE_${key} for the Substrate sandbox`);
		return value;
	};
	if (
		process.env.EXECUTIONS_MODE === 'queue' ||
		process.env.N8N_MULTI_MAIN_SETUP_ENABLED === 'true'
	)
		throw new Error('Substrate requires regular execution on a single n8n main');
	const router = new URL(required('ROUTER_URL'));
	if (
		router.protocol !== 'https:' ||
		router.username ||
		router.password ||
		router.search ||
		router.hash
	)
		throw new Error('Use an HTTPS Substrate router URL');
	return {
		endpoint: required('API_ENDPOINT'),
		router: router.href,
		atespace: required('ATESPACE'),
		template: required('ACTOR_TEMPLATE'),
		caFile: required('CA_FILE'),
		tokenFile: required('TOKEN_FILE'),
		bundleFile: required('ROUTER_CREDENTIAL_FILE'),
		serverName: required('SERVER_NAME'),
	};
}

export class SubstrateControl {
	constructor(
		private c: SubstrateConnection,
		private name: string,
		private timeout: number,
	) {}
	private async call(method: string, body: object, result?: string) {
		const [ca, token] = await Promise.all([
			readFile(this.c.caFile),
			readFile(this.c.tokenFile, 'utf8'),
		]);
		const client = new Client(this.c.endpoint, credentials.createSsl(ca), {
			'grpc.ssl_target_name_override': this.c.serverName,
			'grpc.default_authority': this.c.serverName,
		});
		try {
			const meta = new Metadata();
			meta.set('authorization', `Bearer ${token.trim()}`);
			const input = schema.lookupType(`${method}Request`);
			return await new Promise<Record<string, unknown>>((resolve, reject) =>
				client.makeUnaryRequest(
					`/substrate.ateapi.v1.Control/${method}`,
					(value: object) => Buffer.from(input.encode(input.fromObject(value)).finish()),
					(bytes) =>
						result
							? schema.lookupType(result).toObject(schema.lookupType(result).decode(bytes))
							: {},
					body,
					meta,
					{ deadline: Date.now() + this.timeout },
					(error, value) => (error ? reject(error) : resolve(value ?? {})),
				),
			);
		} finally {
			client.close();
		}
	}
	private async create(method: string, body: object) {
		try {
			await this.call(method, body);
			return true;
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === status.ALREADY_EXISTS))
				throw error;
			return false;
		}
	}
	async start(publicWeb: boolean) {
		const actor = { atespace: this.c.atespace, name: this.name };
		const template = { atespace: this.c.atespace, name: this.c.template };
		const spec = await this.call('GetActorTemplate', { actorTemplate: template }, 'Template');
		if (!isDeepStrictEqual(spec.snapshotConfig, { preferredFidelity: 1 }))
			throw new Error('Substrate requires a volumes-only ActorTemplate');
		if (
			!(await this.create('CreateActor', { actor: { metadata: actor, actorTemplate: template } }))
		) {
			const existing = await this.call('GetActor', { actor }, 'Actor');
			if (!isDeepStrictEqual(existing.actorTemplate, template))
				throw new Error('Existing Actor uses a different template');
		}
		const rules = publicWeb
			? [
					{ http: { hostnames: ['*'], ports: { numbers: [80] } } },
					{ tlsPassthrough: { hostnames: ['*'], ports: { all: {} } } },
				]
			: [];
		if (
			!(await this.create('CreateActorEgressPolicy', {
				actor,
				egressPolicy: { metadata: { ...actor, name: 'default' }, rules },
			}))
		) {
			const existing = await this.call(
				'GetActorEgressPolicy',
				{ actor, name: 'default' },
				'Policy',
			);
			if (!isDeepStrictEqual(existing.rules ?? [], rules))
				throw new Error('Existing Actor has a different egress policy');
		}
		await this.call('ResumeActor', { actor });
	}
	async suspend() {
		await this.call('SuspendActor', {
			actor: { atespace: this.c.atespace, name: this.name },
			options: { mode: 2 },
		});
	}
}
