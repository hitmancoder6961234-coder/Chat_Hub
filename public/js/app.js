// App shell: boot, navigation, routing, theme, badges, notifications, install prompt.
import './fit.js'; // first: keeps the phone layout even in Chrome's "Desktop site" mode
import { api } from './api.js';
import { state, prefs, setMe } from './store.js';
import { $, $$, esc, icon, avatar, toast, local, closeMenu } from './ui.js';
import { renderAuth } from './auth.js';
import { renderFeed, renderPost, renderProfile, renderSaved } from './posts.js';
import { renderStats } from './stats.js';
import { renderBots } from './bots.js';
import { openPalette, showShortcuts } from './palette.js';
import { localUnread } from './secret.js';
import { renderGroup, renderPrivate } from './chat.js';
import { renderSearch } from './search.js';
import { renderSettings, installApp } from './settings.js';
import { renderRequests, renderWaiting, checkLoginRequests } from './requests.js';
import { applyWallpaper, openWallpaperPicker, getSection } from './wallpaper.js';

const root = document.getElementById('root');
const NAV = [
  // Order = priority for a college site: study material first, then announcements, then the rest.
  { key: 'notes', label: 'Notes', icon: 'notes' },
  { key: 'news', label: 'News', icon: 'news' },
  { key: 'blogs', label: 'Blogs', icon: 'blogs' },
  { key: 'group', label: 'Group', icon: 'group' },
  { key: 'private', label: 'Private', icon: 'private' },
];
const BADGE_KIND = { blogs: 'blog', notes: 'note', news: 'news' };

// ---------------------------------------------------------------- theme
function applyTheme() {
  const p = prefs();
  const d = document.documentElement;
  d.dataset.theme = p.theme;
  d.dataset.tech = p.tech ? '1' : '0';
  d.style.setProperty('--accent', p.accent);
  d.style.setProperty('--fs', `${p.fontSize}px`);
  $('meta[name=theme-color]').content = p.theme === 'light' ? '#f4f6fb' : p.theme === 'amoled' || p.theme === 'terminal' ? '#000000' : '#0d1117';
}
window.addEventListener('nn:prefs', applyTheme);

// ---------------------------------------------------------------- shell
function shell() {
  const me = state.me;
  root.innerHTML = `<div class="app">
    <aside class="sidebar glass">
      <a class="brand" href="#/notes"><span class="logo"></span><span>Chat-<b>Dock</b></span></a>
      <nav class="side-nav">
        ${NAV.map((n) => `<a class="nav-item" data-nav="${n.key}" href="#/${n.key}">${icon(n.icon)}<span>${n.label}</span><i class="nb"></i></a>`).join('')}
        <div class="nav-sep"></div>
        <a class="nav-item" data-nav="search" href="#/search">${icon('search')}<span>Search</span></a>
        <a class="nav-item" data-nav="saved" href="#/saved">${icon('saved')}<span>Saved</span></a>
        <a class="nav-item" data-nav="bots" href="#/bots">${icon('send')}<span>Telegram Bots</span></a>
        <a class="nav-item" data-nav="stats" href="#/stats">${icon('chart')}<span>Stats</span></a>
        <button class="nav-item wp-open">${icon('wallpaper')}<span>Wallpaper</span><small class="nav-hint">this section</small></button>
        <button class="nav-item pal-open">${icon('command')}<span>Commands</span><kbd>Ctrl K</kbd></button>
        <a class="nav-item" data-nav="settings" href="#/settings">${icon('settings')}<span>Settings</span></a>
      </nav>
      <button class="install-card" hidden>${icon('install', 26)}<span><b>Install the app</b><small>Works on phone & PC</small></span></button>
      <div class="hud tech-only" title="Connection to the server"><i class="hud-dot"></i><span class="hud-txt">connecting…</span></div>
      <a class="side-me" href="#/settings"><span class="side-av">${avatar(me, 38)}</span><span><b class="me-name">${esc(me.displayName)}</b><small class="me-user">@${esc(me.username)}</small></span></a>
    </aside>
    <header class="topbar glass">
      <div class="tb-row tb-row1">
        <a class="tb-brand" href="#/notes" aria-label="Chat-Dock home"><span class="logo"></span><span class="tb-app">Chat-<b>Dock</b></span></a>
        <div class="tb-end">
          <span class="hud tb-hud tech-only"><i class="hud-dot"></i><span class="hud-txt"></span></span>
          <a class="tb-me" href="#/settings" aria-label="Settings"><span class="side-av">${avatar(me, 34)}</span></a>
        </div>
      </div>
      <div class="tb-row tb-row2">
        <h1 class="tb-title">Notes</h1>
        <div class="tb-actions">
          <button class="icon-btn tb-install" hidden title="Install app">${icon('install')}</button>
          <button class="icon-btn wp-open" aria-label="Wallpaper for this section" title="Wallpaper">${icon('wallpaper')}</button>
          <button class="icon-btn pal-open" aria-label="Commands" title="Commands">${icon('command')}</button>
          <button class="icon-btn tb-search" aria-label="Search" title="Search" aria-pressed="false">${icon('search')}</button>
        </div>
      </div>
    </header>
    <main id="view"></main>
    <nav class="bottomnav glass">
      ${NAV.map((n) => `<a class="bn-item" data-nav="${n.key}" href="#/${n.key}">${icon(n.icon, 24)}<span>${n.label}</span><i class="nb"></i></a>`).join('')}
    </nav>
  </div>`;
  const inst = () => {
    const can = !!state.installEvent || (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone);
    $('.install-card').hidden = !can;
    $('.tb-install').hidden = !can;
  };
  $$('.pal-open').forEach((b) => { b.onclick = () => openPalette(); });
  // Search button: on pages with their own search box (Notes, News, Blogs) it opens / closes that box;
  // everywhere else it goes to the full search page.
  $('.tb-search').onclick = () => {
    const f = $('#view .filters');
    const box = f && $('.search-inline', f);
    const btn = $('.tb-search');
    if (!box) { location.hash = '#/search'; return; }
    const open = !f.classList.contains('search-open');
    f.classList.toggle('search-open', open);
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-pressed', String(open));
    const input = $('input', box);
    if (open) { input.focus(); return; }
    if (input.value) { input.value = ''; input.dispatchEvent(new Event('input')); } // closing clears the search
  };
  $$('.wp-open').forEach((b) => { b.onclick = () => openWallpaperPicker(getSection()); });
  $('.install-card').onclick = installApp;
  $('.tb-install').onclick = installApp;
  window.addEventListener('nn:install', inst);
  inst();
}
window.addEventListener('nn:me', () => {
  if (!state.me || !$('.side-me')) return;
  $('.me-name').textContent = state.me.displayName;
  $('.me-user').textContent = `@${state.me.username}`;
  $$('.side-av').forEach((el) => { el.innerHTML = avatar(state.me, el.closest('.tb-me') ? 34 : 38); });
});

// ---------------------------------------------------------------- router
let cleanup = null;
let currentKey = '';
function route() {
  closeMenu();
  if (!state.me || !document.getElementById('view')) return; // still on the login screen
  const hash = location.hash || '#/notes';
  const [pathPart, query = ''] = hash.slice(2).split('?');
  const parts = pathPart.split('/').map(decodeURIComponent);
  const qs = new URLSearchParams(query);
  const page = parts[0] || 'notes';
  const key = `${page}/${parts[1] || ''}`;
  currentKey = key;
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  // A fresh container per page, so listeners from the previous page never pile up.
  const old = document.getElementById('view');
  const view = old.cloneNode(false);
  old.replaceWith(view);
  view.className = '';
  document.body.classList.remove('in-chat');
  document.body.classList.toggle('group-page', page === 'group'); // phones: the chat header replaces the top bar
  let section = 'default';
  let nav = page;
  let title = 'Chat-Dock';
  const onActivity = () => ping();
  switch (page) {
    case 'blogs': renderFeed(view, 'blog'); section = 'blogs'; title = 'Blogs'; break;
    case 'notes': renderFeed(view, 'note'); section = 'notes'; title = 'Notes Library'; break;
    case 'news': renderFeed(view, 'news'); section = 'news'; title = 'Campus Radar'; break;
    case 'group':
      view.className = 'chat-mode';
      cleanup = renderGroup(view, { onActivity });
      section = 'group'; title = 'The Lobby';
      break;
    case 'private':
      view.className = 'chat-mode';
      if (parts[1]) document.body.classList.add('in-chat');
      cleanup = renderPrivate(view, parts[1] || '', { onActivity });
      section = 'private'; title = 'Private';
      break;
    case 'search': renderSearch(view, qs.get('q') || ''); title = 'Search'; break;
    case 'saved': renderSaved(view); title = 'Saved'; break;
    case 'bots': renderBots(view); title = 'Telegram Bots'; break;
    case 'stats': cleanup = renderStats(view); title = 'Dock Stats'; break;
    case 'settings': cleanup = renderSettings(view); title = 'Settings'; break;
    case 'requests': renderRequests(view, parts[1] || 'pending'); nav = 'settings'; title = 'Login Requests'; break;
    case 'post': renderPost(view, Number(parts[1])); nav = ''; title = 'Post'; break;
    case 'u': renderProfile(view, parts[1]); nav = ''; title = `@${parts[1]}`; break;
    default:
      // t.me-style links: #/@username opens a private chat with that person.
      if (page.startsWith('@') && page.length > 1) { openByUsername(page.slice(1)); return; }
      location.hash = '#/notes'; return;
  }
  document.title = `${title} · Chat-Dock`;
  const sBtn = $('.tb-search');
  if (sBtn) { sBtn.classList.remove('on'); sBtn.setAttribute('aria-pressed', 'false'); }
  const tbTitle = $('.tb-title');
  if (tbTitle) tbTitle.textContent = title === 'Chat-Dock' ? 'Chat-Dock' : title;
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === nav));
  applyWallpaper(section);
}
window.addEventListener('hashchange', route);

async function openByUsername(name) {
  try {
    const { user } = await api(`/api/users/${encodeURIComponent(name)}`);
    location.replace(user.id === state.me.id ? '#/private/saved' : `#/private/dm-${user.id}`);
  } catch { toast(`No one is called @${name}`, 'error'); location.replace('#/private'); }
}

// ---------------------------------------------------------------- connection HUD + offline banner
function hud(ms) {
  $$('.hud').forEach((h) => {
    const off = !navigator.onLine || ms === null;
    h.classList.toggle('bad', off);
    h.classList.toggle('slow', !off && ms > 400);
    $('.hud-txt', h).textContent = off ? 'offline' : `${ms} ms`;
  });
}
function offline() {
  document.body.classList.toggle('offline', !navigator.onLine);
  let bar = document.getElementById('offline-bar');
  if (!navigator.onLine && !bar) {
    bar = document.createElement('div');
    bar.id = 'offline-bar';
    bar.textContent = 'You are offline — showing what was loaded. Messages will send when you are back.';
    document.body.append(bar);
  } else if (navigator.onLine && bar) bar.remove();
  if (navigator.onLine) ping();
  hud(navigator.onLine ? 0 : null);
}
window.addEventListener('online', offline);
window.addEventListener('offline', offline);

// ---------------------------------------------------------------- badges & notifications
let pingTimer = null;
let firstPing = true;
async function ping() {
  clearTimeout(pingTimer);
  if (!state.me) return;
  try {
    if (!document.hidden || prefs().notify) {
      const t0 = performance.now();
      const p = await api('/api/ping');
      hud(Math.round(performance.now() - t0));
      state.ping = p;
      badges();
      notify(p);
    }
  } catch { hud(null); }
  pingTimer = setTimeout(ping, document.hidden ? 30_000 : 10_000);
}
function badges() {
  const p = state.ping;
  if (!p) return;
  const set = (key, val, dot) => $$(`[data-nav="${key}"] .nb`).forEach((b) => {
    b.textContent = val ? (val > 99 ? '99+' : String(val)) : '';
    b.classList.toggle('show', !!val || !!dot);
    b.classList.toggle('dot', !val && !!dot);
  });
  set('group', p.unread.group);
  set('settings', p.loginRequests || 0); // owner: login requests waiting
  $$('.lr-badge').forEach((b) => { b.textContent = p.loginRequests ? String(p.loginRequests) : ''; b.hidden = !p.loginRequests; });
  set('private', p.unread.dms + (p.secret?.invites || 0) + localUnread());
  for (const [nav, kind] of Object.entries(BADGE_KIND)) set(nav, 0, p.latest[kind] > local.get(`seen:${kind}`, 0));
  const total = p.unread.group + p.unread.dms;
  document.title = document.title.replace(/^\(\d+\) /, '');
  if (total) document.title = `(${total}) ${document.title}`;
  if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch?.(() => {});
}
window.addEventListener('nn:seen', badges);

let audioCtx;
function blip() {
  try {
    audioCtx = audioCtx || new AudioContext();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(880, audioCtx.currentTime);
    o.frequency.exponentialRampToValueAtTime(1320, audioCtx.currentTime + 0.08);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.25);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.3);
  } catch { /* audio not allowed yet */ }
}
let lastInvites = null;
function notify(p) {
  const inv = p.secret?.invites || 0;
  if (lastInvites !== null && inv > lastInvites) {
    toast('🔒 You have a new secret chat invite — open Private to accept');
    if (prefs().sound) blip();
    if (document.hidden && prefs().notify && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Secret chat invite', { body: 'Someone wants to start an end-to-end encrypted chat.', icon: '/icons/cd-192.png', tag: 'nn-secret' });
    }
    if (currentKey.startsWith('private/')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  lastInvites = inv;
  const n = p.newest;
  const last = local.get('notified', 0);
  if (!n || n.id <= last) { firstPing = false; return; }
  local.set('notified', n.id);
  if (firstPing) { firstPing = false; return; }
  const inThatChat = (n.chat === 'group' && currentKey.startsWith('group/')) || (n.chat === 'dm' && currentKey.startsWith('private/dm-'));
  if (document.hidden) {
    if (prefs().notify && 'Notification' in window && Notification.permission === 'granted') {
      const note = new Notification(n.chat === 'group' ? `${n.author} in The Lobby` : n.author, { body: n.body || '📎 Attachment', icon: '/icons/cd-192.png', tag: 'nn-msg' });
      note.onclick = () => { window.focus(); location.hash = n.chat === 'group' ? '#/group' : '#/private'; };
    }
  } else if (!inThatChat) {
    toast(`${n.chat === 'group' ? '🛰️' : '💬'} ${n.author}: ${n.body || '📎 Attachment'}`);
  }
  if (prefs().sound && !inThatChat) blip();
  else if (prefs().sound && document.hidden) blip();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });

// ---------------------------------------------------------------- install + service worker
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installEvent = e;
  window.dispatchEvent(new Event('nn:install'));
});
window.addEventListener('appinstalled', () => { state.installEvent = null; window.dispatchEvent(new Event('nn:install')); toast('Chat-Dock installed 🎉'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  // A new version installs in the background; when it takes over, reload once so the new files are used
  // right away (no "open the app twice" after an update). Never reloads while someone is typing.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    const busy = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '') && document.activeElement.value;
    if (busy) { toast('Chat-Dock was updated. It will refresh when you leave this screen.'); window.addEventListener('hashchange', () => location.reload(), { once: true }); return; }
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    // Check for updates whenever the app comes back to the screen.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

// Keyboard: Ctrl/⌘+K palette, "/" search, "?" help, "g" + letter to jump.
let gPressed = 0;
document.addEventListener('keydown', (e) => {
  if (!state.me) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable) return;
  if (document.querySelector('.modal-wrap, .palette-wrap, .lightbox')) return;
  if (e.key === '/') { e.preventDefault(); location.hash = '#/search'; return; }
  if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }
  if (Date.now() - gPressed < 1200) {
    const to = { b: 'blogs', n: 'notes', g: 'group', p: 'private', r: 'news', s: 'saved', t: 'stats' }[e.key];
    gPressed = 0;
    if (to) location.hash = `#/${to}`;
    return;
  }
  if (e.key === 'g') gPressed = Date.now();
});

window.addEventListener('nn:loggedout', () => {
  if (!state.me) return;
  state.me = null;
  toast('You were logged out', 'error');
  setTimeout(() => location.reload(), 900);
});

// ---------------------------------------------------------------- boot
function start() {
  applyTheme();
  shell();
  route();
  ping();
  if (!navigator.onLine) offline();
  checkLoginRequests(); // owner: "You have new login requests." (only if some are waiting and not muted)
}
window.addEventListener('nn:requests', () => ping());

(async function boot() {
  applyTheme();
  try {
    const { user, approval } = await api('/api/me');
    if (user) { setMe(user); start(); return; }
    if (approval) { renderWaiting(root, approval); return; } // signed up, owner has not accepted yet
  } catch (e) {
    root.innerHTML = `<div class="boot"><div class="boot-logo"></div><p>${esc(e.message)}</p><button class="btn primary">Retry</button></div>`;
    $('.boot button', root).onclick = () => location.reload();
    return;
  }
  applyWallpaper('default');
  renderAuth(root, (user, approval) => {
    if (!user) { renderWaiting(root, approval); return; }
    setMe(user); start(); toast(`Welcome, ${user.displayName}! 🚀`);
  });
})();
