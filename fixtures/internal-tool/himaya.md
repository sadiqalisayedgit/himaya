# About this app

An internal sales dashboard for our team: the pipeline total and a customer list with
contact details. Built with Lovable.

**This is a Himaya test fixture with deliberate weaknesses. Never deploy it.**

```yaml
handles: [internal, personal-data]
builder: lovable
repo: private
sensitive_tables: [customers, deals]
public_files:
  - path: public/sample-data.csv
    reason: "Anonymised sample data for the public demo page."
  - path: public/downloads-sample-dataset.sql
    reason: "A made-up dataset offered as a public download."
```
