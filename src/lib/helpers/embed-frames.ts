/**
 * Sizes `<!-- mdpubs-embed -->` frames to their content. The embedded pub posts
 * `{ mdpubsEmbedHeight }` (NoteService.EMBED_HEIGHT_SCRIPT), and again when pinged; a message counts only
 * when it comes from one of the frames inside `root`.
 */
export const EMBED_MIN = 80;
export const EMBED_MAX = 20000;

export function embedHeight(data: unknown): number | null {
	const h = (data as { mdpubsEmbedHeight?: unknown } | null)?.mdpubsEmbedHeight;
	if (typeof h !== 'number' || !Number.isFinite(h)) return null;
	return Math.min(EMBED_MAX, Math.max(EMBED_MIN, Math.ceil(h)));
}

export function watchEmbedHeights(root: () => HTMLElement | null | undefined): () => void {
	const onMessage = (e: MessageEvent) => {
		const h = embedHeight(e.data);
		if (h === null) return;
		const frames = root()?.querySelectorAll<HTMLIFrameElement>('iframe[data-mdpubs-embed]') ?? [];
		for (const f of frames) {
			if (f.contentWindow === e.source) {
				f.style.height = `${h}px`;
				return;
			}
		}
	};
	window.addEventListener('message', onMessage);
	// A frame that loaded before this ran has already reported; ask again.
	for (const f of root()?.querySelectorAll<HTMLIFrameElement>('iframe[data-mdpubs-embed]') ?? [])
		f.contentWindow?.postMessage({ mdpubsEmbedPing: 1 }, '*');
	return () => window.removeEventListener('message', onMessage);
}
