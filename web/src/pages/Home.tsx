import { ReactNode, useEffect, useState } from "react";
import { Bowling, Card, GarageData, MonthInsight, NetWorth, bowling, cards, insights, worth } from "../api";
import Icon, { IconName } from "../components/Icon";
import { readDismissed } from "../components/ThisMonth";
import { fmtDay, inr, num } from "../format";

type Load<T> = { data: T | null; failed: boolean };
function useLoad<T>(fn: () => Promise<T>): Load<T> {
  const [s, set] = useState<Load<T>>({ data: null, failed: false });
  useEffect(() => {
    fn().then((data) => set({ data, failed: false })).catch(() => set({ data: null, failed: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return s;
}

const perKm = (v: number | null) => (v === null ? "–" : `₹${v.toFixed(2)}`);
const daysUntil = (iso: string) => Math.round((new Date(iso).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000);

function Row({ icon, title, sub, value, href }: { icon: IconName; title: string; sub?: ReactNode; value: ReactNode; href: string }) {
  return (
    <a className="home-row" href={href}>
      <span className="muted"><Icon name={icon} /></span>
      <span className="list-text">
        <span className="list-title">{title}</span>
        {sub && <span className="muted">{sub}</span>}
      </span>
      <span className="home-value">{value}</span>
      <span className="muted"><Icon name="chevron" size={16} /></span>
    </a>
  );
}
const Section = ({ title, href, children }: { title: string; href: string; children: ReactNode }) => (
  <section className="card home-card">
    <a className="home-head" href={href}>
      <h2>{title}</h2>
      <span className="muted home-open">Open <Icon name="chevron" size={16} /></span>
    </a>
    {children}
  </section>
);

export default function Home() {
  const nw = useLoad<NetWorth>(worth.networth);
  const month = useLoad<MonthInsight>(insights.month);
  const bills = useLoad<Card[]>(cards.list);
  const car = useLoad<GarageData>(insights.garage);
  const bowl = useLoad<Bowling>(bowling.get);

  const flag = month.data?.flags.find((f) => !readDismissed().includes(f.key));
  const monthAgo = nw.data && nw.data.history.length >= 2 ? nw.data.history[nw.data.history.length - 2].total : null;
  const change = nw.data && monthAgo !== null ? nw.data.total - monthAgo : null;
  const due = (bills.data ?? [])
    .filter((c) => !c.archived && c.unpaid_count > 0 && c.next_due)
    .sort((a, b) => a.next_due!.localeCompare(b.next_due!))[0];
  const d = due ? daysUntil(due.next_due!) : null;
  const g = car.data;

  return (
    <>
      <h1>Home</h1>
      {flag && (
        <a className="home-alert" href="#overview">
          <span className="flag-mark">!</span>
          <span>{flag.title}: {flag.detail}</span>
        </a>
      )}
      <div className="home-grid">
        <Section title="Finances" href="#overview">
          {nw.failed && month.failed ? <p className="muted">Couldn’t load your finances.</p> : (
            <>
              {nw.data && (
                <Row icon="worth" title="Net worth" href="#networth" value={inr(nw.data.total)}
                  sub={change === null ? undefined : <span style={{ color: change < 0 ? "var(--bad)" : "var(--good)" }}>{change < 0 ? "▼" : "▲"} {inr(Math.abs(change))} in a month</span>} />
              )}
              {month.data && (
                <Row icon="spend" title="Spent this month" href="#overview" value={inr(month.data.spent)}
                  sub={month.data.usual_to_date !== null ? `usual by day ${month.data.day} is ${inr(month.data.usual_to_date)}` : `day ${month.data.day} of ${month.data.days_in_month}`} />
              )}
              {due && d !== null && (
                <Row icon="card" title={due.name} href="#cards" value={inr(due.unpaid_total)}
                  sub={d < 0 ? `overdue ${-d} day${d === -1 ? "" : "s"}` : d === 0 ? "due today" : `due in ${d} day${d === 1 ? "" : "s"}`} />
              )}
            </>
          )}
        </Section>
        <Section title="Garage" href="#garage">
          {car.failed ? <p className="muted">Couldn’t load the car.</p> : g && (
            <>
              <Row icon="car" title="All-in per km" href="#garage/costs" value={isHiddenText(perKm(g.per_km))} sub="last 6 months" />
              {g.odometer_km !== null && (
                <Row icon="wrench" title="Odometer" href="#garage/service" value={`${num(g.odometer_km)} km`}
                  sub={g.km_since_service !== null ? `${num(g.km_since_service)} km since the last service` : g.odometer_on ? `read ${fmtDay(g.odometer_on)}` : undefined} />
              )}
            </>
          )}
        </Section>
        <Section title="Bowling" href="#bowling">
          {bowl.failed ? <p className="muted">Couldn’t load bowling.</p> : bowl.data && (bowl.data.games === 0 ? (
            <Row icon="bowling" title="No games yet" href="#bowling" value="Add" sub="type your first scores" />
          ) : (
            <>
              <Row icon="bowling" title="Average" href="#bowling" value={bowl.data.average} sub={`${bowl.data.games} games`} />
              <Row icon="worth" title="Last 10 games" href="#bowling/games" value={bowl.data.last10_average}
                sub={bowl.data.high !== null ? `high ${bowl.data.high}` : undefined} />
            </>
          ))}
        </Section>
      </div>
    </>
  );
}

import { isHidden } from "../privacy";
const isHiddenText = (s: string) => (isHidden() && s !== "–" ? "₹****" : s);
