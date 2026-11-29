/** Import specifiers as package names, shared by discovery and the code model. */

/**
 * A Deno-style import as the npm package it names: "npm:stripe@14" and
 * "https://esm.sh/stripe@14?target=deno" are "stripe", "jsr:@supabase/supabase-js@2" and
 * "https://esm.sh/@supabase/supabase-js@2.39.0" are "@supabase/supabase-js". Others are unchanged.
 */
export function packageSpecifier(spec: string): string {
  const m =
    /^(?:npm:|jsr:)(@[^/@]+\/[^/@]+|[^/@]+)(?:@[^/]*)?(\/.*)?$/.exec(spec) ??
    /^https:\/\/(?:esm\.sh|cdn\.skypack\.dev|cdn\.jsdelivr\.net\/npm|unpkg\.com)\/(?:v\d+\/)?(@[^/@?]+\/[^/@?]+|[^/@?]+)(?:@[^/?]*)?(\/[^?]*)?(?:\?.*)?$/.exec(
      spec,
    );
  if (!m?.[1]) return spec;
  const sub = m[2] && !/\.d\.ts$/.test(m[2]) ? m[2] : "";
  return `${m[1]}${sub}`;
}

/** The npm packages a source text imports (Deno-style specifiers included), without subpaths. */
export function importedPackages(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'`]([^"'`]+)["'`]/g)) {
    const spec = packageSpecifier(m[1] ?? "");
    if (spec.startsWith(".") || /^https?:/.test(spec)) continue;
    const name = /^(@[^/]+\/[^/]+|[^/]+)/.exec(spec)?.[1];
    if (name) out.add(name);
  }
  return out;
}
