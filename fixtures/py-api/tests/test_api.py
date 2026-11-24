"""The project's own tests: legitimate use that must keep working after any fix."""
import json
import unittest

from app.api import handle
from app.db import connect, seed


class InvoicesApiTest(unittest.TestCase):
    def setUp(self):
        self.db = seed(connect())

    def get(self, path, token=None, cookie=None):
        headers = {}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if cookie:
            headers["Cookie"] = cookie
        status, body = handle(self.db, "GET", path, headers)
        return status, json.loads(body)

    def test_health(self):
        self.assertEqual(self.get("/health"), (200, {"ok": True}))

    def test_customer_lists_own_invoices(self):
        status, body = self.get("/invoices", token="token-asha")
        self.assertEqual(status, 200)
        self.assertEqual([i["id"] for i in body], [101])

    def test_customer_opens_own_invoice(self):
        status, body = self.get("/invoices/101", token="token-asha")
        self.assertEqual((status, body["customer"]), (200, "Asha Traders"))

    def test_signed_out_is_refused(self):
        self.assertEqual(self.get("/invoices/101")[0], 401)

    def test_admin_lists_users(self):
        status, body = self.get("/admin/users", token="token-admin", cookie="role=admin")
        self.assertEqual((status, len(body)), (200, 3))

    def test_search_finds_own_invoice(self):
        status, body = self.get("/search?q=Asha", token="token-asha")
        self.assertEqual((status, [i["id"] for i in body]), (200, [101]))


if __name__ == "__main__":
    unittest.main()
