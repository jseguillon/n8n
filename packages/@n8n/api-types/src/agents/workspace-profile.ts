import { z } from 'zod';

export const workspaceProfileIdSchema = z
	.string()
	.max(63)
	.regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
const hostname = z
	.string()
	.trim()
	.toLowerCase()
	.max(253)
	.refine(
		(name) =>
			!/^\d+$/.test(name.split('.').at(-1) ?? '') &&
			name.split('.').every((part) => workspaceProfileIdSchema.safeParse(part).success),
	);
export const workspaceEgressSchema = z
	.array(hostname)
	.max(64)
	.transform((hosts) => [...new Set(hosts)].sort());

// Compile only whole-host expressions that ATE can represent exactly. Never run
// an author's regex in the browser or the server, or approximate it with a broader rule.
const maxHosts = 64;
function compilePattern(pattern: string): string[] | undefined {
	if (/\s/.test(pattern)) return undefined;
	if (pattern === '*' || pattern === '.*' || pattern === '^.*$') return ['*'];
	if (pattern.startsWith('*.'))
		return pattern.length <= 253 &&
			!/\s/.test(pattern) &&
			hostname.safeParse(pattern.slice(2)).success
			? [pattern]
			: undefined;
	if (!pattern.startsWith('^') || !pattern.endsWith('$'))
		return hostname.safeParse(pattern).success ? [pattern] : undefined;
	const labels = pattern.slice(1, -1).split('\\.');
	let names = [''];
	for (const [index, part] of labels.entries()) {
		let choices: string[];
		if (index === 0 && labels.length > 1 && (part === '[^.]+' || part === '[a-z0-9-]+'))
			choices = ['*'];
		else {
			const group = /^\((?:\?:)?([a-z0-9-]+(?:\|[a-z0-9-]+)+)\)$/.exec(part);
			choices = group ? [...new Set(group[1].split('|'))] : [part];
			if (!choices.every((choice) => workspaceProfileIdSchema.safeParse(choice).success))
				return undefined;
		}
		if (names.length * choices.length > maxHosts) return undefined;
		names = names.flatMap((name) => choices.map((choice) => (name ? `${name}.${choice}` : choice)));
	}
	return names.every(
		(name) => name.length <= 253 && hostname.safeParse(name.replace(/^\*\./, '')).success,
	)
		? names
		: undefined;
}

export const workspaceEgressRulesSchema = z
	.array(z.string().trim().toLowerCase().min(1).max(512))
	.max(maxHosts)
	.transform((entries, ctx) => {
		const patterns = [...new Set(entries)].sort();
		const hosts = new Set<string>();
		for (const pattern of patterns) {
			const compiled = compilePattern(pattern);
			if (!compiled) {
				ctx.addIssue({ code: 'custom', message: 'Unsupported hostname expression' });
				return z.NEVER;
			}
			for (const name of compiled) hosts.add(name);
			if (hosts.size > maxHosts) {
				ctx.addIssue({ code: 'custom', message: 'Too many egress hostnames' });
				return z.NEVER;
			}
		}
		return { patterns, hosts: hosts.has('*') ? ['*'] : [...hosts].sort() };
	});

// Older Agent versions store only the profile ID and use the operator's default hosts.
export const workspaceSelectionSchema = z.union([
	workspaceProfileIdSchema,
	z
		.object({
			id: workspaceProfileIdSchema,
			tlsHosts: workspaceEgressRulesSchema.transform((rules) => rules.patterns),
		})
		.strict(),
]);
export type WorkspaceSelection = z.infer<typeof workspaceSelectionSchema>;
