import { FormEvent, useEffect, useState } from "react";
import { api, ImportRecord } from "./api";
import Bowling from "./pages/Bowling";
import BowlingStats from "./pages/BowlingStats";
import Places from "./pages/Places";
import PlacesTimeline from "./pages/PlacesTimeline";
import Home from "./pages/Home";
import Overview from "./pages/Overview";
import NetWorth from "./pages/NetWorth";
import Cards from "./pages/Cards";
import Garage from "./pages/Garage";
import Transactions from "./pages/Transactions";
import Import from "./pages/Import";
import Ask from "./pages/Ask";
import Dashboard from "./pages/Dashboard";
import More from "./pages/More";
import Icon, { IconName } from "./components/Icon";
import type { PageId } from "./nav";
import ThemeMenu from "./components/ThemeMenu";
import SyncBar from "./components/SyncBar";
import Pair from "./pages/Pair";
import { useSync } from "./offline";
import { MODULES, Route, moduleOf, readRoute, routePath } from "./nav";
import { fmtDate } from "./format";
import { setHidden, useHidden } from "./privacy";

const TABS = [
  { id: "home", label: "Home", icon: "home" },
  { id: "overview", label: "Money", icon: "worth" },
  { id: "garage", label: "Garage", icon: "car" },
  { id: "bowling", label: "Bowling", icon: "bowling" },
  { id: "places", label: "Places", icon: "pin" },
] as const;

const RAIL_KEY = "munim.rail-closed";
const readClosed = (): string[] => {
  try { return JSON.parse(localStorage.getItem(RAIL_KEY) || "[]"); } catch { return []; }
};

const MINI_KEY = "munim.rail-mini";
const readMini = (): boolean | null => {
  try { const v = localStorage.getItem(MINI_KEY); return v === "1" ? true : v === "0" ? false : null; } catch { return null; }
};

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const page = route.page;
  const [closed, setClosed] = useState<string[]>(readClosed);
  const [miniPref, setMiniPref] = useState<boolean | null>(readMini);
  const [sheet, setSheet] = useState(false);
  const [typed, setTyped] = useState("");
  const [seed, setSeed] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const hidden = useHidden();
  const [last, setLast] = useState<ImportRecord | null>(null);

  useEffect(() => {
    const onHash = () => { setRoute(readRoute()); setSheet(false); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    api.imports().then((rows) => setLast(rows[0] ?? null)).catch(() => undefined);
  }, [page]);

  // The bar at the top asks from any page: it hands the question to Ask and opens it.
  const ask = (e: FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (text.length < 3) return;
    setSeed((s) => ({ text, n: s.n + 1 }));
    setTyped("");
    window.location.hash = "ask";
  };

  const { unauthorised } = useSync();
  if (unauthorised) return <Pair />;
  const hideLabel = hidden ? "Show numbers" : "Hide numbers";
  const here = routePath(route);
  const mod = moduleOf(route);
  const toggle = (id: string) => {
    const next = closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id];
    setClosed(next);
    try { localStorage.setItem(RAIL_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const focus = page === "places" && route.sub !== "timeline";
  // The map page starts with the small rail; anywhere else it starts wide. Once you press the button, your choice holds on every page.
  const mini = miniPref ?? focus;
  const flip = () => {
    setMiniPref(!mini);
    try { localStorage.setItem(MINI_KEY, mini ? "0" : "1"); } catch { /* ignore */ }
  };
  const top = (id: PageId, label: string, icon: IconName) => (
    <a href={`#${id}`} aria-current={page === id ? "page" : undefined}>
      <Icon name={icon} />
      {label}
    </a>
  );
  return (
    <div className="app" data-focus={focus ? "true" : undefined} data-rail={mini ? "mini" : "full"}>
      <aside className="rail">
        <div className="rail-top">
          <div className="brand"><span className="brand-full">Munim</span><span className="brand-short">m.</span></div>
          <button type="button" className="rail-toggle" aria-label={mini ? "Expand the menu" : "Collapse the menu"} title={mini ? "Expand the menu" : "Collapse the menu"} aria-expanded={!mini} onClick={flip}>
            <Icon name="sidebar" size={20} />
          </button>
        </div>
        <nav aria-label="Main">
          {top("home", "Home", "home")}
          {top("ask", "Ask", "ask")}
          {top("dashboard", "Dashboard", "grid")}
          <div className="rail-rule" />
          {MODULES.map((m) => {
            const open = mod?.id === m.id || !closed.includes(m.id);
            return (
              <div key={m.id} className="rail-group">
                <button type="button" className="rail-head" aria-expanded={open} onClick={() => (mini ? (window.location.hash = m.pages[0].path) : toggle(m.id))} title={mini ? m.label : undefined}>
                  <Icon name={m.icon} />
                  <span>{m.label}</span>
                  <span className="rail-caret" data-open={open}><Icon name="down" size={16} /></span>
                </button>
                {open && m.pages.map((p) => (
                  <a key={p.path} className="rail-sub" href={`#${p.path}`} aria-current={here === p.path || (p.path === page && route.page !== "garage") ? "page" : undefined}>
                    {p.label}
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="rail-foot">
          {top("import", "Import", "import")}
          <div className="status">{last ? `Last import ${fmtDate(last.imported_at)}` : "Nothing imported yet"}</div>
        </div>
      </aside>
      <div className="shell">
        <header className="top">
          {mod ? (
            <button type="button" className="mod-switch" aria-haspopup="dialog" onClick={() => setSheet(true)}>
              {mod.label}
              <Icon name="down" size={22} />
            </button>
          ) : (
            <div className="brand-m">Munim</div>
          )}
          <form className="askbar" onSubmit={ask}>
            <label htmlFor="askbar" className="sr">
              Ask a question about your money
            </label>
            <Icon name="search" size={20} />
            <input
              id="askbar"
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Ask about your money or your car, e.g. coffee in the last three months"
            />
          </form>
          <div className="top-actions">
            <ThemeMenu />
            <button type="button" className="icon-circle" aria-pressed={hidden} aria-label={hideLabel} title={hideLabel} onClick={() => setHidden(!hidden)}>
              <Icon name={hidden ? "eye-off" : "eye"} />
            </button>
            <a className="icon-circle ask-phone" href="#ask" aria-label="Ask" title="Ask">
              <Icon name="search" size={22} />
            </a>
            <a className="icon-circle phone-only" href="#import" aria-label="Import" title="Import">
              <Icon name="import" size={22} />
            </a>
          </div>
        </header>
        {mod && (
          <nav className="mod-pills" aria-label={mod.label}>
            {mod.pages.map((p) => (
              <a key={p.path} href={`#${p.path}`} aria-current={here === p.path || (p.path === page && page !== "garage") ? "page" : undefined}>
                {p.label}
              </a>
            ))}
          </nav>
        )}
        <SyncBar />
        <main className="main">
          {page === "home" && <Home />}
          {page === "overview" && <Overview />}
          {page === "networth" && <NetWorth />}
          {page === "cards" && <Cards />}
          {page === "garage" && <Garage view={route.sub === "service" ? "service" : route.sub === "costs" ? "costs" : "overview"} />}
          {page === "bowling" && (route.sub === "stats" ? <BowlingStats /> : <Bowling view={route.sub === "games" ? "games" : "overview"} />)}
          {page === "places" && (route.sub === "timeline" ? <PlacesTimeline /> : <Places openId={/^\d+$/.test(route.sub) ? Number(route.sub) : null} />)}
          {page === "dashboard" && <Dashboard />}
          {page === "ask" && <Ask seed={seed} />}
          {page === "transactions" && <Transactions />}
          {page === "import" && <Import />}
          {page === "more" && <More />}
        </main>
      </div>
      {sheet && (
        <div className="sheet-wrap" onClick={() => setSheet(false)}>
          <div className="sheet" role="dialog" aria-label="Switch to" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grip" />
            <div className="muted">Switch to</div>
            <a className="sheet-row" href="#home" aria-current={page === "home" ? "page" : undefined}>
              <Icon name="home" size={26} />
              <span className="list-text"><span className="list-title">Home</span><span className="muted">everything at a glance</span></span>
            </a>
            {MODULES.map((m) => (
              <a key={m.id} className="sheet-row" href={`#${m.first}`} aria-current={mod?.id === m.id ? "page" : undefined}>
                <Icon name={m.icon} size={26} />
                <span className="list-text">
                  <span className="list-title">{m.label}</span>
                  <span className="muted">{m.pages.map((p) => p.label).join(", ")}</span>
                </span>
                {mod?.id === m.id && <Icon name="check" size={22} />}
              </a>
            ))}
            {([["ask", "ask", "Ask", "questions about your money"], ["dashboard", "grid", "Dashboard", "your pinned answers"], ["import", "import", "Import", "Money Manager export"]] as const).map(([id, icon, label, sub]) => (
              <a key={id} className="sheet-row" href={`#${id}`} aria-current={page === id ? "page" : undefined}>
                <Icon name={icon} size={26} />
                <span className="list-text"><span className="list-title">{label}</span><span className="muted">{sub}</span></span>
                {page === id && <Icon name="check" size={22} />}
              </a>
            ))}
          </div>
        </div>
      )}
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => {
          const on = t.id === "overview" ? mod?.id === "finances" : t.id === "garage" ? mod?.id === "garage" : t.id === "bowling" ? mod?.id === "bowling" : t.id === "places" ? mod?.id === "places" : page === t.id;
          return (
            <a key={t.id} href={`#${t.id}`} aria-current={on ? "page" : undefined}>
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
