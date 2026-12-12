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

router = APIRouter(prefix="/api/bowling")

MAX_SCORE = 300


class SessionIn(BaseModel):
    played_on: date
    scores: list[int] = Field(min_length=1, max_length=20)
    venue: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=200)


class GamePatch(BaseModel):
    score: int | None = Field(default=None, ge=0, le=MAX_SCORE)
    played_on: date | None = None
    venue: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=200)


def _avg(values: list[int]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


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
            "average": _avg([g.score for g in rows]),
            "series": sum(g.score for g in rows),
        }
        for (day, venue), rows in sessions.items()
    ]
    session_rows.sort(key=lambda s: s["played_on"], reverse=True)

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
    if any(s < 0 or s > MAX_SCORE for s in body.scores):
        raise HTTPException(422, f"A game is scored 0 to {MAX_SCORE}.")
    if body.played_on > date.today():
        raise HTTPException(422, "That date is in the future.")
    for score in body.scores:
        session.add(BowlingGame(played_on=body.played_on, score=score, venue=_clean(body.venue), note=_clean(body.note)))
    session.commit()
    return {"added": len(body.scores)}


@router.patch("/games/{game_id}")
def edit_game(game_id: int, body: GamePatch, session: Session = Depends(get_session)) -> dict:
    game = session.get(BowlingGame, game_id)
    if game is None:
        raise HTTPException(404, "No such game.")
    data = body.model_dump(exclude_unset=True)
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
