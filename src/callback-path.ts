const BASE = "https://callback.invalid";

export function safeCallbackPath(value: string | string[] | undefined): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";

  // Browsers drop tabs and newlines, so "/\t/evil.example" becomes "//evil.example".
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";

  if (value.startsWith("//") || value.startsWith("/\\")) return "/";

  const resolved = new URL(value, BASE);
  if (resolved.origin !== BASE || resolved.pathname.startsWith("//")) return "/";

  return value;
}
