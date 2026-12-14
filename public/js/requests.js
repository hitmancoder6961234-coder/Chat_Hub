// Login approval (1.9): the owner's Login Requests page and pop-up, and the "waiting for approval" screen.
// The server enforces every rule; this file only shows the state.
import { api } from './api.js';
import { state } from './store.js';
import { $, $$, esc, icon, toast, errToast, openModal, ask, debounce } from './ui.js';

const when = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const STATUS = { pending: 'Pending', approved: 'Accepted', rejected: 'Rejected' };
const ACTION = { requested: 'Requested', accepted: 'Accepted', rejected: 'Rejected', muted: 'Muted', unmuted: 'Unmuted', existing: 'Existing member (approved automatically)' };

export const isOwner = () => state.me?.groupRole === 'owner';

// ---------------------------------------------------------------- owner pop-up after logging in
let popped = false;
export async function checkLoginRequests() {
  if (popped || !isOwner()) return;
  popped = true;
  let c;
  try { c = await api('/api/login-requests/summary'); } catch { return; }
  if (!c.pending) return; // nothing new (muted requests never pop up)
  const m = openModal({
    title: 'You have new login requests.',
    body: `<p class="confirm-text"><b class="lr-pop-n">${c.pending}</b> ${c.pending === 1 ? 'person is' : 'people are'} waiting in your request box.</p>
      <div class="row-end"><button class="btn ghost" data-later>Later</button><button class="btn primary" data-open>Open requests</button></div>`,
  });
  m.el.classList.add('lr-pop');
  $('[data-later]', m.el).onclick = () => m.close();
  $('[data-open]', m.el).onclick = () => { m.close(); location.hash = '#/requests'; };
}

// ---------------------------------------------------------------- Settings → Login Requests page
const TABS = [['pending', 'Pending'], ['muted', 'Muted'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['history', 'History']];

export function renderRequests(el, startTab = 'pending') {
  if (!isOwner()) {
    el.innerHTML = '<div class="page narrow"><div class="empty card">Only the owner can see login requests.</div></div>';
    return;
  }
  let tab = TABS.some(([k]) => k === startTab) ? startTab : 'pending';
  let q = '';
  el.innerHTML = `<div class="page narrow lr-page">
    <section class="card page-head"><div class="ph-ic">${icon('shield', 26)}</div><div><h2>Login requests</h2>
      <p class="muted small">New accounts wait here until you decide. <b>Accept</b> lets them in for good. <b>Reject</b> keeps them out.
      <b>Mute</b> hides the request from your pop-up; it stays waiting and they still can't enter.</p></div></section>
    <div class="lr-bar">
      <div class="seg lr-tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}">${l}<i class="lr-n" data-n="${k}"></i></button>`).join('')}</div>
      <label class="search-inline lr-search">${icon('search', 18)}<input type="search" placeholder="Search username" aria-label="Search requests" maxlength="40"></label>
    </div>
    <div class="lr-list"><div class="loading-row"><span class="spin"></span></div></div>
  </div>`;
  const list = $('.lr-list', el);

  const setCounts = (c) => {
    if (!c) return;
    for (const k of ['pending', 'muted', 'accepted', 'rejected']) {
      const n = $(`[data-n="${k}"]`, el);
      if (n) n.textContent = c[k] ? ` ${c[k]}` : '';
    }
  };

  const card = (r) => {
    const chip = r.status === 'pending' ? (r.muted ? 'Muted' : 'Pending') : STATUS[r.status];
    const acts = [];
    if (r.status === 'pending' || r.status === 'rejected') acts.push(`<button class="btn primary sm" data-do="accept">${icon('check', 16)} Accept</button>`);
    if (r.status === 'pending') acts.push(`<button class="btn danger sm" data-do="reject">${icon('close', 16)} Reject</button>`);
    if (r.status === 'pending') acts.push(r.muted
      ? `<button class="btn ghost sm" data-do="unmute">${icon('bell', 16)} Unmute</button>`
      : `<button class="btn ghost sm" data-do="mute">${icon('bell', 16)} Mute</button>`);
    return `<article class="card lr-card" data-id="${r.id}">
      <div class="lr-top"><span class="lr-name"><b>${esc(r.displayName)}</b> <span class="muted">@${esc(r.username)}</span></span>
        <span class="lr-chip lr-${r.status}${r.muted ? ' lr-muted' : ''}">${chip}</span></div>
      <dl class="lr-meta">
        <dt>${r.source === 'existing' ? 'Joined' : 'Requested'}</dt><dd>${when(r.requestedAt)}${r.source === 'google' ? ' · Google' : ''}</dd>
        <dt>Status</dt><dd>${r.source === 'existing' ? 'Existing member (approved automatically)' : STATUS[r.status]}</dd>
        <dt>Decided</dt><dd>${r.decidedAt ? when(r.decidedAt) : '—'}</dd>
        <dt>By</dt><dd>${r.decidedBy ? `@${esc(r.decidedBy)}` : '—'}</dd>
        <dt>Muted</dt><dd>${r.muted ? `Yes, since ${when(r.mutedAt)}` : 'No'}</dd>
      </dl>
      ${acts.length ? `<div class="lr-acts">${acts.join('')}</div>` : ''}
    </article>`;
  };

  const historyRow = (h) => `<div class="lr-h"><span class="lr-h-what"><b>@${esc(h.username || '?')}</b> · ${esc(ACTION[h.action] || h.action)}${h.by ? ` by @${esc(h.by)}` : ''}</span>
    <small class="muted">${when(h.at)}</small></div>`;

  let seq = 0;
  async function draw() {
    const my = ++seq;
    $$('[data-tab]', el).forEach((b) => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', String(b.dataset.tab === tab)); });
    try {
      if (tab === 'history') {
        const r = await api(`/api/login-requests/history?q=${encodeURIComponent(q)}`);
        if (my !== seq) return;
        list.innerHTML = r.history.length ? `<div class="card lr-history">${r.history.map(historyRow).join('')}</div>`
          : `<div class="empty card">${q ? 'Nothing matches.' : 'No history yet.'}</div>`;
        return;
      }
      const r = await api(`/api/login-requests?tab=${tab}&q=${encodeURIComponent(q)}`);
      if (my !== seq) return;
      setCounts(r.counts);
      const none = { pending: 'No one is waiting. 🎉', muted: 'No muted requests.', accepted: 'No accepted accounts yet.', rejected: 'No rejected requests.' }[tab];
      list.innerHTML = r.requests.length ? r.requests.map(card).join('') : `<div class="empty card">${q ? 'Nothing matches.' : none}</div>`;
    } catch (e) {
      if (my === seq) list.innerHTML = `<div class="empty card">${esc(e.message)}</div>`;
    }
  }

  $('.lr-tabs', el).onclick = (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b || b.dataset.tab === tab) return;
    tab = b.dataset.tab;
    history.replaceState(null, '', `#/requests/${tab}`);
    draw();
  };
  $('.lr-search input', el).oninput = debounce((e) => { q = e.target.value.trim(); draw(); }, 250);

  list.onclick = async (e) => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const c = b.closest('[data-id]');
    const who = $('.lr-name .muted', c)?.textContent || 'this person';
    const act = b.dataset.do;
    if (act === 'reject' && !(await ask(`Reject ${who}?`, { note: 'They will not be able to enter Chat-Dock.' }))) return;
    if (act === 'accept' && !(await ask(`Accept ${who}?`, { danger: false, note: 'They can enter Chat-Dock from now on.' }))) return;
    b.disabled = true;
    try {
      const r = await api(`/api/login-requests/${c.dataset.id}/${act}`, { method: 'POST' });
      setCounts(r.counts);
      toast({ accept: `${who} accepted`, reject: `${who} rejected`, mute: `${who} muted`, unmute: `${who} unmuted` }[act]);
      window.dispatchEvent(new Event('nn:requests'));
      draw();
    } catch (err) { errToast(err); b.disabled = false; draw(); }
  };
  draw();
}

// ---------------------------------------------------------------- screen for an account that is not approved yet
export function renderWaiting(root, approval) {
  root.innerHTML = `<div class="auth"><div class="auth-card lr-wait">
    <div class="brand big"><span class="logo"></span><span>Chat-<b>Dock</b></span></div>
    <div class="lr-wait-ic">⏳</div>
    <h3>Waiting for approval</h3>
    <p>Hi <b>${esc(approval.displayName)}</b> (@${esc(approval.username)}). The owner has to accept your request before you can enter Chat-Dock.</p>
    <p class="muted small">Requested ${when(approval.requestedAt)}. This page checks again by itself.</p>
    <button class="btn primary block" data-check>Check again</button>
    <button class="btn ghost block" data-out>Log out</button>
  </div></div>`;
  let timer = null;
  const check = async (manual) => {
    clearTimeout(timer);
    try {
      const r = await api('/api/me');
      if (r.user) { location.reload(); return; }                // accepted: start the app
      if (!r.approval) { declined(root); return; }              // rejected (the session was ended) or logged out
      if (manual) toast('Still waiting for the owner.');
    } catch { if (manual) toast('Could not reach the server. Try again.', 'error'); }
    timer = setTimeout(() => check(false), 15_000);
  };
  $('[data-check]', root).onclick = () => check(true);
  $('[data-out]', root).onclick = async () => {
    clearTimeout(timer);
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.hash = '';
    location.reload();
  };
  timer = setTimeout(() => check(false), 15_000);
}

function declined(root) {
  root.innerHTML = `<div class="auth"><div class="auth-card lr-wait">
    <div class="brand big"><span class="logo"></span><span>Chat-<b>Dock</b></span></div>
    <div class="lr-wait-ic">🚫</div>
    <h3>Request declined</h3>
    <p>The owner did not accept this account, so it can't enter Chat-Dock.</p>
    <button class="btn ghost block" data-back>Back</button>
  </div></div>`;
  $('[data-back]', root).onclick = () => { location.hash = ''; location.reload(); };
}
