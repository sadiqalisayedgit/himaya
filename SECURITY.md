# Security policy

Himaya is a security tool that gets installed into other people's projects, so we take reports about Himaya itself seriously.

## Reporting a vulnerability in Himaya

Please report vulnerabilities privately through **GitHub private vulnerability reporting**: open the repository's **Security** tab and choose **Report a vulnerability**. Don't open a public issue.

Include what you found, how to reproduce it on one of the bundled fixture apps (or a minimal project of your own), and which version you used. We aim to reply within 7 days.

## Scope

In scope: anything that makes Himaya run code it shouldn't, use the network when it shouldn't, reveal a secret value, write outside the project folder, hide or drop a finding, or let scanned content steer the agent layer. See `docs/SELF-DEFENCE.md` for how Himaya is meant to protect itself.

Out of scope: weaknesses in the deliberately vulnerable fixture apps under `fixtures/` (they are vulnerable on purpose and never deployed).

## Verifying a release

Releases are published only from GitHub Actions with npm provenance. You can check that the package you installed was built from this repository with `npm audit signatures`.
