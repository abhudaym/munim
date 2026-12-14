import { useEffect, useState } from "react";
import { BowlingAnalytics, bowling } from "../api";
import { ResultTable, TimeChart } from "../components/Chart";

const pct = (v: number | null) => (v === null ? null : `${Math.round(v * 100)}%`);

function Tile({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="card">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-note">{note}</div>}
    </div>
  );
}

export default function BowlingStats() {
  const [a, setA] = useState<BowlingAnalytics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { bowling.analytics().then(setA).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <div className="banner error">Could not load the analytics: {error}</div>;
  if (!a) return <p className="muted">Loading…</p>;
  if (a.games === 0) return (<><h1>Analytics</h1><p className="muted">Add a few sessions and the patterns show up here.</p></>);

  const venues = a.by_venue ?? [];
  const frames = a.frames;
  const detailed = (frames?.games ?? 0) > 0;
  const showVenues = venues.length > 1 || (venues.length === 1 && venues[0].venue !== "Unknown");
  const m = a.milestones;

  return (
    <>
      <h1>Analytics <span className="muted">/ {a.games} games</span></h1>

      <div className="card">
        <h2>What stands out</h2>
        {a.highlights && a.highlights.length > 0 ? (
          <>
            <ul className="notes">{a.highlights.map((t) => <li key={t}>{t}</li>)}</ul>
            <div className="tile-note">Hints, not proof. With a few dozen games in a group, a gap of a few pins is mostly luck.</div>
          </>
        ) : (
          <p className="muted">Nothing to call out yet. Patterns by place, day and game number need about 10 games in each group, and a gap of a few pins, before they are worth mentioning.</p>
        )}
      </div>

      <section className="tiles">
        <Tile label="Median game" value={a.median ?? "–"} note="half your games are higher" />
        <Tile label="Consistency" value={a.spread ?? "–"} note="typical swing around your average (lower is steadier)" />
        <Tile label="200 and up" value={m?.p200 ?? 0} note={`${m?.p250 ?? 0} at 250+, ${m?.perfect ?? 0} perfect`} />
        <Tile label="150 and up" value={`${a.games ? Math.round(((m?.p150 ?? 0) / a.games) * 100) : 0}%`} note="of all your games" />
      </section>

      <section className="grid">
        <div className="card">
          <h2>Average of the last 10 games, over time</h2>
          {a.rolling && a.rolling.length > 1
            ? <TimeChart points={a.rolling.map((r) => ({ label: r.played_on, value: r.average }))} column="pins" line={true} />
            : <p className="muted">Needs 11 games to draw a line.</p>}
        </div>
        <div className="card">
          <h2>How your scores spread</h2>
          <TimeChart points={(a.distribution ?? []).map((d) => ({ label: d.label, value: d.games }))} column="games" line={false} />
          <div className="tile-note">Games per 20-pin band</div>
        </div>
      </section>

      {showVenues && (
        <div className="card">
          <h2>By location</h2>
          <ResultTable
            columns={["Place", "Games", "Sessions", "Mean", "Last 10", "High", "Steadiness", "Strikes", "Spares"]}
            rows={venues.map((v) => [v.venue, v.games, v.sessions, v.average, v.last10_average, v.high, v.spread, pct(v.strike_rate) ?? "–", pct(v.spare_rate) ?? "–"])}
          />
          <div className="tile-note">
            Steadiness is the typical swing around that place's average, so lower is steadier. Strikes and spares come from frame-by-frame games only.
            {venues.some((v) => v.games < 5) && " Places with fewer than 10 games are too thin to compare."}
          </div>
        </div>
      )}

      <section className="grid">
        {(a.by_weekday?.length ?? 0) > 0 && (
          <div className="card">
            <h2>By day of the week</h2>
            <TimeChart points={a.by_weekday!.map((d) => ({ label: d.day.slice(0, 3), value: d.average }))} column="pins" line={false} />
            <div className="tile-note">{a.by_weekday!.map((d) => `${d.day.slice(0, 3)} ${d.games}`).join(" · ")} games</div>
          </div>
        )}
        {(a.by_game_number?.length ?? 0) > 1 && (
          <div className="card">
            <h2>Game 1, game 2, game 3…</h2>
            <TimeChart points={a.by_game_number!.map((d) => ({ label: d.label, value: d.average }))} column="pins" line={false} />
            <div className="tile-note">Average by how far into the session you are</div>
          </div>
        )}
      </section>

      <h2 className="section-title">Frame by frame</h2>
      {!detailed || !frames ? (
        <p className="muted">These come from games entered frame by frame. Enter your next session that way and strikes, spares and streaks show up here.</p>
      ) : (
        <>
          <section className="tiles">
            <Tile label="Strikes" value={pct(frames.strike_rate) ?? "–"} note={`of frames, ${frames.games} game${frames.games === 1 ? "" : "s"}`} />
            <Tile label="Spares made" value={pct(frames.spare_rate) ?? "–"} note="of the spares you shot at" />
            <Tile label="Longest strike run" value={frames.longest_strike_streak} note={`${frames.turkeys} turkey${frames.turkeys === 1 ? "" : "s"} (3 in a row)`} />
            <Tile label="Open frames" value={frames.open_per_game ?? "–"} note="per game" />
          </section>
          <section className="grid">
            <div className="card">
              <h2>Strikes by frame</h2>
              <TimeChart points={frames.by_frame.filter((f) => f.strike_rate !== null).map((f) => ({ label: `${f.frame}`, value: Math.round((f.strike_rate ?? 0) * 100) }))} column="pct" line={false} />
              <div className="tile-note">% of games with a strike in that frame</div>
            </div>
            <div className="card">
              <h2>First ball by frame</h2>
              <TimeChart points={frames.by_frame.filter((f) => f.first_ball_average !== null).map((f) => ({ label: `${f.frame}`, value: f.first_ball_average ?? 0 }))} column="pins" line={true} />
              <div className="tile-note">Average pins on the first ball</div>
            </div>
          </section>
          {a.splits && (
            <div className="card">
              <h2>Splits</h2>
              <p>{a.splits.splits === 0 ? "No splits marked yet. Use the circle key while you enter a game." : `${a.splits.made} of ${a.splits.splits} splits made into a spare.`}</p>
            </div>
          )}
        </>
      )}
    </>
  );
}
