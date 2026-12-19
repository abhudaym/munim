import io

import pytest
from PIL import Image


def _jpeg(w=3000, h=2000, color=(200, 80, 60), exif=None) -> bytes:
    img = Image.new("RGB", (w, h), color)
    buf = io.BytesIO()
    kwargs = {"exif": exif} if exif is not None else {}
    img.save(buf, "JPEG", **kwargs)
    return buf.getvalue()


def _gps_exif(lat, lng, taken="2026:11:29 19:45:10"):
    ex = Image.Exif()
    ex.get_ifd(0x8769)[36867] = taken
    gps = ex.get_ifd(0x8825)
    gps[1], gps[2] = ("N" if lat >= 0 else "S"), (abs(lat) // 1, (abs(lat) % 1) * 60 // 1, ((abs(lat) % 1) * 60 % 1) * 60)
    gps[3], gps[4] = ("E" if lng >= 0 else "W"), (abs(lng) // 1, (abs(lng) % 1) * 60 // 1, ((abs(lng) % 1) * 60 % 1) * 60)
    return ex


def _place(client, name="Ambience Mall", lat=28.5, lng=77.09, **kw):
    r = client.post("/api/places", json={"name": name, "lat": lat, "lng": lng, "area": "Gurgaon, Haryana", **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _visit(client, pid, day="2026-11-29", **kw):
    r = client.post(f"/api/places/{pid}/visits", json={"visited_on": day, **kw})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _upload(client, vid, *blobs):
    return client.post(f"/api/places/visits/{vid}/photos", files=[("files", (f"p{i}.jpg", b, "image/jpeg")) for i, b in enumerate(blobs)])


def test_empty(client):
    d = client.get("/api/places").json()
    assert d["places"] == [] and d["totals"] == {"places": 0, "visits": 0, "photos": 0, "areas": 0}
    assert client.get("/api/places/timeline").json() == []


def test_place_visit_and_totals(client):
    pid = _place(client)
    _visit(client, pid, "2026-11-29", title="Movie", notes="Food court is on 2")
    _visit(client, pid, "2026-01-02")
    p = client.get(f"/api/places/{pid}").json()
    assert p["visits"] == 2 and p["first_visit"] == "2026-01-02" and p["last_visit"] == "2026-11-29"
    assert [v["visited_on"] for v in p["visit_list"]] == ["2026-11-29", "2026-01-02"]
    assert p["years"] == [2026]
    t = client.get("/api/places").json()["totals"]
    assert t == {"places": 1, "visits": 2, "photos": 0, "areas": 1}
    tl = client.get("/api/places/timeline").json()
    assert tl[0]["place"] == "Ambience Mall" and tl[0]["title"] == "Movie"


def test_validation(client):
    assert client.post("/api/places", json={"name": "x", "lat": 95, "lng": 0}).status_code == 422
    assert client.post("/api/places", json={"name": "", "lat": 1, "lng": 1}).status_code == 422
    pid = _place(client)
    assert client.post(f"/api/places/{pid}/visits", json={"visited_on": "2999-01-01"}).status_code == 422
    assert client.post(f"/api/places/{pid}/visits", json={"visited_on": "2026-05-05", "ended_on": "2026-05-01"}).status_code == 422
    assert client.post("/api/places/999/visits", json={"visited_on": "2026-05-05"}).status_code == 404
    assert client.get("/api/places/999").status_code == 404


def test_photo_is_shrunk_and_served_both_sizes(client, data_dir):
    pid = _place(client)
    vid = _visit(client, pid)
    r = _upload(client, vid, _jpeg(4000, 3000))
    assert r.status_code == 201 and r.json()["added"] == 1
    ph = r.json()["photos"][0]
    assert (ph["width"], ph["height"]) == (2000, 1500)
    full = Image.open(io.BytesIO(client.get(ph["full"]).content))
    thumb = Image.open(io.BytesIO(client.get(ph["thumb"]).content))
    assert max(full.size) == 2000 and max(thumb.size) == 480
    # the original is not kept: only the two shrunk files exist
    assert sorted(f.name for f in (data_dir / "places").iterdir()) == [f"{ph['id']}-t.jpg", f"{ph['id']}.jpg"]
    p = client.get(f"/api/places/{pid}").json()
    assert p["photos"] == 1 and p["cover"]["id"] == ph["id"]


def test_small_photo_is_not_enlarged(client):
    vid = _visit(client, _place(client))
    ph = _upload(client, vid, _jpeg(800, 600)).json()["photos"][0]
    assert (ph["width"], ph["height"]) == (800, 600)


def test_bad_file_rejected_and_nothing_saved(client, data_dir):
    vid = _visit(client, _place(client))
    r = _upload(client, vid, _jpeg(400, 300), b"this is not a photo")
    assert r.status_code == 415
    assert client.get("/api/places").json()["totals"]["photos"] == 0
    assert not list((data_dir / "places").glob("*")) if (data_dir / "places").exists() else True


def test_exif_date_and_gps_read(client):
    blob = _jpeg(600, 400, exif=_gps_exif(28.4595, 77.0266))
    r = client.post("/api/places/exif", files={"file": ("a.jpg", blob, "image/jpeg")}).json()
    assert r["taken_at"] == "2026-11-29T19:45:10"
    assert r["lat"] == pytest.approx(28.4595, abs=0.001) and r["lng"] == pytest.approx(77.0266, abs=0.001)
    none = client.post("/api/places/exif", files={"file": ("a.jpg", _jpeg(100, 100), "image/jpeg")}).json()
    assert none == {"taken_at": None, "lat": None, "lng": None}


def test_photo_order_follows_when_it_was_taken(client):
    vid = _visit(client, _place(client))
    late = _jpeg(300, 200, exif=_gps_exif(1, 1, "2026:11:29 22:00:00"))
    early = _jpeg(300, 200, exif=_gps_exif(1, 1, "2026:11:29 08:00:00"))
    _upload(client, vid, late, early)
    shots = client.get(f"/api/places/{client.get('/api/places').json()['places'][0]['id']}").json()["visit_list"][0]["photos"]
    assert [p["taken_at"] for p in shots] == ["2026-11-29T08:00:00", "2026-11-29T22:00:00"]


def test_edit_and_delete_remove_files(client, data_dir):
    pid = _place(client)
    vid = _visit(client, pid)
    ph = _upload(client, vid, _jpeg(500, 400), _jpeg(500, 400)).json()["photos"]
    assert client.patch(f"/api/places/{pid}", json={"name": "Ambience", "kind": "Mall"}).status_code == 200
    assert client.patch(f"/api/places/visits/{vid}", json={"title": "Dinner", "notes": "x"}).status_code == 200
    p = client.get(f"/api/places/{pid}").json()
    assert p["name"] == "Ambience" and p["kind"] == "Mall" and p["visit_list"][0]["title"] == "Dinner"
    assert client.delete(f"/api/places/photos/{ph[0]['id']}").status_code == 204
    assert client.get(ph[0]["full"]).status_code == 404
    assert len(list((data_dir / "places").glob("*"))) == 2
    assert client.delete(f"/api/places/visits/{vid}").status_code == 204
    assert list((data_dir / "places").glob("*")) == []
    assert client.delete(f"/api/places/{pid}").status_code == 204
    assert client.get("/api/places").json()["places"] == []


def test_deleting_a_place_removes_its_visits_and_photos(client, data_dir):
    pid = _place(client)
    other = _place(client, "Other")
    v1, v2 = _visit(client, pid), _visit(client, other)
    _upload(client, v1, _jpeg(300, 200))
    _upload(client, v2, _jpeg(300, 200))
    client.delete(f"/api/places/{pid}")
    d = client.get("/api/places").json()
    assert [p["name"] for p in d["places"]] == ["Other"] and d["totals"]["photos"] == 1
    assert len(list((data_dir / "places").glob("*"))) == 2


def test_search_uses_the_geocoder_and_survives_it_failing(client, monkeypatch):
    from munim.api import places

    places._geocode.cache_clear()
    monkeypatch.setattr(places, "_geocode", lambda q: (("Ambience Mall", "Ambience Mall, Gurgaon, Haryana, India", 28.5, 77.09, "mall"),))
    r = client.get("/api/places/search", params={"q": "ambience mall"}).json()
    assert r[0]["name"] == "Ambience Mall" and r[0]["lat"] == 28.5
    assert client.get("/api/places/search", params={"q": "ab"}).json() == []

    def boom(q):
        raise OSError("offline")

    monkeypatch.setattr(places, "_geocode", boom)
    assert client.get("/api/places/search", params={"q": "ambience mall"}).status_code == 502


def test_photos_need_the_token_when_remote(client, monkeypatch):
    monkeypatch.setenv("MUNIM_REQUIRE_TOKEN", "1")
    assert client.get("/api/places").status_code == 401
    assert client.get("/api/places/photos/1/image").status_code == 401
