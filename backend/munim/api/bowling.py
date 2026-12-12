"""Bowling scores typed in after a session, with the averages and trend that make them worth keeping."""

from __future__ import annotations

from collections import defaultdict
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from munim.api.deps import get_session
from munim.db import BowlingGame
from munim.scoring import BadRolls, check_splits, frame_counts, game_score, split_results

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
    if data.get("score") is not None and game.rolls:
        raise HTTPException(422, "This game was typed frame by frame, so its score follows from the balls. Delete it and add it again to change it.")
    if data.get("score") is not None:
        game.score = data["score"]
    if data.get("played_on") is not None:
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
