// Weather comfort index for Warsaw, 1 (hardest on weather-sensitive people) to 10 (best), worked out per day from
// public weather data (Open-Meteo). Our own rule of thumb, not an official or medical index.
// Only Warsaw's coordinates and dates are sent. Results are kept on the device for offline use.

import { iso, today, addDays, parseDay } from './dates.js';

const PLACE = 'latitude=52.23&longitude=21.01&timezone=Europe%2FWarsaw&hourly=pressure_msl,temperature_2m,apparent_temperature,wind_gusts_10m';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const KEY = 'wb.meteo.comfort'; // 'wb.meteo' held the first version, where 10 was the worst
const RECENT = 10;            // days back taken from the forecast service; the archive lags by a few days
const REFRESH = 3 * 36e5;     // how often the recent days are fetched again
const RETRY = 60e3;           // pause after a failed or incomplete download
const FIRST = '1940-01-02';   // the archive starts on 1 January 1940

// ─── The index ───────────────────────────────────────────

// 0 up to `low`, rising evenly to `points` at `high`.
const ramp = (v, low, high, points) => Math.max(0, Math.min(1, (v - low) / (high - low))) * points;

export function indexOf({ pressure, temp, gust, feels }) {
  const strain = 0
    + ramp(pressure, 3, 15, 5)   // largest pressure change over 12 hours, hPa
    + ramp(temp, 2, 8, 2)        // change of average temperature from the day before, °C
    + ramp(gust, 40, 80, 1.5)    // strongest gust, km/h
    + ramp(feels, 27, 35, 1.5);  // heat: highest "feels like" temperature, °C
  return Math.max(1, 10 - Math.round(strain));
}

// Hourly data → { 'YYYY-MM-DD': index }. The first day only serves as the "day before".
// Days with missing hours are left out rather than guessed.
export function scoreDays(h) {
  const byDay = new Map();
  h.time.forEach((t, i) => {
    const k = t.slice(0, 10);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(i);
  });
  const pick = (idx, name) => idx.map((i) => h[name][i]);
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const out = {};
  const days = [...byDay.entries()];
  for (let n = 1; n < days.length; n++) {
    const [day, idx] = days[n];
    const prev = days[n - 1][1];
    const p = h.pressure_msl;
    const needed = [...pick(prev, 'temperature_2m'), ...pick(prev, 'pressure_msl'), ...pick(idx, 'pressure_msl'),
      ...pick(idx, 'temperature_2m'), ...pick(idx, 'apparent_temperature'), ...pick(idx, 'wind_gusts_10m')];
    if (idx.length < 23 || prev.length < 23 || needed.some((v) => v == null)) continue;
    out[day] = indexOf({
      pressure: Math.max(...idx.map((i) => Math.abs(p[i] - p[i - 12]))),
      temp: Math.abs(mean(pick(idx, 'temperature_2m')) - mean(pick(prev, 'temperature_2m'))),
      gust: Math.max(...pick(idx, 'wind_gusts_10m')),
      feels: Math.max(...pick(idx, 'apparent_temperature')),
    });
  }
  return out;
}

export const levelOf = (v) => (v > 7.5 ? 'good' : v > 4.5 ? 'moderate' : 'hard');

// ─── Download and keep ───────────────────────────────────

let cache = { at: 0, days: {} }; // at: when the recent days were last fetched
try {
  localStorage.removeItem('wb.meteo');
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved?.days) cache = saved;
} catch { /* nothing saved, or storage unavailable */ }

export const get = (day) => cache.days[day] ?? null;

const running = new Map(); // url → download in progress
const tried = new Map();   // url → time of the last attempt

async function download(url, recent) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20e3), credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`Weather data: ${res.status}`);
  const scores = scoreDays((await res.json()).hourly);
  Object.assign(cache.days, scores);
  if (recent && scores[iso(today())] != null) cache.at = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* still shown until the app closes */ }
}

// Makes sure the days from..to are there. Resolves to false if something could not be downloaded.
export async function load(from, to) {
  const now = today();
  const firstRecent = iso(addDays(now, -RECENT));
  const last = iso(to > now ? now : to);
  const jobs = [];
  const add = (base, a, b, recent) => jobs.push({ url: `${base}?${PLACE}&start_date=${iso(addDays(parseDay(a), -1))}&end_date=${b}`, recent });

  const missing = [];
  let recentMissing = false;
  for (let d = from; iso(d) <= last; d = addDays(d, 1)) {
    const k = iso(d);
    if (k < FIRST || cache.days[k] != null) continue;
    if (k < firstRecent) missing.push(k); else recentMissing = true;
  }
  if (missing.length) add(ARCHIVE, missing[0], missing.at(-1), false);
  if (last >= firstRecent && (recentMissing || Date.now() - cache.at > REFRESH)) add(FORECAST, firstRecent, iso(now), true);

  const results = await Promise.all(jobs.map(async ({ url, recent }) => {
    if (!running.has(url)) {
      if (Date.now() - (tried.get(url) ?? 0) < RETRY) return false;
      tried.set(url, Date.now());
      running.set(url, download(url, recent).finally(() => running.delete(url)));
    }
    try { await running.get(url); return true; } catch { return false; }
  }));
  return results.every(Boolean);
}
