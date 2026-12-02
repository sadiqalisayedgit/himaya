/**
 * `himaya answer <finding-id> yes|no [folder] [--reason TEXT]`: the owner answers a "Needs your
 * answer" question (docs/DECISIONS.md, Dec 2026). The finding is re-found by a fresh scan, never
 * trusted from a stored ID, and must be a database rule. The answer goes into himaya.md under
 * `answers:` (a protected file: CI needs a code owner's approval to change it).
 */
import { flagString, type Args } from "./args.js";
import { scan } from "../engine/scan.js";
import { stripControl } from "../engine/text.js";
import { addToProfileList, HuntRefused } from "../hunt/merge.js";
import { ANSWER_TEXT } from "../copy/report.js";
import { ruleFingerprint } from "../engine/rank.js";

const out = (s: string) => void process.stdout.write(`${stripControl(s)}\n`);
const err = (s: string) => void process.stderr.write(`${stripControl(s)}\n`);

export async function answerCommand(args: Args): Promise<number> {
  const [id, said, folder = "."] = args.positionals;
  const intended = said === "yes" ? true : said === "no" ? false : null;
  if (!id || intended === null) {
    err(ANSWER_TEXT.usage);
    return 1;
  }
  const m = /^([A-Z]+-\d{2}):[0-9a-f]{6,}$/.exec(id);
  const check = m?.[1];
  if (!check) {
    err(ANSWER_TEXT.badId);
    return 1;
  }
  const reason = (flagString(args, "reason") ?? "").trim().slice(0, 300);
  if (intended && !reason) {
    err(ANSWER_TEXT.needReason);
    return 1;
  }
  // With promises, so a finding that already breaks a confirmed promise is known as such.
  const r = await scan(folder, { online: false, checks: [check], promises: true });
  const hidden = r.ranked.ignored.find((x) => x.finding.id === id);
  if (hidden) {
    // Answered already for this version of the rule (a stale "intended" answer is asked again),
    // or on the ignore list.
    err(
      hidden.reason.startsWith("You answered") ? ANSWER_TEXT.already(id) : ANSWER_TEXT.ignored(id),
    );
    return 1;
  }
  const items = [
    ...r.ranked.fixNow,
    ...r.ranked.needsAnswer,
    ...r.ranked.worthALook,
    ...r.ranked.later,
  ];
  const item = items.find((i) => i.findings.some((f) => f.id === id));
  const finding = item?.findings.find((f) => f.id === id);
  if (!finding || finding.basis !== "database") {
    err(ANSWER_TEXT.notAQuestion(id));
    return 1;
  }
  if (item?.bucket === "fix-now") {
    // Answered "not intended" already, or it breaks a promise you confirmed: nothing to ask.
    err(finding.breaksPromises?.length ? ANSWER_TEXT.breaksPromise(id) : ANSWER_TEXT.already(id));
    return 1;
  }
  const question = finding.question ?? finding.title;
  try {
    addToProfileList(folder, "answers", {
      id,
      intended,
      ...(reason ? { reason } : {}),
      rule: ruleFingerprint(finding),
    });
  } catch (e) {
    if (e instanceof HuntRefused) {
      err(e.message);
      return 1;
    }
    throw e;
  }
  out(intended ? ANSWER_TEXT.savedYes(question) : ANSWER_TEXT.savedNo(question));
  return 0;
}
