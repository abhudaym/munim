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


import pytest

from munim.scoring import BadRolls, game_score, score_frames, standing


@pytest.mark.parametrize(
    "rolls,score",
    [
        ([10] * 12, 300),
        ([5] * 21, 150),
        ([0] * 20, 0),
        ([9, 0] * 10, 90),
        ([10] * 9 + [7, 3, 5], 272),
        ([10, 7, 3, 9, 0, 10, 0, 8, 8, 2, 0, 6, 10, 10, 10, 8, 1], 167),  # the classic worked example
    ],
)
def test_game_score(rolls, score):
    assert game_score(rolls) == score


def test_running_totals_wait_for_bonus_balls():
    assert [f.total for f in score_frames([10, 10, 5])] == [25, None, None]
    assert [f.total for f in score_frames([7, 3, 4, 2])] == [14, 20]


@pytest.mark.parametrize(
    "rolls,pins",
    [([], 10), ([10], 10), ([3], 7), ([10] * 9 + [10], 10), ([10] * 9 + [7], 3), ([10] * 9 + [7, 3], 10),
     ([10] * 9 + [10, 4], 6), ([10] * 9 + [10, 10], 10), ([10] * 9 + [7, 2], None), ([10] * 12, None)],
)
def test_pins_standing(rolls, pins):
    assert standing(rolls) == pins


@pytest.mark.parametrize(
    "rolls", [[11], [-1], [6, 6], [10] * 9 + [5, 6], [10] * 9 + [7, 2, 1], [10] * 13, [10] * 9 + [10, 4, 7], [3]],
)
def test_bad_or_unfinished_rolls(rolls):
    with pytest.raises(BadRolls):
        game_score(rolls)


def test_frame_by_frame_session_and_stats(client):
    r = client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [[10] * 12, [9, 0] * 10]})
    assert r.status_code == 201 and r.json()["added"] == 2
    d = client.get("/api/bowling").json()
    assert d["high"] == 300 and d["games"] == 2 and d["detailed_games"] == 2
    assert d["strike_rate"] == 0.5 and d["open_frames"] == 10 and d["spare_rate"] == 0.0
    assert d["first_ball_average"] == 9.5
    assert d["session_list"][0]["rolls"][0] == [10] * 12
    gid = d["session_list"][0]["ids"][0]
    assert client.patch(f"/api/bowling/games/{gid}", json={"score": 100}).status_code == 422


def test_bad_game_is_rejected_with_its_number(client):
    r = client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [[10] * 12, [6, 6]]})
    assert r.status_code == 422 and "Game 2" in r.json()["detail"]
    assert client.get("/api/bowling").json()["games"] == 0


def test_quick_and_detailed_mix(client):
    client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "scores": [150], "games": [[10] * 12]})
    d = client.get("/api/bowling").json()
    assert d["games"] == 2 and d["detailed_games"] == 1 and d["average"] == 225.0


def test_splits_are_stored_and_counted(client):
    # game 1: frame 1 is 7/ (a converted split), frame 2 is 8-1 (a missed split), the rest gutter... finish with zeros
    game = [7, 3, 8, 1] + [0] * 16
    r = client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [game], "splits": [[1, 2]]})
    assert r.status_code == 201
    d = client.get("/api/bowling").json()
    assert d["splits"] == 2 and d["splits_made"] == 1
    assert d["session_list"][0]["splits"] == [[1, 2]]


@pytest.mark.parametrize("splits", [[3], [11], [0]])
def test_bad_splits_are_rejected(client, splits):
    game = [10, 7, 3] + [0] * 14  # frame 1 strike, frame 2 spare; frame 3 onwards gutter
    game = [10, 7, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    r = client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [game], "splits": [splits]})
    assert r.status_code == 422


def test_a_strike_frame_cannot_be_a_split(client):
    game = [10, 7, 3] + [0] * 16
    assert client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [game], "splits": [[1]]}).status_code == 422
    assert client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [game], "splits": [[2]]}).status_code == 201


def _post(client, day, scores=(), games=(), venue=None):
    r = client.post("/api/bowling/sessions", json={"played_on": day, "scores": list(scores), "games": list(games), "venue": venue})
    assert r.status_code == 201


def test_analytics_empty(client):
    assert client.get("/api/bowling/analytics").json() == {"games": 0}


def test_analytics_by_venue_weekday_and_game_number(client):
    # 2026-12-01 is a Tuesday, 2026-12-05 a Saturday
    for day in ("2026-11-03", "2026-11-10", "2026-12-01"):
        _post(client, day, scores=[200, 180, 160], venue="Strike Zone")
    _post(client, "2026-12-05", scores=[120, 130, 140], venue="Smaaash")
    d = client.get("/api/bowling/analytics").json()
    by = {v["venue"]: v for v in d["by_venue"]}
    assert by["Strike Zone"]["average"] == 180.0 and by["Strike Zone"]["games"] == 9 and by["Strike Zone"]["sessions"] == 3
    assert by["Smaaash"]["average"] == 130.0
    assert [w["day"] for w in d["by_weekday"]] == ["Tuesday", "Saturday"]
    assert {n["label"]: n["average"] for n in d["by_game_number"]} == {"Game 1": 180.0, "Game 2": 167.5, "Game 3": 155.0}
    assert d["milestones"]["p200"] == 3 and d["median"] == 170
    assert sum(b["games"] for b in d["distribution"]) == 12
    assert len(d["rolling"]) == 3  # 12 games: windows ending at games 10, 11, 12


def test_analytics_highlights_need_enough_games(client):
    _post(client, "2026-12-01", scores=[200, 190], venue="A")
    _post(client, "2026-12-02", scores=[100, 110], venue="B")
    assert client.get("/api/bowling/analytics").json()["highlights"] == []
    for day in ("2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"):
        _post(client, day, scores=[200, 190], venue="A")
        _post(client, day, scores=[100, 110], venue="B")
    notes = client.get("/api/bowling/analytics").json()["highlights"]
    assert any("at A against" in n and "at B" in n for n in notes)


def test_analytics_frame_stats_and_streaks(client):
    _post(client, "2026-12-01", games=[[10] * 12, [10, 10, 10] + [0] * 14])
    f = client.get("/api/bowling/analytics").json()["frames"]
    assert f["games"] == 2 and f["longest_strike_streak"] == 12
    assert f["turkeys"] == 4 + 1  # 12 in a row = four 3-in-a-rows, plus the one in game 2
    assert f["by_frame"][0]["strike_rate"] == 1.0 and f["by_frame"][9]["games"] == 2


def _one_frame_game(client, rolls, splits=None):
    client.post("/api/bowling/sessions", json={"played_on": "2026-12-01", "games": [rolls], "splits": [splits or []], "venue": "A"})
    g = client.get("/api/bowling").json()["session_list"][0]
    return g["ids"][0]


def test_retyping_balls_rescores_and_keeps_valid_splits(client):
    gid = _one_frame_game(client, [10] * 12)  # 300
    r = client.patch(f"/api/bowling/games/{gid}", json={"rolls": [0] * 20, "splits": []})
    assert r.status_code == 200 and r.json()["score"] == 0
    g = client.get("/api/bowling").json()["session_list"][0]
    assert g["scores"] == [0] and g["rolls"][0] == [0] * 20


def test_retyping_balls_rejects_bad_balls_and_leaves_game_alone(client):
    gid = _one_frame_game(client, [10] * 12)
    assert client.patch(f"/api/bowling/games/{gid}", json={"rolls": [11, 0]}).status_code == 422
    assert client.patch(f"/api/bowling/games/{gid}", json={"rolls": [5, 5]}).status_code == 422  # unfinished game
    assert client.get("/api/bowling").json()["high"] == 300


def test_changing_only_splits_on_a_frame_game(client):
    rolls = [7, 2] * 10
    gid = _one_frame_game(client, rolls)
    assert client.patch(f"/api/bowling/games/{gid}", json={"splits": [3]}).status_code == 200
    assert client.get("/api/bowling").json()["session_list"][0]["splits"][0] == [3]
    assert client.patch(f"/api/bowling/games/{gid}", json={"splits": [11]}).status_code == 422


def test_editing_date_and_note_but_not_into_the_future(client):
    _add(client, scores=[150])
    gid = client.get("/api/bowling").json()["session_list"][0]["ids"][0]
    assert client.patch(f"/api/bowling/games/{gid}", json={"played_on": "2026-11-20", "venue": "New", "note": "league"}).status_code == 200
    d = client.get("/api/bowling").json()["session_list"][0]
    assert d["played_on"] == "2026-11-20" and d["venue"] == "New"
    assert client.patch(f"/api/bowling/games/{gid}", json={"played_on": "2999-01-01"}).status_code == 422
