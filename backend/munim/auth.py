"""Access control for when Munim is reached from another device.

Opening Munim on this computer (localhost) needs nothing. A request that arrives through a proxy
(Tailscale Serve adds forwarded headers) or from another machine must carry the pairing token:
`Authorization: Bearer <token>`. The token lives in <data dir>/token and is shown by `munim phone`.

Also here: Idempotency-Key replay, so a phone that retries a queued write after a dropped
connection never saves it twice.
"""

from __future__ import annotations

import hmac
import os
import secrets
import sqlite3
from pathlib import Path

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from starlette.middleware.base import BaseHTTPMiddleware

# "testclient" is what Starlette's TestClient reports as the peer.
LOOPBACK = {"127.0.0.1", "::1", "localhost", "testclient"}
PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "forwarded", "tailscale-user-login")
OPEN_PATHS = {"/api/health"}
MUTATING = {"POST", "PUT", "PATCH", "DELETE"}


def token_path(data: Path) -> Path:
    return data / "token"


def get_token(data: Path, rotate: bool = False) -> str:
    path = token_path(data)
    if path.is_file() and not rotate:
        value = path.read_text().strip()
        if value:
            return value
    value = secrets.token_urlsafe(32)
    path.write_text(value + "\n")
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return value


def is_remote(request: Request) -> bool:
    if os.environ.get("MUNIM_REQUIRE_TOKEN") == "1":
        return True
    host = request.client.host if request.client else ""
    if host not in LOOPBACK:
        return True
    return any(h in request.headers for h in PROXY_HEADERS)


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization", "")
    return header[7:].strip() if header.lower().startswith("bearer ") else ""


class AuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and path not in OPEN_PATHS and is_remote(request):
            expected = get_token(request.app.state.data_dir)
            if not hmac.compare_digest(_bearer(request).encode(), expected.encode()):
                return JSONResponse({"detail": "unauthorised"}, status_code=401)
        return await call_next(request)


_SCHEMA = """CREATE TABLE IF NOT EXISTS idempotency (
  key TEXT PRIMARY KEY, method TEXT NOT NULL, path TEXT NOT NULL,
  status INTEGER NOT NULL, content_type TEXT, body BLOB, created_at TEXT DEFAULT CURRENT_TIMESTAMP)"""


def _conn(request: Request) -> sqlite3.Connection:
    conn = sqlite3.connect(request.app.state.db_path, timeout=5)
    conn.execute(_SCHEMA)
    return conn


class IdempotencyMiddleware(BaseHTTPMiddleware):
    """Replays the stored answer when the same Idempotency-Key arrives again."""

    async def dispatch(self, request: Request, call_next):
        key = request.headers.get("idempotency-key")
        if not key or request.method not in MUTATING or len(key) > 100:
            return await call_next(request)
        conn = _conn(request)
        try:
            row = conn.execute(
                "SELECT method, path, status, content_type, body FROM idempotency WHERE key=?", (key,)
            ).fetchone()
            if row:
                if (row[0], row[1]) != (request.method, request.url.path):
                    return JSONResponse({"detail": "idempotency key reused for another request"}, status_code=422)
                return Response(row[4] or b"", status_code=row[2], media_type=row[3])
            response = await call_next(request)
            if response.status_code >= 500:
                return response
            body = b"".join([chunk async for chunk in response.body_iterator])
            conn.execute(
                "INSERT OR IGNORE INTO idempotency (key, method, path, status, content_type, body) VALUES (?,?,?,?,?,?)",
                (key, request.method, request.url.path, response.status_code, response.headers.get("content-type"), body),
            )
            conn.commit()
            headers = {k: v for k, v in response.headers.items() if k.lower() not in ("content-length",)}
            return Response(body, status_code=response.status_code, headers=headers)
        finally:
            conn.close()
