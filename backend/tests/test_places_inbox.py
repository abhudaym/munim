import io
import json
import os
import time
import zipfile
from datetime import datetime

import pytest

from tests.test_places import _gps_exif, _jpeg, _place, _visit

MALL = (28.5405, 77.0976)
CAFE = (28.4950, 77.0890)  # about 5 km from the mall
JAIPUR = (26.9855, 75.8513)


def _photo(lat=None, lng=None, when="2026:11:29 19:45:10", color=(200, 80, 60), size=(900, 600)):
    ex = _gps_exif(lat, lng, when) if lat is not None else None
    if ex is None:
        from PIL import Image

        ex = Image.Exif()
        ex.get_ifd(0x8769)[36867] = when
    return _jpeg(*size, color=color, exif=ex)


def _drop(client, *named):
    files = [("files", (n, b, "application/octet-stream")) for n, b in named]
    return client.post("/api/places/inbox/upload", files=files)


def _groups(client):
    return client.get("/api/places/inbox").json()


def test_empty_inbox(client):
    d = _groups(client)
    assert d["total"] == 0 and d["groups"] == []


def test_upload_groups_by_time_and_place(client):
    r = _drop(client,
        ("a.jpg", _photo(*MALL, "2026:11:29 19:00:00", (1, 2, 3))),
        ("b.jpg", _photo(*MALL, "2026:11:29 19:40:00", (4, 5, 6))),
        ("c.jpg", _photo(*CAFE, "2026:11:29 21:00:00", (7, 8, 9))),   # same evening, 5 km away: its own group
        ("d.jpg", _photo(*MALL, "2026:12:05 12:00:00", (9, 9, 9))),   # another day
    )
    assert r.json()["added"] == 4
    g = _groups(client)["groups"]
    assert [x["count"] for x in g] == [1, 1, 2]  # newest first
    assert g[0]["start"].startswith("2026-12-05")
    assert g[2]["start"].startswith("2026-11-29T19:00")
    assert g[2]["lat"] == pytest.approx(MALL[0], abs=0.001)


def test_same_photo_twice_is_added_once_and_zip_is_read(client):
    blob = _photo(*MALL)
    assert _drop(client, ("a.jpg", blob)).json()["added"] == 1
    again = _drop(client, ("copy.jpg", blob)).json()
    assert again["added"] == 0 and again["duplicates"] == 1
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Google Photos/x.jpg", _photo(*MALL, "2026:11:30 10:00:00", (50, 60, 70)))
        z.writestr("Google Photos/y.jpg", blob)          # already there
        z.writestr("Google Photos/notes.txt", b"hello")  # not a photo
        z.writestr("__MACOSX/._x.jpg", b"junk")
    r = _drop(client, ("takeout.zip", buf.getvalue())).json()
    assert r["added"] == 1 and r["duplicates"] == 1 and r["skipped"] == 1
    assert _groups(client)["total"] == 2


def test_not_a_photo_is_skipped_not_fatal(client):
    r = _drop(client, ("bad.jpg", b"not an image"), ("ok.jpg", _photo(*MALL))).json()
    assert r["added"] == 1 and r["skipped"] == 1 and r["skipped_names"] == ["bad.jpg"]


def test_takeout_sidecar_fills_in_a_missing_place_and_time(client):
    from PIL import Image

    plain = io.BytesIO()
    Image.new("RGB", (400, 300), (11, 22, 33)).save(plain, "JPEG")  # no exif at all
    side = {"photoTakenTime": {"timestamp": str(int(datetime(2026, 10, 3, 9, 30).timestamp()))}, "geoData": {"latitude": JAIPUR[0], "longitude": JAIPUR[1]}}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("amer.jpg", plain.getvalue())
        z.writestr("amer.jpg.supplemental-metadata.json", json.dumps(side))
    assert _drop(client, ("t.zip", buf.getvalue())).json()["added"] == 1
    g = _groups(client)["groups"][0]
    assert g["start"].startswith("2026-10-03T09:30") and g["lat"] == pytest.approx(JAIPUR[0])


def test_photo_without_date_goes_to_its_own_group(client):
    from PIL import Image

    plain = io.BytesIO()
    Image.new("RGB", (200, 200), (5, 5, 5)).save(plain, "JPEG")
    _drop(client, ("nodate.jpg", plain.getvalue()), ("a.jpg", _photo(*MALL)))
    g = _groups(client)["groups"]
    assert len(g) == 2 and g[-1]["start"] is None


def test_group_is_matched_to_a_saved_place_and_its_city(client):
    city = _place(client, "Gurugram", 28.4595, 77.0266, kind="City")
    mall = _place(client, "Ambience Mall", *MALL, parent_id=city)
    _drop(client, ("a.jpg", _photo(*MALL)))
    g = _groups(client)["groups"][0]
    assert g["match"] == {"id": mall, "name": "Ambience Mall"} and g["city"]["id"] == city
    far = _drop(client, ("j.jpg", _photo(*JAIPUR, "2026:10:01 10:00:00", (33, 44, 55))))
    assert far.json()["added"] == 1
    j = [x for x in _groups(client)["groups"] if x["start"].startswith("2026-10-01")][0]
    assert j["match"] is None and j["city"] is None


def test_confirm_files_photos_as_a_visit_on_a_new_place_and_moves_files(client, data_dir):
    _drop(client, ("a.jpg", _photo(*MALL, "2026:11:29 19:00:00", (1, 2, 3))), ("b.jpg", _photo(*MALL, "2026:11:29 19:30:00", (4, 5, 6))))
    g = _groups(client)["groups"][0]
    r = client.post("/api/places/inbox/confirm", json={
        "photo_ids": g["photo_ids"], "new_place": {"name": "Ambience Mall", "lat": MALL[0], "lng": MALL[1], "area": "Gurugram", "kind": "Mall"},
        "visited_on": "2026-11-29", "title": "Dinner", "notes": "Level 3",
    })
    assert r.status_code == 201 and r.json()["added"] == 2
    p = client.get(f"/api/places/{r.json()['place_id']}").json()
    assert p["photos"] == 2 and p["visit_list"][0]["title"] == "Dinner"
    first = p["visit_list"][0]["photos"][0]
    assert client.get(first["full"]).status_code == 200
    assert _groups(client)["total"] == 0
    assert list((data_dir / "places" / "pending").glob("*")) == []
    # the same photos dropped again are recognised as already filed
    assert _drop(client, ("a-again.jpg", _photo(*MALL, "2026:11:29 19:00:00", (1, 2, 3)))).json()["duplicates"] == 1


def test_confirm_onto_a_city_and_existing_place_and_errors(client):
    city = _place(client, "Gurugram", 28.4595, 77.0266, kind="City")
    _drop(client, ("a.jpg", _photo(*CAFE)))
    ids = _groups(client)["groups"][0]["photo_ids"]
    assert client.post("/api/places/inbox/confirm", json={"photo_ids": ids, "visited_on": "2026-11-29"}).status_code == 422  # no place named
    assert client.post("/api/places/inbox/confirm", json={"photo_ids": [999], "place_id": city, "visited_on": "2026-11-29"}).status_code == 404
    assert client.post("/api/places/inbox/confirm", json={"photo_ids": ids, "place_id": city, "visited_on": "2999-01-01"}).status_code == 422
    ok = client.post("/api/places/inbox/confirm", json={"photo_ids": ids, "place_id": city, "visited_on": "2026-11-29"})
    assert ok.status_code == 201
    assert client.post("/api/places/inbox/confirm", json={"photo_ids": ids, "place_id": city, "visited_on": "2026-11-29"}).status_code == 404  # already filed


def test_discard_keeps_it_from_coming_back(client, data_dir):
    blob = _photo(*MALL)
    _drop(client, ("a.jpg", blob))
    ids = _groups(client)["groups"][0]["photo_ids"]
    assert client.post("/api/places/inbox/discard", json={"photo_ids": ids}).json() == {"discarded": 1}
    assert _groups(client)["total"] == 0
    assert _drop(client, ("a.jpg", blob)).json()["duplicates"] == 1
    assert _groups(client)["total"] == 0
    assert client.get(f"/api/places/inbox/photos/{ids[0]}/image").status_code == 404


def test_folder_scan_reads_new_files_once_and_waits_for_settling(client, data_dir, monkeypatch, tmp_path):
    folder = tmp_path / "drop"
    (folder / "sub").mkdir(parents=True)
    monkeypatch.setenv("MUNIM_INBOX_DIR", str(folder))
    old = time.time() - 60
    for name, color in (("one.jpg", (1, 1, 1)), ("sub/two.jpg", (2, 2, 2))):
        f = folder / name
        f.write_bytes(_photo(*MALL, "2026:11:29 19:00:00", color))
        os.utime(f, (old, old))
    fresh = folder / "still-syncing.jpg"
    fresh.write_bytes(_photo(*MALL, "2026:11:29 19:10:00", (3, 3, 3)))  # modified just now
    (folder / ".hidden.jpg").write_bytes(b"x")
    (folder / "x.syncthing.tmp").write_bytes(b"x")
    r = client.post("/api/places/inbox/scan").json()
    assert r["added"] == 2 and r["folder"] == str(folder)
    again = client.post("/api/places/inbox/scan").json()
    assert again["added"] == 0 and again["duplicates"] == 0  # unchanged files are not even re-read
    os.utime(fresh, (old, old))
    assert client.post("/api/places/inbox/scan").json()["added"] == 1
    assert _groups(client)["total"] == 3


def test_city_level_rules(client):
    city = _place(client, "Gurugram", 28.4595, 77.0266, kind="City")
    mall = _place(client, "Ambience Mall", *MALL, parent_id=city)
    assert client.get(f"/api/places/{mall}").json()["parent"] == {"id": city, "name": "Gurugram"}
    c = client.get(f"/api/places/{city}").json()
    assert [k["name"] for k in c["children"]] == ["Ambience Mall"]
    # only two levels
    assert client.patch(f"/api/places/{city}", json={"parent_id": mall}).status_code == 422
    other = _place(client, "Cafe", *CAFE)
    assert client.patch(f"/api/places/{other}", json={"parent_id": mall}).status_code == 422   # mall is inside a city already
    assert client.patch(f"/api/places/{mall}", json={"parent_id": mall}).status_code == 422
    assert client.patch(f"/api/places/{city}", json={"parent_id": other}).status_code == 422  # a city with places inside cannot move in
    assert client.patch(f"/api/places/{other}", json={"parent_id": 999}).status_code == 422
    assert client.patch(f"/api/places/{other}", json={"parent_id": city}).status_code == 200


def test_city_borrows_a_cover_and_counts_what_is_inside(client):
    city = _place(client, "Gurugram", 28.4595, 77.0266, kind="City")
    mall = _place(client, "Ambience Mall", *MALL, parent_id=city)
    v = _visit(client, mall)
    client.post(f"/api/places/visits/{v}/photos", files=[("files", ("a.jpg", _jpeg(600, 400), "image/jpeg"))])
    listed = {p["name"]: p for p in client.get("/api/places").json()["places"]}
    assert listed["Gurugram"]["cover"] is not None and listed["Gurugram"]["children"] == 1
    assert listed["Gurugram"]["inside_photos"] == 1 and listed["Gurugram"]["photos"] == 0
    assert client.get(f"/api/places/{city}").json()["cover"] is not None


def test_deleting_a_city_frees_the_places_inside(client):
    city = _place(client, "Gurugram", 28.4595, 77.0266, kind="City")
    mall = _place(client, "Ambience Mall", *MALL, parent_id=city)
    assert client.delete(f"/api/places/{city}").status_code == 204
    assert client.get(f"/api/places/{mall}").json()["parent_id"] is None


def test_reverse_lookup_and_failure(client, monkeypatch):
    from munim.api import places

    monkeypatch.setattr(places, "_reverse", lambda la, lo: ("Ambience Mall", "Gurugram, Haryana", "Ambience Mall, Gurugram"))
    assert client.get("/api/places/reverse", params={"lat": 28.54, "lng": 77.09}).json()["name"] == "Ambience Mall"

    def boom(la, lo):
        raise OSError("offline")

    monkeypatch.setattr(places, "_reverse", boom)
    assert client.get("/api/places/reverse", params={"lat": 28.54, "lng": 77.09}).status_code == 502
