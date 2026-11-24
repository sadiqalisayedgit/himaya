/** Package manifests for every ecosystem Himaya maps, read as data (never executed). */
import type { ProjectFile, TextReader } from "../engine/files.js";
import { isRecord, parseJson, parseToml, parseYaml } from "../engine/configs.js";

export type Ecosystem =
  "npm" | "pypi" | "go" | "rubygems" | "composer" | "maven" | "gradle" | "cargo" | "pub" | "nuget";

export type Manifest = {
  path: string;
  ecosystem: Ecosystem;
  language: string;
  dependencies: string[];
};

function keys(v: unknown): string[] {
  return isRecord(v) ? Object.keys(v) : [];
}

function pep508Name(spec: string): string {
  return (/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(spec)?.[1] ?? "").toLowerCase();
}

/** Dependency names from a small XML manifest (pom.xml, *.csproj): element text only, no XML engine. */
function xmlNames(text: string, tag: RegExp): string[] {
  return [...text.matchAll(tag)].map((m) => m[1] ?? "").filter(Boolean);
}

export function readManifest(file: ProjectFile, read: TextReader): Manifest | null {
  const text = read(file);
  if (text === null) return null;
  const base = file.path.split("/").pop() ?? "";
  const m = (ecosystem: Ecosystem, language: string, dependencies: string[]): Manifest => ({
    path: file.path,
    ecosystem,
    language,
    dependencies: [...new Set(dependencies)].sort(),
  });
  switch (true) {
    case base === "package.json": {
      const p = parseJson(text);
      if (!p.ok || !isRecord(p.value)) return null;
      return m("npm", "JavaScript/TypeScript", [
        ...keys(p.value.dependencies),
        ...keys(p.value.devDependencies),
      ]);
    }
    case base === "requirements.txt" || /^requirements[-_.].*\.txt$/.test(base):
      return m(
        "pypi",
        "Python",
        text
          .split("\n")
          .map((l) => l.replace(/#.*/, "").trim())
          .filter((l) => l && !l.startsWith("-"))
          .map(pep508Name),
      );
    case base === "pyproject.toml": {
      const p = parseToml(text);
      if (!p.ok || !isRecord(p.value)) return m("pypi", "Python", []);
      const project = isRecord(p.value.project) ? p.value.project : {};
      const deps = Array.isArray(project.dependencies)
        ? project.dependencies.filter((d): d is string => typeof d === "string").map(pep508Name)
        : [];
      const tool = isRecord(p.value.tool) ? p.value.tool : {};
      const poetry = isRecord(tool.poetry)
        ? keys(tool.poetry.dependencies).filter((d) => d !== "python")
        : [];
      return m("pypi", "Python", [...deps, ...poetry.map((d) => d.toLowerCase())]);
    }
    case base === "Pipfile": {
      const p = parseToml(text);
      return m(
        "pypi",
        "Python",
        p.ok && isRecord(p.value) ? keys(p.value.packages).map((d) => d.toLowerCase()) : [],
      );
    }
    case base === "go.mod":
      return m(
        "go",
        "Go",
        [...text.matchAll(/^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]+\/[^\s]+)\s+v[0-9]/gm)].map(
          (x) => x[1] ?? "",
        ),
      );
    case base === "Gemfile":
      return m(
        "rubygems",
        "Ruby",
        [...text.matchAll(/^\s*gem\s+["']([^"']+)["']/gm)].map((x) => x[1] ?? ""),
      );
    case base === "composer.json": {
      const p = parseJson(text);
      return m(
        "composer",
        "PHP",
        p.ok && isRecord(p.value)
          ? [...keys(p.value.require), ...keys(p.value["require-dev"])].filter((d) =>
              d.includes("/"),
            )
          : [],
      );
    }
    case base === "pom.xml":
      return m(
        "maven",
        "Java/Kotlin",
        xmlNames(text, /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/g).slice(1),
      );
    case base === "build.gradle" || base === "build.gradle.kts":
      return m(
        "gradle",
        "Java/Kotlin",
        [...text.matchAll(/["']([\w.-]+:[\w.-]+)(?::[^"']*)?["']/g)].map((x) => x[1] ?? ""),
      );
    case base === "Cargo.toml": {
      const p = parseToml(text);
      return m(
        "cargo",
        "Rust",
        p.ok && isRecord(p.value)
          ? [...keys(p.value.dependencies), ...keys(p.value["dev-dependencies"])]
          : [],
      );
    }
    case base === "pubspec.yaml": {
      const p = parseYaml(text);
      return m(
        "pub",
        "Dart",
        p.ok && isRecord(p.value)
          ? [...keys(p.value.dependencies), ...keys(p.value.dev_dependencies)]
          : [],
      );
    }
    case /\.(csproj|fsproj)$/.test(base):
      return m("nuget", ".NET", xmlNames(text, /<PackageReference\s+Include="([^"]+)"/g));
    default:
      return null;
  }
}

export const MANIFEST_FILE =
  /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Pipfile|go\.mod|Gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|pubspec\.yaml|[^/]+\.(csproj|fsproj))$/;
