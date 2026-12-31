// The Training section: week plan, workout log, measurements, templates, import.
// app.js passes in its helpers (sheets, toasts, escaping) through init().

import * as store from './store.js';
import * as training from './training.js';
import { renderProgress } from './training-charts.js';
import * as coachUI from './coach-ui.js';
import { today, iso, parseDay, addDays, weekStart, weekEnd, fmt } from './dates.js';
import {
  METRICS, metric, doneInWeek, isPast, isOptional, prefillSets, shorten, setsText, planText,
  kgText, repsText, num, parseKg, parseReps, LEG_REST_DAYS,
} from './training-rules.js';

const VIEWS = [['week', 'Week'], ['coach', 'Coach'], ['progress', 'Progress'], ['history', 'History'], ['measure', 'Measurements'], ['plan', 'Templates']];
const FEEL = [['easy', 'Easy'], ['good', 'Some left'], ['hard', 'Hard']];
const PARTS = ['morning', 'late morning', 'afternoon', 'evening'];
const SET_FIELDS = { kg: [['kg', 'kg'], ['reps', 'reps']], reps: [['reps', 'reps']], sec: [['sec', 'sec']], min: [['min', 'min']], check: [] };

let $, $$, esc, openLayer, closeSheet, toast, visible;
let view = 'week';
let week = 0;          // weeks from this one
export function init(ctx) { ({ $, $$, esc, openLayer, closeSheet, toast, visible } = ctx); coachUI.init({ ...ctx, redraw: () => { if (view === 'coach') render(); } }); }

const dayName = (d) => fmt(parseDay(d));
const shortDay = (d) => fmt(parseDay(d), { day: 'numeric', month: 'short' });
const exName = (key) => training.exercise(key).name;

// ─── Section ─────────────────────────────────────────────

export function render() {
  if (!visible()) return;
  const root = $('#tlist');
  const y = root.scrollTop;
  $('#fab').hidden = view === 'coach';   // it has its own Send button
  if (!training.isSetUp()) {
    $('#ttabs').innerHTML = '';
    root.innerHTML = `
      <div class="rcard"><h2>Training</h2>
        <p class="rsub">Plan workouts on days of the week, log them, and keep your measurements. Import your training file to start with your templates and history, or start with nothing.</p>
        <div class="actions"><button class="btn primary" type="button" data-t="import">Import file</button>
          <button class="btn" type="button" data-t="start">Start empty</button></div>
        <p class="rnote">The file is read on this device and saved to your own account.</p></div>`;
    return;
  }
  $('#ttabs').innerHTML = VIEWS.map(([id, name]) =>
    `<button class="chip" type="button" data-tview="${id}" aria-pressed="${view === id}">${name}</button>`).join('');
  if (view === 'coach') return coachUI.render(root);
  if (view === 'progress') {
    renderProgress(root, {
      workouts: training.workouts(), measurements: training.measurements(), points: training.items('point').map((p) => p.data),
      exercise: training.exercise, exercises: training.allExercises(),
    });
  } else root.innerHTML = { week: weekHTML, history: historyHTML, measure: measureHTML, plan: planHTML }[view]();
  root.scrollTop = y;
  drawnAt = innerWidth;
}

// Charts are drawn to the width of the screen. A phone keyboard changes only the height.
let drawnAt = 0;
export function resized() { if (view === 'progress' && drawnAt !== innerWidth) render(); }

export const addLabel = 'Add to training';
export function add() {
  if (!training.isSetUp()) return;
  if (view === 'measure' || view === 'progress') openMeasurement(null, view === 'progress' ? { metric: 'weight' } : {});
  else if (view === 'plan') openTemplate();
  else openPlan(week === 0 ? iso(today()) : iso(addDays(weekStart(today()), week * 7)));
}

const legTag = (w) => (training.trainsLegs(w) ? '<span class="ttag">legs</span>' : '');

function workoutRow(w) {
  const now = iso(today());
  const past = isPast(w, now);
  const warn = w.status === 'planned' && !past ? training.restWarning(w.day, training.planItems(w), w.id) : [];
  const line = w.status === 'done'
    ? w.exercises.map((e) => `<span>${esc(exName(e.exercise))}${setsText(e.sets || []) ? ` ${esc(setsText(e.sets))}` : ''}</span>`).join('') || '<span>No exercises recorded</span>'
    : past ? "<span>Didn't happen. That's fine, just carry on.</span>"
      : training.planItems(w).map((e) => `<span>${esc(exName(e.exercise))}</span>`).join('');
  return `
    <li class="plant tw is-${w.status}${past ? ' past' : ''}" data-tw="${w.id}" tabindex="0" role="button">
      <div class="t">${w.status === 'done' ? '<span class="tok" aria-label="Done">✓</span> ' : ''}${esc(w.title)} ${legTag(w)}</div>
      <div class="pmeta">${line}</div>
      ${warn.length ? `<div class="twarn">Legs also on ${warn.map(dayName).map(esc).join(', ')}. They need ${LEG_REST_DAYS} days off in between.</div>` : ''}
      ${w.status === 'planned' && w.day === now ? `<div class="pdo"><button class="btn primary" type="button" data-tlog="${w.id}">Log workout</button></div>` : ''}
    </li>`;
}

function weekHTML() {
  const start = addDays(weekStart(today()), week * 7);
  const all = training.workouts();
  const now = iso(today());
  const done = doneInWeek(all, start), goal = training.weeklyGoal();
  const label = week === 0 ? 'This week' : week === 1 ? 'Next week' : week === -1 ? 'Last week' : `${shortDay(iso(start))} – ${shortDay(iso(weekEnd(start)))}`;
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(start, i)));
  return `
    <div class="rcard tgoal">
      <button class="iconbtn" type="button" data-tweek="-1" aria-label="Previous week">‹</button>
      <div class="tgoal-mid"><h2>${label}</h2>
        <p class="rspan">${done} of ${goal} workouts${done >= goal ? ' · goal reached 🎉' : ''}</p>
        <div class="tdots" aria-hidden="true">${Array.from({ length: Math.max(goal, done) }, (_, i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('')}</div></div>
      <button class="iconbtn" type="button" data-tweek="1" aria-label="Next week">›</button>
    </div>
    ${days.map((d) => {
      const list = all.filter((w) => w.day === d);
      return `<section class="tday${d === now ? ' now' : ''}"><div class="tday-head"><h3>${esc(dayName(d))}${d === now ? ' · today' : ''}</h3>
        <button class="iconbtn" type="button" data-tadd="${d}" aria-label="Add a workout on ${esc(dayName(d))}">+</button></div>
        ${list.length ? `<ul class="citems">${list.map(workoutRow).join('')}</ul>` : ''}</section>`;
    }).join('')}`;
}

function historyHTML() {
  const rows = [
    ...training.workouts().filter((w) => w.status === 'done').map((w) => ({ day: w.day, html: workoutRow(w) })),
    ...training.items('break').map((b) => ({ day: b.data.from, html: `<li class="tbreak">Break until ${shortDay(b.data.to)}</li>` })),
  ].sort((a, b) => b.day.localeCompare(a.day));
  return rows.length
    ? rows.map((r, i) => `${rows[i - 1]?.day === r.day ? '' : `<h2 class="phead">${esc(fmt(parseDay(r.day), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</h2>`}<ul class="citems">${r.html}</ul>`).join('')
    : '<p class="empty">No workouts logged yet.</p>';
}

const fastedText = (m) => (m.fasted === true ? 'fasted' : m.fasted === false ? 'not fasted' : 'conditions not known');

function measureHTML() {
  const all = training.measurements();
  const groups = METRICS.map((m) => m.key).concat(all.map((m) => m.metric)).filter((k, i, a) => a.indexOf(k) === i)
    .map((k) => [metric(k), all.filter((m) => m.metric === k)]).filter(([, list]) => list.length);
  return `
    <div class="actions tmadd"><button class="btn primary" type="button" data-t="weight">+ Weight</button>
      <button class="btn" type="button" data-t="measure">+ Other</button></div>
    ${groups.map(([m, list]) => `<h2 class="phead">${esc(m.name)}${m.unit ? ` (${esc(m.unit)})` : ''}</h2><ul class="citems">${list.map((x) => `
      <li class="plant" data-tm="${x.id}" tabindex="0" role="button"><div class="t">${x.value} ${esc(m.unit)}</div>
        <div class="pmeta"><span>${esc(fmt(parseDay(x.day), { day: 'numeric', month: 'short', year: 'numeric' }))}</span>${m.key === 'weight' ? `<span>${fastedText(x)}</span>` : ''}${x.device ? `<span>${esc(x.device)}</span>` : ''}</div>
        ${x.notes ? `<div class="cnote">${esc(x.notes)}</div>` : ''}</li>`).join('')}</ul>`).join('') || '<p class="empty">No measurements yet.</p>'}`;
}

function planHTML() {
  const goal = training.weeklyGoal();
  return `
    <div class="rcard tgoal"><div class="tgoal-mid"><h2>Weekly goal</h2><p class="rspan">${goal} workout${goal > 1 ? 's' : ''} a week, on any days</p></div>
      <button class="iconbtn" type="button" data-tgoal="-1" aria-label="One fewer">−</button>
      <button class="iconbtn" type="button" data-tgoal="1" aria-label="One more">+</button></div>
    ${training.templates().map((t) => `
      <h2 class="phead">${esc(t.data.name)}</h2>
      <ul class="citems"><li class="plant" data-tt="${esc(t.data.key)}" tabindex="0" role="button">
        <ul class="titems">${t.data.items.map((i) => `<li><span>${esc(exName(i.exercise))}</span><span class="muted">${esc(planText(i))}</span></li>`).join('') || '<li class="muted">Empty</li>'}</ul></li></ul>`).join('')
      || '<p class="empty">No templates yet.</p>'}
    <div class="actions tmadd"><button class="btn" type="button" data-t="template">+ Template</button>
      <button class="btn" type="button" data-t="import">Import file</button></div>`;
}

// ─── Plan a workout on a day ─────────────────────────────

const actionsHTML = (del, save, extra = '') => `<div class="actions">${del ? `<button type="button" class="btn danger" data-del>${del}</button>` : ''}<span class="spacer"></span>
  <button type="button" class="btn" data-close>Cancel</button>${extra}<button type="submit" class="btn primary">${save}</button></div>`;

function wireDelete(sheet, action) {
  const b = $('[data-del]', sheet);
  b?.addEventListener('click', () => {
    if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Confirm'; return; }
    closeSheet();
    action();
  });
}

function openPlan(day, w) {
  const list = training.templates();
  if (!list.length) return toast('Add a template first, under Templates.');
  const own = w && !list.some((t) => t.data.key === w.type);
  openLayer(`
    <form class="sheet" id="tplan" role="dialog" aria-modal="true" aria-labelledby="tp-h" novalidate>
      <h3 id="tp-h">${w ? 'Planned workout' : 'Add a workout'}</h3>
      <div class="field"><label for="tp-type">Workout</label><select id="tp-type">${own ? `<option value="${esc(w.type)}" selected>${esc(w.title)}</option>` : ''}${list.map((t) =>
        `<option value="${esc(t.data.key)}" ${w?.type === t.data.key ? 'selected' : ''}>${esc(t.data.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="tp-day">Day</label><input type="date" id="tp-day" required value="${w?.day || day}"></div>
      <p class="twarn" id="tp-warn" role="status" hidden></p>
      ${actionsHTML(w && 'Remove', w ? 'Save' : 'Plan', '<button type="button" class="btn" id="tp-log">Log now</button>')}
    </form>`);
  const sheet = $('#tplan');
  const read = () => ({ type: $('#tp-type').value, day: $('#tp-day').value });
  const itemsNow = () => (w && read().type === w.type ? training.planItems(w) : training.template(read().type)?.data.items || []);
  const check = () => {
    const d = read().day;
    const c = d ? training.restWarning(d, itemsNow(), w?.id) : [];
    const el = $('#tp-warn');
    el.hidden = !c.length;
    el.textContent = c.length ? `Legs also on ${c.map(dayName).join(', ')}. They need ${LEG_REST_DAYS} days off in between: pick another day or an upper-body workout.` : '';
  };
  sheet.addEventListener('change', check);
  check();
  $('#tp-log').addEventListener('click', () => {
    const { type, day: d } = read();
    openLog(w && type === w.type ? w : { ...(w || {}), id: w?.id, type, title: training.template(type).data.name, exercises: [], day: d, status: 'planned', fresh: !w });
  });
  wireDelete(sheet, () => { training.remove(w); toast(`Removed: ${w.title}`); });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = read();
    if (!f.day) return $('#tp-day').focus();
    closeSheet();
    if (!w) training.plan(f);
    else if (f.type !== w.type) training.reschedule(w, { ...f, title: training.template(f.type).data.name, exercises: [] });
    else if (f.day !== w.day) training.reschedule(w, { day: f.day });
  });
}

// ─── Log a workout ───────────────────────────────────────

function openLog(w) {
  const done = w.status === 'done';
  const existing = w.fresh ? null : store.workouts.get(w.id);
  const now = iso(today());
  const draftOf = (i) => ({
    exercise: i.exercise, plan: planText(i), hint: i.note || '', note: '', feel: null, off: isOptional(i),
    sets: prefillSets(i, training.exercise(i.exercise).unit, training.lastTime(i.exercise, w.id)),
  });
  const planned = training.planItems(w);
  let rows = done ? w.exercises.map((e) => ({ ...e, plan: '', hint: '', off: false, sets: (e.sets || []).map((s) => ({ ...s })) })) : planned.map(draftOf);

  openLayer(`
    <form class="sheet tlog" id="tlog" role="dialog" aria-modal="true" aria-labelledby="tl-h" novalidate>
      <div class="sheet-head"><h3 id="tl-h">${esc(w.title)}</h3><span class="spacer"></span>
        ${done ? '' : '<button class="btn small" type="button" id="tl-short">Just 10 minutes</button>'}</div>
      ${done ? '' : '<p class="muted tl-hint">Filled in from your plan and last time. Change what was different and save.</p>'}
      <div id="tl-rows"></div>
      <div class="field"><select id="tl-add" aria-label="Add an exercise"><option value="">+ Add an exercise</option>${training.allExercises().map((e) =>
        `<option value="${esc(e.key)}">${esc(e.name)}</option>`).join('')}</select></div>
      <div class="row2">
        <div class="field"><label for="tl-day">Day</label><input type="date" id="tl-day" required max="${now}" value="${w.day > now ? now : w.day}"></div>
        <div class="field"><label for="tl-part">Time</label><select id="tl-part"><option value="">Not set</option>${[...new Set([...PARTS, w.part].filter(Boolean))].map((p) =>
          `<option ${w.part === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label for="tl-notes">Notes</label><textarea id="tl-notes" placeholder="Optional">${esc(w.notes || '')}</textarea></div>
      ${actionsHTML(done && 'Delete', done ? 'Save' : 'Save workout')}
    </form>`);
  const sheet = $('#tlog');

  const rowHTML = (r, i) => {
    const ex = training.exercise(r.exercise);
    const fields = SET_FIELDS[ex.unit];
    return `
      <div class="tex${r.off ? ' off' : ''}" data-i="${i}">
        <div class="tex-head"><strong>${esc(ex.name)}</strong><span class="muted">${esc(r.plan)}</span><span class="spacer"></span>
          <button type="button" class="btn small" data-off>${r.off ? 'Include' : 'Skip'}</button></div>
        ${r.off ? '' : `
        ${r.hint ? `<p class="muted tex-hint">${esc(r.hint)}</p>` : ''}
        ${fields.length ? `<div class="tsets">${r.sets.map((s, j) => `<div class="tset">${fields.map(([k, u]) =>
          `<label><input inputmode="decimal" autocomplete="off" data-s="${j}" data-k="${k}" value="${s[k] ?? ''}" aria-label="${esc(ex.name)}, set ${j + 1}, ${u}"><span>${u}</span></label>`).join('')}</div>`).join('')}
          ${ex.unit === 'min' ? '' : `<div class="tset-btns"><button type="button" class="iconbtn" data-set="-1" aria-label="Remove the last set">−</button><button type="button" class="iconbtn" data-set="1" aria-label="Add a set">+</button></div>`}</div>
          ${ex.unit === 'min' ? '' : `<div class="seg" role="group" aria-label="How it felt">${FEEL.map(([k, n]) => `<button type="button" data-feel="${k}" aria-pressed="${r.feel === k}">${n}</button>`).join('')}</div>`}` : ''}
        ${r.note ? `<p class="muted tex-hint">${esc(r.note)}</p>` : ''}`}
      </div>`;
  };
  const draw = () => { $('#tl-rows').innerHTML = rows.map(rowHTML).join('') || '<p class="empty">No exercises. Add one below.</p>'; };
  draw();

  sheet.addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (k) rows[e.target.closest('.tex').dataset.i].sets[e.target.dataset.s][k] = num(e.target.value);
  });
  sheet.addEventListener('focusin', (e) => { if (e.target.dataset.k) e.target.select(); });
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const r = rows[b?.closest('.tex')?.dataset.i];
    if (!r) return;
    if ('off' in b.dataset) r.off = !r.off;
    else if (b.dataset.feel) r.feel = r.feel === b.dataset.feel ? null : b.dataset.feel;
    else if (b.dataset.set === '1') { const { pace, ...copy } = r.sets.at(-1) || {}; r.sets.push(copy); }
    else if (b.dataset.set === '-1') r.sets.pop();
    draw();
  });
  $('#tl-short')?.addEventListener('click', () => {
    rows = shorten(planned, (k) => training.exercise(k).unit).map(draftOf);
    draw();
    toast('Three exercises, two sets each. That counts.');
  });
  $('#tl-add').addEventListener('change', (e) => {
    if (!e.target.value) return;
    rows.push(draftOf({ exercise: e.target.value, sets: 3 }));
    e.target.value = '';
    draw();
    $$('.tex', sheet).at(-1).scrollIntoView({ block: 'center' });
  });
  wireDelete(sheet, () => { training.remove(w); toast(`Deleted: ${w.title}`, 'Undo', () => store.updateWorkout(w.id, { deleted_at: null })); });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const day = $('#tl-day').value;
    if (!day || day > now) return $('#tl-day').focus();
    const exercises = rows.filter((r) => !r.off).map(({ exercise, sets, feel, note }) =>
      ({ exercise, feel, note, sets: sets.filter((s) => Object.values(s).some((v) => v != null)) }));
    const { records, undo } = training.saveLog(existing, {
      day, type: w.type, title: w.title, part: $('#tl-part').value || null, notes: $('#tl-notes').value, exercises,
    });
    closeSheet();
    const n = doneInWeek(training.workouts(), today()), goal = training.weeklyGoal();
    const best = records.length && !done ? `New best: ${records.map((r) => `${exName(r.exercise)} ${setsText(r.sets)}`).join('; ')}. ` : '';
    toast(done ? 'Saved' : `${best}${n} of ${goal} this week${n >= goal ? ' 🎉' : ''}`, 'Undo', undo);
  });
}

function openWorkout(w) {
  if (w.status === 'done') openLog(w); else openPlan(w.day, w);
}

// A task on the board that stands for a workout or a weigh-in. False = an ordinary task.
export function openLinked(taskId) {
  const link = training.linkedTo(taskId);
  if (!link) return false;
  if (link.workout) openLog(link.workout); else openMeasurement(null, { metric: 'weight', day: link.weigh > iso(today()) ? iso(today()) : link.weigh });
  return true;
}
// The due date of a workout's task was changed on the board: the workout moves with it.
export function taskMoved(taskId, day) {
  const w = training.linkedTo(taskId)?.workout;
  if (!w || !day || day === w.day) return false;
  training.reschedule(w, { day });
  return true;
}

// ─── Measurements ────────────────────────────────────────

function openMeasurement(m, preset = {}) {
  const d = m || { metric: 'waist', day: iso(today()), value: '', device: '', fasted: null, notes: '', ...preset };
  const devices = [...new Set(training.measurements().map((x) => x.device).filter(Boolean))];
  const options = METRICS.some((x) => x.key === d.metric) ? METRICS : [metric(d.metric), ...METRICS];
  openLayer(`
    <form class="sheet" id="tmeas" role="dialog" aria-modal="true" aria-labelledby="tm-h" novalidate>
      <h3 id="tm-h">${m ? 'Measurement' : 'New measurement'}</h3>
      <div class="field"><label for="tm-metric">What</label><select id="tm-metric">${options.map((x) =>
        `<option value="${esc(x.key)}" ${x.key === d.metric ? 'selected' : ''}>${esc(x.name)}${x.unit ? ` (${esc(x.unit)})` : ''}</option>`).join('')}</select></div>
      <div class="row2">
        <div class="field"><label for="tm-value">Value</label><input id="tm-value" inputmode="decimal" autocomplete="off" required value="${d.value}"></div>
        <div class="field"><label for="tm-day">Day</label><input type="date" id="tm-day" required max="${iso(today())}" value="${d.day}"></div>
      </div>
      <div class="field"><span class="lbl">Fasted, in the morning?</span><div class="seg" id="tm-fasted">${[['yes', 'Yes', true], ['no', 'No', false], ['', 'Not sure', null]].map(([k, n, v]) =>
        `<button type="button" data-f="${k}" aria-pressed="${d.fasted === v}">${n}</button>`).join('')}</div></div>
      <div class="field"><label for="tm-device">Device</label><input id="tm-device" maxlength="100" list="tm-devices" value="${esc(d.device || '')}" placeholder="Optional">
        <datalist id="tm-devices">${devices.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="field"><label for="tm-notes">Notes</label><textarea id="tm-notes" placeholder="Optional">${esc(d.notes)}</textarea></div>
      <p class="msg" id="tm-msg" role="status"></p>
      ${actionsHTML(m && 'Delete', 'Save')}
    </form>`);
  const sheet = $('#tmeas');
  let fasted = d.fasted;
  $('#tm-fasted').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    fasted = { yes: true, no: false }[b.dataset.f] ?? null;
    $$('[data-f]', sheet).forEach((x) => x.setAttribute('aria-pressed', x === b));
  });
  wireDelete(sheet, () => {
    store.updateMeasurement(m.id, { deleted_at: new Date().toISOString() });
    toast('Measurement deleted', 'Undo', () => store.updateMeasurement(m.id, { deleted_at: null }));
  });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = num($('#tm-value').value), day = $('#tm-day').value;
    const say = (t) => { $('#tm-msg').textContent = t; $('#tm-msg').classList.add('err'); };
    if (value == null) return say('Enter a number.');
    if (!day || day > iso(today())) return say('Pick a day that is not in the future.');
    training.saveMeasurement(m, { metric: $('#tm-metric').value, value, day, fasted, device: $('#tm-device').value.trim() || null, notes: $('#tm-notes').value });
    closeSheet();
    toast('Saved');
  });
  if (!m) setTimeout(() => $('#tm-value')?.focus(), 30);
}

// ─── Templates ───────────────────────────────────────────

function openTemplate(t) {
  const d = t?.data || { key: `own_${crypto.randomUUID().slice(0, 8)}`, name: '', order: 50, items: [] };
  const rows = d.items.map((i) => ({ ...i }));
  openLayer(`
    <form class="sheet" id="ttemp" role="dialog" aria-modal="true" aria-labelledby="tt-h" novalidate>
      <h3 id="tt-h">${t ? 'Template' : 'New template'}</h3>
      <div class="field"><label for="tt-name">Name</label><input id="tt-name" required maxlength="100" value="${esc(d.name)}"></div>
      <div id="tt-rows"></div>
      <div class="field"><select id="tt-add" aria-label="Add an exercise"><option value="">+ Add an exercise</option>${training.allExercises().map((e) =>
        `<option value="${esc(e.key)}">${esc(e.name)}</option>`).join('')}</select></div>
      <p class="muted">Reps can be a range (8-10). For a weight that changes each set, write 20/30/40.</p>
      ${actionsHTML(t && 'Delete', 'Save')}
    </form>`);
  const sheet = $('#ttemp');
  const box = (i, k, label, v) => `<label><span>${label}</span><input data-k="${k}" autocomplete="off" value="${esc(v ?? '')}" aria-label="${esc(exName(rows[i].exercise))}, ${label}"></label>`;
  const draw = () => {
    $('#tt-rows').innerHTML = rows.map((r, i) => {
      const u = training.exercise(r.exercise).unit;
      return `<div class="tex" data-i="${i}"><div class="tex-head"><strong>${esc(exName(r.exercise))}</strong><span class="spacer"></span>
        <button type="button" class="iconbtn" data-rm aria-label="Remove ${esc(exName(r.exercise))}">×</button></div>
        <div class="tfields">${u === 'check' ? '' : u === 'min' ? box(i, 'min', 'min', r.min)
          : box(i, 'sets', 'sets', r.sets) + (u === 'sec' ? box(i, 'sec', 'sec', r.sec) : box(i, 'reps', 'reps', repsText(r.reps)) + (u === 'kg' ? box(i, 'kg', 'kg', kgText(r.kg)) : ''))}</div>
        <input class="tnote" data-k="note" maxlength="500" placeholder="Note" aria-label="${esc(exName(r.exercise))}, note" value="${esc(r.note || '')}"></div>`;
    }).join('');
  };
  draw();
  const parse = { kg: parseKg, reps: parseReps, note: (v) => v.trim(), sets: (v) => { const n = num(v); return n == null ? null : Math.min(20, Math.max(1, Math.round(n))); } };
  sheet.addEventListener('input', (e) => {
    const k = e.target.dataset.k;
    if (k) rows[e.target.closest('.tex').dataset.i][k] = (parse[k] || num)(e.target.value);
  });
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (b) { rows.splice(Number(b.closest('.tex').dataset.i), 1); draw(); }
  });
  $('#tt-add').addEventListener('change', (e) => {
    if (e.target.value) rows.push({ exercise: e.target.value, sets: 3, reps: null, kg: null, sec: null, min: null, note: '' });
    e.target.value = '';
    draw();
  });
  wireDelete(sheet, () => { store.putTrainingItem({ ...t, deleted_at: new Date().toISOString() }); toast(`Deleted: ${d.name}`, 'Undo', () => store.putTrainingItem({ ...t, deleted_at: null })); });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#tt-name').value.trim();
    if (!name) return $('#tt-name').focus();
    store.putTrainingItem({ id: t?.id || `template:${d.key}`, kind: 'template', data: { ...d, name, items: rows } });
    closeSheet();
  });
}

// ─── Import ──────────────────────────────────────────────

function pickFile() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const data = training.readImport(await file.text());
      if (!training.importSize(data)) return toast('Everything in this file is already here.');
      openImport(data);
    } catch (e) { toast(e.message); }
  });
  input.click();
}

function openImport(data) {
  const line = (n, one, many = `${one}s`) => (n ? `<li>${n} ${n === 1 ? one : many}</li>` : '');
  const kind = (k) => data.items.filter((i) => i.kind === k).length;
  openLayer(`
    <form class="sheet" id="timport" role="dialog" aria-modal="true" aria-labelledby="ti-h">
      <h3 id="ti-h">Import training file</h3>
      <p class="muted" style="margin:0">This will be added. What you already have stays as it is.</p>
      <ul style="margin:0;padding-left:18px">${line(data.workouts.length, 'workout')}${line(kind('template'), 'template')}${line(data.measurements.length, 'measurement')}${line(data.nutrition.length, 'day of food', 'days of food')}${line(kind('point'), 'plan point')}${line(kind('break'), 'break')}${line(kind('exercise'), 'exercise')}</ul>
      ${actionsHTML('', 'Add')}
    </form>`);
  $('#timport').addEventListener('submit', (e) => {
    e.preventDefault();
    closeSheet();
    training.applyImport(data);
    toast('Training file added');
  });
}

// ─── Clicks inside the section ───────────────────────────

export function wire() {
  const act = (e) => {
    const at = (s) => e.target.closest(s);
    let b;
    if ((b = at('[data-tview]'))) { view = b.dataset.tview; week = 0; render(); if (view === 'coach') coachUI.opened(); else $('#tlist').scrollTop = 0; }
    else if ((b = at('[data-tweek]'))) { week += Number(b.dataset.tweek); render(); }
    else if ((b = at('[data-tadd]'))) openPlan(b.dataset.tadd);
    else if ((b = at('[data-tgoal]'))) training.setWeeklyGoal(training.weeklyGoal() + Number(b.dataset.tgoal));
    else if ((b = at('[data-tlog]'))) openLog(store.workouts.get(b.dataset.tlog));
    else if ((b = at('[data-tw]'))) openWorkout(store.workouts.get(b.dataset.tw));
    else if ((b = at('[data-tm]'))) openMeasurement(store.measurements.get(b.dataset.tm));
    else if ((b = at('[data-tt]'))) openTemplate(training.template(b.dataset.tt));
    else if ((b = at('[data-t]'))) ({
      import: pickFile, start: () => training.setWeeklyGoal(2), template: () => openTemplate(),
      measure: () => openMeasurement(), weight: () => openMeasurement(null, { metric: 'weight' }),
    })[b.dataset.t]();
  };
  $('#trainingPane').addEventListener('click', act);
  $('#trainingPane').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('li[role=button]')) act(e); });
}
