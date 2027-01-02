import { sb, configured } from './supabase-client.js';
import * as store from './store.js';
import * as sync from './sync.js';
import * as db from './db.js';
import { runDailyRules } from './rules.js';
import { GKINDS, kindById, kindOf } from './groceries.js';
import { RANGES, rangeDates, renderReports } from './reports.js';
import * as plants from './plants.js';
import * as training from './training.js';
import * as trainingUI from './training-ui.js';
import { today, iso, parseDay, addDays, weekStart, weekEnd, fmt, msUntilMidnight } from './dates.js';

const COLS = [
  { id: 'backlog', name: 'Backlog' },
  { id: 'week', name: 'This week' },
  { id: 'today', name: 'Today' },
];
const PALETTE = ['blue', 'teal', 'green', 'amber', 'orange', 'rose', 'violet', 'slate'];

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const isPhone = () => matchMedia('(max-width: 760px)').matches;
const catColor = (c) => (c ? `var(--c-${PALETTE.includes(c.color) ? c.color : 'slate'})` : 'transparent');

const KINDS = [
  { id: 'book', name: 'Books', add: 'Add a book' },
  { id: 'movie', name: 'Movies', add: 'Add a movie' },
  { id: 'exhibition', name: 'Exhibitions', add: 'Add an exhibition' },
  { id: 'sport', name: 'Sports', add: 'Add a sports event' },
  { id: 'music', name: 'Music', add: 'Add music' },
];

const LISTS = [
  { id: 'groceries', name: 'Groceries', add: 'Add groceries', doneLabel: 'In the basket' },
  { id: 'big', name: 'Big shopping', add: 'Add something to buy', doneLabel: 'Bought' },
  { id: 'travel', name: 'Travel', add: 'Add something to pack', doneLabel: 'Packed' },
];
// Your own lists are checklist records too, kept under this name: the title is the list's name
// and the id is what its items have in `list`. So they sync like any other item.
const OWN_LISTS = '@lists';
const allLists = () => [...LISTS, ...store.listItems(OWN_LISTS).map((l) =>
  ({ id: l.id, name: l.title, add: 'Add an item', doneLabel: 'Done', own: true }))];

// Daily routine. The day turns over at 4:00, so late-evening ticks count for the evening before.
const DAILY = [
  { period: 'Morning', key: 'am', items: [['am-health', 'Health'], ['am-cat', 'Cat']] },
  { period: 'Evening', key: 'pm', items: [['pm-cat', 'Cat food & litter']] },
];
const DAY_STARTS_AT = 4;
const routineDay = () => { const d = new Date(); d.setHours(d.getHours() - DAY_STARTS_AT); return iso(d); };

const readFilters = () => { lsSet('wb.filters', '[]'); return new Set(); };  // category filter row removed
const ui = {
  filters: readFilters(),                       // selected category ids; empty = all
  active: 'today',                              // lane shown on phones
  section: ['culture', 'lists', 'reports', 'plants', 'training'].includes(lsGet('wb.section')) ? lsGet('wb.section') : 'board',
  range: RANGES.some((r) => r.id === lsGet('wb.range')) ? lsGet('wb.range') : '30',
  custom: { from: lsGet('wb.rfrom') || '', to: lsGet('wb.rto') || '' },
  list: lsGet('wb.list') || 'groceries',         // checked against the lists when drawn
  gfilter: '',                                  // groceries: '' = all, or a GKINDS id
  kind: KINDS.some((k) => k.id === lsGet('wb.kind')) ? lsGet('wb.kind') : 'book',
  view: null,
};
const saveFilters = () => lsSet('wb.filters', JSON.stringify([...ui.filters]));
const singleFilter = () => (ui.filters.size === 1 ? [...ui.filters][0] : null);

// ─── Boot ────────────────────────────────────────────────

async function boot() {
  registerServiceWorker();
  trainingUI.init({ $, $$, esc, openLayer, closeSheet, toast, visible: () => ui.view === 'board' && ui.section === 'training' });
  trainingUI.wire();
  if (!configured) {
    showLogin('This copy of the app is missing its Supabase key. Add it in js/config.js.');
    return;
  }
  await store.load();
  await sync.init();

  store.onChange((local) => {
    if (ui.view === 'board') { store.recordSnapshot(iso(today())); renderDaily(); renderBoard(); renderCulture(); renderLists(); renderReport(); renderPlants(); trainingUI.render(); syncPlantTasks(); }
    if (local) sync.schedule();
    else sync.refreshStatus();
  });
  sync.onStatus(renderSync);

  sb.auth.onAuthStateChange((event, session) => {
    // Defer: Supabase recommends not awaiting other Supabase calls inside this callback.
    setTimeout(() => {
      if (event === 'SIGNED_IN' && session) onSignedIn(session);
      if (event === 'PASSWORD_RECOVERY' && session) onSignedIn(session).then(openNewPasswordSheet);
      if (event === 'SIGNED_OUT') sync.refreshStatus();
    }, 0);
  });

  const knownUser = await db.getMeta('user_id');
  let session = null;
  try { ({ data: { session } } = await sb.auth.getSession()); } catch { /* offline */ }

  if (session) await onSignedIn(session);
  else if (knownUser) showBoard();   // signed in before: work offline, sync once signed in again
  else showLogin();
}

async function onSignedIn(session) {
  const prev = await db.getMeta('user_id');
  if (prev && prev !== session.user.id) await store.reset();
  await db.setMeta('user_id', session.user.id);
  await db.setMeta('email', session.user.email);
  if ($('#layer #loginForm')) closeSheet();
  if (ui.view !== 'board') showBoard();
  else sync.syncNow();
}

function showBoard() {
  ui.view = 'board';
  $('#loginView').hidden = true;
  $('#boardView').hidden = false;
  $('#fab').hidden = false;
  $('#bottomnav').hidden = false;
  document.body.classList.add('board-mode');
  for (const id of ui.filters) if (!store.catById(id)) ui.filters.delete(id);
  showSection(ui.section);
  $('#fab').hidden = ui.section === 'reports';
  applyRules();
  store.recordSnapshot(iso(today()));
  scheduleMidnight();
  sync.syncNow();
  setTimeout(offerImport, 400);
}

function showSection(name) {
  ui.section = name;
  lsSet('wb.section', name);
  $('#boardPane').hidden = name !== 'board';
  $('#culturePane').hidden = name !== 'culture';
  $('#listsPane').hidden = name !== 'lists';
  $('#reportsPane').hidden = name !== 'reports';
  $('#plantsPane').hidden = name !== 'plants';
  $('#trainingPane').hidden = name !== 'training';
  $('#fab').hidden = name === 'reports';
  $('#viewTitle').textContent = { culture: 'Culture', lists: 'Checklists', reports: 'Reports', plants: 'Plants', training: 'Training' }[name] || 'Week Board';
  $('#fab').setAttribute('aria-label', { culture: 'Add to culture list', lists: 'Add to checklist', plants: 'Add a plant', training: trainingUI.addLabel }[name] || 'Add task');
  $$('[data-nav]').forEach((b) => (b.dataset.nav === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  renderDaily();
  renderBoard();
  renderCulture();
  renderLists();
  renderReport();
  renderPlants();
  trainingUI.render();
}

function renderReport() {
  if (ui.view !== 'board' || ui.section !== 'reports') return;
  $('#ranges').innerHTML = RANGES.map((r) =>
    `<button class="chip" type="button" data-range="${r.id}" aria-pressed="${ui.range === r.id}">${r.name}</button>`).join('');
  const custom = ui.range === 'custom';
  $('#customRange').hidden = !custom;
  const range = rangeDates(ui.range, ui.custom);
  if (custom) { $('#rFrom').value = iso(range.from); $('#rTo').value = iso(range.to); }
  const y = $('#report').scrollTop;
  renderReports($('#report'), range);
  $('#report').scrollTop = y;
}
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { renderReport(); trainingUI.resized(); }, 150); });

function renderDaily() {
  if (ui.view !== 'board') return;
  const day = routineDay();
  $('#daily').dataset.day = day;
  $('#daily').innerHTML = DAILY.map((g) => `
    <div class="dgroup"><span class="lbl"><span class="long">${g.period}</span><span class="short" aria-hidden="true">${g.key.toUpperCase()}</span></span>${weatherChip(day, g)}${g.items.map(([id, name]) => {
      const on = store.isChecked(day, id);
      return `<button class="dcheck" type="button" data-check="${id}" aria-pressed="${on}"><span class="box" aria-hidden="true">✓</span><span class="name">${esc(name)}</span></button>`;
    }).join('')}</div>`).join('');
}
// Overall weather: your own 1–10 rating for the morning and the evening.
function weatherChip(day, g) {
  const v = store.getRating(day, g.key);
  return `<button class="dcheck weather" type="button" data-rate="${g.key}" aria-pressed="${v != null}"
    aria-label="${g.period} weather: ${v ?? 'not rated'}" title="${g.period} weather (1–10)"><span class="box" aria-hidden="true">${v ?? '–'}</span><svg class="wicon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.95 12.5A4 4 0 0 0 8 13"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/></svg><span class="name">Weather</span></button>`;
}

// Yesterday can be rated too, for when you forgot. The chips always show today.
function openRating(key) {
  const g = DAILY.find((x) => x.key === key);
  const now = routineDay();
  const days = { Today: now, Yesterday: iso(addDays(parseDay(now), -1)) };
  let pick = 'Today';
  openLayer(`
    <div class="sheet" id="rateSheet" role="dialog" aria-modal="true" aria-labelledby="rt-h">
      <h3 id="rt-h">${g.period} weather</h3>
      <div class="seg two" role="group" aria-label="Day">${Object.keys(days).map((d) =>
        `<button type="button" data-rate-day="${d}">${d}</button>`).join('')}</div>
      <p class="muted" id="rateAsk" aria-live="polite"></p>
      <div class="rate-grid">${Array.from({ length: 10 }, (_, i) => i + 1).map((n) =>
        `<button type="button" data-rate-val="${n}">${n}</button>`).join('')}</div>
      <div class="actions">
        <button type="button" class="btn danger" data-rate-val="">Clear</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
      </div>
    </div>`);
  const sheet = $('#rateSheet');
  const show = () => {
    const cur = store.getRating(days[pick], key);
    sheet.querySelectorAll('[data-rate-day]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.rateDay === pick));
    sheet.querySelectorAll('.rate-grid button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.rateVal) === cur));
    sheet.querySelector('.btn.danger').hidden = cur == null;
    $('#rateAsk').textContent = `${fmt(parseDay(days[pick]))}: how ${pick === 'Today' ? 'is' : 'was'} it overall, from 1 to 10?`;
  };
  show();
  sheet.addEventListener('click', (e) => {
    const d = e.target.closest('[data-rate-day]');
    if (d) { pick = d.dataset.rateDay; show(); return; }
    const b = e.target.closest('[data-rate-val]');
    if (!b) return;
    const value = b.dataset.rateVal ? Number(b.dataset.rateVal) : null;
    store.setRating(days[pick], key, value);
    closeSheet();
    // The chip doesn't show yesterday, so say that it was saved.
    if (pick === 'Yesterday') toast(`Yesterday ${g.period.toLowerCase()}: ${value ?? 'rating cleared'}`);
  });
}

// Reset in the morning: redraw when the routine day changes (checked every minute and on return to the app).
setInterval(() => { if (ui.view === 'board' && $('#daily').dataset.day !== routineDay()) { renderDaily(); renderPlants(); trainingUI.render(); } }, 60_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') renderDaily(); });

// Phone: show one lane at a time. `ui.active` decides which; the board's scroll position follows it,
// and only a swipe by the user changes it the other way round.
let laneGoal = null;      // lane being scrolled to after a tap on a tab
let laneSettle;

function setActiveLane(id) {
  ui.active = id;
  $$('[data-tab]').forEach((t) => t.setAttribute('aria-selected', t.dataset.tab === id));
}
function goToLane(id, smooth = true) {
  const b = $('#board');
  laneGoal = id;
  setActiveLane(id);
  b.scrollTo({ left: $(`#col-${id}`).offsetLeft - b.firstElementChild.offsetLeft, behavior: smooth ? 'smooth' : 'auto' });
  settleLane(500);
}
// Once scrolling has stopped, the tabs show the lane that is really on screen.
function settleLane(ms) {
  clearTimeout(laneSettle);
  laneSettle = setTimeout(() => { laneGoal = null; laneFromScroll(); }, ms);
}
function laneFromScroll() {
  const b = $('#board');
  if (laneGoal || !b.clientWidth || !isPhone()) return;
  const id = COLS[Math.round(b.scrollLeft / b.clientWidth)]?.id;
  if (id && id !== ui.active) setActiveLane(id);
}
$('#board').addEventListener('scroll', () => { laneFromScroll(); settleLane(150); }, { passive: true });
$('#board').addEventListener('touchstart', () => { laneGoal = null; }, { passive: true });

// A hidden board can't be scrolled, so line it up with the active lane whenever it appears or its width changes.
let boardWidth = 0;
new ResizeObserver(() => {
  const b = $('#board');
  if (b.clientWidth === boardWidth) return;
  boardWidth = b.clientWidth;
  if (boardWidth && isPhone() && b.firstElementChild) goToLane(ui.active, false);
}).observe($('#board'));

async function applyRules() {
  training.reconcile();                  // workouts whose day has passed leave the board first
  const moved = await runDailyRules();
  store.recordSnapshot(iso(today()));   // a new day gets its own record of lane sizes
  renderPlants();                        // plants due today
  plants.reconcile();                    // a new week: put this week's plant care on the board
  trainingUI.render();
  renderBoard();
  if (moved) toast(`${moved} task${moved > 1 ? 's' : ''} moved by due date`);
}

function scheduleMidnight() {
  clearTimeout(scheduleMidnight.t);
  scheduleMidnight.t = setTimeout(() => { applyRules(); scheduleMidnight(); }, msUntilMidnight());
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ui.view === 'board') applyRules();
});

// ─── Sign in (email + password; "Forgot password" sends a reset link) ───

function loginForm(message) {
  return `
  <form class="login" id="loginForm" novalidate>
    <h1>Week Board</h1>
    <p class="muted">Sign in to sync your tasks across devices.</p>
    <div class="field"><label for="l-email">Email</label>
      <input id="l-email" type="email" autocomplete="username" required></div>
    <div class="field"><label for="l-pass">Password</label>
      <input id="l-pass" type="password" autocomplete="current-password" required></div>
    <p class="msg ${message ? 'err' : ''}" id="l-msg" role="status">${esc(message || '')}</p>
    <button class="btn primary" id="l-btn" type="submit" ${configured ? '' : 'disabled'}>Sign in</button>
    <button class="btn" id="l-forgot" type="button" style="border:0;background:transparent;color:var(--muted)">Forgot password?</button>
  </form>`;
}

function wireLogin(root) {
  const form = $('#loginForm', root);
  const email = $('#l-email', root), pass = $('#l-pass', root), msg = $('#l-msg', root), btn = $('#l-btn', root);
  db.getMeta('email').then((e) => { if (e && !email.value) { email.value = e; pass.focus(); } }).catch(() => {});
  const say = (text, err = false) => { msg.textContent = text; msg.classList.toggle('err', err); };
  const validEmail = () => /^\S+@\S+\.\S+$/.test(email.value.trim());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!navigator.onLine) return say("You're offline. Connect to the internet to sign in.", true);
    if (!validEmail()) return say('Enter a valid email address.', true);
    if (!pass.value) return say('Enter your password.', true);
    btn.disabled = true;
    say('Signing in…');
    try {
      const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      if (error) throw error;
      say('Signed in.');
    } catch (err) {
      say(err?.message === 'Invalid login credentials' ? 'Wrong email or password.' : (err?.message || 'Sign-in failed. Try again.'), true);
    } finally {
      btn.disabled = false;
    }
  });

  $('#l-forgot', root).addEventListener('click', async () => {
    if (!navigator.onLine) return say("You're offline. Connect to the internet first.", true);
    if (!validEmail()) return say('Enter your email above first.', true);
    const { error } = await sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.origin + location.pathname });
    if (error) return say(error.message, true);
    say('Check your email for a reset link. It opens this app in your browser, where you can choose a new password.');
  });
}

// Opened from the reset link in the email.
function openNewPasswordSheet() {
  openLayer(`
    <form class="sheet" id="pwSheet" role="dialog" aria-modal="true" aria-labelledby="pw-h" novalidate>
      <h3 id="pw-h">Choose a new password</h3>
      <div class="field"><label for="pw-new">New password</label>
        <input id="pw-new" type="password" autocomplete="new-password" minlength="8" required></div>
      <p class="msg" id="pw-msg" role="status">At least 8 characters.</p>
      <div class="actions"><span class="spacer"></span><button class="btn primary" type="submit">Save password</button></div>
    </form>`);
  const form = $('#pwSheet');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('#pw-msg');
    const password = $('#pw-new').value;
    if (password.length < 8) { msg.textContent = 'Use at least 8 characters.'; msg.classList.add('err'); return; }
    const { error } = await sb.auth.updateUser({ password });
    if (error) { msg.textContent = error.message; msg.classList.add('err'); return; }
    closeSheet();
    toast('Password changed');
  });
  setTimeout(() => $('#pw-new')?.focus(), 30);
}

function showLogin(message) {
  ui.view = 'login';
  document.body.classList.remove('board-mode');
  $('#boardView').hidden = true;
  $('#fab').hidden = true;
  $('#bottomnav').hidden = true;
  const v = $('#loginView');
  v.hidden = false;
  v.innerHTML = loginForm(message);
  wireLogin(v);
  if (configured) $('#l-email', v).focus();
}

function openLoginSheet() {
  openLayer(`<div class="sheet">${loginForm()}<button class="btn" type="button" data-close>Not now</button></div>`);
  const sheet = $('#layer .sheet');
  $('.login', sheet).style.cssText = 'box-shadow:none;padding:0;width:100%';
  wireLogin(sheet);
}

// ─── Board ───────────────────────────────────────────────

function rangeLabel(id, d) {
  if (id === 'today') return fmt(d);
  if (id === 'week') return `${fmt(weekStart(d), { day: 'numeric', month: 'short' })} – ${fmt(weekEnd(d), { day: 'numeric', month: 'short' })}`;
  return 'Anytime';
}

function dueHTML(t, d) {
  if (!t.due_date) return '';
  const due = parseDay(t.due_date);
  if (due < d) return `<span class="due over">Overdue · ${fmt(due, { day: 'numeric', month: 'short' })}</span>`;
  if (+due === +d) return '<span class="due today">Due today</span>';
  return `<span class="due">${fmt(due)}</span>`;
}

const visible = (status) => store.tasksIn(status).filter((t) => !ui.filters.size || ui.filters.has(t.category_id));

// Writes only real changes: replacing unchanged elements would drop a tap or a swipe in progress.
function setHTML(el, html) {
  if (el.drawn === html) return;
  el.drawn = html;
  el.innerHTML = html;
}

// The tabs and lanes are built once and stay in place; only their contents are redrawn.
function buildBoard() {
  $('#tabs').innerHTML = COLS.map((c) =>
    `<button type="button" role="tab" data-tab="${c.id}" aria-selected="${ui.active === c.id}">${c.name}<span class="count"></span></button>`).join('');
  $('#board').innerHTML = COLS.map((c) => `
    <section class="col" data-col="${c.id}" id="col-${c.id}" aria-label="${c.name}">
      <div class="col-head"><h2>${c.name}</h2><span class="count"></span><span class="range"></span></div>
      <input class="quick" id="quick-${c.id}" data-add="${c.id}" placeholder="+ Add to ${c.name.toLowerCase()}" autocomplete="off" enterkeyhint="done">
      <div class="list" data-list="${c.id}"></div>
    </section>`).join('');
}

function cardHTML(t, d) {
  const cat = store.catById(t.category_id);
  return `
    <article class="card" draggable="true" data-id="${t.id}" style="--c:${catColor(cat)}" tabindex="0">
      <div class="t">${esc(t.title)}</div>
      <div class="meta">${cat ? `<span class="tag">${esc(cat.name)}</span>` : ''}${dueHTML(t, d)}${t.notes ? '<span class="has-notes" title="Has notes">≡</span>' : ''}</div>
      <button class="move" type="button" data-move="${t.id}" aria-label="Move “${esc(t.title)}” to another lane" title="Move">⇄</button>
      <button class="done" type="button" data-done="${t.id}" aria-label="Mark “${esc(t.title)}” done" title="Done">✓</button>
    </article>`;
}

function renderBoard() {
  if (ui.view !== 'board') return;
  const d = today();
  if (!$('#board').firstElementChild) buildBoard();

  for (const c of COLS) {
    const list = visible(c.id);
    const col = $(`#col-${c.id}`);
    setHTML($(`[data-tab="${c.id}"] .count`), String(list.length));
    setHTML($('.col-head .count', col), String(list.length));
    setHTML($('.col-head .range', col), rangeLabel(c.id, d));
    const top = col.scrollTop;
    setHTML($('.list', col), list.map((t) => cardHTML(t, d)).join('')
      || `<div class="empty">${c.id === 'today' ? 'Nothing for today. Pull something from This week.' : 'No tasks here.'}</div>`);
    if (col.scrollTop !== top) col.scrollTop = top;
  }
}

// ─── Culture ─────────────────────────────────────────────

function renderCulture() {
  if (ui.view !== 'board' || ui.section !== 'culture') return;
  const ae = document.activeElement;
  const typing = ae?.id === 'cquick' ? { value: ae.value, start: ae.selectionStart } : null;
  const draft = typing ? typing.value : ($('#cquick')?.dataset.cadd === ui.kind ? $('#cquick').value : '');
  const scrollTop = $('#clist').scrollTop;

  $('#kinds').innerHTML = KINDS.map((k) =>
    `<button class="chip" type="button" role="tab" data-kind="${k.id}" aria-selected="${ui.kind === k.id}" aria-pressed="${ui.kind === k.id}">${k.name}<span class="count">${store.cultureIn(k.id).length}</span></button>`).join('');

  const kind = KINDS.find((k) => k.id === ui.kind);
  const list = store.cultureIn(kind.id);
  $('#clist').innerHTML = `
    <input class="quick cquick" id="cquick" data-cadd="${kind.id}" placeholder="+ ${kind.add}" autocomplete="off" enterkeyhint="done">
    ${list.length ? `<ul class="citems">${list.map((c) => `
      <li class="citem${c.notes ? ' has-note' : ''}" data-cid="${c.id}" tabindex="0">
        <div class="t">${esc(c.title)}</div>
        ${c.notes ? `<div class="cnote">${esc(c.notes.split('\n')[0])}</div>` : ''}
        <button class="done" type="button" data-cdone="${c.id}" aria-label="Mark “${esc(c.title)}” done" title="Done">✓</button>
      </li>`).join('')}</ul>` : `<p class="empty">No ${kind.name.toLowerCase()} on the list yet.</p>`}`;

  const input = $('#cquick');
  input.value = draft;
  if (typing) { input.focus(); input.setSelectionRange(typing.start, typing.start); }
  $('#clist').scrollTop = scrollTop;
}

function markCultureDone(id) {
  const c = store.culture.get(id);
  store.updateCulture(id, { done_at: new Date().toISOString() });
  toast(`Done: ${c.title}`, 'Undo', () => store.updateCulture(id, { done_at: null }));
}

function openCulture(item) {
  const isNew = !item;
  const draft = item ? { ...item } : { title: '', notes: '', kind: ui.kind };
  openLayer(`
    <form class="sheet" id="cultureSheet" role="dialog" aria-modal="true" aria-labelledby="cs-h" novalidate>
      <h3 id="cs-h">${isNew ? 'Add to culture list' : 'Edit'}</h3>
      <div class="field"><label for="c-title">Title</label><input id="c-title" required maxlength="500" value="${esc(draft.title)}" placeholder="Title, artist, event…" enterkeyhint="done"></div>
      <div class="field"><label for="c-kind">List</label><select id="c-kind">${
        KINDS.map((k) => `<option value="${k.id}" ${draft.kind === k.id ? 'selected' : ''}>${k.name}</option>`).join('')}</select></div>
      <div class="field"><label for="c-notes">Notes</label><textarea id="c-notes" placeholder="Author, where, when, rating, link…">${esc(draft.notes)}</textarea></div>
      <div class="actions">
        ${isNew ? '' : '<button type="button" class="btn danger" id="c-del">Delete</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">${isNew ? 'Add' : 'Save'}</button>
      </div>
    </form>`);
  const sheet = $('#cultureSheet');
  const del = $('#c-del', sheet);
  del?.addEventListener('click', () => {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Confirm delete'; return; }
    store.updateCulture(item.id, { deleted_at: new Date().toISOString() });
    closeSheet();
    toast(`Deleted: ${item.title}`, 'Undo', () => store.updateCulture(item.id, { deleted_at: null }));
  });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#c-title').value.trim();
    if (!title) return $('#c-title').focus();
    const fields = { title, kind: $('#c-kind').value, notes: $('#c-notes').value };
    if (isNew) store.createCulture(fields);
    else {
      if (fields.kind !== item.kind) { const top = store.cultureIn(fields.kind)[0]; fields.sort_key = top ? top.sort_key - 1 : 0; }
      store.updateCulture(item.id, fields);
    }
    if (fields.kind !== ui.kind) { ui.kind = fields.kind; lsSet('wb.kind', ui.kind); renderCulture(); }
    closeSheet();
  });
  if (isNew || !isPhone()) setTimeout(() => $('#c-title')?.focus(), 30);
}

// ─── Plants ──────────────────────────────────────────────

const dueItems = (p) => plants.careItems(p).filter((c) => c.every > 0 && plants.daysLeft(c) <= 0);
const plantsDue = () => store.activePlants().filter((p) => dueItems(p).length).length;
const whenText = (c) => {
  const d = plants.daysLeft(c);
  if (!c.last) return 'not done yet';
  if (d < 0) return `overdue ${-d} day${d < -1 ? 's' : ''}`;
  if (d === 0) return 'today';
  return d === 1 ? 'tomorrow' : `in ${d} days`;
};

function renderPlantBadge() {
  const n = ui.view === 'board' ? plantsDue() : 0;
  const b = $('#plantBadge');
  b.hidden = !n;
  b.textContent = n;
  $('[data-nav=plants]').setAttribute('aria-label', n ? `Plants, ${n} need care` : 'Plants');
}

function renderPlants() {
  renderPlantBadge();
  if (ui.view !== 'board' || ui.section !== 'plants') return;
  const ae = document.activeElement;
  const typing = ae?.id === 'pquick' ? { value: ae.value, start: ae.selectionStart } : null;
  const draft = typing ? typing.value : ($('#pquick')?.value || '');
  const scrollTop = $('#plist').scrollTop;
  const soonest = (p) => Math.min(...plants.careItems(p).filter((c) => c.every > 0).map(plants.daysLeft), 9999);
  const all = store.activePlants().sort((a, b) => soonest(a) - soonest(b) || a.name.localeCompare(b.name));
  const row = (p) => {
    const items = plants.careItems(p).filter((c) => c.every > 0).sort((a, b) => plants.daysLeft(a) - plants.daysLeft(b));
    const due = items.filter((c) => plants.daysLeft(c) <= 0);
    const late = due.some((c) => c.last && plants.daysLeft(c) < 0);
    const meta = items.length
      ? items.map((c) => `<span class="${c.last && plants.daysLeft(c) < 0 ? 'late' : ''}">${plants.iconOf(c.key)} ${esc(c.name)} ${whenText(c)}</span>`).join('')
      : '<span>No care set. Tap to add some.</span>';
    return `
      <li class="plant${late ? ' late' : ''}" data-pid="${p.id}" tabindex="0">
        <div class="t">${esc(p.name)}</div>
        <div class="pmeta">${meta}</div>
        ${due.length ? `<div class="pdo">${due.map((c) => `<button class="care" type="button" data-care="${p.id}|${esc(c.key)}" title="${esc(c.name)}: done">
          <span aria-hidden="true">${plants.iconOf(c.key)}</span> ${esc(c.name)} ✓</button>`).join('')}</div>` : ''}
      </li>`;
  };
  const due = all.filter((p) => dueItems(p).length);
  const later = all.filter((p) => !dueItems(p).length);
  $('#plist').innerHTML = `
    <input class="quick cquick" id="pquick" data-padd placeholder="+ Add a plant" autocomplete="off" enterkeyhint="done">
    ${!all.length ? '<p class="empty">No plants yet. Add one; its care tasks then appear on the board in the week they are due.</p>' : ''}
    ${due.length ? `<h2 class="phead">Needs care · ${due.length}</h2><ul class="citems">${due.map(row).join('')}</ul>` : all.length ? '<p class="empty">Nothing to do for your plants today. 🌿</p>' : ''}
    ${later.length ? `<h2 class="phead">Later</h2><ul class="citems">${later.map(row).join('')}</ul>` : ''}
    ${all.length ? '<p class="pnote">Care that falls due this week is added to the board automatically (category Plants). Ticking it there or here updates the plant.</p>' : ''}`;
  const input = $('#pquick');
  input.value = draft;
  if (typing) { input.focus(); input.setSelectionRange(typing.start, typing.start); }
  $('#plist').scrollTop = scrollTop;
}

function doCare(plantId, key) {
  const p = store.plants.get(plantId);
  const c = plants.careItems(p).find((x) => x.key === key);
  const undo = plants.markDone(p, key);
  toast(`Done: ${plants.iconOf(key)} ${c.name} ${p.name}`, 'Undo', undo);
}

// Keep the board in step with the plants: after changes (from this device or a sync) and daily.
let plantSyncT;
function syncPlantTasks() {
  clearTimeout(plantSyncT);
  plantSyncT = setTimeout(() => { if (ui.view === 'board') { plants.reconcile(); training.reconcile(); } }, 300);
}

function openPlant(p) {
  const items = plants.careItems(p);
  const rowHTML = (c, i) => `
    <div class="crow" data-i="${i}">
      <span class="cicon" aria-hidden="true">${plants.iconOf(c.key)}</span>
      <input class="c-name" aria-label="Activity" value="${esc(c.name)}" maxlength="60">
      <label class="c-every">every <input type="number" inputmode="numeric" min="1" max="730" value="${c.every}" aria-label="Every how many days"> days</label>
      <label class="c-last">last <input type="date" value="${c.last || ''}" aria-label="Last done"></label>
      <button type="button" class="c-del" aria-label="Remove ${esc(c.name)}" title="Remove">×</button>
    </div>`;
  openLayer(`
    <form class="sheet" id="plantSheet" role="dialog" aria-modal="true" aria-labelledby="pl-h" novalidate>
      <h3 id="pl-h">${esc(p.name)}</h3>
      <div class="field"><label for="p-name">Name</label><input id="p-name" required maxlength="200" value="${esc(p.name)}"></div>
      <div class="field"><label>Care</label><div id="careRows">${items.map(rowHTML).join('')}</div>
        <div class="cadd">${plants.ACTIVITIES.filter((a) => !items.some((c) => c.key === a.key)).map((a) =>
          `<button type="button" class="chip" data-add-care="${a.key}">+ ${a.icon} ${a.name}</button>`).join('')}
          <button type="button" class="chip" data-add-care="custom">+ Other…</button></div></div>
      <div class="field"><label for="p-notes">Notes</label><textarea id="p-notes" placeholder="Where it stands, light, soil…">${esc(p.notes)}</textarea></div>
      <div class="actions">
        <button type="button" class="btn danger" id="p-del">Delete</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`);
  const sheet = $('#plantSheet');
  // Read the rows back into activities, keeping each one's key, task link and history.
  const readRows = () => $$('.crow', sheet).map((r) => {
    const c = items[Number(r.dataset.i)];
    const every = Math.min(730, Math.max(1, Math.round(Number($('.c-every input', r).value) || c.every)));
    return { ...c, name: $('.c-name', r).value.trim() || c.name, every, last: $('.c-last input', r).value || null };
  });
  sheet.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-care]');
    if (add) {
      const a = plants.ACTIVITIES.find((x) => x.key === add.dataset.addCare);
      const c = a ? { key: a.key, name: a.name, every: a.every, last: null } : { key: `c${Date.now().toString(36)}`, name: 'Care', every: 14, last: null };
      items.push(c);
      $('#careRows', sheet).insertAdjacentHTML('beforeend', rowHTML(c, items.length - 1));
      if (a) add.hidden = true;
      const newest = $$('.crow', sheet).at(-1);
      (a ? $('.c-last input', newest) : $('.c-name', newest)).focus();
      return;
    }
    const del = e.target.closest('.c-del');
    if (del) del.closest('.crow').hidden = true;
  });
  const delBtn = $('#p-del', sheet);
  delBtn.addEventListener('click', () => {
    if (!delBtn.classList.contains('armed')) { delBtn.classList.add('armed'); delBtn.textContent = 'Confirm delete'; return; }
    plants.removeTasks(p);
    store.updatePlant(p.id, { deleted_at: new Date().toISOString() });
    closeSheet();
    toast(`Deleted: ${p.name}`, 'Undo', () => store.updatePlant(p.id, { deleted_at: null }));
  });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#p-name').value.trim();
    if (!name) return $('#p-name').focus();
    const care = readRows().filter((_, i) => !$$('.crow', sheet)[i].hidden);
    // Activities taken off: their open tasks go away.
    for (const c of items) {
      if (care.some((x) => x.key === c.key)) continue;
      const t = c.task && store.tasks.get(c.task);
      if (t && !t.completed_at && !t.deleted_at) store.updateTask(t.id, { deleted_at: new Date().toISOString() });
    }
    store.updatePlant(p.id, { name, notes: $('#p-notes').value });
    plants.saveCare(store.plants.get(p.id), care);
    closeSheet();
  });
}

// ─── Import link ─────────────────────────────────────────
// A link ending in #import=<base64url JSON> adds plants and tasks after you confirm. The data
// stays in the part after #, which the browser never sends to any server. Ids come from the
// content, so opening the same link twice adds nothing new.

function readImportHash() {
  const m = location.hash.match(/^#import=([A-Za-z0-9_-]+)$/);
  if (!m) return null;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    const plantsIn = (Array.isArray(data.plants) ? data.plants : []).slice(0, 50).map((p) => ({
      name: str(p.name, 200), notes: str(p.notes, 4000),
      care: (Array.isArray(p.care) ? p.care : []).slice(0, 12).map((c) => ({
        key: /^[a-z0-9]{1,20}$/.test(c.key) ? c.key : 'water', name: str(c.name, 60) || 'Care',
        every: Math.min(730, Math.max(1, Math.round(Number(c.every) || 7))), last: day(c.last),
      })),
    })).filter((p) => p.name);
    const tasksIn = (Array.isArray(data.tasks) ? data.tasks : []).slice(0, 100)
      .map((t) => ({ title: str(t.title, 300), notes: str(t.notes, 4000), due: day(t.due), plants: t.cat === 'Plants' }))
      .filter((t) => t.title);
    return plantsIn.length || tasksIn.length ? { plants: plantsIn, tasks: tasksIn } : null;
  } catch { return null; }
}

function clearImportHash() { history.replaceState(null, '', location.pathname + location.search); }

function offerImport() {
  if (ui.view !== 'board' || !/^#import=/.test(location.hash)) return;
  const data = readImportHash();
  if (!data) { clearImportHash(); return toast('This import link is damaged.'); }
  const plantId = (p) => plants.stableId(`import-plant:${p.name.toLowerCase()}`);
  const taskId = (t) => plants.stableId(`import-task:${t.title}:${t.due || ''}`);
  const fmtDay = (d) => fmt(parseDay(d), { day: 'numeric', month: 'short', year: 'numeric' });
  const have = (id, map) => map.get(id) && !map.get(id).deleted_at;
  const newPlants = data.plants.filter((p) => !have(plantId(p), store.plants));
  const newTasks = data.tasks.filter((t) => !have(taskId(t), store.tasks));
  if (!newPlants.length && !newTasks.length) { clearImportHash(); return toast('Everything from this link is already added.'); }
  openLayer(`
    <form class="sheet" id="importSheet" role="dialog" aria-modal="true" aria-labelledby="im-h">
      <h3 id="im-h">Add from link</h3>
      ${newPlants.length ? `<div class="field"><label>Plants</label><ul class="imlist">${newPlants.map((p) => `<li><b>${esc(p.name)}</b>
        ${p.care.map((c) => `<span>${plants.iconOf(c.key)} ${esc(c.name)} · every ${c.every} days</span>`).join('')}</li>`).join('')}</ul></div>` : ''}
      ${newTasks.length ? `<div class="field"><label>Tasks</label><ul class="imlist">${newTasks.map((t) => `<li><b>${esc(t.title)}</b>
        ${t.due ? `<span>due ${fmtDay(t.due)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="actions"><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Add</button></div>
    </form>`);
  const sheet = $('#importSheet');
  sheet.querySelector('[data-close]').addEventListener('click', clearImportHash);
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    for (const p of newPlants) {
      const w = p.care.find((c) => c.key === 'water');
      const old = store.plants.get(plantId(p));
      const fields = { name: p.name, notes: p.notes, care: p.care, water_every: w ? w.every : 7, watered_on: w ? w.last : null, deleted_at: null };
      if (old) store.updatePlant(old.id, fields); else store.createPlant({ id: plantId(p), ...fields });
    }
    const t0 = today(), wEnd = weekEnd(t0);
    for (const t of newTasks) {
      const due = t.due ? parseDay(t.due) : null;
      const status = due && due <= t0 ? 'today' : due && due <= wEnd ? 'week' : 'backlog';
      const id = taskId(t);
      const fields = { title: t.title, notes: t.notes, due_date: t.due, status, sort_key: store.topSortKey(status),
        category_id: t.plants ? plants.plantsCategory() : null, completed_at: null, deleted_at: null };
      if (store.tasks.get(id)) store.updateTask(id, fields); else store.createTask({ id, ...fields });
    }
    clearImportHash();
    closeSheet();
    plants.reconcile();
    toast(`Added ${[newPlants.length && `${newPlants.length} plant${newPlants.length > 1 ? 's' : ''}`, newTasks.length && `${newTasks.length} task${newTasks.length > 1 ? 's' : ''}`].filter(Boolean).join(' and ')}`);
  });
}
window.addEventListener('hashchange', offerImport);

// ─── Checklists ──────────────────────────────────────────

function renderLists() {
  if (ui.view !== 'board' || ui.section !== 'lists') return;
  const lists = allLists();
  const list = lists.find((l) => l.id === ui.list) || lists[0];   // the open list may be gone
  ui.list = list.id;
  const ae = document.activeElement;
  const typing = ae?.id === 'lquick' ? { value: ae.value, start: ae.selectionStart } : null;
  const draft = typing ? typing.value : ($('#lquick')?.dataset.ladd === ui.list ? $('#lquick').value : '');
  const scrollTop = $('#llist').scrollTop;

  $('#listTabs').innerHTML = lists.map((l) =>
    `<button class="chip" type="button" role="tab" data-ltab="${l.id}" aria-selected="${ui.list === l.id}" aria-pressed="${ui.list === l.id}"><span class="lname">${esc(l.name)}</span><span class="count">${store.listTodo(l.id).length}</span></button>`).join('')
    + '<button class="chip" type="button" data-lnew>+ New list</button>';

  const groceries = list.id === 'groceries';
  const allTodo = store.listTodo(list.id);
  const todo = allTodo.filter(inFilter);
  const done = store.listDone(list.id).filter(inFilter);
  const filtered = groceries && kindById(ui.gfilter);
  const kindButton = (i) => {
    const k = kindOf(i);
    return `<button class="lkind" type="button" data-lkind="${i.id}" aria-label="${k.name}: “${esc(i.title)}”. Tap to change" title="${k.name} (tap to change)">${k.icon}</button>`;
  };
  const filterChip = (id, name, icon) => `<button class="chip" type="button" data-gfilter="${id}" aria-pressed="${ui.gfilter === id}">${icon ? `<span aria-hidden="true">${icon}</span>` : ''}${name}<span class="count">${
    allTodo.filter((i) => !id || kindOf(i).id === id).length}</span></button>`;
  const row = (i) => `
      <li class="litem${i.checked ? ' checked' : ''}" data-lid="${i.id}">
        <button class="ltoggle" type="button" data-ltoggle="${i.id}" aria-pressed="${i.checked}">
          <span class="box" aria-hidden="true"></span><span class="t">${esc(i.title)}</span>
        </button>
        ${groceries ? kindButton(i) : ''}
        <button class="ledit" type="button" data-ledit="${i.id}" aria-label="Edit “${esc(i.title)}”" title="Edit">✎</button>
      </li>`;
  $('#llist').innerHTML = `
    <input class="quick cquick" id="lquick" data-ladd="${list.id}" placeholder="+ ${list.add}" autocomplete="off" enterkeyhint="done">
    ${groceries ? `<div class="kinds gfilter" role="group" aria-label="Filter groceries">${filterChip('', 'All')}${GKINDS.map((k) => filterChip(k.id, k.name, k.icon)).join('')}</div>` : ''}
    ${todo.length ? `<ul class="litems">${todo.map(row).join('')}</ul>`
      : `<p class="empty">${done.length ? 'All done here.' : filtered ? `Nothing from ${filtered.name.toLowerCase()} on the list.` : 'Nothing on this list yet.'}</p>`}
    ${done.length ? `
      <div class="ldone-head"><span>${list.doneLabel} · ${done.length}</span><span class="spacer"></span>
        <button class="btn small" type="button" data-lact="uncheck">Uncheck all</button>
        <button class="btn small" type="button" data-lact="clear">Remove checked</button>
      </div>
      <ul class="litems">${done.map(row).join('')}</ul>` : ''}
    ${list.own ? '<button class="btn small lown" type="button" data-lown>Rename or delete list</button>' : ''}`;

  const input = $('#lquick');
  input.value = draft;
  if (typing) { input.focus(); input.setSelectionRange(typing.start, typing.start); }
  $('#llist').scrollTop = scrollTop;
}

// The Food / Drugstore filter applies to groceries only.
const inFilter = (i) => i.list !== 'groceries' || !ui.gfilter || kindOf(i).id === ui.gfilter;

function switchItemKind(id) {
  const i = store.checklist.get(id);
  if (!i) return;
  const was = kindOf(i);
  const next = GKINDS.find((k) => k !== was);
  store.updateListItem(id, { kind: next.id });
  if (ui.gfilter) toast(`Moved to ${next.name}: ${i.title}`, 'Undo', () => store.updateListItem(id, { kind: was.id }));
  else $(`[data-lkind="${id}"]`)?.focus();
}

function toggleListItem(id) {
  const i = store.checklist.get(id);
  if (i) store.updateListItem(id, { checked: !i.checked });
}

// Uncheck all (reuse the list, e.g. for the next trip) or remove the checked items. Only what the filter shows.
function listAction(kind) {
  const done = store.listDone(ui.list).filter(inFilter);
  if (!done.length) return;
  const ids = done.map((i) => i.id);
  const n = ids.length;
  if (kind === 'uncheck') {
    ids.forEach((id) => store.updateListItem(id, { checked: false }));
    toast(`Unchecked ${n} item${n > 1 ? 's' : ''}`, 'Undo', () => ids.forEach((id) => store.updateListItem(id, { checked: true })));
  } else {
    const at = new Date().toISOString();
    ids.forEach((id) => store.updateListItem(id, { deleted_at: at }));
    toast(`Removed ${n} item${n > 1 ? 's' : ''}`, 'Undo', () => ids.forEach((id) => store.updateListItem(id, { deleted_at: null })));
  }
}

const openList = (id) => { ui.list = id; lsSet('wb.list', id); $('#llist').scrollTop = 0; renderLists(); };

// Add a list (no argument), or rename or delete one of your own.
function openOwnList(rec) {
  openLayer(`
    <form class="sheet" id="ownListSheet" role="dialog" aria-modal="true" aria-labelledby="ol-h" novalidate>
      <h3 id="ol-h">${rec ? 'Edit list' : 'New list'}</h3>
      <div class="field"><label for="ol-name">Name</label><input id="ol-name" required maxlength="60" value="${esc(rec?.title || '')}" placeholder="e.g. Camping" autocomplete="off" enterkeyhint="done"></div>
      <div class="actions">
        ${rec ? '<button type="button" class="btn danger" id="ol-del">Delete</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">${rec ? 'Save' : 'Add'}</button>
      </div>
    </form>`);
  const sheet = $('#ownListSheet');
  $('#ol-del', sheet)?.addEventListener('click', () => {
    const ids = [...store.listItems(rec.id).map((i) => i.id), rec.id];   // its items go with it
    const at = new Date().toISOString();
    ids.forEach((id) => store.updateListItem(id, { deleted_at: at }));
    closeSheet();
    toast(`Deleted: ${rec.title}`, 'Undo', () => {
      ids.forEach((id) => store.updateListItem(id, { deleted_at: null }));
      openList(rec.id);
    });
  });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#ol-name').value.trim();
    if (!title) return $('#ol-name').focus();
    closeSheet();
    if (rec) return store.updateListItem(rec.id, { title });
    openList(store.createListItem({ list: OWN_LISTS, title }).id);
    $('#lquick')?.focus();
  });
  if (!rec || !isPhone()) $('#ol-name').focus();
}

function openListItem(item) {
  openLayer(`
    <form class="sheet" id="listSheet" role="dialog" aria-modal="true" aria-labelledby="ls-h" novalidate>
      <h3 id="ls-h">Edit</h3>
      <div class="field"><label for="l-title">Item</label><input id="l-title" required maxlength="500" value="${esc(item.title)}" enterkeyhint="done"></div>
      <div class="field"><label for="l-list">List</label><select id="l-list">${
        allLists().map((l) => `<option value="${l.id}" ${item.list === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      ${item.list === 'groceries' ? `<div class="field"><label for="l-kind">Type</label><select id="l-kind">${
        GKINDS.map((k) => `<option value="${k.id}" ${kindOf(item) === k ? 'selected' : ''}>${k.icon} ${k.name}</option>`).join('')}</select></div>` : ''}
      <div class="actions">
        <button type="button" class="btn danger" id="l-del">Delete</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>`);
  const sheet = $('#listSheet');
  $('#l-del', sheet).addEventListener('click', () => {
    store.updateListItem(item.id, { deleted_at: new Date().toISOString() });
    closeSheet();
    toast(`Deleted: ${item.title}`, 'Undo', () => store.updateListItem(item.id, { deleted_at: null }));
  });
  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#l-title').value.trim();
    if (!title) return $('#l-title').focus();
    const fields = { title, list: $('#l-list').value };
    const kind = $('#l-kind')?.value;
    if (kind && kind !== kindOf(item).id) fields.kind = kind;   // otherwise keep guessing from the name
    if (fields.list !== item.list) { const last = store.listItems(fields.list).at(-1); fields.sort_key = last ? last.sort_key + 1 : 0; }
    store.updateListItem(item.id, fields);
    closeSheet();
  });
  if (!isPhone()) setTimeout(() => $('#l-title')?.focus(), 30);
}

function renderSync(s) {
  const btn = $('#sync');
  const text = $('#synctext');
  let state = s.state, label;
  if (!s.online || state === 'offline') { state = 'offline'; label = s.pending ? `Offline · ${s.pending} pending` : 'Offline'; }
  else if (state === 'signedout') label = 'Sign in to sync';
  else if (state === 'syncing') label = 'Syncing…';
  else if (state === 'error') label = 'Sync failed · retry';
  else if (s.pending) { state = 'pending'; label = `${s.pending} pending`; }
  else if (state === 'synced') label = 'Synced';
  else label = 'Not synced yet';
  btn.dataset.state = state;
  text.textContent = label;
  btn.title = s.error ? `Last error: ${s.error}` : s.lastSync ? `Last synced ${s.lastSync.toLocaleString()}` : '';
}

// ─── Events ──────────────────────────────────────────────

document.addEventListener('click', (e) => {
  const el = e.target;
  if (el.closest('[data-close]')) return closeSheet();
  if (el.closest('#sync')) {
    const s = sync.getStatus();
    if (s.state === 'signedout') return openLoginSheet();
    if (s.error || s.warning) toast(s.error ? `Sync failed: ${s.error}` : s.warning);
    return sync.syncNow();
  }
  const nav = el.closest('[data-nav]');
  if (nav) return nav.dataset.nav === 'settings' ? openSettings() : showSection(nav.dataset.nav);
  if (el.closest('#fab')) {
    if (ui.section === 'training') return trainingUI.add();
    if (ui.section === 'lists') { $('#llist').scrollTop = 0; return $('#lquick')?.focus(); }
    if (ui.section === 'plants') { $('#plist').scrollTop = 0; return $('#pquick')?.focus(); }
    return ui.section === 'culture' ? openCulture(null) : openTask(null);
  }

  const rng = el.closest('[data-range]');
  if (rng) { ui.range = rng.dataset.range; lsSet('wb.range', ui.range); return renderReport(); }

  const care = el.closest('[data-care]');
  if (care) { const [pid, key] = care.dataset.care.split('|'); return doCare(pid, key); }
  const plant = el.closest('.plant[data-pid]');
  if (plant && !el.closest('#layer')) return openPlant(store.plants.get(plant.dataset.pid));

  const ltab = el.closest('[data-ltab]');
  if (ltab) return openList(ltab.dataset.ltab);
  if (el.closest('[data-lnew]')) return openOwnList(null);
  if (el.closest('[data-lown]')) return openOwnList(store.checklist.get(ui.list));
  const ltoggle = el.closest('[data-ltoggle]');
  if (ltoggle) return toggleListItem(ltoggle.dataset.ltoggle);
  const lkind = el.closest('[data-lkind]');
  if (lkind) return switchItemKind(lkind.dataset.lkind);
  const gfilter = el.closest('[data-gfilter]');
  if (gfilter) { ui.gfilter = gfilter.dataset.gfilter; renderLists(); return $(`[data-gfilter="${ui.gfilter}"]`)?.focus(); }
  const ledit = el.closest('[data-ledit]');
  if (ledit) return openListItem(store.checklist.get(ledit.dataset.ledit));
  const lact = el.closest('[data-lact]');
  if (lact) return listAction(lact.dataset.lact);

  const rate = el.closest('[data-rate]');
  if (rate) return openRating(rate.dataset.rate);

  const chk = el.closest('[data-check]');
  if (chk) { store.toggleCheck(routineDay(), chk.dataset.check); return; }

  const kind = el.closest('[data-kind]');
  if (kind) { ui.kind = kind.dataset.kind; lsSet('wb.kind', ui.kind); $('#clist').scrollTop = 0; return renderCulture(); }
  const cdone = el.closest('[data-cdone]');
  if (cdone) return markCultureDone(cdone.dataset.cdone);
  const citem = el.closest('.citem');
  if (citem && !el.closest('#layer')) return openCulture(store.culture.get(citem.dataset.cid));

  const f = el.closest('[data-f]');
  if (f) {
    const id = f.dataset.f;
    if (id === 'all') ui.filters.clear();
    else if (ui.filters.has(id)) ui.filters.delete(id);
    else ui.filters.add(id);
    saveFilters();
    return renderBoard();
  }

  const tab = el.closest('[data-tab]');
  if (tab) return goToLane(tab.dataset.tab);

  const mv = el.closest('[data-move]');
  if (mv) return openMoveMenu(mv.dataset.move);

  const done = el.closest('[data-done]');
  if (done) return markDone(done.dataset.done);

  const card = el.closest('.card');
  if (card && !el.closest('#layer')) openTask(store.tasks.get(card.dataset.id));
});

function markDone(id) {
  if (trainingUI.openLinked(id)) return;   // a workout or weigh-in: log it, which closes the task
  const t = store.tasks.get(id);
  store.updateTask(id, { completed_at: new Date().toISOString() });
  toast(`Done: ${t.title}`, 'Undo', () => store.updateTask(id, { completed_at: null }));
}

function moveTask(id, to) {
  const t = store.tasks.get(id);
  const before = { status: t.status, sort_key: t.sort_key };
  store.updateTask(id, { status: to, sort_key: store.topSortKey(to) });
  toast(`Moved to ${COLS.find((c) => c.id === to).name}`, 'Undo', () => store.updateTask(id, before));
}

// Phone: the ⇄ button or a long press opens this menu.
function openMoveMenu(id) {
  const t = store.tasks.get(id);
  if (!t) return;
  const order = ['today', 'week', 'backlog'].filter((s) => s !== t.status);
  openLayer(`
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="mv-h" id="moveSheet">
      <h3 id="mv-h">${esc(t.title)}</h3>
      <div class="menu">
        ${order.map((s) => `<button class="btn primary" type="button" data-move-to="${s}">Move to ${COLS.find((c) => c.id === s).name}</button>`).join('')}
        <button class="btn" type="button" data-menu="done">✓ Mark done</button>
        <button class="btn" type="button" data-menu="edit">Edit</button>
        <button class="btn" type="button" data-close>Cancel</button>
      </div>
    </div>`);
  $('#moveSheet').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.hasAttribute('data-close')) return;
    closeSheet();
    if (b.dataset.moveTo) moveTask(id, b.dataset.moveTo);
    else if (b.dataset.menu === 'done') markDone(id);
    else if (b.dataset.menu === 'edit') openTask(store.tasks.get(id));
  });
}

// Long press on a card (touch screens) opens the move menu.
let press = null;
$('#board').addEventListener('touchstart', (e) => {
  const card = e.target.closest('.card');
  if (!card || e.target.closest('button') || e.touches.length > 1) return;
  const { clientX: x, clientY: y } = e.touches[0];
  press = { x, y, fired: false };
  press.timer = setTimeout(() => {
    press.fired = true;
    navigator.vibrate?.(15);
    openMoveMenu(card.dataset.id);
  }, 450);
}, { passive: true });
$('#board').addEventListener('touchmove', (e) => {
  if (!press) return;
  const { clientX: x, clientY: y } = e.touches[0];
  if (Math.hypot(x - press.x, y - press.y) > 10) { clearTimeout(press.timer); press = null; }
}, { passive: true });
$('#board').addEventListener('touchend', (e) => {
  if (!press) return;
  clearTimeout(press.timer);
  if (press.fired) e.preventDefault(); // don't also open the edit sheet
  press = null;
});
$('#board').addEventListener('contextmenu', (e) => { if (e.target.closest('.card') && isPhone()) e.preventDefault(); });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#layer').innerHTML) return closeSheet();
  if (e.key === 'Enter' && e.target.matches('.card')) return openTask(store.tasks.get(e.target.dataset.id));
  if (e.key === 'Enter' && e.target.matches('.citem')) return openCulture(store.culture.get(e.target.dataset.cid));
  if (e.key === 'Enter' && e.target.matches('.plant[data-pid]')) return openPlant(store.plants.get(e.target.dataset.pid));
  if (e.key === 'Enter' && e.target.matches('[data-padd]')) {
    const input = e.target;
    const name = input.value.trim();
    if (!name) return;
    input.value = '';
    store.createPlant({ name });
    $('#pquick')?.focus();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('[data-ladd]')) {
    const input = e.target;
    const title = input.value.trim();
    if (!title) return;
    input.value = '';   // clear first: saving re-draws the list, which keeps whatever is typed
    // With a filter on, a new item gets that type, so it shows up where you are adding it.
    store.createListItem({ title, list: input.dataset.ladd, kind: (input.dataset.ladd === 'groceries' && ui.gfilter) || null });
    $('#lquick')?.focus();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('[data-cadd]')) {
    const input = e.target;
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    store.createCulture({ title, kind: input.dataset.cadd });
    $('#cquick')?.focus();
    return;
  }
  if (e.key === 'Enter' && e.target.matches('[data-add]')) {
    const input = e.target;
    const title = input.value.trim();
    if (!title) return;
    const status = input.dataset.add;
    input.value = '';
    store.createTask({ title, status, sort_key: store.topSortKey(status), category_id: singleFilter() });
    $(`#quick-${status}`)?.focus();
  }
});

// ─── Drag and drop (desktop) ─────────────────────────────

let dragId = null;
const dropLine = Object.assign(document.createElement('div'), { className: 'drop-line' });

document.addEventListener('dragstart', (e) => {
  const c = e.target.closest?.('.card');
  if (!c) return;
  dragId = c.dataset.id;
  c.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
document.addEventListener('dragend', () => {
  $$('.dragging').forEach((c) => c.classList.remove('dragging'));
  $$('.over').forEach((l) => l.classList.remove('over'));
  dropLine.remove();
  dragId = null;
});
document.addEventListener('dragover', (e) => {
  const list = e.target.closest?.('[data-list]');
  if (!list || !dragId) return;
  e.preventDefault();
  $$('.over').forEach((x) => x !== list && x.classList.remove('over'));
  list.classList.add('over');
  const after = $$('.card:not(.dragging)', list).find((c) => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  after ? list.insertBefore(dropLine, after) : list.appendChild(dropLine);
});
document.addEventListener('drop', (e) => {
  const list = e.target.closest?.('[data-list]');
  if (!list || !dragId) return;
  e.preventDefault();
  const status = list.dataset.list;
  const order = [...list.children].filter((n) => n === dropLine || (n.classList.contains('card') && n.dataset.id !== dragId));
  const i = order.indexOf(dropLine);
  const prev = i > 0 ? store.tasks.get(order[i - 1].dataset.id) : null;
  const next = i >= 0 && i < order.length - 1 ? store.tasks.get(order[i + 1].dataset.id) : null;
  const sort_key = prev && next ? (prev.sort_key + next.sort_key) / 2 : prev ? prev.sort_key + 1 : next ? next.sort_key - 1 : 0;
  const id = dragId;
  dropLine.remove();
  store.updateTask(id, { status, sort_key });
});

// ─── Sheets ──────────────────────────────────────────────

function openLayer(html) {
  $('#layer').innerHTML = `<div class="scrim" id="scrim">${html}</div>`;
  $('#scrim').addEventListener('click', (e) => { if (e.target.id === 'scrim') closeSheet(); });
}
function closeSheet() { $('#layer').innerHTML = ''; }

function openTask(task) {
  const isNew = !task;
  const draft = task ? { ...task } : { title: '', notes: '', category_id: singleFilter(), due_date: null, status: ui.active };
  const cats = store.activeCats();
  openLayer(`
    <form class="sheet" id="taskSheet" role="dialog" aria-modal="true" aria-labelledby="sh-h" novalidate>
      <h3 id="sh-h">${isNew ? 'New task' : 'Edit task'}</h3>
      <div class="field"><label for="f-title">Title</label><input id="f-title" required maxlength="500" value="${esc(draft.title)}" placeholder="What needs doing?" enterkeyhint="done"></div>
      <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" placeholder="Optional">${esc(draft.notes)}</textarea></div>
      <div class="row2">
        <div class="field"><label for="f-cat">Category</label><select id="f-cat"><option value="">None</option>${
          cats.map((c) => `<option value="${c.id}" ${draft.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="f-due">Due date</label><input type="date" id="f-due" value="${draft.due_date || ''}"></div>
      </div>
      <div class="field"><span class="lbl">${isNew ? 'Add to' : 'Move to'}</span>
        <div class="seg" id="f-seg">${COLS.map((c) => `<button type="button" data-st="${c.id}" aria-pressed="${draft.status === c.id}">${c.name}</button>`).join('')}</div></div>
      <div class="actions">
        ${isNew ? '' : '<button type="button" class="btn danger" id="f-del">Delete</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">${isNew ? 'Add task' : 'Save'}</button>
      </div>
    </form>`);

  const sheet = $('#taskSheet');
  let status = draft.status;
  $$('[data-st]', sheet).forEach((b) => b.addEventListener('click', () => {
    status = b.dataset.st;
    $$('[data-st]', sheet).forEach((x) => x.setAttribute('aria-pressed', x === b));
  }));

  const del = $('#f-del', sheet);
  del?.addEventListener('click', () => {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Confirm delete'; return; }
    store.updateTask(task.id, { deleted_at: new Date().toISOString() });
    closeSheet();
    toast(`Deleted: ${task.title}`, 'Undo', () => store.updateTask(task.id, { deleted_at: null }));
  });

  sheet.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#f-title').value.trim();
    if (!title) return $('#f-title').focus();
    const fields = {
      title,
      notes: $('#f-notes').value,
      category_id: $('#f-cat').value || null,
      due_date: $('#f-due').value || null,
      status,
    };
    if (isNew) store.createTask({ ...fields, sort_key: store.topSortKey(status) });
    else {
      if (fields.due_date !== task.due_date && trainingUI.taskMoved(task.id, fields.due_date)) return closeSheet();
      if (task.status !== status) fields.sort_key = store.topSortKey(status);
      store.updateTask(task.id, fields);
    }
    closeSheet();
  });

  if (isNew || !isPhone()) setTimeout(() => $('#f-title')?.focus(), 30);
}

async function openSettings() {
  const email = await db.getMeta('email');
  openLayer(`
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="set-h" id="settingsSheet">
      <div class="sheet-head"><h3 id="set-h">Settings</h3><span class="spacer"></span><button class="btn" type="button" data-close>Close</button></div>
      <div class="section" style="border-top:0;padding-top:0">
        <span class="lbl">Categories</span>
        <div id="catList" style="display:flex;flex-direction:column;gap:14px"></div>
        <div><button class="btn" type="button" id="addCat">+ Add category</button></div>
      </div>
      <div class="section">
        <span class="lbl">Sync</span>
        <p id="syncInfo" class="muted"></p>
        <ul id="pendingList" class="muted" style="margin:0;padding-left:18px;font-size:.85rem"></ul>
        <div><button class="btn" type="button" id="syncNow">Sync now</button></div>
      </div>
      <div class="section">
        <span class="lbl">Account</span>
        <p>${email ? `Signed in as <strong>${esc(email)}</strong>` : 'Not signed in'}</p>
        <p id="signOutWarn" class="msg err" hidden></p>
        <div><button class="btn danger" type="button" id="signOut" style="padding-inline:0">Sign out on this device</button></div>
      </div>
    </div>`);

  const sheet = $('#settingsSheet');
  const renderCats = () => {
    $('#catList', sheet).innerHTML = store.activeCats().map((c) => `
      <div class="catrow" data-cat="${c.id}">
        <input value="${esc(c.name)}" maxlength="40" aria-label="Category name" data-cat-name="${c.id}">
        <button class="cat-del" type="button" data-cat-del="${c.id}">Delete</button>
        <div class="swatches" role="radiogroup" aria-label="Color">${PALETTE.map((p) =>
          `<button class="swatch" type="button" data-cat-color="${c.id}" data-color="${p}" aria-pressed="${c.color === p}" aria-label="${p}" style="--c:var(--c-${p})"></button>`).join('')}</div>
      </div>`).join('') || '<p class="muted">No categories yet.</p>';
  };
  const renderInfo = () => {
    const s = sync.getStatus();
    $('#syncInfo', sheet).textContent = [
      s.lastSync ? `Last synced ${s.lastSync.toLocaleString()}.` : 'Not synced yet.',
      s.pending ? `${s.pending} change${s.pending > 1 ? 's' : ''} waiting to sync.` : 'Everything on this device is synced.',
      s.error ? `Last sync failed: ${s.error}` : '',
      s.warning || '',
    ].filter(Boolean).join(' ');
    // Name what is waiting, so a stuck change can be recognised.
    const label = (store_, r) => store_ === 'checks' ? `Daily button ${r.day} ${r.item}`
      : store_ === 'categories' ? `Category “${r.name}”` : store_ === 'culture' ? `Culture “${r.title}”`
      : store_ === 'checklist' ? `Checklist “${r.title}”` : store_ === 'snapshots' ? `Report history ${r.day}`
      : store_ === 'ratings' ? `Weather ${r.day} ${r.period === 'am' ? 'morning' : 'evening'}`
      : store_ === 'plants' ? `Plant “${r.name}”` : store_ === 'workouts' ? `Workout ${r.day} ${r.title}`
      : store_ === 'measurements' ? `Measurement ${r.day}` : store_ === 'nutrition' ? `Food ${r.day}`
      : store_ === 'training' ? r.kind === 'message' ? 'Coach message' : `Training plan: ${r.data?.name || r.kind}` : `Task “${r.title}”`;
    const waiting = ['tasks', 'categories', 'culture', 'checks', 'checklist', 'snapshots', 'ratings', 'plants', 'workouts', 'measurements', 'nutrition', 'training'].flatMap((st) => store.dirtyRecords(st).map((r) => label(st, r)));
    $('#pendingList', sheet).innerHTML = waiting.map((w) => `<li>${esc(w)}</li>`).join('');
  };
  renderCats();
  renderInfo();
  const stop = sync.onStatus(() => { if (document.body.contains(sheet)) renderInfo(); else stop?.(); });

  sheet.addEventListener('change', (e) => {
    const id = e.target.dataset.catName;
    if (!id) return;
    const name = e.target.value.trim();
    if (name) store.updateCat(id, { name }); else e.target.value = store.cats.get(id).name;
  });
  sheet.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-cat-color]');
    if (sw) { store.updateCat(sw.dataset.catColor, { color: sw.dataset.color }); return renderCats(); }
    const del = e.target.closest('[data-cat-del]');
    if (del) {
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Confirm'; return; }
      store.updateCat(del.dataset.catDel, { deleted_at: new Date().toISOString() });
      if (ui.filters.delete(del.dataset.catDel)) { saveFilters(); renderBoard(); }
      return renderCats();
    }
    if (e.target.closest('#addCat')) {
      const used = new Set(store.activeCats().map((c) => c.color));
      store.createCat({ color: PALETTE.find((p) => !used.has(p)) || 'slate' });
      renderCats();
      const inputs = $$('[data-cat-name]', sheet);
      inputs.at(-1)?.select();
      return;
    }
    if (e.target.closest('#syncNow')) return sync.syncNow();
    const out = e.target.closest('#signOut');
    if (out) {
      const pending = store.pendingCount();
      if (!out.classList.contains('armed')) {
        out.classList.add('armed');
        out.style.paddingInline = '14px';
        out.textContent = 'Confirm sign out';
        const warn = $('#signOutWarn', sheet);
        warn.hidden = false;
        warn.textContent = pending
          ? `${pending} change${pending > 1 ? 's' : ''} haven't synced yet and will be lost. Connect to the internet and sync first to keep them.`
          : 'Your tasks are saved online. They will download again when you sign back in.';
        warn.classList.toggle('err', pending > 0);
        return;
      }
      signOut();
    }
  });
}

async function signOut() {
  try { await sb.auth.signOut({ scope: 'local' }); } catch { /* offline is fine */ }
  await store.reset();
  closeSheet();
  showLogin();
}

// ─── Toast ───────────────────────────────────────────────

let toastTimer;
function toast(message, actionLabel, action) {
  const host = $('#toastHost');
  clearTimeout(toastTimer);
  host.innerHTML = `<div class="toast" role="status"><span></span>${actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : ''}</div>`;
  $('span', host).textContent = message;
  $('button', host)?.addEventListener('click', () => { host.innerHTML = ''; action?.(); });
  toastTimer = setTimeout(() => { host.innerHTML = ''; }, 5000);
}

// ─── Offline support ─────────────────────────────────────

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('A new version is ready', 'Reload', () => location.reload());
  });
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('afterbegin', `<p class="msg err" style="padding:16px">The app failed to start: ${esc(e?.message || e)}</p>`);
});

// Custom report range
document.addEventListener('change', (e) => {
  if (e.target.id !== 'rFrom' && e.target.id !== 'rTo') return;
  ui.custom = { from: $('#rFrom').value, to: $('#rTo').value };
  lsSet('wb.rfrom', ui.custom.from);
  lsSet('wb.rto', ui.custom.to);
  renderReport();
});
