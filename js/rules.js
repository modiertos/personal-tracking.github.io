// Automatic moves, applied once per day on each device.
// - Due today or overdue → Today
// - Due later this week (weeks start Monday) and still in Backlog → This week
// Leftovers in Today and This week stay where they are.
// Because the rules run once per day, a task you move by hand stays put until tomorrow.

import * as store from './store.js';
import * as db from './db.js';
import { today, iso, parseDay, weekEnd } from './dates.js';

export async function runDailyRules() {
  const day = today();
  const key = iso(day);
  if ((await db.getMeta('last_rule_day')) === key) return 0;

  const end = weekEnd(day);
  const moves = [];
  for (const t of store.activeTasks()) {
    if (!t.due_date) continue;
    const due = parseDay(t.due_date);
    if (due <= day && t.status !== 'today') moves.push([t.id, 'today']);
    else if (due <= end && t.status === 'backlog') moves.push([t.id, 'week']);
  }
  for (const [id, status] of moves) store.updateTask(id, { status, sort_key: store.topSortKey(status) });

  await db.setMeta('last_rule_day', key);
  return moves.length;
}
