import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

function writeFile(p: string, t: string): void {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, t);
}
import { describe, expect, it } from "vitest";
import { buildMap, saveCommands } from "../src/universal/map.js";
import { parseCommand } from "../src/universal/commands.js";

const F = (name: string) => resolve(import.meta.dirname, "..", "fixtures", name);

/** A fingerprint of every file and its modification time, to prove nothing was written or run. */
function fingerprint(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(`${p}:${st.size}:${st.mtimeMs}`);
    }
  };
  walk(dir);
  return out.join("\n");
}

const routes = (m: Awaited<ReturnType<typeof buildMap>>) =>
  m.entryPoints
    .filter((e) => e.kind === "http-route")
    .map((e) => `${e.method ?? "ANY"} ${e.path ?? ""}`);

describe("universal map (M2a)", () => {
  it("maps py-api: Python, its five routes, SQLite, unittest and the start command, running nothing", async () => {
    const before = fingerprint(F("py-api"));
    const m = await buildMap(F("py-api"));
    expect(m.executed).toEqual([]);
    expect(m.languages.map((l) => l.name)).toEqual(["Python"]);
    expect(routes(m)).toEqual([
      "GET /health",
      "GET /invoices",
      "GET /invoices/*",
      "GET /search",
      "GET /admin/users",
    ]);
    expect(
      m.entryPoints.some((e) => e.kind === "http-handler" && e.framework === "http.server"),
    ).toBe(true);
    expect(m.dataStores.map((s) => s.kind)).toEqual(["sqlite"]);
    expect(m.commands.test.detected[0]?.argv).toEqual(["python3", "-m", "unittest", "discover"]);
    expect(m.commands.run.detected[0]?.argv).toEqual(["python3", "server.py"]);
    expect(m.deepPacks).toEqual([]);
    expect(fingerprint(F("py-api"))).toBe(before);
  });

  it("maps plain-node-api: JavaScript, routes from hand-written routing, and node --test without npm", async () => {
    const before = fingerprint(F("plain-node-api"));
    const m = await buildMap(F("plain-node-api"));
    expect(m.languages.map((l) => l.name)).toEqual(["JavaScript"]);
    expect(routes(m)).toEqual([
      "GET /health",
      "GET /download",
      "GET /me",
      "POST /me",
      "GET /admin/users",
    ]);
    expect(m.frameworks).toContain("Node http");
    expect(m.commands.test.detected[0]?.argv).toEqual(["node", "--test"]);
    expect(m.executed).toEqual([]);
    expect(fingerprint(F("plain-node-api"))).toBe(before);
  });

  it("maps vulnerable-store: Next.js routes, pages and server actions, Supabase migrations, deep packs", async () => {
    const m = await buildMap(F("vulnerable-store"));
    expect(m.languages[0]?.name).toBe("TypeScript");
    expect(m.frameworks).toEqual(expect.arrayContaining(["Next.js", "Supabase"]));
    expect(routes(m)).toEqual(
      expect.arrayContaining([
        "POST /api/checkout",
        "GET /api/orders/[id]",
        "POST /api/stripe/webhook",
      ]),
    );
    expect(
      m.entryPoints.some((e) => e.kind === "server-action" && e.name === "updateProductPrice"),
    ).toBe(true);
    expect(m.entryPoints.some((e) => e.kind === "page" && e.path === "/")).toBe(true);
    expect(m.dataStores).toEqual([
      {
        kind: "supabase-migrations",
        paths: [
          "supabase/migrations/20260901000000_init.sql",
          "supabase/migrations/20260915000000_functions_and_storage.sql",
        ],
      },
    ]);
    expect(m.deepPacks).toEqual(["nextjs", "supabase", "razorpay", "stripe"]);
  });

  it("maps clinic-app: routes, pages, middleware and its migration", async () => {
    const m = await buildMap(F("clinic-app"));
    expect(routes(m)).toEqual(["POST /api/notes", "POST /api/shares", "DELETE /api/shares"]);
    expect(m.entryPoints.some((e) => e.kind === "middleware")).toBe(true);
    expect(m.dataStores[0]?.kind).toBe("supabase-migrations");
  });

  it("saves owner-confirmed commands into himaya.md, refusing shell characters", () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-map-"));
    try {
      cpSync(F("py-api"), d, { recursive: true });
      expect(parseCommand("python3 -m unittest; curl x")).toBeNull();
      expect(parseCommand("python3 -m unittest $(whoami)")).toBeNull();
      const argv = parseCommand("python3 -m unittest discover");
      expect(argv).toEqual(["python3", "-m", "unittest", "discover"]);
      expect(saveCommands(d, { test: argv ?? [] })).toEqual([
        'test: "python3 -m unittest discover"',
      ]);
      expect(readFileSync(join(d, "himaya.md"), "utf8")).toContain(
        'test: "python3 -m unittest discover"',
      );
      expect(saveCommands(d, { test: argv ?? [] })).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("reads manifests for other ecosystems", async () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-eco-"));
    try {
      const write = (p: string, t: string) => writeFile(join(d, p), t);
      write(
        "go.mod",
        "module example.invalid/app\n\ngo 1.22\n\nrequire github.com/go-chi/chi/v5 v5.0.12\n",
      );
      write(
        "main.go",
        'package main\nimport "net/http"\nfunc main() { http.HandleFunc("GET /orders/{id}", h) }\n',
      );
      write("Gemfile", "source 'https://rubygems.org'\ngem 'rails', '7.1.0'\n");
      write(
        "config/routes.rb",
        "Rails.application.routes.draw do\n  get '/invoices', to: 'invoices#index'\nend\n",
      );
      write("composer.json", JSON.stringify({ require: { "laravel/framework": "^11.0" } }));
      write(
        "routes/web.php",
        "<?php\nRoute::post('/orders', [OrderController::class, 'store']);\n",
      );
      write(
        "pom.xml",
        "<project><artifactId>app</artifactId><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>",
      );
      write("src/Api.java", 'class Api { @GetMapping("/users/{id}") User get() { return null; } }');
      write("Cargo.toml", '[package]\nname = "x"\n[dependencies]\nserde = "1"\n');
      write("pubspec.yaml", "name: app\ndependencies:\n  flutter:\n    sdk: flutter\n");
      write(
        "App.csproj",
        '<Project><ItemGroup><PackageReference Include="Npgsql" Version="8.0.0" /></ItemGroup></Project>',
      );
      const m = await buildMap(d);
      expect(m.manifests.map((x) => x.ecosystem).sort()).toEqual([
        "cargo",
        "composer",
        "go",
        "maven",
        "nuget",
        "pub",
        "rubygems",
      ]);
      expect(routes(m).sort()).toEqual([
        "GET /invoices",
        "GET /orders/{id}",
        "GET /users/{id}",
        "POST /orders",
      ]);
      expect(m.frameworks).toEqual(
        expect.arrayContaining(["Rails", "Laravel", "Spring", "Flutter", "chi"]),
      );
      expect(m.commands.test.detected.map((c) => c.argv[0])).toEqual(
        expect.arrayContaining(["go", "cargo", "mvn", "flutter", "dotnet"]),
      );
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("universal map: frameworks and safety (M2a review)", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "himaya-fw-"));

  it("reads Express, Flask and FastAPI routes, prefixes and methods", async () => {
    const d = tmp();
    try {
      writeFile(
        join(d, "server.js"),
        `const express = require("express");\nconst app = express();\nconst api = express.Router();\napi.get("/orders/:id", h);\napp.use("/api", api);\napp.route("/items").get(h).post(h);\napp.post("/login", h);\n`,
      );
      writeFile(
        join(d, "flask_app.py"),
        `from flask import Flask, Blueprint\napp = Flask(__name__)\nbp = Blueprint("admin", __name__, url_prefix="/admin")\n@bp.route("/users", methods=["GET", "DELETE"])\ndef users(): pass\napp.add_url_rule("/health", view_func=h)\n`,
      );
      writeFile(
        join(d, "fast.py"),
        `from fastapi import APIRouter\nrouter = APIRouter(prefix="/invoices")\n@router.get("")\ndef list_invoices(): pass\n@router.post("/{id}/pay")\ndef pay(id): pass\n`,
      );
      writeFile(
        join(d, "app/api/auth/[...nextauth]/route.ts"),
        `const handler = NextAuth({});\nexport { handler as GET, handler as POST };\n`,
      );
      const m = await buildMap(d);
      expect(routes(m).sort()).toEqual(
        [
          "GET /api/orders/:id",
          "GET /items",
          "POST /items",
          "POST /login",
          "GET /admin/users",
          "DELETE /admin/users",
          "GET /health",
          "GET /invoices",
          "POST /invoices/{id}/pay",
          "GET /api/auth/[...nextauth]",
          "POST /api/auth/[...nextauth]",
        ].sort(),
      );
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("finishes quickly on a deeply nested hostile file", async () => {
    const d = tmp();
    try {
      const depth = 4_000;
      writeFile(
        join(d, "evil.js"),
        `${"a.get(".repeat(depth)}"/x"${")".repeat(depth)};\n${"x.y().".repeat(3_000)}get("/z");\n`,
      );
      const started = Date.now();
      await buildMap(d);
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);

  it("can't start processes: the map's modules import nothing that runs or connects", () => {
    const mapModules = [
      "map.ts",
      "entrypoints.ts",
      "manifests.ts",
      "commands.ts",
      "datastores.ts",
      "parsers.ts",
    ];
    for (const m of mapModules) {
      const text = readFileSync(resolve(import.meta.dirname, "..", "src", "universal", m), "utf8");
      expect(text, m).not.toMatch(
        /["'](node:)?(child_process|vm|worker_threads|net|http|https|dgram|cluster)["']/,
      );
      expect(text, m).not.toMatch(/\.\/(runner|gate|workspace|run)\.js["']/);
    }
  });

  it("refuses commands that start a shell or download something", () => {
    expect(parseCommand("bash -c ls")).toBeNull();
    expect(parseCommand("sh x.sh")).toBeNull();
    expect(parseCommand("curl example.invalid")).toBeNull();
    expect(parseCommand("npx some-tool")).toBeNull();
    expect(parseCommand("npx --no-install vitest run")).toEqual([
      "npx",
      "--no-install",
      "vitest",
      "run",
    ]);
  });
});
