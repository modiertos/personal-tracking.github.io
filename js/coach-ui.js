// Training → Coach: the conversation, the card with suggested changes, limit and note.

import * as coach from './coach.js';
import * as training from './training.js';
import { parseDay, fmt } from './dates.js';
import { planText, num } from './training-rules.js';

let $, esc, openLayer, closeSheet, toast, redraw;
let draft = '';
export function init(ctx) {
  ({ $, esc, openLayer, closeSheet, toast, redraw } = ctx);
  coach.onState(() => { redraw(); toEnd(); });
}
const toEnd = () => { const box = $('#coachEnd'); if (box) box.scrollIntoView({ block: 'end' }); };
export function opened() { toEnd(); coach.loadMoney(); }

const day = (d) => fmt(parseDay(d));
const usd = (n) => `$${Number(n).toFixed(2)}`;

function changesHTML(m) {
  const { changes, state } = m.data;
  if (!changes?.length) return '';
  if (state === 'applied') return `<div class="rcard changes"><p class="state">✓ Applied: ${changes.length} change${changes.length > 1 ? 's' : ''}</p></div>`;
  if (state === 'declined') return '<div class="rcard changes"><p class="state">Declined. Your plan stays as it was.</p></div>';
  const list = coach.review(changes);
  const bad = list.some((r) => r.errors.length), left = coach.changesLeft();
  return `<div class="rcard changes"><h2>Suggested changes</h2><ul>${list.map((r) => `
    <li><strong>${esc(r.text)}</strong>${r.errors.length || r.change.action === 'update_template' || !r.day ? '' : ` · ${r.change.action === 'move' ? `${esc(day(r.from))} → ` : ''}${esc(day(r.day))}`}
      <p class="why">${esc(r.change.why)}</p>
      ${r.items ? `<ul class="titems">${r.items.map((i) => `<li><span>${esc(training.exercise(i.exercise).name)}</span><span class="muted">${esc(planText(i))}</span></li>`).join('')}</ul>` : ''}
      ${[...r.errors, ...r.warnings].map((w) => `<div class="twarn">${esc(w)}</div>`).join('')}</li>`).join('')}</ul>
    ${bad ? "<p class=\"twarn\">This can't be applied as it is. Ask the coach for a new suggestion.</p>" : left ? '' : `<p class="twarn">You have used both plan changes for this week. You can still change workouts yourself under Week.</p>`}
    <div class="actions"><button class="btn primary" type="button" data-coach="apply" data-id="${m.id}" ${bad || !left ? 'disabled' : ''}>Apply</button>
      <button class="btn" type="button" data-coach="decline" data-id="${m.id}">Decline</button></div></div>`;
}

export function render(root) {
  const y = root.scrollTop;
  const typing = document.activeElement?.id === 'coachText' ? document.activeElement.selectionStart : null;
  const list = coach.messages().filter((m) => !m.data.hidden);
  const { busy, error, money } = coach.getState();
  const left = coach.changesLeft();
  const part = money && (money.limit > 0 ? money.spent / money.limit : 1);
  const over = money && part >= 1;
  root.innerHTML = `<div class="coach">
    ${list.length ? '' : `<div class="rcard"><h2>Coach</h2><p class="rsub">Ask how it is going, or let the coach plan your week. It only suggests changes: nothing changes until you press Apply.</p>
      <p class="rnote">When you press Send or Plan my week, your message, workouts with their notes, measurements and training plan go to Anthropic (Claude), which keeps them for 30 days. Weather, food, tasks and notes on measurements are never sent. Nothing is sent on its own.</p></div>`}
    ${list.map((m) => `${m.data.text ? `<div class="bubble ${m.data.role === 'user' ? 'user' : 'assistant'}">${esc(m.data.text)}</div>` : ''}${changesHTML(m)}`).join('')}
    ${busy ? '<div class="bubble assistant" role="status">Thinking… this can take up to a minute.</div>' : ''}
    ${error && !busy ? `<div class="twarn" role="alert">${esc(error)}</div>${list.at(-1)?.data.role === 'user' && !over ? '<div><button class="btn small" type="button" data-coach="retry">Try again</button></div>' : ''}` : ''}
    <div><button class="btn" type="button" data-coach="plan" ${busy || over ? 'disabled' : ''}>Plan my week</button></div>
    <div class="coach-in"><textarea id="coachText" rows="1" maxlength="2000" placeholder="Ask the coach" aria-label="Message to the coach">${esc(draft)}</textarea>
      <button class="btn primary" type="button" data-coach="send" ${busy || over ? 'disabled' : ''}>Send</button></div>
    <div class="coach-foot">
      ${money ? `<span class="${part >= 0.8 ? 'near' : ''}">This month: ${usd(money.spent)} of ${usd(money.limit)}${over ? ' · limit reached' : part >= 0.8 ? ' · almost used up' : ''}</span>` : ''}
      <span>${left} of ${coach.CHANGES_PER_WEEK} plan changes left this week</span>
      <button class="linkbtn" type="button" data-coach="settings">Limit and note</button>
      <button class="linkbtn" type="button" data-coach="data">See what is sent</button></div>
    <div id="coachEnd"></div></div>`;
  root.scrollTop = y;
  const box = $('#coachText');
  box.addEventListener('input', () => { draft = box.value; box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; });
  if (typing != null) { box.focus(); box.setSelectionRange(typing, typing); }
  root.firstElementChild.addEventListener('click', act);
}

function act(e) {
  const b = e.target.closest('[data-coach]');
  if (!b) return;
  const m = b.dataset.id && coach.messages().find((x) => x.id === b.dataset.id);
  ({
    send: () => { const t = draft.trim(); if (!t) return $('#coachText').focus(); draft = ''; coach.send(t); },
    plan: () => coach.send('Look at how my recent training went and plan my next workouts.'),
    retry: () => coach.send(),
    apply: () => toast(coach.apply(m) ? 'Plan changed. See Week.' : "This can't be applied any more."),
    decline: () => coach.decline(m),
    settings: openSettings,
    data: () => openLayer(`<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="cd-h"><div class="sheet-head"><h3 id="cd-h">What is sent</h3><span class="spacer"></span><button class="btn" type="button" data-close>Close</button></div>
      <p class="muted" style="margin:0">Your last 10 messages in this conversation, and this:</p><pre class="sentdata">${esc(JSON.stringify(coach.snapshot(), null, 1))}</pre></div>`),
  })[b.dataset.coach]();
}

function openSettings() {
  const s = coach.settings();
  openLayer(`<form class="sheet" id="coachSet" role="dialog" aria-modal="true" aria-labelledby="cs-h" novalidate>
      <h3 id="cs-h">Coach</h3>
      <div class="field"><label for="cs-limit">Monthly limit (USD)</label><input id="cs-limit" inputmode="decimal" autocomplete="off" value="${s.limit}">
        <p class="muted" style="margin:0">When it is reached, the coach stops until next month. One last answer can go over it by some cents. At most 50.</p></div>
      <div class="field"><label for="cs-note">Note for the coach</label><textarea id="cs-note" maxlength="1500" placeholder="What it should know, e.g. goals, equipment, days that suit you">${esc(s.note)}</textarea>
        <p class="muted" style="margin:0">Sent with every message. Leave out anything you don't want to share.</p></div>
      <div class="actions"><button type="button" class="btn danger" id="cs-clear">Clear conversation</button><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Save</button></div></form>`);
  const clear = $('#cs-clear');
  clear.addEventListener('click', () => {
    if (!clear.classList.contains('armed')) { clear.classList.add('armed'); clear.textContent = 'Confirm'; return; }
    coach.clearMessages();
    closeSheet();
  });
  $('#coachSet').addEventListener('submit', (e) => {
    e.preventDefault();
    const limit = num($('#cs-limit').value);
    if (limit == null) return $('#cs-limit').focus();
    coach.saveSettings({ limit: Math.min(50, limit), note: $('#cs-note').value.trim() });
    closeSheet();
    setTimeout(coach.loadMoney, 3000);   // once the new limit has synced
  });
}
