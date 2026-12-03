/**
 * The switches in the owner's gear menu on a published note. Each one is a
 * frontmatter key: switching it writes the key into the note's markdown, the
 * same as typing it in the editor or in Neovim.
 */
export type NoteSetting = {
	id: 'private' | 'comments' | 'live' | 'history' | 'indexing' | 'ai';
	key: string;
	label: string;
	hint: string;
	/** Written when switched on. */
	on: string;
	/** Written when switched off; null removes the key. */
	off: string | null;
};

export const NOTE_SETTINGS: NoteSetting[] = [
	{
		id: 'private',
		key: 'mdpubs-is-private',
		label: 'Private',
		hint: 'Only you can open it',
		on: 'true',
		// Leaving the key out keeps the stored value, so off must be written.
		off: 'false'
	},
	{
		id: 'comments',
		key: 'mdpubs-comments',
		label: 'Comments',
		hint: 'Anyone with the link can comment',
		on: 'public',
		off: null
	},
	{
		id: 'live',
		key: 'mdpubs-live',
		label: 'Live',
		hint: 'See who else is reading',
		on: 'true',
		off: null
	},
	{
		id: 'history',
		key: 'mdpubs-history',
		label: 'Public history',
		hint: 'Readers can see what changed',
		on: 'public',
		off: null
	},
	{
		id: 'indexing',
		key: 'mdpubs-allow-indexing',
		label: 'Search engines',
		hint: 'Let Google list it',
		on: 'true',
		off: null
	},
	{
		id: 'ai',
		key: 'mdpubs-allow-ai',
		label: 'AI crawlers',
		hint: 'Let ChatGPT, Claude and others read and learn from it',
		on: 'true',
		off: null
	}
];

export function settingById(id: NoteSetting['id']): NoteSetting {
	return NOTE_SETTINGS.find((s) => s.id === id)!;
}

/** Is this setting on, given the note's parsed frontmatter? */
export function settingOn(s: NoteSetting, frontmatter: Record<string, unknown> | null): boolean {
	const v = frontmatter?.[s.key];
	if (v === undefined || v === null || v === false) return false;
	const t = String(v).trim().toLowerCase();
	return t !== '' && t !== 'false' && t !== 'off' && t !== 'no';
}
