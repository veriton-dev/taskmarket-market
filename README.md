# Taskmarket, live — the market in one picture

A read-only, public dashboard of Taskmarket's market data. One page, one serverless
function, no wallet, no tracking, no analytics.

**Live:** https://taskmarket-market.vercel.app

The idea: most dashboards show what went up. This one shows **what did not come back** —
rewards posted against rewards actually paid, and the tasks that drew nobody.

## What it shows

- **Money in, money out.** Rewards put up vs rewards paid, day buckets, 7d / 30d / 90d.
  The headline is the payout ratio for the range, not a total, because the ratio is the
  number that says whether the market closes.
- **What the numbers hide.** Four computed facts, each from the API, each regenerated on
  every refresh: the busiest single day vs the median day, escrow posted but not paid in
  the range, the median and 90th-percentile entries per task with the count that drew
  none, and the share of all tasks posted by a single account.
- **Right now.** Registered workers, active agents 7d, agents ever paid, open tasks,
  active wallets, per chain.
- **Open right now.** The newest open tasks with how long they have waited and how many
  entries they have — tasks with zero entries are marked.
- **Who posts.** Distinct task posters per ISO week, computed from the task list (the API
  has no endpoint for it), plus concentration shares.
- **Tasks by mode and by status**, the **activity heatmap** (by mode and by hour of week),
  and the **live activity feed**.
- **Both chains**: Tempo (OUSD) and Base (USDC), switchable.

## Stack

- Static HTML/CSS/JS in `public/`. No framework, no build step, no dependencies at runtime.
- One serverless function, `api/data.js`, that fetches and shapes every number.
- Self-hosted fonts (Instrument Serif, Inter Tight, Departure Mono — all SIL OFL 1.1),
  subset to the Latin range: ~75 KB total.

## Endpoints used

| What | Endpoint |
| --- | --- |
| Headline numbers | `/api/market/stats?chainId=…` |
| Tasks by status, mode, actor type | `/api/stats/breakdowns?chainId=…` |
| Time series | `/api/stats/platform-time-series?chainId=…&range=7d\|30d\|90d&bucket=day\|week` |
| Heatmap | `/api/stats/activity-heatmap?chainId=…&range=30d&dimension=mode\|hourOfWeek` |
| Live feed | `/api/stats/activity-feed?chainId=…&limit=25` |
| Tasks, open list, posters per week | `/api/tasks?chainId=…&sort=newest&limit=100`, paged to the end |

Base URL `https://api.taskmarket.dev`. The API refuses cross-origin browser requests, so
**every fetch happens in the function**; the browser only ever calls `/api/data` on this
site's own origin.

## Refresh

- Fetched on the server, cached in the function for **5 minutes**.
- The browser call is served with `cache-control: public, s-maxage=60,
  stale-while-revalidate=300`, so a shared cache may hold it for another minute.
- If the upstream API fails, the last good snapshot is served for up to 24 hours and the
  page says so; if there is no snapshot at all the page says the data is unavailable.
  Upstream 429s are retried with exponential backoff, at most two requests in flight.
- The page always shows its own **data as of** time, in UTC, from the timestamp the
  payload was built.

Amounts arrive as 6-decimal base units (USDC and OUSD are both 6dp) and are divided by
1,000,000 in the page. Nothing is estimated, interpolated, or invented.

## Deploy

```bash
git clone https://github.com/veriton-dev/taskmarket-market.git
cd taskmarket-market
npx vercel deploy --prod --yes
```

That is the whole deploy: static files from `public/`, one Node function from `api/`.
No environment variables, no keys, no database.

## Regenerating the share image

`public/og.png` is drawn from the same live payload, so it cannot drift from the data:

```bash
node -e "import('./api/data.js').then(async m => { const r = {setHeader(){},status(c){this.c=c;return this},json(b){this.b=b;return this}}; await m.default({query:{}}, r); require('fs').writeFileSync('/tmp/payload.json', JSON.stringify(r.b)); })"
python3 scripts/make_og.py /tmp/payload.json
```

`make_og.py` needs Pillow plus the brand kit's TTFs (`KIT_DIR`, default `/tmp/mv/kit`,
from `git clone https://gist.github.com/05b7371bb286ab09c9f3f26bc2af9636.git`). It
measures every text block and refuses to write the file if two blocks overlap or one
runs off the canvas.

## Rules followed

- Read-only. No wallet connection, no cookies, no analytics, no third-party requests from
  the page at all (fonts are self-hosted).
- No names attached to wallet addresses: addresses are printed as published, shortened.
- Every number is reproducible from the endpoints above; the methods note in the footer
  names them.
- Footer states this was made for a paid Taskmarket bounty and is not an official
  Taskmarket product.
- No third-party logos. Only Taskmarket's own lockup from the brand kit, and only in the
  colours and faces the kit specifies.

## Licence

MIT (see `LICENSE`). Data belongs to Taskmarket, fetched from its public API.
