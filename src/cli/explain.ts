/** `himaya explain <finding-id | check-id> [folder]` and `himaya profile --template`. */
import type { Args } from "./args.js";
import { scan } from "../engine/scan.js";
import { CHECKS } from "../engine/checks-list.js";
import { stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { EXPLAIN_TEXT, PROFILE_TEMPLATE } from "../copy/init.js";

const clean = (s: string) => maskSecrets(stripControl(s));

export async function explainText(id: string, folder: string): Promise<string | null> {
  const wanted = id.trim();
  // Only the check the ID names needs to run (with the promises, which may share its cause).
  const check = wanted.split(":")[0]?.toUpperCase() ?? "";
  const known = CHECKS.some((c) => c.id === check);
  const r = await scan(folder, {
    online: false,
    ...(known ? { checks: [check], promises: true } : {}),
  });
  const byId = r.findings.find((f) => f.id.toLowerCase() === wanted.toLowerCase());
  const ofCheck = r.findings.filter((f) => f.checkId === wanted.toUpperCase());
  const f = byId ?? ofCheck[0];
  if (!f) return null;
  const lines = [
    `${f.id} · ${clean(f.title)}`,
    EXPLAIN_TEXT.where(f.location.file, f.location.line),
    EXPLAIN_TEXT.severity(f.severity, f.severityReason ? clean(f.severityReason) : undefined),
    "",
    clean(f.explanation),
    "",
    EXPLAIN_TEXT.evidence(f.evidence.text),
  ];
  if (f.breaksPromises?.length) lines.push(EXPLAIN_TEXT.breaks(f.breaksPromises));
  if (f.fix.humanStep) lines.push(EXPLAIN_TEXT.human(clean(f.fix.humanStep)));
  lines.push(f.fix.available ? EXPLAIN_TEXT.fix(f.id) : EXPLAIN_TEXT.noFix);
  if (!byId && ofCheck.length > 1) lines.push(EXPLAIN_TEXT.others(ofCheck.length - 1));
  return lines.join("\n") + "\n";
}

export async function explainCommand(args: Args): Promise<number> {
  const [id, folder] = args.positionals;
  if (!id) {
    process.stderr.write(EXPLAIN_TEXT.usage + "\n");
    return 2;
  }
  const text = await explainText(id, folder ?? ".");
  if (text === null) {
    const check = CHECKS.find((c) => c.id === id.split(":")[0]?.toUpperCase());
    process.stdout.write(
      EXPLAIN_TEXT.notFound(stripControl(id), check && !id.includes(":") ? check.title : null) +
        "\n",
    );
    return 1;
  }
  process.stdout.write(text);
  return 0;
}

export function profileCommand(args: Args): number {
  if (!args.flags.has("template")) {
    process.stderr.write(EXPLAIN_TEXT.templateUsage + "\n");
    return 2;
  }
  process.stdout.write(PROFILE_TEMPLATE);
  return 0;
}
