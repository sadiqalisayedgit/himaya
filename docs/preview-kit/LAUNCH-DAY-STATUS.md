# Launch-day status box for the white paper (prepared, not applied)

*Swap this in right before publishing, after `npx himaya@0.1.0 scan` and `npm audit signatures`
have been checked in a clean folder, the repository is public, and the npm page shows a
provenance record for 0.1.0 (if 0.1.0 went out without provenance, drop "with npm provenance" below). Replace `[date]` with the publish date (for example
"9 December 2026") in both places. Until then, `docs/WHITEPAPER.md` keeps its "waiting for the
maintainer's approval to publish" wording, because that is what is true.*

## 1. The date line under the title

Replace:

```
*White paper · version 0.1.0 · 3 December 2026 · The Himaya project (Apache-2.0)*
```

with:

```
*White paper · version 0.1.0 · [date] · The Himaya project (Apache-2.0)*
```

## 2. The status box

Replace the whole status box (the quoted block that starts "**Status, 3 December 2026: version
0.1.0.**") with:

```
> **Status: version 0.1.0, released on [date].** Install it with `npx himaya@0.1.0`. It is
> published from the public repository by its release workflow, with npm provenance:
> `npm audit signatures` lets anyone check the provenance record that links it to that repository. **The bar was set before
> testing, and the last test set missed it by one item** (2 false Fix now items where at most 1
> was allowed; it met the 20% rate). The maintainer chose to release v0.1.0 anyway, with the real
> numbers (§11.5). On 40 apps it had never seen, 8 of 10 Fix now items were real and 17 of 22
> questions were useful. Missed problems were not measured. **A clean scan does not mean your app
> is safe.**
```

The sentence "Where this paper says what a release *does*, read it as what releases are built to
do: at the time of writing the repository is private and nothing is on npm." is removed, because
on launch day it is no longer true.

## 3. Then

Rebuild the PDF and check that the status box and the date line read as above.
