# About this app

An online gift shop. Customers browse hampers and pay with Razorpay; guests can check out
without an account. Signed-in customers see their orders and earn loyalty points. Two admins
edit products and prices. A shopping assistant answers questions about orders. Staff keep
shared notes about corporate gifting accounts.

**This is a Himaya test fixture with deliberate weaknesses. Never deploy it.**

```yaml
handles: [payments, personal-data, logins, ai]
payments: razorpay
builder: claude-code
repo: private
roles: [customer, admin]
sensitive_tables: [orders, order_items, addresses, profiles, login_codes, team_notes]
public_tables: [products, categories, reviews]
public_write_tables: [contact_messages, login_codes]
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
```
