/**
 * What `himaya watch add` writes into the owner's app (docs/ARCHITECTURE.md: Pattern alerts): a
 * migration for `himaya_watch_events` and its one recording function, and a helper with no
 * dependencies that records events and alerts the owner's own webhook. Alerts only: nothing here
 * blocks, slows or locks anyone out. The owner's data stays in the owner's database.
 */

export const WATCH_FILE = "himaya/watch.ts";
export const EDGE_WATCH_FILE = "supabase/functions/_shared/himaya-watch.ts";
export const WATCH_MARK = "// himaya-watch";

export type Thresholds = {
  harvest: { distinct: number; minutes: number };
  ai: { factor: number; perHour: number };
  login: { accounts: number; minutes: number; failures: number; accountMinutes: number };
  probe: { denials: number; minutes: number };
};

export const DEFAULT_THRESHOLDS: Thresholds = {
  harvest: { distinct: 50, minutes: 5 },
  ai: { factor: 10, perHour: 200 },
  login: { accounts: 20, minutes: 10, failures: 20, accountMinutes: 60 },
  probe: { denials: 30, minutes: 5 },
};

export type WatchConfig = {
  /** Alerts are only counted for this many days after the first watched request reaches the database. */
  learningDays: number;
  retentionDays: number;
  thresholds: Thresholds;
};

/** The migration: the events table (no client access at all) and its one recording function. */
export function migrationSql(): string {
  return `-- Himaya pattern alerts (written by \`himaya watch add\`). Events stay in this database:
-- route patterns, HMAC keys and times only, never request bodies, contents, full IPs or plain IDs.
create table if not exists public.himaya_watch_events (
  id bigint generated always as identity primary key,
  pattern text not null check (
    pattern ~ '^((alerted|learning):)?(harvest|ai|login-network|login-account|probe)$'
    or pattern in ('summary:sent', 'watch:start')
  ),
  route text not null check (char_length(route) <= 200),
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  extra text check (extra is null or extra ~ '^[0-9a-f]{64}$'),
  at timestamptz not null default now()
);
alter table public.himaya_watch_events enable row level security;
-- No policies: no browser can read or write this table.
revoke all on table public.himaya_watch_events from public, anon, authenticated;
create index if not exists himaya_watch_events_lookup on public.himaya_watch_events (pattern, key, at);
create index if not exists himaya_watch_events_at on public.himaya_watch_events (at);

create or replace function public.himaya_watch_record(
  p_pattern text,
  p_route text,
  p_key text,
  p_extra text,
  p_window_seconds integer,
  p_retention_days integer,
  p_cleanup boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started timestamptz;
  v_count integer;
  v_distinct integer;
  v_daily jsonb;
  v_learning jsonb;
begin
  -- The learning week starts with the first event this database records, not when the code was written.
  select min(at) into v_started from public.himaya_watch_events where pattern = 'watch:start';
  if v_started is null then
    insert into public.himaya_watch_events (pattern, route, key)
    values ('watch:start', '-', repeat('0', 64)) returning at into v_started;
  end if;
  -- Retention, now and then (the caller decides how often): old events go; the learning record and
  -- the markers are kept, and are few.
  if p_cleanup then
    delete from public.himaya_watch_events
     where at < now() - make_interval(days => greatest(least(p_retention_days, 90), 1))
       and pattern not like 'learning:%'
       and pattern not in ('summary:sent', 'watch:start');
  end if;
  -- The summary after the learning week is sent once, ever.
  if p_pattern = 'summary:sent' then
    if exists (select 1 from public.himaya_watch_events where pattern = 'summary:sent') then
      return jsonb_build_object('count', 2, 'started', extract(epoch from v_started));
    end if;
    insert into public.himaya_watch_events (pattern, route, key) values (p_pattern, '-', p_key);
    select coalesce(jsonb_object_agg(pattern, n), '{}'::jsonb) into v_learning
      from (select pattern, count(*)::integer as n from public.himaya_watch_events
             where pattern like 'learning:%' group by 1) l;
    return jsonb_build_object('count', 1, 'learning', v_learning, 'started', extract(epoch from v_started));
  end if;
  insert into public.himaya_watch_events (pattern, route, key, extra)
  values (p_pattern, left(p_route, 200), p_key, p_extra);
  select count(*)::integer, count(distinct extra)::integer into v_count, v_distinct
    from public.himaya_watch_events
   where pattern = p_pattern and key = p_key
     and at > now() - make_interval(secs => greatest(least(p_window_seconds, 315360000), 1));
  select coalesce(jsonb_agg(n order by d), '[]'::jsonb) into v_daily
    from (select date_trunc('day', at) as d, count(*)::integer as n
            from public.himaya_watch_events
           where pattern = p_pattern and key = p_key
             and at >= date_trunc('day', now()) - interval '7 days'
             and at < date_trunc('day', now())
           group by 1) s;
  return jsonb_build_object('count', v_count, 'distinct', v_distinct, 'daily', v_daily, 'started', extract(epoch from v_started));
end;
$$;
revoke all on function public.himaya_watch_record(text, text, text, text, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.himaya_watch_record(text, text, text, text, integer, integer, boolean) to service_role;
`;
}

/** The migration `himaya watch remove` adds: the function and the table go, with their data. */
export function removalSql(): string {
  return `-- Removes Himaya pattern alerts (written by \`himaya watch remove\`).
drop function if exists public.himaya_watch_record(text, text, text, text, integer, integer, boolean);
drop table if exists public.himaya_watch_events;
`;
}

/** The helper, for Node (a Next.js app) or Deno (Supabase edge functions). */
export function watchSource(
  config: WatchConfig,
  runtime: "node" | "deno",
  serverOnly: boolean,
): string {
  const env =
    runtime === "deno"
      ? "(globalThis as unknown as { Deno: { env: { get(n: string): string | undefined } } }).Deno.env.get(name)"
      : "process.env[name]";
  // Read the session the same way the app does: Next.js apps sign in with a cookie, edge functions
  // with the Authorization header. The app has checked that token before any watched point.
  const tokenOrder =
    runtime === "deno"
      ? "[bearer(request), cookieToken(request)]"
      : "[cookieToken(request), bearer(request)]";
  return `// Himaya pattern alerts: counts misuse that only shows across many requests and tells you.
// Written by \`himaya watch add\`. Alerts only: it never blocks, slows or locks anyone out.
// Events go to your own database (route pattern, HMAC keys, time); alerts go to HIMAYA_ALERT_WEBHOOK.
// No dependencies. Check with \`npx himaya watch test\`.
${serverOnly ? 'import "server-only";\n' : ""}
const CONFIG = ${JSON.stringify(config)};
const MAX_ALERTS_PER_MINUTE = 5; // per running instance of the app
const FOOTER = "Sent by your app to your webhook. Himaya never sees this.";
const DAY = 86_400_000;

type Counts = {
  count: number;
  distinct?: number;
  daily?: number[];
  started: number;
  learning?: Record<string, number> | null;
};
type RecordArgs = {
  p_pattern: string;
  p_route: string;
  p_key: string;
  p_extra: string | null;
  p_window_seconds: number;
  p_retention_days: number;
  p_cleanup: boolean;
};
export type WatchDeps = {
  send: typeof fetch;
  now: () => number;
  cleanup: () => boolean;
  rpc?: (args: RecordArgs) => Promise<Counts | null>;
};

let windowStart = 0;
let sentInWindow = 0;
let suppressed = 0;
let summaryChecked = false;

function env(name: string): string | undefined {
  return ${env};
}

/** HMAC-SHA-256 with HIMAYA_WATCH_SALT: keys can be counted but not read back. */
async function hmac(value: string): Promise<string> {
  const salt = env("HIMAYA_WATCH_SALT") ?? "";
  if (salt.length < 16) throw new Error("HIMAYA_WATCH_SALT is not set");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The caller's network, shortened to /24 (IPv4) or /48 (IPv6) before it is hashed. The host's own
 * client-address headers come first; in x-forwarded-for the last entry is the one your proxy added.
 */
function network(headers: Headers): string {
  const host = ["cf-connecting-ip", "x-real-ip", "x-vercel-forwarded-for", "fly-client-ip"]
    .map((h) => headers.get(h))
    .find((v) => v);
  const raw = (host ?? (headers.get("x-forwarded-for") ?? "").split(",").pop() ?? "").trim();
  const v4 = /^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.\\d{1,3}(:\\d+)?$/.exec(raw);
  if (v4) return \`\${v4[1]}.\${v4[2]}.\${v4[3]}.0/24\`;
  const v6 = raw.replace(/^\\[([^\\]]+)\\](:\\d+)?$/, "$1").toLowerCase();
  const head = (v6.split("::")[0] ?? "").split(":").filter(Boolean);
  return /^[0-9a-f:]+$/.test(v6) && v6.includes(":") ? head.slice(0, 3).join(":") + "::/48" : "unknown";
}

function bearer(request: Request): string | null {
  return /^Bearer\\s+(\\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** The Supabase session cookie (also when split into chunks: sb-…-auth-token.0, .1, …). */
function cookieToken(request: Request): string | null {
  const parts = (request.headers.get("cookie") ?? "")
    .split(/;\\s*/)
    .map((c) => /^sb-[^=]+-auth-token(?:\\.(\\d+))?=(.*)$/.exec(c))
    .filter((m): m is RegExpExecArray => m !== null)
    .sort((a, b) => Number(a[1] ?? 0) - Number(b[1] ?? 0));
  if (!parts.length) return null;
  try {
    const value = decodeURIComponent(parts.map((m) => m[2] ?? "").join(""));
    const json = value.startsWith("base64-") ? atob(value.slice(7).replace(/-/g, "+").replace(/_/g, "/")) : value;
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null && "access_token" in parsed ? String(parsed.access_token) : null;
  } catch {
    return null;
  }
}

/** The signed-in account from the session token the app itself checked. */
function account(request: Request): string | null {
  for (const token of ${tokenOrder}) {
    if (!token) continue;
    try {
      const payload: unknown = JSON.parse(atob((token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof payload === "object" && payload !== null && "sub" in payload && typeof payload.sub === "string")
        return payload.sub;
    } catch {
      // Not a token: try the next place.
    }
  }
  return null;
}

async function defaultRpc(d: WatchDeps, args: RecordArgs): Promise<Counts | null> {
  // Never from a browser: the service key is only ever read on the server.
  if (typeof (globalThis as { document?: unknown }).document !== "undefined") return null;
  const url = env("SUPABASE_URL") ?? env("NEXT_PUBLIC_SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  const res = await d.send(\`\${url}/rest/v1/rpc/himaya_watch_record\`, {
    method: "POST",
    headers: { apikey: key, authorization: \`Bearer \${key}\`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  return res.ok ? ((await res.json()) as Counts) : null;
}

async function record(d: WatchDeps, pattern: string, path: string, key: string, extra: string | null, windowSeconds: number): Promise<Counts | null> {
  const args: RecordArgs = {
    p_pattern: pattern,
    p_route: path,
    p_key: await hmac(key),
    p_extra: extra === null ? null : await hmac(extra),
    p_window_seconds: windowSeconds,
    p_retention_days: CONFIG.retentionDays,
    p_cleanup: d.cleanup(),
  };
  return d.rpc ? d.rpc(args) : defaultRpc(d, args);
}

const learning = (d: WatchDeps, c: Counts) => d.now() < c.started * 1000 + CONFIG.learningDays * DAY;

async function send(d: WatchDeps, text: string): Promise<void> {
  const now = d.now();
  let more = "";
  if (now - windowStart > 60_000) {
    if (suppressed > 0) more = \` (and \${suppressed} more alerts in the last minute)\`;
    windowStart = now;
    sentInWindow = 0;
    suppressed = 0;
  }
  if (sentInWindow >= MAX_ALERTS_PER_MINUTE) {
    suppressed++;
    return;
  }
  sentInWindow++;
  const webhook = env("HIMAYA_ALERT_WEBHOOK");
  if (!webhook || !/^https:\\/\\//.test(webhook)) return;
  const body = \`\${text}\${more}\\n\${FOOTER}\`;
  await d.send(webhook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // text: Slack; content and allowed_mentions: Discord.
    body: JSON.stringify({ text: body, content: body, allowed_mentions: { parse: [] } }),
  });
}

/**
 * Called only as a count crosses its threshold (a small band, for requests arriving together); the
 * database keeps it to once per key per hour, across instances. While learning it is only counted.
 */
async function fire(d: WatchDeps, c: Counts, pattern: string, key: string, text: string): Promise<void> {
  const seen = await record(d, \`alerted:\${pattern}\`, "-", key, null, 3600);
  if (!seen || seen.count > 1) return;
  if (learning(d, c)) {
    await record(d, \`learning:\${pattern}\`, "-", key, null, 3600);
    return;
  }
  await send(d, text);
}

const crossing = (value: number, threshold: number) => value >= threshold && value < threshold + 5;

const NAMES: Record<string, string> = {
  "learning:harvest": "record harvesting",
  "learning:ai": "AI feature abuse",
  "learning:login-network": "login guessing from one network",
  "learning:login-account": "login guessing on one account",
  "learning:probe": "probing",
};

/** After the learning week: one summary of what would have fired, sent once. */
async function summaryIfDue(d: WatchDeps, c: Counts): Promise<void> {
  if (summaryChecked || learning(d, c)) return;
  summaryChecked = true;
  const r = await record(d, "summary:sent", "-", "summary", null, 60);
  if (!r || r.count !== 1) return;
  const rows = Object.entries(r.learning ?? {});
  const total = rows.reduce((n, [, k]) => n + k, 0);
  await send(
    d,
    total === 0
      ? \`Himaya pattern alerts are now on. In your first \${CONFIG.learningDays} days, no alerts would have fired.\`
      : \`Himaya pattern alerts are now on. In your first \${CONFIG.learningDays} days, \${total} alert\${total === 1 ? "" : "s"} would have fired: \${rows.map(([p, k]) => \`\${NAMES[p] ?? p} (\${k})\`).join(", ")}. Adjust the thresholds under watch: in himaya.md if that's too many.\`,
  );
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] ?? 0) : 0;
};

function depsOf(deps: Partial<WatchDeps>): WatchDeps {
  return {
    send: deps.send ?? fetch,
    now: deps.now ?? Date.now,
    // Retention runs on about one call in fifty, so each request stays one small write.
    cleanup: deps.cleanup ?? (() => Math.random() < 0.02),
    ...(deps.rpc ? { rpc: deps.rpc } : {}),
  };
}

/**
 * One-line calls Himaya adds at the points its checks know, each with the route's own pattern
 * (never the address as sent). Each never throws and the app never waits on it.
 */
export const himayaWatch = {
  /** A signed-in account opened one record of a sensitive table by its ID. */
  async recordRead(request: Request, route: string, table: string, recordId: unknown, deps: Partial<WatchDeps> = {}): Promise<void> {
    try {
      const d = depsOf(deps);
      const who = account(request);
      if (!who) return;
      const t = CONFIG.thresholds.harvest;
      const c = await record(d, "harvest", route, who, \`\${table}:\${String(recordId)}\`, t.minutes * 60);
      if (!c) return;
      await summaryIfDue(d, c);
      if (crossing(c.distinct ?? 0, t.distinct + 1))
        await fire(d, c, "harvest", who, \`Record harvesting: one signed-in account opened \${c.distinct ?? 0} different \${table} records in \${t.minutes} minutes.\`);
    } catch {
      // Watching never breaks the app.
    }
  },
  /** The AI feature was called. */
  async aiCall(request: Request, route: string, deps: Partial<WatchDeps> = {}): Promise<void> {
    try {
      const d = depsOf(deps);
      const who = account(request) ?? \`net:\${network(request.headers)}\`;
      const t = CONFIG.thresholds.ai;
      const c = await record(d, "ai", route, who, null, 3600);
      if (!c) return;
      await summaryIfDue(d, c);
      if (crossing(c.count, Math.max(t.perHour, Math.floor(t.factor * median(c.daily ?? [])) + 1)))
        await fire(d, c, "ai", who, \`AI feature abuse: one \${who.startsWith("net:") ? "network" : "account"} called your AI feature \${c.count} times in the last hour.\`);
    } catch {
      // Watching never breaks the app.
    }
  },
  /** A login failed (with the account tried, when the app knows it). */
  async loginFailed(request: Request, route: string, attempted?: string, deps: Partial<WatchDeps> = {}): Promise<void> {
    try {
      const d = depsOf(deps);
      const net = network(request.headers);
      const t = CONFIG.thresholds.login;
      const who = attempted ? attempted.trim().toLowerCase() : null;
      const c = await record(d, "login-network", route, net, who, t.minutes * 60);
      if (!c) return;
      await summaryIfDue(d, c);
      if (crossing(c.distinct ?? 0, t.accounts))
        await fire(d, c, "login-network", net, \`Login guessing: failed logins on \${c.distinct ?? 0} different accounts from one network in \${t.minutes} minutes.\`);
      if (who) {
        const a = await record(d, "login-account", route, who, net, t.accountMinutes * 60);
        if (a && crossing(a.count, t.failures))
          await fire(d, a, "login-account", who, \`Login guessing: one account had \${a.count} failed logins from \${a.distinct ?? 0} different networks in \${t.accountMinutes} minutes.\`);
      }
    } catch {
      // Watching never breaks the app.
    }
  },
  /** A request was refused for lack of login or permission. */
  async denied(request: Request, route: string, deps: Partial<WatchDeps> = {}): Promise<void> {
    try {
      const d = depsOf(deps);
      const net = network(request.headers);
      const t = CONFIG.thresholds.probe;
      const c = await record(d, "probe", route, net, null, t.minutes * 60);
      if (!c) return;
      await summaryIfDue(d, c);
      if (crossing(c.count, t.denials + 1))
        await fire(d, c, "probe", net, \`Probing: one network hit \${c.count} permission-denied responses in \${t.minutes} minutes.\`);
    } catch {
      // Watching never breaks the app.
    }
  },
};
`;
}
