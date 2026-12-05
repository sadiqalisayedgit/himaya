# npm-day status box for the white paper (prepared, not applied)

*v0.1.0 is first released on GitHub; this is for the day the npm package follows. Swap it in after `npx himaya@0.1.0 scan` and `npm audit signatures`
have been checked in a clean folder, the repository is public, and the npm page shows a
provenance record for 0.1.0 (if 0.1.0 went out without provenance, drop "with npm provenance" below). Replace `[date]` with the publish date (for example
"9 December 2026") in both places. Until then, `docs/WHITEPAPER.md` keeps its "Released on GitHub on [date]; npm package
to follow" wording, because that is what is true. The README's Quick start switches from the
GitHub-release install to npm on the same day.*

## 1. The date line under the title

Replace:

```
*White paper · version 0.1.0 · [GitHub release date] · The Himaya project (Apache-2.0)*
```

with:

```
*White paper · version 0.1.0 · [date] · The Himaya project (Apache-2.0)*
```

## 2. The status box

Replace the whole status box (the quoted block that starts "**Status: version 0.1.0. Released on
GitHub on**") with:

```
> **Status: version 0.1.0, released on GitHub on [GitHub release date] and on npm on [date].**
> Install it with `npx himaya@0.1.0`. It is
> published from the public repository by its release workflow, with npm provenance:
> `npm audit signatures` lets anyone check the provenance record that links it to that repository. **The bar was set before
> testing, and the last test set missed it by one item** (2 false Fix now items where at most 1
> was allowed; it met the 20% rate). The maintainer chose to release v0.1.0 anyway, with the real
> numbers (§11.5). On 40 apps it had never seen, 8 of 10 Fix now items were real and 17 of 22
> questions were useful. Missed problems were not measured. **A clean scan does not mean your app
> is safe.**
```

The sentence "Until the npm package is published, install from the GitHub release (see the
README); npm publishing and provenance (§10) apply from then on." is removed, because on npm day
it is no longer true.

## 3. Then

Rebuild the PDF and check that the status box and the date line read as above.
