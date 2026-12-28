// Plant care: each plant has care activities (water, fertilise, repot, ...), each with its own
// interval. When an activity falls due this week (or is overdue), a task for it is put on the
// board automatically. Completing that task updates the plant and schedules the next one;
// doing it from the Plants screen completes the task.
//
// Task ids are derived from (plant, activity, due date), so two devices create the same task
// instead of duplicates, and a task you delete is not created again for that date.

import * as store from './store.js';
import { today, iso, parseDay, addDays, weekEnd, startOfDay, nowISO } from './dates.js';

export const ACTIVITIES = [
  { key: 'water', name: 'Water', icon: '💧', every: 7 },
  { key: 'fertilise', name: 'Fertilise', icon: '🌱', every: 30 },
  { key: 'mist', name: 'Mist leaves', icon: '💦', every: 3 },
  { key: 'clean', name: 'Clean leaves', icon: '🧽', every: 30 },
  { key: 'rotate', name: 'Rotate', icon: '🔄', every: 14 },
  { key: 'repot', name: 'Repot', icon: '🪴', every: 365 },
];
export const iconOf = (key) => ACTIVITIES.find((a) => a.key === key)?.icon || '🌿';

const PLANTS_CAT = '8f1d3a00-0000-4000-8000-0000000000a1';

// Activities of a plant. Plants saved before activities existed only have the watering columns.
export function careItems(p) {
  if (Array.isArray(p.care) && p.care.length) return p.care.map((c) => ({ ...c }));
  return [{ key: 'water', name: 'Water', every: p.water_every || 7, last: p.watered_on || null }];
}

// Save activities; the old watering columns are kept in step for older app versions.
export function saveCare(p, items) {
  const w = items.find((c) => c.key === 'water');
  return store.updatePlant(p.id, { care: items, water_every: w ? w.every : p.water_every, watered_on: w ? w.last : null });
}

const dueFrom = (last, every) => (last ? addDays(parseDay(last), every) : today());
export const dueOf = (c) => dueFrom(c.last, c.every);
export const daysLeft = (c) => Math.round((dueOf(c) - today()) / 864e5);
export const taskTitle = (p, c) => `${iconOf(c.key)} ${c.name} ${p.name}`;

// A stable UUID from a string (four FNV-1a hashes with different seeds).
export function stableId(s) {
  const part = (seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, '0');
  };
  const x = part(0x811c9dc5) + part(0x01000193) + part(0x9e3779b9) + part(0x7f4a7c15);
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-5${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
const taskIdFor = (plantId, key, dueIso) => stableId(`plant:${plantId}:${key}:${dueIso}`);
const isOpen = (t) => t && !t.completed_at && !t.deleted_at;

export function plantsCategory() {
  const named = store.activeCats().find((c) => ['plants', 'rośliny', 'kwiaty'].includes(c.name.trim().toLowerCase()));
  if (named) return named.id;
  if (!store.catById(PLANTS_CAT)) store.createCat({ id: PLANTS_CAT, name: 'Plants', color: 'green' });
  return PLANTS_CAT;
}

let running = false;
// Bring the board in line with the plants. Safe to run as often as you like.
export function reconcile() {
  if (running) return 0;
  running = true;
  let created = 0;
  try {
    const horizon = weekEnd(today());
    for (const p of store.activePlants()) {
      const items = careItems(p);
      let changed = false;
      for (const c of items) {
        if (!(c.every > 0)) continue;
        for (let guard = 0; guard < 8; guard++) {
          const dueIso = iso(dueOf(c));
          const expected = taskIdFor(p.id, c.key, dueIso);
          const linked = c.task ? store.tasks.get(c.task) : null;

          // "Done" was undone on the board (the previous task is open again): go back to the
          // previous date and drop the follow-up task if one was already made.
          if ('prev' in c) {
            const prevId = taskIdFor(p.id, c.key, iso(dueFrom(c.prev, c.every)));
            if (prevId !== expected && isOpen(store.tasks.get(prevId))) {
              if (isOpen(linked) && c.task !== prevId) store.updateTask(linked.id, { deleted_at: nowISO() });
              c.last = c.prev; delete c.prev; c.task = prevId; changed = true; continue;
            }
          }

          // The linked task no longer matches the schedule (e.g. a new interval): drop it.
          if (isOpen(linked) && c.task !== expected) {
            store.updateTask(linked.id, { deleted_at: nowISO() });
            c.task = null; changed = true; continue;
          }

          const t = store.tasks.get(expected);
          if (t && t.completed_at && !t.deleted_at) {
            // Done on the board: record it and look at the next date.
            c.prev = c.last; c.last = iso(startOfDay(new Date(t.completed_at))); c.task = expected; changed = true; continue;
          }
          if (t) {
            if (c.task !== expected) { c.task = expected; changed = true; }
            const title = taskTitle(p, c);
            if (isOpen(t) && t.title !== title) store.updateTask(t.id, { title });
            break;
          }
          if (parseDay(dueIso) <= horizon) {
            const status = parseDay(dueIso) <= today() ? 'today' : 'week';
            store.createTask({
              id: expected, title: taskTitle(p, c), status, due_date: dueIso, category_id: plantsCategory(),
              sort_key: store.topSortKey(status), notes: 'Added from Plants. Marking it done updates the plant.',
            });
            c.task = expected; changed = true; created++;
          }
          break;
        }
      }
      if (changed) saveCare(p, items);
    }
  } finally {
    running = false;
  }
  return created;
}

// Done from the Plants screen (today). Returns an undo function.
export function markDone(p, key) {
  const items = careItems(p);
  const c = items.find((x) => x.key === key);
  if (!c) return () => {};
  const linked = c.task ? store.tasks.get(c.task) : null;
  const taskId = isOpen(linked) ? linked.id : null;
  if (taskId) store.updateTask(taskId, { completed_at: nowISO() });
  const before = { last: c.last ?? null, prev: c.prev };
  c.prev = c.last; c.last = iso(today());
  saveCare(p, items);
  return () => {
    const cur = store.plants.get(p.id);
    const again = careItems(cur);
    const x = again.find((y) => y.key === key);
    if (x) {
      // A follow-up task made in the meantime goes away.
      const next = x.task && x.task !== taskId ? store.tasks.get(x.task) : null;
      if (isOpen(next)) store.updateTask(next.id, { deleted_at: nowISO() });
      x.last = before.last;
      if (before.prev === undefined) delete x.prev; else x.prev = before.prev;
      if (taskId) x.task = taskId;
    }
    if (taskId) store.updateTask(taskId, { completed_at: null });
    saveCare(cur, again);
  };
}

// When a plant is deleted, its open tasks go too.
export function removeTasks(p) {
  for (const c of careItems(p)) { const t = c.task && store.tasks.get(c.task); if (isOpen(t)) store.updateTask(t.id, { deleted_at: nowISO() }); }
}
