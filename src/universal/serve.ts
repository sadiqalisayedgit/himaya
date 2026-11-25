/**
 * Starts the app locally for request-style reproductions (docs/UNIVERSAL.md step 4): from a
 * throwaway copy, with test settings and the refusing proxies, on a random port of 127.0.0.1.
 * The only connection this module makes is a readiness check to that port on 127.0.0.1.
 */
import { spawn } from "node:child_process";
import { connect } from "node:net";

export const LOOPBACK = "127.0.0.1";

export type RunningApp = { url: string; port: number; stop(): void };

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: LOOPBACK, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(500, () => done(false));
  });
}

export async function startApp(
  argv: readonly string[],
  cwd: string,
  env: Record<string, string>,
  // Generous: on a busy machine a small app can take a while to start listening.
  readyMs = 60_000,
): Promise<RunningApp> {
  const [cmd, ...args] = argv;
  if (!cmd) throw new Error("No command to start the app.");
  let port = 0;
  for (let i = 0; i < 20 && port === 0; i++) {
    const candidate = 20_000 + Math.floor(Math.random() * 30_000);
    if (!(await portOpen(candidate))) port = candidate;
  }
  if (port === 0) throw new Error("Couldn't find a free local port.");
  const child = spawn(cmd, args, {
    cwd,
    env: { ...env, PORT: String(port), HOST: LOOPBACK, HOSTNAME: LOOPBACK },
    shell: false,
    detached: true,
    stdio: "ignore",
  });
  const stop = () => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already stopped.
    }
  };
  const started = Date.now();
  while (Date.now() - started < readyMs) {
    if (child.exitCode !== null) throw new Error("The app stopped while starting.");
    if (await portOpen(port)) return { url: `http://${LOOPBACK}:${port}`, port, stop };
    await new Promise((r) => setTimeout(r, 200));
  }
  stop();
  throw new Error(
    `The app didn't start listening on ${LOOPBACK}:${port} within ${Math.round(readyMs / 1000)} s.`,
  );
}
