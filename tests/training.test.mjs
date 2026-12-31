// Run with: node --test
// All numbers here are made up. Never put real training or health data in this public repository.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as rules from '../js/training-rules.js';

// The store saves to IndexedDB in the browser; here only the in-memory part matters.
globalThis.indexedDB = { open: () => ({}) };
const store = await import('../js/store.js');
const training = await import('../js/training.js');
const { stableId } = await import('../js/plants.js');
const { iso, today, addDays, weekEnd } = await import('../js/dates.js');

const clear = () => ['tasks', 'cats', 'workouts', 'measurements', 'nutrition', 'trainingItems'].forEach((m) => store[m].clear());
const file = () => JSON.stringify({
  tryb_planu: { nazwa: 'uproszczony', od: '2020-01-01', treningi_w_tygodniu: 3 },
  cwiczenia: [{ id: 'przysiad_sztanga', liczy_sie_jako_nogi: true }, { id: 'chest_press', liczy_sie_jako_nogi: false }],
  szablony: {
    nogi: [{ cwiczenie: 'przysiad_sztanga', serie: null, powt: null, kg: null, sek: null, min: null, uwagi: 'Kolejno 10, 12,5, 15 kg; potem przerwa' }],
    gora: [{ cwiczenie: 'chest_press', serie: 3, powt: [8, 10], kg: 11, sek: null, min: null, uwagi: null }],
  },
  treningi: [
    { data: '2020-01-06', typ: 'gora', pora: 'wieczór', uwagi: null, cwiczenia: [{ cwiczenie: 'chest_press', serie: [{ kg: 9, powt: 10 }, { kg: 9, powt: null }], uwagi: null }] },
    { data: '2020-01-06', typ: 'gora', pora: null, uwagi: null, cwiczenia: [] },
  ],
  pomiary: [
    { data: '2020-01-06', metryka: 'waga', wartosc: 50, urzadzenie: 'A', na_czczo: false, uwagi: null },
    { data: '2020-01-06', metryka: 'waga', wartosc: 51, urzadzenie: 'B', na_czczo: null, uwagi: null },
  ],
  jedzenie: [{ data: '2020-01-06', kcal_min: 1000, kcal_max: 1100, bialko_g: 50, dzien_pelny: false, uwagi: null }],
  przerwy: [{ od: '2020-02-01', do: '2020-02-03', powod: 'x' }],
  punkty_planu: [{ metryka: 'chest_press', data: '2020-03-01', plan: 12, min: 11, max: 13 }],
});
beforeEach(clear);

test('legs need two full days off in between', () => {
  assert.deepEqual(rules.legConflicts('2020-01-08', ['2020-01-06']), ['2020-01-06']);
  assert.deepEqual(rules.legConflicts('2020-01-09', ['2020-01-06']), []);
  assert.deepEqual(rules.legConflicts('2020-01-05', ['2020-01-06', '2020-01-09']), ['2020-01-06']);
  assert.deepEqual(rules.legConflicts('2020-03-30', ['2020-03-28']), ['2020-03-28']);   // clocks change
});

test('the week starts on Monday', () => {
  const w = ['2020-01-05', '2020-01-06', '2020-01-12', '2020-01-13'].map((day) => ({ day, status: 'done' }));
  assert.equal(rules.doneInWeek([...w, { day: '2020-01-07', status: 'planned' }], new Date(2020, 0, 8)), 2);
});

test('a log starts from the plan, then from last time', () => {
  const last = { sets: [{ kg: 10, reps: 9 }, { kg: 10, reps: 8 }] };
  assert.deepEqual(rules.prefillSets({ sets: 2, reps: [8, 10], kg: 12.5 }, 'kg', last), [{ kg: 12.5, reps: 8 }, { kg: 12.5, reps: 8 }]);
  assert.deepEqual(rules.prefillSets({ sets: 2, reps: [6, 10], kg: 10 }, 'kg', last), [{ kg: 10, reps: 9 }, { kg: 10, reps: 8 }]);
  assert.deepEqual(rules.prefillSets({ sets: 3, kg: [5, 10, 15] }, 'kg', null).map((s) => s.kg), [5, 10, 15]);
  assert.deepEqual(rules.prefillSets({}, 'kg', null), [{ kg: null, reps: null }]);
});

test('ten minutes: three strength exercises, two sets', () => {
  const list = [{ exercise: 'bieznia', min: 5 }, ...['chest_press', 'deska', 'wykroki', 'negatywy'].map((exercise) => ({ exercise, sets: 3 }))];
  const short = rules.shorten(list, (k) => rules.EXERCISES[k][1]);
  assert.deepEqual(short.map((i) => i.exercise), ['chest_press', 'deska', 'wykroki']);
  assert.ok(short.every((i) => i.sets === 2));
});

test('records: heavier, or more reps at the same weight; unknown reps prove nothing', () => {
  assert.equal(rules.isRecord([{ kg: 12, reps: null }], [{ kg: 10, reps: 10 }], 'kg'), true);
  assert.equal(rules.isRecord([{ kg: 10, reps: 11 }], [{ kg: 10, reps: 10 }], 'kg'), true);
  assert.equal(rules.isRecord([{ kg: 10, reps: 11 }], [{ kg: 10, reps: null }, { kg: 10, reps: 9 }], 'kg'), false);
  assert.equal(rules.isRecord([{ kg: 10, reps: 10 }], [], 'kg'), false);
  assert.equal(rules.isRecord([{ sec: 40 }], [{ sec: 45 }], 'sec'), false);
});

test('typed numbers', () => {
  assert.equal(rules.num('42,5'), 42.5);
  assert.equal(rules.num(''), null);
  assert.equal(rules.num('abc'), null);
  assert.deepEqual(rules.parseKg('20/30/40'), [20, 30, 40]);
  assert.equal(rules.parseKg('12,5'), 12.5);
  assert.deepEqual(rules.parseReps('8-10'), [8, 10]);
  assert.deepEqual(rules.parseReps('10'), [10, 10]);
});

test('import keeps null, devices and conditions', () => {
  const d = rules.parseImport(JSON.parse(file()), stableId);
  assert.deepEqual(d.workouts[0].exercises[0].sets, [{ kg: 9, reps: 10 }, { kg: 9, reps: null }]);
  assert.equal(d.workouts[0].part, 'evening');
  assert.deepEqual(d.measurements.map((m) => [m.device, m.fasted]), [['A', false], ['B', null]]);
  assert.equal(d.nutrition[0].full_day, false);
  assert.deepEqual(d.items.find((i) => i.id === 'template:nogi').data.items[0].kg, [10, 12.5, 15]);
  assert.equal(new Set(d.workouts.map((w) => w.id)).size, 2);
  assert.throws(() => rules.parseImport({ a: 1 }, stableId));
});

test('importing twice adds nothing, and keeps edits', () => {
  training.applyImport(training.readImport(file()));
  const sizes = () => [store.workouts, store.measurements, store.nutrition, store.trainingItems].map((m) => m.size);
  const before = sizes();
  const w = training.workouts()[0];
  store.updateWorkout(w.id, { notes: 'edited' });
  const again = training.readImport(file());
  assert.equal(training.importSize(again), 0);
  training.applyImport(again);
  assert.deepEqual(sizes(), before);
  assert.equal(store.workouts.get(w.id).notes, 'edited');
  assert.equal(training.weeklyGoal(), 3);
});

const workoutTasks = () => [...store.tasks.values()].filter((t) => t.title.startsWith('🏋️'));
const open = (list) => list.filter((t) => !t.completed_at && !t.deleted_at);

test('a planned workout is one task, and logging it closes the task', () => {
  training.applyImport(training.readImport(file()));
  const w = training.plan({ type: 'gora', day: iso(today()) });
  training.reconcile();
  assert.equal(open(workoutTasks()).length, 1);
  assert.equal(training.linkedTo(open(workoutTasks())[0].id).workout.id, w.id);
  const { records, undo } = training.saveLog(w, { exercises: [{ exercise: 'chest_press', sets: [{ kg: 11, reps: 8 }] }] });
  assert.equal(records.length, 1);
  assert.equal(open(workoutTasks()).length, 0);
  assert.ok(workoutTasks()[0].completed_at);
  undo();
  assert.equal(open(workoutTasks()).length, 1);
  assert.equal(store.workouts.get(w.id).status, 'planned');
});

test('a missed workout leaves the board and is not overdue', () => {
  training.applyImport(training.readImport(file()));
  const w = training.plan({ type: 'nogi', day: iso(today()) });
  const [t] = workoutTasks();
  // The same workout a day later: as if its day was yesterday.
  const yesterday = iso(addDays(today(), -1));
  store.workouts.set(w.id, { ...w, day: yesterday });
  store.tasks.delete(t.id);
  store.tasks.set(stableId(`workout:${w.id}:${yesterday}`), { ...t, id: stableId(`workout:${w.id}:${yesterday}`), due_date: yesterday });
  training.reconcile();
  assert.equal(open(workoutTasks()).length, 0);
  assert.deepEqual(training.restWarning(iso(today()), [{ exercise: 'przysiad_sztanga' }]), []);   // it did not happen
});

test('moving a workout away and back keeps one open task; next week waits', () => {
  training.applyImport(training.readImport(file()));
  const now = iso(today());
  let w = training.plan({ type: 'gora', day: now });
  w = training.reschedule(w, { day: iso(addDays(weekEnd(today()), 3)) });
  assert.equal(open(workoutTasks()).length, 0);
  training.reschedule(w, { day: now });
  assert.equal(open(workoutTasks()).length, 1);
  assert.equal(open(workoutTasks())[0].due_date, now);
});

test('a task deleted on the board is not made again', () => {
  training.applyImport(training.readImport(file()));
  training.plan({ type: 'gora', day: iso(today()) });
  store.updateTask(workoutTasks()[0].id, { deleted_at: new Date().toISOString() });
  training.reconcile();
  assert.equal(open(workoutTasks()).length, 0);
});

test('logged weight closes the weigh-in; nothing is added before training is set up', () => {
  training.reconcile();
  assert.equal(store.tasks.size, 0);
  training.setWeeklyGoal(2);
  training.reconcile();
  const [t] = [...store.tasks.values()];
  assert.equal(t.due_date, iso(weekEnd(today())));
  training.saveMeasurement(null, { metric: 'weight', value: 50, day: t.due_date });
  assert.ok(store.tasks.get(t.id).completed_at);
});

// ─── Charts ──────────────────────────────────────────────
const charts = await import('../js/training-charts.js');

test('devices are separate series; only fasted weigh-ins make the trend', () => {
  const m = (day, value, device, fasted) => ({ metric: 'weight', day, value, device, fasted });
  const s = charts.deviceSeries([m('2020-01-20', 52, 'A', true), m('2020-01-05', 50, 'A', true), m('2020-01-10', 60, 'B', true), m('2020-01-12', 59, 'A', false), m('2020-03-20', 40, 'A', true)], 'weight');
  assert.deepEqual(s.map((x) => [x.name, x.points.length]), [['A', 4], ['B', 1]]);
  assert.deepEqual(charts.trend(s[0].points), [{ day: '2020-01-05', value: 50 }, { day: '2020-01-20', value: 51 }, { day: '2020-03-20', value: 40 }]);
});

test('a lift without recorded reps is a try, not a working set', () => {
  const w = (day, sets) => ({ day, status: 'done', title: 'x', exercises: [{ exercise: 'chest_press', sets }] });
  const p = charts.liftPoints([w('2020-01-02', [{ kg: 12, reps: null }, { kg: 10, reps: 8 }]), w('2020-01-01', [{ kg: 10, reps: 8 }]), w('2020-01-03', []), { ...w('2020-01-04', [{ kg: 99, reps: 1 }]), status: 'planned' }], 'chest_press', 'kg');
  assert.deepEqual(p.map((x) => [x.day, x.value, x.solid]), [['2020-01-01', 10, true], ['2020-01-02', 12, false]]);
});

test('the plan between two points, and nothing outside it', () => {
  const plan = [{ day: '2020-01-01', plan: 10, min: 10, max: 10 }, { day: '2020-01-11', plan: 20, min: 15, max: 25 }];
  assert.deepEqual(charts.planAt(plan, '2020-01-06'), { plan: 15, min: 12.5, max: 17.5 });
  assert.equal(charts.planAt(plan, '2019-12-31'), null);
  assert.equal(charts.planAt(plan, '2020-01-12'), null);
  assert.equal(charts.againstPlan({ day: '2020-01-06', value: 18 }, plan), 'above the planned range');
  assert.equal(charts.againstPlan({ day: '2020-02-06', value: 18 }, plan), '');
});

test('the axis covers the data with round steps', () => {
  for (const v of [[50, 50], [0], [42.5, 55], [1788, 1967], [0, 3]]) {
    const s = charts.scale(v);
    assert.ok(s.min <= Math.min(...v) && s.max >= Math.max(...v) && s.ticks.length >= 3 && s.ticks.length <= 7, JSON.stringify([v, s]));
  }
});
