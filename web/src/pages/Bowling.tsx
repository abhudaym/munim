import { FormEvent, useEffect, useState } from "react";
import { BowlingSession, Bowling as BowlingData, bowling } from "../api";
import { TimeChart } from "../components/Chart";
import FrameEntry, { Game, emptyGame } from "../components/FrameEntry";
import { fmtDay, monthLabel } from "../format";
import { finalScore, isComplete } from "../scoring";

export type BowlingView = "overview" | "games";
const TITLES: Record<BowlingView, string> = { overview: "Bowling", games: "Games" };

const today = () => new Date().toLocaleDateString("en-CA"); // yyyy-mm-dd in local time
const parseScores = (text: string) => text.split(/[^0-9-]+/).filter(Boolean).map(Number);
const delta = (now: number | null, before: number | null) =>
  now === null || before === null ? null : Math.round((now - before) * 10) / 10;

function AddSession({ venues, onSaved }: { venues: string[]; onSaved: () => void }) {
  const [mode, setMode] = useState<"frames" | "quick">("frames");
  const [day, setDay] = useState(today());
  const [venue, setVenue] = useState(() => localStorage.getItem("munim.bowling-venue") ?? "");
  const [text, setText] = useState("");
  const [games, setGames] = useState<Game[]>([]);
  const [current, setCurrent] = useState<Game>(emptyGame());
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const scores = parseScores(text);
  const bad = mode === "quick" && scores.some((s) => !Number.isInteger(s) || s < 0 || s > 300);
  const finished = isComplete(current.rolls) ? [...games, current] : games;
  const count = mode === "quick" ? scores.length : finished.length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!count || bad) return;
    setBusy(true);
    try {
      const r = await bowling.addSession({
        played_on: day, venue: venue.trim() || null,
        ...(mode === "quick" ? { scores } : { games: finished.map((g) => g.rolls), splits: finished.map((g) => g.splits) }),
      });
      try { localStorage.setItem("munim.bowling-venue", venue.trim()); } catch { /* ignore */ }
      setText(""); setGames([]); setCurrent(emptyGame());
      setMsg(r ? `Saved ${r.added} game${r.added === 1 ? "" : "s"}.` : "Saved on your phone. It goes to your laptop when it can.");
      if (r) onSaved();
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <div className="row" style={{ alignItems: "center", justifyContent: "space-between" }}>
        <h2>Add a session</h2>
        <div className="seg" role="group" aria-label="How to enter scores">
          <button type="button" aria-pressed={mode === "frames"} onClick={() => setMode("frames")}>Frame by frame</button>
          <button type="button" aria-pressed={mode === "quick"} onClick={() => setMode("quick")}>Just the scores</button>
        </div>
      </div>
      <div className="bowl-form" data-mode={mode}>
        {mode === "quick" && (
          <label className="field">
            Scores, in order
            <input type="text" inputMode="numeric" autoComplete="off" placeholder="168 192 210" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={bad} />
          </label>
        )}
        <label className="field">
          Date
          <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="field">
          Where
          <input type="text" list="bowl-venues" placeholder="optional" value={venue} onChange={(e) => setVenue(e.target.value)} />
          <datalist id="bowl-venues">{venues.map((v) => <option key={v} value={v} />)}</datalist>
        </label>
      </div>
      {mode === "frames" && <FrameEntry games={games} current={current} onChange={(g, c) => { setGames(g); setCurrent(c); setMsg(""); }} />}
      <div className="row" style={{ alignItems: "center", gap: 12, marginTop: 12 }}>
        <button type="submit" className="btn primary" disabled={busy || !count || bad}>
          {count > 1 ? `Save ${count} games` : "Save game"}
        </button>
        {bad && <span style={{ color: "var(--bad)" }}>A game is scored 0 to 300.</span>}
        {!bad && msg && <span className="muted" role="status">{msg}</span>}
      </div>
    </form>
  );
}

function FrameEditor({ id, rolls, splits, onClose, onChanged }: { id: number; rolls: number[]; splits: number[]; onClose: () => void; onChanged: () => void }) {
  const [game, setGame] = useState<Game>({ rolls, splits });
  const [err, setErr] = useState("");
  const done = isComplete(game.rolls);
  const changed = game.rolls.join() !== rolls.join() || game.splits.join() !== splits.join();
  const save = async () => {
    try { await bowling.editGame(id, { rolls: game.rolls, splits: game.splits }); onClose(); onChanged(); } catch (e) { setErr((e as Error).message); }
  };
  const del = async () => {
    if (!window.confirm("Delete this game?")) return;
    try { await bowling.removeGame(id); onChanged(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="chip-card">
      <div className="muted">To fix a ball, undo back to it and type the rest again. Tap a frame to mark or clear a split.</div>
      <FrameEntry single games={[]} current={game} onChange={(_, c) => { setGame(c); setErr(""); }} />
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn primary" disabled={!done || !changed} onClick={() => void save()}>
          {done ? `Save, score ${finalScore(game.rolls)}` : "Finish the game to save"}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn danger" onClick={() => void del()}>Delete game</button>
        {err && <span style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
    </div>
  );
}

function SessionEdit({ ids, day, venue, venues, onClose, onChanged }: { ids: number[]; day: string; venue: string | null; venues: string[]; onClose: () => void; onChanged: () => void }) {
  const [d, setD] = useState(day);
  const [v, setV] = useState(venue ?? "");
  const [err, setErr] = useState("");
  const save = async () => {
    try {
      for (const id of ids) await bowling.editGame(id, { played_on: d, venue: v.trim() || null });
      onClose(); onChanged();
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="bowl-form" style={{ width: "100%", marginTop: 8 }}>
      <label className="field">Date<input type="date" value={d} max={today()} onChange={(e) => setD(e.target.value)} /></label>
      <label className="field">
        Where
        <input type="text" list="bowl-venues-edit" value={v} onChange={(e) => setV(e.target.value)} />
        <datalist id="bowl-venues-edit">{venues.map((x) => <option key={x} value={x} />)}</datalist>
      </label>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <button type="button" className="btn primary" disabled={!d} onClick={() => void save()}>Save</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        {err && <span style={{ color: "var(--bad)" }}>{err}</span>}
      </div>
    </div>
  );
}

function SessionRow({ s, venues, onChanged }: { s: BowlingSession; venues: string[]; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="bowl-session">
      <div>
        <div className="list-title">{fmtDay(s.played_on)}</div>
        <div className="muted">{s.venue ?? "No place"} · {s.scores.length} game{s.scores.length === 1 ? "" : "s"} · avg {s.average}</div>
        {!editing && <button type="button" className="btn" style={{ marginTop: 6 }} onClick={() => setEditing(true)}>Change date or place</button>}
      </div>
      <div className="chips">
        {s.ids.map((id, i) => <Chip key={id} id={id} score={s.scores[i]} rolls={s.rolls[i]} splits={s.splits[i]} onChanged={onChanged} />)}
      </div>
      {editing && <SessionEdit ids={s.ids} day={s.played_on} venue={s.venue} venues={venues} onClose={() => setEditing(false)} onChanged={onChanged} />}
    </div>
  );
}

function Chip({ id, score, rolls, splits, onChanged }: { id: number; score: number; rolls: number[] | null; splits: number[]; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(score));
  const [err, setErr] = useState("");
  if (editing && rolls) {
    return <FrameEditor id={id} rolls={rolls} splits={splits} onClose={() => setEditing(false)} onChanged={onChanged} />;
  }
  if (!editing)
    return (
      <button type="button" className="chip" title={rolls ? "Open the score card to fix it" : "Edit this score"} onClick={() => { setVal(String(score)); setErr(""); setEditing(true); }}>
        {score}
      </button>
    );
  const save = async () => {
    const n = Number(val);
    if (!Number.isInteger(n) || n < 0 || n > 300) return setErr("0 to 300");
    try { await bowling.editGame(id, { score: n }); setEditing(false); onChanged(); } catch (e) { setErr((e as Error).message); }
  };
  const del = async () => { try { await bowling.removeGame(id); onChanged(); } catch (e) { setErr((e as Error).message); } };
  return (
    <span className="chip-edit">
      <input
        autoFocus type="text" inputMode="numeric" aria-label="Score" value={val} onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(false); }}
      />
      <button type="button" className="btn" onClick={() => void save()}>Save</button>
      <button type="button" className="btn danger" onClick={() => void del()}>Delete</button>
      <button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
      {err && <span style={{ color: "var(--bad)" }}>{err}</span>}
    </span>
  );
}

export default function Bowling({ view }: { view: BowlingView }) {
  const [data, setData] = useState<BowlingData | null>(null);
  const [error, setError] = useState("");
  const load = () => bowling.get().then(setData).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  if (error) return <div className="banner error">Could not load bowling: {error}</div>;
  if (!data) return <p className="muted">Loading…</p>;

  const venues = data.venues.map((v) => v.venue).filter((v) => v !== "Unknown");
  const trend = delta(data.last10_average, data.previous10_average);

  return (
    <>
      <h1>
        {TITLES[view]} <span className="muted">/ {data.games} game{data.games === 1 ? "" : "s"} in {data.sessions} session{data.sessions === 1 ? "" : "s"}</span>
      </h1>

      {view === "overview" && (
        <>
          <AddSession venues={venues} onSaved={load} />
          {data.games === 0 ? (
            <p className="muted">Type your first scores above and the averages and trend show up here.</p>
          ) : (
            <>
              <section className="tiles">
                <div className="card">
                  <div className="tile-label">Average</div>
                  <div className="tile-value">{data.average}</div>
                  <div className="tile-note">across every game</div>
                </div>
                <div className="card">
                  <div className="tile-label">High game</div>
                  <div className="tile-value">{data.high}</div>
                  <div className="tile-note">{data.high_on && fmtDay(data.high_on)}</div>
                </div>
                <div className="card">
                  <div className="tile-label">Last 10 games</div>
                  <div className="tile-value">{data.last10_average}</div>
                  <div className="tile-note" style={{ color: trend === null ? undefined : trend < 0 ? "var(--bad)" : "var(--good)" }}>
                    {trend === null ? "not enough games to compare yet" : `${trend < 0 ? "▼" : "▲"} ${Math.abs(trend)} against the 10 before`}
                  </div>
                </div>
                <div className="card">
                  <div className="tile-label">Best 3-game series</div>
                  <div className="tile-value">{data.best_three ?? "–"}</div>
                  <div className="tile-note">{data.best_three_on ? fmtDay(data.best_three_on) : "needs a session of 3 or more"}</div>
                </div>
              </section>
              {data.detailed_games > 0 && (
                <section className="tiles">
                  <div className="card">
                    <div className="tile-label">Strikes</div>
                    <div className="tile-value">{data.strike_rate === null ? "–" : `${Math.round(data.strike_rate * 100)}%`}</div>
                    <div className="tile-note">of frames, from {data.detailed_games} frame-by-frame game{data.detailed_games === 1 ? "" : "s"}</div>
                  </div>
                  <div className="card">
                    <div className="tile-label">Spares made</div>
                    <div className="tile-value">{data.spare_rate === null ? "–" : `${Math.round(data.spare_rate * 100)}%`}</div>
                    <div className="tile-note">of the spares you had to shoot at</div>
                  </div>
                  <div className="card">
                    <div className="tile-label">First ball</div>
                    <div className="tile-value">{data.first_ball_average ?? "–"}</div>
                    <div className="tile-note">pins on an average first ball</div>
                  </div>
                  <div className="card">
                    <div className="tile-label">Splits</div>
                    <div className="tile-value">{data.splits === 0 ? "–" : `${data.splits_made} of ${data.splits}`}</div>
                    <div className="tile-note">{data.splits === 0 ? "mark a split while you enter a game" : "made into a spare"}</div>
                  </div>
                  <div className="card">
                    <div className="tile-label">Open frames</div>
                    <div className="tile-value">{data.open_frames}</div>
                    <div className="tile-note">neither a strike nor a spare</div>
                  </div>
                </section>
              )}
              <section className="grid">
                <div className="card">
                  <h2>Average by month</h2>
                  <TimeChart points={data.months.map((m) => ({ label: m.month, value: m.average }))} column="pins" line={true} />
                  <div className="tile-note">{data.months.length > 0 && `${monthLabel(data.months[data.months.length - 1].month)}: ${data.months[data.months.length - 1].games} games`}</div>
                </div>
                <div className="card">
                  <h2>Last {data.recent.length} games</h2>
                  <TimeChart points={data.recent.map((g, i) => ({ label: `game ${i + 1}`, value: g.score }))} column="pins" line={false} />
                </div>
              </section>
              {data.venues.length > 1 || (data.venues.length === 1 && data.venues[0].venue !== "Unknown") ? (
                <div className="card">
                  <h2>Where you bowl</h2>
                  {data.venues.map((v) => (
                    <div className="svc-row" key={v.venue}>
                      <div>
                        <div>{v.venue}</div>
                        <div className="muted">{v.games} games · high {v.high}</div>
                      </div>
                      <div className="mono">{v.average} avg</div>
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </>
      )}

      {view === "games" && (
        <div className="card">
          {data.session_list.length === 0 && <div className="muted">No games yet. Add a session on the Overview page.</div>}
          {data.session_list.map((s) => <SessionRow key={`${s.played_on}${s.venue}`} s={s} venues={venues} onChanged={load} />)}
        </div>
      )}
    </>
  );
}
