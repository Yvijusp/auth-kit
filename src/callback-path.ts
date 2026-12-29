// Stands in for the app's own origin; .invalid never resolves (RFC 2606).
const BASE = "https://callback.invalid";

// Where to go after signing in, usually taken from ?callbackUrl=. Anyone can build a sign-in link,
// so only same-origin paths are returned; everything else becomes "/".
export function safeCallbackPath(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";

  // Browsers drop tabs and newlines before parsing, so "/\t/evil.example" means "//evil.example".
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";

  // Browsers read both as the start of another host.
  if (value.startsWith("//") || value.startsWith("/\\")) return "/";

  // Dot segments can collapse to a leading "//", which turns into another host
  // if the normalised path is used for a later redirect.
  const resolved = new URL(value, BASE);
  if (resolved.origin !== BASE || resolved.pathname.startsWith("//")) return "/";

  return value;
}
