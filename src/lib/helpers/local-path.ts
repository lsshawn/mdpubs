/**
 * A path on this site, never another host. Browsers read `/\evil.com` (and
 * tabs or newlines inside it) as `//evil.com`, so those are refused too.
 */
export function isLocalPath(path: string | null | undefined): path is string {
	return (
		!!path &&
		path.startsWith('/') &&
		!path.startsWith('//') &&
		!path.startsWith('/\\') &&
		// No control characters: browsers drop tabs and newlines inside a URL.
		![...path].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f) &&
		!/^\/[\t\n\r]*[/\\]/.test(path)
	);
}
