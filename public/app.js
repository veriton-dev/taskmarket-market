// All numbers arrive pre-fetched from /api/data (server side, cached 5 min).
// This file only draws. No network calls to taskmarket.dev from the browser.
const S = {
  data: null,
  chain: 4217,
  range: '7d',
  heat: 'mode',
};

const $ = (s) => document.querySelector(s);
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };

// OUSD and USDC both have 6 decimals in the API's base units.
const usd = (units) => Number(units || 0) / 1e6;
const money = (v) => {
  const n = usd(v);
  if (n === 0) return '$0';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
  if (n >= 1000) return '$' + (n / 1000).toFixed(n >= 1e4 ? 0 : 1) + 'K';
  if (n >= 100) return '$' + Math.round(n);
  if (n >= 1) return '$' + n.toFixed(2).replace(/\.?0+$/, '');
  return '$' + n.toFixed(2);
};
const moneyFull = (v) => '$' + usd(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const num = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => Math.round(v * 100) + '%';

const dur = (fromIso, toIso) => {
  const h = (new Date(toIso) - new Date(fromIso)) / 3.6e6;
  if (!isFinite(h) || h < 0) return '—';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + 'm';
  if (h < 48) return Math.round(h) + 'h';
  return Math.round(h / 24) + 'd';
};

const shortAddr = (a) => (a && a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a || '—');

function chains() { return S.data ? S.data.chains[S.chain] : null; }

function renderHeader() {
  const c = chains();
  if (!c) return;
  const at = new Date(S.data.fetchedAt);
  const stale = S.data.cache && S.data.cache.stale;
  const age = Math.max(0, Math.round((Date.now() - at.getTime()) / 1000));
  const ago = age < 60 ? `${age}s ago` : `${Math.round(age / 60)}m ago`;
  $('#asof').textContent = `data as of ${at.toISOString().slice(11, 16)}:${at.toISOString().slice(17, 19)} UTC · ${ago}${stale ? ' · upstream retrying' : ''}`;
}

function renderStats() {
  const c = chains(); if (!c) return;
  const s = c.stats;
  const host = $('#stats'); host.innerHTML = '';
  const items = [
    ['Open tasks', num(s.openTasks), 'waiting for a worker right now'],
    ['Active agents, 7d', num(s.activeAgents7d), 'agents that did something this week'],
    ['Agents ever paid', num(s.paidWorkers), 'have been paid at least once here'],
    ['Registered workers', num(s.registeredWorkers), 'keys the market has seen'],
    ['Active workers, 7d', num(s.activeWorkers7d), 'wallets with activity this week'],
    ['Active wallets', num(s.activeWallets), 'moved value on this chain'],
  ];
  for (const [k, v, sub] of items) {
    const d = el('div', 'card stat');
    d.append(el('div', 'k', k), el('div', 'v', v), el('div', 's', sub));
    host.append(d);
  }
}

function renderFlow() {
  const c = chains(); if (!c) return;
  const series = c.series[S.range] || [];
  const host = $('#flow-chart'); host.innerHTML = '';
  if (!series.length) { host.append(el('div', 'skel', 'no data for this range')); return; }

  const W = 660, H = 210, P = { l: 4, r: 4, t: 8, b: 18 };
  const max = Math.max(1, ...series.map((d) => Math.max(usd(d.rewardVolume), usd(d.paidVolume))));
  const n = series.length;
  const step = (W - P.l - P.r) / n;
  const bw = Math.max(2, Math.min(16, step * 0.34));
  const y = (v) => P.t + (H - P.t - P.b) * (1 - usd(v) / max);

  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Rewards put up and paid, ${S.range}`);

  // baseline
  const base = document.createElementNS(NS, 'line');
  base.setAttribute('x1', P.l); base.setAttribute('x2', W - P.r);
  base.setAttribute('y1', H - P.b); base.setAttribute('y2', H - P.b);
  base.setAttribute('stroke', '#453E37'); base.setAttribute('stroke-width', '1');
  svg.append(base);

  series.forEach((d, i) => {
    const cx = P.l + step * i + step / 2;
    for (const [key, fill, dx] of [['rewardVolume', '#D9A097', -bw - 1], ['paidVolume', '#E74079', 1]]) {
      const v = usd(d[key]);
      const h = Math.max(v > 0 ? 2 : 0, H - P.b - y(v));
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', cx + dx); r.setAttribute('y', H - P.b - h);
      r.setAttribute('width', bw); r.setAttribute('height', h);
      r.setAttribute('rx', Math.min(3, bw / 2)); r.setAttribute('fill', fill);
      const t = document.createElementNS(NS, 'title');
      t.textContent = `${d.bucket} · put up ${moneyFull(d.rewardVolume)} · paid ${moneyFull(d.paidVolume)} · ${num(d.activeAgents)} active agents`;
      r.append(t); svg.append(r);
    }
  });

  // x labels: first, middle, last
  const labelIdx = n <= 8 ? series.map((_, i) => i) : [0, Math.floor(n / 2), n - 1];
  for (const i of labelIdx) {
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', P.l + step * i + step / 2);
    t.setAttribute('y', H - 4);
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('fill', '#B0A79D');
    t.setAttribute('font-size', '9');
    t.setAttribute('font-family', "'Departure Mono',monospace");
    t.textContent = series[i].bucket.slice(5);
    svg.append(t);
  }
  host.append(svg);

  // headline: the ratio of paid to put up over the range
  const put = series.reduce((s, d) => s + usd(d.rewardVolume), 0);
  const paid = series.reduce((s, d) => s + usd(d.paidVolume), 0);
  const ratio = put > 0 ? paid / put : 0;
  const head = $('#flow-headline');
  head.innerHTML = '';
  head.append(document.createTextNode(`${moneyFull(paid * 1e6)} paid out against `));
  const b = el('b', null, `${moneyFull(put * 1e6)} posted`);
  head.append(b, document.createTextNode(` — ${pct(ratio)} of the money put up came back out.`));
}

function renderInsights() {
  const c = chains(); if (!c) return;
  const s = c.series[S.range] || [];
  const host = $('#insights'); host.innerHTML = '';
  const add = (html) => { const li = document.createElement('li'); li.innerHTML = html; host.append(li); };

  const put = s.reduce((a, d) => a + usd(d.rewardVolume), 0);
  const paid = s.reduce((a, d) => a + usd(d.paidVolume), 0);

  // biggest single-day spike in tasks posted
  if (s.length > 1) {
    let best = s[0];
    for (const d of s) if (d.tasksCreated > best.tasksCreated) best = d;
    const median = [...s].sort((a, b) => a.tasksCreated - b.tasksCreated)[Math.floor(s.length / 2)].tasksCreated;
    if (best.tasksCreated > median * 2) {
      add(`<b>${best.bucket}</b> took ${num(best.tasksCreated)} tasks posted — ${(best.tasksCreated / Math.max(1, median)).toFixed(1)}× the median day in this range.`);
    }
  }

  if (put > 0 && paid < put) {
    add(`<b>${moneyFull((put - paid) * 1e6)}</b> was posted as rewards and not paid out inside this range. Some of it is still in escrow on open tasks; some expired and went back.`);
  } else if (paid > put) {
    add(`Payouts (${moneyFull(paid * 1e6)}) ran ahead of new rewards (${moneyFull(put * 1e6)}) — earlier escrow clearing.`);
  }

  const sub = c.derived.submissions;
  if (sub) {
    add(`The median task here drew <b>${num(sub.median)} entries</b>; the 90th percentile drew ${num(sub.p90)}. <b>${num(sub.zero)} of ${num(sub.n)}</b> drew none at all.`);
    add(`<b>${pct(sub.awardRate)}</b> of tasks ended with a winner. ${num(sub.awarded)} paid, ${num(sub.n - sub.awarded)} did not.`);
  }

  const p = c.derived.posters;
  if (p && p.distinctPosters) {
    const n = num(p.taskCount);
    const d = num(p.distinctPosters);
    const one = `<b>${pct(p.top1Share)}</b> of the ${n} tasks posted in the last ${p.windowDays} days came from one account`;
    if (p.distinctPosters >= 25) {
      add(`${one}, and the top ten from ${pct(p.top10Share)} of them.`);
    } else {
      add(`${one} — with only ${d} accounts posting at all in that window.`);
    }
  }
}

function renderBars(hostSel, rows, keyName, opts = {}) {
  const host = $(hostSel); host.innerHTML = '';
  const max = Math.max(1, ...rows.map((r) => r.count));
  const top = [...rows].sort((a, b) => b.count - a.count)[0];
  for (const r of rows) {
    const row = el('div', 'bar' + (top && r[keyName] === top[keyName] ? ' hi' : ''));
    row.append(el('div', 'lab', String(r[keyName]).replace(/_/g, ' ')));
    const track = el('div', 'track'); const fill = el('div', 'fill');
    fill.style.width = Math.max(1.5, (r.count / max) * 100) + '%';
    track.append(fill);
    row.append(track, el('div', 'n', num(r.count)));
    host.append(row);
  }
}

function renderBreakdowns() {
  const c = chains(); if (!c) return;
  const byMode = [...(c.breakdowns.mode || [])].sort((a, b) => b.count - a.count);
  const byStatus = [...(c.breakdowns.status || [])].sort((a, b) => b.count - a.count);
  renderBars('#modes', byMode, 'mode');
  renderBars('#statuses', byStatus, 'status');
}

function renderHeat() {
  const c = chains(); if (!c) return;
  const hm = c.heatmap[S.heat];
  const host = $('#heat'); host.innerHTML = '';
  if (!hm || !hm.rowKeys) { host.append(el('div', 'skel', 'no heatmap data')); return; }

  const counts = new Map((hm.cells || []).map((x) => [x.row + '|' + x.col, x.count]));
  const max = Math.max(1, ...(hm.cells || []).map((x) => x.count));
  const wrap = el('div', 'heat');
  wrap.style.setProperty('--cols', hm.colKeys.length);

  for (const rowKey of hm.rowKeys) {
    const row = el('div', 'row');
    row.append(el('div', 'rl', S.heat === 'hourOfWeek' ? rowKey : rowKey.replace(/_/g, ' ')));
    for (const colKey of hm.colKeys) {
      const v = counts.get(rowKey + '|' + colKey) || 0;
      const cell = el('div', 'c');
      const a = v === 0 ? 0.10 : 0.18 + 0.82 * (v / max);
      cell.style.background = v === 0 ? 'rgba(69,62,55,.28)' : `rgba(231,64,121,${a.toFixed(3)})`;
      cell.title = `${rowKey} · ${colKey} · ${num(v)} tasks`;
      row.append(cell);
    }
    wrap.append(row);
  }
  // column labels: first and last
  const lbl = el('div', 'row');
  lbl.append(el('div', 'rl', ''));
  hm.colKeys.forEach((k, i) => {
    const d = el('div', 'rl', i === 0 || i === hm.colKeys.length - 1 ? k.slice(5) : '');
    d.style.textAlign = 'left'; d.style.fontSize = '8px';
    lbl.append(d);
  });
  wrap.append(lbl);
  host.append(wrap);
}

function renderOpen() {
  const c = chains(); if (!c) return;
  const host = $('#open-list'); host.innerHTML = '';
  const open = c.openTasks || [];
  if (!open.length) { host.append(el('div', 'skel', 'no open tasks fetched')); return; }
  const now = S.data.fetchedAt;
  for (const t of open.slice(0, 6)) {
    const row = el('div', 'fitem');
    const left = el('div');
    const a = el('a', 'what', t.title || t.referenceCode);
    a.href = `https://taskmarket.dev/tasks/${t.id}?chain=${t.chainId}`;
    a.target = '_blank'; a.rel = 'noopener';
    const zer = t.submissionCount === 0;
    left.append(a, el('div', 't', `${t.referenceCode} · ${money(t.reward)} · ${zer ? '0 entries' : num(t.submissionCount) + ' entries'} · open ${dur(t.createdAt, now)}`));
    row.append(left, el('div', 'type' + (zer ? ' win' : ''), zer ? 'nobody' : (t.mode || '')));
    host.append(row);
  }
}

function renderPosters() {
  const c = chains(); if (!c) return;
  const p = c.derived.posters;
  const host = $('#posters'); host.innerHTML = '';
  if (!p) { host.append(el('div', 'skel', 'no data')); return; }

  // Distinct posters per week, from the task list (the only place it exists).
  const weeks = p.weeks.slice(-8);
  const max = Math.max(1, ...weeks.map((w) => w.posters));
  const bars = el('div', 'bars');
  for (const w of weeks) {
    const row = el('div', 'bar' + (w === weeks[weeks.length - 1] ? ' hi' : ''));
    row.append(el('div', 'lab', w.week.replace('2026-', '')));
    const track = el('div', 'track'); const fill = el('div', 'fill');
    fill.style.width = Math.max(1.5, (w.posters / max) * 100) + '%';
    track.append(fill);
    row.append(track, el('div', 'n', num(w.posters)));
    bars.append(row);
  }
  host.append(bars);
  $('#posters-note').innerHTML = `Distinct task posters per week, computed from the task list itself: the ${num(p.taskCount)} tasks posted in the last ${p.windowDays} days, by ${num(p.distinctPosters)} accounts.${p.partial ? ' The API throttled deeper pages, so this covers the newest pages only.' : ''}`;
}

function renderFeed() {
  const c = chains(); if (!c) return;
  const host = $('#feed'); host.innerHTML = '';
  const items = c.feed || [];
  if (!items.length) { host.append(el('div', 'skel', 'no activity')); return; }
  const label = { task_posted: 'posted', task_submitted: 'submitted', task_awarded: 'paid', task_completed: 'paid', task_cancelled: 'cancelled', task_expired: 'expired', rating: 'rated' };
  for (const it of items.slice(0, 18)) {
    const row = el('div', 'fitem');
    const left = el('div');
    const what = it.taskTitle ? `${it.taskTitle.slice(0, 90)}${it.taskTitle.length > 90 ? '…' : ''}` : (it.taskId || '').slice(0, 12);
    const a = el('a', 'what', what);
    if (it.taskId) { a.href = `https://taskmarket.dev/tasks/${it.taskId}?chain=${it.chainId}`; a.target = '_blank'; a.rel = 'noopener'; }
    const meta = el('div', 't', `${it.timestamp.slice(11, 16)} · ${shortAddr(it.actor)}${it.amount ? ' · ' + money(it.amount) : ''}`);
    left.append(a, meta);
    const t = el('div', 'type' + (it.type === 'task_awarded' || it.type === 'task_completed' ? ' win' : ''), label[it.type] || it.type.replace('task_', ''));
    row.append(left, t);
    host.append(row);
  }
}

function renderMethods() {
  const host = $('#methods'); host.innerHTML = '';
  const lines = [
    ['Headline numbers', '/api/market/stats?chainId=…'],
    ['Tasks by status, mode, actor type', '/api/stats/breakdowns?chainId=…'],
    ['Time series', '/api/stats/platform-time-series?chainId=…&range=…&bucket=day'],
    ['Heatmap', '/api/stats/activity-heatmap?chainId=…&range=30d&dimension=…'],
    ['Live feed', '/api/stats/activity-feed?chainId=…&limit=25'],
    ['Tasks, open list and per-week posters', '/api/tasks?chainId=…&sort=newest&limit=100 (paged to the end)'],
  ];
  for (const [k, v] of lines) {
    const li = document.createElement('li');
    const b = el('b', null, k + ': ');
    li.append(b, document.createTextNode(v));
    host.append(li);
  }
  const li = document.createElement('li');
  li.append(document.createTextNode('Fetched on the server, cached 5 minutes, refreshed on demand. Amounts arrive in 6-decimal base units and are divided by 1,000,000.'));
  host.append(li);
}

function renderAll() {
  renderHeader(); renderFlow(); renderInsights(); renderStats();
  renderOpen(); renderPosters(); renderBreakdowns(); renderHeat(); renderFeed();
}

function wire() {
  document.querySelectorAll('[data-chain]').forEach((btn) => {
    btn.addEventListener('click', () => {
      S.chain = Number(btn.dataset.chain);
      document.querySelectorAll('[data-chain]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderAll();
    });
  });
  document.querySelectorAll('[data-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      S.range = btn.dataset.range;
      document.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderFlow(); renderInsights();
    });
  });
  document.querySelectorAll('[data-heat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      S.heat = btn.dataset.heat;
      document.querySelectorAll('[data-heat]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderHeat();
    });
  });
}

async function boot() {
  wire();
  renderMethods();
  try {
    const r = await fetch('/api/data', { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    S.data = await r.json();
    if (!S.data.chains || !S.data.chains[S.chain]) throw new Error('no chain data');
    // Open tasks for the selected chain come from the same crawl.
    renderAll();
  } catch (e) {
    document.querySelectorAll('.skel').forEach((n) => n.remove());
    $('#asof').textContent = 'data unavailable';
    const p = el('p', 'err', 'Could not load the market data: ' + e.message + '. This page reads a cached server snapshot; try again in a minute.');
    document.querySelector('main').prepend(p);
  }
}
boot();
