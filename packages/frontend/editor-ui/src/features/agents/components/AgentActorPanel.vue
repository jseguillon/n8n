<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { workspaceEgressRulesSchema, type AgentJsonConfig } from '@n8n/api-types';
import {
	N8nButton,
	N8nInput,
	N8nInputLabel,
	N8nSelect,
	N8nOption,
	N8nText,
} from '@n8n/design-system';
import { useI18n } from '@n8n/i18n';
import AgentPanel from './AgentPanel.vue';

const props = defineProps<{
	config: AgentJsonConfig | null;
	disabled: boolean;
	profiles: Array<{
		id: string;
		label: string;
		template: string;
		legacyTlsHosts?: string[];
	}>;
}>();
const emit = defineEmits<{ 'update:config': [changes: Partial<AgentJsonConfig>] }>();
const i18n = useI18n();
const fieldId = useId();
const editing = ref(false);
const defaultId = '_instance';
const draftId = ref(defaultId);
const csv = ref('');
const saved = computed(() => props.config?.config?.sandboxProfile);
const savedId = computed(() => (typeof saved.value === 'string' ? saved.value : saved.value?.id));
const profile = computed(() => props.profiles.find((p) => p.id === draftId.value));
const savedProfile = computed(() => props.profiles.find((p) => p.id === savedId.value));
const savedHosts = computed(() =>
	typeof saved.value === 'object'
		? saved.value.tlsHosts
		: (savedProfile.value?.legacyTlsHosts ?? []),
);
const parsed = computed(() =>
	workspaceEgressRulesSchema.safeParse(csv.value.trim() ? csv.value.trim().split(/,|\r?\n/) : []),
);
function describeHosts(hosts: string[]) {
	return hosts.join(', ') || i18n.baseText('agents.builder.advanced.sandboxProfile.offline');
}
const summary = computed(() =>
	savedProfile.value
		? i18n.baseText('agents.builder.advanced.sandboxProfile.details', {
				interpolate: {
					template: savedProfile.value.template,
					hosts: describeHosts(savedHosts.value),
				},
			})
		: i18n.baseText('agents.builder.advanced.sandboxProfile.unavailable'),
);
const issue = computed(() => {
	if (draftId.value === defaultId) return '';
	if (!profile.value) return i18n.baseText('agents.builder.advanced.sandboxProfile.unavailable');
	if (!parsed.value.success) return i18n.baseText('agents.builder.actor.invalid');
	return '';
});
function openEditor() {
	draftId.value = savedId.value ?? defaultId;
	csv.value = savedHosts.value.join('\n');
	editing.value = true;
}
function changeTemplate(id: unknown) {
	if (typeof id !== 'string') return;
	draftId.value = id;
}
function apply() {
	if (props.disabled || issue.value) return;
	const config = { ...props.config?.config };
	if (draftId.value === defaultId) delete config.sandboxProfile;
	else if (profile.value && parsed.value.success)
		config.sandboxProfile = { id: profile.value.id, tlsHosts: parsed.value.data.patterns };
	else return;
	emit('update:config', { config });
	editing.value = false;
}
</script>

<template>
	<AgentPanel
		:header="i18n.baseText('agents.builder.actor.title')"
		:description="i18n.baseText('agents.builder.actor.description')"
		data-testid="agent-actor-panel"
	>
		<template v-if="!editing">
			<N8nText v-if="savedId" size="small">{{ summary }}</N8nText>
			<div>
				<N8nButton
					size="small"
					variant="outline"
					:disabled="disabled"
					data-testid="agent-actor-edit"
					@click="openEditor"
					>{{ i18n.baseText('agents.builder.actor.edit') }}</N8nButton
				>
			</div>
		</template>
		<template v-else>
			<N8nInputLabel
				:label="i18n.baseText('agents.builder.actor.template')"
				:input-name="`${fieldId}-template`"
			>
				<N8nSelect
					:id="`${fieldId}-template`"
					:model-value="draftId"
					:disabled="disabled"
					data-testid="agent-actor-template"
					@update:model-value="changeTemplate"
				>
					<N8nOption
						:value="defaultId"
						:label="i18n.baseText('agents.builder.advanced.sandboxProfile.default')"
					/>
					<N8nOption
						v-for="p in profiles"
						:key="p.id"
						:value="p.id"
						:label="`${p.template} · ${p.label}`"
					/>
				</N8nSelect>
			</N8nInputLabel>
			<template v-if="profile">
				<N8nInputLabel
					:label="i18n.baseText('agents.builder.actor.egress')"
					:input-name="`${fieldId}-hosts`"
					><N8nInput
						:id="`${fieldId}-hosts`"
						v-model="csv"
						type="textarea"
						:rows="3"
						:disabled="disabled"
						:placeholder="String.raw`^(en|fr)\.wikipedia\.org$`"
						data-testid="agent-actor-egress"
				/></N8nInputLabel>
				<N8nText size="small">{{ i18n.baseText('agents.builder.actor.hostHint') }}</N8nText>
				<N8nText
					v-if="!issue && parsed.success"
					size="small"
					data-testid="agent-actor-egress-preview"
					>{{ i18n.baseText('agents.builder.actor.effective') }}
					{{ describeHosts(parsed.data.hosts) }}</N8nText
				>
			</template>
			<N8nText v-if="issue" size="small" color="danger" role="alert">{{ issue }}</N8nText>
			<div :class="$style.actions">
				<N8nButton
					size="small"
					variant="solid"
					:disabled="disabled || !!issue"
					data-testid="agent-actor-apply"
					@click="apply"
					>{{ i18n.baseText('agents.builder.actor.apply') }}</N8nButton
				><N8nButton size="small" variant="ghost" @click="editing = false">{{
					i18n.baseText('generic.cancel')
				}}</N8nButton>
			</div>
		</template>
	</AgentPanel>
</template>

<style module lang="scss">
.actions {
	display: flex;
	gap: var(--spacing--2xs);
}
</style>
