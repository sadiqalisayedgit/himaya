# About this app

Plant Swap: people list houseplant cuttings, order them from each other and message the seller.
Buyers pay with Stripe. Built with Lovable (React, Vite and Supabase).

**This is a Himaya test fixture. Never deploy it.**

```yaml
handles: [payments, personal-data, logins]
payments: stripe
builder: lovable
repo: private
roles: [member]
sensitive_tables: [orders, messages, profiles]
public_tables: [listings]
```
