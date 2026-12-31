// Training: plan workouts on days, log them, keep the board in step.
//
// A planned workout of this week gets a task on the board; logging it completes the task. When
// the day passes without it, the task quietly leaves the board: nothing becomes overdue. The
// same goes for the Sunday weigh-in. Task ids come from (workout, day), so two devices make the
// same task, and a task you delete is not made again.

import * as store from './store.js';
import { stableId } from './plants.js';
import { today, iso, weekEnd, nowISO } from './dates.js';
import { EXERCISES, isPast, isRecord, legConflicts, parseImport, pretty } from './training-rules.js';

const TRAINING_CAT = '8f1d3a00-0000-4000-8000-0000000000a2';
const isOpen = (t) => t && !t.completed_at && !t.deleted_at;
const live = (map) => [...map.values()].filter((r) => !r.deleted_at);

// ─── Reading ─────────────────────────────────────────────

export const items = (kind) => live(store.trainingItems).filter((i) => i.kind === kind);
export const isSetUp = () => live(store.trainingItems).some((i) => i.kind !== 'message' && i.kind !== 'coach');
export const workouts = () => live(store.workouts).sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at));
export const templates = () => items('template').sort((a, b) => (a.data.order ?? 99) - (b.data.order ?? 99) || a.data.name.localeCompare(b.data.name));
export const template = (key) => templates().find((t) => t.data.key === key) || null;
export const measurements = () => live(store.measurements).sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at));

export function exercise(key) {
  const known = EXERCISES[key];
  const own = store.trainingItems.get(`exercise:${key}`);
  let unit = known?.[1];
  if (!unit) {
    // Not one we know: go by what has been recorded for it.
    const sets = live(store.workouts).flatMap((w) => w.exercises.filter((e) => e.exercise === key).flatMap((e) => e.sets || []));
    unit = ['kg', 'sec', 'min'].find((u) => sets.some((s) => s[u] != null)) || 'reps';
  }
  return { key, name: known?.[0] || pretty(key), unit, legs: own && !own.deleted_at ? own.data.legs : Boolean(known?.[2]) };
}
export const allExercises = () =>
  [...new Set([...Object.keys(EXERCISES), ...items('exercise').map((i) => i.data.key)])].map(exercise).sort((a, b) => a.name.localeCompare(b.name));

export const mode = () => {
  const now = iso(today());
  return items('mode').filter((m) => m.data.from <= now).sort((a, b) => a.data.from.localeCompare(b.data.from)).at(-1) || null;
};
export const weeklyGoal = () => mode()?.data.per_week ?? 2;
export function setWeeklyGoal(n) {
  const m = mode();
  const per_week = Math.min(7, Math.max(1, n));
  if (m) store.putTrainingItem({ ...m, data: { ...m.data, per_week } });
  else { const from = iso(today()); store.putTrainingItem({ id: `mode:${from}`, kind: 'mode', data: { name: 'simple', from, per_week } }); }
}

// What a planned workout consists of: its own list if it was changed, otherwise the template's.
export const planItems = (w) => (w.exercises?.length ? w.exercises : template(w.type)?.data.items || []);
export const trainsLegs = (w) => (w.status === 'done' ? w.exercises : planItems(w)).some((e) => exercise(e.exercise).legs);

// Leg workouts closer than two rest days to this one (done, or planned and still ahead).
export function restWarning(day, exercises, exceptId) {
  if (!exercises.some((e) => exercise(e.exercise).legs)) return [];
  const now = iso(today());
  return legConflicts(day, workouts().filter((w) => w.id !== exceptId && !isPast(w, now) && trainsLegs(w)).map((w) => w.day));
}

const doneWith = (key, exceptId) => workouts().filter((w) => w.status === 'done' && w.id !== exceptId && w.exercises.some((e) => e.exercise === key));
export const lastTime = (key, exceptId) => doneWith(key, exceptId).at(-1)?.exercises.find((e) => e.exercise === key) || null;

// ─── Board ───────────────────────────────────────────────

const taskIdFor = (w) => stableId(`workout:${w.id}:${w.day}`);
const weighTaskId = (day) => stableId(`weigh-in:${day}`);

function category() {
  const cats = store.activeCats();
  for (const names of [['training', 'trening', 'treningi'], ['health', 'zdrowie']]) {
    const c = cats.find((x) => names.includes(x.name.trim().toLowerCase()));
    if (c) return c.id;
  }
  if (!store.catById(TRAINING_CAT)) store.createCat({ id: TRAINING_CAT, name: 'Training', color: 'orange' });
  return TRAINING_CAT;
}
const dropTask = (id) => { if (isOpen(store.tasks.get(id))) store.updateTask(id, { deleted_at: nowISO() }); };
const hasWeight = (day) => live(store.measurements).some((m) => m.metric === 'weight' && m.day === day);

// Put this week's workouts and weigh-in on the board, and take off the ones whose day has
// passed. It never changes a workout, so a device that is behind cannot overwrite a log.
let running = false;
export function reconcile() {
  if (running || !isSetUp()) return;
  running = true;
  try {
    const now = iso(today());
    const sunday = iso(weekEnd(today()));
    const add = (id, title, day, notes) => {
      if (store.tasks.get(id)) return;
      const status = day <= now ? 'today' : 'week';
      store.createTask({ id, title, notes, status, due_date: day, category_id: category(), sort_key: store.topSortKey(status) });
    };
    for (const w of live(store.workouts)) {
      if (w.status !== 'planned') continue;
      if (w.day < now || w.day > sunday) dropTask(taskIdFor(w));
      else add(taskIdFor(w), `🏋️ ${w.title}`, w.day, 'Added from Training. Marking it done opens the log.');
    }
    for (const t of store.activeTasks()) if (t.due_date && t.due_date < now && t.id === weighTaskId(t.due_date)) dropTask(t.id);
    if (!hasWeight(sunday)) add(weighTaskId(sunday), '⚖️ Weigh-in', sunday, 'In the morning, before eating. Marking it done opens the form.');
  } finally {
    running = false;
  }
}

// What a board task stands for: { workout } or { weigh: day }, or null for an ordinary task.
export function linkedTo(taskId) {
  const workout = live(store.workouts).find((w) => w.status === 'planned' && taskIdFor(w) === taskId);
  if (workout) return { workout };
  const t = store.tasks.get(taskId);
  return t?.due_date && weighTaskId(t.due_date) === taskId ? { weigh: t.due_date } : null;
}

// ─── Changes ─────────────────────────────────────────────

export function plan({ type, day, exercises = [] }) {
  const w = store.createWorkout({ type, title: template(type)?.data.name || pretty(type), day, exercises, status: 'planned' });
  reconcile();
  return w;
}

export function reschedule(w, patch) {
  dropTask(taskIdFor(w));
  const next = store.updateWorkout(w.id, patch);
  // Moved back to a day it had before: that day's task returns.
  const old = store.tasks.get(taskIdFor(next));
  if (old && !old.completed_at) {
    const status = next.day <= iso(today()) ? 'today' : 'week';
    store.updateTask(old.id, { deleted_at: null, title: `🏋️ ${next.title}`, status });
  }
  reconcile();
  return next;
}

export function remove(w) {
  dropTask(taskIdFor(w));
  store.updateWorkout(w.id, { deleted_at: nowISO() });
}

// Save a log. Returns { records: [exercise names], undo }.
export function saveLog(w, fields) {
  const before = w ? { ...w } : null;
  const taskId = w?.status === 'planned' ? taskIdFor(w) : null;
  const saved = w ? store.updateWorkout(w.id, { ...fields, status: 'done' }) : store.createWorkout({ ...fields, status: 'done' });
  const closed = taskId && isOpen(store.tasks.get(taskId));
  if (closed) store.updateTask(taskId, { completed_at: nowISO() });
  const records = saved.exercises.filter((e) => {
    const earlier = workouts().filter((x) => x.status === 'done' && x.id !== saved.id && x.day <= saved.day)
      .flatMap((x) => x.exercises.filter((y) => y.exercise === e.exercise).flatMap((y) => y.sets || []));
    return isRecord(e.sets, earlier, exercise(e.exercise).unit);
  });
  const undo = () => {
    if (before) store.updateWorkout(saved.id, before); else store.updateWorkout(saved.id, { deleted_at: nowISO() });
    if (closed) store.updateTask(taskId, { completed_at: null });
  };
  return { saved, records, undo };
}

export function saveMeasurement(m, fields) {
  const saved = m ? store.updateMeasurement(m.id, fields) : store.createMeasurement(fields);
  const t = saved.metric === 'weight' && store.tasks.get(weighTaskId(saved.day));
  if (isOpen(t)) store.updateTask(t.id, { completed_at: nowISO() });
  return saved;
}

// ─── Import ──────────────────────────────────────────────
// Adds only what is missing. Anything already here, including what you changed or deleted
// since, is left alone.

export function readImport(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  const all = parseImport(data, stableId);
  return {
    workouts: all.workouts.filter((r) => !store.workouts.has(r.id)),
    measurements: all.measurements.filter((r) => !store.measurements.has(r.id)),
    nutrition: all.nutrition.filter((r) => !store.nutrition.has(r.id)),
    items: all.items.filter((r) => !store.trainingItems.has(r.id)),
  };
}
export const importSize = (d) => d.workouts.length + d.measurements.length + d.nutrition.length + d.items.length;
export function applyImport(d) {
  store.createMany({ workouts: d.workouts, measurements: d.measurements, nutrition: d.nutrition, training: d.items });
  reconcile();
}
