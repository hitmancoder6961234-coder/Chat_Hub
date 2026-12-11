// Global search across blogs, notes, news, files, people and your chats.
import { api } from './api.js';
import { $, $$, esc, icon, avatar, roleBadge, timeAgo, fmtSize, FILE_ICON, plain, debounce } from './ui.js';
import { KIND } from './posts.js';
import { startSecretChat } from './secret.js';
import { state } from './store.js';

const TABS = [['all', 'All'], ['blog', 'Blogs'], ['note', 'Notes'], ['news', 'News'], ['files', 'Files'], ['people', 'People'], ['messages', 'Messages']];

export function renderSearch(el, initial = '') {
  let tab = 'all';
  let data = null;
  el.innerHTML = `<div class="page narrow">
    <header class="page-head glass"><div class="ph-title">${icon('search', 28)}<div><h1>Search</h1><p>Find notes, files, blogs, news, people and messages</p></div></div></header>
    <div class="glass search-box"><div class="search-inline big">${icon('search', 20)}<input type="search" placeholder="Try: DBMS, #gate, @username, from:@user type:pdf" maxlength="120" value="${esc(initial)}" spellcheck="false"></div>
      <div class="ops-hint"><span>Filters:</span>${['from:@user', 'in:notes', 'in:chats', 'type:pdf', 'type:image', '#tag'].map((o) => `<button class="op" data-op="${o}">${o}</button>`).join('')}</div>
      <div class="chips s-tabs">${TABS.map(([k, l]) => `<button class="chip ${k === 'all' ? 'on' : ''}" data-t="${k}">${l}<i></i></button>`).join('')}</div></div>
    <div class="results"></div>
  </div>`;
  const input = $('input', el);
  const out = $('.results', el);

  const postRow = (p) => `<a class="card result" href="#/post/${p.id}">
      <span class="r-ic">${icon(KIND[p.kind].icon, 22)}</span>
      <span class="r-main"><b>${esc(p.title)}</b><small>${KIND[p.kind].title}${p.category ? ` · ${esc(p.category)}` : ''} · ${esc(p.author.displayName)} · ${timeAgo(p.createdAt)}${p.files.length ? ` · 📎 ${p.files.length}` : ''}</small>
      ${p.body ? `<span class="r-snip">${esc(plain(p.body).slice(0, 160))}</span>` : ''}</span></a>`;
  const fileRow = (f) => `<div class="card result">
      <span class="r-ic f-ic k-${f.kind}">${FILE_ICON[f.kind] || '📎'}</span>
      <a class="r-main" href="#/post/${f.postId}"><b>${esc(f.name)}</b><small>${fmtSize(f.size)} · in “${esc(f.postTitle)}”</small></a>
      <a class="icon-btn" href="${esc(f.url)}?download" download title="Download">${icon('download', 19)}</a></div>`;
  const userRow = (u) => `<div class="card result user-result ${exactUser(u) ? 'exact' : ''}"><a href="#/u/${esc(u.username)}">${avatar(u, 44)}</a>
      <a class="r-main" href="#/u/${esc(u.username)}"><b>${esc(u.displayName)} ${roleBadge(u)}${exactUser(u) ? ' <em class="exact-tag">exact match</em>' : ''}</b><small>@${esc(u.username)}${u.online ? ' · online' : ''}</small>${u.bio ? `<span class="r-snip">${esc(u.bio)}</span>` : ''}</a>
      ${u.id === state.me.id ? '' : `<a class="icon-btn" href="#/private/dm-${u.id}" title="Message">${icon('send', 19)}</a>
      <button class="icon-btn" data-secret-uid="${u.id}" title="Secret chat">${icon('lock', 19)}</button>`}</div>`;
  const exactUser = (u) => input.value.trim().replace(/^@/, '').toLowerCase() === u.username.toLowerCase();
  const msgRow = (m) => `<a class="card result" href="#/${m.open === 'group' ? 'group' : `private/${m.open}`}">${avatar(m.author, 40)}
      <span class="r-main"><b>${esc(m.author.displayName)}</b><small>${m.open === 'group' ? 'The Lobby' : m.open === 'saved' ? 'Saved Messages' : 'Private chat'} · ${timeAgo(m.createdAt)}</small>
      <span class="r-snip">${esc(plain(m.body).slice(0, 160))}</span></span></a>`;

  function draw() {
    if (!data) return;
    const posts = (k) => data.posts.filter((p) => p.kind === k);
    const counts = { all: data.posts.length + data.files.length + data.users.length + data.messages.length, blog: posts('blog').length, note: posts('note').length, news: posts('news').length, files: data.files.length, people: data.users.length, messages: data.messages.length };
    $$('.s-tabs .chip', el).forEach((c) => { $('i', c).textContent = input.value.trim().length > 1 ? ` ${counts[c.dataset.t]}` : ''; });
    const section = (title, rows) => (rows.length ? `<h3 class="r-head glass">${title}</h3>${rows.join('')}` : '');
    let html = '';
    if (tab === 'all') {
      html = section('Notes', posts('note').slice(0, 5).map(postRow)) + section('Files', data.files.slice(0, 6).map(fileRow))
        + section('Blogs', posts('blog').slice(0, 5).map(postRow)) + section('News', posts('news').slice(0, 5).map(postRow))
        + section('People', data.users.slice(0, 5).map(userRow)) + section('Messages', data.messages.slice(0, 5).map(msgRow));
    } else if (['blog', 'note', 'news'].includes(tab)) html = posts(tab).map(postRow).join('');
    else if (tab === 'files') html = data.files.map(fileRow).join('');
    else if (tab === 'people') html = data.users.map(userRow).join('');
    else html = data.messages.map(msgRow).join('');
    const opsUsed = data.ops ? Object.entries(data.ops).filter(([, v]) => v).map(([k, v]) => `<code>${esc(k)}:${esc(v)}</code>`).join(' ') : '';
    out.innerHTML = (opsUsed ? `<div class="ops-used">Filtering by ${opsUsed}</div>` : '')
      + (html || `<div class="empty card">${data.note ? esc(data.note) : input.value.trim().length < 2 ? 'Type at least 2 characters, an @username, or a filter like <code>from:@user</code>.' : 'No results.'}</div>`);
  }
  async function run() {
    const q = input.value.trim();
    history.replaceState(null, '', `#/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    if (q.length < 2) { data = { posts: [], files: [], users: [], messages: [] }; draw(); return; }
    out.innerHTML = '<div class="loading-row"><span class="spin"></span></div>';
    try { data = await api(`/api/search?q=${encodeURIComponent(q)}`); draw(); } catch (e) { out.innerHTML = `<div class="empty card">${esc(e.message)}</div>`; }
  }
  input.oninput = debounce(run, 300);
  $('.ops-hint', el).onclick = (e) => {
    const b = e.target.closest('[data-op]');
    if (!b) return;
    const op = b.dataset.op.replace('@user', '@').replace('#tag', '#');
    input.value = `${input.value.trim()} ${op}`.trim();
    input.focus();
    if (!op.endsWith('@') && !op.endsWith('#')) run();
  };
  out.addEventListener('click', (e) => {
    const b = e.target.closest('[data-secret-uid]');
    if (b) { const u = data.users.find((x) => x.id === Number(b.dataset.secretUid)); if (u) startSecretChat(u); }
  });
  $('.s-tabs', el).onclick = (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    tab = c.dataset.t;
    $$('.s-tabs .chip', el).forEach((x) => x.classList.toggle('on', x === c));
    draw();
  };
  run();
  setTimeout(() => input.focus(), 50);
}
