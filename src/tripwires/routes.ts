/**
 * The app's own routes, read from the file layout (App Router `app/**` and Pages Router
 * `pages/**`), so a decoy is never a path the app really serves.
 */
import type { ProjectFile } from "../engine/files.js";

/** A route as a list of segments; `*` matches one segment, `**` matches the rest. */
export type RoutePattern = string[];

const GROUP = /^\(.*\)$/;
const PRIVATE = /^_/;

function segmentPattern(seg: string): string {
  if (/^\[\[?\.\.\..*\]\]?$/.test(seg)) return "**";
  if (/^\[.*\]$/.test(seg)) return "*";
  return seg;
}

export function appRoutes(files: readonly ProjectFile[]): RoutePattern[] {
  const out: RoutePattern[] = [];
  for (const f of files) {
    const p = f.path.replace(/^src\//, "");
    let m = /^app\/(.*?)(?:^|\/)?(page|route)\.(tsx?|jsx?|mdx?)$/.exec(p);
    if (m) {
      const segs = (m[1] ?? "").split("/").filter((s) => s && !GROUP.test(s) && !s.startsWith("@"));
      if (segs.some((s) => PRIVATE.test(s))) continue;
      out.push(segs.map(segmentPattern));
      continue;
    }
    m = /^pages\/(.*)\.(tsx?|jsx?|mdx?)$/.exec(p);
    if (m) {
      const segs = (m[1] ?? "").split("/").filter(Boolean);
      if (segs[0]?.startsWith("_")) continue;
      if (segs[segs.length - 1] === "index") segs.pop();
      out.push(segs.map(segmentPattern));
    }
  }
  return out;
}

export function matchesRoute(path: string, routes: readonly RoutePattern[]): boolean {
  const segs = path.split("/").filter(Boolean);
  return routes.some((r) => {
    for (let i = 0; i < r.length; i++) {
      if (r[i] === "**") return true;
      if (i >= segs.length) return false;
      if (r[i] !== "*" && r[i] !== segs[i]) return false;
    }
    return r.length === segs.length;
  });
}
