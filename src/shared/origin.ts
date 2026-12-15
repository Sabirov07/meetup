/**
 * Returns the origin of `raw`, or null when it cannot be read as one.
 *
 * A missing scheme is assumed to be https — the only plausible intent for a
 * deployed host, and the one shape of malformed value worth repairing rather
 * than discarding.
 *
 * Lives in `shared` because two callers need it that cannot share a server
 * module: the app's own URL handling, which reads request headers, and the
 * MCP server, which also runs as a plain stdio process with no request at all.
 */
export function normaliseOrigin(raw: string | undefined | null): string | null {
  const value = raw?.trim();
  if (!value) return null;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;

  try {
    const url = new URL(withScheme);
    // Anything exotic (file:, javascript:) is a configuration error, not a
    // host this app should ever redirect to.
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // `origin` drops any path and trailing slash, which is what every caller
    // wants as a base: the paths they join on are absolute.
    return url.origin;
  } catch {
    return null;
  }
}
