import type {
	DaytonaSandboxConfig,
	SandboxProvider,
	WorkspaceFilesystem,
	WorkspaceSandbox,
} from '@n8n/agents/sandbox';
import type { Logger } from '@n8n/backend-common';
import type { PostHogClient } from '@n8n/backend-services';
import type { AgentsConfig } from '@n8n/config';
import { mock } from 'vitest-mock-extended';
import type { InstanceSettings } from 'n8n-core';

import type { SandboxSettingsService } from '../../../services/sandbox-settings.service';
import type { SubstrateActorLifecycleService } from '../../../services/substrate-actor-lifecycle.service';

import type { ProjectAgent } from '../entities/agent.entity';
import { hashAgentSandboxPrincipal } from '../agent-sandbox-principal';
import { AgentSandboxRuntimeService } from '../agent-sandbox-runtime.service';
import type { AgentRepository } from '../repositories/agent.repository';

const { createSandboxMock, createFilesystemMock } = vi.hoisted(() => ({
	createSandboxMock: vi.fn(),
	createFilesystemMock: vi.fn(),
}));

vi.mock('@n8n/agents/sandbox', async (importOriginal) => ({
	...(await importOriginal<typeof import('@n8n/agents/sandbox')>()),
	createSandbox: createSandboxMock,
	createFilesystem: createFilesystemMock,
}));

const instanceId = 'instance-1';
const projectId = 'project-1';
const agentId = 'agent-1';
const principalHash = hashAgentSandboxPrincipal({
	type: 'integration-thread',
	connectionId: 'connection/raw:id',
	platform: 'slack',
	platformThreadId: 'U/raw:123',
});
const otherPrincipalHash = hashAgentSandboxPrincipal({
	type: 'n8n-user',
	userId: 'user/123:raw',
});
const workspaceSandboxId = 'cd7bd5bf-d6c4-5a24-a100-43c5158ab50d';
const otherWorkspaceSandboxId = '4197eecc-3092-54b8-9196-a4fecccea156';
const knowledgeSandboxId = 'a54b9053-9f50-51e5-b971-e02942ff7b6b';

type TestWorkspaceSandbox = WorkspaceSandbox &
	Required<Pick<WorkspaceSandbox, '_start' | 'destroy' | 'deleteRemote' | 'executeCommand'>>;

function makeAgentRepository(): ReturnType<typeof mock<AgentRepository>> {
	const repository = mock<AgentRepository>();
	repository.findByIdAndProjectId.mockResolvedValue({
		id: agentId,
		projectId,
		activeVersionId: null,
	} as ProjectAgent);
	return repository;
}

function makeSandboxSettingsService(
	provider: SandboxProvider = 'daytona',
): ReturnType<typeof mock<SandboxSettingsService>> {
	const service = mock<SandboxSettingsService>();
	service.isAgentSandboxEnabled.mockReturnValue(true);
	service.getProvider.mockReturnValue(provider);
	service.resolveDaytonaSandboxConfig.mockImplementation(async (_projectId, options) => ({
		...options,
		daytonaApiUrl: 'https://daytona.example',
		daytonaApiKey: 'test-key',
	}));
	service.resolveN8nSandboxConfig.mockResolvedValue({
		serviceUrl: 'https://sandbox.example',
		apiKey: 'sandbox-key',
	});
	if (provider === 'substrate')
		service.getSubstrateConfig.mockResolvedValue({
			enabled: true,
			provider: 'substrate',
			connection: {
				endpoint: 'api.ate-system.svc:443',
				routerUrl: 'https://router.example',
				atespace: 'n8n',
				template: 'sandbox',
				tokenFile: '/run/secrets/token',
				caFile: '/run/secrets/ca.crt',
				serverName: 'api.ate-system.svc',
			},
		});
	return service;
}

function makeService({
	configOverrides = {},
	logger = mock<Logger>(),
	instanceSettings = mock<InstanceSettings>({ instanceId }),
	agentRepository = makeAgentRepository(),
	sandboxSettingsService = makeSandboxSettingsService(),
	postHogClient = mock<PostHogClient>({ getFeatureFlagForInstance: vi.fn(async () => true) }),
	substrateActorLifecycle = mock<SubstrateActorLifecycleService>({
		createOperationRecorder: vi.fn(() => async () => true),
	}),
}: {
	configOverrides?: Partial<AgentsConfig>;
	logger?: Logger;
	instanceSettings?: InstanceSettings;
	agentRepository?: AgentRepository;
	sandboxSettingsService?: SandboxSettingsService;
	postHogClient?: PostHogClient;
	substrateActorLifecycle?: SubstrateActorLifecycleService;
} = {}): AgentSandboxRuntimeService {
	return new AgentSandboxRuntimeService(
		{
			sandboxEnabled: true,
			sandboxImage: 'daytonaio/sandbox:0.5.0',
			sandboxSnapshot: '',
			sandboxTimeout: 300_000,
			sandboxEphemeral: false,
			sandboxWorkspaceAutoStopMinutes: 5,
			sandboxWorkspaceAutoDeleteMinutes: 24 * 60,
			sandboxKnowledgeAutoStopMinutes: 15,
			sandboxKnowledgeAutoDeleteMinutes: 7 * 24 * 60,
			...configOverrides,
		} as AgentsConfig,
		logger,
		instanceSettings,
		agentRepository,
		sandboxSettingsService,
		substrateActorLifecycle,
		postHogClient,
	);
}

function makeSandbox(
	provider: SandboxProvider = 'daytona',
	id = 'sandbox-id',
): ReturnType<typeof mock<TestWorkspaceSandbox>> {
	const sandbox = mock<TestWorkspaceSandbox>({
		id,
		name: provider === 'daytona' ? 'DaytonaSandbox' : 'N8nSandboxServiceSandbox',
		provider,
		status: 'pending',
	});
	sandbox._start.mockResolvedValue();
	sandbox.destroy.mockResolvedValue();
	return sandbox;
}

describe('AgentSandboxRuntimeService', () => {
	let sandbox: ReturnType<typeof mock<TestWorkspaceSandbox>>;

	beforeEach(() => {
		vi.clearAllMocks();
		sandbox = makeSandbox();
		createSandboxMock.mockResolvedValue(sandbox);
		createFilesystemMock.mockReturnValue(mock<WorkspaceFilesystem>());
	});

	it('creates and starts the deterministic direct-mode Daytona knowledge sandbox', async () => {
		const sandboxSettingsService = makeSandboxSettingsService();
		const service = makeService({
			configOverrides: {
				sandboxSnapshot: 'n8n/agent-knowledge:1.2.3',
				sandboxEphemeral: true,
			},
			sandboxSettingsService,
		});
		const expectedName = `agent-kb-${knowledgeSandboxId}`;

		await service.warmKnowledgeSandbox(projectId, agentId);

		expect(sandboxSettingsService.resolveDaytonaSandboxConfig).toHaveBeenCalledWith(projectId, {
			image: 'daytonaio/sandbox:0.5.0',
			snapshot: 'n8n/agent-knowledge:1.2.3',
		});
		expect(createSandboxMock).toHaveBeenCalledWith(
			expect.objectContaining({
				enabled: true,
				provider: 'daytona',
				id: expectedName,
				name: expectedName,
				daytonaApiUrl: 'https://daytona.example',
				daytonaApiKey: 'test-key',
				labels: {
					'n8n-agents-knowledgebase': 'true',
					'n8n-project-id': projectId,
					'n8n-agent-id': agentId,
					'n8n-agent-sandbox-kind': 'knowledge',
				},
				timeout: 300_000,
				createTimeoutSeconds: 300,
				image: 'daytonaio/sandbox:0.5.0',
				snapshot: 'n8n/agent-knowledge:1.2.3',
				ephemeral: true,
				autoStopInterval: 15,
				autoArchiveInterval: 60,
			}),
			expect.anything(),
		);
		expect(
			(createSandboxMock.mock.calls[0][0] as DaytonaSandboxConfig).autoDeleteInterval,
		).toBeUndefined();
		expect(sandbox._start).toHaveBeenCalled();
		expect(createFilesystemMock).toHaveBeenCalledWith(sandbox, undefined);
	});

	it('blocks Substrate workspaces and knowledge when the instance rollout is off', async () => {
		const settings = makeSandboxSettingsService('substrate');
		const service = makeService({
			sandboxSettingsService: settings,
			postHogClient: mock<PostHogClient>({ getFeatureFlagForInstance: vi.fn(async () => false) }),
		});
		await expect(
			service.acquireWorkspaceSandbox(projectId, agentId, principalHash),
		).rejects.toThrow('Not found');
		await expect(service.acquireKnowledgeSandbox(projectId, agentId)).rejects.toThrow('Not found');
		expect(settings.getSubstrateConfig).not.toHaveBeenCalled();
		expect(createSandboxMock).not.toHaveBeenCalled();
	});

	it('keeps profile Actors separate and replaces the instance template, seed and egress defaults', async () => {
		const settings = makeSandboxSettingsService('substrate');
		const base = await settings.getSubstrateConfig();
		settings.getSubstrateConfig.mockResolvedValue({
			...base,
			connection: {
				...base.connection,
				actorTag: 'default-seed',
				previousTemplates: ['old'],
				egressPolicyFile: '/instance-policy',
			},
		});
		const profile = { id: 'render', label: 'Renderer', template: 'ffmpeg-v1', tlsHosts: [] };
		const acquire = async (tlsHosts: string[], profileId = profile.id) => {
			const service = makeService({
				sandboxSettingsService: settings,
				configOverrides: { substrateProfiles: JSON.stringify([{ ...profile, tlsHosts }]) },
			});
			await service.acquireWorkspaceSandbox(projectId, agentId, principalHash, { profileId });
			return createSandboxMock.mock.lastCall?.[0];
		};
		const offline = await acquire([]);
		expect(offline.connection).toMatchObject({
			template: 'ffmpeg-v1',
			profileTlsHosts: [],
			previousTemplates: [],
			actorTag: undefined,
			egressPolicyFile: undefined,
		});
		expect(offline.id).toMatch(new RegExp(`^${workspaceSandboxId}-[a-f0-9]{20}$`));
		expect((await acquire([])).id).toBe(offline.id);
		expect((await acquire(['en.wikipedia.org'])).id).not.toBe(offline.id);
		await expect(acquire([], 'removed')).rejects.toThrow('unavailable');
	});

	it('constructs workspace sandboxes without booting them and passes the filesystem init hook', async () => {
		const service = makeService();
		const onFilesystemInit = vi.fn();

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash, {
			onFilesystemInit,
		});

		expect(sandbox._start).not.toHaveBeenCalled();
		expect(createFilesystemMock).toHaveBeenCalledWith(sandbox, { onInit: onFilesystemInit });

		await service.acquireKnowledgeSandbox(projectId, agentId);

		expect(sandbox._start).toHaveBeenCalledTimes(1);
	});

	it('single-flights concurrent knowledge acquisition for the same project and agent', async () => {
		let resolveCreation: (value: WorkspaceSandbox) => void;
		createSandboxMock.mockReturnValue(
			new Promise((resolve) => {
				resolveCreation = resolve;
			}),
		);
		const service = makeService();

		const first = service.warmKnowledgeSandbox(projectId, agentId);
		const second = service.warmKnowledgeSandbox(projectId, agentId);
		await vi.waitFor(() => expect(createSandboxMock).toHaveBeenCalledTimes(1));
		resolveCreation!(sandbox);
		await Promise.all([first, second]);
	});

	it('uses deterministic, isolated Daytona identities and labels', async () => {
		const service = makeService();

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		await service.acquireWorkspaceSandbox(projectId, agentId, otherPrincipalHash);
		await service.acquireKnowledgeSandbox(projectId, agentId);

		const configs = createSandboxMock.mock.calls.map(([config]) => config as DaytonaSandboxConfig);
		expect(configs.map(({ id, name }) => ({ id, name }))).toEqual([
			{
				id: `agent-ws-${workspaceSandboxId}`,
				name: `agent-ws-${workspaceSandboxId}`,
			},
			{
				id: `agent-ws-${otherWorkspaceSandboxId}`,
				name: `agent-ws-${otherWorkspaceSandboxId}`,
			},
			{
				id: `agent-kb-${knowledgeSandboxId}`,
				name: `agent-kb-${knowledgeSandboxId}`,
			},
		]);
		expect(configs[0].labels).toEqual({
			'n8n-project-id': projectId,
			'n8n-agent-id': agentId,
			'n8n-agent-sandbox-kind': 'workspace',
			'n8n-agent-principal-hash': principalHash,
		});
		expect(
			configs.map(({ ephemeral, autoStopInterval, autoArchiveInterval, autoDeleteInterval }) => [
				ephemeral,
				autoStopInterval,
				autoArchiveInterval,
				autoDeleteInterval,
			]),
		).toEqual([
			[false, 5, 60, 1_440],
			[false, 5, 60, 1_440],
			[false, 15, 60, 10_080],
		]);
	});

	it('single-flights the same workspace identity without coalescing different principals', async () => {
		const resolveCreations: Array<(value: WorkspaceSandbox) => void> = [];
		createSandboxMock.mockImplementation(
			async () =>
				await new Promise((resolve) => {
					resolveCreations.push(resolve);
				}),
		);
		const service = makeService();

		const first = service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		const duplicate = service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		const distinct = service.acquireWorkspaceSandbox(projectId, agentId, otherPrincipalHash);
		await vi.waitFor(() => expect(createSandboxMock).toHaveBeenCalledTimes(2));
		for (const resolveCreation of resolveCreations) resolveCreation(sandbox);
		await Promise.all([first, duplicate, distinct]);
	});

	it('uses distinct deterministic workspace and knowledge IDs for the n8n sandbox', async () => {
		const service = makeService({
			sandboxSettingsService: makeSandboxSettingsService('n8n-sandbox'),
		});

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		await service.acquireKnowledgeSandbox(projectId, agentId);

		expect(createSandboxMock.mock.calls.map(([config]) => config.id)).toEqual([
			workspaceSandboxId,
			knowledgeSandboxId,
		]);
		expect(createSandboxMock.mock.calls[1][0]).toEqual(
			expect.objectContaining({
				provider: 'n8n-sandbox',
				serviceUrl: 'https://sandbox.example',
				apiKey: 'sandbox-key',
			}),
		);
	});

	it('records persistent Substrate Actor activity with each sandbox policy', async () => {
		const recordOperation = vi.fn(async () => true);
		const substrateActorLifecycle = mock<SubstrateActorLifecycleService>({
			createOperationRecorder: vi.fn(() => recordOperation),
		});
		const service = makeService({
			sandboxSettingsService: makeSandboxSettingsService('substrate'),
			substrateActorLifecycle,
		});

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		const config = createSandboxMock.mock.calls[0][0];
		if (config.provider !== 'substrate') throw new Error('Expected Substrate config');
		await config.onOperation?.('n8n-workspace-actor', 'operation-1', 'started', 300_000);

		expect(recordOperation).toHaveBeenCalledWith(
			'n8n-workspace-actor',
			'operation-1',
			'started',
			300_000,
		);
		expect(substrateActorLifecycle.createOperationRecorder).toHaveBeenCalledWith(
			expect.objectContaining({ atespace: 'n8n', template: 'sandbox' }),
			{ autoStopMinutes: 5, autoDeleteMinutes: 24 * 60, ephemeral: false },
		);
	});

	it('marks the n8n sandbox knowledge sandbox ephemeral when configured, but never the workspace', async () => {
		const service = makeService({
			configOverrides: { sandboxEphemeral: true },
			sandboxSettingsService: makeSandboxSettingsService('n8n-sandbox'),
		});

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		await service.acquireKnowledgeSandbox(projectId, agentId);

		expect(createSandboxMock.mock.calls.map(([config]) => config.ephemeral)).toEqual([false, true]);
	});

	it('uses the idle lifecycle settings for ephemeral Substrate knowledge Actors', async () => {
		const substrateActorLifecycle = mock<SubstrateActorLifecycleService>({
			createOperationRecorder: vi.fn(() => async () => true),
		});
		const service = makeService({
			configOverrides: { sandboxEphemeral: true },
			sandboxSettingsService: makeSandboxSettingsService('substrate'),
			substrateActorLifecycle,
		});

		await service.acquireWorkspaceSandbox(projectId, agentId, principalHash);
		await service.acquireKnowledgeSandbox(projectId, agentId);

		expect(createSandboxMock.mock.calls.map(([config]) => config.ephemeral)).toEqual([false, true]);
		expect(createSandboxMock.mock.calls[1][0]).toEqual(
			expect.objectContaining({
				ephemeral: true,
				onOperation: expect.any(Function),
			}),
		);
		expect(substrateActorLifecycle.createOperationRecorder).toHaveBeenCalledWith(
			expect.objectContaining({ atespace: 'n8n', template: 'sandbox' }),
			{ autoStopMinutes: 15, autoDeleteMinutes: -1, ephemeral: true },
		);
	});

	it('reports how to configure a missing n8n sandbox service URL', async () => {
		const settingsService = makeSandboxSettingsService('n8n-sandbox');
		settingsService.resolveN8nSandboxConfig.mockResolvedValue({});
		const service = makeService({ sandboxSettingsService: settingsService });

		await expect(service.warmKnowledgeSandbox(projectId, agentId)).rejects.toThrow(
			/N8N_SANDBOX_SERVICE_URL/,
		);
		expect(createSandboxMock).not.toHaveBeenCalled();
	});

	it('surfaces a snapshot failure without falling back to an image', async () => {
		createSandboxMock.mockRejectedValueOnce(new Error('snapshot missing'));
		const sandboxSettingsService = makeSandboxSettingsService();
		sandboxSettingsService.resolveDaytonaSandboxConfig.mockResolvedValue({
			daytonaApiUrl: 'https://sandbox-proxy.example',
			snapshot: 'n8n/agent-knowledge:missing',
		});
		const service = makeService({
			sandboxSettingsService,
		});

		await expect(service.warmKnowledgeSandbox(projectId, agentId)).rejects.toThrow(
			'snapshot missing',
		);
		const config = createSandboxMock.mock.calls[0][0] as DaytonaSandboxConfig;
		expect(config.snapshot).toBe('n8n/agent-knowledge:missing');
		expect(config.image).toBeUndefined();
	});

	it('best-effort destroys workspace and knowledge sandboxes by only their exact identities', async () => {
		const destroyed: Array<[SandboxProvider, string]> = [];
		createSandboxMock.mockImplementation(async (config) => {
			const target = makeSandbox(config.provider, config.id);
			// Teardown must delete by identity even though these instances never started.
			target.deleteRemote.mockImplementation(async () => {
				destroyed.push([config.provider, config.id]);
				if (config.id === `agent-kb-${knowledgeSandboxId}`) {
					throw new Error('remote unavailable');
				}
			});
			return target;
		});
		const service = makeService({
			sandboxSettingsService: makeSandboxSettingsService('n8n-sandbox'),
		});

		await service.destroyWorkspaceSandbox(projectId, agentId, principalHash);
		await service.destroyKnowledgeSandbox(projectId, agentId);

		expect(destroyed).toEqual([
			['daytona', `agent-ws-${workspaceSandboxId}`],
			['n8n-sandbox', workspaceSandboxId],
			['daytona', `agent-kb-${knowledgeSandboxId}`],
			['n8n-sandbox', knowledgeSandboxId],
		]);
	});

	it('also deletes the exact Substrate identity when a connection remains after a provider switch', async () => {
		const settings = makeSandboxSettingsService('substrate');
		settings.getSubstrateConfigForCleanup.mockResolvedValue(await settings.getSubstrateConfig());
		settings.getProvider.mockReturnValue('n8n-sandbox');
		const deleted: Array<[SandboxProvider, string]> = [];
		createSandboxMock.mockImplementation(async (config) => {
			const target = makeSandbox(config.provider, config.id);
			target.deleteRemote.mockImplementation(async () => {
				deleted.push([config.provider, config.id]);
			});
			return target;
		});
		await makeService({ sandboxSettingsService: settings }).destroyKnowledgeSandbox(
			projectId,
			agentId,
		);
		expect(deleted).toEqual([
			['daytona', `agent-kb-${knowledgeSandboxId}`],
			['n8n-sandbox', knowledgeSandboxId],
			['substrate', knowledgeSandboxId],
		]);
	});
});
