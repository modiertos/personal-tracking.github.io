// Automatic moves by due date, each done at most once per task:
// - Due today or overdue → Today
// - Due later this week (weeks start Monday) and still in Backlog → This week
// A task is moved only if nobody has touched it since it became due (or since its week
// began). The move itself, or any edit you make, counts as touching it, so a task you move
// out of Today stays where you put it. Edit times sync, so phone and PC agree.
// Leftovers in Today and This week stay where they are.

import * as store from './store.js';
import { today, parseDay, weekStart, weekEnd } from './dates.js';

export function runDailyRules() {
  const day = today();
  const end = weekEnd(day);
  const moves = [];
  for (const t of store.activeTasks()) {
    if (!t.due_date) continue;
    const due = parseDay(t.due_date);
    const touched = Date.parse(t.updated_at || t.created_at);
    if (due <= day) {
      if (t.status !== 'today' && touched < due.getTime()) moves.push([t.id, 'today']);
    } else if (due <= end && t.status === 'backlog' && touched < weekStart(due).getTime()) {
      moves.push([t.id, 'week']);
    }
  }
  for (const [id, status] of moves) store.updateTask(id, { status, sort_key: store.topSortKey(status) });
  return moves.length;
}
