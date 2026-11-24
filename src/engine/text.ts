/* eslint-disable no-control-regex -- these patterns exist to remove control characters. */
/** Small text helpers used wherever project content reaches output (SELF-DEFENCE §4). */

// CSI/OSC escape sequences and other C0/C1 control characters, except tab and newline.
const ANSI =
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Removes ANSI escapes and control characters so a file can't rewrite what the user sees. */
// Tag characters, bidi controls, zero-width space, word joiner and BOM: never useful in output.
const INVISIBLE = /[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069\u200B\u2060\uFEFF]/gu;

export function stripControl(text: string): string {
  return text.replace(ANSI, "").replace(CONTROL, "").replace(INVISIBLE, "");
}

/** Shortens text to at most `max` characters, on one line. */
export function oneLine(text: string, max = 160): string {
  const flat = stripControl(text).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function toPosix(path: string): string {
  return path.split("\\").join("/");
}
