# About this app

An online gift shop. Customers browse hampers and pay with Razorpay; guests can check out
without an account. Signed-in customers see their orders and earn loyalty points. Two admins
edit products and prices. A shopping assistant answers questions about orders and can propose
changes and refunds that the customer confirms. Staff keep shared notes about corporate
gifting accounts.

**This is a Himaya test fixture: the vulnerable-store app with every weakness fixed.**

```yaml
handles: [payments, personal-data, logins, ai]
payments: razorpay
builder: claude-code
repo: private
roles: [customer, admin]
sensitive_tables: [orders, order_items, addresses, profiles, login_codes, team_notes, loyalty_grants, assistant_proposals]
public_tables: [products, categories, reviews]
public_write_tables: [contact_messages]
multi_tenant_tables: [team_notes]
public_buckets: [banners]
protected_columns: [profiles.is_admin, profiles.credits, profiles.loyalty_points]
intentional_definer_functions: [get_my_orders]
allowed_extensions: ["@modelcontextprotocol/server-filesystem"]
return_window_days: 7
promises:
  - id: orders-private
    says: "Customers can only see and change their own orders."
    kind: own-rows
    table: orders
    owner: user_id
  - id: no-secrets
    says: "No secret key ever reaches the browser."
    kind: no-secrets-in-browser
  - id: fair-price
    says: "Buyers always pay the price set on the server."
    kind: server-price
    routes: ["/api/checkout"]
  - id: admin-flag
    says: "Only admins can make someone an admin."
    kind: admin-only-column
    column: profiles.is_admin
  - id: assistant-asks-first
    says: "The shopping assistant never refunds or changes orders without the customer confirming."
    kind: ai-asks-first
    actions: [propose_refund, propose_update_order]
```
