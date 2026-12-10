// Date helpers. Due dates are plain local calendar days stored as 'YYYY-MM-DD'.

export const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const today = () => startOfDay(new Date());

export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const parseDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

// Weeks start on Monday.
export const weekStart = (d) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
export const weekEnd = (d) => addDays(weekStart(d), 6);

export const isoWeek = (d) => {
  const t = startOfDay(d);
  t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
  const w1 = new Date(t.getFullYear(), 0, 4);
  return 1 + Math.round(((t - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
};

export const fmt = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => d.toLocaleDateString('en-GB', o);
export const nowISO = () => new Date().toISOString();

export const msUntilMidnight = () => {
  const n = new Date();
  return addDays(startOfDay(n), 1) - n + 1000;
};
