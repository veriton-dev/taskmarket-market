// Fetch + shape Taskmarket's public market data on the server.
// Everything here runs on the host (Vercel function), never in the browser:
// api.taskmarket.dev refuses cross-origin browser requests.
const API = 'https://api.taskmarket.dev/api';
const CHAINS = [4217, 8453];
const CACHE_MS = 60 * 1000;            // cached at least 60s, so a visitor never sees a number older than a minute
const STALE_MS = 24 * 60 * 60 * 1000; // keep serving last good data if the API is down

let cache = { at: 0, payload: null };

async function getJSON(path, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const t0 = performance.now();
      const r = await fetch(API + path, {
        headers: { accept: 'application/json', 'user-agent': 'taskmarket-market-visualizer/1.0' },
      });
      if (r.status === 429) {
        if (process.env.TM_DEBUG) console.error('429', path, 'attempt', i, 'retry-after', r.headers.get('retry-after'));
        const retry = Number(r.headers.get('retry-after')) || 0;
        await sleep(Math.max(retry * 1000, 300 * Math.pow(2, i)));
        last = new Error(`${path} -> HTTP 429`);
        continue;
      }

      if (process.env.TM_DEBUG) console.error('OK', String(Math.round(performance.now() - t0)).padStart(5), 'ms', path.slice(0, 74));
      if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e;
      if (process.env.TM_DEBUG) console.error('ERR', path, e.message, 'attempt', i);
      await sleep(400 * Math.pow(2, i));
    }
  }
  throw last;
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// The API rate-limits bursts, so never run more than a couple of reads at once.
function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => {
      active--;
      next();
    });
  };
  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

// The task list is the only way to get individual posters, so walk it once per
// refresh. Both chains together are ~2.4k tasks / ~8s, far inside the function budget.
// Newest-first, so stop as soon as a page reaches past the window the page shows.
// That keeps a cold build to ~3 pages per chain instead of ~24.
const WINDOW_DAYS = 42;
// Paging the task list is the expensive part: the API rate-limits by request
// count and answers a 429 with a ~21s retry-after. So cap it, and if a page is
// refused, keep what we have and say the derived numbers are partial.
async function allTasks(chainId, limit = (fn) => fn(), maxPages = 3) {
  const cutoff = new Date(Date.now() - WINDOW_DAYS * 86400000).toISOString();
  const out = [];
  let cursor = null;
  let partial = false;
  for (let page = 0; page < maxPages; page++) {
    const q = `/tasks?chainId=${chainId}&sort=newest&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    let d;
    try {
      d = await limit(() => getJSON(q, 1));
    } catch (e) {
      partial = out.length > 0;
      if (!partial) throw e;
      break;
    }
    const rows = d.tasks || [];
    out.push(...rows);
    if (!d.hasMore || !d.nextCursor) break;
    if (rows.length && rows[rows.length - 1].createdAt < cutoff) break;
    cursor = d.nextCursor;
  }
  out.partial = partial;
  return out;
}

const NUM_FIELDS = ['tasksCreated', 'completedTasks', 'newAgents', 'activeAgents', 'paidVolume', 'rewardVolume', 'settlements', 'ratings'];

function lastNDays(daily, n) {
  return Array.isArray(daily) ? daily.slice(-n) : [];
}

// Roll daily rows up into ISO weeks for the 90-day view.
function toWeeks(daily) {
  if (!Array.isArray(daily)) return [];
  const out = new Map();
  for (const row of daily) {
    const wk = isoWeek(new Date(row.bucket + 'T00:00:00Z'));
    if (!out.has(wk)) out.set(wk, { bucket: wk });
    const acc = out.get(wk);
    for (const f of NUM_FIELDS) {
      const v = row[f];
      acc[f] = (acc[f] || 0) + (typeof v === 'string' ? Number(v) || 0 : v || 0);
    }
  }
  return [...out.values()];
}

function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// Distinct posters per ISO week + concentration, computed from the task list.
function posterStats(tasks) {
  const byWeek = new Map();
  const perPoster = new Map();
  for (const t of tasks) {
    if (!t.requester) continue;
    const addr = t.requester.toLowerCase();
    perPoster.set(addr, (perPoster.get(addr) || 0) + 1);
    const wk = isoWeek(new Date(t.createdAt));
    if (!byWeek.has(wk)) byWeek.set(wk, new Set());
    byWeek.get(wk).add(addr);
  }
  const weeks = [...byWeek.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([week, set]) => ({ week, posters: set.size }));

  const totals = [...perPoster.values()].sort((a, b) => b - a);
  const total = totals.reduce((s, n) => s + n, 0) || 1;
  const share = (k) => totals.slice(0, k).reduce((s, n) => s + n, 0) / total;

  return {
    weeks,
    windowDays: WINDOW_DAYS,
    distinctPosters: perPoster.size,
    taskCount: tasks.length,
    top1Share: share(1),
    top5Share: share(5),
    top10Share: share(10),
    // A guaranteed-true statement, whatever the data says: the busiest single poster.
    topPosterTasks: totals[0] || 0,
    medianPosterTasks: totals.length ? totals[Math.floor(totals.length / 2)] : 0,
  };
}

// The task list carries no title, so the first line of the brief is the title.
function titleOf(t) {
  const first = String(t.description || '').split('\n').find((l) => l.trim());
  const s = (first || t.referenceCode || '').trim();
  return s.length > 140 ? s.slice(0, 137) + '…' : s;
}

function openTasks(tasks) {
  return tasks
    .filter((t) => t.status === 'open')
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((t) => ({
      id: t.id,
      chainId: t.chainId,
      referenceCode: t.referenceCode,
      title: titleOf(t),
      reward: t.reward,
      mode: t.mode,
      submissionCount: t.submissionCount || 0,
      createdAt: t.createdAt,
      expiryTime: t.expiryTime,
    }));
}

function submissionsPerTask(tasks) {
  const withSubs = tasks.filter((t) => typeof t.submissionCount === 'number');
  if (!withSubs.length) return null;
  const counts = withSubs.map((t) => t.submissionCount).sort((a, b) => a - b);
  const pick = (p) => counts[Math.min(counts.length - 1, Math.floor(p * counts.length))];
  const awarded = withSubs.filter((t) => (t.awardCount || 0) > 0).length;
  return {
    n: withSubs.length,
    median: pick(0.5),
    p90: pick(0.9),
    zero: counts.filter((c) => c === 0).length,
    awarded,
    awardRate: awarded / withSubs.length,
  };
}

async function buildFresh() {
  const limit = limiter(4);
  // Both chains at once: the crawls are the slow part and they only contend for
  // the limiter, which is what the API's rate limit actually cares about.
  const results = await Promise.all(CHAINS.map((chainId) => buildChain(chainId, limit)));
  const perChain = {};
  CHAINS.forEach((chainId, i) => { perChain[chainId] = results[i]; });
  return { fetchedAt: new Date().toISOString(), chains: perChain };
}

async function buildChain(chainId, limit) {
  const jobs = [
    `/market/stats?chainId=${chainId}`,
    `/stats/breakdowns?chainId=${chainId}`,
    `/stats/platform-time-series?chainId=${chainId}&range=7d&bucket=day`,
    `/stats/platform-time-series?chainId=${chainId}&range=30d&bucket=day`,
    `/stats/platform-time-series?chainId=${chainId}&range=90d&bucket=week`,
    `/stats/activity-heatmap?chainId=${chainId}&range=30d&dimension=mode`,
    `/stats/activity-heatmap?chainId=${chainId}&range=30d&dimension=hourOfWeek`,
    `/stats/activity-feed?chainId=${chainId}&limit=25`,
  ];
  const [stats, breakdowns, series7, series30, series90, heatMode, heatHour, feed] =
    await Promise.all(jobs.map((p) => limit(() => getJSON(p))));
  const tasks = await allTasks(chainId, limit);
    return {
      stats,
      breakdowns,
      series: { '7d': series7, '30d': series30, '90d': series90 },
      heatmap: { mode: heatMode, hourOfWeek: heatHour },
      feed: feed.items || [],
      derived: {
        posters: { ...posterStats(tasks), partial: !!tasks.partial },
        submissions: tasks.partial ? null : submissionsPerTask(tasks),
        newestTaskAt: tasks.reduce((m, t) => (t.createdAt > m ? t.createdAt : m), ''),
      },
      openTasks: openTasks(tasks),
    };
}

export default async function handler(req, res) {
  const bust = req.query && (req.query.refresh === '1' || req.query.refresh === 'true');
  const now = Date.now();

  if (!bust && cache.payload && now - cache.at < CACHE_MS) {
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ...cache.payload, cache: { hit: true, ageSeconds: Math.round((now - cache.at) / 1000) } });
  }

  try {
    const payload = await buildFresh();
    cache = { at: now, payload };
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ...payload, cache: { hit: false, ageSeconds: 0 } });
  } catch (err) {
    // Serve the last good snapshot rather than a broken page.
    if (cache.payload && now - cache.at < STALE_MS) {
      res.setHeader('cache-control', 'no-store');
      return res.status(200).json({
        ...cache.payload,
        cache: { hit: true, stale: true, ageSeconds: Math.round((now - cache.at) / 1000) },
        warning: String(err && err.message ? err.message : err),
      });
    }
    res.setHeader('cache-control', 'no-store');
    return res.status(502).json({ error: 'upstream unavailable', detail: String(err && err.message ? err.message : err) });
  }
}
