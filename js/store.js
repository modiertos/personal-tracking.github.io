// In-memory state backed by IndexedDB. Every local change is written to the
// device first and marked `dirty`; the sync module pushes dirty records later.

import * as db from './db.js';
import { nowISO } from './dates.js';

export const tasks = new Map();
export const cats = new Map();
export const culture = new Map();
export const checks = new Map();
export const checklist = new Map();
export const snapshots = new Map();
export const ratings = new Map();
export const plants = new Map();
export const workouts = new Map();
export const measurements = new Map();
export const nutrition = new Map();
export const trainingItems = new Map();   // exercises, templates, plan points, plan mode, breaks
const maps = { tasks, categories: cats, culture, checks, checklist, snapshots, ratings, plants, workouts, measurements, nutrition, training: trainingItems };

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const emit = (local) => listeners.forEach((fn) => fn(local));

const KEEP_DAYS = 30;

export async function load() {
  const [t, c, k, d, l, s, r, pl] = await Promise.all(['tasks', 'categories', 'culture', 'checks', 'checklist', 'snapshots', 'ratings', 'plants'].map((n) => db.getAll(n)));
  for (const name of ['workouts', 'measurements', 'nutrition', 'training']) (await db.getAll(name)).forEach((x) => maps[name].set(x.id, x));
  pl.forEach((x) => plants.set(x.id, x));
  r.forEach((x) => ratings.set(x.id, x));
  s.forEach((x) => snapshots.set(x.id, x));
  d.forEach((x) => checks.set(x.id, x));
  l.forEach((x) => checklist.set(x.id, x));
  t.forEach((x) => tasks.set(x.id, x));
  c.forEach((x) => cats.set(x.id, x));
  k.forEach((x) => culture.set(x.id, x));
  await prune();
}

// Forget completed/deleted items after 30 days (the server does the same).
// Tasks and report history are kept, so reports can look back.
async function prune() {
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  for (const [store, map] of Object.entries(maps)) {
    if (store === 'tasks' || store === 'snapshots' || store === 'ratings') continue;
    const gone = [];
    for (const r of map.values()) {
      const end = r.deleted_at || r.completed_at || r.done_at || (store === 'checks' ? r.day : null);
      if (end && !r.dirty && Date.parse(end) < cutoff) { gone.push(r.id); map.delete(r.id); }
    }
    if (gone.length) await db.deleteMany(store, gone);
  }
}

export async function reset() {
  tasks.clear();
  cats.clear();
  culture.clear();
  checks.clear();
  checklist.clear();
  snapshots.clear();
  ratings.clear();
  plants.clear();
  workouts.clear();
  measurements.clear();
  nutrition.clear();
  trainingItems.clear();
  await db.clearAll();
  emit(false);
}

// ─── Queries ──────────────────────────────────────────────

export const activeTasks = () => [...tasks.values()].filter((t) => !t.deleted_at && !t.completed_at);
export const activeCats = () => [...cats.values()].filter((c) => !c.deleted_at).sort((a, b) => a.sort_key - b.sort_key);
export const catById = (id) => { const c = id && cats.get(id); return c && !c.deleted_at ? c : null; };

export const tasksIn = (status) =>
  activeTasks().filter((t) => t.status === status).sort((a, b) => a.sort_key - b.sort_key || a.created_at.localeCompare(b.created_at));

export const topSortKey = (status) => {
  const list = tasksIn(status);
  return list.length ? list[0].sort_key - 1 : 0;
};

export const pendingCount = () =>
  Object.values(maps).reduce((n, m) => { for (const r of m.values()) if (r.dirty) n++; return n; }, 0);

export const isChecked = (day, item) => Boolean(checks.get(`${day}:${item}`)?.done);
export function toggleCheck(day, item) {
  const id = `${day}:${item}`;
  const cur = checks.get(id) || { id, day, item, done: false, deleted_at: null };
  return write('checks', { ...cur, done: !cur.done });
}

export const cultureIn = (kind) =>
  [...culture.values()].filter((c) => c.kind === kind && !c.deleted_at && !c.done_at)
    .sort((a, b) => a.sort_key - b.sort_key || a.created_at.localeCompare(b.created_at));

// Checklist items: unchecked first (in their order), then checked ones.
export const listItems = (list) =>
  [...checklist.values()].filter((i) => i.list === list && !i.deleted_at)
    .sort((a, b) => a.sort_key - b.sort_key || a.created_at.localeCompare(b.created_at));
export const listTodo = (list) => listItems(list).filter((i) => !i.checked);
export const listDone = (list) => listItems(list).filter((i) => i.checked);

export function createListItem(fields) {
  const items = listItems(fields.list);
  return write('checklist', {
    id: crypto.randomUUID(), list: 'groceries', title: '', checked: false, kind: null, deleted_at: null,
    created_at: nowISO(), sort_key: items.length ? items.at(-1).sort_key + 1 : 0, ...fields,
  });
}

export function updateListItem(id, patch) {
  const i = checklist.get(id);
  return i ? write('checklist', { ...i, ...patch }) : null;
}

// Overall weather, rated 1–10 by you each morning ('am') and evening ('pm'). null clears it.
export const getRating = (day, period) => ratings.get(`${day}:${period}`)?.value ?? null;
export function setRating(day, period, value) {
  const id = `${day}:${period}`;
  const cur = ratings.get(id) || { id, day, period, value: null, deleted_at: null };
  return write('ratings', { ...cur, value });
}

// Plants
export const activePlants = () => [...plants.values()].filter((p) => !p.deleted_at);
export function createPlant(fields) {
  const all = activePlants();
  return write('plants', {
    id: crypto.randomUUID(), name: '', water_every: 7, watered_on: null, notes: '', deleted_at: null,
    created_at: nowISO(), sort_key: all.length ? Math.max(...all.map((p) => p.sort_key)) + 1 : 0, ...fields,
  });
}
export function updatePlant(id, patch) {
  const p = plants.get(id);
  return p ? write('plants', { ...p, ...patch }) : null;
}

// Training
export const createWorkout = (fields) => write('workouts', {
  id: crypto.randomUUID(), day: null, status: 'planned', type: '', title: '', part: null, exercises: [], notes: '',
  deleted_at: null, created_at: nowISO(), ...fields,
});
export function updateWorkout(id, patch) {
  const w = workouts.get(id);
  return w ? write('workouts', { ...w, ...patch }) : null;
}
export const createMeasurement = (fields) => write('measurements', {
  id: crypto.randomUUID(), day: null, metric: 'weight', value: 0, device: null, fasted: null, notes: '',
  deleted_at: null, created_at: nowISO(), ...fields,
});
export function updateMeasurement(id, patch) {
  const m = measurements.get(id);
  return m ? write('measurements', { ...m, ...patch }) : null;
}
export const putTrainingItem = (item) => write('training', { deleted_at: null, ...item });

const emptyDay = (day) => ({ id: day, day, shake: null, skyr: null, kcal_min: null, kcal_max: null, protein_g: null, full_day: null, notes: '', deleted_at: null });
export const hasFood = (day, key) => Boolean(nutrition.get(day)?.[key]);
export const toggleFood = (day, key) => write('nutrition', { ...emptyDay(day), ...nutrition.get(day), [key]: !hasFood(day, key) });

// Many new records at once (import): saved together, one redraw.
export function createMany(byStore) {
  const now = nowISO();
  for (const [store, list] of Object.entries(byStore)) {
    if (!list.length) continue;
    const recs = list.map((r) => ({ deleted_at: null, ...(store === 'workouts' || store === 'measurements' ? { created_at: now } : {}), ...r, updated_at: now, dirty: 1 }));
    recs.forEach((r) => maps[store].set(r.id, r));
    db.putMany(store, recs).catch((e) => console.error('Saving on this device failed', e));
  }
  emit(true);
}

// How many tasks are in each lane today; written only when the numbers change.
export function recordSnapshot(day) {
  const n = { backlog: 0, week: 0, today: 0 };
  for (const t of activeTasks()) if (t.status in n) n[t.status]++;
  const cur = snapshots.get(day);
  if (cur && cur.backlog === n.backlog && cur.week === n.week && cur.today === n.today) return null;
  return write('snapshots', { id: day, day, ...n });
}

export const dirtyRecords = (store) => [...maps[store].values()].filter((r) => r.dirty);

// ─── Local changes ───────────────────────────────────────

function write(store, rec) {
  rec.updated_at = nowISO();
  rec.dirty = 1;
  maps[store].set(rec.id, rec);
  db.putMany(store, [rec]).catch((e) => console.error('Saving on this device failed', e));
  emit(true);
  return rec;
}

export function createTask(fields) {
  const now = nowISO();
  return write('tasks', {
    id: crypto.randomUUID(), title: '', notes: '', status: 'backlog', category_id: null, due_date: null,
    sort_key: 0, completed_at: null, deleted_at: null, created_at: now, ...fields,
  });
}

export function updateTask(id, patch) {
  const t = tasks.get(id);
  return t ? write('tasks', { ...t, ...patch }) : null;
}

export function createCat(fields) {
  const last = activeCats().at(-1);
  return write('categories', {
    id: crypto.randomUUID(), name: 'New category', color: 'slate',
    sort_key: last ? last.sort_key + 1 : 0, deleted_at: null, ...fields,
  });
}

export function updateCat(id, patch) {
  const c = cats.get(id);
  return c ? write('categories', { ...c, ...patch }) : null;
}

export function createCulture(fields) {
  const list = cultureIn(fields.kind);
  return write('culture', {
    id: crypto.randomUUID(), kind: 'book', title: '', notes: '', done_at: null, deleted_at: null,
    created_at: nowISO(), sort_key: list.length ? list[0].sort_key - 1 : 0, ...fields,
  });
}

export function updateCulture(id, patch) {
  const c = culture.get(id);
  return c ? write('culture', { ...c, ...patch }) : null;
}

// Default categories use fixed ids, so if two devices create them at the
// same time they merge into one set instead of duplicating.
const DEFAULT_CATS = [
  ['8f1d3a00-0000-4000-8000-000000000001', 'Work', 'blue'],
  ['8f1d3a00-0000-4000-8000-000000000002', 'Home', 'amber'],
  ['8f1d3a00-0000-4000-8000-000000000003', 'Health', 'green'],
  ['8f1d3a00-0000-4000-8000-000000000004', 'Errands', 'rose'],
];
export function seedCategoriesIfEmpty() {
  if (cats.size) return false;
  DEFAULT_CATS.forEach(([id, name, color], i) =>
    write('categories', { id, name, color, sort_key: i, deleted_at: null }));
  return true;
}

// ─── Sync support ────────────────────────────────────────

// After a successful push: clear `dirty` unless the record changed again meanwhile.
export async function markClean(store, pushed) {
  const map = maps[store];
  const changed = [];
  for (const p of pushed) {
    const cur = map.get(p.id);
    if (cur && cur.dirty && cur.updated_at === p.updated_at) { cur.dirty = 0; changed.push(cur); }
  }
  if (changed.length) await db.putMany(store, changed);
}

const FIELDS = {
  tasks: ['id', 'title', 'notes', 'status', 'category_id', 'due_date', 'sort_key', 'completed_at', 'created_at', 'updated_at', 'deleted_at'],
  categories: ['id', 'name', 'color', 'sort_key', 'updated_at', 'deleted_at'],
  culture: ['id', 'kind', 'title', 'notes', 'sort_key', 'done_at', 'created_at', 'updated_at', 'deleted_at'],
  checks: ['id', 'day', 'item', 'done', 'updated_at', 'deleted_at'],
  checklist: ['id', 'list', 'title', 'checked', 'kind', 'sort_key', 'created_at', 'updated_at', 'deleted_at'],
  snapshots: ['id', 'day', 'backlog', 'week', 'today', 'updated_at'],
  ratings: ['id', 'day', 'period', 'value', 'updated_at', 'deleted_at'],
  plants: ['id', 'name', 'water_every', 'watered_on', 'notes', 'care', 'sort_key', 'created_at', 'updated_at', 'deleted_at'],
  workouts: ['id', 'day', 'status', 'type', 'title', 'part', 'exercises', 'notes', 'created_at', 'updated_at', 'deleted_at'],
  measurements: ['id', 'day', 'metric', 'value', 'device', 'fasted', 'notes', 'created_at', 'updated_at', 'deleted_at'],
  nutrition: ['id', 'day', 'shake', 'skyr', 'kcal_min', 'kcal_max', 'protein_g', 'full_day', 'notes', 'updated_at', 'deleted_at'],
  training: ['id', 'kind', 'data', 'updated_at', 'deleted_at'],
};
export const toServer = (store, r) => Object.fromEntries(FIELDS[store].map((k) => [k, r[k] ?? null]));

const normTs = (v) => (v ? new Date(v).toISOString() : null);

// Merge rows pulled from the server. Newer edit wins; unsynced local edits
// that are newer than the server's copy are kept and pushed next time.
export async function applyRemote(store, rows) {
  const map = maps[store];
  const changed = [];
  for (const row of rows) {
    const rec = Object.fromEntries(FIELDS[store].map((k) => [k, row[k] ?? null]));
    for (const k of ['updated_at', 'deleted_at', 'completed_at', 'done_at', 'created_at']) if (k in rec) rec[k] = normTs(rec[k]);
    if ('notes' in rec) rec.notes = rec.notes ?? '';
    rec.dirty = 0;
    const cur = map.get(rec.id);
    if (cur && cur.dirty && Date.parse(cur.updated_at) > Date.parse(rec.updated_at)) continue;
    map.set(rec.id, rec);
    changed.push(rec);
  }
  if (changed.length) {
    await db.putMany(store, changed);
    emit(false);
  }
  return changed.length;
}
