export type SubstrateConnection = ReturnType<typeof substrateConnection>;

/** Read configuration only. Mounted credentials are read when the transport connects. */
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
	const router = URL.parse(required('ROUTER_URL'));
	if (
		!router ||
		router.protocol !== 'https:' ||
		router.username ||
		router.password ||
		router.search ||
		router.hash
	)
		throw new Error('Use an HTTPS Substrate router URL without credentials, query or fragment');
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

export function getSubstrateConfigurationIssue(): string | null {
	try {
		substrateConnection();
		return null;
	} catch (error) {
		return error instanceof Error ? error.message : 'Invalid Substrate configuration';
	}
}
