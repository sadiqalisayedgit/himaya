# About this app

The backend for a small online shop. Customers sign in, place orders and see their order
history. Store managers keep private notes per store.

**This is a Himaya test fixture. Never deploy it.**

```yaml
handles: [personal-data, logins]
repo: private
roles: [customer]
sensitive_tables: [orders, order_items, store_notes]
public_tables: [products]
shared_tables: [stores]
promises:
  - id: items-private
    says: "Customers can only see their own order items."
    kind: own-rows
    table: order_items
    owner: order_id -> orders.user_id
  - id: store-notes-private
    says: "Managers only see their own store notes."
    kind: own-rows
    table: store_notes
    owner: author_id
  - id: free-gift-wrap
    says: "Gift wrapping is always free."
    kind: unchecked
```
