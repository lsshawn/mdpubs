import matter from 'gray-matter';

/**
 * Note settings written in frontmatter, read the same way the nvim plugin
 * reads them (mdpubs.nvim utils.lua), so editing the frontmatter in the web
 * editor changes the note like a save from Neovim does.
 *
 * - `mdpubs-is-private: true|false` → isPrivate. Any other value is ignored.
 * - `tags:` or `mdpubs-tags:` (list or comma string) → tags.
 *
 * A key that is absent stays undefined, so the stored value is left alone.
 */
export function settingsFromFrontmatter(content: string): {
	isPrivate?: boolean;
	tags?: string[];
} {
	let data: Record<string, unknown>;
	try {
		data = matter(content || '').data ?? {};
	} catch {
		return {};
	}

	const out: { isPrivate?: boolean; tags?: string[] } = {};

	const priv = data['mdpubs-is-private'];
	if (typeof priv === 'boolean') out.isPrivate = priv;
	else if (typeof priv === 'string') {
		const v = priv.trim().toLowerCase();
		if (v === 'true') out.isPrivate = true;
		else if (v === 'false') out.isPrivate = false;
	}

	const key = 'tags' in data ? 'tags' : 'mdpubs-tags' in data ? 'mdpubs-tags' : null;
	if (key) {
		const raw = data[key];
		const list = Array.isArray(raw)
			? raw
			: typeof raw === 'string'
				? raw.split(',')
				: raw == null
					? []
					: [raw];
		out.tags = list.map((t) => String(t).trim()).filter((t) => t !== '');
	}

	return out;
}
