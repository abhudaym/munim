import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import Supercluster from "supercluster";
import type { PlaceItem } from "../api";
import { photoUrl } from "../photos";

// Free vector styles from CARTO (no key, fine for personal use). If they cannot be reached the map
// still works on a plain background, so pins and clusters are never lost to a bad connection.
maplibregl.setWorkerUrl(workerUrl);
const STYLES = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};
const isLight = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === "light" : window.matchMedia("(prefers-color-scheme: light)").matches;
};
const blank = (light: boolean): maplibregl.StyleSpecification => ({
  version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": light ? "#e6e9ec" : "#15181d" } }],
});

async function pickStyle(): Promise<maplibregl.StyleSpecification | string> {
  const light = isLight();
  const url = STYLES[light ? "light" : "dark"];
  if (!navigator.onLine) return blank(light);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok ? url : blank(light);
  } catch {
    return blank(light);
  }
}

export type MapHandle = { zoomIn: () => void; zoomOut: () => void; fit: () => void };
type Props = {
  places: PlaceItem[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  /** Space at the right (the open place card) that the map should keep clear when it frames things. */
  padRight: number;
  pinMode: boolean;
  onPick: (lat: number, lng: number) => void;
  draft: { lat: number; lng: number } | null;
};

const initial = (name: string) => name.trim().slice(0, 1).toUpperCase();

function pinEl(p: PlaceItem, selected: boolean, labelled: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "pm-pin";
  el.dataset.id = String(p.id);
  el.dataset.selected = String(selected);
  const face = document.createElement("div");
  face.className = "pm-face";
  if (p.cover) {
    photoUrl(p.cover.thumb).then((u) => { face.style.backgroundImage = `url(${u})`; }).catch(() => undefined);
  } else {
    face.textContent = initial(p.name);
    face.dataset.plain = "true";
  }
  const tail = document.createElement("div");
  tail.className = "pm-tail";
  const label = document.createElement("div");
  label.className = "pm-label";
  label.textContent = p.name;
  label.hidden = !labelled && !selected;
  el.append(tail, face, label);
  return el;
}
function clusterEl(n: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "pm-cluster";
  const d = 44 + Math.min(Math.log2(n + 1) * 7, 30);
  el.style.width = el.style.height = `${d}px`;
  const inner = document.createElement("div");
  inner.textContent = String(n);
  el.append(inner);
  return el;
}

const PlaceMap = forwardRef<MapHandle, Props>(function PlaceMap({ places, selectedId, onSelect, padRight, pinMode, onPick, draft }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const index = useRef<Supercluster | null>(null);
  const markers = useRef(new Map<string, { m: maplibregl.Marker; el: HTMLElement }>());
  const draftMarker = useRef<maplibregl.Marker | null>(null);
  const live = useRef({ places, selectedId, onSelect, onPick, pinMode, padRight });
  live.current = { places, selectedId, onSelect, onPick, pinMode, padRight };
  const [problem, setProblem] = useState("");
  const [ready, setReady] = useState(false);

  const fit = () => {
    const m = map.current;
    const { places: ps, padRight: pr } = live.current;
    if (!m) return;
    if (!ps.length) { m.easeTo({ center: [78, 22], zoom: 3.6 }); return; }
    const b = new maplibregl.LngLatBounds();
    ps.forEach((p) => b.extend([p.lng, p.lat]));
    m.fitBounds(b, { padding: { top: window.innerWidth <= 900 ? 150 : 100, left: 50, bottom: window.innerWidth <= 900 ? 190 : 90, right: 50 + pr }, maxZoom: 13, duration: 600 });
  };

  const draw = () => {
    const m = map.current;
    const idx = index.current;
    if (!m || !idx) return;
    const bb = m.getBounds();
    const zoom = Math.round(m.getZoom());
    const items = idx.getClusters([bb.getWest(), bb.getSouth(), bb.getEast(), bb.getNorth()], zoom);
    const byId = new Map(live.current.places.map((p) => [p.id, p]));
    const want = new Set<string>();
    for (const f of items) {
      const [lng, lat] = f.geometry.coordinates as [number, number];
      const props = f.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; id?: number };
      let key: string, el: HTMLElement | null = null;
      if (props.cluster) {
        key = `c${props.cluster_id}-${props.point_count}`;
        want.add(key);
        if (markers.current.has(key)) continue;
        el = clusterEl(props.point_count ?? 0);
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          const z = Math.min(idx.getClusterExpansionZoom(props.cluster_id as number), 17);
          m.easeTo({ center: [lng, lat], zoom: z, duration: 450 });
        });
        markers.current.set(key, { m: new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(m), el });
      } else {
        const p = byId.get(props.id as number);
        if (!p) continue;
        const labelled = m.getZoom() >= 11;
        key = `p${p.id}-${labelled}`;
        want.add(key);
        if (markers.current.has(key)) continue;
        el = pinEl(p, p.id === live.current.selectedId, labelled);
        el.addEventListener("click", (e) => { e.stopPropagation(); live.current.onSelect(p.id); });
        markers.current.set(key, { m: new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([lng, lat]).addTo(m), el });
      }
    }
    for (const [key, { m: mk }] of markers.current) {
      if (!want.has(key)) { mk.remove(); markers.current.delete(key); }
    }
  };

  const rebuild = () => {
    for (const { m } of markers.current.values()) m.remove();
    markers.current.clear();
    const idx = new Supercluster({ radius: 64, maxZoom: 16 });
    idx.load(live.current.places.map((p) => ({ type: "Feature" as const, properties: { id: p.id }, geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] } })));
    index.current = idx;
    draw();
  };

  useImperativeHandle(ref, () => ({
    zoomIn: () => map.current?.zoomIn({ duration: 250 }),
    zoomOut: () => map.current?.zoomOut({ duration: 250 }),
    fit,
  }));

  // create the map once
  useEffect(() => {
    let dead = false;
    let created: maplibregl.Map | null = null;
    let watch: MutationObserver | null = null;
    (async () => {
      const style = await pickStyle();
      if (dead || !box.current) return;
      try {
        created = new maplibregl.Map({ container: box.current, style, center: [78, 22], zoom: 3.6, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false });
      } catch {
        setProblem("This browser cannot draw the map (WebGL is switched off).");
        return;
      }
      map.current = created;
      created.touchZoomRotate.disableRotation();
      created.on("move", draw);
      created.on("click", (e) => {
        if (live.current.pinMode) live.current.onPick(e.lngLat.lat, e.lngLat.lng);
        else live.current.onSelect(null);
      });
      created.on("load", () => { if (!dead) { setReady(true); } });
      watch = new MutationObserver(async () => { const s = await pickStyle(); created?.setStyle(s); });
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    })();
    return () => {
      dead = true;
      watch?.disconnect();
      for (const { m } of markers.current.values()) m.remove();
      markers.current.clear();
      created?.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // new data: rebuild the clusters, and frame everything the first time
  const framed = useRef(false);
  useEffect(() => {
    if (!ready) return;
    rebuild();
    if (!framed.current && places.length) { framed.current = true; fit(); }
  }, [places, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // selection: restyle pins, and bring the place into view beside the open card
  useEffect(() => {
    for (const { el } of markers.current.values()) {
      if (!el.classList.contains("pm-pin")) continue;
      const on = Number(el.dataset.id) === selectedId;
      el.dataset.selected = String(on);
      const label = el.querySelector<HTMLElement>(".pm-label");
      if (label && !on) label.hidden = map.current ? map.current.getZoom() < 11 : true;
      if (label && on) label.hidden = false;
    }
    const p = places.find((x) => x.id === selectedId);
    const m = map.current;
    if (p && m) {
      const bb = m.getBounds();
      const inside = p.lng > bb.getWest() && p.lng < bb.getEast() && p.lat > bb.getSouth() && p.lat < bb.getNorth();
      m.easeTo({ center: [p.lng, p.lat], zoom: Math.max(m.getZoom(), inside ? m.getZoom() : 11), padding: { right: padRight, top: 0, bottom: window.innerWidth <= 900 ? Math.round(window.innerHeight * 0.5) : 0, left: 0 }, duration: 500 });
    } else if (m) {
      m.easeTo({ padding: { right: 0, top: 0, bottom: 0, left: 0 }, duration: 300 });
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // a pin being dropped
  useEffect(() => {
    draftMarker.current?.remove();
    draftMarker.current = null;
    const m = map.current;
    if (!m || !draft) return;
    const el = document.createElement("div");
    el.className = "pm-draft";
    draftMarker.current = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([draft.lng, draft.lat]).addTo(m);
    if (!pinMode) m.easeTo({ center: [draft.lng, draft.lat], zoom: Math.max(m.getZoom(), 14), duration: 500 });
  }, [draft, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = map.current?.getCanvas();
    if (c) c.style.cursor = pinMode ? "crosshair" : "";
  }, [pinMode, ready]);

  return (
    <>
      <div ref={box} className="pm-map" data-pinning={pinMode} />
      {problem && <div className="pm-problem">{problem}</div>}
    </>
  );
});
export default PlaceMap;
