/**
 * The sums inside `::progress[{getDayOfYear()}/{getTotalDaysInYear()}]`.
 *
 * Notes are written by anyone, so the text is never run as code: this reads
 * numbers, + - * / %, brackets and the named date helpers, and nothing else.
 * (It used to go through `new Function`, which ran whatever the note said in
 * Node and always fails on Workers.)
 */
export function evaluateMath(expr: string, helpers: Record<string, () => number>): number | null {
	if (expr.length > 200) return null;
	const tokens = expr.match(/\d+(?:\.\d+)?|[A-Za-z]\w*|[-+*/%()]|\S/g) ?? [];
	let i = 0;
	const take = (t: string) => (tokens[i] === t ? (i++, true) : false);

	function atom(): number {
		const t = tokens[i++];
		if (t === undefined) throw new Error('unexpected end');
		if (t === '-') return -atom();
		if (t === '(') {
			const v = sum();
			if (!take(')')) throw new Error('missing )');
			return v;
		}
		if (/^\d/.test(t)) return Number(t);
		if (Object.hasOwn(helpers, t) && take('(') && take(')')) return helpers[t]();
		throw new Error('not allowed');
	}
	function product(): number {
		let v = atom();
		for (;;) {
			if (take('*')) v *= atom();
			else if (take('/')) v /= atom();
			else if (take('%')) v %= atom();
			else return v;
		}
	}
	function sum(): number {
		let v = product();
		for (;;) {
			if (take('+')) v += product();
			else if (take('-')) v -= product();
			else return v;
		}
	}

	try {
		const v = sum();
		return i === tokens.length && Number.isFinite(v) ? v : null;
	} catch {
		return null;
	}
}
