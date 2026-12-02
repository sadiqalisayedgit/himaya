# About this app

A small publishing app: people write posts and comment on them, staff publish announcements.

**This is a Himaya test fixture with deliberate weaknesses. Never deploy it.**

```yaml
handles: [personal-data, logins]
builder: lovable
repo: private
roles: [member, admin]
sensitive_tables: [comments]
```
