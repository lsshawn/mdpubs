/**
 * The items of a YAML list key in a frontmatter block, as raw strings:
 *
 *   mdpubs-signers:
 *     - Dana <dana@example.test>
 *     - "Pat"
 *
 * gives ['Dana <dana@example.test>', 'Pat']. Quotes round an item are removed.
 *
 * The list runs until the next line that starts at column 0, or the end of the
 * block. The old inline regex ended on `\Z`, which JavaScript reads as a
 * literal "Z", so a list that was the LAST key in the frontmatter matched
 * nothing and the note had no signers at all.
 */
export function readFrontmatterList(block: string, key: string): string[] {
	const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = block.match(
		new RegExp(`^\\s*${escaped}:\\s*\\r?\\n([\\s\\S]*?)(?=^\\S|(?![\\s\\S]))`, 'im')
	);
	if (!match) return [];
	return [...match[1].matchAll(/^\s*-\s*(.+?)\s*$/gim)].map((m) =>
		m[1].replace(/^["']|["']$/g, '').trim()
	);
}
