"""Ten-pin scoring from the pins knocked down on each ball. The browser has the same rules in web/src/scoring.ts."""

from __future__ import annotations

from dataclasses import dataclass


class BadRolls(ValueError):
    pass


@dataclass
class Frame:
    rolls: list[int]
    total: int | None  # running total after this frame, None while a bonus ball is still to come


def _split(rolls: list[int]) -> list[list[int]]:
    """Cut the balls into frames, checking every ball is possible. The 10th frame may be unfinished."""
    for r in rolls:
        if not isinstance(r, int) or r < 0 or r > 10:
            raise BadRolls("A ball knocks down 0 to 10 pins.")
    frames: list[list[int]] = []
    i = 0
    for f in range(9):
        if i >= len(rolls):
            return frames
        if rolls[i] == 10:
            frames.append([10])
            i += 1
        else:
            frame = rolls[i : i + 2]
            if len(frame) == 2 and sum(frame) > 10:
                raise BadRolls(f"Frame {f + 1} knocks down more than 10 pins.")
            frames.append(frame)
            i += len(frame)
    t = rolls[i:]
    if len(t) > 3:
        raise BadRolls("Too many balls for one game.")
    if len(t) >= 2 and t[0] < 10 and t[0] + t[1] > 10:
        raise BadRolls("Frame 10 knocks down more than 10 pins.")
    if len(t) == 3:
        if t[0] < 10 and t[0] + t[1] != 10:
            raise BadRolls("There is no third ball in frame 10 without a strike or spare.")
        if t[0] == 10 and t[1] < 10 and t[1] + t[2] > 10:
            raise BadRolls("Frame 10 knocks down more than 10 pins.")
    if t:
        frames.append(t)
    return frames


def is_complete(rolls: list[int]) -> bool:
    frames = _split(rolls)
    if len(frames) < 10:
        return False
    t = frames[9]
    return len(t) == 3 or (len(t) == 2 and t[0] + t[1] < 10)


def standing(rolls: list[int]) -> int | None:
    """Pins up for the next ball, or None when the game is over."""
    if is_complete(rolls):
        return None
    frames = _split(rolls)
    if not frames or (len(frames) < 10 and (len(frames[-1]) == 2 or frames[-1] == [10])):
        return 10
    last = frames[-1]
    if len(frames) < 10:
        return 10 - last[0]  # second ball of an open frame
    if len(last) == 1:
        return 10 if last[0] == 10 else 10 - last[0]
    # second ball done in frame 10 and a third is owed
    return 10 if last[1] == 10 or last[0] + last[1] == 10 else 10 - last[1]


def score_frames(rolls: list[int]) -> list[Frame]:
    frames = _split(rolls)
    out: list[Frame] = []
    running: int | None = 0
    idx = 0
    for n, frame in enumerate(frames):
        total: int | None = None
        if n == 9:
            total = sum(frame) if is_complete(rolls) else None
        else:
            ahead = rolls[idx + len(frame) :]
            if frame == [10]:
                total = 10 + sum(ahead[:2]) if len(ahead) >= 2 else None
            elif len(frame) == 2 and sum(frame) == 10:
                total = 10 + ahead[0] if ahead else None
            elif len(frame) == 2:
                total = sum(frame)
        running = None if running is None or total is None else running + total
        out.append(Frame(rolls=frame, total=running))
        idx += len(frame)
    return out


def game_score(rolls: list[int]) -> int:
    """The final score of a finished game. Raises BadRolls if the balls don't make one."""
    if not is_complete(rolls):
        raise BadRolls("That game isn't finished: a game is ten frames.")
    last = score_frames(rolls)[-1].total
    assert last is not None
    return last


def frame_counts(rolls: list[int]) -> dict[str, int]:
    """Strikes, spares and open frames, and the pins on each first ball, for the stats."""
    strikes = spares = opens = first_pins = first_balls = 0
    for frame in _split(rolls):
        first_balls += 1
        first_pins += frame[0]
        if frame[0] == 10:
            strikes += 1
        elif len(frame) >= 2:
            if frame[0] + frame[1] == 10:
                spares += 1
            else:
                opens += 1
    return {"strikes": strikes, "spares": spares, "opens": opens, "first_pins": first_pins, "first_balls": first_balls}


def check_splits(rolls: list[int], splits: list[int]) -> list[int]:
    """Frames (1-10) marked as a split. Only a first ball that left pins standing and some down can leave one."""
    frames = _split(rolls)
    out: list[int] = []
    for n in sorted(set(splits)):
        if n < 1 or n > len(frames):
            raise BadRolls(f"There is no frame {n} to mark as a split.")
        if not 1 <= frames[n - 1][0] <= 9:
            raise BadRolls(f"Frame {n} can't be a split: its first ball was a strike or a gutter ball.")
        out.append(n)
    return out


def split_results(rolls: list[int], splits: list[int]) -> tuple[int, int]:
    """(splits, splits converted to a spare). A split is converted when the second ball finished the rack."""
    frames = _split(rolls)
    converted = sum(1 for n in splits if len(frames[n - 1]) >= 2 and frames[n - 1][0] + frames[n - 1][1] == 10)
    return len(splits), converted


def per_frame(rolls: list[int]) -> list[tuple[int, int | None]]:
    """(first ball, second ball or None) for each frame, in order. A strike frame has no second ball."""
    return [(f[0], f[1] if len(f) > 1 and f[0] < 10 else None) for f in _split(rolls)]


def strike_flags(rolls: list[int]) -> list[bool]:
    """For every ball thrown at a full rack, in order: was it a strike? Used for streaks."""
    flags: list[bool] = []
    for n, frame in enumerate(_split(rolls)):
        if n < 9:
            flags.append(frame[0] == 10)
            continue
        t = frame
        flags.append(t[0] == 10)
        if len(t) > 1 and t[0] == 10:  # a ball after a strike is at a fresh rack
            flags.append(t[1] == 10)
        if len(t) > 2 and ((t[0] == 10 and t[1] == 10) or (t[0] < 10 and t[0] + t[1] == 10)):
            flags.append(t[2] == 10)
    return flags
