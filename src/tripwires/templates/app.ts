/**
 * The code `himaya tripwire add` writes into the user's Next.js app (docs/ARCHITECTURE.md:
 * Tripwires). Observe only: the middleware always lets the request through unchanged, so a decoy
 * path gets the app's own 404 and a replayed lure gets the app's own answer (its normal 401 on
 * protected routes), byte for byte. The alert is sent after the response, from the owner's app to
 * the owner's webhook. No dependencies; under 150 lines; readable by the owner.
 */

export type TripwireConfig = {
  decoys: { id: string; path: string }[];
  lure: { id: string; name: string };
};

export const TRIPWIRE_FILE = "himaya/tripwire.ts";
export const MIDDLEWARE_FILE = "middleware.ts";
export const LURE_FILE = "himaya/Lure.tsx";

/** Matches a JS string literal's content safely (paths and names are validated before this). */
const lit = (s: string) => JSON.stringify(s);

export function tripwireSource(c: TripwireConfig): string {
  return `// Himaya tripwires: decoys that alert you when attack tools probe this app.
// Written by \`himaya tripwire add\`. Observe only: requests always continue unchanged,
// so traps answer exactly like the rest of the app. Alerts go only to HIMAYA_ALERT_WEBHOOK.
// No dependencies. Check with \`npx himaya tripwire test\`.

const DECOYS: { id: string; path: string }[] = ${JSON.stringify(c.decoys)};
const LURE_ID = ${lit(c.lure.id)};
const MAX_PER_MINUTE = 5; // per running instance of the app

let windowStart = 0;
let sentInWindow = 0;
let suppressed = 0;

type Hit = { tripwire: string; path: string; method: string; userAgent: string; ip: string };
type Deps = { send: typeof fetch; now: () => number; log: (line: string) => void };

/** First address from the proxy header, shortened to /24 (IPv4) or /48 (IPv6) unless opted in. */
function clientIp(headers: Headers): string {
  let raw = (headers.get("x-forwarded-for") ?? headers.get("x-real-ip") ?? "").split(",")[0]?.trim() ?? "";
  if (process.env.HIMAYA_ALERT_FULL_IP === "1") return raw.slice(0, 64);
  const v4 = /^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.\\d{1,3}(:\\d+)?$/.exec(raw);
  if (v4) return \`\${v4[1]}.\${v4[2]}.\${v4[3]}.0/24\`;
  raw = (raw.replace(/^\\[([^\\]]+)\\](:\\d+)?$/, "$1").split("%")[0] ?? "").toLowerCase();
  if (!/^[0-9a-f:]+$/.test(raw) || !raw.includes(":")) return raw ? "hidden" : "";
  const [head = "", tail] = raw.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  if (full.length !== 8) return "hidden";
  return full.slice(0, 3).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/48";
}

/** The lure value from the app's environment, read by name so Next.js can include it. */
function lureValue(): string {
  const v = process.env.${c.lure.name};
  return typeof v === "string" && v.length >= 24 ? v : "";
}

async function carriesLure(request: Request, url: URL): Promise<boolean> {
  const lure = lureValue();
  if (!lure) return false;
  if (url.search.includes(lure)) return true;
  for (const [, value] of request.headers) if (value.includes(lure)) return true;
  const type = request.headers.get("content-type") ?? "";
  const size = Number(request.headers.get("content-length") ?? "0");
  if (!request.body || size <= 0 || size > 65536 || !/form|json|text/.test(type)) return false;
  try {
    return (await request.clone().text()).includes(lure);
  } catch {
    return false;
  }
}

/** Records the hit as a security event and, if set, posts it to the owner's own webhook. */
async function alert(hit: Hit, d: Deps): Promise<void> {
  const event = { event: "tripwire.hit", time: new Date(d.now()).toISOString(), ...hit };
  d.log(\`security:tripwire.hit \${JSON.stringify(event)}\`);
  const now = d.now();
  let summary = "";
  if (now - windowStart > 60_000) {
    if (suppressed > 0) summary = \` (and \${suppressed} more in the last minute)\`;
    windowStart = now;
    sentInWindow = 0;
    suppressed = 0;
  }
  if (sentInWindow >= MAX_PER_MINUTE) {
    suppressed++;
    return;
  }
  sentInWindow++;
  const webhook = process.env.HIMAYA_ALERT_WEBHOOK;
  if (!webhook || !/^https:\\/\\//.test(webhook)) return;
  // The path comes from the request: no mentions, no markup.
  const safe = hit.path.replace(/[&<>@]/g, "_").slice(0, 200);
  const text = \`Himaya tripwire \${hit.tripwire} was hit: \${hit.method} \${safe}\${summary}\`;
  try {
    await d.send(webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // text: Slack; content and allowed_mentions: Discord.
      body: JSON.stringify({ text, content: text, allowed_mentions: { parse: [] }, ...event }),
    });
  } catch {
    // An alert that can't be sent never affects the app.
  }
}

/** Checks one request; never changes it. Call it without waiting (event.waitUntil). */
export async function tripwire(request: Request, deps: Partial<Deps> = {}): Promise<void> {
  const d: Deps = { send: deps.send ?? fetch, now: deps.now ?? Date.now, log: deps.log ?? console.warn };
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\\/+$/, "") || "/";
    const decoy = DECOYS.find((x) => x.path === path);
    const id = decoy ? decoy.id : (await carriesLure(request, url)) ? LURE_ID : null;
    if (!id) return;
    const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 200);
    await alert({ tripwire: id, path, method: request.method, userAgent, ip: clientIp(request.headers) }, d);
  } catch {
    // Tripwires never break the app.
  }
}
`;
}

export function middlewareSource(): string {
  return `// Himaya tripwires (see himaya/tripwire.ts). Every request continues unchanged.
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { tripwire } from "./himaya/tripwire";

export function middleware(request: NextRequest, event: NextFetchEvent) {
  event.waitUntil(tripwire(request));
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
`;
}

/** A client component that puts the lure in the browser bundle. It renders nothing. */
export function lureSource(name: string): string {
  return `"use client";
// Himaya tripwire lure: a decoy key that grants nothing. Anyone who copies it from this page
// and sends it back is replaying a scraped key, and the owner gets an alert.
export function HimayaLure() {
  return <meta name="x-app-config" content={process.env.${name} ?? ""} />;
}
`;
}
