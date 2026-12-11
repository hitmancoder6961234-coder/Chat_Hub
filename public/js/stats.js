// Nexus Stats: a technical dashboard of community activity (public data only) + live client diagnostics.
import { api } from './api.js';
import { state } from './store.js';
import { $, esc, icon, fmtSize, FILE_ICON } from './ui.js';
import { secretSupported, DEV } from './secret.js';

const fmtN = (n) => Number(n || 0).toLocaleString();
function dur(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

// Single-series column chart with a per-bar hover tooltip and a table fallback.
function columns(rows, { label, value, title }) {
  const max = Math.max(1, ...rows.map(value));
  return `<figure class="viz">
    <figcaption><b>${esc(title)}</b><button class="link-sm" data-table>Show as table</button></figcaption>
    <div class="cols" role="img" aria-label="${esc(title)}">
      ${rows.map((r) => `<div class="col" tabindex="0" data-tip="${esc(label(r))}: ${fmtN(value(r))}">
        <i style="height:${Math.max(value(r) ? 3 : 0, Math.round((value(r) / max) * 100))}%"></i></div>`).join('')}
    </div>
    <div class="cols-axis"><span>${esc(label(rows[0]))}</span><span>${esc(label(rows[rows.length - 1]))}</span></div>
    <table class="viz-table" hidden><thead><tr><th>Day</th><th>Total</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(label(r))}</td><td>${fmtN(value(r))}</td></tr>`).join('')}</tbody></table>
  </figure>`;
}
// Horizontal bars, one series, value labels in text colour.
function bars(rows, { label, value, fmt = fmtN, title, empty }) {
  if (!rows.length) return `<figure class="viz"><figcaption><b>${esc(title)}</b></figcaption><p class="muted small">${esc(empty)}</p></figure>`;
  const max = Math.max(1, ...rows.map(value));
  return `<figure class="viz"><figcaption><b>${esc(title)}</b></figcaption><div class="hbars">
    ${rows.map((r) => `<div class="hbar" data-tip="${label(r).replace(/<[^>]+>/g, '')}: ${esc(fmt(value(r)))}"><span class="hb-l">${label(r)}</span>
      <span class="hb-track"><i style="width:${Math.max(2, (value(r) / max) * 100)}%"></i></span><span class="hb-v">${esc(fmt(value(r)))}</span></div>`).join('')}
  </div></figure>`;
}

export function renderStats(el) {
  el.innerHTML = `<div class="page stats-page">
    <header class="page-head glass"><div class="ph-title">${icon('chart', 28)}<div><h1>Nexus Stats</h1><p>Live community numbers & system diagnostics</p></div></div>
      <button class="btn ghost sm" data-refresh>${icon('bolt', 16)} Refresh</button></header>
    <div class="stats-body"><div class="loading-row"><span class="spin"></span></div></div>
  </div>`;
  const body = $('.stats-body', el);
  let alive = true;

  async function load() {
    const t0 = performance.now();
    let s;
    try { s = await api('/api/stats'); } catch (e) { body.innerHTML = `<div class="empty card">${esc(e.message)}</div>`; return; }
    if (!alive) return;
    const rtt = Math.round(performance.now() - t0);
    const day = (r) => new Date(r.day).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const totalPosts = s.posts.blog + s.posts.note + s.posts.news;
    const tile = (lbl, val, sub = '') => `<div class="tile card"><small>${esc(lbl)}</small><b>${val}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    const a = s.server.admin;
    body.innerHTML = `
      <div class="tiles">
        ${tile('Members', fmtN(s.users), `${fmtN(s.online)} online now · ${fmtN(s.active7d)} active this week`)}
        ${tile('Posts', fmtN(totalPosts), `${fmtN(s.posts.note)} notes · ${fmtN(s.posts.blog)} blogs · ${fmtN(s.posts.news)} news`)}
        ${tile('Conversations', fmtN(s.comments + s.groupMessages), `${fmtN(s.comments)} comments · ${fmtN(s.groupMessages)} in The Lobby`)}
        ${tile('Engagement', fmtN(s.reactions), `reactions · ${fmtN(s.views)} post views`)}
      </div>
      <div class="viz-grid">
        <section class="card">${columns(s.activity, { title: 'Public activity per day (last 14 days: posts + comments + Lobby messages)', label: day, value: (r) => r.posts + r.comments + r.messages })}</section>
        <section class="card">${bars(s.files, { title: 'Notes storage by file type', label: (r) => `${FILE_ICON[r.kind] || '📎'} ${esc(r.kind)}`, value: (r) => r.bytes || 0, fmt: fmtSize, empty: 'No files uploaded yet.' })}</section>
        <section class="card">${bars(s.topTags, { title: 'Top tags', label: (r) => `<a href="#/search?q=%23${encodeURIComponent(r.tag)}">#${esc(r.tag)}</a>`, value: (r) => r.n, empty: 'No tags used yet.' })}</section>
        <section class="card">${bars(s.topPosters, { title: 'Top contributors', label: (r) => `<a href="#/u/${esc(r.username)}">${esc(r.displayName)} <small class="muted">@${esc(r.username)}</small></a>`, value: (r) => r.n, empty: 'No posts yet.' })}</section>
      </div>
      <section class="card term">
        <div class="term-bar"><i></i><i></i><i></i><span>system.diagnostics</span></div>
        <pre>${[
    ['server.version', s.server.version],
    ['server.runtime', `node ${s.server.node}`],
    ['server.uptime', dur(s.server.uptime)],
    ['server.clock_skew', `${Math.round((Date.now() - s.server.time) / 1000)}s`],
    ['net.round_trip', `${rtt} ms`],
    ['net.online', String(navigator.onLine)],
    ['secret.active_sessions', String(s.secretChats)],
    ['secret.crypto', secretSupported() ? 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM (WebCrypto)' : 'unavailable (needs https)'],
    ['client.device_id', `${DEV.slice(0, 8)}… (this tab, memory only)`],
    ['client.display', `${innerWidth}x${innerHeight} @${devicePixelRatio}x · ${matchMedia('(display-mode: standalone)').matches ? 'installed app' : 'browser'}`],
    ['client.sw', navigator.serviceWorker?.controller ? 'active' : 'none'],
    ['you', `@${state.me.username} (${state.me.role})`],
    ...(a ? [['admin.db_size', fmtSize(a.dbBytes)], ['admin.uploads', fmtSize(a.uploadBytes)], ['admin.rss_memory', `${a.memoryMb} MB`], ['admin.live_logins', String(a.sessions)]] : []),
  ].map(([k, v]) => `<span class="tk-f">${esc(k.padEnd(24))}</span> ${esc(v)}`).join('\n')}</pre>
      </section>`;
  }

  // Tooltips + table toggle (delegated).
  const tip = document.createElement('div');
  tip.className = 'viz-tip';
  tip.hidden = true;
  el.append(tip);
  const showTip = (t) => {
    const r = t.getBoundingClientRect();
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2))}px`;
    tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`;
  };
  el.addEventListener('pointerover', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
  el.addEventListener('focusin', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
  el.addEventListener('pointerout', (e) => { if (e.target.closest('[data-tip]')) tip.hidden = true; });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-table]');
    if (b) {
      const t = $('.viz-table', b.closest('.viz'));
      t.hidden = !t.hidden;
      b.textContent = t.hidden ? 'Show as table' : 'Hide table';
    }
    if (e.target.closest('[data-refresh]')) load();
  });
  load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 30_000);
  return () => { alive = false; clearInterval(timer); tip.remove(); };
}
