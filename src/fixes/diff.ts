/**
 * Unified diffs for `himaya fix --patch` (CLAUDE.md rule 3: a patch file, never an edit to the
 * project). Line-based Myers diff with three lines of context, in the format `git apply` reads:
 * new files from /dev/null, removed files to /dev/null. No dependency.
 */

export type FileEdit = {
  /** Path relative to the project root, forward slashes. */
  path: string;
  /** The file as it is now, or null when the edit creates it. */
  before: string | null;
  /** The file after the fix, or null when the fix removes it. */
  after: string | null;
};

type Op = { kind: "same" | "del" | "add"; line: string };

function splitLines(text: string): { lines: string[]; finalNewline: boolean } {
  if (text === "") return { lines: [], finalNewline: true };
  const finalNewline = text.endsWith("\n");
  const lines = (finalNewline ? text.slice(0, -1) : text).split("\n");
  return { lines, finalNewline };
}

/** The shortest edit script between two line lists (Myers, O((N+M)·D)). */
export function lineDiff(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const v = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1));
      let x = down ? (v.get(k + 1) ?? 0) : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v.set(k, x);
      if (x >= n && y >= m) return backtrack(trace, a, b, d);
    }
  }
  return [];
}

function backtrack(
  trace: Map<number, number>[],
  a: readonly string[],
  b: readonly string[],
  dEnd: number,
): Op[] {
  const ops: Op[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = dEnd; d >= 0; d--) {
    const v = trace[d] ?? new Map<number, number>();
    const k = x - y;
    const down = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = v.get(prevK) ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ kind: "same", line: a[x - 1] ?? "" });
      x--;
      y--;
    }
    if (d > 0) {
      if (down) ops.push({ kind: "add", line: b[y - 1] ?? "" });
      else ops.push({ kind: "del", line: a[x - 1] ?? "" });
    }
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

const CONTEXT = 3;

function hunks(before: string, after: string): string[] {
  const A = splitLines(before);
  const B = splitLines(after);
  const ops = lineDiff(A.lines, B.lines);
  // A changed last line ending (newline added or removed) is a change to that line.
  if (A.finalNewline !== B.finalNewline && ops.length) {
    const last = ops[ops.length - 1];
    if (last?.kind === "same") {
      ops.pop();
      ops.push({ kind: "del", line: last.line }, { kind: "add", line: last.line });
    }
  }
  const out: string[] = [];
  let i = 0;
  let aLine = 0;
  let bLine = 0;
  while (i < ops.length) {
    if (ops[i]?.kind === "same") {
      i++;
      aLine++;
      bLine++;
      continue;
    }
    // A hunk: up to CONTEXT lines before, the changes, and changes closer than 2×CONTEXT joined.
    const start = Math.max(0, i - CONTEXT);
    let end = i;
    let gap = 0;
    while (end < ops.length) {
      if (ops[end]?.kind === "same") {
        gap++;
        if (gap > CONTEXT * 2) break;
      } else gap = 0;
      end++;
    }
    end = Math.min(ops.length, end - Math.max(0, gap - CONTEXT));
    const lead = i - start;
    const aStart = aLine - lead;
    const bStart = bLine - lead;
    const body: string[] = [];
    let aCount = 0;
    let bCount = 0;
    for (let j = start; j < end; j++) {
      const op = ops[j];
      if (!op) continue;
      if (op.kind === "same") {
        body.push(` ${op.line}`);
        aCount++;
        bCount++;
      } else if (op.kind === "del") {
        body.push(`-${op.line}`);
        aCount++;
      } else {
        body.push(`+${op.line}`);
        bCount++;
      }
      // The last line of a file without a final newline is marked, as git does.
      const isLastA = op.kind !== "add" && aStart + aCount === A.lines.length && !A.finalNewline;
      const isLastB = op.kind !== "del" && bStart + bCount === B.lines.length && !B.finalNewline;
      if (
        (op.kind === "del" && isLastA) ||
        (op.kind === "add" && isLastB) ||
        (op.kind === "same" && (isLastA || isLastB))
      )
        body.push("\\ No newline at end of file");
    }
    const range = (s: number, c: number) => (c === 0 ? `${s},0` : `${s + 1},${c}`);
    out.push(`@@ -${range(aStart, aCount)} +${range(bStart, bCount)} @@`, ...body);
    for (let j = i; j < end; j++) {
      const op = ops[j];
      if (op?.kind !== "add") aLine++;
      if (op?.kind !== "del") bLine++;
    }
    i = end;
  }
  return out;
}

/** One patch for all the edits, in path order; an edit that changes nothing is left out. */
export function unifiedPatch(edits: readonly FileEdit[]): string {
  const parts: string[] = [];
  for (const e of [...edits].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0))) {
    if (e.before === e.after) continue;
    const body = hunks(e.before ?? "", e.after ?? "");
    if (!body.length) continue;
    parts.push(`diff --git a/${e.path} b/${e.path}`);
    if (e.before === null) parts.push("new file mode 100644", "--- /dev/null", `+++ b/${e.path}`);
    else if (e.after === null)
      parts.push("deleted file mode 100644", `--- a/${e.path}`, "+++ /dev/null");
    else parts.push(`--- a/${e.path}`, `+++ b/${e.path}`);
    parts.push(...body);
  }
  return parts.length ? parts.join("\n") + "\n" : "";
}
