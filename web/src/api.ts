import type { Plot } from "./components/Chart";
import { apiFetch, mutate } from "./offline";
export type Kind = "expense" | "income" | "transfer";

export type Txn = {
  id: number;
  txn_ts: string;
  kind: Kind;
  amount: number;
  category: string;
  subcategory: string | null;
  merchant: string | null;
  note_raw: string | null;
  description: string | null;
  odometer_km: number | null;
  deleted_at: string | null;
};
export type TxnPage = { total: number; amount_total: number; limit: number; offset: number; items: Txn[] };

export type SummaryRow = { key: string; total: number; count: number };
export type Summary = { group_by: string; total: number; count: number; rows: SummaryRow[] };

export type Sample = { txn_ts: string; amount: number; category: string; note: string | null };
export type ImportResult = {
  committed: boolean;
  sha256: string;
  rows_in_file: number;
  skipped_rows: number;
  range_start: string | null;
  range_end: string | null;
  new: number;
  updated: number;
  deleted: number;
  unchanged: number;
  new_categories: string[];
  already_imported: boolean;
  samples: {
    new: Sample[];
    updated: (Sample & { was: Sample; restored: boolean })[];
    deleted: Sample[];
  };
};
export type ImportRecord = {
  id: number;
  filename: string;
  imported_at: string;
  range_start: string | null;
  range_end: string | null;
  rows_in_file: number;
  n_new: number;
  n_updated: number;
  n_deleted: number;
  n_unchanged: number;
};
export type CategoryMapRow = { raw_category: string; category: string; kind: Kind | null };

export type AskResult = {
  question: string;
  sql: string | null;
  columns: string[];
  rows: (string | number | null)[][];
  truncated: boolean;
  note: string | null;
  error: string | null;
  attempts: number;
  headline: number | null;
  model: string | null;
  chart: string;
  charts: string[];
  value_col: number | null;
  time: boolean;
  plot: Plot | null;
  rolling: boolean;
};
export type Tile = {
  id: number;
  title: string;
  question: string;
  sql: string;
  rolling: boolean;
  chart: string;
  charts: string[];
  value_col: number | null;
  time: boolean;
  plot: Plot | null;
  columns: string[];
  rows: (string | number | null)[][];
  truncated: boolean;
  error: string | null;
};
export type AskStatus = { ready: boolean; model: string | null; local: boolean; sends_merchants: boolean };
export type AskHistoryItem = {
  id: number;
  asked_at: string;
  question: string;
  sql: string | null;
  row_count: number | null;
  error: string | null;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  dashboard: () => request<Tile[]>("/api/dashboard"),
  pinTile: (body: { title: string; question: string; sql: string; chart?: string; rolling?: boolean }) =>
    request<Tile>("/api/dashboard/tiles", json("POST", body)),
  patchTile: (id: number, body: { title?: string; chart?: string; move?: -1 | 1 }) =>
    request<Tile>(`/api/dashboard/tiles/${id}`, json("PATCH", body)),
  deleteTile: async (id: number) => {
    const res = await apiFetch(`/api/dashboard/tiles/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  },
  askStatus: () => request<AskStatus>("/api/ask/status"),
  askHistory: () => request<AskHistoryItem[]>("/api/ask/history?limit=8"),
  ask: (question: string) =>
    request<AskResult>("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),
  summary: (p: {
    group_by: string;
    from?: string;
    to?: string;
    kind?: string;
    category?: string;
    subcategory?: string;
    merchant?: string;
    q?: string;
  }) =>
    request<Summary>(`/api/summary${qs(p)}`),
  transactions: (p: Record<string, string | number | undefined>) =>
    request<TxnPage>(`/api/transactions${qs(p)}`),
  previewImport: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<ImportResult>("/api/imports?dry_run=true", { method: "POST", body: form });
  },
  commitImport: (sha256: string) =>
    request<ImportResult>(`/api/imports/${sha256}/commit`, { method: "POST" }),
  imports: () => request<ImportRecord[]>("/api/imports"),
  categoryMap: () => request<CategoryMapRow[]>("/api/category-map"),
  patchCategory: (raw: string, body: { category?: string; kind?: Kind | "" }) =>
    request<CategoryMapRow>(`/api/category-map/${encodeURIComponent(raw)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};

export type AccountType = "cash" | "equity" | "mutual_fund" | "debt" | "other";
export type Account = {
  id: number;
  name: string;
  type: AccountType;
  archived: boolean;
  value: number | null;
  invested: number | null;
  gain: number | null;
  as_of: string | null;
  days_old: number | null;
};
export type Snapshot = { id: number; as_of: string; value: number; invested: number | null; note: string | null };
export type NetWorth = {
  total: number;
  as_of: string | null;
  invested: number | null;
  gain: number | null;
  by_type: { type: string; total: number; share: number }[];
  history: { month: string; total: number }[];
  contributions: { month: string; total: number }[];
  contributed_total: number;
};
const send = (method: string, body?: unknown) => (body === undefined ? { method } : json(method, body));
const gone = async (path: string) => {
  const res = await apiFetch(path, { method: "DELETE" });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
};
export const worth = {
  networth: () => request<NetWorth>("/api/networth"),
  accounts: () => request<Account[]>("/api/accounts"),
  addAccount: (body: { name: string; type: AccountType }) => request<Account>("/api/accounts", send("POST", body)),
  patchAccount: (id: number, body: { name?: string; type?: AccountType; archived?: boolean }) =>
    request<Account>(`/api/accounts/${id}`, send("PATCH", body)),
  deleteAccount: (id: number) => gone(`/api/accounts/${id}`),
  snapshots: (id: number) => request<Snapshot[]>(`/api/accounts/${id}/snapshots`),
  // Saved on the phone and sent later if the laptop can't be reached (returns null in that case).
  record: async (id: number, body: { as_of: string; value: number; invested?: number | null; note?: string | null }) => {
    const r = await mutate<Snapshot>("POST", `/api/accounts/${id}/snapshots`, body);
    return r.queued ? null : r.data;
  },
  deleteSnapshot: (id: number) => gone(`/api/snapshots/${id}`),
};

export type Bill = {
  id: number;
  statement_date: string;
  amount: number;
  min_due: number | null;
  due_date: string | null;
  paid_on: string | null;
  status: "paid" | "overdue" | "due";
  days_to_due: number | null;
};
export type Card = {
  id: number;
  name: string;
  statement_day: number;
  due_days: number | null;
  color: string | null;
  last4: string | null;
  image_url: string | null;
  archived: boolean;
  next_statement: string;
  days_to_statement: number;
  last_statement: string;
  suggested_due: string | null;
  last_bill: Bill | null;
  unpaid_total: number;
  unpaid_count: number;
  next_due: string | null;
  bills_count: number;
};
export const cards = {
  list: () => request<Card[]>("/api/cards"),
  add: (body: { name: string; statement_day: number; due_days: number | null }) =>
    request<Card>("/api/cards", send("POST", body)),
  patch: (
    id: number,
    body: { name?: string; statement_day?: number; due_days?: number | null; color?: string | null; last4?: string | null; archived?: boolean },
  ) => request<Card>(`/api/cards/${id}`, send("PATCH", body)),
  setImage: (id: number, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<Card>(`/api/cards/${id}/image`, { method: "PUT", body: form });
  },
  removeImage: (id: number) => request<Card>(`/api/cards/${id}/image`, { method: "DELETE" }),
  remove: (id: number) => gone(`/api/cards/${id}`),
  bills: (id: number) => request<Bill[]>(`/api/cards/${id}/bills`),
  addBill: (id: number, body: { statement_date: string; amount: number; min_due?: number | null; due_date?: string | null }) =>
    request<Bill>(`/api/cards/${id}/bills`, send("POST", body)),
  patchBill: (id: number, body: { paid?: boolean; paid_on?: string; amount?: number; min_due?: number | null; due_date?: string | null }) =>
    request<Bill>(`/api/bills/${id}`, send("PATCH", body)),
  removeBill: (id: number) => gone(`/api/bills/${id}`),
};

export type AnalyseFact = { key: string; label: string; text: string };
export type AnalyseQuery = { question: string; sql: string | null; columns: string[]; rows: unknown[][]; note: string | null; error: string | null };
export type AnalyseResult = {
  question: string;
  answer: string;
  facts: AnalyseFact[];
  queries: AnalyseQuery[];
  unmatched: string[];
  flagged: boolean;
  attempts: number;
  model: string;
  seconds: number;
};
export type AnalyseStatus = { ready: boolean; model: string | null; reachable: boolean; has_model: boolean; problem: string | null };
export const analyseApi = {
  status: () => request<AnalyseStatus>("/api/analyse/status"),
  run: (body: { question: string; goal_amount?: number; goal_months?: number; goal_label?: string }) =>
    request<AnalyseResult>("/api/analyse", send("POST", body)),
};

// ---------------------------------------------------------------- bowling
export type BowlingSession = { played_on: string; venue: string | null; scores: number[]; ids: number[]; rolls: (number[] | null)[];
  splits: number[][]; average: number; series: number };
export type Bowling = {
  games: number;
  sessions: number;
  average: number | null;
  high: number | null;
  high_on: string | null;
  last10_average: number | null;
  previous10_average: number | null;
  detailed_games: number;
  strike_rate: number | null;
  spare_rate: number | null;
  first_ball_average: number | null;
  open_frames: number;
  splits: number;
  splits_made: number;
  best_three: number | null;
  best_three_on: string | null;
  months: { month: string; games: number; average: number; high: number }[];
  venues: { venue: string; games: number; average: number; high: number }[];
  recent: { played_on: string; score: number }[];
  session_list: BowlingSession[];
};
export type BowlingAnalytics = {
  games: number;
  rolling?: { n: number; played_on: string; average: number }[];
  distribution?: { label: string; from: number; games: number }[];
  milestones?: { p150: number; p200: number; p250: number; perfect: number };
  median?: number;
  spread?: number | null;
  by_venue?: {
    venue: string; games: number; sessions: number; average: number; last10_average: number; high: number; spread: number | null;
    strike_rate: number | null; spare_rate: number | null; first_ball_average: number | null; detailed_games: number;
  }[];
  by_weekday?: { day: string; games: number; average: number; high: number }[];
  by_game_number?: { n: number; label: string; games: number; average: number }[];
  form?: { last30_average: number | null; last30_games: number; previous30_average: number | null; previous30_games: number };
  frames?: {
    games: number; strike_rate: number | null; spare_rate: number | null; first_ball_average: number | null; open_per_game: number | null;
    longest_strike_streak: number; turkeys: number;
    by_frame: { frame: number; games: number; strike_rate: number | null; spare_rate: number | null; first_ball_average: number | null }[];
  };
  splits?: { splits: number; made: number };
  highlights?: string[];
};
export const bowling = {
  analytics: () => request<BowlingAnalytics>("/api/bowling/analytics"),
  get: () => request<Bowling>("/api/bowling"),
  // Goes through the offline queue: you are at the alley when you type these.
  addSession: async (body: { played_on: string; scores?: number[]; games?: number[][]; splits?: number[][]; venue?: string | null }) => {
    const r = await mutate<{ added: number }>("POST", "/api/bowling/sessions", body);
    return r.queued ? null : r.data;
  },
  editGame: (id: number, body: { score?: number; played_on?: string; venue?: string | null; rolls?: number[]; splits?: number[] }) =>
    request<{ id: number }>(`/api/bowling/games/${id}`, send("PATCH", body)),
  removeGame: (id: number) => gone(`/api/bowling/games/${id}`),
};

// ---------------------------------------------------------------- insights
export type Recurring = {
  merchant: string;
  category: string;
  kind: "expense" | "transfer";
  every: "weekly" | "monthly" | "quarterly" | "yearly";
  usual: number;
  count: number;
  last: string;
  next: string | null;
  stopped: boolean;
  previous_amount: number | null;
};
export type Mover = { category: string; now: number; usual: number; delta: number; merchants: string[] };
export type Flag = { key: string; kind: "duplicate" | "big" | "new"; title: string; detail: string; day: string; amount: number };
export type MonthInsight = {
  month: string;
  as_of: string;
  day: number;
  days_in_month: number;
  spent: number;
  usual_to_date: number | null;
  projected: number | null;
  usual_month: number | null;
  history_months: number;
  movers: Mover[];
  flags: Flag[];
  still_to_come: { total: number; items: Recurring[] };
};
export type RecurringList = {
  as_of: string;
  monthly_total: number;
  still_to_come: number;
  still_to_come_count: number;
  changed: number;
  items: Recurring[];
};
export type Growth = { category: string; recent: number; before: number; pct: number | null; faster_than_income: boolean };
export type Trends = {
  as_of: string;
  months: string[];
  savings: { month: string; income: number; spent: number; rate: number | null }[];
  savings_avg: number | null;
  growth: Growth[];
  recent_months: number;
  before_months: number;
  slots: string[];
  days: string[];
  grid: number[][];
  weekend_share: number | null;
  top_slot: string | null;
};
export type GarageData = {
  as_of: string;
  category: string;
  readings: number;
  odometer_km: number | null;
  odometer_on: string | null;
  per_km: number | null;
  petrol_per_km: number | null;
  km_month: number | null;
  km_month_of: string | null;
  km_avg: number | null;
  spent_month: number;
  months: { month: string; km: number | null; cost: number; petrol: number; per_km: number | null }[];
  buckets: { name: string; monthly: number; share: number }[];
  services: { day: string; what: string; amount: number; odometer_km: number | null }[];
  km_since_service: number | null;
};
export type DaySpend = { day: string; total: number; count: number };
export type Streak = { days: number; start: string | null; end: string | null };
export type Daily = {
  as_of: string;
  start: string;
  end: string;
  tracked_from: string | null;
  days: DaySpend[];
  total: number;
  tracked_days: number;
  spend_days: number;
  no_spend_days: number;
  longest_no_spend: Streak;
  current_no_spend: Streak;
  biggest: DaySpend | null;
};
export const insights = {
  daily: () => request<Daily>("/api/insights/daily"),
  month: () => request<MonthInsight>("/api/insights/month"),
  recurring: () => request<RecurringList>("/api/insights/recurring"),
  trends: () => request<Trends>("/api/insights/trends"),
  garage: () => request<GarageData>("/api/insights/garage"),
};

export type PlacePhoto = { id: number; width: number; height: number; taken_at: string | null; has_location: boolean; thumb: string; full: string };
export type PlaceVisit = { id: number; place_id: number; visited_on: string; ended_on: string | null; title: string | null; notes: string | null; photos: PlacePhoto[] };
export type PlaceItem = {
  id: number; name: string; lat: number; lng: number; area: string | null; kind: string | null;
  visits: number; photos: number; first_visit: string | null; last_visit: string | null; years: number[]; cover: PlacePhoto | null;
};
export type PlaceDetail = PlaceItem & { visit_list: PlaceVisit[] };
export type PlacesData = { places: PlaceItem[]; totals: { places: number; visits: number; photos: number; areas: number } };
export type TimelineVisit = {
  id: number; place_id: number; place: string; area: string | null; kind: string | null; visited_on: string; ended_on: string | null;
  title: string | null; notes: string | null; photos: number; cover: PlacePhoto | null;
};
export type PlaceHit = { name: string; label: string; lat: number; lng: number; type: string };
export const places = {
  get: () => request<PlacesData>("/api/places"),
  one: (id: number) => request<PlaceDetail>(`/api/places/${id}`),
  timeline: () => request<TimelineVisit[]>("/api/places/timeline"),
  search: (q: string) => request<PlaceHit[]>(`/api/places/search?q=${encodeURIComponent(q)}`),
  add: (body: { name: string; lat: number; lng: number; area?: string | null; kind?: string | null }) => request<PlaceItem>("/api/places", send("POST", body)),
  edit: (id: number, body: { name?: string; kind?: string | null; area?: string | null }) => request<{ id: number }>(`/api/places/${id}`, send("PATCH", body)),
  remove: (id: number) => gone(`/api/places/${id}`),
  addVisit: (placeId: number, body: { visited_on: string; ended_on?: string | null; title?: string | null; notes?: string | null }) =>
    request<PlaceVisit>(`/api/places/${placeId}/visits`, send("POST", body)),
  editVisit: (id: number, body: { visited_on?: string; ended_on?: string | null; title?: string | null; notes?: string | null }) =>
    request<{ id: number }>(`/api/places/visits/${id}`, send("PATCH", body)),
  removeVisit: (id: number) => gone(`/api/places/visits/${id}`),
  removePhoto: (id: number) => gone(`/api/places/photos/${id}`),
  /** One photo at a time, so a big batch does not become one huge request. */
  addPhoto: async (visitId: number, file: File) => {
    const form = new FormData();
    form.append("files", file);
    return request<{ added: number }>(`/api/places/visits/${visitId}/photos`, { method: "POST", body: form });
  },
  exif: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ taken_at: string | null; lat: number | null; lng: number | null }>("/api/places/exif", { method: "POST", body: form });
  },
};
