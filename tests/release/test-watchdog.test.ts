/** The CI test watchdog's report summary: where each process's JavaScript was, and what it waited on. */
import { describe, expect, it } from "vitest";
import { descendants, summariseReport } from "../../scripts/test-watchdog.js";

describe("summariseReport", () => {
  it("prints the process, its JavaScript stack and its open handles", () => {
    const lines = summariseReport({
      header: { processId: 42, commandLine: ["node", "forks.js"] },
      javascriptStack: {
        message: "Error [ERR_SYNTHETIC]",
        stack: ["at a (x.js:1:1)", "at b (y.js:2:2)"],
      },
      libuv: [{ type: "timer" }, { type: "timer" }, { type: "process" }],
      workers: [{}, {}],
    });
    expect(lines[0]).toMatch(/^pid 42: node,forks\.js/);
    expect(lines).toContain("    at a (x.js:1:1)");
    expect(lines.at(-1)).toBe("  handles: timer×2, process×1; worker threads: 2");
  });

  it("doesn't throw on something that isn't a report", () => {
    expect(summariseReport(null)).toEqual(["(not a report)"]);
    expect(summariseReport({})[0]).toMatch(/^pid undefined/);
  });
});

describe("descendants", () => {
  it("finds only the processes under the test run, never others on the machine", () => {
    const ps = [
      "  PID  PPID ELAPSED STAT %CPU RSS ARGS",
      "  100     1 1:00 S 0.0 1 node some-other-app.js",
      "  200   150 1:00 S 0.0 1 npm test",
      "  201   200 1:00 S 0.0 1 node vitest",
      "  202   201 1:00 S 0.0 1 node forks.js",
      "  203   202 1:00 S 0.0 1 git commit",
      "  300   100 1:00 S 0.0 1 node child-of-other",
    ].join("\n");
    expect(descendants(ps, 200).sort()).toEqual([201, 202, 203]);
    expect(descendants(ps, 999)).toEqual([]);
  });
});
