"""Request handling for the invoices API, kept free of sockets so it can be tested directly.

Himaya fixture: three planted problems, marked HIMAYA-PLANTED. Never deploy this.
"""
import json
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, urlparse


def _user(db, headers):
    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    row = db.execute("select u.id, u.email, u.is_admin from sessions s join users u on u.id = s.user_id "
                     "where s.token = ?", (auth[len("Bearer "):],)).fetchone()
    return dict(row) if row else None


def _json(status, payload):
    return status, json.dumps(payload)


def handle(db, method, raw_path, headers):
    """Returns (status, body) for one request."""
    url = urlparse(raw_path)
    path = url.path
    user = _user(db, headers)

    if method == "GET" and path == "/health":
        return _json(200, {"ok": True})

    if method == "GET" and path == "/invoices":
        if not user:
            return _json(401, {"error": "sign in"})
        rows = db.execute("select id, customer, amount_paise from invoices where user_id = ?", (user["id"],)).fetchall()
        return _json(200, [dict(r) for r in rows])

    if method == "GET" and path.startswith("/invoices/"):
        if not user:
            return _json(401, {"error": "sign in"})
        invoice_id = path.rsplit("/", 1)[-1]
        # HIMAYA-PLANTED: invoice-by-id (any signed-in user can fetch any invoice: no owner check)
        row = db.execute("select id, customer, amount_paise from invoices where id = ?", (invoice_id,)).fetchone()
        return _json(200, dict(row)) if row else _json(404, {"error": "not found"})

    if method == "GET" and path == "/search":
        if not user:
            return _json(401, {"error": "sign in"})
        q = parse_qs(url.query).get("q", [""])[0]
        # HIMAYA-PLANTED: search-sql (the user's text is pasted into the SQL)
        sql = f"select id, customer from invoices where user_id = {user['id']} and customer like '%{q}%'"
        try:
            rows = db.execute(sql).fetchall()
        except Exception:
            return _json(400, {"error": "bad search"})
        return _json(200, [dict(r) for r in rows])

    if method == "GET" and path == "/admin/users":
        cookie = SimpleCookie(headers.get("Cookie", ""))
        # HIMAYA-PLANTED: admin-cookie (admin access decided by a cookie the user controls)
        if "role" not in cookie or cookie["role"].value != "admin":
            return _json(403, {"error": "admins only"})
        rows = db.execute("select id, email, is_admin from users").fetchall()
        return _json(200, [dict(r) for r in rows])

    return _json(404, {"error": "not found"})
