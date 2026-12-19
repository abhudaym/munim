"""The photo inbox: photos arrive here first, get grouped, and you confirm where each group belongs."""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from munim.api.deps import get_data_dir, get_session
from munim.api.places import PlaceIn, _check_dates, _check_parent, _clean, _files, _place_json
from munim.db.models import InboxPhoto, Place, PlacePhoto, Visit
from munim.places_inbox import Counts, group_photos, ingest_upload, inbox_dir, pending_files, scan_folder

router = APIRouter(prefix="/api/places/inbox")


class Confirm(BaseModel):
    photo_ids: list[int] = Field(min_length=1)
    place_id: int | None = None
    new_place: PlaceIn | None = None
    visited_on: date
    ended_on: date | None = None
    title: str | None = Field(default=None, max_length=120)
    notes: str | None = Field(default=None, max_length=5000)


class Discard(BaseModel):
    photo_ids: list[int] = Field(min_length=1)


def _waiting(session: Session) -> list[InboxPhoto]:
    return list(session.scalars(select(InboxPhoto).where(InboxPhoto.discarded.is_(False))))


@router.get("")
def inbox(session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> dict:
    photos = _waiting(session)
    groups = group_photos(photos, list(session.scalars(select(Place))))
    return {"total": len(photos), "groups": groups, "folder": str(inbox_dir(data_dir))}


@router.post("/scan")
def scan(session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> dict:
    counts, folder = scan_folder(session, data_dir)
    return {**counts.json(), "folder": str(folder)}


@router.post("/upload")
def upload(files: list[UploadFile] = File(...), session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> dict:
    """Photos or zips dropped on the page. Plain `def`, so reading a big zip does not block the server."""
    counts = Counts()
    for f in files:
        ingest_upload(session, data_dir, f.filename or "upload", f.file, counts)
    return counts.json()


@router.get("/photos/{photo_id}/image")
def inbox_image(photo_id: int, size: str = "thumb", session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)):
    row = session.get(InboxPhoto, photo_id)
    if row is None or row.discarded:
        raise HTTPException(404, "No such photo.")
    full, thumb = pending_files(data_dir, photo_id)
    path = full if size == "full" else thumb
    if not path.exists():
        raise HTTPException(404, "The photo file is missing.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.post("/confirm", status_code=201)
def confirm(body: Confirm, session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> dict:
    if (body.place_id is None) == (body.new_place is None):
        raise HTTPException(422, "Say which place, or describe a new one.")
    rows = list(session.scalars(select(InboxPhoto).where(InboxPhoto.id.in_(body.photo_ids), InboxPhoto.discarded.is_(False))))
    if len(rows) != len(set(body.photo_ids)):
        raise HTTPException(404, "Some of those photos are no longer in the inbox.")
    _check_dates(body.visited_on, body.ended_on)
    if body.new_place is not None:
        _check_parent(session, None, body.new_place.parent_id)
        np = body.new_place
        place = Place(name=np.name.strip(), lat=np.lat, lng=np.lng, area=_clean(np.area), kind=_clean(np.kind), parent_id=np.parent_id)
        session.add(place)
        session.flush()
    else:
        place = session.get(Place, body.place_id)
        if place is None:
            raise HTTPException(404, "No such place.")
    visit = Visit(place_id=place.id, visited_on=body.visited_on, ended_on=body.ended_on, title=_clean(body.title), notes=_clean(body.notes))
    session.add(visit)
    session.flush()
    moves: list[tuple[int, int]] = []
    for r in sorted(rows, key=lambda r: (r.taken_at or datetime.max, r.id)):
        photo = PlacePhoto(visit_id=visit.id, width=r.width, height=r.height, taken_at=r.taken_at, lat=r.lat, lng=r.lng, sha=r.sha)
        session.add(photo)
        session.flush()
        moves.append((r.id, photo.id))
        session.delete(r)
    session.commit()
    for old, new in moves:  # files move only once the database says the photos are placed
        (a, b), (c, d) = pending_files(data_dir, old), _files(data_dir, new)
        if a.exists():
            a.replace(c)
        if b.exists():
            b.replace(d)
    return {"place_id": place.id, "visit_id": visit.id, "added": len(moves), "place": _place_json(place, [], {})}


@router.post("/discard")
def discard(body: Discard, session: Session = Depends(get_session), data_dir: Path = Depends(get_data_dir)) -> dict:
    n = 0
    for r in session.scalars(select(InboxPhoto).where(InboxPhoto.id.in_(body.photo_ids), InboxPhoto.discarded.is_(False))):
        r.discarded = True  # the row stays, so the same file in the folder is not offered again
        for f in pending_files(data_dir, r.id):
            f.unlink(missing_ok=True)
        n += 1
    session.commit()
    return {"discarded": n}
