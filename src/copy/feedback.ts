/**
 * `himaya feedback`: the blank preview feedback sheet for one scan. Counts and check names only:
 * never code, file names, lines, table names or anything else from the project.
 */

/** Where the preview's issue forms live (.github/ISSUE_TEMPLATE). */
export const ISSUES_URL = "https://github.com/sadiqalisayedgit/himaya/issues/new";

export const FEEDBACK_TEXT = {
  usage: "Usage: himaya feedback [folder]",
  unknownFlag: (flag: string) => `Unknown option --${flag}. Usage: himaya feedback [folder]`,
  extraFolder: "Give one folder at most. Usage: himaya feedback [folder]",
  title: "# Himaya preview: feedback sheet",
  nothingSent: [
    "Nothing has been sent anywhere. This sheet stays on your machine until you copy from it.",
    "It holds counts and check names only: no code, no file names, no lines from your project.",
    "Share only what you choose, through one of these forms. GitHub issues are public and show your",
    "GitHub username: if an item is real, fix it before you post.",
  ],
  forms: [
    `- Your whole scan (best: every item counts): ${ISSUES_URL}?template=whole-scan.yml`,
    `- A Fix now item, real or false: ${ISSUES_URL}?template=fix-now.yml`,
    `- A question, useful or pointless: ${ISSUES_URL}?template=question.yml`,
    `- A problem Himaya missed: ${ISSUES_URL}?template=missed-problem.yml`,
  ],
  scanLine: (version: string, finished: boolean, seconds: number) =>
    `Himaya ${version} · ${finished ? "scan finished" : "scan cut short by the time limit"} · ${seconds} s`,
  counts: (fixNow: number, questions: number, worth: number, later: number) =>
    `Counts: ${fixNow} fix now · ${questions} need your answer · ${worth} worth a look · ${later} later`,
  fixNowHeading: "## Fix now (for each: real, false or not sure)",
  fixNowRow: (n: number, id: string, title: string) =>
    `FN${n} · ${id} · ${title}\n    Real, false or not sure: ___   Would you have fixed this? ___   Comment: ___`,
  questionsHeading: "## Needs your answer (for each: useful or pointless)",
  questionRow: (n: number, id: string, title: string) =>
    `Q${n} · ${id} · ${title}\n    Useful or pointless: ___   Intended? ___   Would you have fixed this? ___   Comment: ___`,
  none: "(none in this scan)",
  worthHeading: "## Worth a look (optional, not marked)",
  worthLine: (shown: number) =>
    `${shown} shown. How many were worth your time? ___   Would you have fixed any? ___`,
  missedHeading: "## Missed problems (optional)",
  missedLine:
    "Anything you know is wrong in your app that Himaya didn't show? Describe the kind of problem, not the code: ___",
  consent:
    "May we include your answers in the anonymous totals in docs/PRECISION.md? Yes / No: ___",
} as const;
