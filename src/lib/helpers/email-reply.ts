/**
 * The new part of an emailed reply: what the person typed, without the quoted
 * message below it, the "On Tue, Ana wrote:" line or their signature.
 */
export function cleanReply(text: string, max = 4000): string {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const keep: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		// "On Tue, 1 Dec 2026, Ana <ana@x.com> wrote:" (mail apps wrap it onto a second line)
		const pair = `${line} ${lines[i + 1] ?? ''}`.trim();
		if (/^On .{5,200} wrote:\s*$/.test(line.trim()) || /^On .{5,200} wrote:\s*$/.test(pair)) break;
		if (/^-{2,}\s*(Original|Forwarded) message\s*-{2,}\s*$/i.test(line.trim())) break;
		if (/^_{5,}\s*$/.test(line.trim()) && /^From:/i.test(lines[i + 1] ?? '')) break;
		if (/^From:\s.+/i.test(line) && /^(Sent|Date):/i.test(lines[i + 1] ?? '')) break;
		if (line === '-- ' || line === '--') break;
		// A run of quoted lines is the message being answered.
		if (line.startsWith('>')) {
			if (keep.length && keep[keep.length - 1].trim() === '') keep.pop();
			continue;
		}
		keep.push(line);
	}
	const out = keep.join('\n').trim();
	return out.length > max ? out.slice(0, max).trimEnd() : out;
}
