// Weekly menu: breakfast, lunch and dinner for each day, invented from recipes.js.
// Each meal keeps its own copy of the recipe, so it can be edited freely. A meal you wrote or
// edited yourself has no `recipe` key and is never replaced by "New ideas".

import * as store from './store.js';
import { RECIPES } from './recipes.js';
import { iso, today, addDays, weekStart } from './dates.js';

export const SLOTS = [
  { id: 'breakfast', name: 'Breakfast' },
  { id: 'lunch', name: 'Lunch' },
  { id: 'dinner', name: 'Dinner' },
];

export const weekDays = (offset) => {
  const start = addDays(weekStart(today()), offset * 7);
  return Array.from({ length: 7 }, (_, i) => iso(addDays(start, i)));
};
export const minutesOf = (m) => RECIPES.find((r) => r.key === m.recipe)?.min ?? null;

// Pick a recipe: not one already in this week, and if possible not one to avoid (used in a
// nearby week), least of all the one being replaced.
function pick(slot, inWeek, avoid, current) {
  const score = (r) => (inWeek.has(r.key) ? 2 : 0) + (avoid.has(r.key) ? 1 : 0) + (r.key === current ? 1 : 0) + Math.random() * 0.9;
  return RECIPES.filter((r) => r.slot === slot).map((r) => [score(r), r]).sort((a, b) => a[0] - b[0])[0][1];
}

function fill(targets, offset) {
  const ids = new Set(targets.map((t) => `${t.day}:${t.slot}`));
  const keys = (days, keep) => days.flatMap((day) => SLOTS.map((s) => store.getMeal(day, s.id)))
    .filter((m) => m?.recipe && keep(m)).map((m) => m.recipe);
  const inWeek = new Set(keys(weekDays(offset), (m) => !ids.has(m.id)));
  const avoid = new Set(keys([-1, 0, 1].flatMap((n) => weekDays(offset + n)), () => true));
  const rows = targets.map(({ day, slot }) => {
    const r = pick(slot, inWeek, avoid, store.getMeal(day, slot)?.recipe);
    inWeek.add(r.key);
    return { day, slot, recipe: r.key, title: r.title, ingredients: r.ingredients, steps: r.steps };
  });
  return store.setMeals(rows);
}

const slotsFromToday = (offset) => {
  const t = iso(today());
  return weekDays(offset).filter((d) => d >= t).flatMap((day) => SLOTS.map((s) => ({ day, slot: s.id })));
};
export const emptySlots = (offset) => slotsFromToday(offset).filter((x) => !store.getMeal(x.day, x.slot));

// These change the menu and return an undo function.
export const planWeek = (offset) => fill(emptySlots(offset), offset);
export const newIdeas = (offset) =>
  fill(slotsFromToday(offset).filter((x) => { const m = store.getMeal(x.day, x.slot); return !m || m.recipe; }), offset);
export const swap = (day, slot, offset) => fill([{ day, slot }], offset);

// ─── Shopping ────────────────────────────────────────────

const parse = (line) => {
  const m = line.match(/^(.+?):\s*(\d+(?:[.,]\d+)?)\s*(.*)$/);
  return m ? { name: m[1].trim(), n: Number(m[2].replace(',', '.')), unit: m[3].trim() } : { name: line.replace(/:\s*$/, '').trim(), n: null, unit: '' };
};
const nameKey = (title) => parse(title).name.toLowerCase();

// Ingredients of the remaining meals of the week, added up per ingredient.
// `listed`: how many were left out because they are already on the groceries list.
export function shopping(offset) {
  const sums = new Map();
  for (const { day, slot } of slotsFromToday(offset)) {
    for (const line of (store.getMeal(day, slot)?.ingredients || '').split('\n').map((s) => s.trim()).filter(Boolean)) {
      const { name, n, unit } = parse(line);
      const key = name.toLowerCase();
      if (!sums.has(key)) sums.set(key, { name, units: new Map() });
      if (n != null) { const u = sums.get(key).units; u.set(unit, (u.get(unit) || 0) + n); }
    }
  }
  const have = new Set(store.listTodo('groceries').map((i) => nameKey(i.title)));
  const all = [...sums.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const items = all.filter(([key]) => !have.has(key)).map(([, { name, units }]) => {
    const amount = [...units].map(([unit, n]) => `${Math.round(n * 100) / 100}${unit ? ` ${unit}` : ''}`).join(' + ');
    return amount ? `${name}: ${amount}` : name;
  });
  return { items, listed: all.length - items.length };
}
