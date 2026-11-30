// Fetch + shape Taskmarket's public market data on the server.
// Everything here runs on the host (Vercel function), never in the browser:
// api.taskmarket.dev refuses cross-origin browser requests.
const API = 'https://api.taskmarket.dev/api';
const CHAINS = [4217, 8453];
const CACHE_MS = 5 * 60 * 1000;      // cached for at least 60s; refreshed at least hourly
const STALE_MS = 24 * 60 * 60 * 1000; // keep serving last good data if the API is down

let cache = { at: 0, payload: null };

async function getJSON(path, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, {
        headers: { accept: 'application/json', 'user-agent': 'taskmarket-market-visualizer/1.0' },
      });
      if (r.status === 429) {
        const retry = Number(r.headers.get('retry-after')) || 0;
        await sleep(Math.max(retry * 1000, 600 * Math.pow(2, i)));
        last = new Error(`${path} -> HTTP 429`);
        continue;
      }
      if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e;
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
async function allTasks(chainId, limit = (fn) => fn(), maxPages = 30) {
  const out = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const q = `/tasks?chainId=${chainId}&sort=newest&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const d = await limit(() => getJSON(q));
    const rows = d.tasks || [];
    out.push(...rows);
    if (!d.hasMore || !d.nextCursor) break;
    cursor = d.nextCursor;
  }
  return out;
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
  const limit = limiter(2);
  const perChain = {};
  for (const chainId of CHAINS) {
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
    perChain[chainId] = {
      stats,
      breakdowns,
      series: { '7d': series7, '30d': series30, '90d': series90 },
      heatmap: { mode: heatMode, hourOfWeek: heatHour },
      feed: feed.items || [],
      derived: {
        posters: posterStats(tasks),
        submissions: submissionsPerTask(tasks),
        newestTaskAt: tasks.reduce((m, t) => (t.createdAt > m ? t.createdAt : m), ''),
      },
      openTasks: openTasks(tasks),
    };
  }
  return { fetchedAt: new Date().toISOString(), chains: perChain };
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
