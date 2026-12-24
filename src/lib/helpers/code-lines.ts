// Line numbers for fenced code blocks.
//
//   ```ts showLineNumbers        numbers start at 1
//   ```ts showLineNumbers=1323   numbers start at 1323 (quote a file excerpt)
//
// Numbers come from a CSS counter on each line's ::before, so copying the code
// copies the code only, never the numbers.

const FLAG = /(?:^|\s)showLineNumbers(?:=(\d+))?(?=\s|$)/;

export function parseLineNumbers(info: string | undefined): number | null {
	const m = FLAG.exec(info ?? '');
	if (!m) return null;
	return m[1] ? Number(m[1]) : 1;
}

const escapeHtml = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML for a numbered block, or null when the info string has no showLineNumbers flag. */
export function renderNumberedCode(text: string, info: string | undefined): string | null {
	const start = parseLineNumbers(info);
	if (start === null) return null;
	const lang = (info ?? '').match(/^\S*/)?.[0] ?? '';
	const langClass =
		lang && lang !== 'showLineNumbers' && !lang.startsWith('showLineNumbers=')
			? ` class="language-${escapeHtml(lang)}"`
			: '';
	const lines = text.replace(/\n$/, '').split('\n');
	const width = String(start + lines.length - 1).length;
	const body = lines.map((l) => `<span class="code-line">${escapeHtml(l)}</span>`).join('\n');
	return `<pre class="code-lines" style="--ln-width:${width}ch"><code${langClass} style="counter-reset:line ${start - 1}">${body}</code></pre>\n`;
}
