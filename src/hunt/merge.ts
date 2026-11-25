/**
 * `himaya hunt check`: AI hunts, the engine convicts, the owner decides (docs/ARCHITECTURE.md:
 * Hunt mode). Every candidate is checked exactly like a saved promise. Results come in three
 * groups and are never findings: "Needs your answer" (the engine found the rule broken; the owner
 * says yes to save it as a promise, or no to dismiss it), "Worth keeping" (held) and "Unverified
 * ideas". A short summary is kept in `.himaya/hunt-<date>.json` (gitignored) so the owner can
 * answer later; the candidates file itself is deleted after the run.
 */
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { parseDocument } from "yaml";
import { createContext } from "../engine/scan.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { PROFILE_FILE, splitProfile, type Profile } from "../engine/profile.js";
import { parsePromises } from "../promises/schema.js";
import { checkPromises } from "../promises/check.js";
import { readBack } from "../promises/readback.js";
import { parseCandidates, ruleKey, type Idea } from "./candidates.js";

export type HuntItem = {
  id: string;
  surface: string | null;
  raw: Record<string, unknown>;
  readBack: string;
  firstFailure?: string;
  reason?: string;
};

export type HuntResult = {
  needsAnswer: HuntItem[];
  worthKeeping: HuntItem[];
  ideas: Idea[];
  notChecked: HuntItem[];
  dropped: string[];
  alreadyKnown: number;
  summaryLine: string;
};

export class HuntRefused extends Error {}

const MAX_KEEPING = 5;
const MAX_IDEAS = 5;
const HUNT_FILE = /^hunt-\d{4}-\d{2}-\d{2}\.json$/;

/** No part of `rel` under `root` may be a link. */
function noLinks(root: string, rel: string): boolean {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return false;
    } catch {
      return true;
    }
  }
  return true;
}

/** Rule keys of saved promises and dismissed suggestions: neither is suggested again. */
function knownRules(profile: Profile): Set<string> {
  const keys = new Set<string>();
  for (const p of parsePromises(profile.promises).promises) keys.add(ruleKey(p));
  const dismissed = profile.huntDismissed
    .filter(isRecord)
    .map((d) =>
      Object.fromEntries(Object.entries(d).filter(([k]) => k !== "reason" && k !== "says")),
    );
  for (const p of parsePromises(dismissed).promises) keys.add(ruleKey(p));
  return keys;
}

export function huntSummaryLine(
  r: Pick<HuntResult, "needsAnswer" | "worthKeeping" | "ideas" | "dropped">,
): string {
  return `Himaya hunt: ${r.needsAnswer.length} need${r.needsAnswer.length === 1 ? "s" : ""} your answer · ${r.worthKeeping.length} worth keeping · ${r.ideas.length} unverified idea${r.ideas.length === 1 ? "" : "s"} · ${r.dropped.length} dropped`;
}

export async function huntCheck(
  root: string,
  candidatesText: string,
  now = new Date(),
): Promise<HuntResult> {
  const parsed = parseCandidates(candidatesText);
  const { ctx, dispose } = createContext(root, { online: false, checks: [] });
  try {
    const known = knownRules(ctx.profile);
    const fresh = parsed.candidates.filter((c) => !known.has(ruleKey(c.spec)));
    const alreadyKnown = parsed.candidates.length - fresh.length;
    // Check the candidates exactly as if they were the owner's promises.
    ctx.profile.promises = fresh.map((c) => c.raw);
    const { results } = await checkPromises(ctx, []);
    const dropped = parsed.dropped.map((d) => d.reason);
    const needsAnswer: HuntItem[] = [];
    const worthKeeping: HuntItem[] = [];
    const notChecked: HuntItem[] = [];
    for (const c of fresh) {
      const r = results.find((x) => x.id === c.spec.id);
      const item: HuntItem = {
        id: c.spec.id,
        surface: c.surface,
        raw: c.raw,
        readBack: readBack(c.spec),
      };
      if (!r) continue;
      if (r.status === "invalid")
        dropped.push(`${c.spec.id}: ${r.reason ?? "names something that doesn't exist"}`);
      else if (r.status === "broken")
        needsAnswer.push({ ...item, firstFailure: r.firstFailure ?? "a case failed" });
      else if (r.status === "kept") worthKeeping.push(item);
      else notChecked.push({ ...item, reason: r.reason ?? "Himaya couldn't check it" });
    }
    const result: HuntResult = {
      needsAnswer,
      worthKeeping: worthKeeping.slice(0, MAX_KEEPING),
      ideas: parsed.ideas.slice(0, MAX_IDEAS),
      notChecked,
      dropped,
      alreadyKnown,
      summaryLine: "",
    };
    result.summaryLine = huntSummaryLine(result);
    saveSummary(ctx.root, result, now);
    return result;
  } finally {
    await dispose();
  }
}

/** Keeps the summary in `.himaya/hunt-<date>.json`, out of git; never through a link. */
function saveSummary(root: string, r: HuntResult, now: Date): void {
  const rel = `.himaya/hunt-${now.toISOString().slice(0, 10)}.json`;
  if (!noLinks(root, rel) || !noLinks(root, ".gitignore"))
    throw new HuntRefused(`${rel} or .gitignore goes through a link, so Himaya won't write it.`);
  const ignore = join(root, ".gitignore");
  const text = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  if (!/^\/?\.himaya\/hunt-\*\.json$/m.test(text))
    appendFileSync(ignore, `${text && !text.endsWith("\n") ? "\n" : ""}.himaya/hunt-*.json\n`);
  mkdirSync(join(root, ".himaya"), { recursive: true });
  const keep = (i: HuntItem) => ({
    id: i.id,
    raw: i.raw,
    readBack: i.readBack,
    ...(i.firstFailure ? { firstFailure: i.firstFailure } : {}),
  });
  writeFileSync(
    join(root, rel),
    JSON.stringify(
      {
        format: 1,
        summaryLine: r.summaryLine,
        needsAnswer: r.needsAnswer.map(keep),
        worthKeeping: r.worthKeeping.map(keep),
        ideas: r.ideas,
        dropped: r.dropped.length,
      },
      null,
      2,
    ) + "\n",
  );
}

/** Deletes the candidates file, but only a plain file inside the project or the temp folder. */
export function deleteCandidates(root: string, file: string): boolean {
  const abs = resolve(file);
  try {
    if (lstatSync(abs).isSymbolicLink() || !lstatSync(abs).isFile()) return false;
    const real = realpathSync(abs);
    const inside = [realpathSync(root), realpathSync(tmpdir())].some((d) =>
      real.startsWith(d + sep),
    );
    if (!inside) return false;
    unlinkSync(abs);
    return true;
  } catch {
    return false;
  }
}

type Saved = { needsAnswer: HuntItem[]; worthKeeping: HuntItem[] };

/** The latest hunt summary, read back as data (only ids, kinds and parameters are used). */
function latestSummary(root: string): Saved | null {
  const dir = join(root, ".himaya");
  if (!existsSync(dir) || !noLinks(root, ".himaya")) return null;
  const files = readdirSync(dir)
    .filter((f) => HUNT_FILE.test(f))
    .sort();
  const last = files[files.length - 1];
  if (!last || !noLinks(root, `.himaya/${last}`)) return null;
  const parsed = parseJson(readFileSync(join(dir, last), "utf8"));
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const items = (x: unknown): HuntItem[] =>
    (Array.isArray(x) ? x : []).filter(isRecord).flatMap((i) =>
      typeof i.id === "string" && isRecord(i.raw)
        ? [
            {
              id: i.id,
              surface: null,
              raw: i.raw,
              readBack: typeof i.readBack === "string" ? i.readBack : "",
            },
          ]
        : [],
    );
  return {
    needsAnswer: items(parsed.value.needsAnswer),
    worthKeeping: items(parsed.value.worthKeeping),
  };
}

/** Suggestions from the latest hunt still waiting for the owner (not saved, not dismissed). */
export function pendingHunt(root: string, profile: Profile): number {
  const saved = latestSummary(root);
  if (!saved) return 0;
  const known = knownRules(profile);
  return saved.needsAnswer.filter((i) => {
    const spec = parsePromises([i.raw]).promises[0];
    return spec !== undefined && !known.has(ruleKey(spec));
  }).length;
}

/** Adds one entry to a list in himaya.md's YAML block, keeping the rest of the file as it is. */
function addToProfileList(
  root: string,
  key: "promises" | "hunt_dismissed",
  entry: Record<string, unknown>,
): void {
  const path = join(root, PROFILE_FILE);
  if (!noLinks(root, PROFILE_FILE) || !existsSync(path))
    throw new HuntRefused("There's no himaya.md Himaya can safely update.");
  const markdown = readFileSync(path, "utf8");
  const { yaml } = splitProfile(markdown);
  if (yaml === null) throw new HuntRefused("himaya.md has no YAML block to add this to.");
  const doc = parseDocument(yaml);
  if (doc.errors.length)
    throw new HuntRefused("himaya.md's YAML can't be read, so Himaya left it alone.");
  if (doc.get(key) === undefined || doc.get(key) === null) doc.set(key, doc.createNode([entry]));
  else doc.addIn([key], doc.createNode(entry));
  const block = /^```ya?ml[ \t]*\r?\n[\s\S]*?^```[ \t]*$/m;
  writeFileSync(
    path,
    markdown.replace(
      block,
      () => "```yaml\n" + doc.toString({ flowCollectionPadding: false }) + "```",
    ),
  );
}

function findItem(root: string, id: string): HuntItem {
  const saved = latestSummary(root);
  const item = [...(saved?.needsAnswer ?? []), ...(saved?.worthKeeping ?? [])].find(
    (i) => i.id === id,
  );
  if (!item) throw new HuntRefused(`There's no hunt suggestion "${id}" in the latest hunt.`);
  const spec = parsePromises([item.raw]).promises[0];
  if (!spec || spec.kind === "unchecked")
    throw new HuntRefused(`The suggestion "${id}" isn't a valid promise.`);
  return item;
}

/**
 * The owner said yes: save the suggestion as a promise. Its sentence is the engine's own reading
 * (the one the owner confirmed), never the hunter's.
 */
export function confirmSuggestion(root: string, id: string): string {
  const item = findItem(root, id);
  addToProfileList(root, "promises", { id: item.id, says: item.readBack, ...withoutId(item.raw) });
  return item.readBack;
}

/** The owner said no: record it so it isn't suggested again. */
export function dismissSuggestion(root: string, id: string, reason: string): void {
  const item = findItem(root, id);
  addToProfileList(root, "hunt_dismissed", {
    id: item.id,
    ...withoutId(item.raw),
    reason: reason.slice(0, 300) || "The owner said this isn't a rule.",
  });
}

function withoutId(raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "id"));
}
