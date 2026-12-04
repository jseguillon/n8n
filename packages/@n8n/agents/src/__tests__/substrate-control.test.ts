import {
	credentials,
	Server,
	ServerCredentials,
	status,
	type handleUnaryCall,
} from '@grpc/grpc-js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import protobuf from 'protobufjs';

import { SubstrateControl } from '../workspace/sandbox/substrate-control';

// Test the wire requests against a loopback Control service. No cluster or mounted identity needed.
const wire = protobuf.parse(`syntax = "proto3";
message Ref { string atespace=1; string name=2; }
message Ports { Empty all=1; repeated int32 numbers=2; } message Empty {}
message Destination { repeated string hostnames=1; Ports ports=2; }
message Rule { Destination http=1; Destination tls_passthrough=3; }
message Policy { Ref metadata=1; repeated Rule rules=2; }
message CreatePolicy { Ref actor=1; Policy egress_policy=2; }`).root;
const publicRules = [
	{ http: { hostnames: ['*'], ports: { numbers: [80] } } },
	{ tlsPassthrough: { hostnames: ['*'], ports: { all: {} } } },
];

describe('Substrate Control wire protocol', () => {
	const methods = [
		'GetActorTemplate',
		'CreateActor',
		'CreateActorEgressPolicy',
		'GetActorEgressPolicy',
		'ResumeActor',
	];
	let server: Server, directory: string, control: SubstrateControl;
	const calls: string[] = [];
	let fidelity: number, policyExists: boolean, policyRequest: object | undefined;
	beforeEach(async () => {
		calls.length = 0;
		fidelity = 1;
		policyExists = false;
		policyRequest = undefined;
		server = new Server();
		const passthrough = (bytes: Buffer) => bytes;
		server.addService(
			Object.fromEntries(
				methods.map((name) => [
					name,
					{
						path: `/substrate.ateapi.v1.Control/${name}`,
						requestStream: false,
						responseStream: false,
						requestSerialize: passthrough,
						requestDeserialize: passthrough,
						responseSerialize: passthrough,
						responseDeserialize: passthrough,
					},
				]),
			),
			Object.fromEntries(
				methods.map((name) => {
					const handler: handleUnaryCall<Buffer, Buffer> = (call, done) => {
						calls.push(name);
						if (name === 'GetActorTemplate')
							return done(null, Buffer.from([0x2a, 2, 0x10, fidelity]));
						if (name === 'CreateActorEgressPolicy') {
							const type = wire.lookupType('CreatePolicy');
							policyRequest = type.toObject(type.decode(call.request));
							if (policyExists)
								return done({ code: status.ALREADY_EXISTS, message: 'existing policy' });
						}
						if (name === 'GetActorEgressPolicy') {
							const type = wire.lookupType('Policy');
							return done(
								null,
								Buffer.from(type.encode(type.fromObject({ rules: publicRules })).finish()),
							);
						}
						return done(null, Buffer.alloc(0));
					};
					return [name, handler];
				}),
			),
		);
		const port = await new Promise<number>((resolve, reject) =>
			server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, bound) =>
				error ? reject(error) : resolve(bound),
			),
		);
		vi.spyOn(credentials, 'createSsl').mockReturnValue(credentials.createInsecure());
		directory = await mkdtemp(join(tmpdir(), 'substrate-control-'));
		const file = join(directory, 'fixture');
		await writeFile(file, 'test');
		control = new SubstrateControl(
			{
				endpoint: `127.0.0.1:${port}`,
				serverName: 'localhost',
				template: 'runtime',
				atespace: 'space',
				caFile: file,
				tokenFile: file,
				router: 'https://router.example.test',
				bundleFile: file,
			},
			'workspace',
			2000,
		);
	});
	afterEach(async () => {
		server.forceShutdown();
		vi.restoreAllMocks();
		await rm(directory, { force: true, recursive: true });
	});
	it.each([false, true])(
		'installs the Actor policy before resume (public=%s)',
		async (publicWeb) => {
			await control.start(publicWeb);
			expect(policyRequest).toEqual({
				actor: { atespace: 'space', name: 'workspace' },
				egressPolicy: {
					metadata: { atespace: 'space', name: 'default' },
					...(publicWeb && { rules: publicRules }), // Empty repeated fields have no wire bytes.
				},
			});
			expect(calls).toEqual([
				'GetActorTemplate',
				'CreateActor',
				'CreateActorEgressPolicy',
				'ResumeActor',
			]);
		},
	);
	it('refuses a memory-fidelity template before creating an Actor', async () => {
		fidelity = 3;
		await expect(control.start(true)).rejects.toThrow('volumes-only');
		expect(calls).toEqual(['GetActorTemplate']);
	});
	it('does not resume a public Actor for an offline workspace', async () => {
		policyExists = true;
		await expect(control.start(false)).rejects.toThrow('different egress policy');
		expect(calls.at(-1)).toBe('GetActorEgressPolicy');
		expect(calls).not.toContain('ResumeActor');
	});
});
