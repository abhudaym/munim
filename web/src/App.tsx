import { FormEvent, useEffect, useState } from "react";
import { api, ImportRecord } from "./api";
import Overview from "./pages/Overview";
import NetWorth from "./pages/NetWorth";
import Cards from "./pages/Cards";
import Garage from "./pages/Garage";
import Transactions from "./pages/Transactions";
import Import from "./pages/Import";
import Ask from "./pages/Ask";
import Dashboard from "./pages/Dashboard";
import More from "./pages/More";
import Icon from "./components/Icon";
import ThemeMenu from "./components/ThemeMenu";
import SyncBar from "./components/SyncBar";
import Pair from "./pages/Pair";
import { useSync } from "./offline";
import { fmtDate } from "./format";
import { setHidden, useHidden } from "./privacy";

// The side rail (desktop) lists every page; the bottom bar (phone) has five, with the rest under More.
const PAGES = [
  { id: "overview", label: "Overview", icon: "home" },
  { id: "networth", label: "Net worth", icon: "worth" },
  { id: "transactions", label: "Transactions", icon: "spend" },
  { id: "cards", label: "Cards", icon: "card" },
  { id: "garage", label: "Garage", icon: "car" },
  { id: "dashboard", label: "Dashboard", icon: "grid" },
  { id: "ask", label: "Ask", icon: "ask" },
] as const;
const TABS = [
  { id: "overview", label: "Home", icon: "home" },
  { id: "networth", label: "Worth", icon: "worth" },
  { id: "transactions", label: "Spend", icon: "spend" },
  { id: "ask", label: "Ask", icon: "ask" },
  { id: "more", label: "More", icon: "more" },
] as const;
const IN_MORE = ["more", "cards", "garage", "dashboard", "import"];
type PageId = (typeof PAGES)[number]["id"] | "import" | "more";

const fromHash = (): PageId => {
  const id = window.location.hash.slice(1).split("/")[0]; // "#transactions/recurring" opens Transactions
  return id === "import" || id === "more" || PAGES.some((p) => p.id === id) ? (id as PageId) : "overview";
};

export default function App() {
  const [page, setPage] = useState<PageId>(fromHash);
  const [typed, setTyped] = useState("");
  const [seed, setSeed] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  const hidden = useHidden();
  const [last, setLast] = useState<ImportRecord | null>(null);

  useEffect(() => {
    const onHash = () => setPage(fromHash());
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
  return (
    <div className="app">
      <aside className="rail">
        <div className="brand">Munim</div>
        <nav aria-label="Main">
          {PAGES.map((p) => (
            <a key={p.id} href={`#${p.id}`} aria-current={page === p.id ? "page" : undefined}>
              <Icon name={p.icon} />
              {p.label}
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <a href="#import" aria-current={page === "import" ? "page" : undefined}>
            <Icon name="import" />
            Import
          </a>
          <div className="status">{last ? `Last import ${fmtDate(last.imported_at)}` : "Nothing imported yet"}</div>
        </div>
      </aside>
      <div className="shell">
        <header className="top">
          <div className="brand-m">Munim</div>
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
              placeholder="Ask about your money, e.g. coffee in the last three months"
            />
          </form>
          <div className="top-actions">
          <ThemeMenu />
          <button type="button" className="icon-circle" aria-pressed={hidden} aria-label={hideLabel} title={hideLabel} onClick={() => setHidden(!hidden)}>
            <Icon name={hidden ? "eye-off" : "eye"} />
          </button>
          <a className="icon-circle phone-only" href="#import" aria-label="Import" title="Import">
            <Icon name="import" size={22} />
          </a>
          </div>
        </header>
        <SyncBar />
        <main className="main">
          {page === "overview" && <Overview />}
          {page === "networth" && <NetWorth />}
          {page === "cards" && <Cards />}
          {page === "garage" && <Garage />}
          {page === "dashboard" && <Dashboard />}
          {page === "ask" && <Ask seed={seed} />}
          {page === "transactions" && <Transactions />}
          {page === "import" && <Import />}
          {page === "more" && <More />}
        </main>
      </div>
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => {
          const on = t.id === "more" ? IN_MORE.includes(page) : page === t.id;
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
