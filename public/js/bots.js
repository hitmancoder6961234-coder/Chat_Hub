// Telegram Bots: public Telegram bots chosen by the site owner. Each person opens their own private chat
// with the bot in Telegram (the website cannot run or embed someone else's bot).
import { api } from './api.js';
import { $, esc, icon, toast, errToast, copyText, openModal } from './ui.js';

const TG_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9.8 15.2l-.4 5.3c.6 0 .8-.3 1.1-.6l2.7-2.5 5.5 4c1 .6 1.7.3 2-.9l3.6-16.9c.3-1.5-.6-2.1-1.6-1.7L1.5 10.3c-1.4.6-1.4 1.4-.2 1.8l5.4 1.7L19.3 5.9c.6-.4 1.1-.2.7.2z"/></svg>';
const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

export async function renderBots(el) {
  el.innerHTML = '<div class="page narrow"><div class="loading-row"><span class="spin"></span></div></div>';
  let data;
  try { data = await api('/api/tgbots'); } catch (e) { el.innerHTML = `<div class="page narrow"><div class="empty card">${esc(e.message)}</div></div>`; return; }
  const { bots, canManage } = data;
  el.innerHTML = `<div class="page narrow bots-page">
    <section class="card page-head"><div class="ph-ic">${TG_LOGO}</div><div><h2>Telegram Bots</h2>
      <p class="muted small">Handy public Telegram bots picked by the site owner. Tap <b>Open in Telegram</b>: you get your own private chat with the bot in the Telegram app. Nothing from this website is shared with the bot.</p></div>
      ${canManage ? `<button class="btn ghost sm" data-manage>${icon('edit', 16)} Manage</button>` : ''}</section>
    <div class="bot-list">${bots.length ? bots.map((b) => `
      <article class="card bot-card">
        <div class="bot-av" style="--h:${hue(b.username)}">${esc((b.title || b.username).slice(0, 1).toUpperCase())}</div>
        <div class="bot-info"><b>${esc(b.title || b.username)}</b><small>@${esc(b.username)}</small>${b.desc ? `<p>${esc(b.desc)}</p>` : ''}</div>
        <div class="bot-actions">
          <a class="btn primary sm tg-open" href="https://t.me/${encodeURIComponent(b.username)}" target="_blank" rel="noopener noreferrer">${TG_LOGO} Open in Telegram</a>
          <button class="btn ghost sm" data-copy="https://t.me/${esc(b.username)}">${icon('link', 16)} Copy link</button>
        </div>
      </article>`).join('') : '<div class="empty card">No bots yet.</div>'}</div>
    <p class="hint">These bots are run by other people on Telegram, not by this website. Don't send them passwords or private documents.</p>
  </div>`;
  el.onclick = (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { copyText(c.dataset.copy); return; }
    if (e.target.closest('[data-manage]')) manage(bots, () => renderBots(el));
  };
}

function manage(bots, done) {
  const m = openModal({ title: 'Manage Telegram bots', wide: true });
  const rows = bots.map((b) => ({ ...b }));
  const draw = () => {
    m.body.innerHTML = `<p class="muted small">Only you (the owner) can change this list. Use the bot's Telegram username (it ends in "bot").</p>
      <div class="bot-edit">${rows.map((b, i) => `<div class="bot-row" data-i="${i}">
        <div class="prefix-input"><i>@</i><input data-k="username" value="${esc(b.username)}" maxlength="32" placeholder="SomethingBot" spellcheck="false" autocapitalize="off"></div>
        <input data-k="title" value="${esc(b.title || '')}" maxlength="40" placeholder="Name shown on the card">
        <input data-k="desc" value="${esc(b.desc || '')}" maxlength="160" placeholder="What it does (optional)">
        <button class="icon-btn" data-rm="${i}" title="Remove">${icon('trash', 18)}</button></div>`).join('')}</div>
      <div class="row-end"><button class="btn ghost" data-add>${icon('plus', 16)} Add bot</button><button class="btn primary" data-save>Save</button></div>`;
  };
  draw();
  m.body.oninput = (e) => { const r = e.target.closest('.bot-row'); if (r && e.target.dataset.k) rows[Number(r.dataset.i)][e.target.dataset.k] = e.target.value.trim().replace(/^@/, ''); };
  m.body.onclick = async (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { rows.splice(Number(rm.dataset.rm), 1); draw(); return; }
    if (e.target.closest('[data-add]')) { if (rows.length >= 20) { toast('Up to 20 bots', 'error'); return; } rows.push({ username: '', title: '', desc: '' }); draw(); $('.bot-row:last-child input', m.body)?.focus(); return; }
    if (e.target.closest('[data-save]')) {
      try { await api('/api/tgbots', { method: 'PUT', body: { bots: rows.filter((b) => b.username) } }); toast('Bots saved'); m.close(); done(); } catch (err) { errToast(err); }
    }
  };
}
