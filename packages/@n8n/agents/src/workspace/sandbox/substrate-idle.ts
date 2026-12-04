type Entry = {
	users: number;
	reservedUntil: number;
	ready: Promise<void>;
	timer?: NodeJS.Timeout;
	stopping?: Promise<void>;
};
const idleMs = 300_000;
const retryDelaysMs = [10_000, 30_000];

/** Count in-flight sandbox operations across all local handles for the same Actor. */
export class SubstrateIdle {
	private readonly entries = new Map<string, Entry>();
	async run<T>(
		id: string,
		start: () => Promise<void>,
		suspend: () => Promise<void>,
		onError: (e: unknown) => void,
		operation: () => Promise<T>,
		commandTimeoutMs = 0,
	): Promise<T> {
		// Node timers cannot represent a delay above 2^31 - 1 ms.
		if (
			!Number.isSafeInteger(commandTimeoutMs) ||
			commandTimeoutMs < 0 ||
			commandTimeoutMs > 2 ** 31 - 1 - idleMs
		)
			throw new RangeError('Invalid Substrate command timeout');
		let entry = this.entries.get(id);
		clearTimeout(entry?.timer);
		if (!entry || entry.stopping) {
			const ready = Promise.resolve(entry?.stopping).then(start);
			entry = { users: 0, ready, reservedUntil: 0 };
			this.entries.set(id, entry);
			const owner = entry;
			void ready.catch((error) => {
				if (this.entries.get(id) === owner) this.entries.delete(id);
				onError(error);
			});
		}
		const current = entry;
		current.users++;
		try {
			await current.ready;
			current.reservedUntil = Math.max(current.reservedUntil, performance.now() + commandTimeoutMs);
			return await operation();
		} finally {
			if (--current.users === 0 && this.entries.get(id) === current) {
				this.scheduleSuspend(id, current, suspend, onError, 0);
			}
		}
	}

	private scheduleSuspend(
		id: string,
		entry: Entry,
		suspend: () => Promise<void>,
		onError: (e: unknown) => void,
		attempt: number,
	) {
		entry.timer = setTimeout(
			() => {
				entry.stopping = Promise.resolve()
					.then(suspend)
					.then(
						() => {
							if (this.entries.get(id) === entry) this.entries.delete(id);
						},
						(error: unknown) => {
							onError(error);
							// New work owns a new entry and waits for this RPC before resuming the Actor.
							if (this.entries.get(id) !== entry) return;
							if (attempt < retryDelaysMs.length)
								this.scheduleSuspend(id, entry, suspend, onError, attempt + 1);
							else this.entries.delete(id);
						},
					);
			},
			attempt === 0
				? idleMs + Math.max(0, Math.ceil(entry.reservedUntil - performance.now()))
				: retryDelaysMs[attempt - 1],
		);
		entry.timer.unref();
	}
}
