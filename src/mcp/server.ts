/**
 * `himaya mcp`: a stdio MCP server (newline-delimited JSON-RPC 2.0), so any MCP-capable agent can
 * use Himaya's commands as tools. No dependency: the few methods MCP needs are handled here. Each
 * tool runs the same command a person would type, on the folder the server was started in, and
 * returns its output; nothing else is reachable. Requests are handled one at a time, and the
 * command's own output is captured so it can never mix with the protocol stream.
 */
import { createInterface } from "node:readline";
import { isAbsolute, normalize } from "node:path";
import type { Readable, Writable } from "node:stream";
import { isRecord } from "../engine/configs.js";
import { VERSION } from "../version.js";
import { MCP_TEXT } from "../copy/mcp.js";

const PROTOCOL = "2025-06-18";
const KNOWN_PROTOCOLS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);

type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  argv: (a: Record<string, unknown>, root: string) => string[] | string;
};

const ID = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,99}$/;
const CHECK = /^[A-Z]{2,6}-\d{2}$/;

const idArg = (a: Record<string, unknown>) =>
  typeof a.id === "string" && ID.test(a.id) ? a.id : null;
const none = { type: "object", properties: {}, additionalProperties: false };
const withId = (what: string) => ({
  type: "object",
  properties: { id: { type: "string", description: what } },
  required: ["id"],
  additionalProperties: false,
});

export const TOOLS: readonly Tool[] = [
  {
    name: "scan",
    description: MCP_TEXT.tools.scan,
    inputSchema: {
      type: "object",
      properties: {
        checks: {
          type: "array",
          items: { type: "string" },
          description: MCP_TEXT.args.checks,
        },
      },
      additionalProperties: false,
    },
    argv: (a, root) => {
      if (a.checks === undefined) return ["scan", root, "--json"];
      const checks = Array.isArray(a.checks) ? a.checks : [];
      if (!checks.length || !checks.every((c) => typeof c === "string" && CHECK.test(c)))
        return MCP_TEXT.errors.checks;
      return ["scan", root, "--json", "--checks", checks.join(",")];
    },
  },
  {
    name: "explain",
    description: MCP_TEXT.tools.explain,
    inputSchema: withId(MCP_TEXT.args.findingOrCheck),
    argv: (a, root) => {
      const id = idArg(a);
      return id ? ["explain", id, root] : MCP_TEXT.errors.explainId;
    },
  },
  {
    name: "fix_plan",
    description: MCP_TEXT.tools.fix_plan,
    inputSchema: withId(MCP_TEXT.args.fixId),
    argv: (a, root) => {
      const id = idArg(a);
      return id ? ["fix", id, root, "--plan"] : MCP_TEXT.errors.fixId;
    },
  },
  {
    name: "verify",
    description: MCP_TEXT.tools.verify,
    inputSchema: withId(MCP_TEXT.args.verifyId),
    argv: (a, root) => {
      const id = idArg(a);
      return id ? ["verify", id, root] : MCP_TEXT.errors.verifyId;
    },
  },
  {
    name: "threats",
    description: MCP_TEXT.tools.threats,
    inputSchema: none,
    argv: (_a, root) => ["threats", root, "--json"],
  },
  {
    name: "catalog",
    description: MCP_TEXT.tools.catalog,
    inputSchema: none,
    argv: () => ["catalog", "--json"],
  },
  {
    name: "promises",
    description: MCP_TEXT.tools.promises,
    inputSchema: none,
    argv: (_a, root) => ["promise", "list", root, "--json"],
  },
  {
    name: "history",
    description: MCP_TEXT.tools.history,
    inputSchema: none,
    argv: (_a, root) => ["history", root, "--json"],
  },
  {
    name: "diff",
    description: MCP_TEXT.tools.diff,
    inputSchema: none,
    argv: (_a, root) => ["diff", root, "--json"],
  },
  {
    name: "surfaces",
    description: MCP_TEXT.tools.surfaces,
    inputSchema: none,
    argv: (_a, root) => ["surfaces", root, "--json"],
  },
  {
    name: "hunt_check",
    description: MCP_TEXT.tools.hunt_check,
    inputSchema: {
      type: "object",
      properties: { file: { type: "string", description: MCP_TEXT.args.candidates } },
      required: ["file"],
      additionalProperties: false,
    },
    argv: (a, root) => {
      const file = typeof a.file === "string" ? normalize(a.file) : "";
      if (isAbsolute(file) || !file.startsWith(".himaya/hunt-candidates/") || file.includes(".."))
        return MCP_TEXT.errors.candidates;
      return ["hunt", "check", `${root}/${file}`, root, "--json"];
    },
  },
];

type Main = (argv: readonly string[]) => Promise<number>;

/** Runs one command with its output captured (requests run one at a time, so this is safe). */
async function captured(
  main: Main,
  argv: string[],
): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const text = (s: string | Uint8Array) => (typeof s === "string" ? s : Buffer.from(s).toString());
  const w1 = process.stdout.write.bind(process.stdout);
  const w2 = process.stderr.write.bind(process.stderr);
  process.stdout.write = (s: string | Uint8Array) => out.push(text(s)) > 0;
  process.stderr.write = (s: string | Uint8Array) => err.push(text(s)) > 0;
  try {
    const code = await main(argv);
    return { code, out: out.join(""), err: err.join("") };
  } catch (e) {
    return {
      code: 2,
      out: out.join(""),
      err: `${err.join("")}${e instanceof Error ? e.message : String(e)}\n`,
    };
  } finally {
    process.stdout.write = w1;
    process.stderr.write = w2;
  }
}

type Reply = { result?: unknown; error?: { code: number; message: string } };

export async function handle(message: unknown, root: string, main: Main): Promise<Reply | null> {
  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
    return { error: { code: -32600, message: "Invalid request" } };
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : PROTOCOL;
      return {
        result: {
          protocolVersion: KNOWN_PROTOCOLS.has(asked) ? asked : PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: "himaya", version: VERSION },
          instructions: MCP_TEXT.instructions,
        },
      };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return {
        result: {
          tools: TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        },
      };
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool)
        return { error: { code: -32602, message: `Unknown tool: ${String(params.name)}` } };
      const argv = tool.argv(isRecord(params.arguments) ? params.arguments : {}, root);
      if (typeof argv === "string")
        return { result: { content: [{ type: "text", text: argv }], isError: true } };
      const r = await captured(main, argv);
      const text =
        r.code === 0 ? r.out : `${r.out}${r.err}`.trim() || MCP_TEXT.errors.exitCode(r.code);
      return {
        result: { content: [{ type: "text", text: text || r.err }], isError: r.code !== 0 },
      };
    }
    default:
      if (message.method.startsWith("notifications/")) return null;
      return { error: { code: -32601, message: `Method not found: ${message.method}` } };
  }
}

export async function serveMcp(input: Readable, output: Writable, root: string): Promise<number> {
  const { main } = await import("../cli/main.js");
  const send = output.write.bind(output);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let queue = Promise.resolve();
  for await (const line of lines) {
    if (!line.trim()) continue;
    queue = queue.then(async () => {
      let message: unknown;
      try {
        message = JSON.parse(line) as unknown;
      } catch {
        send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          }) + "\n",
        );
        return;
      }
      const reply = await handle(message, root, main);
      const id = isRecord(message) && "id" in message ? message.id : undefined;
      if (reply && id !== undefined) send(JSON.stringify({ jsonrpc: "2.0", id, ...reply }) + "\n");
    });
  }
  await queue;
  return 0;
}
