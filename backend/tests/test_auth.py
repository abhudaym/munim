from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from munim.api.app import create_app
from munim.auth import get_token


@pytest.fixture()
def app(data_dir):
    return create_app(data_dir=data_dir, load_llm_from_env=False)


@pytest.fixture()
def client(app):
    return TestClient(app)


def test_localhost_needs_no_token(client):
    assert client.get("/api/auth/check").status_code == 200


def test_proxied_request_without_token_is_refused(client):
    r = client.get("/api/auth/check", headers={"X-Forwarded-For": "100.64.0.2"})
    assert r.status_code == 401


def test_proxied_request_with_token_is_accepted(client, data_dir):
    token = get_token(data_dir)
    r = client.get("/api/auth/check", headers={"X-Forwarded-For": "100.64.0.2", "Authorization": f"Bearer {token}"})
    assert r.status_code == 200


def test_wrong_token_is_refused(client):
    r = client.get("/api/transactions", headers={"Tailscale-User-Login": "me@x", "Authorization": "Bearer nope"})
    assert r.status_code == 401


def test_health_is_open(client):
    assert client.get("/api/health", headers={"X-Forwarded-For": "1.2.3.4"}).status_code == 200


def test_require_token_env_forces_it_on_localhost(client, monkeypatch):
    monkeypatch.setenv("MUNIM_REQUIRE_TOKEN", "1")
    assert client.get("/api/auth/check").status_code == 401


def test_rotating_the_token_kills_the_old_one(client, data_dir):
    old = get_token(data_dir)
    new = get_token(data_dir, rotate=True)
    assert new != old
    h = {"X-Forwarded-For": "1.1.1.1"}
    assert client.get("/api/auth/check", headers={**h, "Authorization": f"Bearer {old}"}).status_code == 401
    assert client.get("/api/auth/check", headers={**h, "Authorization": f"Bearer {new}"}).status_code == 200


def test_token_file_is_private(data_dir, app):
    get_token(data_dir)
    assert (data_dir / "token").stat().st_mode & 0o077 == 0


def test_same_idempotency_key_saves_once(client):
    acct = client.post("/api/accounts", json={"name": "Savings", "type": "cash"}).json()
    body = {"as_of": "2026-12-01", "value": 1000}
    h = {"Idempotency-Key": "abc-123"}
    first = client.post(f"/api/accounts/{acct['id']}/snapshots", json=body, headers=h)
    again = client.post(f"/api/accounts/{acct['id']}/snapshots", json={**body, "value": 999}, headers=h)
    assert first.status_code == again.status_code
    assert again.json() == first.json()  # the stored answer, not a second write
    assert len(client.get(f"/api/accounts/{acct['id']}/snapshots").json()) == 1


def test_idempotency_key_replays_a_repeated_create(client):
    client.post("/api/accounts", json={"name": "A", "type": "cash"}, headers={"Idempotency-Key": "k1"})
    r = client.post("/api/accounts", json={"name": "B", "type": "cash"}, headers={"Idempotency-Key": "k1"})
    assert r.status_code == 201  # the first answer comes back; nothing new is created
    assert len(client.get("/api/accounts").json()) == 1


def test_idempotency_key_on_a_different_path_is_refused(client):
    client.post("/api/accounts", json={"name": "A", "type": "cash"}, headers={"Idempotency-Key": "k2"})
    r = client.post("/api/dashboard/tiles", json={"title": "t", "question": "q", "sql": "select 1"}, headers={"Idempotency-Key": "k2"})
    assert r.status_code == 422
