import { createHash } from 'node:crypto';
import {
	workspaceProfileIdSchema as label,
	workspaceEgressSchema,
	workspaceEgressRulesSchema,
	type WorkspaceSelection,
} from '@n8n/api-types';

import { OperationalError } from '@n8n/errors';
import { jsonParse } from 'n8n-workflow';
import { z } from 'zod';

const profiles = z
	.array(
		z
			.object({
				id: label,
				label: z.string().trim().min(1).max(100),
				template: label,
				actorTag: label.optional(),
				// Read the old catalog format so ID-only Agent versions keep their previous policy.
				tlsHosts: workspaceEgressSchema.optional(),
				allowCustomHosts: z.boolean().optional(),
				allowWildcardHosts: z.boolean().optional(),
			})
			.strict()
			.transform(({ id, label, template, actorTag, tlsHosts }) => ({
				id,
				label,
				template,
				actorTag,
				legacyTlsHosts: tlsHosts,
			})),
	)
	.max(64)
	.refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length);
export type WorkspaceProfile = ReturnType<typeof resolveWorkspaceProfile>;

export function readWorkspaceProfiles(raw: string) {
	const parsed = profiles.safeParse(jsonParse<unknown>(raw, { fallbackValue: null }));
	if (!parsed.success) throw new OperationalError('Invalid N8N_AGENTS_SUBSTRATE_PROFILES catalog');
	return parsed.data;
}

export function resolveWorkspaceProfile(raw: string, selection: WorkspaceSelection) {
	const id = typeof selection === 'string' ? selection : selection.id;
	const profile = readWorkspaceProfiles(raw).find((entry) => entry.id === id);
	if (!profile)
		throw new OperationalError('The selected Substrate workspace profile is unavailable');
	const { legacyTlsHosts, ...software } = profile;
	const tlsHosts =
		typeof selection === 'string'
			? (legacyTlsHosts ?? [])
			: workspaceEgressRulesSchema.parse(selection.tlsHosts).hosts;
	return { ...software, tlsHosts };
}

export function profileWorkspaceId(
	baseId: string,
	{ id, template, actorTag, tlsHosts }: WorkspaceProfile,
) {
	// Keep the parent identity for teardown. A change in software or policy starts a fresh Actor.
	const revision = createHash('sha256')
		.update(JSON.stringify([id, template, actorTag, tlsHosts]))
		.digest('hex')
		.slice(0, 20);
	return `${baseId}-${revision}`;
}
