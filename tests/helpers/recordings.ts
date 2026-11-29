/**
 * Test helper: cut a copied universal-loop recording down to one lead and its files, for tests that
 * examine only that lead. Runs the same engine on less work, which keeps the suite inside its
 * two-minute budget.
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function onlyLead(dir: string, id: string): void {
  const leadsDir = join(dir, "leads");
  for (const f of readdirSync(leadsDir)) {
    const p = join(leadsDir, f);
    const data = JSON.parse(readFileSync(p, "utf8")) as { leads: { id: string }[] };
    writeFileSync(p, JSON.stringify({ ...data, leads: data.leads.filter((l) => l.id === id) }));
  }
  const keep = `${id.toLowerCase()}-`;
  for (const sub of ["reproductions", "variants", "fixes"])
    for (const f of readdirSync(join(dir, sub))) if (!f.startsWith(keep)) rmSync(join(dir, sub, f));
}
