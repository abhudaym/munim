import { useEffect, useRef, useState } from "react";
import { PlaceDetail, PlacePhoto, PlaceVisit, places } from "../api";
import { fmtDay } from "../format";
import Icon from "./Icon";
import Photo from "./Photo";

export const fmtRange = (a: string, b: string | null) => (b && b !== a ? `${fmtDay(a)} to ${fmtDay(b)}` : fmtDay(a));
const today = () => new Date().toLocaleDateString("en-CA");

function Lightbox({ photos, start, onClose, onDelete }: { photos: PlacePhoto[]; start: number; onClose: () => void; onDelete: (p: PlacePhoto) => void }) {
  const [i, setI] = useState(start);
  const p = photos[i];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(photos.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [photos.length, onClose]);
  if (!p) return null;
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo">
      <div className="lb-bar">
        <button type="button" className="icon-circle small" aria-label="Close" onClick={onClose}><Icon name="close" size={20} /></button>
        <span className="muted">{i + 1} of {photos.length}{p.taken_at ? ` · ${fmtDay(p.taken_at.slice(0, 10))}` : ""}</span>
        <button type="button" className="btn danger" onClick={() => { if (window.confirm("Delete this photo?")) { onDelete(p); if (photos.length === 1) onClose(); else setI(Math.max(0, i - 1)); } }}>Delete</button>
      </div>
      <div className="lb-stage" onClick={onClose}>
        <Photo key={p.id} src={p.full} className="lb-img" />
      </div>
      {photos.length > 1 && (
        <>
          <button type="button" className="lb-nav lb-prev" aria-label="Previous photo" disabled={i === 0} onClick={() => setI(i - 1)}><Icon name="chevron" size={28} /></button>
          <button type="button" className="lb-nav lb-next" aria-label="Next photo" disabled={i === photos.length - 1} onClick={() => setI(i + 1)}><Icon name="chevron" size={28} /></button>
        </>
      )}
    </div>
  );
}

function VisitRow({ v, onChanged, onOpen }: { v: PlaceVisit; onChanged: () => void; onOpen: (i: number) => void }) {
  const [edit, setEdit] = useState(false);
  const [day, setDay] = useState(v.visited_on);
  const [end, setEnd] = useState(v.ended_on ?? "");
  const [title, setTitle] = useState(v.title ?? "");
  const [notes, setNotes] = useState(v.notes ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const run = async (fn: () => Promise<unknown>) => { try { setErr(""); await fn(); onChanged(); } catch (e) { setErr((e as Error).message); } };
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    try {
      for (let n = 0; n < list.length; n++) { setBusy(`Adding photo ${n + 1} of ${list.length}…`); await places.addPhoto(v.id, list[n]); }
    } catch (e) { setErr((e as Error).message); }
    setBusy(""); onChanged();
  }
  return (
    <div className="visit">
      <div className="visit-bar" />
      <div className="visit-body">
        <div className="visit-head">
          <div className="list-title">{fmtRange(v.visited_on, v.ended_on)}</div>
          <button type="button" className="link" onClick={() => setEdit(!edit)}>{edit ? "Close" : "Edit"}</button>
        </div>
        {v.title && !edit && <div className="visit-title">{v.title}</div>}
        {v.notes && !edit && <div className="muted visit-notes">{v.notes}</div>}
        {edit && (
          <div className="visit-edit">
            <div className="two">
              <label className="field">When<input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} /></label>
              <label className="field">Until<input type="date" value={end} min={day} max={today()} onChange={(e) => setEnd(e.target.value)} /></label>
            </div>
            <label className="field">What was it?<input type="text" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="field">Notes<textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <div className="row" style={{ gap: 8, justifyContent: "flex-start" }}>
              <button type="button" className="btn primary" onClick={() => void run(async () => { await places.editVisit(v.id, { visited_on: day, ended_on: end || null, title: title.trim() || null, notes: notes.trim() || null }); setEdit(false); })}>Save</button>
              <button type="button" className="btn" onClick={() => file.current?.click()}><Icon name="image" size={18} /> Add photos</button>
              <button type="button" className="btn danger" onClick={() => { if (window.confirm("Delete this visit and its photos?")) void run(() => places.removeVisit(v.id)); }}>Delete visit</button>
              <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} />
            </div>
          </div>
        )}
        {v.photos.length > 0 && (
          <div className="visit-photos">
            {v.photos.slice(0, 8).map((p, i) => (
              <button type="button" key={p.id} className="vp" aria-label={`Open photo ${i + 1}`} onClick={() => onOpen(i)}><Photo src={p.thumb} className="vp-img" /></button>
            ))}
            {v.photos.length > 8 && <button type="button" className="vp vp-more" onClick={() => onOpen(8)}>+{v.photos.length - 8}</button>}
          </div>
        )}
        {busy && <div className="muted" role="status">{busy}</div>}
        {err && <div style={{ color: "var(--bad)" }}>{err}</div>}
      </div>
    </div>
  );
}

/** The place you tapped: its photos, and every visit with the notes you wrote. */
export default function PlaceCard({ id, rev = 0, onClose, onAddVisit, onChanged, onGone }: { id: number; rev?: number; onClose: () => void; onAddVisit: () => void; onChanged: () => void; onGone: () => void }) {
  const [d, setD] = useState<PlaceDetail | null>(null);
  const [error, setError] = useState("");
  const [box, setBox] = useState<{ photos: PlacePhoto[]; start: number } | null>(null);
  const [rename, setRename] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("");
  useEffect(() => { setD(null); }, [id]);
  const load = () => places.one(id).then(setD).catch((e: Error) => setError(e.message));
  useEffect(() => { setError(""); void load(); }, [id, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <aside className="place-card"><div className="banner error">{error}</div><button type="button" className="btn" onClick={onClose}>Close</button></aside>;
  if (!d) return <aside className="place-card"><p className="muted" style={{ padding: 20 }}>Loading…</p></aside>;

  const all = d.visit_list.flatMap((v) => v.photos);
  const changed = () => { void load(); onChanged(); };
  const open = (photos: PlacePhoto[], at: number) => setBox({ photos, start: at });
  return (
    <aside className="place-card" aria-label={d.name}>
      <button type="button" className="icon-circle small pc-close" aria-label="Close" onClick={onClose}><Icon name="close" size={20} /></button>
      <div className="pc-scroll">
        <button type="button" className="pc-hero" disabled={!all.length} onClick={() => open(all, 0)} aria-label="Open photos">
          {all[0] ? <Photo src={all[0].full} className="pc-hero-img" /> : <div className="pc-hero-empty"><Icon name="image" size={34} /><span>No photos yet</span></div>}
        </button>
        {all.length > 1 && (
          <div className="pc-strip">
            {all.slice(1, 3).map((p, i) => <button type="button" key={p.id} className="pc-thumb" onClick={() => open(all, i + 1)}><Photo src={p.thumb} className="vp-img" /></button>)}
            {all.length > 3 && <button type="button" className="pc-thumb pc-more" onClick={() => open(all, 3)}>+{all.length - 3}</button>}
          </div>
        )}
        <div className="pc-title">
          {rename ? (
            <div className="visit-edit">
              <label className="field">Name<input type="text" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
              <label className="field">Kind<input type="text" value={kind} maxLength={30} placeholder="Mall, Food, Trip…" onChange={(e) => setKind(e.target.value)} /></label>
              <div className="row" style={{ gap: 8, justifyContent: "flex-start" }}>
                <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => void places.edit(d.id, { name: name.trim(), kind: kind.trim() || null }).then(() => { setRename(false); changed(); }).catch((e: Error) => setError(e.message))}>Save</button>
                <button type="button" className="btn" onClick={() => setRename(false)}>Cancel</button>
                <button type="button" className="btn danger" onClick={() => { if (window.confirm(`Delete ${d.name}, all its visits and photos?`)) void places.remove(d.id).then(() => { onChanged(); onGone(); }).catch((e: Error) => setError(e.message)); }}>Delete place</button>
              </div>
            </div>
          ) : (
            <>
              <h2>{d.name}</h2>
              <div className="muted">
                {[d.area, d.kind, `${d.visits} visit${d.visits === 1 ? "" : "s"}`, d.first_visit && d.visits > 1 ? `first in ${new Date(d.first_visit).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""].filter(Boolean).join(" · ")}
              </div>
              <button type="button" className="link" onClick={() => { setName(d.name); setKind(d.kind ?? ""); setRename(true); }}>Edit place</button>
            </>
          )}
        </div>
        <div className="pc-visits">
          {d.visit_list.length === 0 && <div className="muted" style={{ padding: "12px 0" }}>No visits yet.</div>}
          {d.visit_list.map((v) => <VisitRow key={v.id} v={v} onChanged={changed} onOpen={(i) => open(v.photos, i)} />)}
        </div>
      </div>
      <div className="pc-foot">
        <button type="button" className="btn primary wide" onClick={onAddVisit}><Icon name="plus" size={18} /> Add a visit</button>
      </div>
      {box && <Lightbox photos={box.photos} start={box.start} onClose={() => setBox(null)} onDelete={(p) => void places.removePhoto(p.id).then(changed).catch((e: Error) => setError(e.message))} />}
    </aside>
  );
}
