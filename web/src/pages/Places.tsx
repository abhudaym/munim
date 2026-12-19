import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlacesData, places } from "../api";
import AddFlow from "../components/AddFlow";
import Icon from "../components/Icon";
import PlaceCard from "../components/PlaceCard";
import PlaceMap, { MapHandle } from "../components/PlaceMap";

const CARD = 380;

/** The whole page is the map. Search, filters, the place card and the buttons float on top. */
export default function Places({ openId }: { openId: number | null }) {
  const [data, setData] = useState<PlacesData | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<number | null>(openId);
  const [adding, setAdding] = useState<null | { preset?: number }>(null);
  const [pinning, setPinning] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);
  const [rev, setRev] = useState(0);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("All");
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 901px)").matches);
  const map = useRef<MapHandle>(null);

  const load = useCallback(() => places.get().then(setData).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setSelected(openId); }, [openId]);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 901px)");
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const chips = useMemo(() => {
    const years = new Set<number>();
    const kinds = new Set<string>();
    data?.places.forEach((p) => { p.years.forEach((y) => years.add(y)); if (p.kind) kinds.add(p.kind); });
    return ["All", ...[...years].sort((a, b) => b - a).slice(0, 3).map(String), ...[...kinds].sort()];
  }, [data]);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data?.places ?? []).filter((p) => {
      if (filter !== "All" && !(/^\d{4}$/.test(filter) ? p.years.includes(Number(filter)) : p.kind === filter)) return false;
      return !n || p.name.toLowerCase().includes(n) || (p.area ?? "").toLowerCase().includes(n);
    });
  }, [data, q, filter]);
  const hits = q.trim() ? shown.slice(0, 5) : [];

  if (error) return <div className="banner error">Could not load places: {error}</div>;
  const empty = data && data.totals.places === 0;
  const padRight = wide && selected !== null ? CARD + 32 : 0;
  const t = data?.totals;

  return (
    <div className="places-full">
      <PlaceMap
        ref={map} places={shown} selectedId={selected} onSelect={setSelected} padRight={padRight}
        pinMode={pinning} draft={picked} onPick={(lat, lng) => { setPicked({ lat, lng }); setPinning(false); setAdding({}); }}
      />

      <div className="pl-top">
        <label className="pl-search">
          <Icon name="search" size={20} />
          <input type="text" placeholder="Search your places" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button type="button" className="link" onClick={() => setQ("")} aria-label="Clear search"><Icon name="close" size={16} /></button>}
        </label>
        {hits.length > 0 && (
          <div className="pl-hits">
            {hits.map((p) => (
              <button key={p.id} type="button" onClick={() => { setSelected(p.id); setQ(""); }}>
                <Icon name="pin" size={18} /><span>{p.name}</span><span className="muted">{p.area}</span>
              </button>
            ))}
          </div>
        )}
        {chips.length > 1 && (
          <div className="pl-chips" role="group" aria-label="Filter">
            {chips.map((c) => <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)}>{c}</button>)}
          </div>
        )}
      </div>

      <div className="pl-tools" style={wide && selected !== null ? { right: CARD + 32 } : undefined}>
        <button type="button" className="pl-add" onClick={() => { setPicked(null); setAdding({}); }}><Icon name="plus" size={18} /> Add a place</button>
        <div className="pl-zoom">
          <button type="button" aria-label="Zoom in" onClick={() => map.current?.zoomIn()}><Icon name="plus" size={20} /></button>
          <button type="button" aria-label="Zoom out" onClick={() => map.current?.zoomOut()}><Icon name="minus" size={20} /></button>
          <button type="button" aria-label="Show all places" onClick={() => map.current?.fit()}><Icon name="target" size={20} /></button>
          <a href="#places/timeline" aria-label="Timeline"><Icon name="list" size={20} /></a>
        </div>
      </div>

      {t && t.places > 0 && (
        <div className="pl-stats">
          <span><b>{t.places}</b> place{t.places === 1 ? "" : "s"}</span>
          <span><b>{t.visits}</b> visit{t.visits === 1 ? "" : "s"}</span>
          {t.areas > 0 && <span><b>{t.areas}</b> {t.areas === 1 ? "area" : "areas"}</span>}
          <span><b>{t.photos}</b> photo{t.photos === 1 ? "" : "s"}</span>
        </div>
      )}

      {empty && (
        <div className="pl-empty">
          <Icon name="pin" size={30} />
          <h2>Nothing on the map yet</h2>
          <p className="muted">Add a place you have been to, then the date, a few notes and your photos.</p>
          <button type="button" className="btn primary" onClick={() => setAdding({})}><Icon name="plus" size={18} /> Add your first place</button>
        </div>
      )}

      {pinning && (
        <div className="pl-banner" role="status">
          Tap the map where the place is
          <button type="button" className="btn" onClick={() => { setPinning(false); setAdding({}); }}>Cancel</button>
        </div>
      )}

      {selected !== null && (
        <PlaceCard
          id={selected} rev={rev} onClose={() => setSelected(null)} onChanged={() => void load()} onGone={() => setSelected(null)}
          onAddVisit={() => { setPicked(null); setAdding({ preset: selected }); }}
        />
      )}

      {adding && !pinning && data && (
        <AddFlow
          all={data.places} presetPlace={adding.preset ? data.places.find((p) => p.id === adding.preset) : null} picked={picked}
          onPickOnMap={() => { setAdding(null); setPinning(true); setSelected(null); }}
          onClose={() => { setAdding(null); setPicked(null); }}
          onSaved={(id) => { setAdding(null); setPicked(null); void load(); setRev((r) => r + 1); setSelected(id); }}
        />
      )}
    </div>
  );
}
