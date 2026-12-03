import { SubstrateTurns } from '../workspace/sandbox/substrate-turn';

describe('Substrate conversation turns', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());
	it('warms a text-only turn and waits for the last overlapping turn plus five idle minutes', async () => {
		const turns = new SubstrateTurns(),
			start = vi.fn(async () => {}),
			stop = vi.fn(async () => {});
		const turn = () => turns.acquire('actor', start, stop, vi.fn());
		const a = turn();
		await a.ready;
		expect(start).toHaveBeenCalledOnce();
		a.release();
		await vi.advanceTimersByTimeAsync(299_999);
		const b = turn(),
			c = turn();
		b.release();
		await vi.advanceTimersByTimeAsync(300_000);
		expect(stop).not.toHaveBeenCalled();
		c.release();
		await vi.advanceTimersByTimeAsync(300_000);
		expect(stop).toHaveBeenCalledOnce();
		expect(start).toHaveBeenCalledOnce();
	});
	it('orders a new resume after an already dispatched suspend', async () => {
		const turns = new SubstrateTurns(),
			start = vi.fn(async () => {});
		let finish!: () => void;
		const turn = () =>
			turns.acquire(
				'actor',
				start,
				() =>
					new Promise<void>((r) => {
						finish = r;
					}),
				vi.fn(),
			);
		const a = turn();
		await a.ready;
		a.release();
		await vi.advanceTimersByTimeAsync(300_000);
		const b = turn();
		await Promise.resolve();
		expect(start).toHaveBeenCalledTimes(1);
		finish();
		await b.ready;
		expect(start).toHaveBeenCalledTimes(2);
		b.release();
	});
});
