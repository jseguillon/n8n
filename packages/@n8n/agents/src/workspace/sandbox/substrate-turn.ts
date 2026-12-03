type Entry = {
	users: number;
	ready: Promise<void>;
	timer?: NodeJS.Timeout;
	stopping?: Promise<void>;
};
/** Process-local ownership for regular-mode n8n. Multiple turns may share an Actor. */
export class SubstrateTurns {
	private entries = new Map<string, Entry>();
	acquire(
		id: string,
		start: () => Promise<void>,
		suspend: () => Promise<void>,
		onError: (e: unknown) => void,
	) {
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
		let released = false;
		return {
			ready: current.ready,
			release: () => {
				if (released) return;
				released = true;
				if (--current.users || this.entries.get(id) !== current) return;
				current.timer = setTimeout(() => {
					current.stopping = current.ready
						.then(suspend)
						.catch(onError)
						.finally(() => {
							if (this.entries.get(id) === current) this.entries.delete(id);
						});
				}, 300_000);
				current.timer.unref();
			},
		};
	}
}
