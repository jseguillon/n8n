import {
	readWorkspaceProfiles,
	profileWorkspaceId,
	resolveWorkspaceProfile,
} from '../substrate-workspace-profiles';

const profile = {
	id: 'news',
	label: 'Wikipedia',
	template: 'research',
	tlsHosts: ['en.wikipedia.org'],
};
describe('Substrate workspace profiles', () => {
	it('compiles a list of expressions into native rules without changing their meaning', () => {
		const raw = JSON.stringify([
			{ id: profile.id, label: profile.label, template: profile.template },
		]);
		const resolve = (...tlsHosts: string[]) =>
			resolveWorkspaceProfile(raw, { id: profile.id, tlsHosts }).tlsHosts;
		expect(
			resolve(String.raw`^(en|fr)\.wikipedia\.org$`, String.raw`^[^.]+\.wikimedia\.org$`),
		).toEqual(['*.wikimedia.org', 'en.wikipedia.org', 'fr.wikipedia.org']);
		expect(resolve('^.*$')).toEqual(['*']);
		for (const invalid of [
			String.raw`^.*\.wikipedia\.org$`,
			'^en.wikipedia.org$',
			'^api[0-9]+$',
			'^(a|b|c|d|e)\\.(a|b|c|d|e)\\.(a|b|c|d|e)$',
		])
			expect(() => resolve(invalid)).toThrow();
	});
	it('gives workspaces on the same template different identities for different Actor policies', () => {
		const select = (tlsHosts: string[]) => ({ id: profile.id, tlsHosts });
		const raw = JSON.stringify([
			{ ...profile, allowCustomHosts: false, allowWildcardHosts: false },
		]);
		const offline = resolveWorkspaceProfile(raw, select([]));
		const online = resolveWorkspaceProfile(raw, select(['*']));
		expect(online.template).toBe(offline.template);
		expect(online.tlsHosts).toEqual(['*']);
		expect(offline.tlsHosts).toEqual([]);
		expect(profileWorkspaceId('base', offline)).not.toBe(profileWorkspaceId('base', online));
		expect(resolveWorkspaceProfile(raw, profile.id).tlsHosts).toEqual(profile.tlsHosts);
	});
	it('accepts normalized author-specified hosts without template flags', () => {
		const raw = JSON.stringify([profile]);
		expect(
			resolveWorkspaceProfile(raw, {
				id: profile.id,
				tlsHosts: ['B.example', 'a.example', 'b.example'],
			}).tlsHosts,
		).toEqual(['a.example', 'b.example']);
		expect(
			resolveWorkspaceProfile(raw, { id: profile.id, tlsHosts: ['*.example'] }).tlsHosts,
		).toEqual(['*.example']);
	});
	it.each([
		[profile, profile],
		[{ ...profile, tokenFile: '/not-allowed' }],
		[{ ...profile, tlsHosts: ['*'] }],
		[{ ...profile, tlsHosts: ['https://en.wikipedia.org'] }],
		[{ ...profile, tlsHosts: ['127.0.0.1'] }],
	])('rejects invalid catalog entries', (...entries) => {
		expect(() => readWorkspaceProfiles(JSON.stringify(entries))).toThrow(
			'Invalid N8N_AGENTS_SUBSTRATE_PROFILES',
		);
	});
	it('retains workspace identity for cosmetic edits and changes it for a different template or seed', () => {
		const id = (entry: object) =>
			profileWorkspaceId('workspace', resolveWorkspaceProfile(JSON.stringify([entry]), profile.id));
		expect(
			id({ ...profile, label: 'Renamed', tlsHosts: [...profile.tlsHosts, ...profile.tlsHosts] }),
		).toBe(id(profile));
		expect(id({ ...profile, template: 'research-v2' })).not.toBe(id(profile));
		expect(id({ ...profile, actorTag: 'new-software' })).not.toBe(id(profile));
	});
});
