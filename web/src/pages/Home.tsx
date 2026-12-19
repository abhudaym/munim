import { ReactNode, useEffect, useState } from "react";
import { Bowling, Card, GarageData, MonthInsight, NetWorth, PlacesData, TimelineVisit, bowling, cards, insights, places, worth } from "../api";
import Icon, { IconName } from "../components/Icon";
import Photo from "../components/Photo";
import Sparkline from "../components/Sparkline";
import { readDismissed } from "../components/ThisMonth";
import { fmtDay, inr, num } from "../format";
import { isHidden } from "../privacy";

type Load<T> = { data: T | null; failed: boolean };
function useLoad<T>(fn: () => Promise<T>): Load<T> {
  const [s, set] = useState<Load<T>>({ data: null, failed: false });
  useEffect(() => {
    fn().then((data) => set({ data, failed: false })).catch(() => set({ data: null, failed: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

const stars = (s: string) => (isHidden() ? "₹****" : s);
const daysUntil = (iso: string) => Math.round((new Date(iso).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000);
const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

function Row({ icon, title, sub, value, href, extra }: { icon: IconName; title: string; sub?: ReactNode; value: ReactNode; href: string; extra?: ReactNode }) {
  return (
    <a className="home-row" href={href}>
      <span className="muted"><Icon name={icon} /></span>
      <span className="list-text">
        <span className="list-title">{title}</span>
        {sub && <span className="muted">{sub}</span>}
        {extra}
      </span>
      <span className="home-value">{value}</span>
      <span className="muted"><Icon name="chevron" size={16} /></span>
    </a>
  );
}

function Tile({ title, href, label, value, note, chart, children }: { title: string; href: string; label: string; value: ReactNode; note?: ReactNode; chart?: ReactNode; children: ReactNode }) {
  return (
    <section className="card home-card">
      <a className="home-head" href={href}>
        <h2>{title}</h2>
        <span className="muted home-open">Open <Icon name="chevron" size={16} /></span>
      </a>
      <div className="hero">
        <div className="muted">{label}</div>
        <div className="hero-value">{value}</div>
        {note && <div className="hero-note">{note}</div>}
      </div>
      {chart}
      <div className="home-rows">{children}</div>
    </section>
  );
}

export default function Home() {
  const nw = useLoad<NetWorth>(worth.networth);
  const month = useLoad<MonthInsight>(insights.month);
  const bills = useLoad<Card[]>(cards.list);
  const car = useLoad<GarageData>(insights.garage);
  const bowl = useLoad<Bowling>(bowling.get);
  const pl = useLoad<PlacesData>(places.get);
  const plTime = useLoad<TimelineVisit[]>(places.timeline);

  const flag = month.data?.flags.find((f) => !readDismissed().includes(f.key));
  const history = nw.data?.history ?? [];
  const monthAgo = history.length >= 2 ? history[history.length - 2].total : null;
  const change = nw.data && monthAgo !== null ? nw.data.total - monthAgo : null;
  const due = (bills.data ?? [])
    .filter((c) => !c.archived && c.unpaid_count > 0 && c.next_due)
    .sort((a, b) => a.next_due!.localeCompare(b.next_due!))[0];
  const d = due ? daysUntil(due.next_due!) : null;
  const m = month.data;
  const g = car.data;
  const b = bowl.data;
  const usual = m?.usual_to_date ?? null;
  const spendMax = m ? Math.max(m.spent, usual ?? 0, 1) : 1;
  const perKm = (g?.months ?? []).map((x) => x.per_km).filter((v): v is number => v !== null);
  const last = b?.session_list[0];
  const trend = b && b.last10_average !== null && b.previous10_average !== null ? Math.round((b.last10_average - b.previous10_average) * 10) / 10 : null;

  return (
    <>
      <div className="home-hello">
        <h1>{greeting()}</h1>
        <div className="muted">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</div>
      </div>
      {flag && (
        <a className="home-alert" href="#overview">
          <span className="flag-mark">!</span>
          <span>{flag.title}: {flag.detail}</span>
        </a>
      )}
      <div className="home-grid">
        <Tile
          title="Finances" href="#networth" label="Net worth"
          value={nw.data ? inr(nw.data.total) : nw.failed ? "–" : "…"}
          note={change === null ? undefined : <span style={{ color: change < 0 ? "var(--bad)" : "var(--good)" }}>{change < 0 ? "▼" : "▲"} {inr(Math.abs(change))} in a month</span>}
          chart={<Sparkline values={history.slice(-12).map((h) => h.total)} label="Net worth over the last months" />}
        >
          {m && (
            <Row icon="spend" title="Spent this month" href="#overview" value={inr(m.spent)}
              sub={usual !== null ? `usual by day ${m.day} is ${inr(usual)}` : `day ${m.day} of ${m.days_in_month}`}
              extra={usual !== null && (
                <span className="meter" aria-hidden="true">
                  <span className="meter-fill" data-over={m.spent > usual} style={{ width: `${(m.spent / spendMax) * 100}%` }} />
                  <span className="meter-mark" style={{ left: `${(usual / spendMax) * 100}%` }} />
                </span>
              )} />
          )}
          {due && d !== null ? (
            <Row icon="card" title={due.name} href="#cards" value={inr(due.unpaid_total)}
              sub={d < 0 ? `overdue ${-d} day${d === -1 ? "" : "s"}` : d === 0 ? "due today" : `due in ${d} day${d === 1 ? "" : "s"}`} />
          ) : bills.data && <Row icon="card" title="Card bills" href="#cards" value="All clear" sub="nothing due" />}
        </Tile>

        <Tile
          title="Garage" href="#garage" label="All-in cost per km"
          value={g ? (g.per_km === null ? "–" : stars(`₹${g.per_km.toFixed(2)}`)) : car.failed ? "–" : "…"}
          note={<span className="muted">last 6 months</span>}
          chart={<Sparkline values={perKm.slice(-8)} label="Cost per km by month" />}
        >
          {g?.odometer_km != null && (
            <Row icon="car" title="Odometer" href="#garage" value={`${num(g.odometer_km)} km`}
              sub={g.odometer_on ? `read ${fmtDay(g.odometer_on)}` : undefined} />
          )}
          {g?.km_since_service != null && (
            <Row icon="wrench" title="Since the last service" href="#garage/service" value={`${num(g.km_since_service)} km`} />
          )}
        </Tile>

        <Tile
          title="Bowling" href="#bowling" label={b && b.games >= 10 ? "Average, last 10 games" : "Average"}
          value={b ? (b.games === 0 ? "–" : b.games >= 10 ? b.last10_average : b.average) : bowl.failed ? "–" : "…"}
          note={trend === null ? <span className="muted">{b ? `${b.games} game${b.games === 1 ? "" : "s"} so far` : ""}</span> : <span style={{ color: trend < 0 ? "var(--bad)" : "var(--good)" }}>{trend < 0 ? "▼" : "▲"} {Math.abs(trend)} against the 10 before</span>}
          chart={<Sparkline values={(b?.recent ?? []).map((x) => x.score)} label="Your last games" />}
        >
          {b && b.games === 0 && <Row icon="bowling" title="No games yet" href="#bowling" value="Add" sub="type your first scores" />}
          {b && b.high !== null && (
            <Row icon="bowling" title="Best game" href="#bowling" value={b.high} sub={b.high_on ? fmtDay(b.high_on) : undefined} />
          )}
          {last && (
            <Row icon="worth" title="Last session" href="#bowling/games" value={last.average}
              sub={`${fmtDay(last.played_on)} · ${last.scores.length} game${last.scores.length === 1 ? "" : "s"}${last.scores.length <= 4 ? ` (${last.scores.join(", ")})` : ""} · average`} />
          )}
        </Tile>

        <Tile
          title="Places" href="#places" label="Places you have been"
          value={pl.data ? (pl.data.totals.places === 0 ? "–" : pl.data.totals.places) : pl.failed ? "–" : "…"}
          note={pl.data && pl.data.totals.places > 0 ? <span className="muted">{pl.data.totals.visits} visit{pl.data.totals.visits === 1 ? "" : "s"} · {pl.data.totals.photos} photo{pl.data.totals.photos === 1 ? "" : "s"}</span> : undefined}
          chart={
            <div className="home-photos" aria-label="Recent photos">
              {(plTime.data ?? []).filter((v) => v.cover).slice(0, 4).map((v) => <a key={v.id} href={`#places/${v.place_id}`}><Photo src={v.cover!.thumb} className="home-photo" /></a>)}
            </div>
          }
        >
          {pl.data && pl.data.totals.places === 0 && <Row icon="pin" title="Nothing on the map yet" href="#places" value="Add" sub="add a place you have been to" />}
          {plTime.data?.[0] && (
            <Row icon="pin" title={plTime.data[0].place} href={`#places/${plTime.data[0].place_id}`} value={fmtDay(plTime.data[0].visited_on)} sub="latest visit" />
          )}
        </Tile>
      </div>

      <div className="home-quick" aria-label="Quick actions">
        <a className="btn" href="#bowling"><Icon name="bowling" size={18} /> Add bowling scores</a>
        <a className="btn" href="#places"><Icon name="pin" size={18} /> Add a place</a>
        <a className="btn" href="#networth"><Icon name="worth" size={18} /> Record net worth</a>
        <a className="btn" href="#import"><Icon name="import" size={18} /> Import</a>
      </div>
    </>
  );
}
