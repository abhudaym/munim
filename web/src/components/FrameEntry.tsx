import { finalScore, isComplete, scoreFrames, standing } from "../scoring";

/** Ten boxes with the balls and the running total, like the card above the lane. */
export function Scorecard({ rolls }: { rolls: number[] }) {
  const frames = scoreFrames(rolls);
  return (
    <div className="scorecard" role="table" aria-label="Score card">
      {Array.from({ length: 10 }, (_, i) => {
        const f = frames[i];
        const slots = i === 9 ? 3 : 2;
        const marks = f?.marks ?? [];
        const lane = i < 9 && marks[0] === "X" ? ["", "X"] : marks; // a strike sits in the right-hand box
        return (
          <div className="sc-frame" data-last={i === 9} key={i} role="row">
            <div className="sc-n">{i + 1}</div>
            <div className="sc-balls">
              {Array.from({ length: slots }, (_, k) => (
                <span key={k}>{lane[k] ?? ""}</span>
              ))}
            </div>
            <div className="sc-total">{f?.total ?? ""}</div>
          </div>
        );
      })}
    </div>
  );
}

/** Games typed ball by ball. `games` holds every finished game; `current` is the one on the lane. */
export default function FrameEntry({
  games, current, onChange,
}: {
  games: number[][];
  current: number[];
  onChange: (games: number[][], current: number[]) => void;
}) {
  const pins = standing(current);
  const done = isComplete(current);
  const freshRack = pins === 10;

  const ball = (n: number) => onChange(games, [...current, n]);
  const undo = () => {
    if (current.length) onChange(games, current.slice(0, -1));
    else if (games.length) onChange(games.slice(0, -1), games[games.length - 1].slice(0, -1)); // reopen the last game
  };
  const label = (n: number) => (pins === null ? String(n) : n === pins ? (freshRack ? "X" : "/") : n === 0 ? "–" : String(n));

  return (
    <div className="frame-entry">
      {games.length > 0 && (
        <div className="muted" aria-live="polite">
          {games.map((g, i) => `Game ${i + 1}: ${finalScore(g)}`).join("  ·  ")}
        </div>
      )}
      <div className="muted">Game {games.length + 1}{done ? ` finished: ${finalScore(current)}` : ""}</div>
      <Scorecard rolls={current} />
      {!done ? (
        <div className="keypad" role="group" aria-label="Pins knocked down">
          {Array.from({ length: 11 }, (_, n) => (
            <button key={n} type="button" className="key" disabled={pins === null || n > pins} onClick={() => ball(n)}
              aria-label={n === pins ? (freshRack ? "Strike, 10 pins" : `Spare, ${n} pins`) : `${n} pins`}>
              {label(n)}
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => onChange([...games, current], [])}>Next game</button>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={undo} disabled={!current.length && !games.length}>Undo last ball</button>
      </div>
    </div>
  );
}
