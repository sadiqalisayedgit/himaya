// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

/** Network modules may only be imported by src/net/registry.ts (CLAUDE.md product rule 4). */
const networkModules = [
  "http",
  "https",
  "http2",
  "net",
  "tls",
  "dgram",
  "dns",
  "node:http",
  "node:https",
  "node:http2",
  "node:net",
  "node:tls",
  "node:dgram",
  "node:dns",
  "undici",
  "axios",
  "node-fetch",
];

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "coverage/**",
      "fixtures/**",
      ".himaya/**",
      "tests/**/tmp-*/**",
      ".scratch/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": true,
          "ts-check": false,
        },
      ],
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-eval": "error",
      "no-new-func": "error",
      "@typescript-eslint/no-implied-eval": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: networkModules.map((name) => ({
            name,
            message: "Only src/net/registry.ts may use the network.",
          })),
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "Only src/net/registry.ts may use the network." },
        { name: "XMLHttpRequest", message: "Only src/net/registry.ts may use the network." },
        { name: "WebSocket", message: "Only src/net/registry.ts may use the network." },
      ],
    },
  },
  {
    files: ["src/net/registry.ts"],
    rules: {
      "no-restricted-imports": "off",
      "no-restricted-globals": "off",
    },
  },
  {
    // serve.ts checks that the app it started answers on 127.0.0.1 (a test pins the host).
    files: ["src/universal/serve.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: networkModules
            .filter((n) => n !== "node:net")
            .map((name) => ({ name, message: "Only src/net/registry.ts may use the network." })),
        },
      ],
    },
  },
  {
    files: ["eslint.config.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
