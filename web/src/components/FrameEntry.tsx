import { canSplit, currentFrame, finalScore, isComplete, scoreFrames, standing } from "../scoring";

export type Game = { rolls: number[]; splits: number[] };
export const emptyGame = (): Game => ({ rolls: [], splits: [] });

/** Ten boxes with the balls and the running total, like the card above the lane. A circled first ball is a split. */
export function Scorecard({ rolls, splits = [], onToggleSplit }: { rolls: number[]; splits?: number[]; onToggleSplit?: (frame: number) => void }) {
  const frames = scoreFrames(rolls);
  return (
    <div className="scorecard" role="table" aria-label="Score card">
      {Array.from({ length: 10 }, (_, i) => {
        const f = frames[i];
        const slots = i === 9 ? 3 : 2;
        const marks = f?.marks ?? [];
        const lane = i < 9 && marks[0] === "X" ? ["", "X"] : marks; // a strike sits in the right-hand box
        const isSplit = splits.includes(i + 1);
        const tappable = !!onToggleSplit && canSplit(rolls, i + 1);
        const body = (
          <>
            <div className="sc-n">{i + 1}</div>
            <div className="sc-balls">
              {Array.from({ length: slots }, (_, k) => (
                <span key={k} data-split={k === 0 && isSplit ? "true" : undefined}>
                  {lane[k] ?? ""}
                </span>
              ))}
            </div>
            <div className="sc-total">{f?.total ?? ""}</div>
          </>
        );
        return tappable ? (
          <button
            type="button" className="sc-frame sc-tap" data-last={i === 9} key={i} aria-pressed={isSplit}
            aria-label={`Frame ${i + 1}: ${isSplit ? "split, tap to clear" : "tap to mark as a split"}`}
            onClick={() => onToggleSplit(i + 1)}
          >
            {body}
          </button>
        ) : (
          <div className="sc-frame" data-last={i === 9} key={i} role="row">{body}</div>
        );
      })}
    </div>
  );
}

/** Games typed ball by ball. `games` holds every finished game; `current` is the one on the lane. */
export default function FrameEntry({
  games, current, onChange, single = false,
}: {
  games: Game[];
  current: Game;
  onChange: (games: Game[], current: Game) => void;
  /** Editing one game: no "Next game" button. */
  single?: boolean;
}) {
  const rolls = current.rolls;
  const pins = standing(rolls);
  const done = isComplete(rolls);
  const freshRack = pins === 10;
  const frame = currentFrame(rolls);
  // After a first ball that left pins up, the frame can be marked as a split.
  const lastFrame = rolls.length ? Math.max(1, scoreFrames(rolls).length) : null;
  const splitFrame = !done && pins !== null && pins < 10 && lastFrame && canSplit(rolls, lastFrame) && frame === lastFrame ? lastFrame : null;

  const set = (next: Game) => onChange(games, next);
  const ball = (n: number) => set({ ...current, rolls: [...rolls, n] });
  const toggle = (f: number) =>
    set({ ...current, splits: current.splits.includes(f) ? current.splits.filter((x) => x !== f) : [...current.splits, f].sort((a, b) => a - b) });
  const undo = () => {
    const drop = (g: Game): Game => {
      const r = g.rolls.slice(0, -1);
      const frames = scoreFrames(r).length;
      return { rolls: r, splits: g.splits.filter((f) => f <= frames && canSplit(r, f)) }; // a split can't outlive its first ball
    };
    if (rolls.length) set(drop(current));
    else if (games.length) onChange(games.slice(0, -1), drop(games[games.length - 1]));
  };
  const label = (n: number) => (pins === null ? String(n) : n === pins ? (freshRack ? "X" : "/") : n === 0 ? "–" : String(n));

  return (
    <div className="frame-entry">
      {games.length > 0 && (
        <div className="muted" aria-live="polite">
          {games.map((g, i) => `Game ${i + 1}: ${finalScore(g.rolls)}`).join("  ·  ")}
        </div>
      )}
      <div className="muted">Game {games.length + 1}{done ? ` finished: ${finalScore(rolls)}` : ""}</div>
      <Scorecard rolls={rolls} splits={current.splits} onToggleSplit={toggle} />
      {!done ? (
        <>
          <div className="keypad" role="group" aria-label="Pins knocked down">
            {Array.from({ length: 11 }, (_, n) => (
              <button key={n} type="button" className="key" disabled={pins === null || n > pins} onClick={() => ball(n)}
                aria-label={n === pins ? (freshRack ? "Strike, 10 pins" : `Spare, ${n} pins`) : `${n} pins`}>
                {label(n)}
              </button>
            ))}
            <button
              type="button" className="key key-split" disabled={splitFrame === null}
              aria-pressed={splitFrame !== null && current.splits.includes(splitFrame)}
              aria-label={splitFrame !== null && current.splits.includes(splitFrame) ? "Split marked, tap to clear" : "Mark this frame as a split"}
              onClick={() => splitFrame !== null && toggle(splitFrame)}
            >
              <span className="split-ring" aria-hidden="true" />
            </button>
          </div>
          <div className="muted">The circled key marks the last ball as a split. You can also tap a frame on the card.</div>
        </>
      ) : single ? null : (
        <button type="button" className="btn" onClick={() => onChange([...games, current], emptyGame())}>Next game</button>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={undo} disabled={!rolls.length && !games.length}>Undo last ball</button>
      </div>
    </div>
  );
}
