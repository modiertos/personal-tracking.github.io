// Reports: tasks completed in a date range, and how many tasks were open over time.
// Charts are plain SVG drawn to the width of their box; every value is also in a table.

import * as store from './store.js';
import * as meteo from './meteo.js';
import { iso, startOfDay, addDays, weekStart, fmt } from './dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 864e5;

export const RANGES = [
  { id: '7', name: '7 days', days: 7 },
  { id: '30', name: '30 days', days: 30 },
  { id: '90', name: '90 days', days: 90 },
  { id: '365', name: 'Year', days: 365 },
  { id: 'custom', name: 'Custom' },
];

export function rangeDates(id, custom) {
  const today = startOfDay(new Date());
  const r = RANGES.find((x) => x.id === id);
  if (r?.days) return { from: addDays(today, -(r.days - 1)), to: today };
  let from = custom.from ? startOfDay(new Date(`${custom.from}T00:00`)) : addDays(today, -29);
  let to = custom.to ? startOfDay(new Date(`${custom.to}T00:00`)) : today;
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

// ─── Numbers ─────────────────────────────────────────────

function daysBetween(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function bucketsFor(days) {
  const unit = days.length <= 31 ? 'day' : days.length <= 180 ? 'week' : 'month';
  const map = new Map();
  for (const d of days) {
    const start = unit === 'day' ? d : unit === 'week' ? weekStart(d) : new Date(d.getFullYear(), d.getMonth(), 1);
    const key = iso(start);
    if (!map.has(key)) {
      const label = unit === 'month' ? fmt(start, { month: 'short' }) : fmt(start, { day: 'numeric', month: 'short' });
      const long = unit === 'day' ? fmt(start, { weekday: 'short', day: 'numeric', month: 'short' })
        : unit === 'week' ? `Week of ${fmt(start, { day: 'numeric', month: 'short' })}` : fmt(start, { month: 'long', year: 'numeric' });
      map.set(key, { key, label, long, value: 0 });
    }
  }
  return { unit, list: [...map.values()], keyOf: (d) => iso(unit === 'day' ? d : unit === 'week' ? weekStart(d) : new Date(d.getFullYear(), d.getMonth(), 1)) };
}

function completedIn(from, to) {
  const end = addDays(to, 1).getTime();
  return [...store.tasks.values()].filter((t) => {
    if (!t.completed_at) return false;
    const at = Date.parse(t.completed_at);
    return at >= from.getTime() && at < end;
  });
}

// Open = created, not yet completed and not deleted, at the end of that day.
function openSeries(days) {
  const all = [...store.tasks.values()].map((t) => ({
    c: Date.parse(t.created_at), done: t.completed_at ? Date.parse(t.completed_at) : Infinity, del: t.deleted_at ? Date.parse(t.deleted_at) : Infinity,
  }));
  const now = Date.now();
  return days.map((d) => {
    const at = Math.min(now, d.getTime() + DAY - 1);
    let n = 0;
    for (const t of all) if (t.c <= at && t.done > at && t.del > at) n++;
    return n;
  });
}

// Tasks in the Backlog lane, from the daily record. A day without a record keeps the last
// known number (the record is written whenever the app is open and the numbers change).
function backlogSeries(days) {
  const rows = [...store.snapshots.values()].sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length) return { values: days.map(() => null), since: null };
  let i = 0, last = null;
  const values = days.map((d) => {
    const key = iso(d);
    while (i < rows.length && rows[i].day <= key) last = rows[i++].backlog;
    return last;
  });
  return { values, since: rows[0].day };
}

// Overall weather (your 1–10 ratings). The day's value is the average of its morning and evening
// ratings (or the only one given); the filter shows just the mornings or just the evenings.
// Up to 90 days: one point per day; longer: weekly averages.
const WEATHER_VIEWS = [
  { id: 'day', name: 'All day', series: 'Day average', periods: ['am', 'pm'] },
  { id: 'am', name: 'Morning', series: 'Morning', periods: ['am'] },
  { id: 'pm', name: 'Evening', series: 'Evening', periods: ['pm'] },
];
let weatherView = 'day'; // kept while the app is open, so a background redraw doesn't reset it

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

const weatherData = (days, periods) =>
  averages(days, (d) => mean(periods.map((p) => store.getRating(iso(d), p)).filter((x) => x != null)));

function averages(days, valueOf) {
  const unit = days.length <= 90 ? 'day' : 'week';
  const round = (v) => (v == null ? null : Math.round(v * 10) / 10);
  const groups = new Map();
  const all = [];
  for (const d of days) {
    const start = unit === 'day' ? d : weekStart(d);
    const key = iso(start);
    if (!groups.has(key)) groups.set(key, { start, vals: [] });
    const v = valueOf(d);
    if (v != null) { groups.get(key).vals.push(v); all.push(v); }
  }
  const list = [...groups.values()];
  return {
    unit,
    labels: list.map((g) => fmt(g.start, { day: 'numeric', month: 'short' })),
    longs: list.map((g) => (unit === 'day' ? fmt(g.start, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : `Week of ${fmt(g.start, { day: 'numeric', month: 'short', year: 'numeric' })}`)),
    values: list.map((g) => round(mean(g.vals))),
    avg: round(mean(all)),
    rated: all.length,
  };
}

// ─── Charts ──────────────────────────────────────────────

function niceMax(v) {
  if (v <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= v) return m * step;
  return 10 * step;
}

function axis(left, right, top, plotH, max, fixed) {
  const ticks = fixed || [0, max / 4, max / 2, (3 * max) / 4, max].filter((t) => Number.isInteger(t));
  return ticks.map((t) => {
    const y = top + plotH - (t / max) * plotH;
    return `<line class="grid${t === 0 ? ' base' : ''}" x1="${left}" x2="${right}" y1="${y}" y2="${y}"/><text class="ylab" x="${left - 6}" y="${y + 3.5}" text-anchor="end">${t}</text>`;
  }).join('');
}

function xLabels(labels, xOf, plotW, y) {
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(plotW / 58))));
  return labels.map((l, i) => (i % every === 0 ? `<text class="xlab" x="${xOf(i)}" y="${y}" text-anchor="middle">${esc(l)}</text>` : '')).join('');
}

const M = { l: 34, r: 10, t: 10, b: 24 };
const H = 190;

function barChart(box, data) {
  const W = Math.max(260, box.clientWidth);
  const plotW = W - M.l - M.r, plotH = H - M.t - M.b;
  const max = niceMax(Math.max(...data.map((d) => d.value), 1));
  const band = plotW / data.length;
  const bw = Math.max(2, Math.min(28, band * 0.72));
  const xc = (i) => M.l + band * i + band / 2;
  const bars = data.map((d, i) => {
    if (!d.value) return '';
    const h = (d.value / max) * plotH, x = xc(i) - bw / 2, y = M.t + plotH - h, r = Math.min(4, bw / 2, h);
    return `<path class="bar" d="M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${y + h}Z"/>`;
  }).join('');
  const hits = data.map((d, i) => `<rect class="hit" data-i="${i}" x="${M.l + band * i}" y="${M.t}" width="${band}" height="${plotH}" tabindex="-1"/>`).join('');
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Tasks completed per ${data.unit}">
    ${axis(M.l, W - M.r, M.t, plotH, max)}${bars}${xLabels(data.map((d) => d.label), xc, plotW, H - 6)}${hits}</svg><div class="tip" hidden></div>`;
  const tip = box.querySelector('.tip');
  const show = (i, x) => {
    const d = data[i];
    tip.replaceChildren(row(null, String(d.value), d.value === 1 ? 'task completed' : 'tasks completed'), head(d.long));
    place(box, tip, x);
  };
  box.querySelectorAll('.hit').forEach((h) => {
    h.addEventListener('pointerenter', () => { show(+h.dataset.i, xc(+h.dataset.i)); h.classList.add('on'); });
    h.addEventListener('pointerleave', () => { tip.hidden = true; h.classList.remove('on'); });
  });
}

function lineChart(box, labels, longs, series, opts = {}) {
  const W = Math.max(260, box.clientWidth);
  const plotW = W - M.l - M.r, plotH = H - M.t - M.b;
  const vals = series.flatMap((s) => s.values).filter((v) => v != null);
  const max = opts.max ?? niceMax(Math.max(...vals, 1));
  const n = labels.length;
  const step = n > 1 ? plotW / (n - 1) : 0;
  const xOf = (i) => (n > 1 ? M.l + step * i : M.l + plotW / 2);
  const yOf = (v) => M.t + plotH - (v / max) * plotH;
  const paths = series.map((s) => {
    let d = '', pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`;
      pen = true;
    });
    // A point with no neighbours (e.g. one rated day between gaps) gets a dot so it is visible.
    const lone = s.values.map((v, i) => (v != null && s.values[i - 1] == null && s.values[i + 1] == null
      ? `<circle class="dot" cx="${xOf(i)}" cy="${yOf(v)}" r="4" style="fill:${s.color}"/>` : '')).join('');
    return `<path class="line" style="stroke:${s.color}" d="${d}"/>${lone}`;
  }).join('');
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(opts.label || 'Open tasks per day')}">
    ${axis(M.l, W - M.r, M.t, plotH, max, opts.ticks)}${paths}${xLabels(labels, xOf, plotW, H - 6)}
    <line class="cross" x1="0" x2="0" y1="${M.t}" y2="${M.t + plotH}" hidden/>
    ${series.map((s, k) => `<circle class="hover-dot" data-k="${k}" r="4.5" style="fill:${s.color}" hidden/>`).join('')}
    <rect class="hit" x="${M.l - step / 2}" y="${M.t}" width="${plotW + step}" height="${plotH}"/></svg><div class="tip" hidden></div>`;
  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), cross = box.querySelector('.cross');
  const dots = [...box.querySelectorAll('.hover-dot')];
  const hit = box.querySelector('.hit');
  hit.addEventListener('pointermove', (e) => {
    const x = e.clientX - svg.getBoundingClientRect().left;
    const i = Math.max(0, Math.min(n - 1, n > 1 ? Math.round((x - M.l) / step) : 0));
    const cx = xOf(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.hidden = false;
    const rows = [];
    series.forEach((s, k) => {
      const v = s.values[i];
      dots[k].hidden = v == null;
      if (v != null) { dots[k].setAttribute('cx', cx); dots[k].setAttribute('cy', yOf(v)); }
      rows.push(row(s.color, v == null ? (opts.empty || '–') : String(v), s.name));
    });
    tip.replaceChildren(...rows, head(longs[i]));
    place(box, tip, cx);
  });
  hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.hidden = true; dots.forEach((d) => { d.hidden = true; }); });
}

export function row(color, value, label) {
  const r = document.createElement('div');
  r.className = 'tip-row';
  if (color) { const k = document.createElement('span'); k.className = 'key'; k.style.background = color; r.append(k); }
  const b = document.createElement('strong'); b.textContent = value;
  const t = document.createElement('span'); t.textContent = label;
  r.append(b, t);
  return r;
}
export function head(text) { const h = document.createElement('div'); h.className = 'tip-head'; h.textContent = text; return h; }
export function place(box, tip, x) {
  tip.hidden = false;
  const w = tip.offsetWidth;
  tip.style.left = `${Math.max(0, Math.min(box.clientWidth - w, x - w / 2))}px`;
}

// ─── Page ────────────────────────────────────────────────

export function renderReports(root, range) {
  const { from, to } = range;
  const days = daysBetween(from, to);
  const span = `${fmt(from, { day: 'numeric', month: 'short', year: from.getFullYear() === to.getFullYear() ? undefined : 'numeric' })} – ${fmt(to, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  // Completed
  const done = completedIn(from, to);
  const b = bucketsFor(days);
  for (const t of done) { const k = b.keyOf(startOfDay(new Date(t.completed_at))); const x = b.list.find((y) => y.key === k); if (x) x.value++; }
  b.list.unit = b.unit;
  const best = b.list.reduce((m, x) => (x.value > (m?.value ?? 0) ? x : m), null);
  const perDay = done.length / days.length;
  const rate = perDay >= 1 || days.length < 14 ? `${perDay.toFixed(1)} a day` : `${(perDay * 7).toFixed(1)} a week`;
  const byCat = new Map();
  for (const t of done) { const c = store.catById(t.category_id); const k = c ? c.id : ''; byCat.set(k, (byCat.get(k) || 0) + 1); }
  const catRows = [...byCat.entries()].sort((a, z) => z[1] - a[1]).map(([id, n]) => {
    const c = id ? store.catById(id) : null;
    return `<li><span class="cdot" style="background:${c ? `var(--c-${c.color})` : 'var(--line)'}"></span><span class="cname">${esc(c ? c.name : 'No category')}</span><strong>${n}</strong></li>`;
  }).join('');

  // Open over time
  const labels = days.map((d) => fmt(d, { day: 'numeric', month: 'short' }));
  const longs = days.map((d) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const open = openSeries(days);
  const backlog = backlogSeries(days);
  const delta = open.at(-1) - open[0];
  const series = [
    { name: 'All open tasks', color: 'var(--s1)', values: open },
    { name: 'In the Backlog lane', color: 'var(--s2)', values: backlog.values },
  ];
  const backlogNote = !backlog.since ? 'The Backlog lane is recorded from today on, so its line starts once there is a day to show.'
    : backlog.since > iso(from) ? `The Backlog lane has been recorded since ${fmt(new Date(`${backlog.since}T00:00`), { day: 'numeric', month: 'short', year: 'numeric' })}.` : '';

  root.innerHTML = `
    <section class="rcard" aria-labelledby="r-done">
      <h2 id="r-done">Completed</h2>
      <p class="rspan">${span}</p>
      <div class="hero"><strong>${done.length}</strong><span>${done.length === 1 ? 'task' : 'tasks'} completed</span></div>
      <p class="rsub">${done.length ? `About ${rate}.${best && best.value > 1 ? ` Best ${b.unit}: ${esc(best.long)} (${best.value}).` : ''}` : 'Nothing completed in this period yet.'}</p>
      <div class="chart" id="chartDone"></div>
      ${catRows ? `<h3>By category</h3><ul class="cats">${catRows}</ul>` : ''}
      <details class="rtable"><summary>Show as table</summary><table><thead><tr><th>${b.unit === 'day' ? 'Day' : b.unit === 'week' ? 'Week' : 'Month'}</th><th>Completed</th></tr></thead>
        <tbody>${b.list.map((x) => `<tr><td>${esc(x.long)}</td><td>${x.value}</td></tr>`).join('')}</tbody></table></details>
    </section>
    <section class="rcard" aria-labelledby="r-open">
      <h2 id="r-open">Open tasks over time</h2>
      <p class="rspan">${span}</p>
      <div class="hero"><strong>${open.at(-1)}</strong><span>open at the end of the period${days.length > 1 ? ` · ${delta > 0 ? '+' : delta < 0 ? '−' : '±'}${Math.abs(delta)} since ${esc(labels[0])}` : ''}</span></div>
      <div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('')}</div>
      <div class="chart" id="chartOpen"></div>
      ${backlogNote ? `<p class="rnote">${backlogNote}</p>` : ''}
      <details class="rtable"><summary>Show as table</summary><table><thead><tr><th>Day</th><th>All open</th><th>Backlog lane</th></tr></thead>
        <tbody>${days.map((d, i) => `<tr><td>${esc(longs[i])}</td><td>${open[i]}</td><td>${backlog.values[i] ?? '–'}</td></tr>`).join('')}</tbody></table></details>
    </section>
    <section class="rcard" aria-labelledby="r-weather">
      <h2 id="r-weather">Overall weather</h2>
      <p class="rspan">${span}</p>
      <div id="weatherBody"></div>
      <div class="meteo" id="meteoBody"></div>
    </section>`;

  barChart(root.querySelector('#chartDone'), b.list);
  renderWeather(root.querySelector('#weatherBody'), days);
  renderMeteo(root.querySelector('#meteoBody'), days);
  lineChart(root.querySelector('#chartOpen'), labels, longs, series);
}

function renderWeather(box, days) {
  const view = WEATHER_VIEWS.find((v) => v.id === weatherView);
  if (weatherData(days, ['am', 'pm']).avg == null) {
    box.innerHTML = '<p class="rsub">No ratings in this period yet. Tap <b>Weather</b> next to Morning or Evening at the top to rate the day from 1 to 10.</p>';
    return;
  }
  const w = weatherData(days, view.periods);
  const tableOpen = box.querySelector('details')?.open;
  box.innerHTML = `
    <div class="wfilter" role="group" aria-label="Part of the day">${WEATHER_VIEWS.map((v) => `<button class="chip" type="button" data-weather="${v.id}" aria-pressed="${v === view}">${v.name}</button>`).join('')}</div>
    <div class="hero"><strong>${w.avg == null ? '–' : w.avg.toFixed(1)}</strong><span>${view.id === 'day' ? '' : `${view.name.toLowerCase()} `}average out of 10</span></div>
    <p class="rsub">Rated on ${w.rated} of ${days.length} days${w.unit === 'week' ? ' · chart shows weekly averages' : ''}</p>
    <div class="chart" id="chartWeather"></div>
    <details class="rtable"${tableOpen ? ' open' : ''}><summary>Show as table</summary><table><thead><tr><th>${w.unit === 'day' ? 'Day' : 'Week'}</th><th>${view.series}</th></tr></thead>
      <tbody>${w.longs.map((l, i) => `<tr><td>${esc(l)}</td><td>${w.values[i] ?? '–'}</td></tr>`).join('')}</tbody></table></details>`;
  lineChart(box.querySelector('#chartWeather'), w.labels, w.longs, [{ name: view.series, color: 'var(--s1)', values: w.values }],
    { max: 10, ticks: [0, 2, 4, 6, 8, 10], empty: 'not rated', label: `Weather, ${view.series.toLowerCase()}` });
  box.querySelectorAll('[data-weather]').forEach((b) => b.addEventListener('click', () => {
    weatherView = b.dataset.weather;
    renderWeather(box, days);
    box.querySelector(`[data-weather="${weatherView}"]`).focus();
  }));
}

// Weather-sensitivity index for Warsaw, on the same days and scale as your own ratings above.
function renderMeteo(box, days) {
  drawMeteo(box, days, 'loading');
  meteo.load(days[0], days.at(-1)).then((ok) => { if (box.isConnected) drawMeteo(box, days, ok ? 'ready' : 'failed'); });
}

function drawMeteo(box, days, state) {
  const m = averages(days, (d) => meteo.get(iso(d)));
  const title = '<h3>Weather sensitivity index · Warsaw</h3>';
  const failed = 'Some weather data could not be downloaded. Open Reports again in a minute, with an internet connection.';
  if (m.avg == null) {
    box.innerHTML = `${title}<p class="rsub" role="status">${state === 'loading' ? 'Loading weather data…' : state === 'failed' ? failed : 'No weather data for this period.'}</p>`;
    return;
  }
  const now = meteo.get(iso(new Date()));
  const showToday = now != null && iso(days.at(-1)) >= iso(new Date());
  const tableOpen = box.querySelector('details')?.open;
  box.innerHTML = `${title}
    <div class="hero"><strong>${m.avg.toFixed(1)}</strong><span>average out of 10${showToday ? ` · today ${now} (${meteo.levelOf(now)})` : ''}</span></div>
    <p class="rsub">1 = calm, 10 = hardest on weather-sensitive people${m.unit === 'week' ? ' · chart shows weekly averages' : ''}</p>
    <div class="chart" id="chartMeteo"></div>
    ${state === 'failed' ? `<p class="rnote" role="status">${failed}</p>` : ''}
    <p class="rnote">An estimate from changes in pressure and temperature, wind gusts and heat; not a medical index. Today includes the forecast. Data: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.</p>
    <details class="rtable"${tableOpen ? ' open' : ''}><summary>Show as table</summary><table><thead><tr><th>${m.unit === 'day' ? 'Day' : 'Week'}</th><th>Index</th></tr></thead>
      <tbody>${m.longs.map((l, i) => `<tr><td>${esc(l)}</td><td>${m.values[i] ?? '–'}</td></tr>`).join('')}</tbody></table></details>`;
  lineChart(box.querySelector('#chartMeteo'), m.labels, m.longs, [{ name: 'Sensitivity index', color: 'var(--s2)', values: m.values }],
    { max: 10, ticks: [0, 2, 4, 6, 8, 10], empty: 'no data', label: 'Weather sensitivity index for Warsaw' });
}
