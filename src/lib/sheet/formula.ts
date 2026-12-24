/**
 * A small spreadsheet formula engine for sheet notes.
 *
 * Cells are addressed the Excel way, per table: column letters left to right,
 * row 1 is the header row, so the first data row is row 2. `$` pins a column or
 * row when a formula is copied (`$A$1`).
 *
 * Supported: numbers, "text", + - * / ^, & (join text), comparisons
 * (= <> < > <= >=), parentheses, A1 refs, A1:B9 ranges, and SUM, AVERAGE, MIN,
 * MAX, COUNT, COUNTA, ROUND, ABS, IF. That covers the totals, averages and
 * checks a monthly collection sheet needs; anything else is #NAME?.
 *
 * Errors are values, as in Excel, so one bad cell shows its error without
 * breaking the rest of the sheet.
 */

export type Value = number | string | boolean | null;
export type FormulaError = '#REF!' | '#DIV/0!' | '#NAME?' | '#VALUE!' | '#CYCLE!' | '#ERROR!';
const ERRORS = new Set(['#REF!', '#DIV/0!', '#NAME?', '#VALUE!', '#CYCLE!', '#ERROR!']);
export const isError = (v: unknown): v is FormulaError => typeof v === 'string' && ERRORS.has(v);

/** A raw cell, as typed, at a 0-based data row and column. Undefined outside the table. */
export type CellSource = (row: number, col: number) => string | undefined;

// ------------------------------------------------------------------ addresses

export function colName(index: number): string {
	let s = '';
	for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
		s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	}
	return s;
}

export function colIndex(name: string): number {
	let n = 0;
	for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n - 1;
}

/** "B3" for 0-based data row 1, column 1: the header is row 1. */
export const cellName = (row: number, col: number) => `${colName(col)}${row + 2}`;

// ------------------------------------------------------------------ tokens

type Tok =
	| { t: 'num'; v: number }
	| { t: 'str'; v: string }
	| { t: 'ref'; col: number; row: number }
	| { t: 'range'; c0: number; r0: number; c1: number; r1: number }
	| { t: 'fn'; v: string }
	| { t: 'op'; v: string }
	| { t: '(' }
	| { t: ')' }
	| { t: ',' };

const REF = /^\$?([A-Za-z]{1,3})\$?(\d+)/;

function tokenize(src: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const ch = src[i];
		if (/\s/.test(ch)) {
			i++;
			continue;
		}
		const rest = src.slice(i);
		const num = rest.match(/^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?%?/);
		if (num) {
			let v = Number(num[0].replace('%', ''));
			if (num[0].endsWith('%')) v /= 100;
			out.push({ t: 'num', v });
			i += num[0].length;
			continue;
		}
		if (ch === '"') {
			let j = i + 1;
			let s = '';
			while (j < src.length) {
				if (src[j] === '"' && src[j + 1] === '"') {
					s += '"';
					j += 2;
				} else if (src[j] === '"') break;
				else s += src[j++];
			}
			out.push({ t: 'str', v: s });
			i = j + 1;
			continue;
		}
		// A ref that a deleted row or a fill pushed off the sheet.
		if (rest.startsWith('#REF!')) throw new Error('#REF!');
		const ref = rest.match(REF);
		// `LOG10(` looks like a ref until the bracket: that's a function name.
		if (ref && rest[ref[0].length] !== '(') {
			const a = { col: colIndex(ref[1]), row: Number(ref[2]) - 2 };
			const after = rest.slice(ref[0].length);
			const to = after.match(/^:(\$?([A-Za-z]{1,3})\$?(\d+))/);
			if (to) {
				const b = { col: colIndex(to[2]), row: Number(to[3]) - 2 };
				out.push({
					t: 'range',
					c0: Math.min(a.col, b.col),
					r0: Math.min(a.row, b.row),
					c1: Math.max(a.col, b.col),
					r1: Math.max(a.row, b.row)
				});
				i += ref[0].length + to[0].length;
			} else {
				out.push({ t: 'ref', ...a });
				i += ref[0].length;
			}
			continue;
		}
		const fn = rest.match(/^([A-Za-z][A-Za-z0-9.]*)\s*\(/);
		if (fn) {
			out.push({ t: 'fn', v: fn[1].toUpperCase() });
			out.push({ t: '(' });
			i += fn[0].length;
			continue;
		}
		const word = rest.match(/^(TRUE|FALSE)\b/i);
		if (word) {
			out.push({ t: 'num', v: word[1].toUpperCase() === 'TRUE' ? 1 : 0 });
			i += word[0].length;
			continue;
		}
		const op = rest.match(/^(<>|<=|>=|[-+*/^&=<>])/);
		if (op) {
			out.push({ t: 'op', v: op[0] });
			i += op[0].length;
			continue;
		}
		if (ch === '(' || ch === ')' || ch === ',') {
			out.push({ t: ch } as Tok);
			i++;
			continue;
		}
		throw new Error('#ERROR!');
	}
	return out;
}

// ------------------------------------------------------------------ parser

type Node =
	| { k: 'num'; v: number }
	| { k: 'str'; v: string }
	| { k: 'ref'; col: number; row: number }
	| { k: 'range'; c0: number; r0: number; c1: number; r1: number }
	| { k: 'call'; fn: string; args: Node[] }
	| { k: 'neg'; a: Node }
	| { k: 'bin'; op: string; a: Node; b: Node };

const PREC: Record<string, number> = {
	'=': 1,
	'<>': 1,
	'<': 1,
	'>': 1,
	'<=': 1,
	'>=': 1,
	'&': 2,
	'+': 3,
	'-': 3,
	'*': 4,
	'/': 4,
	'^': 5
};

function parse(tokens: Tok[]): Node {
	let p = 0;
	const peek = () => tokens[p];

	function primary(): Node {
		const tok = tokens[p++];
		if (!tok) throw new Error('#ERROR!');
		switch (tok.t) {
			case 'num':
				return { k: 'num', v: tok.v };
			case 'str':
				return { k: 'str', v: tok.v };
			case 'ref':
				return { k: 'ref', col: tok.col, row: tok.row };
			case 'range':
				return { k: 'range', c0: tok.c0, r0: tok.r0, c1: tok.c1, r1: tok.r1 };
			case 'op':
				if (tok.v === '-') return { k: 'neg', a: expr(5) };
				if (tok.v === '+') return expr(5);
				throw new Error('#ERROR!');
			case '(': {
				const inner = expr(0);
				if (tokens[p++]?.t !== ')') throw new Error('#ERROR!');
				return inner;
			}
			case 'fn': {
				p++; // the '(' the tokenizer emitted after the name
				const args: Node[] = [];
				if (peek()?.t !== ')') {
					for (;;) {
						args.push(expr(0));
						if (peek()?.t === ',') p++;
						else break;
					}
				}
				if (tokens[p++]?.t !== ')') throw new Error('#ERROR!');
				return { k: 'call', fn: tok.v, args };
			}
			default:
				throw new Error('#ERROR!');
		}
	}

	function expr(min: number): Node {
		let left = primary();
		for (;;) {
			const tok = peek();
			if (!tok || tok.t !== 'op') break;
			const prec = PREC[tok.v];
			if (prec === undefined || prec < min) break;
			p++;
			// `^` is right-associative; the rest associate to the left.
			const right = expr(tok.v === '^' ? prec : prec + 1);
			left = { k: 'bin', op: tok.v, a: left, b: right };
		}
		return left;
	}

	const node = expr(0);
	if (p !== tokens.length) throw new Error('#ERROR!');
	return node;
}

// ------------------------------------------------------------------ evaluation

/** A typed cell's value: numbers (with thousands separators) become numbers. */
export function literal(raw: string): Value {
	const s = raw.trim();
	if (s === '') return null;
	const n = s.replace(/,/g, '');
	if (/^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(n)) return Number(n);
	if (/^-?(\d+(\.\d*)?|\.\d+)%$/.test(n)) return Number(n.slice(0, -1)) / 100;
	return s;
}

/**
 * Evaluates every cell of one table. Memoised per call, with cycle detection:
 * a formula that reaches itself is #CYCLE!.
 */
export class SheetEvaluator {
	private memo = new Map<string, Value>();
	private active = new Set<string>();
	private cell: CellSource;
	private rows: number;
	private cols: number;

	// Plain fields, not parameter properties: node's test runner strips types only.
	constructor(cell: CellSource, rows: number, cols: number) {
		this.cell = cell;
		this.rows = rows;
		this.cols = cols;
	}

	value(row: number, col: number): Value {
		const key = `${row}:${col}`;
		if (this.memo.has(key)) return this.memo.get(key)!;
		const raw = this.cell(row, col);
		if (raw === undefined) return '#REF!';
		if (!raw.trim().startsWith('=')) return literal(raw);
		if (this.active.has(key)) return '#CYCLE!';
		this.active.add(key);
		let v: Value;
		try {
			v = this.run(parse(tokenize(raw.trim().slice(1))));
		} catch (e) {
			v = e instanceof Error && isError(e.message) ? e.message : '#ERROR!';
		}
		this.active.delete(key);
		this.memo.set(key, v);
		return v;
	}

	private ref(row: number, col: number): Value {
		if (row < 0 || col < 0 || row >= this.rows || col >= this.cols) return '#REF!';
		return this.value(row, col);
	}

	/** Every value an argument stands for: a range spreads, anything else is one value. */
	private spread(node: Node): Value[] {
		if (node.k === 'range') {
			const out: Value[] = [];
			for (let r = node.r0; r <= node.r1; r++)
				for (let c = node.c0; c <= node.c1; c++) out.push(this.ref(r, c));
			return out;
		}
		return [this.run(node)];
	}

	private num(v: Value): number {
		if (isError(v)) throw new Error(v);
		if (v === null) return 0;
		if (typeof v === 'number') return v;
		if (typeof v === 'boolean') return v ? 1 : 0;
		const lit = literal(v);
		if (typeof lit === 'number') return lit;
		throw new Error('#VALUE!');
	}

	private run(node: Node): Value {
		switch (node.k) {
			case 'num':
				return node.v;
			case 'str':
				return node.v;
			case 'ref':
				return this.ref(node.row, node.col);
			case 'range':
				// A bare range outside a function: Excel shows #VALUE!.
				throw new Error('#VALUE!');
			case 'neg':
				return -this.num(this.run(node.a));
			case 'bin':
				return this.binary(node.op, this.run(node.a), this.run(node.b));
			case 'call':
				return this.call(node.fn, node.args);
		}
	}

	private binary(op: string, a: Value, b: Value): Value {
		if (isError(a)) return a;
		if (isError(b)) return b;
		if (op === '&') return `${a ?? ''}${b ?? ''}`;
		if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
			const x = typeof a === 'string' || typeof b === 'string' ? String(a ?? '') : this.num(a);
			const y = typeof a === 'string' || typeof b === 'string' ? String(b ?? '') : this.num(b);
			switch (op) {
				case '=':
					return x === y;
				case '<>':
					return x !== y;
				case '<':
					return x < y;
				case '>':
					return x > y;
				case '<=':
					return x <= y;
				default:
					return x >= y;
			}
		}
		const x = this.num(a);
		const y = this.num(b);
		switch (op) {
			case '+':
				return x + y;
			case '-':
				return x - y;
			case '*':
				return x * y;
			case '/':
				if (y === 0) throw new Error('#DIV/0!');
				return x / y;
			default:
				return x ** y;
		}
	}

	private call(fn: string, args: Node[]): Value {
		// Range functions skip blanks and text, as Excel's do; an error anywhere wins.
		const numbers = () => {
			const out: number[] = [];
			for (const a of args) {
				for (const v of this.spread(a)) {
					if (isError(v)) throw new Error(v);
					if (typeof v === 'number') out.push(v);
					else if (typeof v === 'boolean' && a.k !== 'range') out.push(v ? 1 : 0);
				}
			}
			return out;
		};
		switch (fn) {
			case 'SUM':
				return numbers().reduce((s, n) => s + n, 0);
			case 'AVERAGE': {
				const ns = numbers();
				if (!ns.length) throw new Error('#DIV/0!');
				return ns.reduce((s, n) => s + n, 0) / ns.length;
			}
			case 'MIN': {
				const ns = numbers();
				return ns.length ? Math.min(...ns) : 0;
			}
			case 'MAX': {
				const ns = numbers();
				return ns.length ? Math.max(...ns) : 0;
			}
			case 'COUNT':
				return numbers().length;
			case 'COUNTA':
				return args.flatMap((a) => this.spread(a)).filter((v) => v !== null && v !== '').length;
			case 'ROUND': {
				const x = this.num(this.run(args[0]));
				const d = args[1] ? this.num(this.run(args[1])) : 0;
				const f = 10 ** d;
				return Math.round(x * f) / f;
			}
			case 'ABS':
				return Math.abs(this.num(this.run(args[0])));
			case 'IF': {
				const c = this.run(args[0]);
				if (isError(c)) return c;
				const yes = typeof c === 'string' ? c !== '' : this.num(c) !== 0;
				return yes ? (args[1] ? this.run(args[1]) : true) : args[2] ? this.run(args[2]) : false;
			}
			default:
				throw new Error('#NAME?');
		}
	}
}

/** A value as a cell shows it: no float noise (0.1 + 0.2 shows 0.3). */
export function display(v: Value): string {
	if (v === null) return '';
	if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
	if (typeof v === 'number') {
		if (!Number.isFinite(v)) return '#DIV/0!';
		return String(Number(v.toPrecision(12)));
	}
	return v;
}

// ------------------------------------------------------------------ copying

/**
 * A formula moved by `dr` rows and `dc` columns, as Excel's fill does: relative
 * refs move, `$`-pinned parts stay. Text inside "quotes" is left alone.
 */
export function shiftFormula(formula: string, dr: number, dc: number): string {
	return formula.replace(
		/("(?:[^"]|"")*")|(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9(])/g,
		(m, quoted, cAbs, c, rAbs, r) => {
			if (quoted) return quoted;
			const col = cAbs ? c.toUpperCase() : colName(Math.max(0, colIndex(c) + dc));
			const row = rAbs ? Number(r) : Number(r) + dr;
			if (row < 1) return '#REF!';
			return `${cAbs}${col}${rAbs}${row}`;
		}
	);
}

/**
 * A formula after data row `removed` (0-based) is deleted: refs below move up
 * one, and a ref to the deleted row itself becomes #REF!, as in Excel. A range
 * that spans the deleted row shrinks instead.
 */
export function formulaAfterRowDelete(formula: string, removed: number): string {
	const sheetRow = removed + 2;
	return formula.replace(
		/("(?:[^"]|"")*")|(\$?[A-Za-z]{1,3}\$?)(\d+)(?::(\$?[A-Za-z]{1,3}\$?)(\d+))?(?![A-Za-z0-9(])/g,
		(m, quoted, c0, r0, c1, r1) => {
			if (quoted) return quoted;
			const move = (r: number) => (r > sheetRow ? r - 1 : r);
			if (c1) {
				const a = Number(r0);
				const b = Number(r1);
				if (a === sheetRow && b === sheetRow) return '#REF!';
				const lo = a === sheetRow ? a : move(a);
				const hi = b === sheetRow ? b - 1 : move(b);
				return `${c0}${lo}:${c1}${Math.max(lo, hi)}`;
			}
			const r = Number(r0);
			if (r === sheetRow) return '#REF!';
			return `${c0}${move(r)}`;
		}
	);
}
