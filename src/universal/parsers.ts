/**
 * WebAssembly tree-sitter parsers, called from TypeScript (no second language in Himaya). The
 * grammars ship inside @vscode/tree-sitter-wasm; loading them reads local files only.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

type TreeSitter = typeof import("@vscode/tree-sitter-wasm");
export type TsNode = import("@vscode/tree-sitter-wasm").Node;
export type TsTree = import("@vscode/tree-sitter-wasm").Tree;

export type GrammarName =
  "python" | "go" | "javascript" | "typescript" | "tsx" | "ruby" | "php" | "java";

const require = createRequire(import.meta.url);
let lib: TreeSitter | null = null;
let ready: Promise<void> | null = null;
const languages = new Map<GrammarName, import("@vscode/tree-sitter-wasm").Language>();

async function init(): Promise<TreeSitter> {
  if (!lib) lib = require("@vscode/tree-sitter-wasm") as TreeSitter;
  const loaded = lib;
  ready ??= loaded.Parser.init();
  await ready;
  return loaded;
}

function grammarFile(name: GrammarName): string {
  const main = require.resolve("@vscode/tree-sitter-wasm");
  return join(dirname(main), `tree-sitter-${name}.wasm`);
}

/** Parses source text with the named grammar. Returns null if the grammar can't be loaded. */
export async function parse(name: GrammarName, text: string): Promise<TsTree | null> {
  const ts = await init();
  let lang = languages.get(name);
  if (!lang) {
    try {
      lang = await ts.Language.load(readFileSync(grammarFile(name)));
    } catch {
      return null;
    }
    languages.set(name, lang);
  }
  const parser = new ts.Parser();
  parser.setLanguage(lang);
  const tree = parser.parse(text);
  parser.delete();
  return tree;
}

/** Text of a string literal node without quotes; null for anything else. */
export function stringValue(node: TsNode | null | undefined): string | null {
  if (!node) return null;
  const t = node.type;
  if (
    !/string|interpreted_string_literal|raw_string_literal|string_literal|encapsed_string|template_string|simple_symbol/.test(
      t,
    )
  )
    return null;
  const text = node.text;
  if (t === "simple_symbol") return text.replace(/^:/, "");
  if (t === "template_string" && text.includes("${")) return null;
  const m = /^[rbuRBUf]*("""|'''|"|'|`)([\s\S]*)\1$/.exec(text);
  return m ? (m[2] ?? "") : null;
}

export function line(node: TsNode): number {
  return node.startPosition.row + 1;
}
