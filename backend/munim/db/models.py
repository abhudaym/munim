from __future__ import annotations

from datetime import UTC, date, datetime

from sqlalchemy import Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

KINDS = ("expense", "income", "transfer")


class Base(DeclarativeBase):
    pass


def utcnow() -> datetime:
    """Naive UTC, to match how SQLite stores datetimes."""
    return datetime.now(UTC).replace(tzinfo=None)


class Import(Base):
    """One committed upload. The raw file is archived under data/raw/."""

    __tablename__ = "imports"

    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    range_start: Mapped[datetime | None] = mapped_column(DateTime)
    range_end: Mapped[datetime | None] = mapped_column(DateTime)
    imported_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    rows_in_file: Mapped[int] = mapped_column(Integer, default=0)
    n_new: Mapped[int] = mapped_column(Integer, default=0)
    n_updated: Mapped[int] = mapped_column(Integer, default=0)
    n_deleted: Mapped[int] = mapped_column(Integer, default=0)
    n_unchanged: Mapped[int] = mapped_column(Integer, default=0)


class Question(Base):
    """Every question asked, the SQL it produced, and how it went. Never holds result rows."""

    __tablename__ = "questions"

    id: Mapped[int] = mapped_column(primary_key=True)
    asked_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    question: Mapped[str] = mapped_column(Text)
    sql: Mapped[str | None] = mapped_column(Text)
    row_count: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=1)
    model: Mapped[str | None] = mapped_column(String(100))


class CategoryMap(Base):
    """Raw category as exported (emoji and all) -> clean name and an optional kind override."""

    __tablename__ = "category_map"

    raw_category: Mapped[str] = mapped_column(String(100), primary_key=True)
    category: Mapped[str] = mapped_column(String(100))
    # None means: follow the row's own direction (income or expense).
    kind: Mapped[str | None] = mapped_column(String(10))


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint("txn_ts", "dup_seq", name="uq_txn_ts_seq"),
        Index("ix_txn_category", "category"),
        Index("ix_txn_subcategory", "subcategory"),
        Index("ix_txn_merchant", "merchant"),
        Index("ix_txn_raw_category", "raw_category"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Millisecond timestamp from Money Manager. Identifies an entry across exports.
    txn_ts: Mapped[datetime] = mapped_column(DateTime)
    # 0 for almost every row; separates entries that share a timestamp.
    dup_seq: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(String(10))  # expense | income | transfer
    direction: Mapped[str] = mapped_column(String(10))  # as exported: expense | income
    amount: Mapped[float] = mapped_column(Float)
    category: Mapped[str] = mapped_column(String(100))
    raw_category: Mapped[str] = mapped_column(String(100))
    subcategory: Mapped[str | None] = mapped_column(String(50))
    merchant: Mapped[str | None] = mapped_column(String(200))
    note_raw: Mapped[str | None] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    # Read out of the description at import ("15983 kms"); NULL when there is none.
    odometer_km: Mapped[int | None] = mapped_column(Integer)
    content_hash: Mapped[str] = mapped_column(String(40))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)
    first_import_id: Mapped[int] = mapped_column(ForeignKey("imports.id"))
    last_import_id: Mapped[int] = mapped_column(ForeignKey("imports.id"))


class DashboardTile(Base):
    """A pinned question. Holds the query (with date placeholders when rolling), never the numbers."""

    __tablename__ = "dashboard_tiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    title: Mapped[str] = mapped_column(String(120))
    question: Mapped[str] = mapped_column(Text)
    sql: Mapped[str] = mapped_column(Text)
    chart: Mapped[str] = mapped_column(String(20))
    position: Mapped[int] = mapped_column(Integer, default=0)


ACCOUNT_TYPES = ("cash", "equity", "mutual_fund", "debt", "other")


class Account(Base):
    """Somewhere money sits: a bank account, a broker, a fund house, PF. Typed by what it holds."""

    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    type: Mapped[str] = mapped_column(String(20))  # one of ACCOUNT_TYPES
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)


class Snapshot(Base):
    """What an account was worth on a day, typed in by hand. One per account per day."""

    __tablename__ = "snapshots"
    __table_args__ = (UniqueConstraint("account_id", "as_of", name="uq_snapshot_day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    as_of: Mapped[date] = mapped_column(Date)
    value: Mapped[float] = mapped_column(Float)  # current worth
    invested: Mapped[float | None] = mapped_column(Float)  # amount put in, when known
    note: Mapped[str | None] = mapped_column(String(200))


class Card(Base):
    """A credit card, tracked by hand: which day its bill is generated and how long you have to pay it."""

    __tablename__ = "cards"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    statement_day: Mapped[int] = mapped_column(Integer)  # day of month the bill is generated, 1-31
    due_days: Mapped[int | None] = mapped_column(Integer)  # days from statement to due date, when it is fixed
    color: Mapped[str | None] = mapped_column(String(7))  # face colour, #rrggbb
    last4: Mapped[str | None] = mapped_column(String(4))  # last four digits, for telling cards apart
    image: Mapped[str | None] = mapped_column(String(100))  # file under data/cards/, your own picture of the card
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)


class Bill(Base):
    """One generated statement for a card. The amount is what the bill said, typed in."""

    __tablename__ = "bills"
    __table_args__ = (UniqueConstraint("card_id", "statement_date", name="uq_bill_statement"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    card_id: Mapped[int] = mapped_column(ForeignKey("cards.id", ondelete="CASCADE"), index=True)
    statement_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[float] = mapped_column(Float)  # total amount due
    min_due: Mapped[float | None] = mapped_column(Float)
    due_date: Mapped[date | None] = mapped_column(Date)
    paid_on: Mapped[date | None] = mapped_column(Date)


class BowlingGame(Base):
    """One game of bowling. Scores are typed in (or imported later); a session is the games on one day at one place."""

    __tablename__ = "bowling_games"

    id: Mapped[int] = mapped_column(primary_key=True)
    played_on: Mapped[date] = mapped_column(Date, index=True)
    score: Mapped[int] = mapped_column(Integer)  # 0-300
    venue: Mapped[str | None] = mapped_column(String(100))
    note: Mapped[str | None] = mapped_column(String(200))
    splits: Mapped[str | None] = mapped_column(String(30))  # frames whose first ball left a split, "3,7"
    rolls: Mapped[str | None] = mapped_column(String(60))  # pins per ball, "10,7,3,...", when typed frame by frame
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Place(Base):
    """A spot on the map: a mall, a town, a trailhead. Visits and photos hang off it."""

    __tablename__ = "places"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    area: Mapped[str | None] = mapped_column(String(160))  # "Gurgaon, Haryana", for display
    kind: Mapped[str | None] = mapped_column(String(30))  # Mall, Food, Trip, City... free text
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("places.id"), index=True)  # the city this place sits in
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Visit(Base):
    """One time at a place. A place can have many."""

    __tablename__ = "place_visits"

    id: Mapped[int] = mapped_column(primary_key=True)
    place_id: Mapped[int] = mapped_column(ForeignKey("places.id"), index=True)
    visited_on: Mapped[date] = mapped_column(Date, index=True)
    ended_on: Mapped[date | None] = mapped_column(Date)  # for a trip over several days
    title: Mapped[str | None] = mapped_column(String(120))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PlacePhoto(Base):
    """A photo from a visit. The files (a ~2000px copy and a thumbnail) live under data/places/."""

    __tablename__ = "place_photos"

    id: Mapped[int] = mapped_column(primary_key=True)
    visit_id: Mapped[int] = mapped_column(ForeignKey("place_visits.id"), index=True)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    taken_at: Mapped[datetime | None] = mapped_column(DateTime)
    lat: Mapped[float | None] = mapped_column(Float)  # where the camera says it was
    lng: Mapped[float | None] = mapped_column(Float)
    sha: Mapped[str | None] = mapped_column(String(64), index=True)  # of the original file, so the same photo is not added twice
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class InboxPhoto(Base):
    """A photo that arrived (from the inbox folder, a zip or an upload) and is waiting to be put on a place."""

    __tablename__ = "place_inbox"

    id: Mapped[int] = mapped_column(primary_key=True)
    sha: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(200))
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    taken_at: Mapped[datetime | None] = mapped_column(DateTime, index=True)
    lat: Mapped[float | None] = mapped_column(Float)
    lng: Mapped[float | None] = mapped_column(Float)
    discarded: Mapped[bool] = mapped_column(default=False)  # kept as a tombstone so a rescan does not bring it back
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class InboxFile(Base):
    """A file in the inbox folder that has been read already, so a rescan skips it unless it changed."""

    __tablename__ = "place_inbox_files"

    path: Mapped[str] = mapped_column(String(1000), primary_key=True)
    size: Mapped[int] = mapped_column(Integer)
    mtime_ns: Mapped[int] = mapped_column(Integer)
