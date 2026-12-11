// Two-way sync with Supabase: push local changes, then pull what changed on
// the server since the last pull. Runs on start, after edits, when the device
// comes back online or the app comes to the front, and every 30 seconds.

import { sb } from './supabase-client.js';
import * as store from './store.js';
import * as db from './db.js';

const PAGE = 500;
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

    // Daily checks have their own function. A problem there must never block tasks:
    // keep the ticks on this device and say why.
    const pd = store.dirtyRecords('checks').map((r) => store.toServer('checks', r));
    if (pd.length) {
      const { error } = await sb.rpc('push_checks', { p_checks: pd });
      if (!error) await store.markClean('checks', pd);
      else if (error.code === 'PGRST202') warning = 'Daily buttons are saved on this device only: the database update for them (supabase/schema.sql) has not been run yet.';
      else warning = `Daily buttons could not sync: ${error.message}`;
    }

    // 2. Pull
    const since = await db.getMeta('last_pull');
    const after = since ? new Date(Date.parse(since) - OVERLAP_MS).toISOString() : null;
    let newest = since || null;
    for (const [table, local] of [['categories', 'categories'], ['tasks', 'tasks'], ['culture_items', 'culture'], ['daily_checks', 'checks']]) {
      for (let from = 0; ; from += PAGE) {
        let q = sb.from(table).select('*').order('server_updated_at', { ascending: true }).range(from, from + PAGE - 1);
        if (after) q = q.gt('server_updated_at', after);
        const { data, error } = await q;
        // The culture table arrives with a database update; until it exists, sync the rest.
        if (error && table !== 'tasks' && table !== 'categories') {
          if (error.code !== 'PGRST205' && error.code !== '42P01') warning = `Could not download ${table}: ${error.message}`;
          break;
        }
        if (error) throw error;
        await store.applyRemote(local, data);
        for (const r of data) if (!newest || Date.parse(r.server_updated_at) > Date.parse(newest)) newest = r.server_updated_at;
        if (data.length < PAGE) break;
      }
    }
    if (newest) await db.setMeta('last_pull', newest);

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
