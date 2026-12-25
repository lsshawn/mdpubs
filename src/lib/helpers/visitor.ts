/**
 * The part of an address that stands for one visitor. A home or phone gets a
 * whole IPv6 /64 and can use a new address for every request, so only that
 * prefix counts. IPv4 is used as it is.
 */
export function networkOf(ip: string): string {
	const s = ip.trim().toLowerCase().split('%')[0];
	const v4 = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
	if (v4) return v4[1];
	if (!s.includes(':')) return s;
	const [head, tail] = s.split('::');
	const a = head ? head.split(':') : [];
	const b = tail ? tail.split(':') : [];
	const gap = s.includes('::') ? Array(Math.max(0, 8 - a.length - b.length)).fill('0') : [];
	return [...a, ...gap, ...b]
		.slice(0, 4)
		.map((h) => h.replace(/^0+(?=.)/, ''))
		.join(':');
}

/** Tries per key in a fixed window, in this process's memory. */
export class Counter {
	private seen = new Map<string, { end: number; n: number }>();

	/** Count one try. 0 = go ahead, else the seconds left to wait. */
	hit(key: string, limit: number, periodMs: number, now = Date.now()): number {
		let w = this.seen.get(key);
		if (!w || now >= w.end) {
			if (this.seen.size >= 5000) this.sweep(now);
			w = { end: now + periodMs, n: 0 };
			this.seen.set(key, w);
		}
		if (w.n >= limit) return Math.max(1, Math.ceil((w.end - now) / 1000));
		w.n++;
		return 0;
	}

	private sweep(now: number): void {
		for (const [k, w] of this.seen) if (now >= w.end) this.seen.delete(k);
		// Still full: a flood of new addresses. Start over rather than grow for ever.
		if (this.seen.size >= 5000) this.seen.clear();
	}
}
