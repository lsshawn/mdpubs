/**
 * How a rendered note looks. The public page and the editor's preview both use
 * it, so what the author sees is what readers get. Tables are as wide as their
 * text needs and scroll sideways, instead of squeezing columns to fit.
 */
export const NOTE_PROSE =
	'prose max-w-none text-base-content [overflow-wrap:anywhere] [--tw-prose-body:var(--color-base-content)] [--tw-prose-headings:var(--color-base-content)] [--tw-prose-bold:var(--color-base-content)] [--tw-prose-links:var(--color-primary)] [--tw-prose-quotes:var(--color-base-content)] [--tw-prose-code:var(--color-base-content)] [--tw-prose-captions:var(--color-base-content)] [--tw-prose-counters:var(--color-base-content)] [--tw-prose-bullets:var(--color-base-content)] [--tw-prose-hr:var(--color-base-300)] [--tw-prose-quote-borders:var(--color-base-300)] [--tw-prose-th-borders:var(--color-base-300)] [--tw-prose-td-borders:var(--color-base-300)] [&_pre]:border [&_pre]:border-base-300 [&_pre]:bg-base-200 [&_pre]:text-base-content [&_pre_code]:bg-transparent [&_pre_code]:text-base-content [&_code]:[overflow-wrap:anywhere] [&_img]:max-w-full [&_video]:max-w-full [&_pre]:overflow-x-auto [&_pre]:[overflow-wrap:normal] [&_table]:block [&_table]:w-max [&_table]:min-w-full [&_table]:max-w-full [&_table]:overflow-x-auto [&_th]:[overflow-wrap:normal] [&_td]:[overflow-wrap:normal] [&_th]:whitespace-normal [&_td]:whitespace-normal';

/**
 * `mdpubs-raw: true`: none of the above. The document's own styles (inline, or
 * the company stylesheet from `mdpubs-style`) decide everything, from edge to
 * edge of the column, on screen and on paper. overflow-clip keeps the document
 * inside its own box.
 */
export const NOTE_RAW =
	'relative w-full overflow-clip text-base-content [overflow-wrap:break-word] print:min-h-0! print:overflow-visible';

export const isRaw = (fm: Record<string, unknown> | null | undefined): boolean =>
	fm?.['mdpubs-raw'] === true || fm?.['mdpubs-raw'] === 'true';

/** Classes for the element holding a rendered note. `mdpubs-doc` is where a company stylesheet applies. */
export const noteClass = (fm: Record<string, unknown> | null | undefined): string =>
	`mdpubs-doc ${isRaw(fm) ? NOTE_RAW : NOTE_PROSE}`;
