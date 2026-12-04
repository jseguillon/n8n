type Entry = {
	users: number;
	ready: Promise<void>;
	timer?: NodeJS.Timeout;
	stopping?: Promise<void>;
};
/** Count in-flight sandbox operations across all local handles for the same Actor. */
export class SubstrateIdle {
	private readonly entries = new Map<string, Entry>();
	async run<T>(
		id: string,
		start: () => Promise<void>,
		suspend: () => Promise<void>,
		onError: (e: unknown) => void,
		operation: () => Promise<T>,
	): Promise<T> {
		let entry = this.entries.get(id);
		if (!entry || entry.stopping) {
			const ready = Promise.resolve(entry?.stopping).then(start);
			entry = { users: 0, ready };
			this.entries.set(id, entry);
			const owner = entry;
			void ready.catch((error) => {
				if (this.entries.get(id) === owner) this.entries.delete(id);
				onError(error);
			});
		}
		const current = entry;
		clearTimeout(current.timer);
		current.users++;
		try {
			await current.ready;
			return await operation();
		} finally {
			if (--current.users === 0 && this.entries.get(id) === current) {
				current.timer = setTimeout(() => {
					current.stopping = current.ready
						.then(suspend)
						.catch(onError)
						.finally(() => {
							if (this.entries.get(id) === current) this.entries.delete(id);
						});
				}, 300_000);
				current.timer.unref();
			}
		}
	}
}
