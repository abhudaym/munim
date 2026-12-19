"""Places you have been: a map pin, the visits to it, and the photos from each visit."""

from __future__ import annotations

import hashlib
import io
import json
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from munim.api.deps import get_data_dir, get_session
from munim.db.models import Place, PlacePhoto, Visit

router = APIRouter(prefix="/api/places")

FULL_SIDE = 2000  # photos are shrunk to this on the long side; originals are not kept
THUMB_SIDE = 480
MAX_UPLOAD = 40 * 1024 * 1024
GEOCODER = "https://nominatim.openstreetmap.org/search"


def _clean(text: str | None) -> str | None:
    text = (text or "").strip()
    return text or None


class PlaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    area: str | None = Field(default=None, max_length=160)
    kind: str | None = Field(default=None, max_length=30)
    parent_id: int | None = None  # the city this place is in


class PlacePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    area: str | None = Field(default=None, max_length=160)
    kind: str | None = Field(default=None, max_length=30)
    parent_id: int | None = None


class VisitIn(BaseModel):
    visited_on: date
    ended_on: date | None = None
    title: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=5000)


class VisitPatch(BaseModel):
    visited_on: date | None = None
    ended_on: date | None = None
    title: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=5000)


def _dir(data_dir: Path) -> Path:
    path = data_dir / "places"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _files(data_dir: Path, photo_id: int) -> tuple[Path, Path]:
    d = _dir(data_dir)
    return d / f"{photo_id}.jpg", d / f"{photo_id}-t.jpg"


def _dms(value, ref) -> float | None:
    try:
        d, m, s = (float(x) for x in value)
    except (TypeError, ValueError):
        return None
    out = d + m / 60 + s / 3600
    return -out if ref in ("S", "W") else out


def _exif(img: Image.Image) -> tuple[datetime | None, float | None, float | None]:
    """When and where the camera says the photo was taken. Missing bits come back as None."""
    taken = lat = lng = None
    try:
        ex = img.getexif()
        raw = ex.get_ifd(0x8769).get(36867) or ex.get(306)
        if raw:
            taken = datetime.strptime(str(raw).strip(), "%Y:%m:%d %H:%M:%S")
        gps = ex.get_ifd(0x8825)
        if gps and 2 in gps and 4 in gps:
            lat, lng = _dms(gps[2], gps.get(1)), _dms(gps[4], gps.get(3))
            if lat is None or lng is None or not (-90 <= lat <= 90 and -180 <= lng <= 180) or (lat == 0 and lng == 0):
                lat = lng = None
    except Exception:  # a badly written tag is not worth losing the photo
        pass
    return taken, lat, lng


def _open(raw: bytes) -> Image.Image:
    if len(raw) > MAX_UPLOAD:
        raise HTTPException(413, "That photo is over 40 MB.")
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(415, "That file is not a photo I can read. Use JPEG, PNG or WebP.") from None
    return img


def _jpeg(img: Image.Image, side: int, quality: int) -> tuple[bytes, tuple[int, int]]:
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((side, side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality, optimize=True)
    return buf.getvalue(), img.size


def _photo_json(p: PlacePhoto) -> dict:
    return {
        "id": p.id, "width": p.width, "height": p.height,
        "taken_at": p.taken_at.isoformat() if p.taken_at else None,
        "has_location": p.lat is not None,
        "thumb": f"/api/places/photos/{p.id}/image?size=thumb",
        "full": f"/api/places/photos/{p.id}/image",
    }


def _visit_json(v: Visit, photos: list[PlacePhoto]) -> dict:
    return {
        "id": v.id, "place_id": v.place_id, "visited_on": v.visited_on, "ended_on": v.ended_on,
        "title": v.title, "notes": v.notes, "photos": [_photo_json(p) for p in photos],
    }


def _photos_by_visit(session: Session, visit_ids: list[int]) -> dict[int, list[PlacePhoto]]:
    out: dict[int, list[PlacePhoto]] = defaultdict(list)
    if visit_ids:
        rows = session.scalars(select(PlacePhoto).where(PlacePhoto.visit_id.in_(visit_ids)).order_by(PlacePhoto.taken_at, PlacePhoto.id))
        for p in rows:
            out[p.visit_id].append(p)
    return out


def _place_json(p: Place, visits: list[Visit], photos: dict[int, list[PlacePhoto]]) -> dict:
    vs = sorted(visits, key=lambda v: (v.visited_on, v.id), reverse=True)
    all_photos = [ph for v in vs for ph in photos.get(v.id, [])]
    return {
        "id": p.id, "name": p.name, "lat": p.lat, "lng": p.lng, "area": p.area, "kind": p.kind, "parent_id": p.parent_id,
        "visits": len(vs), "photos": len(all_photos),
        "first_visit": vs[-1].visited_on if vs else None, "last_visit": vs[0].visited_on if vs else None,
        "years": sorted({v.visited_on.year for v in vs}, reverse=True),
        "cover": _photo_json(all_photos[0]) if all_photos else None,
    }


@router.get("")
def list_places(session: Session = Depends(get_session)) -> dict:
    places = list(session.scalars(select(Place).order_by(Place.name)))
    visits = list(session.scalars(select(Visit)))
    by_place: dict[int, list[Visit]] = defaultdict(list)
    for v in visits:
        by_place[v.place_id].append(v)
    photos = _photos_by_visit(session, [v.id for v in visits])
    items = [_place_json(p, by_place[p.id], photos) for p in places]
    # A city with no photos of its own borrows a cover from the places inside it, and counts them.
    by_id = {i["id"]: i for i in items}
    for i in items:
        i["children"] = 0
    for i in items:
        parent = by_id.get(i["parent_id"]) if i["parent_id"] else None
        if parent:
            parent["children"] += 1
            parent.setdefault("inside_visits", 0)
            parent["inside_visits"] += i["visits"]
            parent["inside_photos"] = parent.get("inside_photos", 0) + i["photos"]
            if parent["cover"] is None and i["cover"] is not None:
                parent["cover"] = i["cover"]
    return {
        "places": items,
        "totals": {
            "places": len(items), "visits": len(visits), "photos": sum(len(x) for x in photos.values()),
            "areas": len({(p.area or "").split(",")[0].strip() for p in places if p.area}),
        },
    }


@router.get("/timeline")
def timeline(session: Session = Depends(get_session)) -> list[dict]:
    rows = session.execute(select(Visit, Place).join(Place, Place.id == Visit.place_id).order_by(Visit.visited_on.desc(), Visit.id.desc())).all()
    photos = _photos_by_visit(session, [v.id for v, _ in rows])
    out = []
    for v, p in rows:
        ph = photos.get(v.id, [])
        out.append({
            "id": v.id, "place_id": p.id, "place": p.name, "area": p.area, "kind": p.kind,
            "visited_on": v.visited_on, "ended_on": v.ended_on, "title": v.title, "notes": v.notes,
            "photos": len(ph), "cover": _photo_json(ph[0]) if ph else None,
        })
    return out


@lru_cache(maxsize=256)
def _geocode(query: str) -> tuple:
    params = urllib.parse.urlencode({"q": query, "format": "jsonv2", "limit": 8, "addressdetails": 0})
    req = urllib.request.Request(f"{GEOCODER}?{params}", headers={"User-Agent": "Munim/1.0 (personal, local)"})
    with urllib.request.urlopen(req, timeout=8) as r:  # noqa: S310 - fixed https host
        data = json.load(r)
    return tuple(
        (str(d.get("name") or str(d.get("display_name", "")).split(",")[0]), str(d.get("display_name", "")), float(d["lat"]), float(d["lon"]), str(d.get("type") or ""))
        for d in data
    )


@router.get("/search")
def search(q: str) -> list[dict]:
    """Find a place by name through OpenStreetMap's search. Needs the internet; answers are cached."""
    q = q.strip()
    if len(q) < 3:
        return []
    try:
        found = _geocode(q.lower())
    except Exception:
        raise HTTPException(502, "Place search is not reachable right now. Drop a pin on the map instead.") from None
    return [{"name": n, "label": label, "lat": la, "lng": lo, "type": t} for n, label, la, lo, t in found]


@router.post("/exif")
async def read_exif(file: UploadFile = File(...)) -> dict:
    """Where and when a photo was taken, so a place can be pinned from it. Nothing is stored."""
    taken, lat, lng = _exif(_open(await file.read()))
    return {"taken_at": taken.isoformat() if taken else None, "lat": lat, "lng": lng}


def _check_parent(session: Session, place_id: int | None, parent_id: int | None) -> None:
    """A place can sit in a city; a city cannot sit in another one, so there are only two levels."""
    if parent_id is None:
        return
    parent = session.get(Place, parent_id)
    if parent is None:
        raise HTTPException(422, "That city does not exist.")
    if parent.parent_id is not None:
        raise HTTPException(422, "That place is itself inside a city. Pick the city.")
    if place_id is not None:
        if parent_id == place_id:
            raise HTTPException(422, "A place cannot be inside itself.")
        if session.scalar(select(Place.id).where(Place.parent_id == place_id)):
            raise HTTPException(422, "This place has places inside it, so it cannot be inside another.")


@router.get("/reverse")
def reverse(lat: float, lng: float) -> dict:
    """What is at this spot, for naming a group of photos. Needs the internet."""
    try:
        found = _reverse(round(lat, 4), round(lng, 4))
    except Exception:
        raise HTTPException(502, "The map's name lookup is not reachable right now.") from None
    return {"name": found[0], "area": found[1], "label": found[2]}


@lru_cache(maxsize=256)
def _reverse(lat: float, lng: float) -> tuple[str, str, str]:
    params = urllib.parse.urlencode({"lat": lat, "lon": lng, "format": "jsonv2", "zoom": 18, "addressdetails": 1})
    req = urllib.request.Request(f"{GEOCODER.replace('/search', '/reverse')}?{params}", headers={"User-Agent": "Munim/1.0 (personal, local)"})
    with urllib.request.urlopen(req, timeout=8) as r:  # noqa: S310 - fixed https host
        d = json.load(r)
    a = d.get("address") or {}
    city = a.get("city") or a.get("town") or a.get("village") or a.get("suburb") or a.get("county") or ""
    area = ", ".join(x for x in (city, a.get("state")) if x)
    name = d.get("name") or a.get("road") or city or str(d.get("display_name", "")).split(",")[0]
    return str(name), area, str(d.get("display_name", ""))


@router.post("", status_code=201)
def add_place(body: PlaceIn, session: Session = Depends(get_session)) -> dict:
    _check_parent(session, None, body.parent_id)
    place = Place(name=body.name.strip(), lat=body.lat, lng=body.lng, area=_clean(body.area), kind=_clean(body.kind), parent_id=body.parent_id)
    session.add(place)
    session.commit()
    return _place_json(place, [], {})


@router.get("/{place_id}")
def get_place(place_id: int, session: Session = Depends(get_session)) -> dict:
    place = session.get(Place, place_id)
    if place is None:
        raise HTTPException(404, "No such place.")
    visits = list(session.scalars(select(Visit).where(Visit.place_id == place_id)))
    photos = _photos_by_visit(session, [v.id for v in visits])
    out = _place_json(place, visits, photos)
    kids = list(session.scalars(select(Place).where(Place.parent_id == place_id).order_by(Place.name)))
    if kids:
        kid_visits = list(session.scalars(select(Visit).where(Visit.place_id.in_([k.id for k in kids]))))
        kid_photos = _photos_by_visit(session, [v.id for v in kid_visits])
        out["children"] = [_place_json(k, [v for v in kid_visits if v.place_id == k.id], kid_photos) for k in kids]
        if out["cover"] is None:
            out["cover"] = next((c["cover"] for c in out["children"] if c["cover"]), None)
    else:
        out["children"] = []
    out["parent"] = None
    if place.parent_id:
        par = session.get(Place, place.parent_id)
        out["parent"] = {"id": par.id, "name": par.name} if par else None
    out["visit_list"] = [_visit_json(v, photos.get(v.id, [])) for v in sorted(visits, key=lambda v: (v.visited_on, v.id), reverse=True)]
    return out


@router.patch("/{place_id}")
def edit_place(place_id: int, body: PlacePatch, session: Session = Depends(get_session)) -> dict:
    place = session.get(Place, place_id)
    if place is None:
        raise HTTPException(404, "No such place.")
    data = body.model_dump(exclude_unset=True)
    if "parent_id" in data:
        _check_parent(session, place_id, data["parent_id"])
        place.parent_id = data["parent_id"]
    for key in ("name", "lat", "lng"):
        if data.get(key) is not None:
            setattr(place, key, data[key].strip() if key == "name" else data[key])
    if "area" in data:
        place.area = _clean(data["area"])
    if "kind" in data:
        place.kind = _clean(data["kind"])
    session.commit()
    return {"id": place.id}


def _drop_photo_files(data_dir: Path, ids: list[int]) -> None:
    for pid in ids:
        for f in _files(data_dir, pid):
            f.unlink(missing_ok=True)


@router.delete("/{place_id}", status_code=204)
def delete_place(place_id: int, session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> None:
    place = session.get(Place, place_id)
    if place is None:
        raise HTTPException(404, "No such place.")
    for kid in session.scalars(select(Place).where(Place.parent_id == place_id)):  # places inside a deleted city stay, just on their own
        kid.parent_id = None
    session.flush()
    vids = list(session.scalars(select(Visit.id).where(Visit.place_id == place_id)))
    pids = list(session.scalars(select(PlacePhoto.id).where(PlacePhoto.visit_id.in_(vids)))) if vids else []
    # Children first, one flush per level: there are no relationships to order the deletes for us.
    for row in session.scalars(select(PlacePhoto).where(PlacePhoto.id.in_(pids))) if pids else []:
        session.delete(row)
    session.flush()
    for row in session.scalars(select(Visit).where(Visit.place_id == place_id)):
        session.delete(row)
    session.flush()
    session.delete(place)
    session.commit()
    _drop_photo_files(data_dir, pids)


def _check_dates(start: date | None, end: date | None) -> None:
    if start and start > date.today():
        raise HTTPException(422, "That date is in the future.")
    if start and end and end < start:
        raise HTTPException(422, "The trip cannot end before it starts.")


@router.post("/{place_id}/visits", status_code=201)
def add_visit(place_id: int, body: VisitIn, session: Session = Depends(get_session)) -> dict:
    if session.get(Place, place_id) is None:
        raise HTTPException(404, "No such place.")
    _check_dates(body.visited_on, body.ended_on)
    visit = Visit(place_id=place_id, visited_on=body.visited_on, ended_on=body.ended_on, title=_clean(body.title), notes=_clean(body.notes))
    session.add(visit)
    session.commit()
    return _visit_json(visit, [])


@router.patch("/visits/{visit_id}")
def edit_visit(visit_id: int, body: VisitPatch, session: Session = Depends(get_session)) -> dict:
    visit = session.get(Visit, visit_id)
    if visit is None:
        raise HTTPException(404, "No such visit.")
    data = body.model_dump(exclude_unset=True)
    start = data.get("visited_on") or visit.visited_on
    end = data["ended_on"] if "ended_on" in data else visit.ended_on
    _check_dates(start, end)
    if data.get("visited_on"):
        visit.visited_on = data["visited_on"]
    if "ended_on" in data:
        visit.ended_on = data["ended_on"]
    if "title" in data:
        visit.title = _clean(data["title"])
    if "notes" in data:
        visit.notes = _clean(data["notes"])
    session.commit()
    return {"id": visit.id}


@router.delete("/visits/{visit_id}", status_code=204)
def delete_visit(visit_id: int, session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> None:
    visit = session.get(Visit, visit_id)
    if visit is None:
        raise HTTPException(404, "No such visit.")
    photos = list(session.scalars(select(PlacePhoto).where(PlacePhoto.visit_id == visit_id)))
    pids = [p.id for p in photos]
    for p in photos:
        session.delete(p)
    session.flush()
    session.delete(visit)
    session.commit()
    _drop_photo_files(data_dir, pids)


@router.post("/visits/{visit_id}/photos", status_code=201)
async def add_photos(
    visit_id: int,
    files: list[UploadFile] = File(...),
    session: Session = Depends(get_session),
    data_dir: Path = Depends(get_data_dir),
) -> dict:
    visit = session.get(Visit, visit_id)
    if visit is None:
        raise HTTPException(404, "No such visit.")
    # Read and check every photo first, so one bad file does not leave half an upload behind.
    prepared = []
    for f in files:
        raw = await f.read()
        img = _open(raw)
        sha = hashlib.sha256(raw).hexdigest()
        taken, lat, lng = _exif(img)
        full, size = _jpeg(img, FULL_SIDE, 85)
        thumb, _ = _jpeg(img, THUMB_SIDE, 78)
        prepared.append((full, thumb, size, taken, lat, lng, sha))
    added = []
    for full, thumb, size, taken, lat, lng, sha in prepared:
        row = PlacePhoto(visit_id=visit_id, width=size[0], height=size[1], taken_at=taken, lat=lat, lng=lng, sha=sha)
        session.add(row)
        session.flush()
        a, b = _files(data_dir, row.id)
        a.write_bytes(full)
        b.write_bytes(thumb)
        added.append(row)
    session.commit()
    return {"added": len(added), "photos": [_photo_json(p) for p in added]}


@router.delete("/photos/{photo_id}", status_code=204)
def delete_photo(photo_id: int, session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> None:
    photo = session.get(PlacePhoto, photo_id)
    if photo is None:
        raise HTTPException(404, "No such photo.")
    session.delete(photo)
    session.commit()
    _drop_photo_files(data_dir, [photo_id])


@router.get("/photos/{photo_id}/image")
def photo_image(photo_id: int, size: str = "full", session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)):
    if session.get(PlacePhoto, photo_id) is None:
        raise HTTPException(404, "No such photo.")
    full, thumb = _files(data_dir, photo_id)
    path = thumb if size == "thumb" else full
    if not path.exists():
        raise HTTPException(404, "The photo file is missing.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"})
