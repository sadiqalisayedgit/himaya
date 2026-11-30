/** M10: `himaya mcp` answers the MCP handshake, lists its tools, and runs scan and catalog calls. */
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { serveMcp, TOOLS } from "../../src/mcp/server.js";

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("secure-store", { planted: false });
});
afterAll(() => fx.cleanup());

type Message = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

/** Sends each request on one connection and returns the replies, in order. */
async function session(requests: unknown[]): Promise<Message[]> {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: string[] = [];
  output.on("data", (c: Buffer) => chunks.push(c.toString()));
  const done = serveMcp(input, output, fx.dir);
  for (const r of requests) input.write(`${typeof r === "string" ? r : JSON.stringify(r)}\n`);
  input.end();
  expect(await done).toBe(0);
  return chunks
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Message);
}

const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});
const textOf = (m: Message | undefined) => {
  const content = m?.result?.content as { text: string }[] | undefined;
  return content?.[0]?.text ?? "";
};

describe("himaya mcp", () => {
  it("answers the handshake and lists every tool the roadmap names", async () => {
    const [init, list] = await session([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(init?.result?.protocolVersion).toBe("2025-06-18");
    expect(init?.result?.serverInfo).toMatchObject({ name: "himaya" });
    const names = (list?.result?.tools as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "catalog",
        "diff",
        "explain",
        "fix_plan",
        "history",
        "hunt_check",
        "promises",
        "scan",
        "surfaces",
        "threats",
        "verify",
      ].sort(),
    );
    expect(TOOLS).toHaveLength(11);
  });

  it("answers scan and catalog calls with the engine's own JSON, and nothing leaks into the stream", async () => {
    const replies = await session([
      call(1, "scan"),
      call(2, "catalog"),
      call(3, "scan", { checks: ["AI-01"] }),
    ]);
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    const scan = JSON.parse(textOf(replies[0])) as { summaryLine: string };
    expect(scan.summaryLine).toMatch(/^Himaya engine: /);
    expect(replies[0]?.result?.isError).toBe(false);
    const catalog = JSON.parse(textOf(replies[1])) as { tracks: unknown[] };
    expect(catalog.tracks.length).toBeGreaterThan(0);
    expect(JSON.parse(textOf(replies[2]))).toMatchObject({ checksRequested: ["AI-01"] });
  }, 90_000);

  it("refuses bad arguments, files outside the hunt folder, unknown tools and unknown methods", async () => {
    const replies = await session([
      call(1, "scan", { checks: ["AI-01; rm"] }),
      call(2, "hunt_check", { file: "../../etc/passwd" }),
      call(3, "explain", { id: "--help" }),
      call(4, "nope"),
      { jsonrpc: "2.0", id: 5, method: "resources/list" },
      "not json",
    ]);
    expect(replies[0]?.result?.isError).toBe(true);
    expect(textOf(replies[1])).toMatch(/hunt-candidates/);
    expect(replies[2]?.result?.isError).toBe(true);
    expect(replies[3]?.error?.code).toBe(-32602);
    expect(replies[4]?.error?.code).toBe(-32601);
    expect(replies[5]?.error?.code).toBe(-32700);
  });
});
