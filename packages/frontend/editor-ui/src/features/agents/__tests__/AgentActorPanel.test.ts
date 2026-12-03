import { mount } from '@vue/test-utils';
import { N8nSelect } from '@n8n/design-system';
import { nextTick } from 'vue';
import { describe, it, expect, vi } from 'vitest';
import AgentActorPanel from '../components/AgentActorPanel.vue';

vi.mock('@n8n/i18n', () => ({ useI18n: () => ({ baseText: (key: string) => key }) }));

describe('AgentActorPanel', () => {
	it('edits a saved template, rejects URLs, and applies normalized destinations or offline mode', async () => {
		const wrapper = mount(AgentActorPanel, {
			props: {
				config: { name: 'Agent', config: { sandboxProfile: 'research', maxIterations: 12 } },
				disabled: false,
				profiles: [
					{
						id: 'research',
						label: 'Research',
						template: 'news',
						legacyTlsHosts: ['en.wikipedia.org'],
					},
					{ id: 'render', label: 'Renderer', template: 'ffmpeg-v1' },
				],
			},
			global: {
				stubs: {
					AgentPanel: { template: '<section><slot /></section>' },
					N8nButton: {
						template: '<button :disabled="disabled"><slot /></button>',
						props: ['disabled'],
					},
					N8nText: { template: '<span><slot /></span>' },
					N8nInputLabel: { template: '<label><slot /></label>' },
					N8nSelect: {
						props: ['modelValue'],
						emits: ['update:modelValue'],
						template: `<select :value="modelValue" @change="$emit('update:modelValue',$event.target.value)"><slot /></select>`,
					},
					N8nOption: {
						props: ['value', 'label'],
						template: '<option :value="value">{{label}}</option>',
					},
					N8nInput: {
						props: ['modelValue'],
						emits: ['update:modelValue'],
						template: `<textarea :value="modelValue" @input="$emit('update:modelValue',$event.target.value)" />`,
					},
				},
			},
		});
		const click = async (name: string) =>
			await wrapper.get(`[data-testid="agent-actor-${name}"]`).trigger('click');
		await click('edit');
		const egressInput = () => wrapper.get('textarea');
		const field = egressInput();
		expect(field.element.value).toBe('en.wikipedia.org');
		await field.setValue('https://example.com');
		expect(wrapper.get('[role="alert"]').exists()).toBe(true);
		expect(wrapper.get('[data-testid="agent-actor-apply"]').attributes('disabled')).toBeDefined();
		await field.setValue('^(en|fr)\\.wikipedia\\.org$\nB.example, b.example');
		expect(wrapper.get('[data-testid="agent-actor-egress-preview"]').text()).toContain(
			'b.example, en.wikipedia.org, fr.wikipedia.org',
		);
		await click('apply');
		expect(wrapper.emitted('update:config')?.at(-1)).toEqual([
			{
				config: {
					maxIterations: 12,
					sandboxProfile: {
						id: 'research',
						tlsHosts: ['^(en|fr)\\.wikipedia\\.org$', 'b.example'],
					},
				},
			},
		]);
		await nextTick();
		await click('edit');
		await egressInput().setValue('*');
		wrapper.getComponent(N8nSelect).vm.$emit('update:modelValue', 'render');
		await nextTick();
		expect(egressInput().element.value).toBe('*');
		await click('apply');
		expect(wrapper.emitted('update:config')?.at(-1)).toEqual([
			{ config: { maxIterations: 12, sandboxProfile: { id: 'render', tlsHosts: ['*'] } } },
		]);
		await click('edit');
		await egressInput().setValue('');
		await click('apply');
		expect(wrapper.emitted('update:config')?.at(-1)).toEqual([
			{ config: { maxIterations: 12, sandboxProfile: { id: 'research', tlsHosts: [] } } },
		]);
	});
});
