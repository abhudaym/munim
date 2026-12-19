import { useEffect, useMemo, useRef, useState } from "react";
import { PlaceHit, PlaceItem, places } from "../api";
import Icon from "./Icon";

export type Candidate = { name: string; lat: number; lng: number; area: string | null };
const today = () => new Date().toLocaleDateString("en-CA");
const KINDS = ["Mall", "Food", "Trip", "Nature", "Friends", "Other"];

/** Adding goes in two steps: find the place, then say when you were there and add photos. */
export default function AddFlow({
  all, presetPlace, picked, onPickOnMap, onClose, onSaved,
}: {
  all: PlaceItem[];
  presetPlace?: PlaceItem | null;
  /** A spot chosen by dropping a pin on the map. */
  picked?: { lat: number; lng: number } | null;
  /** Hand over to the map so a pin can be dropped. Leave out where there is no map. */
  onPickOnMap?: () => void;
  onClose: () => void;
  onSaved: (placeId: number) => void;
}) {
  const [existing, setExisting] = useState<PlaceItem | null>(presetPlace ?? null);
  const [cand, setCand] = useState<Candidate | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const photoFile = useRef<HTMLInputElement>(null);
  const [findErr, setFindErr] = useState("");

  useEffect(() => {
    if (picked) { setCand({ name: "", lat: picked.lat, lng: picked.lng, area: null }); setExisting(null); }
  }, [picked]);

  useEffect(() => {
    setSearchErr("");
    if (q.trim().length < 3) { setHits([]); return; }
    setSearching(true);
    const t = setTimeout(() => {
      places.search(q.trim()).then((h) => setHits(h)).catch((e: Error) => { setHits([]); setSearchErr(e.message); }).finally(() => setSearching(false));
    }, 450);
    return () => { clearTimeout(t); setSearching(false); };
  }, [q]);

  const mine = useMemo(() => {
    const n = q.trim().toLowerCase();
    const list = n ? all.filter((p) => p.name.toLowerCase().includes(n) || (p.area ?? "").toLowerCase().includes(n)) : all.slice().sort((a, b) => (b.last_visit ?? "").localeCompare(a.last_visit ?? ""));
    return list.slice(0, 5);
  }, [all, q]);

  const [photoDate, setPhotoDate] = useState<string | null>(null);
  async function fromPhoto(file: File) {
    setFindErr("");
    try {
      const r = await places.exif(file);
      if (r.taken_at) setPhotoDate(r.taken_at.slice(0, 10));
      if (r.lat === null || r.lng === null) return setFindErr("That photo has no location in it. Search for the place instead.");
      setCand({ name: "", lat: r.lat, lng: r.lng, area: null });
    } catch (e) { setFindErr((e as Error).message); }
  }

  const step2 = existing || cand;
  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label={step2 ? "Add a visit" : "Add a place"}>
      <div className="modal places-modal">
        <div className="modal-head">
          <button type="button" className="icon-circle small" aria-label="Close" onClick={onClose}><Icon name="close" size={20} /></button>
          <h2>{step2 ? "Add a visit" : "Add a place"}</h2>
        </div>
        {!step2 ? (
          <div className="modal-body">
            <label className="search-field">
              <Icon name="search" size={20} />
              <input autoFocus type="text" placeholder="Search for a place, e.g. Ambience Mall" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            {mine.length > 0 && (
              <div className="pick-list">
                <div className="muted pick-head">{q.trim() ? "Already on your map" : "Your places"}</div>
                {mine.map((p) => (
                  <button key={p.id} type="button" className="pick-row" onClick={() => setExisting(p)}>
                    <Icon name="pin" size={20} />
                    <span className="list-text"><span className="list-title">{p.name}</span><span className="muted">{p.area ?? "No area"} · {p.visits} visit{p.visits === 1 ? "" : "s"}</span></span>
                    <Icon name="chevron" size={16} />
                  </button>
                ))}
              </div>
            )}
            {q.trim().length >= 3 && (
              <div className="pick-list">
                <div className="muted pick-head">{searching ? "Searching…" : "From the map search"}</div>
                {hits.map((h, i) => (
                  <button key={i} type="button" className="pick-row" onClick={() => setCand({ name: h.name, lat: h.lat, lng: h.lng, area: h.label.split(",").slice(1, 3).join(",").trim() || null })}>
                    <Icon name="pin" size={20} />
                    <span className="list-text"><span className="list-title">{h.name}</span><span className="muted">{h.label}</span></span>
                  </button>
                ))}
                {!searching && !hits.length && !searchErr && <div className="muted pick-head">Nothing found. Try the town as well, or drop a pin.</div>}
                {searchErr && <div className="banner error">{searchErr}</div>}
              </div>
            )}
            <div className="pick-or muted">or</div>
            <div className="row" style={{ gap: 10, justifyContent: "flex-start" }}>
              {onPickOnMap && <button type="button" className="btn" onClick={onPickOnMap}><Icon name="pin" size={18} /> Drop a pin on the map</button>}
              <button type="button" className="btn" onClick={() => photoFile.current?.click()}><Icon name="image" size={18} /> Use a photo's location</button>
              <input ref={photoFile} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void fromPhoto(f); }} />
            </div>
            {findErr && <div className="banner error">{findErr}</div>}
          </div>
        ) : (
          <VisitStep
            existing={existing} cand={cand} startDate={photoDate}
            onBack={() => { setExisting(null); setCand(null); }}
            onSaved={onSaved}
          />
        )}
      </div>
    </div>
  );
}

type Pic = { file: File; url: string };

function VisitStep({ existing, cand, startDate, onBack, onSaved }: { existing: PlaceItem | null; cand: Candidate | null; startDate: string | null; onBack: () => void; onSaved: (id: number) => void }) {
  const [name, setName] = useState(cand?.name ?? "");
  const [kind, setKind] = useState("");
  const [day, setDay] = useState(startDate ?? today());
  const [touched, setTouched] = useState(!!startDate);
  const [multi, setMulti] = useState(false);
  const [end, setEnd] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const made = useRef<{ place: number | null; visit: number | null; done: number }>({ place: existing?.id ?? null, visit: null, done: 0 });

  useEffect(() => () => pics.forEach((p) => URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function add(files: FileList | null) {
    if (!files?.length) return;
    const next = [...pics, ...Array.from(files).map((file) => ({ file, url: URL.createObjectURL(file) }))];
    setPics(next);
    if (!touched && pics.length === 0) {  // a photo that knows its date sets the day
      try {
        const r = await places.exif(next[0].file);
        if (r.taken_at && r.taken_at.slice(0, 10) <= today()) setDay(r.taken_at.slice(0, 10));
      } catch { /* the date is just a convenience */ }
    }
  }
  const drop = (i: number) => { URL.revokeObjectURL(pics[i].url); setPics(pics.filter((_, k) => k !== i)); };

  const label = existing?.name ?? (name.trim() || "New place");
  const bad = !existing && !name.trim();

  async function save() {
    if (bad || busy) return;
    setBusy(true); setMsg("");
    try {
      const st = made.current;
      if (st.place === null && cand) {
        const p = await places.add({ name: name.trim(), lat: cand.lat, lng: cand.lng, area: cand.area, kind: kind || null });
        st.place = p.id;
      }
      if (st.visit === null) {
        const v = await places.addVisit(st.place as number, { visited_on: day, ended_on: multi && end ? end : null, title: title.trim() || null, notes: notes.trim() || null });
        st.visit = v.id;
      }
      for (; st.done < pics.length; st.done++) {
        setMsg(`Adding photo ${st.done + 1} of ${pics.length}…`);
        await places.addPhoto(st.visit, pics[st.done].file);
      }
      onSaved(st.place as number);
    } catch (e) {
      setMsg(`${(e as Error).message}${made.current.visit ? " The visit is saved. Press Save to try the rest of the photos again." : ""}`);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="modal-body">
        <div className="place-chip">
          <Icon name="pin" size={22} />
          <div className="list-text">
            {existing ? <span className="list-title">{existing.name}</span> : <input className="chip-name" type="text" placeholder="Name this place" value={name} onChange={(e) => setName(e.target.value)} />}
            <span className="muted">{existing?.area ?? cand?.area ?? (cand ? `${cand.lat.toFixed(3)}, ${cand.lng.toFixed(3)}` : "")}</span>
          </div>
          {!busy && !made.current.visit && <button type="button" className="link" onClick={onBack}>Change</button>}
        </div>
        {!existing && (
          <div className="chips" role="group" aria-label="What kind of place">
            {KINDS.map((k) => <button key={k} type="button" className="chip-pick" aria-pressed={kind === k} onClick={() => setKind(kind === k ? "" : k)}>{k}</button>)}
          </div>
        )}
        <div className="two">
          <label className="field">When
            <input type="date" value={day} max={today()} onChange={(e) => { setDay(e.target.value); setTouched(true); }} />
          </label>
          {multi && <label className="field">Until<input type="date" value={end} min={day} max={today()} onChange={(e) => setEnd(e.target.value)} /></label>}
        </div>
        <label className="check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> A trip over several days</label>
        <label className="field">What was it?
          <input type="text" placeholder="Movie and dinner" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">Notes
          <textarea rows={3} placeholder="Parked on level 3, the food court is on 2." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="muted">Photos{pics.length ? ` · ${pics.length}` : ""}</div>
        <div className="pic-grid">
          {pics.map((p, i) => (
            <div className="pic" key={p.url}>
              <img src={p.url} alt="" />
              {!busy && <button type="button" aria-label="Remove photo" onClick={() => drop(i)}><Icon name="close" size={16} /></button>}
            </div>
          ))}
          <button type="button" className="pic pic-add" onClick={() => input.current?.click()} disabled={busy}><Icon name="plus" size={22} />Add</button>
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </div>
        <div className="muted small">Photos are shrunk to about 2000px and stay on your laptop. If a photo has a date, I use it.</div>
        {msg && <div className={busy ? "muted" : "banner error"} role="status">{msg}</div>}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn primary wide" disabled={bad || busy} onClick={() => void save()}>{busy ? "Saving…" : `Save visit to ${label}`}</button>
      </div>
    </>
  );
}
