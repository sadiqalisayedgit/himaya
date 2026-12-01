/**
 * M13: false alarms found by the read-only run on a real, carefully built app (M12, docs/AUDIT.md
 * §11). This project reproduces its patterns with Himaya's own code and names (nothing copied):
 * an admin check through a membership table and a helper that ends the request, a shared helper the
 * actions call, page loaders that check before loading, public sign-in and two-step actions, a table
 * whose rules limit reads to the owner, and tables that are public by design. None of it is a Fix now
 * problem; a genuinely unguarded admin action still is.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";

const PKG = JSON.stringify({
  name: "lookalike-shop",
  dependencies: { next: "16.0.1", "@supabase/supabase-js": "2.50.0", "@supabase/ssr": "0.6.0" },
});

const FILES: Record<string, string> = {
  "lib/db/server.ts": `import "server-only";
import { createServerClient } from "@supabase/ssr";
export async function serverDb() {
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", { cookies: { getAll: () => [], setAll: () => undefined } });
}
`,
  "lib/db/service.ts": `import "server-only";
import { createClient } from "@supabase/supabase-js";
export function serviceDb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");
}
`,
  "lib/auth/manager.ts": `import "server-only";
import { notFound, redirect } from "next/navigation";
import { serverDb } from "@/lib/db/server";

export type ManagerCheck = { ok: true; userId: string } | { ok: false; reason: "signed_out" | "not_manager" | "needs_code" };

export async function checkManager(): Promise<ManagerCheck> {
  const db = await serverDb();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  const userId = claims?.sub;
  if (!userId) return { ok: false, reason: "signed_out" };
  const { data: row } = await db.from("admin_members").select("level").eq("user_id", userId).maybeSingle();
  if (!row) return { ok: false, reason: "not_manager" };
  if (claims.aal === "aal2") return { ok: true, userId };
  return { ok: false, reason: "needs_code" };
}

export async function requireManager(): Promise<{ userId: string }> {
  const check = await checkManager();
  if (check.ok) return { userId: check.userId };
  if (check.reason === "signed_out") redirect("/login");
  if (check.reason === "not_manager") notFound();
  redirect("/admin/verify");
}

export async function requireManagerPage(): Promise<{ userId: string }> {
  return requireManager();
}
`,
  "lib/admin/kit.ts": `import "server-only";
import { requireManager } from "@/lib/auth/manager";
import { serviceDb } from "@/lib/db/service";
export async function applyChange(rawId: unknown, status: string): Promise<string | null> {
  const { userId } = await requireManager();
  const id = String(rawId);
  const { error } = await serviceDb().from("orders").update({ status, changed_by: userId }).eq("id", id);
  return error ? "Try again." : null;
}
`,
  "app/login/actions.ts": `"use server";
import { redirect } from "next/navigation";
import { serverDb } from "@/lib/db/server";
export async function sendCode(formData: FormData): Promise<void> {
  const db = await serverDb();
  await db.auth.signInWithOtp({ email: String(formData.get("email") ?? "") });
}
export async function logOut(): Promise<void> {
  const db = await serverDb();
  await db.auth.signOut({ scope: "global" });
  redirect("/");
}
`,
  "app/admin/verify/actions.ts": `"use server";
import { serverDb } from "@/lib/db/server";
export async function verifyCode(formData: FormData): Promise<{ ok: boolean }> {
  const db = await serverDb();
  const { error } = await db.auth.mfa.challengeAndVerify({ factorId: String(formData.get("factor")), code: String(formData.get("code")) });
  return { ok: !error };
}
`,
  "app/admin/(area)/layout.tsx": `import type { ReactNode } from "react";
import { logOut } from "@/app/login/actions";
import { requireManagerPage } from "@/lib/auth/manager";
export default function Layout({ children }: { children: ReactNode }) {
  return <Gate>{children}</Gate>;
}
async function Gate({ children }: { children: ReactNode }) {
  await requireManagerPage();
  return <div><form action={logOut}><button>Log out</button></form>{children}</div>;
}
`,
  "components/admin/OrderList.tsx": `import { requireManagerPage } from "@/lib/auth/manager";
import { serverDb } from "@/lib/db/server";
export async function OrderList() {
  await requireManagerPage();
  const db = await serverDb();
  const { data } = await db.from("orders").select("id, status");
  return <ul>{(data ?? []).map((o) => <li key={o.id}>{o.status}</li>)}</ul>;
}
`,
  "app/admin/(area)/orders/page.tsx": `import { OrderList } from "@/components/admin/OrderList";
export default function Page() {
  return <OrderList />;
}
`,
  "app/admin/(area)/orders/actions.ts": `"use server";
import { requireManager } from "@/lib/auth/manager";
import { applyChange } from "@/lib/admin/kit";
import { serviceDb } from "@/lib/db/service";
export async function packOrder(formData: FormData): Promise<string | null> {
  return applyChange(formData.get("id"), "packed");
}
export async function orderDetails(formData: FormData) {
  const { userId } = await requireManager();
  const { data } = await serviceDb().from("orders").select("status, total").eq("id", String(formData.get("id"))).maybeSingle();
  return { data, viewedBy: userId };
}
`,
  "app/account/saved/actions.ts": `"use server";
import { serverDb } from "@/lib/db/server";
export async function isSaved(itemId: string): Promise<boolean> {
  const db = await serverDb();
  const { data: auth } = await db.auth.getClaims();
  if (!auth?.claims?.sub) return false;
  const { data } = await db.from("saved_items").select("item_id").eq("item_id", itemId).maybeSingle();
  return Boolean(data);
}
`,
  "supabase/migrations/20261101000000_init.sql": `create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  status text not null default 'new',
  total integer not null default 0,
  changed_by uuid
);
alter table public.orders enable row level security;
create policy "orders: own" on public.orders for select to authenticated using (user_id = (select auth.uid()));

create table public.admin_members (user_id uuid primary key references auth.users (id), level text not null default 'staff');
alter table public.admin_members enable row level security;
create policy "admin_members: own row" on public.admin_members for select to authenticated using (user_id = (select auth.uid()));

create table public.saved_items (
  user_id uuid not null references auth.users (id) default auth.uid(),
  item_id uuid not null,
  primary key (user_id, item_id)
);
alter table public.saved_items enable row level security;
create policy "saved_items: own" on public.saved_items for select to authenticated using (user_id = (select auth.uid()));

create table public.shop_settings_public (
  id boolean primary key default true check (id),
  contact_number text not null default '',
  delivery_fee integer not null default 0
);
alter table public.shop_settings_public enable row level security;
create policy "anyone reads shop settings" on public.shop_settings_public for select to anon, authenticated using (true);

create table public.closed_days (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  note text not null default ''
);
alter table public.closed_days enable row level security;
create policy "anyone reads closed days" on public.closed_days for select to anon, authenticated using (true);
`,
};

async function project(files: Record<string, string>): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-realworld-"));
  try {
    for (const [p, t] of Object.entries({ "package.json": PKG, ...files })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    return await scan(d, {
      online: false,
      checks: ["ACCESS-01", "ACCESS-02", "ACCESS-03", "DATA-02"],
    });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const serious = (r: ScanResult) =>
  r.findings
    .filter((f) => f.severity === "critical" || f.severity === "high")
    .map(
      (f) => `${f.checkId} ${f.location.file}:${f.location.line} ${f.evidence.text.slice(0, 60)}`,
    );

describe("false alarms from a real app (M12 → M13)", () => {
  it("a carefully guarded app has no serious finding", async () => {
    const r = await project(FILES);
    expect(serious(r)).toEqual([]);
    expect(r.ranked.fixNow).toEqual([]);
  }, 60_000);

  it("an admin action with no check is still caught", async () => {
    const r = await project({
      ...FILES,
      "app/admin/(area)/orders/unguarded.ts": `"use server";
import { serviceDb } from "@/lib/db/service";
export async function wipeOrder(formData: FormData): Promise<void> {
  await serviceDb().from("orders").delete().eq("id", String(formData.get("id")));
}
`,
    });
    expect(r.findings.map((f) => `${f.checkId} ${f.location.file}`)).toContain(
      "ACCESS-02 app/admin/(area)/orders/unguarded.ts",
    );
  }, 60_000);

  it("a public-read rule on a table that holds people's data is still Fix now", async () => {
    const r = await project({
      ...FILES,
      "supabase/migrations/20261102000000_open.sql": `create policy "anyone reads orders" on public.orders for select to anon using (true);\n`,
    });
    expect(serious(r).some((s) => s.startsWith("DATA-02 ") && s.includes("orders"))).toBe(true);
  }, 60_000);
});
