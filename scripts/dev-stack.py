#!/usr/bin/env python3
"""Minimal nginx stand-in: static dist/ + /api → uvicorn :8080. Listens on 7654."""

from __future__ import annotations

import http.client
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parents[1] / "dist"
API_HOST = "127.0.0.1"
API_PORT = 8080
PORT = int(os.environ.get("GPW_PORT", "7654"))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:  # quieter
        print(f"[stack] {self.address_string()} {fmt % args}")

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/healthz":
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"ok\n")
            return
        if parsed.path.startswith("/api/"):
            self._proxy()
            return
        self._static(parsed.path)

    def do_POST(self) -> None:
        if self.path.startswith("/api/"):
            self._proxy()
            return
        self.send_error(404)

    def do_DELETE(self) -> None:
        if self.path.startswith("/api/"):
            self._proxy()
            return
        self.send_error(404)

    def do_PUT(self) -> None:
        if self.path.startswith("/api/"):
            self._proxy()
            return
        self.send_error(404)

    def do_OPTIONS(self) -> None:
        if self.path.startswith("/api/"):
            self._proxy()
            return
        self.send_error(404)

    def _proxy(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length else None
        conn = http.client.HTTPConnection(API_HOST, API_PORT, timeout=600)
        headers = {k: v for k, v in self.headers.items() if k.lower() != "host"}
        try:
            conn.request(self.command, self.path, body=body, headers=headers)
            resp = conn.getresponse()
            payload = resp.read()
            self.send_response(resp.status)
            for k, v in resp.getheaders():
                if k.lower() in {"transfer-encoding", "connection"}:
                    continue
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)
        finally:
            conn.close()

    def _static(self, path: str) -> None:
        rel = unquote(path.lstrip("/")) or "index.html"
        candidate = (ROOT / rel).resolve()
        if not str(candidate).startswith(str(ROOT.resolve())):
            self.send_error(403)
            return
        if candidate.is_dir():
            candidate = candidate / "index.html"
        if not candidate.is_file():
            candidate = ROOT / "index.html"
        data = candidate.read_bytes()
        ctype = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    if not ROOT.is_dir():
        raise SystemExit(f"Missing {ROOT} — run npm run build first")
    # fixtures live under dist/fixtures when copied from public/
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Gothic Print Worlds stack on http://127.0.0.1:{PORT} (static {ROOT})")
    server.serve_forever()


if __name__ == "__main__":
    main()
