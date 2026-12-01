# About this app

Himaya itself: a command-line security tool for other people's apps. It has no logins, takes no
payments, stores no data and serves nothing to the web. Its `fixtures/` folder holds small apps
built with deliberate weaknesses so Himaya's tests have something to find; they are never
installed, built or deployed.

```yaml
handles: []
repo: private
ignore:
  - check: AI-03
    file: fixtures/vulnerable-store/lib/assistant/tools.ts
    reason: "A deliberately vulnerable test fixture; never installed, built or deployed. Approved by Sadiq on 1 Dec 2026."
```
