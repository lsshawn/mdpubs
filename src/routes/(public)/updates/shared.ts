/**
 * Shared by /updates and /updates/<slug>, so the list and an update sit in the
 * same column. Wide screens leave the right margin for comments on both pages,
 * so the text starts at the same place when you click through.
 */
export const WRAP =
	'mx-auto max-w-3xl px-4 py-10 md:py-14 @min-[60rem]:max-w-[67.5rem] @min-[60rem]:pr-[19.5rem]';

/** The note page's article styles ((public)/[id]/+page.svelte). Keep the two in step. */
export const PROSE =
	'prose max-w-none overflow-x-hidden text-base-content [overflow-wrap:anywhere] [--tw-prose-body:var(--color-base-content)] [--tw-prose-headings:var(--color-base-content)] [--tw-prose-bold:var(--color-base-content)] [--tw-prose-links:var(--color-primary)] [--tw-prose-quotes:var(--color-base-content)] [--tw-prose-code:var(--color-base-content)] [--tw-prose-captions:var(--color-base-content)] [--tw-prose-counters:var(--color-base-content)] [--tw-prose-bullets:var(--color-base-content)] [--tw-prose-hr:var(--color-base-300)] [--tw-prose-quote-borders:var(--color-base-300)] [--tw-prose-th-borders:var(--color-base-300)] [--tw-prose-td-borders:var(--color-base-300)] [&_pre]:border [&_pre]:border-base-300 [&_pre]:bg-base-200 [&_pre]:text-base-content [&_pre_code]:bg-transparent [&_pre_code]:text-base-content [&_code]:[overflow-wrap:anywhere] [&_img]:max-w-full [&_video]:max-w-full [&_pre]:overflow-x-auto [&_pre]:[overflow-wrap:normal] [&_table]:block [&_table]:w-max [&_table]:min-w-full [&_table]:max-w-full [&_table]:overflow-x-auto [&_th]:[overflow-wrap:normal] [&_td]:[overflow-wrap:normal] [&_th]:whitespace-normal [&_td]:whitespace-normal';

export function day(iso: string): string {
	return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	});
}
