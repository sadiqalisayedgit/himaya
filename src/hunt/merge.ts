/**
 * `himaya hunt check`: AI hunts, the engine convicts, the owner decides (docs/ARCHITECTURE.md:
 * Hunt mode). Every candidate is checked exactly like a saved promise. Results come in three
 * groups and are never findings: "Needs your answer" (the engine found the rule broken; the owner
 * says yes to save it as a promise, or no to dismiss it), "Worth keeping" (held) and "Unverified
 * ideas". Summaries are kept in `.himaya/hunt-<date>.json` (gitignored) so the owner can answer
 * later; candidates files are deleted after the run, but only from `.himaya/hunt-candidates/`.
 */
import { noLinks } from "../engine/links.js";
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
import { join, resolve, sep } from "node:path";
import { isMap, isSeq, parseDocument } from "yaml";
import { createContext } from "../engine/scan.js";
import { isRecord, parseJson } from "../engine/configs.js";
import { PROFILE_FILE, type Profile } from "../engine/profile.js";
import { parsePromises, type PromiseSpec } from "../promises/schema.js";
import { checkPromises } from "../promises/check.js";
import { readBack } from "../promises/readback.js";
import { stripControl } from "../engine/text.js";
import { parseCandidates, ruleKey, sanitise, type Idea } from "./candidates.js";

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
  /** Held back from the lists shown (only five of each are shown). */
  hidden: { worthKeeping: number; ideas: number };
  summaryLine: string;
};

export class HuntRefused extends Error {}

export const CANDIDATES_DIR = ".himaya/hunt-candidates";
const MAX_KEEPING = 5;
const MAX_IDEAS = 5;
const HUNT_FILE = /^hunt-(\d{4}-\d{2}-\d{2})\.json$/;

/** A saved entry (promise or dismissal) back to a spec, checked on its own. */
function specOf(entry: unknown): PromiseSpec | null {
  if (!isRecord(entry)) return null;
  // A dismissal also carries the owner's reason; it isn't part of the rule.
  const clean = sanitise(Object.fromEntries(Object.entries(entry).filter(([k]) => k !== "reason")));
  const spec = clean ? parsePromises([clean]).promises[0] : undefined;
  return spec && spec.kind !== "unchecked" ? spec : null;
}

/** Rule keys of saved promises and dismissed suggestions, each read on its own. */
function knownRules(profile: Profile): { rules: Set<string>; ids: Set<string> } {
  const rules = new Set<string>();
  const ids = new Set<string>();
  for (const p of parsePromises(profile.promises).promises) {
    rules.add(ruleKey(p));
    ids.add(p.id);
  }
  for (const d of profile.huntDismissed) {
    const spec = specOf(d);
    if (spec) rules.add(ruleKey(spec));
  }
  return { rules, ids };
}

export function huntSummaryLine(
  r: Pick<HuntResult, "needsAnswer" | "worthKeeping" | "ideas" | "dropped" | "hidden">,
): string {
  const keep = r.worthKeeping.length + r.hidden.worthKeeping;
  const ideas = r.ideas.length + r.hidden.ideas;
  return `Himaya hunt: ${r.needsAnswer.length} need${r.needsAnswer.length === 1 ? "s" : ""} your answer · ${keep} worth keeping · ${ideas} unverified idea${ideas === 1 ? "" : "s"} · ${r.dropped.length} dropped`;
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
    const fresh = parsed.candidates.filter((c) => !known.rules.has(ruleKey(c.spec)));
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
      hidden: {
        worthKeeping: Math.max(0, worthKeeping.length - MAX_KEEPING),
        ideas: Math.max(0, parsed.ideas.length - MAX_IDEAS),
      },
      summaryLine: "",
    };
    result.summaryLine = huntSummaryLine(result);
    saveSummary(ctx.root, { needsAnswer, worthKeeping }, now);
    return result;
  } finally {
    await dispose();
  }
}

type Saved = { needsAnswer: HuntItem[]; worthKeeping: HuntItem[] };

/** One summary file, read as data; a folder or link in its place is ignored. */
function readSummary(root: string, name: string): Saved {
  const rel = `.himaya/${name}`;
  const path = join(root, rel);
  try {
    if (!noLinks(root, rel) || !lstatSync(path).isFile())
      return { needsAnswer: [], worthKeeping: [] };
  } catch {
    return { needsAnswer: [], worthKeeping: [] };
  }
  const parsed = parseJson(readFileSync(path, "utf8"));
  const v = parsed.ok && isRecord(parsed.value) ? parsed.value : {};
  const items = (x: unknown): HuntItem[] =>
    (Array.isArray(x) ? x : []).filter(isRecord).flatMap((i) => {
      const spec = specOf(i.raw);
      return typeof i.id === "string" && spec && spec.id === i.id && isRecord(i.raw)
        ? [{ id: i.id, surface: null, raw: i.raw, readBack: readBack(spec) }]
        : [];
    });
  return { needsAnswer: items(v.needsAnswer), worthKeeping: items(v.worthKeeping) };
}

/** Every summary dated today or earlier (a file dated in the future is ignored). */
function allSummaries(root: string, now = new Date()): Saved {
  const dir = join(root, ".himaya");
  const out: Saved = { needsAnswer: [], worthKeeping: [] };
  if (!existsSync(dir) || !noLinks(root, ".himaya")) return out;
  const today = now.toISOString().slice(0, 10);
  for (const name of readdirSync(dir).sort()) {
    const m = HUNT_FILE.exec(name);
    if (!m?.[1] || m[1] > today) continue;
    const s = readSummary(root, name);
    out.needsAnswer.push(...s.needsAnswer);
    out.worthKeeping.push(...s.worthKeeping);
  }
  return out;
}

/**
 * Keeps the summary in `.himaya/hunt-<date>.json`, out of git; never through a link. A second hunt
 * on the same day adds to that day's file, so earlier suggestions can still be answered.
 */
function saveSummary(root: string, r: Saved, now: Date): void {
  const name = `hunt-${now.toISOString().slice(0, 10)}.json`;
  const rel = `.himaya/${name}`;
  if (!noLinks(root, rel) || !noLinks(root, ".gitignore"))
    throw new HuntRefused(`${rel} or .gitignore goes through a link, so Himaya won't write it.`);
  const ignore = join(root, ".gitignore");
  const text = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  if (!/^\/?\.himaya\/hunt-\*\.json$/m.test(text))
    appendFileSync(ignore, `${text && !text.endsWith("\n") ? "\n" : ""}.himaya/hunt-*.json\n`);
  mkdirSync(join(root, ".himaya"), { recursive: true });
  const before = readSummary(root, name);
  const merge = (old: HuntItem[], add: HuntItem[]) => {
    const keyOf = (i: HuntItem) => {
      const spec = specOf(i.raw);
      return spec ? ruleKey(spec) : i.id;
    };
    const seen = new Set(add.map(keyOf));
    return [...old.filter((i) => !seen.has(keyOf(i))), ...add];
  };
  const keep = (i: HuntItem) => ({
    id: i.id,
    raw: i.raw,
    ...(i.firstFailure ? { firstFailure: i.firstFailure } : {}),
  });
  writeFileSync(
    join(root, rel),
    JSON.stringify(
      {
        format: 1,
        needsAnswer: merge(before.needsAnswer, r.needsAnswer).map(keep),
        worthKeeping: merge(before.worthKeeping, r.worthKeeping).map(keep),
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * Deletes a candidates file after the run, but only a plain file in `.himaya/hunt-candidates/`
 * (where the skill writes them): never anything else the command was pointed at.
 */
export function deleteCandidates(root: string, file: string): boolean {
  try {
    const abs = resolve(file);
    const dir = join(realpathSync(root), CANDIDATES_DIR);
    if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) return false;
    if (lstatSync(abs).isSymbolicLink() || !lstatSync(abs).isFile()) return false;
    if (!realpathSync(abs).startsWith(realpathSync(dir) + sep)) return false;
    unlinkSync(abs);
    return true;
  } catch {
    return false;
  }
}

/** Suggestions still waiting for the owner, across every hunt (not saved, not dismissed). */
export function pendingHunt(root: string, profile: Profile, now = new Date()): number {
  const known = knownRules(profile).rules;
  const waiting = new Set<string>();
  for (const i of allSummaries(root, now).needsAnswer) {
    const spec = specOf(i.raw);
    if (spec && !known.has(ruleKey(spec))) waiting.add(ruleKey(spec));
  }
  return waiting.size;
}

/** Adds one entry to a list in himaya.md's YAML block, keeping the rest of the file as it is. */
export function addToProfileList(
  root: string,
  key: "promises" | "hunt_dismissed" | "answers",
  entry: Record<string, unknown>,
): void {
  const path = join(root, PROFILE_FILE);
  if (!noLinks(root, PROFILE_FILE) || !existsSync(path) || !lstatSync(path).isFile())
    throw new HuntRefused("There's no himaya.md Himaya can safely update.");
  const markdown = readFileSync(path, "utf8");
  const block = /^```(ya?ml)[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m;
  const m = block.exec(markdown);
  if (!m) throw new HuntRefused("himaya.md has no YAML block to add this to.");
  const doc = parseDocument(m[2] ?? "");
  if (doc.errors.length)
    throw new HuntRefused("himaya.md's YAML can't be read, so Himaya left it alone.");
  const list = doc.get(key);
  if (list === undefined || list === null) doc.set(key, doc.createNode([entry]));
  else {
    // An answer replaces an earlier one for the same finding (answering again after it changed).
    const items = doc.getIn([key]);
    if (key === "answers" && isSeq(items)) {
      const at = items.items.findIndex((it) => isMap(it) && it.get("id") === entry.id);
      if (at >= 0) items.items.splice(at, 1);
    }
    doc.addIn([key], doc.createNode(entry));
  }
  const fence = m[1] ?? "yaml";
  writeFileSync(
    path,
    markdown.replace(
      block,
      () =>
        "```" + fence + "\n" + doc.toString({ flowCollectionPadding: false, lineWidth: 0 }) + "```",
    ),
  );
}

/** The suggestion with this id from any hunt, re-checked from its rule (never trusted as stored). */
function findSuggestion(root: string, id: string): PromiseSpec {
  const all = allSummaries(root);
  const item = [...all.needsAnswer, ...all.worthKeeping].reverse().find((i) => i.id === id);
  const spec = item ? specOf(item.raw) : null;
  if (!spec) throw new HuntRefused(`There's no hunt suggestion "${id}" to answer.`);
  return spec;
}

/** The parameters to write into himaya.md: only what the kind allows, from the checked rule. */
function paramsOf(root: string, id: string): Record<string, unknown> {
  const all = allSummaries(root);
  const raw = [...all.needsAnswer, ...all.worthKeeping].reverse().find((i) => i.id === id)?.raw;
  const clean = raw ? sanitise(raw) : null;
  if (!clean) throw new HuntRefused(`The suggestion "${id}" isn't a valid promise.`);
  return Object.fromEntries(Object.entries(clean).filter(([k]) => k !== "id"));
}

/**
 * The owner said yes: save the suggestion as a promise. Its sentence is the engine's own reading
 * of the rule (the one the owner saw), never anything a hunter wrote.
 */
export function confirmSuggestion(root: string, id: string): string {
  const spec = findSuggestion(root, id);
  const { ctx, dispose } = createContext(root, { online: false, checks: [] });
  void dispose();
  const known = knownRules(ctx.profile);
  if (known.rules.has(ruleKey(spec)))
    throw new HuntRefused(`This rule is already in himaya.md (saved or dismissed).`);
  if (known.ids.has(spec.id))
    throw new HuntRefused(`himaya.md already has a promise called ${spec.id}.`);
  const reading = readBack(spec);
  addToProfileList(root, "promises", { id: spec.id, says: reading, ...paramsOf(root, id) });
  return reading;
}

/** The owner said no: record it so it isn't suggested again. */
export function dismissSuggestion(root: string, id: string, reason: string): void {
  const spec = findSuggestion(root, id);
  const { ctx, dispose } = createContext(root, { online: false, checks: [] });
  void dispose();
  if (knownRules(ctx.profile).rules.has(ruleKey(spec)))
    throw new HuntRefused(`This rule is already in himaya.md (saved or dismissed).`);
  addToProfileList(root, "hunt_dismissed", {
    id: spec.id,
    ...paramsOf(root, id),
    reason: stripControl(reason).slice(0, 300) || "The owner said this isn't a rule.",
  });
}
