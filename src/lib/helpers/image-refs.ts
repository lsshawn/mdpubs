// Decides which uploaded images a note update keeps and which it deletes.
//
// An image is kept while its URL still appears in the note's content, even when
// the frontmatter `imageMap` doesn't list it. The web editor pastes images as
// absolute URLs and records them only in the imageMap column, so a save that
// sends just the body would otherwise delete them.

export function keepReferencedImages(
	oldMap: Record<string, string>,
	newMap: Record<string, string> | undefined,
	content: string
): { imageMap: Record<string, string> | undefined; orphans: string[] } {
	const merged: Record<string, string> = { ...(newMap || {}) };
	const listed = () => Object.values(merged);

	for (const [name, url] of Object.entries(oldMap)) {
		if (!listed().includes(url) && content.includes(url)) merged[name] = url;
	}

	const orphans = Object.values(oldMap).filter(
		(url) => !listed().includes(url) && !content.includes(url)
	);

	return {
		imageMap: Object.keys(merged).length > 0 ? merged : newMap,
		orphans
	};
}
