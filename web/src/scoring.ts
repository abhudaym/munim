// Ten-pin scoring from the pins on each ball. Same rules as backend/munim/scoring.py, which re-checks every game on save.

export type Frame = { rolls: number[]; total: number | null; marks: string[] };

function split(rolls: number[]): number[][] {
  const frames: number[][] = [];
  let i = 0;
  for (let f = 0; f < 9; f++) {
    if (i >= rolls.length) return frames;
    if (rolls[i] === 10) {
      frames.push([10]);
      i += 1;
    } else {
      const fr = rolls.slice(i, i + 2);
      frames.push(fr);
      i += fr.length;
    }
  }
  const t = rolls.slice(i);
  if (t.length) frames.push(t);
  return frames;
}

export function isComplete(rolls: number[]): boolean {
  const f = split(rolls);
  if (f.length < 10) return false;
  const t = f[9];
  return t.length === 3 || (t.length === 2 && t[0] + t[1] < 10);
}

/** Pins standing for the next ball; null once the game is over. */
export function standing(rolls: number[]): number | null {
  if (isComplete(rolls)) return null;
  const f = split(rolls);
  if (!f.length) return 10;
  const last = f[f.length - 1];
  if (f.length < 10) return last.length === 2 || last[0] === 10 ? 10 : 10 - last[0];
  if (last.length === 1) return last[0] === 10 ? 10 : 10 - last[0];
  return last[1] === 10 || last[0] + last[1] === 10 ? 10 : 10 - last[1];
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function scoreFrames(rolls: number[]): Frame[] {
  const out: Frame[] = [];
  let running: number | null = 0;
  let idx = 0;
  split(rolls).forEach((fr, n) => {
    let total: number | null = null;
    if (n === 9) total = isComplete(rolls) ? sum(fr) : null;
    else {
      const ahead = rolls.slice(idx + fr.length);
      if (fr[0] === 10) total = ahead.length >= 2 ? 10 + ahead[0] + ahead[1] : null;
      else if (fr.length === 2 && fr[0] + fr[1] === 10) total = ahead.length ? 10 + ahead[0] : null;
      else if (fr.length === 2) total = sum(fr);
    }
    running = running === null || total === null ? null : running + total;
    const marks = fr.map((ball, k) => {
      const before = standing(rolls.slice(0, idx + k)) ?? 10;
      return ball === 0 ? "–" : ball === before ? (before === 10 ? "X" : "/") : String(ball);
    });
    out.push({ rolls: fr, total: running, marks });
    idx += fr.length;
  });
  return out;
}

export const finalScore = (rolls: number[]): number | null => {
  if (!isComplete(rolls)) return null;
  return scoreFrames(rolls)[9].total;
};

/** The frame (1-10) the next ball belongs to, or null once the game is over. */
export function currentFrame(rolls: number[]): number | null {
  if (isComplete(rolls)) return null;
  const f = split(rolls);
  if (!f.length) return 1;
  const last = f[f.length - 1];
  const open = f.length === 10 || (last.length === 1 && last[0] < 10);
  return open ? f.length : f.length + 1;
}

/** Can this frame be marked as a split? Its first ball must have left pins standing with some down. */
export function canSplit(rolls: number[], frame: number): boolean {
  const fr = split(rolls)[frame - 1];
  return !!fr && fr[0] >= 1 && fr[0] <= 9;
}
