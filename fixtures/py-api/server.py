"""Starts the invoices API on localhost. Himaya fixture: never deploy this."""
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

from app.api import handle
from app.db import connect, seed

DB = seed(connect(os.environ.get("INVOICES_DB", ":memory:")))


class Handler(BaseHTTPRequestHandler):
    def _send(self):
        status, body = handle(DB, self.command, self.path, self.headers)
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8765"))
    HTTPServer(("127.0.0.1", port), Handler).serve_forever()
