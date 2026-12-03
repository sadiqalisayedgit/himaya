/**
 * CI only: runs `npm test`, and if it is still running after a time limit, prints what every
 * process is doing before stopping it, so a hang leaves a log behind (a job that hits GitHub's own
 * time limit is cancelled and its log can be lost). Diagnostics are Node's own reports (JavaScript
 * stack and open handles) and the process list; nothing from outside the runner is read or sent.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIMIT_MS = Number(process.env.HIMAYA_TEST_LIMIT_MS ?? 11 * 60_000);

/** A report field as text: strings and numbers as they are, lists joined, anything else empty. */
function text(v: unknown): string {
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.map(text).join(",");
  return "";
}

/** The useful lines of one Node diagnostic report: where its JavaScript was, and what it waited on. */
export function summariseReport(json: unknown): string[] {
  if (typeof json !== "object" || json === null) return ["(not a report)"];
  const r = json as Record<string, unknown>;
  const header = (r.header ?? {}) as Record<string, unknown>;
  const js = (r.javascriptStack ?? {}) as Record<string, unknown>;
  const stack = Array.isArray(js.stack) ? js.stack.map(text) : [];
  const handles = Array.isArray(r.libuv) ? r.libuv : [];
  const kinds = new Map<string, number>();
  for (const h of handles) {
    const t = typeof h === "object" && h !== null ? text((h as { type?: unknown }).type) : "?";
    kinds.set(t, (kinds.get(t) ?? 0) + 1);
  }
  const workers = Array.isArray(r.workers) ? r.workers.length : 0;
  return [
    `pid ${text(header.processId) || "undefined"}: ${text(header.commandLine)}`.slice(0, 300),
    `  js: ${text(js.message)}`,
    ...stack.slice(0, 15).map((l) => `    ${l}`),
    `  handles: ${[...kinds].map(([k, n]) => `${k}×${n}`).join(", ")}; worker threads: ${workers}`,
  ];
}

/** The pids under `root` in `ps -eo pid,ppid,...` output (not `root` itself). */
export function descendants(ps: string, root: number): number[] {
  const children = new Map<number, number[]>();
  for (const line of ps.split("\n").slice(1)) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (
      pid === undefined ||
      ppid === undefined ||
      !Number.isInteger(pid) ||
      !Number.isInteger(ppid)
    )
      continue;
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  const out: number[] = [];
  const queue = [...(children.get(root) ?? [])];
  for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
    out.push(p);
    queue.push(...(children.get(p) ?? []));
  }
  return out;
}

async function main(): Promise<number> {
  const reports = mkdtempSync(join(tmpdir(), "himaya-reports-"));
  const child = spawn("npm", ["test"], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --report-on-signal --report-signal=SIGUSR2 --report-directory=${reports}`.trim(),
    },
  });
  const done = new Promise<number>((resolve) => child.on("exit", (code) => resolve(code ?? 1)));
  const timedOut = new Promise<"timeout">((resolve) =>
    setTimeout(() => resolve("timeout"), LIMIT_MS).unref(),
  );
  const first = await Promise.race([done, timedOut]);
  if (first !== "timeout") return first;

  console.log(`::error::npm test was still running after ${LIMIT_MS / 60_000} minutes`);
  const ps = execFileSync("ps", ["-eo", "pid,ppid,etime,stat,pcpu,rss,args"], { encoding: "utf8" });
  console.log(
    ps
      .split("\n")
      .map((l) => l.slice(0, 250))
      .join("\n"),
  );
  // Only the processes this run started (descendants of its own npm), never anything else.
  const pids = descendants(ps, child.pid ?? -1);
  for (const p of pids) {
    try {
      process.kill(p, "SIGUSR2");
    } catch {
      // Already gone.
    }
  }
  await new Promise((r) => setTimeout(r, 20_000));
  for (const f of readdirSync(reports).filter((n) => n.endsWith(".json"))) {
    try {
      console.log(summariseReport(JSON.parse(readFileSync(join(reports, f), "utf8"))).join("\n"));
    } catch {
      console.log(`(couldn't read ${f})`);
    }
  }
  child.kill("SIGKILL");
  for (const p of pids) {
    try {
      process.kill(p, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  return 1;
}

if (process.argv[1]?.endsWith("test-watchdog.js")) process.exit(await main());
