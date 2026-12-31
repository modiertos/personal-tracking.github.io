// The coach, app side: what is sent, checking suggested changes, applying them.
// Messages and settings are training items (kind 'message' and 'coach'), so they sync like the rest.
// Nothing is sent on its own: only when you press Send or Plan my week.

import * as store from './store.js';
import * as training from './training.js';
import { sb } from './supabase-client.js';
import { today, iso, parseDay, addDays, weekStart, nowISO } from './dates.js';
import { METRICS, doneInWeek, inWeek, isPast, setsText, planText, legConflicts, bestSet } from './training-rules.js';

export const CHANGES_PER_WEEK = 2;
const DAYS_AHEAD = 28, HISTORY_DAYS = 56;
const SETTINGS = 'coach:settings';

// ─── Settings and messages ───────────────────────────────

export const settings = () => ({ limit: 5, note: '', ...store.trainingItems.get(SETTINGS)?.data });
export const saveSettings = (patch) => store.putTrainingItem({ id: SETTINGS, kind: 'coach', data: { ...settings(), ...patch } });

export const messages = () => training.items('message').sort((a, b) => a.data.at.localeCompare(b.data.at));
const addMessage = (data) => store.putTrainingItem({ id: `message:${crypto.randomUUID()}`, kind: 'message', data: { at: nowISO(), ...data } });
const patchMessage = (m, patch) => store.putTrainingItem({ ...m, data: { ...m.data, ...patch } });
export function clearMessages() {
  // Applied changes stay, without their text: they still count towards this week's limit.
  for (const m of messages()) {
    if (m.data.applied_on && inWeek(m.data.applied_on, today())) patchMessage(m, { hidden: true, text: '', changes: [] });
    else store.putTrainingItem({ ...m, data: { at: m.data.at }, deleted_at: nowISO() });
  }
}
export const changesLeft = () =>
  Math.max(0, CHANGES_PER_WEEK - messages().filter((m) => m.data.applied_on && inWeek(m.data.applied_on, today())).length);

// ─── What is sent ────────────────────────────────────────
// Workouts, measurements, the plan and your own note. Not sent: Weather, food, tasks, the
// reasons for breaks, notes on measurements, your name or email.

export function snapshot() {
  const now = iso(today());
  const from = iso(addDays(today(), -HISTORY_DAYS));
  const all = training.workouts();
  const done = all.filter((w) => w.status === 'done');
  const best = {};
  for (const e of training.allExercises()) {
    const b = bestSet(done.flatMap((w) => w.exercises.filter((x) => x.exercise === e.key).flatMap((x) => x.sets || [])), e.unit);
    if (b) best[e.key] = setsText([b]);
  }
  const planned = (list) => list.map((i) => ({ exercise: i.exercise, plan: planText(i), note: i.note || undefined }));
  return {
    today: now, weekday: today().toLocaleDateString('en-GB', { weekday: 'long' }), week_starts: iso(weekStart(today())),
    weekly_goal: training.weeklyGoal(), done_this_week: doneInWeek(all, today()), changes_left_this_week: changesLeft(),
    note_from_the_person: settings().note || null,
    exercises: training.allExercises().map((e) => ({ key: e.key, name: e.name, unit: e.unit, legs: e.legs || undefined })),
    templates: training.templates().map((t) => ({ key: t.data.key, name: t.data.name, exercises: planned(t.data.items) })),
    planned: all.filter((w) => w.status === 'planned' && w.day >= now).map((w) => ({ id: w.id, day: w.day, template: w.type, name: w.title, exercises: planned(training.planItems(w)) })),
    not_done: all.filter((w) => isPast(w, now) && w.day >= from).map((w) => ({ day: w.day, name: w.title })),
    done: done.filter((w) => w.day >= from).map((w) => ({
      day: w.day, name: w.title, time: w.part, notes: w.notes || undefined,
      exercises: w.exercises.map((e) => ({ exercise: e.exercise, sets: setsText(e.sets || []) || null, felt: e.feel ?? undefined, note: e.note || undefined })),
    })),
    best_sets_ever: best,
    breaks: training.items('break').map((b) => ({ from: b.data.from, to: b.data.to })),
    measurements: METRICS.flatMap((m) => training.measurements().filter((x) => x.metric === m.key).slice(0, m.key === 'weight' ? 12 : 4)
      .map((x) => ({ what: m.name, unit: m.unit, value: x.value, day: x.day, device: x.device, ...(m.key === 'weight' ? { fasted: x.fasted } : {}) }))),
    long_term_plan: training.items('point').map((p) => p.data).filter((p) => p.day >= from),
  };
}

const OUTCOME = { applied: 'accepted', declined: 'declined' };
export const conversation = () => messages().filter((m) => !m.data.hidden && m.data.text).slice(-10).map((m) => ({
  role: m.data.role,
  text: m.data.changes?.length ? `${m.data.text}\n[Suggested changes: ${JSON.stringify(m.data.changes).slice(0, 1500)} — ${OUTCOME[m.data.state] || 'not answered'}]` : m.data.text,
}));

// ─── Asking ──────────────────────────────────────────────

const PROBLEMS = {
  no_key: "The coach isn't switched on yet: the Claude API key is missing or wrong (see README, Coach).",
  no_credit: 'The Claude account has run out of credit. Everything else in the app keeps working.',
  over_limit: "This month's limit is used up. The coach is back next month, or you can raise the limit below. Everything else keeps working.",
  signed_out: 'Sign in again to use the coach.',
  busy: 'The coach is busy right now. Try again in a minute.',
  refused: "The coach can't help with that one. Try asking differently.",
  too_big: 'This is too much to send at once. Write a shorter message.',
};

let state = { busy: false, error: '', money: null };
let listener = () => {};
export const getState = () => state;
export const onState = (fn) => { listener = fn; };
const set = (patch) => { state = { ...state, ...patch }; listener(); };

export async function send(text) {
  if (state.busy) return;
  if (text) addMessage({ role: 'user', text });
  if (!navigator.onLine) return set({ error: 'You are offline. The coach needs internet; the rest works without it.' });
  set({ busy: true, error: '' });
  try {
    const { data, error } = await sb.functions.invoke('coach', { body: { snapshot: snapshot(), messages: conversation() } });
    let body = data;
    if (error) {
      const res = error.context;
      body = await res?.json?.().catch(() => null);
      if (body?.spent != null) set({ money: { spent: body.spent, limit: body.limit } });
      throw new Error(PROBLEMS[body?.error] || (res?.status === 404 ? "The coach isn't installed yet (see README, Coach)." : 'No answer this time. Try again.'));
    }
    set({ money: { spent: body.spent, limit: body.limit } });
    addMessage({ role: 'assistant', text: String(body.reply || ''), changes: Array.isArray(body.changes) ? body.changes : [], cost: body.cost });
    set({ busy: false });
  } catch (e) {
    set({ busy: false, error: e.message });
  }
}

export async function loadMoney() {
  if (!sb || !navigator.onLine) return;
  const { data, error } = await sb.rpc('coach_spent');
  if (!error && data) set({ money: { spent: data.spent, limit: data.limit } });
}

// ─── Suggested changes ───────────────────────────────────

const plannedItem = (x) => ({
  exercise: x.exercise, sets: x.sets, reps: x.reps_low == null && x.reps_high == null ? null : [x.reps_low ?? x.reps_high, x.reps_high ?? x.reps_low],
  kg: !x.kg?.length ? null : new Set(x.kg).size === 1 ? x.kg[0] : x.kg, sec: x.sec, min: x.min, note: String(x.note || '').slice(0, 500),
});

// Check changes with the app's own rules, as if all of them were applied.
// Returns one { change, text, day, items, errors, warnings } per change.
export function review(changes) {
  const now = iso(today()), last = iso(addDays(today(), DAYS_AHEAD));
  const known = new Set(training.allExercises().map((e) => e.key));
  const legs = (items) => items.some((i) => training.exercise(i.exercise).legs);
  // Every workout that trains legs or could, by id, as the changes leave it.
  const plan = new Map(training.workouts().filter((w) => !isPast(w, now)).map((w) => [w.id, { day: w.day, legs: training.trainsLegs(w) }]));
  const newTemplates = new Map();
  const out = changes.map((change, i) => {
    const errors = [], warnings = [];
    const items = change.exercises?.length ? change.exercises.map(plannedItem) : null;
    const w = change.workout_id && store.workouts.get(change.workout_id);
    const t = change.template && training.template(change.template);
    const name = w?.title || t?.data.name || 'Workout';
    if (['add', 'update_template'].includes(change.action) && !t) errors.push('This template does not exist.');
    if (['move', 'remove', 'update'].includes(change.action) && (!w || w.deleted_at || w.status !== 'planned')) errors.push('This workout is no longer planned.');
    if (['add', 'move'].includes(change.action)) {
      const d = change.day;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '') || iso(parseDay(d)) !== d || d < now || d > last) errors.push('The day is in the past or too far ahead.');
    }
    if (['update', 'update_template'].includes(change.action) && !items) errors.push('The list of exercises is empty.');
    for (const x of items || []) {
      if (!known.has(x.exercise)) { errors.push(`Unknown exercise: ${x.exercise}`); continue; }
      const kgs = [x.kg].flat().filter((k) => k != null);
      if (kgs.some((k) => !(k >= 0 && k <= 500)) || (x.sets != null && !(x.sets >= 1 && x.sets <= 20))) errors.push('A number is out of range.');
      const best = bestSet(training.workouts().filter((y) => y.status === 'done').flatMap((y) => y.exercises.filter((e) => e.exercise === x.exercise).flatMap((e) => e.sets || [])), 'kg');
      if (best && Math.max(0, ...kgs) > best.kg * 1.1 + 2.5) warnings.push(`${training.exercise(x.exercise).name}: ${Math.max(...kgs)} kg is a big step from your best, ${best.kg} kg.`);
    }
    const id = w?.id || `new-${i}`;
    if (!errors.length) {
      if (change.action === 'update_template') newTemplates.set(change.template, items);
      if (change.action === 'add') plan.set(id, { day: change.day, legs: legs(items || newTemplates.get(change.template) || t.data.items) });
      if (change.action === 'move') plan.set(id, { ...plan.get(id), day: change.day, ...(items ? { legs: legs(items) } : {}) });
      if (change.action === 'remove') plan.delete(id);
      if (change.action === 'update') plan.set(id, { day: w.day, legs: legs(items) });
    }
    const text = { add: `Add ${name}`, move: `Move ${name}`, remove: `Remove ${name}`, update: `Change ${name}`, update_template: `Change the template ${name}` }[change.action] || 'Unknown change';
    if (!['add', 'move', 'remove', 'update', 'update_template'].includes(change.action)) errors.push('Unknown change.');
    return { change, id, text, from: w?.day, day: ['add', 'move'].includes(change.action) ? change.day : w?.day, items, errors, warnings };
  });
  for (const r of out) {
    const me = plan.get(r.id);
    if (r.errors.length || !me?.legs || r.change.action === 'update_template') continue;
    const near = legConflicts(me.day, [...plan].filter(([id, x]) => id !== r.id && x.legs).map(([, x]) => x.day));
    if (near.length) r.warnings.push(`Legs also on ${near.map((d) => parseDay(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })).join(', ')}: less than two days off in between.`);
  }
  return out;
}

export function apply(m) {
  if (m.data.state || !changesLeft()) return false;
  const list = review(m.data.changes);
  if (!list.length || list.some((r) => r.errors.length)) return false;
  // Templates first, so workouts added from them get the new version.
  for (const { change: c, items } of [...list].sort((a, b) => (b.change.action === 'update_template') - (a.change.action === 'update_template'))) {
    const w = c.workout_id && store.workouts.get(c.workout_id);
    if (c.action === 'update_template') { const t = training.template(c.template); store.putTrainingItem({ ...t, data: { ...t.data, items } }); }
    if (c.action === 'add') training.plan({ type: c.template, day: c.day, exercises: items || [] });
    if (c.action === 'move') training.reschedule(w, { day: c.day, ...(items ? { exercises: items } : {}) });
    if (c.action === 'remove') training.remove(w);
    if (c.action === 'update') store.updateWorkout(w.id, { exercises: items });
  }
  patchMessage(m, { state: 'applied', applied_on: iso(today()) });
  return true;
}
export const decline = (m) => patchMessage(m, { state: 'declined' });
