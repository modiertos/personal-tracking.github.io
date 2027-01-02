import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexOf, scoreDays, levelOf } from '../js/meteo.js';

const hours = (n, f) => {
  const h = { time: [], pressure_msl: [], temperature_2m: [], apparent_temperature: [], wind_gusts_10m: [] };
  for (let i = 0; i < n * 24; i++) {
    h.time.push(`2026-03-0${1 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
    const v = { p: 1015, t: 10, g: 10, ...f(i) };
    h.pressure_msl.push(v.p); h.temperature_2m.push(v.t); h.apparent_temperature.push(v.t); h.wind_gusts_10m.push(v.g);
  }
  return h;
};

test('the index stays within 1–10', () => {
  assert.equal(indexOf({ pressure: 0, temp: 0, gust: 0, feels: -20 }), 10);
  assert.equal(indexOf({ pressure: 15, temp: 8, gust: 80, feels: 20 }), 1);
  assert.equal(indexOf({ pressure: 99, temp: 99, gust: 999, feels: 99 }), 1);
});

test('calm days score 10, a passing front scores low, also across midnight', () => {
  assert.deepEqual(scoreDays(hours(3, () => ({}))), { '2026-03-02': 10, '2026-03-03': 10 });
  const s = scoreDays(hours(3, (i) => ({ p: 1015 - Math.max(0, Math.min(16, i - 40)) })));
  assert.equal(s['2026-03-03'] <= 6, true);
});

test('a day with missing hours is left out, not guessed', () => {
  const h = hours(3, () => ({}));
  h.pressure_msl[60] = null;
  assert.deepEqual(scoreDays(h), { '2026-03-02': 10 });
});

test('levels', () => assert.deepEqual([3, 5, 8].map(levelOf), ['hard', 'moderate', 'good']));
