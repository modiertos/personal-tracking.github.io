// Training rules: plain functions with no storage or screen, so they can be tested (tests/).
// No personal data here: weights, templates, goals and history come from the import file
// and live only in your own database rows.

import { iso, parseDay, weekStart, weekEnd } from './dates.js';

// Known exercises: [name, unit, trains legs]. Unit decides which fields a set has.
export const EXERCISES = {
  bieznia: ['Treadmill', 'min', false],
  bieznia_lub_rowerek: ['Treadmill or bike', 'min', false],
  chest_press: ['Chest press', 'kg', false],
  deska: ['Plank', 'sec', false],
  interwaly: ['Intervals', 'sec', false],
  martwy_ciag_rumunski: ['Romanian deadlift', 'kg', true],
  mostek_biodrowy: ['Glute bridge', 'reps', false],
  negatywy: ['Negative push-ups', 'reps', false],
  odwrotne_rozpietki: ['Reverse fly', 'kg', false],
  pompki_blat_80cm: ['Push-ups, counter 80 cm', 'reps', false],
  pompki_krzeslo_50cm: ['Push-ups, chair 50 cm', 'reps', false],
  pompki_sciana: ['Wall push-ups', 'reps', false],
  pompki_stol: ['Push-ups, table', 'reps', false],
  przysiad_goblet: ['Goblet squat', 'kg', true],
  przysiad_sztanga: ['Barbell squat', 'kg', true],
  rozciaganie_klatki: ['Chest stretch', 'check', false],
  sciaganie_drazka: ['Lat pulldown', 'kg', false],
  uginanie_nog: ['Leg curl', 'kg', true],
  unoszenie_hantli_bokiem: ['Lateral raise', 'kg', false],
  walka_z_cieniem: ['Shadow boxing', 'sec', false],
  wioslowanie_wyciag: ['Cable row', 'kg', false],
  wyciskanie_nad_glowe: ['Overhead press', 'kg', false],
  wykroki: ['Lunges', 'reps', true],
};

export const TYPES = {
  silownia_cale_cialo: 'Gym, full body',
  silownia_gora: 'Gym, upper body',
  dom_lekki: 'Home, light',
  dom_cale_cialo: 'Home, full body',
  silownia_a: 'Gym A',
  silownia_b: 'Gym B',
  dom: 'Home',
  pompki: 'Push-ups',
  test_pompek: 'Push-up test',
  trener_personalny: 'Personal trainer',
};

// Measurements: key, name, unit, key in the import file.
export const METRICS = [
  ['weight', 'Weight', 'kg', 'waga'],
  ['waist', 'Waist', 'cm', 'obwod_talii'],
  ['pushups_max', 'Full push-ups, max', 'reps', 'pelne_pompki_max'],
  ['fat_pct', 'Body fat', '%', 'tluszcz_proc'],
  ['fat_kg', 'Fat mass', 'kg', 'tluszcz_kg'],
  ['visceral_fat', 'Visceral fat', 'level', 'tluszcz_trzewny'],
  ['lean_mass', 'Fat-free mass', 'kg', 'masa_beztluszczowa'],
  ['muscle_kg', 'Skeletal muscle', 'kg', 'miesnie_szkieletowe'],
  ['muscle_pct', 'Muscle', '%', 'miesnie_proc'],
  ['water_l', 'Body water', 'l', 'woda_l'],
  ['water_pct', 'Body water', '%', 'woda_proc'],
  ['bone', 'Bone', 'kg', 'kosci'],
  ['bmi', 'BMI', '', 'bmi'],
  ['bmr', 'Resting energy', 'kcal', 'ppm'],
  ['metabolic_age', 'Metabolic age', 'years', 'wiek_metaboliczny'],
].map(([key, name, unit, source]) => ({ key, name, unit, source }));
export const metric = (key) => METRICS.find((m) => m.key === key) || { key, name: pretty(key), unit: '' };

export function pretty(key) {
  const s = String(key || '').replaceAll('_', ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : 'Workout';
}

// ─── Weeks and rest days ─────────────────────────────────

const dayDiff = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);

// Two full days of rest between leg workouts: Tuesday, then Friday at the earliest.
export const LEG_REST_DAYS = 2;

// The leg workouts too close to `day`. `legDays` are days ('YYYY-MM-DD') that trained legs.
export const legConflicts = (day, legDays) =>
  [...new Set(legDays)].filter((d) => Math.abs(dayDiff(d, day)) <= LEG_REST_DAYS).sort();

export const inWeek = (day, date) => day >= iso(weekStart(date)) && day <= iso(weekEnd(date));
export const doneInWeek = (workouts, date) => workouts.filter((w) => w.status === 'done' && inWeek(w.day, date)).length;

// Planned, but the day has passed: it is not overdue and nothing has to be caught up.
export const isPast = (w, todayIso) => w.status === 'planned' && w.day < todayIso;

// ─── Sets ────────────────────────────────────────────────

const lastWithKg = (sets) => sets.filter((s) => s.kg != null).at(-1)?.kg ?? null;

// The sets to start a log with: weights from the plan; if the plan has none, from last time.
// Reps are last time's at the same weight, otherwise the low end of the planned range.
export function prefillSets(item, unit, last) {
  if (unit === 'check') return [];
  if (unit === 'min') return [{ min: item.min ?? null }];
  const kgs = Array.isArray(item.kg) ? item.kg : null;
  const n = Math.max(1, item.sets || kgs?.length || 1);
  const before = last?.sets || [];
  return Array.from({ length: n }, (_, i) => {
    if (unit === 'sec') return { sec: item.sec ?? before[i]?.sec ?? null };
    const plannedReps = item.reps?.[0] ?? null;
    if (unit === 'reps') return { reps: before[i]?.reps ?? plannedReps };
    const kg = kgs ? kgs[Math.min(i, kgs.length - 1)] : item.kg ?? before[i]?.kg ?? lastWithKg(before);
    const same = before.filter((s) => s.kg === kg && s.reps != null);
    return { kg, reps: (before[i]?.kg === kg ? before[i].reps : null) ?? same.at(-1)?.reps ?? plannedReps };
  });
}

// "Just 10 minutes": the first three strength exercises, two sets each.
export function shorten(items, unitOf) {
  const strength = items.filter((i) => !['min', 'check'].includes(unitOf(i.exercise)) && !isOptional(i));
  return strength.slice(0, 3).map((i) => {
    const kg = Array.isArray(i.kg) ? i.kg.slice(0, 2) : i.kg;
    return { ...i, kg, sets: Math.min(2, i.sets || 2) };
  });
}
export const isOptional = (item) => /opcjonal|optional/i.test(item.note || '');

// The best set: heaviest, then most reps; or the most reps / longest time.
export function bestSet(sets, unit) {
  const field = unit === 'kg' ? 'kg' : unit === 'reps' ? 'reps' : unit === 'sec' ? 'sec' : null;
  if (!field) return null;
  return sets.filter((s) => s[field] != null && s[field] > 0)
    .reduce((a, b) => (!a || b[field] > a[field] || (b[field] === a[field] && (b.reps ?? 0) > (a.reps ?? 0)) ? b : a), null);
}

// Is `now` a new best compared with every earlier set? The first time is a start, not a record.
// The same weight counts only when both numbers of reps are known.
export function isRecord(now, earlier, unit) {
  const a = bestSet(now, unit), b = bestSet(earlier, unit);
  if (!a || !b) return false;
  const field = unit;
  if (a[field] !== b[field]) return a[field] > b[field];
  if (unit !== 'kg' || a.reps == null) return false;
  const same = earlier.filter((s) => s.kg === a.kg);
  return same.every((s) => s.reps != null && s.reps < a.reps);
}

export function setText(s) {
  if (s.min != null) return `${s.min} min`;
  if (s.sec != null) return `${s.sec} s`;
  if (s.kg != null) return `${s.kg} kg${s.reps != null ? ` × ${s.reps}` : ''}`;
  return s.reps != null ? `${s.reps}` : '';
}
// "42.5 kg × 10, 10, 8" when the weight is the same throughout.
export function setsText(sets) {
  const known = sets.filter((s) => setText(s));
  const kg = known[0]?.kg;
  if (known.length > 1 && kg != null && known.every((s) => s.kg === kg)) {
    const reps = known.map((s) => s.reps);
    return reps.some((r) => r != null) ? `${kg} kg × ${reps.map((r) => r ?? '?').join(', ')}` : `${kg} kg, ${known.length} sets`;
  }
  return known.map(setText).join(', ');
}

// Numbers typed by hand: "42,5" and "42.5" are the same; empty or nonsense = not recorded.
export function num(v) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 10000 ? n : null;
}
// Plan fields: weights "42.5" or one per set "20/30/40"; reps "8-10" or "10".
export function parseKg(v) {
  const list = String(v ?? '').split('/').map(num).filter((n) => n != null);
  return list.length > 1 ? list : list[0] ?? null;
}
export function parseReps(v) {
  const list = String(v ?? '').split(/[-–]/).map(num).filter((n) => n != null).sort((a, b) => a - b);
  return list.length ? [list[0], list.at(-1)] : null;
}
export const kgText = (kg) => (Array.isArray(kg) ? kg.join('/') : kg ?? '');
export const repsText = (r) => (r ? (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`) : '');

export function planText(i) {
  const n = i.sets ? `${i.sets} × ` : '';
  return [
    i.min != null ? `${i.min} min` : i.sec != null ? `${n}${i.sec} s` : i.reps ? `${n}${repsText(i.reps)}` : i.sets ? `${i.sets} sets` : '',
    i.kg != null ? `${kgText(i.kg)} kg` : '',
  ].filter(Boolean).join(' · ');
}

// ─── Import file → records ───────────────────────────────
// Ids come from the content, so importing the same file again gives the same ids. Null stays
// null (not recorded). Returns { workouts, measurements, nutrition, items }.

const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && iso(parseDay(v)) === v;
const str = (v, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const n0 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const PARTS = { rano: 'morning', 'przed południem': 'late morning', 'po południu': 'afternoon', wieczór: 'evening' };

export function parseImport(data, stableId) {
  if (!data || typeof data !== 'object' || !(Array.isArray(data.treningi) || data.szablony || Array.isArray(data.pomiary))) {
    throw new Error("This file doesn't look like a training file.");
  }
  const seen = new Map();
  const id = (key) => {          // the same content twice in one file gets its own number
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return stableId(n > 1 ? `${key}#${n}` : key);
  };
  const items = [];
  const item = (key, kind, d) => { if (!items.some((x) => x.id === key)) items.push({ id: key, kind, data: d }); };

  for (const e of rows(data.cwiczenia)) {
    const key = str(e.id, 60);
    if (key) item(`exercise:${key}`, 'exercise', { key, legs: Boolean(e.liczy_sie_jako_nogi) });
  }
  const templates = data.szablony && typeof data.szablony === 'object' ? Object.entries(data.szablony) : [];
  templates.forEach(([key, list], order) => {
    item(`template:${key.slice(0, 60)}`, 'template', {
      key, name: TYPES[key] || pretty(key), order,
      items: rows(list).map((x) => {
        const note = str(x.uwagi);
        const out = { exercise: str(x.cwiczenie, 60), sets: n0(x.serie), reps: Array.isArray(x.powt) ? x.powt.map(n0) : null,
          kg: n0(x.kg), sec: n0(x.sek), min: n0(x.min), note };
        // Weights that go up set by set are written in the note: "Kolejno 20, 30, 40 kg".
        const steps = out.kg == null && note.match(/^Kolejno ((?:\d+(?:[.,]\d+)?, )+\d+(?:[.,]\d+)?) kg/);
        if (steps) { out.kg = steps[1].split(', ').map(num); out.sets ??= out.kg.length; }
        return out;
      }),
    });
  });
  for (const p of rows(data.punkty_planu)) {
    if (isDay(p.data)) item(`point:${str(p.metryka, 60)}:${p.data}`, 'point',
      { metric: str(p.metryka, 60), day: p.data, plan: n0(p.plan), min: n0(p.min), max: n0(p.max) });
  }
  for (const b of rows(data.przerwy)) {
    if (isDay(b.od) && isDay(b.do)) item(`break:${b.od}:${b.do}`, 'break', { from: b.od, to: b.do, reason: str(b.powod) });
  }
  const mode = data.tryb_planu;
  if (mode && isDay(mode.od)) item(`mode:${mode.od}`, 'mode',
    { name: { uproszczony: 'simple', minimum: 'minimum', 'pełny': 'full' }[mode.nazwa] || str(mode.nazwa, 40), from: mode.od, per_week: n0(mode.treningi_w_tygodniu) ?? 2 });

  const workouts = rows(data.treningi).filter((w) => isDay(w.data)).map((w) => {
    const type = str(w.typ, 60) || 'workout';
    return {
      id: id(`import-workout:${w.data}:${type}`), day: w.data, status: 'done', type, title: TYPES[type] || pretty(type),
      part: PARTS[w.pora] || str(w.pora, 40) || null, notes: str(w.uwagi, 4000),
      exercises: rows(w.cwiczenia).map((x) => ({
        exercise: str(x.cwiczenie, 60), feel: null, note: str(x.uwagi),
        sets: rows(x.serie).map((s) => {
          const out = {};
          for (const [from, to] of [['kg', 'kg'], ['powt', 'reps'], ['sek', 'sec'], ['min', 'min']]) if (from in s) out[to] = n0(s[from]);
          if (s.tempo) out.pace = str(s.tempo, 100);
          return out;
        }),
      })),
    };
  });
  const measurements = rows(data.pomiary).filter((m) => isDay(m.data) && n0(m.wartosc) != null).map((m) => {
    const known = METRICS.find((x) => x.source === m.metryka);
    const key = known?.key || str(m.metryka, 60);
    const device = str(m.urzadzenie, 100) || null;
    return {
      id: id(`import-measurement:${m.data}:${key}:${device || ''}`), day: m.data, metric: key, value: m.wartosc,
      device, fasted: typeof m.na_czczo === 'boolean' ? m.na_czczo : null, notes: str(m.uwagi, 4000),
    };
  });
  const nutrition = new Map(rows(data.jedzenie).filter((d) => isDay(d.data)).map((d) => [d.data, {
    id: d.data, day: d.data, shake: null, skyr: null, kcal_min: n0(d.kcal_min), kcal_max: n0(d.kcal_max),
    protein_g: n0(d.bialko_g), full_day: typeof d.dzien_pelny === 'boolean' ? d.dzien_pelny : null, notes: str(d.uwagi, 4000),
  }]));
  return { workouts, measurements, nutrition: [...nutrition.values()], items };
}
