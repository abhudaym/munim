import { useEffect, useMemo, useState } from "react";
import { PlacesData, TimelineVisit, places } from "../api";
import AddFlow from "../components/AddFlow";
import Icon from "../components/Icon";
import { fmtRange } from "../components/PlaceCard";
import Photo from "../components/Photo";

export default function PlacesTimeline() {
  const [rows, setRows] = useState<TimelineVisit[] | null>(null);
  const [data, setData] = useState<PlacesData | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All places");
  const [adding, setAdding] = useState(false);
  const load = () => {
    places.timeline().then(setRows).catch((e: Error) => setError(e.message));
    places.get().then(setData).catch(() => undefined);
  };
  useEffect(load, []);

  const kinds = useMemo(() => [...new Set((rows ?? []).map((r) => r.kind).filter(Boolean) as string[])].sort(), [rows]);
  const years = useMemo(() => {
    const shown = (rows ?? []).filter((r) => filter === "All places" || r.kind === filter);
    const out: { year: string; items: TimelineVisit[] }[] = [];
    for (const r of shown) {
      const y = r.visited_on.slice(0, 4);
      let grp = out.find((g) => g.year === y);
      if (!grp) { grp = { year: y, items: [] }; out.push(grp); }
      grp.items.push(r);
    }
    return out;
  }, [rows, filter]);

  if (error) return <div className="banner error">Could not load the timeline: {error}</div>;
  if (!rows) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="row" style={{ alignItems: "center" }}>
        <h1>Timeline <span className="muted">/ {rows.length} visit{rows.length === 1 ? "" : "s"}</span></h1>
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          {kinds.length > 0 && (
            <div className="pl-chips inline" role="group" aria-label="Filter">
              {["All places", ...kinds].map((c) => <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)}>{c}</button>)}
            </div>
          )}
          <button type="button" className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add a visit</button>
        </div>
      </div>
      {rows.length === 0 && <p className="muted">No visits yet. Add a place on the <a href="#places">map</a>, or use Add a visit.</p>}
      {years.map((g) => (
        <section key={g.year} className="tl-year">
          <h2>{g.year} <span className="muted tl-count">{g.items.length} visit{g.items.length === 1 ? "" : "s"}</span></h2>
          <div className="tl-grid">
            {g.items.map((v) => (
              <a key={v.id} className="tl-card" href={`#places/${v.place_id}`}>
                {v.cover ? <Photo src={v.cover.thumb} className="tl-img" /> : <div className="tl-img tl-none"><Icon name="image" size={28} /></div>}
                <div className="tl-text">
                  <div className="tl-head"><span className="list-title">{v.place}</span>{v.photos > 0 && <span className="muted tl-n"><Icon name="image" size={14} /> {v.photos}</span>}</div>
                  <div className="muted">{fmtRange(v.visited_on, v.ended_on)}{v.title ? ` · ${v.title}` : ""}</div>
                  {v.notes && <div className="tl-notes">{v.notes}</div>}
                </div>
              </a>
            ))}
          </div>
        </section>
      ))}
      {adding && data && (
        <AddFlow all={data.places} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />
      )}
    </>
  );
}
