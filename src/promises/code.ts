/**
 * Code promises, checked statically (docs/PROMISES.md). `no-secrets-in-browser` reuses the SEC-01
 * and SEC-03 detectors; `server-price`, `admin-only-action` and `ai-asks-first` plug in when M6,
 * M5 and M7b land their detectors. Nothing here runs project code.
 */
import type { ScanContext } from "../engine/context.js";
import type { PromiseSpec } from "./schema.js";
import { sec01 } from "../packs/nextjs/checks/sec01.js";
import { sec03 } from "../packs/supabase/checks/sec03.js";

export type CodeResult =
  | { status: "kept"; cases: number }
  | { status: "broken"; cases: number; firstFailure: string }
  | { status: "not-yet"; reason: string };

const NOT_YET: Partial<Record<PromiseSpec["kind"], string>> = {
  "server-price": "Himaya checks this kind with its payments checks (milestone M6).",
  "admin-only-action": "Himaya checks this kind with its access checks (milestone M5).",
  "ai-asks-first": "Himaya checks this kind with its AI checks (milestone M7b).",
};

export async function checkCodePromise(ctx: ScanContext, p: PromiseSpec): Promise<CodeResult> {
  if (p.kind === "no-secrets-in-browser") {
    const found = [...(await sec01.run(ctx)), ...(await sec03.run(ctx))];
    const first = found[0];
    return first
      ? { status: "broken", cases: 2, firstFailure: first.title.replace(/\.$/, "").toLowerCase() }
      : { status: "kept", cases: 2 };
  }
  return { status: "not-yet", reason: NOT_YET[p.kind] ?? "Not checkable by Himaya yet." };
}
