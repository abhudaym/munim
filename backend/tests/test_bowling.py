def _add(client, day="2026-12-01", scores=(150, 180, 210), venue="Strike Zone"):
    return client.post("/api/bowling/sessions", json={"played_on": day, "scores": list(scores), "venue": venue})


def test_empty(client):
    d = client.get("/api/bowling").json()
    assert d["games"] == 0 and d["average"] is None and d["high"] is None and d["months"] == []


def test_session_stats(client):
    assert _add(client).status_code == 201
    _add(client, day="2026-12-08", scores=[200, 100], venue="Other")
    d = client.get("/api/bowling").json()
    assert d["games"] == 5 and d["sessions"] == 2
    assert d["average"] == 168.0
    assert d["high"] == 210 and d["high_on"] == "2026-12-01"
    assert d["best_three"] == 540
    assert d["months"] == [{"month": "2026-12", "games": 5, "average": 168.0, "high": 210}]
    assert [s["played_on"] for s in d["session_list"]] == ["2026-12-08", "2026-12-01"]
    assert d["session_list"][1]["series"] == 540
    assert {v["venue"] for v in d["venues"]} == {"Strike Zone", "Other"}


def test_last_ten_vs_previous_ten(client):
    _add(client, day="2026-11-01", scores=[100] * 10)
    _add(client, day="2026-12-01", scores=[200] * 10)
    d = client.get("/api/bowling").json()
    assert d["last10_average"] == 200.0 and d["previous10_average"] == 100.0


def test_rejects_bad_scores_and_future_dates(client):
    assert _add(client, scores=[301]).status_code == 422
    assert _add(client, scores=[-1]).status_code == 422
    assert _add(client, scores=[]).status_code == 422
    assert _add(client, day="2999-01-01").status_code == 422


def test_edit_and_delete(client):
    _add(client, scores=[150])
    gid = client.get("/api/bowling").json()["session_list"][0]["ids"][0]
    assert client.patch(f"/api/bowling/games/{gid}", json={"score": 160}).status_code == 200
    assert client.get("/api/bowling").json()["high"] == 160
    assert client.patch(f"/api/bowling/games/{gid}", json={"score": 999}).status_code == 422
    assert client.delete(f"/api/bowling/games/{gid}").status_code == 204
    assert client.delete(f"/api/bowling/games/{gid}").status_code == 404
    assert client.get("/api/bowling").json()["games"] == 0


def test_blank_venue_is_none(client):
    _add(client, venue="  ")
    assert client.get("/api/bowling").json()["session_list"][0]["venue"] is None
