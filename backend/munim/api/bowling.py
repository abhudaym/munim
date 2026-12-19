"""Bowling scores typed in after a session, with the averages and trend that make them worth keeping."""

from __future__ import annotations

import statistics
from collections import defaultdict
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from munim.api.deps import get_session
from munim.db import BowlingGame
from munim.scoring import BadRolls, check_splits, frame_counts, game_score, per_frame, split_results, strike_flags

router = APIRouter(prefix="/api/bowling")

MAX_SCORE = 300


class SessionIn(BaseModel):
    played_on: date
    scores: list[int] = Field(default_factory=list, max_length=20)  # final scores typed in directly
    games: list[list[int]] = Field(default_factory=list, max_length=20)  # or the pins on every ball, frame by frame
    splits: list[list[int]] = Field(default_factory=list, max_length=20)  # per game in `games`: frames that left a split
    venue: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=200)


class GamePatch(BaseModel):
    score: int | None = Field(default=None, ge=0, le=MAX_SCORE)
    played_on: date | None = None
    venue: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=200)
    rolls: list[int] | None = None  # retyped balls: the score is worked out again from these
    splits: list[int] | None = None


def _avg(values: list[int]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


def _rolls(game: BowlingGame) -> list[int] | None:
    return [int(x) for x in game.rolls.split(",")] if game.rolls else None


def _splits(game: BowlingGame) -> list[int]:
    return [int(x) for x in game.splits.split(",")] if game.splits else []


def _clean(text: str | None) -> str | None:
    text = (text or "").strip()
    return text or None


def bowling_stats(games: list[BowlingGame]) -> dict:
    """Everything the page shows, from the games in date order (oldest first)."""
    ordered = sorted(games, key=lambda g: (g.played_on, g.id))
    scores = [g.score for g in ordered]
    last10, before10 = scores[-10:], scores[-20:-10]

    months: dict[str, list[int]] = defaultdict(list)
    venues: dict[str, list[int]] = defaultdict(list)
    sessions: dict[tuple[date, str | None], list[BowlingGame]] = defaultdict(list)
    for g in ordered:
        months[g.played_on.strftime("%Y-%m")].append(g.score)
        venues[g.venue or "Unknown"].append(g.score)
        sessions[(g.played_on, g.venue)].append(g)

    session_rows = [
        {
            "played_on": day,
            "venue": venue,
            "scores": [g.score for g in rows],
            "ids": [g.id for g in rows],
            "rolls": [_rolls(g) for g in rows],
            "splits": [_splits(g) for g in rows],
            "average": _avg([g.score for g in rows]),
            "series": sum(g.score for g in rows),
        }
        for (day, venue), rows in sessions.items()
    ]
    session_rows.sort(key=lambda s: s["played_on"], reverse=True)

    counts = {"strikes": 0, "spares": 0, "opens": 0, "first_pins": 0, "first_balls": 0}
    detailed = split_total = split_made = 0
    for g in ordered:
        if g.rolls:
            detailed += 1
            n, made = split_results(_rolls(g) or [], _splits(g))
            split_total += n
            split_made += made
            for k, v in frame_counts(_rolls(g) or []).items():
                counts[k] += v
    chances = counts["spares"] + counts["opens"]
    best = max(ordered, key=lambda g: (g.score, g.played_on), default=None)
    three = [s for s in session_rows if len(s["scores"]) >= 3]
    best_three = max(three, key=lambda s: sum(sorted(s["scores"], reverse=True)[:3]), default=None)
    return {
        "games": len(ordered),
        "sessions": len(session_rows),
        "average": _avg(scores),
        "high": best.score if best else None,
        "high_on": best.played_on if best else None,
        "last10_average": _avg(last10),
        "previous10_average": _avg(before10),
        "detailed_games": detailed,
        "strike_rate": round(counts["strikes"] / counts["first_balls"], 3) if counts["first_balls"] else None,
        "spare_rate": round(counts["spares"] / chances, 3) if chances else None,
        "first_ball_average": round(counts["first_pins"] / counts["first_balls"], 1) if counts["first_balls"] else None,
        "open_frames": counts["opens"],
        "splits": split_total,
        "splits_made": split_made,
        "best_three": sum(sorted(best_three["scores"], reverse=True)[:3]) if best_three else None,
        "best_three_on": best_three["played_on"] if best_three else None,
        "months": [
            {"month": m, "games": len(v), "average": _avg(v), "high": max(v)} for m, v in sorted(months.items())
        ],
        "venues": sorted(
            ({"venue": v, "games": len(s), "average": _avg(s), "high": max(s)} for v, s in venues.items()),
            key=lambda r: -r["games"],
        ),
        "recent": [{"played_on": g.played_on, "score": g.score} for g in ordered[-30:]],
        "session_list": session_rows,
    }


WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MIN_SAMPLE = 10  # games in a group before it is called out; fewer than this is mostly luck
MIN_GAP = 5  # pins an average has to differ by before it is worth a sentence


def _rate(n: int, d: int) -> float | None:
    return round(n / d, 3) if d else None


def _longest(flags: list[bool]) -> tuple[int, int]:
    """(longest run of strikes, number of 3-in-a-rows) in one game's full-rack balls."""
    best = run = turkeys = 0
    for f in flags:
        run = run + 1 if f else 0
        best = max(best, run)
        if f and run % 3 == 0:
            turkeys += 1
    return best, turkeys


def _frame_block(games: list[BowlingGame]) -> dict:
    """Strike, spare and first-ball figures from the games that were typed frame by frame."""
    strikes = spares = opens = first_pins = first_balls = 0
    per = [{"frame": i + 1, "strikes": 0, "spares": 0, "opens": 0, "first_pins": 0, "n": 0} for i in range(10)]
    streak = turkeys = 0
    for g in games:
        rolls = _rolls(g)
        if not rolls:
            continue
        for i, (first, second) in enumerate(per_frame(rolls)):
            row = per[i]
            row["n"] += 1
            row["first_pins"] += first
            first_balls += 1
            first_pins += first
            if first == 10:
                strikes += 1
                row["strikes"] += 1
            elif second is not None:
                if first + second == 10:
                    spares += 1
                    row["spares"] += 1
                else:
                    opens += 1
                    row["opens"] += 1
        best, t = _longest(strike_flags(rolls))
        streak = max(streak, best)
        turkeys += t
    return {
        "games": sum(1 for g in games if g.rolls),
        "strike_rate": _rate(strikes, first_balls),
        "spare_rate": _rate(spares, spares + opens),
        "first_ball_average": round(first_pins / first_balls, 1) if first_balls else None,
        "open_per_game": round(opens / max(1, sum(1 for g in games if g.rolls)), 2) if first_balls else None,
        "longest_strike_streak": streak,
        "turkeys": turkeys,
        "by_frame": [
            {
                "frame": r["frame"],
                "games": r["n"],
                "strike_rate": _rate(r["strikes"], r["n"]),
                "spare_rate": _rate(r["spares"], r["spares"] + r["opens"]),
                "first_ball_average": round(r["first_pins"] / r["n"], 1) if r["n"] else None,
            }
            for r in per
        ],
    }


def bowling_analytics(games: list[BowlingGame]) -> dict:
    ordered = sorted(games, key=lambda g: (g.played_on, g.id))
    scores = [g.score for g in ordered]
    out: dict = {"games": len(ordered)}
    if not ordered:
        return out

    # progress: a rolling average over the last 10 games, plus the plain run of scores
    out["rolling"] = [
        {"n": i + 1, "played_on": ordered[i].played_on, "average": round(sum(scores[i - 9 : i + 1]) / 10, 1)}
        for i in range(9, len(ordered))
    ][-80:]

    # how scores are spread
    lo = (min(scores) // 20) * 20
    hi = (max(scores) // 20) * 20
    if hi == 300:
        hi = 280  # a perfect game sits with the 280s
    out["distribution"] = [
        {"label": f"{b}-{min(b + 20, 300) - (1 if b < 280 else 0)}", "from": b, "games": sum(1 for s in scores if b <= s < b + 20 or (b == 280 and s == 300))}
        for b in range(lo, hi + 1, 20)
    ]
    out["milestones"] = {
        "p150": sum(1 for s in scores if s >= 150),
        "p200": sum(1 for s in scores if s >= 200),
        "p250": sum(1 for s in scores if s >= 250),
        "perfect": sum(1 for s in scores if s == 300),
    }
    out["median"] = statistics.median(scores)
    out["spread"] = round(statistics.pstdev(scores), 1) if len(scores) > 1 else None

    # by place
    venues: dict[str, list[BowlingGame]] = defaultdict(list)
    for g in ordered:
        venues[g.venue or "Unknown"].append(g)
    out["by_venue"] = sorted(
        (
            {
                "venue": v,
                "games": len(gs),
                "sessions": len({g.played_on for g in gs}),
                "average": _avg([g.score for g in gs]),
                "last10_average": _avg([g.score for g in gs][-10:]),
                "high": max(g.score for g in gs),
                "spread": round(statistics.pstdev([g.score for g in gs]), 1) if len(gs) > 1 else None,
                **{k: x for k, x in _frame_block(gs).items() if k in ("strike_rate", "spare_rate", "first_ball_average")},
                "detailed_games": sum(1 for g in gs if g.rolls),
            }
            for v, gs in venues.items()
        ),
        key=lambda r: -r["games"],
    )

    # by day of the week
    days: dict[int, list[int]] = defaultdict(list)
    for g in ordered:
        days[g.played_on.weekday()].append(g.score)
    out["by_weekday"] = [
        {"day": WEEKDAYS[i], "games": len(days[i]), "average": _avg(days[i]), "high": max(days[i])} for i in range(7) if days.get(i)
    ]

    # by how far into the session: does game 1 differ from game 4?
    nth: dict[int, list[int]] = defaultdict(list)
    seen: dict[tuple[date, str | None], int] = defaultdict(int)
    for g in ordered:
        key = (g.played_on, g.venue)
        seen[key] += 1
        nth[min(seen[key], 5)].append(g.score)
    out["by_game_number"] = [
        {"n": n, "label": f"Game {n}" if n < 5 else "Game 5+", "games": len(v), "average": _avg(v)} for n, v in sorted(nth.items())
    ]

    # recent form against the stretch before it
    latest = ordered[-1].played_on
    recent = [g.score for g in ordered if (latest - g.played_on).days < 30]
    before = [g.score for g in ordered if 30 <= (latest - g.played_on).days < 60]
    out["form"] = {"last30_average": _avg(recent), "last30_games": len(recent), "previous30_average": _avg(before), "previous30_games": len(before)}

    out["frames"] = _frame_block(ordered)
    out["splits"] = dict(zip(("splits", "made"), (lambda r: (r[0], r[1]))(_split_totals(ordered))))
    out["highlights"] = _highlights(out)
    return out


def _split_totals(games: list[BowlingGame]) -> tuple[int, int]:
    total = made = 0
    for g in games:
        if g.rolls:
            n, m = split_results(_rolls(g) or [], _splits(g))
            total += n
            made += m
    return total, made


def _highlights(a: dict) -> list[str]:
    """A few plain sentences, only where there are enough games to say anything."""
    notes: list[str] = []
    venues = [v for v in a["by_venue"] if v["games"] >= MIN_SAMPLE and v["venue"] != "Unknown"]
    if len(venues) >= 2:
        best, worst = max(venues, key=lambda v: v["average"]), min(venues, key=lambda v: v["average"])
        if best["average"] - worst["average"] >= MIN_GAP:
            notes.append(
                f"You average {best['average']} at {best['venue']} against {worst['average']} at {worst['venue']} "
                f"({best['games']} and {worst['games']} games)."
            )
    days = [d for d in a["by_weekday"] if d["games"] >= MIN_SAMPLE]
    if len(days) >= 2:
        best = max(days, key=lambda d: d["average"])
        if best["average"] - min(d["average"] for d in days) >= MIN_GAP:
            notes.append(f"{best['day']} is your best day: {best['average']} over {best['games']} games.")
    nums = [n for n in a["by_game_number"] if n["games"] >= MIN_SAMPLE]
    if len(nums) >= 2:
        first, best = nums[0], max(nums, key=lambda n: n["average"])
        if best["n"] != first["n"] and best["average"] - first["average"] >= MIN_GAP:
            notes.append(f"You warm up: {best['label'].lower()} averages {best['average']}, game 1 averages {first['average']}.")
        worst = min(nums, key=lambda n: n["average"])
        if worst["n"] != first["n"] and first["average"] - worst["average"] >= MIN_GAP:
            notes.append(f"You fade: {worst['label'].lower()} averages {worst['average']} against {first['average']} in game 1.")
    f = a["form"]
    if f["last30_games"] >= MIN_SAMPLE and f["previous30_games"] >= MIN_SAMPLE:
        d = round(f["last30_average"] - f["previous30_average"], 1)
        notes.append(f"Last 30 days: {f['last30_average']}, {'up' if d >= 0 else 'down'} {abs(d)} on the 30 days before.")
    fr = a["frames"]
    if fr["games"] >= MIN_SAMPLE:
        rated = [r for r in fr["by_frame"] if r["games"] >= MIN_SAMPLE and r["strike_rate"] is not None]
        if rated:
            top = max(rated, key=lambda r: r["strike_rate"])
            low = min(rated, key=lambda r: r["strike_rate"])
            if top["strike_rate"] - low["strike_rate"] >= 0.15:
                notes.append(f"Strikes come most in frame {top['frame']} ({round(top['strike_rate'] * 100)}%) and least in frame {low['frame']} ({round(low['strike_rate'] * 100)}%).")
    return notes


@router.get("/analytics")
def analytics(session: Session = Depends(get_session)) -> dict:
    return bowling_analytics(list(session.scalars(select(BowlingGame))))


@router.get("")
def overview(session: Session = Depends(get_session)) -> dict:
    return bowling_stats(list(session.scalars(select(BowlingGame))))


@router.post("/sessions", status_code=201)
def add_session(body: SessionIn, session: Session = Depends(get_session)) -> dict:
    if not body.scores and not body.games:
        raise HTTPException(422, "Add at least one game.")
    if body.played_on > date.today():
        raise HTTPException(422, "That date is in the future.")
    if len(body.splits) > len(body.games):
        raise HTTPException(422, "More split lists than games.")
    new: list[tuple[int, str | None, str | None]] = []
    for score in body.scores:
        if score < 0 or score > MAX_SCORE:
            raise HTTPException(422, f"A game is scored 0 to {MAX_SCORE}.")
        new.append((score, None, None))
    for n, rolls in enumerate(body.games, 1):
        try:
            marked = check_splits(rolls, body.splits[n - 1] if n <= len(body.splits) else [])
            new.append((game_score(rolls), ",".join(str(r) for r in rolls), ",".join(str(m) for m in marked) or None))
        except BadRolls as e:
            raise HTTPException(422, f"Game {n}: {e}") from None
    for score, rolls, marked in new:
        session.add(
            BowlingGame(played_on=body.played_on, score=score, rolls=rolls, splits=marked, venue=_clean(body.venue), note=_clean(body.note))
        )
    session.commit()
    return {"added": len(new)}


@router.patch("/games/{game_id}")
def edit_game(game_id: int, body: GamePatch, session: Session = Depends(get_session)) -> dict:
    game = session.get(BowlingGame, game_id)
    if game is None:
        raise HTTPException(404, "No such game.")
    data = body.model_dump(exclude_unset=True)
    if data.get("rolls") is not None:
        try:
            marked = check_splits(data["rolls"], data.get("splits") or [])
            score = game_score(data["rolls"])
        except BadRolls as e:
            raise HTTPException(422, str(e)) from None
        game.rolls = ",".join(str(r) for r in data["rolls"])
        game.splits = ",".join(str(m) for m in marked) or None
        game.score = score
    elif "splits" in data and game.rolls:
        rolls = [int(r) for r in game.rolls.split(",")]
        try:
            marked = check_splits(rolls, data["splits"] or [])
        except BadRolls as e:
            raise HTTPException(422, str(e)) from None
        game.splits = ",".join(str(m) for m in marked) or None
    if data.get("score") is not None and game.rolls:
        raise HTTPException(422, "This game was typed frame by frame, so its score follows from the balls. Delete it and add it again to change it.")
    if data.get("score") is not None:
        game.score = data["score"]
    if data.get("played_on") is not None:
        if data["played_on"] > date.today():
            raise HTTPException(422, "That date is in the future.")
        game.played_on = data["played_on"]
    if "venue" in data:
        game.venue = _clean(data["venue"])
    if "note" in data:
        game.note = _clean(data["note"])
    session.commit()
    return {"id": game.id, "score": game.score}


@router.delete("/games/{game_id}", status_code=204)
def delete_game(game_id: int, session: Session = Depends(get_session)) -> None:
    game = session.get(BowlingGame, game_id)
    if game is None:
        raise HTTPException(404, "No such game.")
    session.delete(game)
    session.commit()
