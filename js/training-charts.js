// Progress charts for Training: weight, push-ups, lifts against the plan, other measurements.
// The numbers are plain functions (tested); drawing is SVG on a real time axis, like Reports.

import { iso, today, parseDay, addDays, fmt } from './dates.js';
import { row, head, place } from './reports.js';
import { metric, METRICS, bestSet } from './training-rules.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLOR = 'var(--s1)';
const long = (day) => fmt(parseDay(day), { day: 'numeric', month: 'short', year: 'numeric' });
const round = (v) => Math.round(v * 10) / 10;

// ─── Numbers ─────────────────────────────────────────────

// One point per workout: the best set. For weights, `solid` is false when the reps of that
// weight were not recorded: it is the heaviest try, not a working set.
export function liftPoints(workouts, key, unit) {
  return workouts.filter((w) => w.status === 'done').flatMap((w) => {
    const sets = w.exercises.filter((e) => e.exercise === key).flatMap((e) => e.sets || []);
    const best = bestSet(sets, unit);
    if (!best) return [];
    const solid = unit !== 'kg' || sets.some((s) => s.kg === best.kg && s.reps != null);
    return [{ day: w.day, value: best[unit], solid, note: unit !== 'kg' ? w.title : solid ? `${best.kg} kg × ${best.reps}` : 'reps not recorded' }];
  }).sort((a, b) => a.day.localeCompare(b.day));
}

// One line per measurement: one value a day, whatever the device. If a day has several, the
// fasted one wins, otherwise the last one entered.
export function dayPoints(measurements, key) {
  const map = new Map();
  for (const m of measurements.filter((x) => x.metric === key).sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))) {
    const had = map.get(m.day);
    if (!had || m.fasted === true || had.fasted !== true) map.set(m.day, m);
  }
  return [...map.values()].map((m) => ({ day: m.day, value: m.value, solid: true, note: measureNote(m) })).sort((a, b) => a.day.localeCompare(b.day));
}
const measureNote = (m) => [m.metric !== 'weight' ? '' : m.fasted === true ? 'fasted' : m.fasted === false ? 'not fasted' : '', m.device].filter(Boolean).join(', ');

// The plan on a day, on the straight line between two plan points. Null outside the plan.
export function planAt(plan, day) {
  const i = plan.findIndex((p) => p.day >= day);
  if (i < 0 || (i === 0 && plan[0].day !== day)) return null;
  const b = plan[i];
  if (b.day === day) return { plan: b.plan, min: b.min, max: b.max };
  const a = plan[i - 1], f = (parseDay(day) - parseDay(a.day)) / (parseDay(b.day) - parseDay(a.day));
  const mix = (k) => (a[k] == null || b[k] == null ? null : round(a[k] + (b[k] - a[k]) * f));
  return { plan: mix('plan'), min: mix('min'), max: mix('max') };
}
export function againstPlan(point, plan) {
  const p = point && planAt(plan, point.day);
  if (!p || p.min == null || p.max == null) return '';
  return point.value > p.max ? 'above the planned range' : point.value < p.min ? 'below the planned range' : 'within the planned range';
}

// Round axis numbers around the data (not from zero: these are points, not bars).
export function scale(values) {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const rough = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= rough);
  const min = Math.min(...values) >= 0 ? Math.max(0, Math.floor(lo / step) * step) : Math.floor(lo / step) * step;
  const ticks = [];
  for (let i = 0; min + (i - 1) * step < hi; i++) ticks.push(Number((min + i * step).toFixed(6)));
  return { min, max: ticks.at(-1), ticks };
}

// ─── Drawing ─────────────────────────────────────────────

const M = { l: 38, r: 12, t: 10, b: 24 }, H = 210;

// chart: { series: [{name, color, points, line}], plan, unit, label, from, to }
function draw(box, c) {
  const W = Math.max(260, box.clientWidth), pw = W - M.l - M.r, ph = H - M.t - M.b;
  const t0 = +parseDay(c.from), t1 = +parseDay(c.to);
  const x = (day) => M.l + ((parseDay(day) - t0) / Math.max(1, t1 - t0)) * pw;
  const inside = (p) => p.day >= c.from && p.day <= c.to;
  const series = c.series.map((s) => ({ ...s, points: s.points.filter(inside), line: (s.line || []).filter(inside) }));
  // The plan is cut at the edges of the chart, not dropped to the next plan point.
  const edges = [c.from, c.to].filter((d) => !c.plan.some((p) => p.day === d)).map((d) => ({ day: d, ...planAt(c.plan, d) })).filter((p) => p.plan != null);
  const plan = [...c.plan.filter(inside), ...edges].sort((a, b) => a.day.localeCompare(b.day));
  const { min, max, ticks } = scale([...series.flatMap((s) => [...s.points, ...s.line].map((p) => p.value)), ...plan.flatMap((p) => [p.plan, p.min, p.max])].filter((v) => v != null));
  const y = (v) => M.t + ph - ((v - min) / (max - min)) * ph;
  const path = (pts, v) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(v(p)).toFixed(1)}`).join('');
  const band = plan.filter((p) => p.min != null && p.max != null);

  // Months along the bottom, as many as fit.
  const months = [];
  for (let d = new Date(parseDay(c.from).getFullYear(), parseDay(c.from).getMonth(), 1); +d <= t1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) if (+d >= t0) months.push(d);
  const every = Math.max(1, Math.ceil(months.length / Math.floor(pw / 46)));
  const now = iso(today());

  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(c.label)}">
    ${ticks.map((t) => `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y(t)}" y2="${y(t)}"/><text class="ylab" x="${M.l - 6}" y="${y(t) + 3.5}" text-anchor="end">${t}</text>`).join('')}
    ${months.map((d, i) => (i % every ? '' : `<text class="xlab" x="${Math.min(W - M.r - 10, x(iso(d)))}" y="${H - 6}" text-anchor="middle">${esc(fmt(d, d.getMonth() === 0 ? { month: 'short', year: '2-digit' } : { month: 'short' }))}</text>`)).join('')}
    ${band.length > 1 ? `<path class="plan-band" d="${path(band, (p) => p.max)}${path([...band].reverse(), (p) => p.min).replace('M', 'L')}Z"/>` : ''}
    ${plan.length > 1 ? `<path class="plan-line" d="${path(plan, (p) => p.plan)}"/>` : ''}
    ${now > c.from && now < c.to ? `<line class="now-line" x1="${x(now)}" x2="${x(now)}" y1="${M.t}" y2="${M.t + ph}"/>` : ''}
    ${series.map((s) => (s.line.length > 1 ? `<path class="line" style="stroke:${s.color}" d="${path(s.line, (p) => p.value)}"/>` : '')).join('')}
    ${series.map((s) => s.points.map((p) => `<circle class="${p.solid ? 'dot' : 'dot open'}" cx="${x(p.day)}" cy="${y(p.value)}" r="${p.solid ? 4.5 : 4}" style="${p.solid ? 'fill' : 'stroke'}:${s.color}"/>`).join('')).join('')}
    <line class="cross" x1="0" x2="0" y1="${M.t}" y2="${M.t + ph}" hidden/>
    <rect class="hit" x="${M.l - 8}" y="${M.t}" width="${pw + 16}" height="${ph}"/></svg><div class="tip" hidden></div>`;

  // Hover or tap: the nearest day that has a measurement or a plan point.
  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), cross = box.querySelector('.cross'), hit = box.querySelector('.hit');
  const days = [...new Set([...series.flatMap((s) => s.points.map((p) => p.day)), ...c.plan.filter(inside).map((p) => p.day)])];
  const show = (e) => {
    if (!days.length) return;
    const px = e.clientX - svg.getBoundingClientRect().left;
    const day = days.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
    const rows = series.flatMap((s) => s.points.filter((p) => p.day === day).map((p) => row(s.color, `${p.value} ${c.unit}`, p.note || (series.length > 1 ? s.name : ''))));
    const p = planAt(c.plan, day);
    if (p) rows.push(row('var(--muted)', `${p.plan} ${c.unit}`, `plan${p.min != null && p.min !== p.max ? ` (${p.min}–${p.max})` : ''}`));
    tip.replaceChildren(...rows, head(long(day)));
    cross.setAttribute('x1', x(day)); cross.setAttribute('x2', x(day)); cross.removeAttribute('hidden');
    place(box, tip, x(day));
  };
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('hidden', ''); });
}

// ─── Page ────────────────────────────────────────────────

const RANGES = [['90', '3 months', 90], ['365', 'Year', 365], ['all', 'All']];
const AHEAD = 120;   // how far into the plan the chart looks
let range = '365';   // kept while the app is open
let extra = '';

const key = (cls, color, text) => `<span><i class="${cls}" style="--k:${color}"></i>${esc(text)}</span>`;

// data: { workouts, measurements, points, exercise(key), exercises }
export function renderProgress(root, data) {
  const opened = new Set([...root.querySelectorAll('details[open]')].map((d) => d.dataset.card));
  const planFor = (...keys) => data.points.filter((p) => keys.includes(p.metric) && p.plan != null).sort((a, b) => a.day.localeCompare(b.day));
  const now = iso(today());
  const charts = [];

  const card = (id, title, c, hero, sub, picker = '') => {
    const all = c.series.flatMap((s) => s.points);
    const rows = (c.rows || all).slice().sort((a, b) => b.day.localeCompare(a.day));
    const first = [...all.map((p) => p.day), ...c.plan.map((p) => p.day), now].sort()[0];
    const back = RANGES.find((r) => r[0] === range)[2];
    const start = back ? iso(addDays(today(), -back)) : first;
    const lastPlan = c.plan.map((p) => p.day).filter((d) => d > now).at(-1);
    const ahead = iso(addDays(today(), AHEAD));
    // Start at the first data (a little earlier), never before the chosen range.
    c.from = iso(addDays(parseDay(first > start ? first : start), -4));
    c.to = iso(addDays(parseDay(lastPlan ? (lastPlan < ahead ? lastPlan : ahead) : now), 3));
    const seen = all.filter((p) => p.day >= c.from);
    const open = seen.some((p) => !p.solid);
    const legend = [
      open ? key('kopen', 'var(--muted)', c.openName) : '',
      c.plan.length ? key('kplan', 'var(--muted)', 'Plan and its range') : '',
    ].filter(Boolean).join('');
    const drawable = seen.length || c.plan.length;
    if (drawable) charts.push([id, c]);
    return `<section class="rcard tchart" aria-labelledby="tc-${id}">
      ${picker || `<h2 id="tc-${id}">${esc(title)}</h2>`}
      ${hero ? `<div class="hero"><strong>${esc(hero[0])}</strong><span>${esc(hero[1])}</span></div>` : ''}
      ${sub ? `<p class="rsub">${esc(sub)}</p>` : ''}
      ${drawable ? `${legend ? `<div class="legend">${legend}</div>` : ''}<div class="chart" id="chart-${id}"></div>` : `<p class="rsub">Nothing in this period.</p>`}
      ${rows.length ? `<details class="rtable" data-card="${id}" ${opened.has(id) ? 'open' : ''}><summary>${c.rows ? 'All results · tap to edit' : 'All results'}</summary><table><thead><tr><th>Day</th><th>${esc(c.unit)}</th><th>Details</th></tr></thead>
        <tbody>${rows.map((p) => `<tr><td>${p.id ? `<button type="button" class="linkbtn" data-tm="${p.id}">${long(p.day)}</button>` : long(p.day)}</td><td>${p.value}</td><td>${esc(p.note)}</td></tr>`).join('')}</tbody></table></details>` : ''}
    </section>`;
  };

  const measureCard = (id, k, picker) => {
    const m = metric(k), points = dayPoints(data.measurements, k), plan = planFor(k, m.source), last = points.at(-1);
    const rows = data.measurements.filter((x) => x.metric === k).map((x) => ({ id: x.id, day: x.day, value: x.value, note: measureNote(x) }));
    const vs = againstPlan(last, plan);
    return card(id, m.name, { series: [{ name: m.name, color: COLOR, points, line: points }], rows, plan, unit: m.unit, label: `${m.name} over time` },
      last && [`${last.value} ${m.unit}`.trim(), `${long(last.day)}${vs && ` · ${vs}`}`], last ? '' : 'Nothing yet. Add one with +.', picker);
  };
  const liftCard = (id, k, picker) => {
    const ex = data.exercise(k), points = liftPoints(data.workouts, k, ex.unit), plan = planFor(k);
    const last = points.at(-1), good = points.filter((p) => p.solid).at(-1);
    const vs = againstPlan(good, plan);
    const unit = ex.unit;
    return card(id, ex.name, { series: [{ name: ex.name, color: COLOR, points, line: points.filter((p) => p.solid) }], plan, unit, label: `${ex.name}: best set of each workout`, openName: 'Reps not recorded' },
      last && [`${(good || last).value} ${unit}`, `${unit === 'kg' ? 'heaviest set of the workout' : 'best set of the workout'}, ${long((good || last).day)}${vs && ` · ${vs}`}`],
      !last ? 'Not logged yet.' : !good ? 'Reps not recorded, so it is shown as a try.' : last !== good ? `Since then ${last.value} ${unit} on ${long(last.day)}, reps not recorded, so it is shown as a try.` : '', picker);
  };

  const planned = [...new Set(data.points.map((p) => p.metric))].filter((k) => !METRICS.some((m) => m.key === k || m.source === k));
  const lifts = data.exercises.filter((e) => !planned.includes(e.key) && ['kg', 'reps', 'sec'].includes(e.unit) && liftPoints(data.workouts, e.key, e.unit).length);
  const others = METRICS.filter((m) => !['weight', 'pushups_max'].includes(m.key) && data.measurements.some((x) => x.metric === m.key));
  const options = [...lifts.map((e) => [`e:${e.key}`, e.name]), ...others.map((m) => [`m:${m.key}`, `${m.name}${m.unit ? ` (${m.unit})` : ''}`])];
  if (!options.some(([v]) => v === extra)) extra = options[0]?.[0] || '';
  const opt = (list) => list.map(([v, n]) => `<option value="${esc(v)}" ${v === extra ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const picker = `<div class="field"><label for="tc-pick" id="tc-more">More</label><select id="tc-pick">
    <optgroup label="Exercises">${opt(options.filter(([v]) => v[0] === 'e'))}</optgroup><optgroup label="Measurements">${opt(options.filter(([v]) => v[0] === 'm'))}</optgroup></select></div>`;

  root.innerHTML = `<div class="wfilter" role="group" aria-label="Period">${RANGES.map(([id, n]) => `<button class="chip" type="button" data-prange="${id}" aria-pressed="${range === id}">${n}</button>`).join('')}</div>
    <div class="tcharts">${measureCard('weight', 'weight')}${planned.map((k) => liftCard(`lift-${k}`, k)).join('')}${data.measurements.some((x) => x.metric === 'pushups_max') ? measureCard('pushups', 'pushups_max') : ''}
    ${extra ? (extra[0] === 'e' ? liftCard('more', extra.slice(2), picker) : measureCard('more', extra.slice(2), picker)) : ''}</div>`;
  for (const [id, c] of charts) draw(document.getElementById(`chart-${id}`), c);

  const again = (focus) => { const y = root.scrollTop; renderProgress(root, data); root.scrollTop = y; root.querySelector(focus)?.focus(); };
  root.querySelectorAll('[data-prange]').forEach((b) => b.addEventListener('click', () => { range = b.dataset.prange; again(`[data-prange="${range}"]`); }));
  root.querySelector('#tc-pick')?.addEventListener('change', (e) => { extra = e.target.value; again('#tc-pick'); });
}
