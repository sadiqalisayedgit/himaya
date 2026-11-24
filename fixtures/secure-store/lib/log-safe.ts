import "server-only";

const SENSITIVE = /(token|secret|password|authorization|cookie|email|phone|address|card|key)/i;

// Logs only non-sensitive fields; anything that looks personal or secret is dropped.
export function logSafe(message: string, details: Record<string, unknown> = {}): void {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE.test(k)) continue;
    safe[k] = typeof v === "object" && v !== null ? "[object]" : v;
  }
  console.info(message, safe);
}
