# Contributing

Thanks for helping. A few rules keep Himaya trustworthy:

- **Defensive only.** No exploit code, attack payloads or attack tooling, anywhere: code, tests, fixtures or docs.
- **The engine decides findings.** Every finding comes from deterministic code with a file, a line and evidence. AI may rank, explain and fix, never add a finding.
- **Every check ships with three fixture cases** (detects, does not detect, fixed) and every fix with an engine-owned proof suite.
- **No new dependency without a reason** recorded in `docs/DECISIONS.md`, pinned to an exact version, with no install scripts.
- **No `any`, `@ts-ignore` or non-null assertions.** Use `unknown` plus validation.
- **Never run `npm`, `npx` or any package manager inside `fixtures/`.** Fixture `package.json` files may name lookalike or known-bad packages on purpose.
- Plain-English wording lives in `src/copy/`.

Before opening a pull request, run:

```bash
npm run lint
npm run typecheck
npm test
```

Read `CLAUDE.md` and the files in `docs/` for the full picture.
