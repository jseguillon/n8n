import { createDeferredPromise } from '@n8n/utils/promise/deferred-promise';

import { SubstrateIdle } from '../workspace/sandbox/substrate-idle';

describe('Substrate workspace inactivity', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('cancels a pending suspend and counts idle time from the last overlapping operation', async () => {
		const idle = new SubstrateIdle();
		const start = vi.fn(async () => {});
		const suspend = vi.fn(async () => {});
		const use = async (operation: () => Promise<void>) =>
			await idle.run('actor', start, suspend, vi.fn(), operation);
		await use(async () => {});
		await vi.advanceTimersByTimeAsync(299_999);
		const { promise, resolve } = createDeferredPromise();
		const command = use(async () => await promise);
		await use(async () => {});
		await vi.advanceTimersByTimeAsync(300_000);
		expect(suspend).not.toHaveBeenCalled();
		resolve();
		await command;
		await vi.advanceTimersByTimeAsync(299_999);
		expect(suspend).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(suspend).toHaveBeenCalledOnce();
		expect(start).toHaveBeenCalledOnce();
	});

	it('waits for an in-flight suspension before resuming the next operation', async () => {
		const idle = new SubstrateIdle();
		const start = vi.fn(async () => {});
		const { promise, resolve } = createDeferredPromise();
		const use = async () =>
			await idle.run(
				'actor',
				start,
				async () => await promise,
				vi.fn(),
				async () => {},
			);
		await use();
		await vi.advanceTimersByTimeAsync(300_000);
		const next = use();
		await Promise.resolve();
		expect(start).toHaveBeenCalledOnce();
		resolve();
		await next;
		expect(start).toHaveBeenCalledTimes(2);
	});
});
