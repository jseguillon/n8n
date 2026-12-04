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

	it('recovers from a transient suspend failure without another workspace operation', async () => {
		const idle = new SubstrateIdle();
		const suspend = vi
			.fn()
			.mockRejectedValueOnce(new Error('Unavailable'))
			.mockResolvedValue(undefined);
		await idle.run(
			'actor',
			async () => {},
			suspend,
			vi.fn(),
			async () => {},
		);
		await vi.advanceTimersByTimeAsync(310_000);
		expect(suspend).toHaveBeenCalledTimes(2);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('retries a failed suspend twice and stops after the retry budget is exhausted', async () => {
		const idle = new SubstrateIdle();
		const suspend = vi.fn().mockRejectedValue(new Error('Unavailable'));
		const warn = vi.fn();
		await idle.run(
			'actor',
			async () => {},
			suspend,
			warn,
			async () => {},
		);
		await vi.advanceTimersByTimeAsync(300_000);
		expect(suspend).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(suspend).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(suspend).toHaveBeenCalledTimes(3);
		expect(warn).toHaveBeenCalledTimes(3);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('cancels a pending retry when work returns and starts a fresh idle interval', async () => {
		const idle = new SubstrateIdle();
		const start = vi.fn(async () => {});
		const suspend = vi
			.fn()
			.mockRejectedValueOnce(new Error('Timeout'))
			.mockResolvedValue(undefined);
		const use = async () => await idle.run('actor', start, suspend, vi.fn(), async () => {});
		await use();
		await vi.advanceTimersByTimeAsync(305_000);
		await use();
		expect(start).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(299_999);
		expect(suspend).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(suspend).toHaveBeenCalledTimes(2);
	});
});
