// Two-way sync with Supabase: push local changes, then pull what changed on
// the server since the last pull. Runs on start, after edits, when the device
// comes back online or the app comes to the front, and every 30 seconds.

import { sb } from './supabase-client.js';
import * as store from './store.js';
import * as db from './db.js';

const PAGE = 500;
const EXTRAS = [
  ['checks', 'push_checks', 'p_checks', 'Daily buttons'],
  ['checklist', 'push_checklist', 'p_items', 'Checklists'],
  ['snapshots', 'push_snapshots', 'p_rows', 'Report history'],
  ['ratings', 'push_ratings', 'p_rows', 'Weather ratings'],
  ['plants', 'push_plants', 'p_rows', 'Plants'],
  ['workouts', 'push_workouts', 'p_rows', 'Workouts'],
  ['measurements', 'push_measurements', 'p_rows', 'Measurements'],
  ['nutrition', 'push_nutrition', 'p_rows', 'Food buttons'],
  ['training', 'push_training_items', 'p_rows', 'Training plan'],
];
const OVERLAP_MS = 60_000; // re-read the last minute each time; merging is idempotent

let status = { state: 'idle', lastSync: null, error: null, warning: null };
const listeners = new Set();
export const onStatus = (fn) => { listeners.add(fn); fn(getStatus()); return () => listeners.delete(fn); };
export const getStatus = () => ({ ...status, pending: store.pendingCount(), online: navigator.onLine });
const set = (patch) => { status = { ...status, ...patch }; const s = getStatus(); listeners.forEach((fn) => fn(s)); };
export const refreshStatus = () => set({});

let running = false;
let again = false;
let timer = null;

export function schedule(ms = 800) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
  refreshStatus();
}

export async function syncNow() {
  if (!sb) return;
  if (running) { again = true; return; }
  if (!navigator.onLine) { set({ state: 'offline' }); return; }

  let session = null;
  try { ({ data: { session } } = await sb.auth.getSession()); } catch { /* network trouble */ }
  if (!session) { set({ state: navigator.onLine ? 'signedout' : 'offline' }); return; }

  running = true;
  set({ state: 'syncing', error: null });
  let warning = null;
  try {
    // 1. Push
    const pt = store.dirtyRecords('tasks').map((r) => store.toServer('tasks', r));
    const pc = store.dirtyRecords('categories').map((r) => store.toServer('categories', r));
    const pk = store.dirtyRecords('culture').map((r) => store.toServer('culture', r));
    if (pk.length) {
      const { error } = await sb.rpc('push_changes_v2', { p_tasks: pt, p_categories: pc, p_culture: pk });
      if (error) throw error;
    } else if (pt.length || pc.length) {
      const { error } = await sb.rpc('push_changes', { p_tasks: pt, p_categories: pc });
      if (error) throw error;
    }
    await store.markClean('tasks', pt);
    await store.markClean('categories', pc);
    await store.markClean('culture', pk);

    // Daily buttons and checklists have their own functions. A problem there must never
    // block tasks: keep the changes on this device and say why.
    const warn = [];
    for (const [local, fn, arg, what] of EXTRAS) {
      const rows = store.dirtyRecords(local).map((r) => store.toServer(local, r));
      if (!rows.length) continue;
      const { error } = await sb.rpc(fn, { [arg]: rows });
      if (!error) await store.markClean(local, rows);
      else if (error.code === 'PGRST202') warn.push(`${what} are saved on this device only: the database update for them (supabase/schema.sql) has not been run yet.`);
      else warn.push(`${what} could not sync: ${error.message}`);
    }
    if (warn.length) warning = warn.join(' ');

    // 2. Pull
    // Each table remembers its own "downloaded up to" time. A table this device has never
    // downloaded (e.g. a section added in a later version) is fetched in full the first time.
    const legacy = await db.getMeta('last_pull');   // older versions kept one time for all tables
    for (const [table, local] of [['categories', 'categories'], ['tasks', 'tasks'], ['culture_items', 'culture'], ['daily_checks', 'checks'], ['checklist_items', 'checklist'], ['board_snapshots', 'snapshots'], ['daily_ratings', 'ratings'], ['plants', 'plants'],
      ['workouts', 'workouts'], ['measurements', 'measurements'], ['nutrition_days', 'nutrition'], ['training_items', 'training']]) {
      const key = `last_pull:${table}`;
      const since = (await db.getMeta(key)) ?? (table === 'tasks' || table === 'categories' ? legacy : null) ?? null;
      const after = since ? new Date(Date.parse(since) - OVERLAP_MS).toISOString() : null;
      let newest = since;
      let ok = true;
      for (let from = 0; ; from += PAGE) {
        let q = sb.from(table).select('*').order('server_updated_at', { ascending: true }).range(from, from + PAGE - 1);
        if (after) q = q.gt('server_updated_at', after);
        const { data, error } = await q;
        // Newer tables arrive with a database update; until they exist, sync the rest.
        if (error && table !== 'tasks' && table !== 'categories') {
          if (error.code !== 'PGRST205' && error.code !== '42P01') warning = [warning, `Could not download ${table}: ${error.message}`].filter(Boolean).join(' ');
          ok = false;
          break;
        }
        if (error) throw error;
        await store.applyRemote(local, data);
        for (const r of data) if (!newest || Date.parse(r.server_updated_at) > Date.parse(newest)) newest = r.server_updated_at;
        if (data.length < PAGE) break;
      }
      if (ok && newest && newest !== since) await db.setMeta(key, newest);
    }

    // 3. First run on a fresh account: create the starter categories.
    if (store.seedCategoriesIfEmpty()) again = true;

    const now = new Date();
    await db.setMeta('last_sync', now.toISOString());
    set({ state: 'synced', lastSync: now, warning });
  } catch (e) {
    console.warn('Sync failed', e);
    set({ state: navigator.onLine ? 'error' : 'offline', error: e?.message || String(e) });
  } finally {
    running = false;
    if (again) { again = false; schedule(200); }
  }
}

export async function init() {
  const last = await db.getMeta('last_sync');
  if (last) status.lastSync = new Date(last);
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 30_000);
}
