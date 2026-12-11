# Munim

Your expenses in one SQL database, with a small web app on top. Single user, runs on your own machine.

Right now it does two things: load Money Manager exports safely (re-uploading overlapping files never double counts), and browse them. Investments, bank balances and plain-English questions come next.

## Run it

```bash
# backend
cd backend
pip install -e ".[dev]"
munim import ~/Downloads/money-manager-export.xlsx      # add --dry-run to preview
munim serve                                              # http://127.0.0.1:8000

# web app (dev server with hot reload, proxies /api to the backend)
cd ../web
npm install
npm run dev                                              # http://localhost:5173

# or build it once and let `munim serve` host it
npm run build
```

Everything personal lives in `data/` (the database and the archived uploads). It is gitignored. Set `MUNIM_DATA_DIR` to keep it somewhere else.

## How re-importing works

Money Manager gives every entry a millisecond timestamp, so the timestamp identifies an entry. For each upload, inside the file's own date range:

| In the file | In the database | Result |
| --- | --- | --- |
| timestamp not present | - | insert |
| same timestamp, same content hash | present | unchanged |
| same timestamp, different content | present | update (you edited it) |
| absent | present | soft delete (you deleted it) |
| back again | soft-deleted | restored |

Rows outside the file's date range are never touched, so an older export stays valid. Entries that share a timestamp are told apart by `dup_seq` and matched by content.

Also done on the way in: emoji stripped from category names, `Coffee: blue tokai` split into subcategory `coffee` and merchant `blue tokai`, and Investments and EMI marked as transfers so they stay out of spend totals (change this under Import > Categories).

## Filtering

The importer splits a note like `Coffee: blue tokai` into a tag (`coffee`) and a merchant
(`blue tokai`). The Transactions page filters on both, with date presets, a running total and a
breakdown by month, tag or merchant. Entries with no `Prefix:` show up under "Untagged".
`/api/summary` takes the same filters as `/api/transactions`.

## Older entries

Early exports kept the text in Description and left Note empty. The importer moves it: with no
note, the description becomes the note (so it gets a merchant like any other entry); when both say
the same thing the repeat is dropped; a real description next to a note is left alone. Entries
imported before this rule are upgraded the next time you import, and show once as "updated".
Your original file stays archived unchanged in `data/raw/`.

## Odometer readings

If a description holds a reading such as `15983 kms`, the importer stores it in `odometer_km`
(databases from before this was added are filled in on the next start). Questions can then ask
for distance driven, which is the last reading minus the first, or cost per km. A description
needs at least three digits before `km` to count, so "5 km away" is ignored.

## Asking questions

`munim ask "how much did I spend on coffee in the last three months?"`, or use the **Ask** page.
Pick a model in `.env` (see `.env.example`):

| `MUNIM_PROVIDER` | Cost | Where it runs | Needs |
|---|---|---|---|
| `ollama` | free | this machine | [Ollama](https://ollama.com) and `ollama pull qwen2.5-coder:7b` (about 5 GB of RAM while answering) |
| `groq` | free tier | Groq's servers | `GROQ_API_KEY` and a `MUNIM_MODEL` id from their console |
| `anthropic` (default) | paid | Anthropic's servers | `ANTHROPIC_API_KEY` |
| `openai-compatible` | varies | wherever `MUNIM_BASE_URL` points | `MUNIM_MODEL`, optional `MUNIM_API_KEY` |

Ollama loads the model when you ask and unloads it after a few idle minutes, so the first
question after a gap is slow. Run `munim eval` after switching models to see how well one does.

The model only writes a query; your machine runs it. Two views are all it can see:
`v_expenses` (live spending, so transfers and income are excluded by construction) and
`v_entries` (everything). Queries are parsed and checked, then run on a read-only connection with
a table whitelist, a 5 s limit and a 500-row cap. Every question and its query is kept in the
`questions` table (never the result rows).

**What leaves this machine** (hosted models only; with Ollama, nothing): your question, category and subcategory names, merchant names used
at least 3 times (set `MUNIM_SEND_MERCHANTS=0` to withhold), your card names with their bill day, how
many bills are recorded and their date range, your account names and types with how many values are
recorded and their date range, and the date range of the question. Never amounts or
individual transactions, bills or account values.

`munim eval` scores the model against ~20 golden questions with hand-written reference queries
(real API calls; run it by hand after changing the model or prompt).

### Asking about cards

Ask also reads the Cards page. Try "which card bills are unpaid?", "what is my latest HSBC bill?" or
"bills per month for each card" (that one draws one line per card). Bills are the totals you typed in, so
they are never added to your spending. Two more views, `v_cards` and `v_bills`, are all the model can see of
them: the picture, colour and last four digits are not exposed, and the card tables themselves stay closed.
Questions about individual purchases on a card cannot be answered, because Munim does not know which
card an expense was paid with.

### Asking about net worth

Ask reads the Net worth page too. Try "what is my net worth?", "net worth by account type", "how has my
Dhan account grown?", "what is my total gain?" or "net worth month by month". Three views, `v_accounts`,
`v_snapshots` and `v_holdings`, are all the model sees. `v_holdings` is the newest value of every live
account, so a total is always the latest numbers and leaves out archived accounts. Because the values are
typed in, answers say which date the newest entry is from. Your Money Manager "Investments" transfers stay
in `v_entries`, so "how much did I put in" and "what is it worth now" can be asked together.

## Analyse

The Ask page has a second mode, **Analyse**, for questions that need a written answer: "Is my spending
too much for my income?", "Where is my money going?", or "How much should I save for a ₹3,00,000 trip in
10 months?" (tick "Saving for something" and fill in the cost and months).

How it works:

1. **Fact pack.** Fixed queries compute the same numbers every time: average monthly income, spending,
   investments and EMIs over the last six whole months, shares of income, the change against the six
   months before, the top five categories, this month so far, net worth and unpaid card bills. With a
   goal: the amount needed each month and how long it takes at your current rate.
2. **Extra facts.** The model may ask for up to two more (say, spending on one category). Ask writes
   those queries, and they go through the same guard and read-only runner as any other question.
3. **Arithmetic in code.** Averages, percentages and months are worked out in Python. The model never
   calculates.
4. **Writing.** The model writes a short answer from the facts only.
5. **Number check.** Every number in the answer must appear in the facts. If one does not, the model
   gets one retry; if it still does not match, the answer is shown with a warning naming the number.

The facts used, and any extra queries, are listed under each answer.

**Local only.** Analyse has to see your amounts, so it only talks to a model on this machine. It uses
Ollama and refuses any other server, whatever `.env` says.

```bash
ollama pull qwen2.5:14b     # about 9 GB; fine on 16 GB of memory
```

Settings (optional): `MUNIM_ANALYSE_MODEL` (default `qwen2.5:14b`) and `MUNIM_ANALYSE_BASE_URL`
(default `http://localhost:11434/v1`, must be on this machine). Ask keeps its own model for writing SQL,
and only names and counts go to it, as before. Expect 20 to 40 seconds per answer on an M1 Pro.

## Dashboard

Any answer on the Ask page can be pinned as a tile; the Dashboard page can also ask and pin in one
step. A tile is a row in `dashboard_tiles`: title, question, query, chart type, position. The
numbers are not stored. Each time the page opens, every tile's query goes through the same guard
and read-only runner as a fresh question, so tiles follow your imports and the model is not called
again.

- **Chart type** comes from the shape of the result (`ask/charts.py`), not from the model: one
  number, bars or a line for one value per month or date, ranked bars for one value per name, a
  table for everything else. You can switch between the types that fit.
- **Rolling dates:** when a query's dates match a known window (start of this month, three months
  ago, and so on) they are stored as placeholders and filled in on each run. Choose "Fixed" when
  pinning to freeze them.

## API

| Endpoint | Does |
| --- | --- |
| `POST /api/imports?dry_run=true` | upload an xlsx, get the diff, write nothing |
| `POST /api/imports/{sha256}/commit` | apply a previewed upload |
| `GET /api/imports` | import history |
| `GET /api/transactions` | filter by `from`, `to`, `kind`, `category`, `subcategory`, `merchant`, `q`; paginated |
| `GET /api/summary?group_by=category\|subcategory\|merchant\|month` | totals; `kind` defaults to `expense` |
| `GET /api/category-map`, `PATCH /api/category-map/{raw}` | rename a category or change its kind |

Interactive docs at `/docs` when the server is running.

## Tests

```bash
cd backend
pytest
MUNIM_SAMPLE_XLSX=/path/to/your/export.xlsx pytest   # also runs the check against your real file
```

Tests use generated files. Never commit a real export.


### Trends with several lines

A result shaped like month × name × amount (for example food and social life by month), or a month column followed by several amount columns, is drawn as one line per series, up to six, with a legend and a readout of every series on hover. Long all-time monthly results (up to 120 months) draw as a line instead of falling back to a table.


## Net worth

The **Net worth** page tracks where your money sits: bank, Dhan, Upstox, mutual funds, PF, anything else.

- Add an account and give it a type (cash, stocks, mutual funds, debt/PF/FD, other).
- Use **Record value** to type in what it is worth today. Add the amount invested if you know it, to see the gain.
- One entry per account per day; entering the same day again replaces it. Old entries stay under **History**.
- Net worth is the latest value of every live account. The monthly line carries each account's last known value forward. Archived accounts leave the total but keep their history.
- "Put into investments" and the per-month bars come from your Money Manager entries in the Investments category.
- An account that has not been updated in 35 days is flagged as old.

Nothing is fetched from brokers. Dhan and Upstox need a fresh login token every day, so typing a monthly number is less work. A holdings CSV import can fill these entries later.

The top bar's `ask >` box runs a question from any page and opens the answer in Ask.


## Cards

The **Cards** page tracks each credit card's bills by hand. It is separate from your expenses: nothing here reads or changes Money Manager data.

- Add a card with the day of the month its bill is generated, and (optionally) how many days you get to pay it.
- **Add bill** records a statement: the date it was generated, the total due, the minimum due and the due date. The date and due date are pre-filled from the card's schedule.
- Each card shows when the next bill is generated, the last bill's amount (what you spent in that cycle), whether it is paid, due soon or overdue, and a bar per bill.
- The top row shows total unpaid, the nearest due date and the next bill to be generated across all cards.
- A 31st statement day falls on the last day of shorter months.

Reading the amounts from Gmail is a later step.

Each card is drawn as a card. Under **Edit** you can pick its colour, add the last four digits, or use your own picture of the card (PNG, JPEG or WebP, up to 3 MB, kept in `data/cards/` on this machine). Munim does not download card images.

## Insights

Worked out in code from your entries, with no model involved. They are as of the last entry, so they
stay meaningful between imports.

- **Overview → This month**: spend so far against what you'd usually have spent by the same day
  (last 6 months), where the month is heading, recurring charges still to come, the categories that
  moved most and the merchants behind them, and up to three entries worth a look (same charge twice
  within an hour, 3× your usual at a merchant, or a large first-time merchant). Dismissals are kept
  in your browser.
- **Overview → Trends**: savings rate per month (income − spend − EMIs, over income; investments
  count as saved), category growth against income growth, and a weekday × time-of-day grid.
- **Overview → Trends → Day by day**: a year of days like a contribution graph, one square per day, brighter
  for more spend (ranked among your spending days, so one big day doesn't wash out the rest). Hover or use
  the arrow keys to read a day. Also shows no-spend days, your longest no-spend run and your biggest day.
  A day with no entry counts as no spend; SIPs and EMIs aren't spend.
- **Transactions → Recurring**: the same merchant at about the same amount and a steady gap, at least
  3 times. Flags price changes and charges that seem to have stopped.
- **Garage**: cost per km (all Garage spend, and petrol only) from odometer readings typed into fuel
  entries, km per month, where the money goes, a service log, and a car-or-cab calculator.

## On your phone

Munim stays on your computer and listens on localhost only. To use it from your phone, put Tailscale
(free, private) on both and run:

```
tailscale serve --bg 8000     # once, on the computer
munim phone --url https://<laptop>.<tailnet>.ts.net
```

Open the printed link in Chrome on the phone and choose Install app. The link carries a token that the
phone keeps; anything arriving through the proxy without it gets a 401. Localhost needs no token.
`munim phone --rotate` makes a new one. Never use `tailscale funnel`: it makes Munim public.

With the computer off the app still opens and shows the last saved data (marked as such). Writes made
then (so far: recording an account value) wait on the phone and are sent when the computer is back; each
carries an Idempotency-Key, so a retry never saves twice. Anything still waiting is shown at the top.
