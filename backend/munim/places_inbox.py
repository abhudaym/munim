"""Photos waiting to be put on the map: reading them in, and guessing which belong together."""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path, PurePosixPath

from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from munim.db.models import InboxFile, InboxPhoto, Place, PlacePhoto

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
TIME_GAP = timedelta(hours=3)  # a longer pause starts a new group
RADIUS_KM = 1.5  # moving further than this from the group's centre starts a new group
SAME_PLACE_KM = 0.3  # a group this close to a saved place is probably that place
CITY_KM = 30.0
MAX_ZIP_ENTRIES = 20000
MAX_ZIP_TOTAL = 6 * 1024**3
SETTLE_SECONDS = 5  # a file touched in the last moments may still be syncing


def km_between(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def inbox_dir(data_dir: Path) -> Path:
    env = os.environ.get("MUNIM_INBOX_DIR")
    return Path(env).expanduser() if env else data_dir / "inbox"


def pending_dir(data_dir: Path) -> Path:
    path = data_dir / "places" / "pending"
    path.mkdir(parents=True, exist_ok=True)
    return path


def pending_files(data_dir: Path, photo_id: int) -> tuple[Path, Path]:
    d = pending_dir(data_dir)
    return d / f"{photo_id}.jpg", d / f"{photo_id}-t.jpg"


@dataclass
class Counts:
    added: int = 0
    duplicates: int = 0
    skipped: int = 0  # not a photo, or one that could not be read
    names: list[str] = field(default_factory=list)  # a few of the skipped files, for the message

    def skip(self, name: str) -> None:
        self.skipped += 1
        if len(self.names) < 5:
            self.names.append(name)

    def json(self) -> dict:
        return {"added": self.added, "duplicates": self.duplicates, "skipped": self.skipped, "skipped_names": self.names}


def _sidecar(raw: bytes) -> tuple[datetime | None, float | None, float | None]:
    """Google Takeout keeps a photo's place and time in a small .json beside it."""
    try:
        d = json.loads(raw)
    except ValueError:
        return None, None, None
    taken = lat = lng = None
    try:
        ts = int(d["photoTakenTime"]["timestamp"])
        taken = datetime.fromtimestamp(ts)  # the machine's own clock: the same one the photos' own dates use
    except (KeyError, TypeError, ValueError, OSError):
        pass
    for key in ("geoData", "geoDataExif"):
        g = d.get(key) or {}
        try:
            la, lo = float(g["latitude"]), float(g["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        if (la or lo) and -90 <= la <= 90 and -180 <= lo <= 180:
            lat, lng = la, lo
            break
    return taken, lat, lng


def ingest_photo(session: Session, data_dir: Path, name: str, raw: bytes, side: tuple | None, counts: Counts) -> None:
    from munim.api.places import FULL_SIDE, THUMB_SIDE, _exif, _jpeg

    sha = hashlib.sha256(raw).hexdigest()
    if session.scalar(select(InboxPhoto.id).where(InboxPhoto.sha == sha)) or session.scalar(select(PlacePhoto.id).where(PlacePhoto.sha == sha)):
        counts.duplicates += 1
        return
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
        taken, lat, lng = _exif(img)
        full, size = _jpeg(img, FULL_SIDE, 85)
        thumb, _ = _jpeg(img, THUMB_SIDE, 78)
    except Exception:  # an unreadable or odd file should not stop the rest
        counts.skip(name)
        return
    if side:
        s_taken, s_lat, s_lng = side
        taken = taken or s_taken
        if lat is None and s_lat is not None:
            lat, lng = s_lat, s_lng
    row = InboxPhoto(sha=sha, name=name[:200], width=size[0], height=size[1], taken_at=taken, lat=lat, lng=lng)
    session.add(row)
    session.flush()
    a, b = pending_files(data_dir, row.id)
    a.write_bytes(full)
    b.write_bytes(thumb)
    session.commit()
    counts.added += 1


def _is_image(name: str) -> bool:
    return PurePosixPath(name).suffix.lower() in IMAGE_EXT


def ingest_zip(session: Session, data_dir: Path, fileobj, label: str, counts: Counts) -> None:
    try:
        zf = zipfile.ZipFile(fileobj)
    except zipfile.BadZipFile:
        counts.skip(label)
        return
    with zf:
        infos = [i for i in zf.infolist() if not i.is_dir() and "__MACOSX" not in i.filename and not PurePosixPath(i.filename).name.startswith(".")]
        if len(infos) > MAX_ZIP_ENTRIES or sum(i.file_size for i in infos) > MAX_ZIP_TOTAL:
            counts.skip(f"{label} (too big)")
            return
        sidecars = {i.filename.lower(): i for i in infos if i.filename.lower().endswith(".json")}
        for info in infos:
            if not _is_image(info.filename):
                if not info.filename.lower().endswith(".json"):
                    counts.skip(PurePosixPath(info.filename).name)
                continue
            side = None
            for cand in (info.filename.lower() + ".json", info.filename.lower() + ".supplemental-metadata.json"):
                if cand in sidecars:
                    side = _sidecar(zf.read(sidecars[cand]))
                    break
            ingest_photo(session, data_dir, PurePosixPath(info.filename).name, zf.read(info), side, counts)


def ingest_upload(session: Session, data_dir: Path, name: str, fileobj, counts: Counts) -> None:
    if name.lower().endswith(".zip"):
        ingest_zip(session, data_dir, fileobj, name, counts)
    elif _is_image(name):
        ingest_photo(session, data_dir, name, fileobj.read(), None, counts)
    else:
        counts.skip(name)


def scan_folder(session: Session, data_dir: Path) -> tuple[Counts, Path]:
    """Read anything new in the inbox folder. Files stay where they are; a rescan skips what it has seen."""
    import time

    folder = inbox_dir(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    counts = Counts()
    now = time.time()
    seen = {f.path: (f.size, f.mtime_ns) for f in session.scalars(select(InboxFile))}
    n = 0
    for root, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for fname in sorted(files):
            if fname.startswith(".") or fname.endswith((".tmp", ".part", ".crdownload")):
                continue
            path = Path(root) / fname
            low = fname.lower()
            if not (low.endswith(".zip") or _is_image(low)):
                continue
            n += 1
            if n > 50000:
                break
            try:
                st = path.stat()
            except OSError:
                continue
            if now - st.st_mtime < SETTLE_SECONDS:
                continue
            key = str(path)
            if seen.get(key) == (st.st_size, st.st_mtime_ns):
                continue
            side = None
            if not low.endswith(".zip"):
                for cand in (path.with_name(fname + ".json"), path.with_name(fname + ".supplemental-metadata.json")):
                    if cand.exists():
                        side = _sidecar(cand.read_bytes())
                        break
            try:
                with open(path, "rb") as fh:
                    if low.endswith(".zip"):
                        ingest_zip(session, data_dir, fh, fname, counts)
                    else:
                        ingest_photo(session, data_dir, fname, fh.read(), side, counts)
            except OSError:
                counts.skip(fname)
                continue
            row = session.get(InboxFile, key)
            if row is None:
                session.add(InboxFile(path=key, size=st.st_size, mtime_ns=st.st_mtime_ns))
            else:
                row.size, row.mtime_ns = st.st_size, st.st_mtime_ns
            session.commit()
    return counts, folder


def group_photos(photos: list[InboxPhoto], places: list[Place]) -> list[dict]:
    """Put photos taken close together in time and place into one group, and say where each group probably is."""
    dated = sorted((p for p in photos if p.taken_at), key=lambda p: (p.taken_at, p.id))
    groups: list[dict] = []
    cur: dict | None = None
    for p in dated:
        near = False
        if cur and p.taken_at - cur["end"] <= TIME_GAP:
            near = True
            if p.lat is not None and cur["lat"] is not None and km_between(p.lat, p.lng, cur["lat"], cur["lng"]) > RADIUS_KM:
                near = False
        if not near:
            cur = {"photos": [], "gps": [], "start": p.taken_at, "end": p.taken_at, "lat": None, "lng": None}
            groups.append(cur)
        assert cur is not None
        cur["photos"].append(p)
        cur["end"] = p.taken_at
        if p.lat is not None:
            cur["gps"].append((p.lat, p.lng))
            cur["lat"] = sum(g[0] for g in cur["gps"]) / len(cur["gps"])
            cur["lng"] = sum(g[1] for g in cur["gps"]) / len(cur["gps"])
    undated = [p for p in photos if not p.taken_at]
    if undated:
        groups.append({"photos": undated, "gps": [(p.lat, p.lng) for p in undated if p.lat is not None], "start": None, "end": None, "lat": None, "lng": None, "undated": True})
        g = groups[-1]
        if g["gps"]:
            g["lat"], g["lng"] = sum(x[0] for x in g["gps"]) / len(g["gps"]), sum(x[1] for x in g["gps"]) / len(g["gps"])

    out = []
    for g in groups:
        match = city = None
        if g["lat"] is not None:
            spots = [(km_between(g["lat"], g["lng"], pl.lat, pl.lng), pl) for pl in places]
            close = sorted((d, pl) for d, pl in spots if d <= SAME_PLACE_KM and (pl.kind or "").lower() != "city")
            if close:
                match = close[0][1]
            cities = sorted((d, pl) for d, pl in spots if d <= CITY_KM and (pl.kind or "").lower() == "city")
            if match is not None and match.parent_id:
                city = next((pl for pl in places if pl.id == match.parent_id), None)
            if city is None and cities:
                city = cities[0][1]
        ids = [p.id for p in g["photos"]]
        out.append({
            "key": f"g{ids[0]}",
            "photo_ids": ids,
            "count": len(ids),
            "start": g["start"].isoformat() if g["start"] else None,
            "end": g["end"].isoformat() if g["end"] else None,
            "lat": g["lat"], "lng": g["lng"], "with_location": len(g["gps"]),
            "match": {"id": match.id, "name": match.name} if match else None,
            "city": {"id": city.id, "name": city.name} if city else None,
        })
    out.sort(key=lambda g: (g["start"] is None, g["start"] or ""), reverse=False)
    out.sort(key=lambda g: g["start"] or "", reverse=True)
    return out
