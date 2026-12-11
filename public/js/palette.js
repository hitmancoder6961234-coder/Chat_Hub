// Command palette (Ctrl/⌘ + K): jump anywhere, run actions, or type @username to chat.
import { api } from './api.js';
import { state, prefs, savePrefs } from './store.js';
import { $, esc, html, icon, avatar, debounce } from './ui.js';
import { startSecretChat } from './secret.js';

let open = null;

const go = (h) => () => { location.hash = h; };
function staticCommands() {
  const p = prefs();
  const me = state.me;
  return [
    { t: 'Go to Notes Library', k: 'nav notes library files pdf', i: 'notes', run: go('#/notes') },
    { t: 'Go to Campus Radar (news)', k: 'nav news jobs exams radar', i: 'news', run: go('#/news') },
    { t: 'Go to Blogs', k: 'nav blogs', i: 'blogs', run: go('#/blogs') },
    { t: 'Go to The Lobby (group)', k: 'nav group lobby chat', i: 'group', run: go('#/group') },
    { t: 'Go to Private chats', k: 'nav private dm direct', i: 'private', run: go('#/private') },
    { t: 'Saved posts', k: 'bookmarks saved later', i: 'saved', run: go('#/saved') },
    { t: 'Telegram Bots', k: 'telegram bots tg file link', i: 'send', run: go('#/bots') },
    { t: 'Saved Messages', k: 'notes to self saved messages', i: 'bookmark', run: go('#/private/saved') },
    { t: 'Nexus Stats', k: 'stats dashboard analytics system diagnostics', i: 'chart', run: go('#/stats') },
    { t: 'Search everything', k: 'search find', i: 'search', run: go('#/search') },
    { t: 'Settings', k: 'settings preferences', i: 'settings', run: go('#/settings') },
    { t: 'My profile', k: 'profile me', i: 'user', run: go(`#/u/${me.username}`) },
    { t: 'Write a blog', k: 'new create blog post write', i: 'plus', run: () => newPost('blog') },
    { t: 'Upload notes', k: 'new create upload notes file', i: 'plus', run: () => newPost('note') },
    ...(me.role === 'admin' || me.role === 'editor' ? [{ t: 'Post campus news', k: 'new create news', i: 'plus', run: () => newPost('news') }] : []),
    { t: 'New chat (find by @username)', k: 'new chat message dm', i: 'send', run: async () => (await import('./chat.js')).newChat() },
    { t: `${p.tech ? 'Turn off' : 'Turn on'} technical view`, k: 'technical view developer mode ids debug hud', i: 'terminal', run: () => savePrefs({ tech: !p.tech }) },
    ...[['dark', 'Dark'], ['light', 'Light'], ['amoled', 'AMOLED'], ['terminal', 'Terminal']].filter(([v]) => v !== p.theme)
      .map(([v, l]) => ({ t: `Theme: ${l}`, k: `theme ${v} ${l}`, i: 'palette', run: () => savePrefs({ theme: v }) })),
    { t: 'Change wallpaper for this section', k: 'wallpaper background anime 4k', i: 'wallpaper', run: async () => (await import('./wallpaper.js')).openWallpaperPicker() },
    { t: 'Keyboard shortcuts', k: 'help keys shortcuts', i: 'command', run: showShortcuts },
  ];
}
async function newPost(kind) {
  const { openComposer } = await import('./posts.js');
  const section = { blog: 'blogs', note: 'notes', news: 'news' }[kind];
  if (!location.hash.startsWith(`#/${section}`)) location.hash = `#/${section}`;
  setTimeout(() => openComposer(kind, { onSaved: () => window.dispatchEvent(new HashChangeEvent('hashchange')) }), 60);
}

export function showShortcuts() {
  import('./ui.js').then(({ openModal }) => openModal({
    title: 'Keyboard shortcuts',
    body: `<table class="keys">${[
      ['Ctrl / ⌘ + K', 'Command palette'], ['/', 'Search'], ['?', 'This help'], ['g then b / n / g / p / r', 'Blogs / Notes / Group / Private / Radar'],
      ['Enter', 'Send (desktop)'], ['Shift + Enter', 'New line'], ['↑ in empty box', 'Edit your last message'], ['Esc', 'Cancel reply / close'],
    ].map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('')}</table>
    <p class="muted small">In the palette, type <code>@username</code> to chat with someone, or anything else to search.</p>`,
  }));
}

export function openPalette(initial = '') {
  if (open) { open.close(); return; }
  const el = html(`<div class="palette-wrap"><div class="palette glass" role="dialog" aria-label="Command palette">
    <div class="pal-input">${icon('command', 18)}<input placeholder="Type a command, @username, or search…" spellcheck="false" autocapitalize="off"><kbd>Esc</kbd></div>
    <div class="pal-list" role="listbox"></div>
    <div class="pal-foot"><span><kbd>↑↓</kbd> move</span><span><kbd>Enter</kbd> run</span><span><kbd>@</kbd> people</span></div>
  </div></div>`);
  document.body.append(el);
  const input = $('input', el);
  const listEl = $('.pal-list', el);
  let items = [];
  let sel = 0;
  let seq = 0;

  const close = () => { el.remove(); open = null; document.removeEventListener('keydown', key, true); };
  open = { close };

  function draw() {
    listEl.innerHTML = items.map((it, i) => `<button class="pal-item ${i === sel ? 'on' : ''}" data-i="${i}" role="option">
      ${it.av ? avatar(it.av, 28) : icon(it.i || 'bolt', 18)}<span>${it.html || esc(it.t)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</button>`).join('')
      || '<p class="muted small pal-empty">Nothing found.</p>';
    listEl.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  async function update() {
    const q = input.value.trim();
    const my = ++seq;
    sel = 0;
    if (q.startsWith('@')) {
      items = [{ t: `Search people for “${q}”`, i: 'search', run: go(`#/search?q=${encodeURIComponent(q)}`) }];
      draw();
      if (q.length < 3) return;
      try {
        const { users } = await api(`/api/users?q=${encodeURIComponent(q)}`);
        if (my !== seq) return;
        items = users.filter((u) => u.id !== state.me.id).slice(0, 6).flatMap((u) => [
          { av: u, html: `Chat with <b>${esc(u.displayName)}</b> <small>@${esc(u.username)}</small>`, hint: 'Enter', run: go(`#/private/dm-${u.id}`) },
          { i: 'lock', html: `Secret chat with <b>@${esc(u.username)}</b>`, hint: 'encrypted', run: () => startSecretChat(u) },
          { i: 'user', html: `Profile of <b>@${esc(u.username)}</b>`, run: go(`#/u/${u.username}`) },
        ]).concat(items);
        draw();
      } catch { /* ignore */ }
      return;
    }
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const cmds = staticCommands().filter((c) => words.every((w) => `${c.t} ${c.k}`.toLowerCase().includes(w)));
    items = q ? [...cmds, { t: `Search everything for “${q}”`, i: 'search', run: go(`#/search?q=${encodeURIComponent(q)}`) }] : cmds;
    draw();
  }
  function run(i) {
    const it = items[i];
    if (!it) return;
    close();
    it.run();
  }
  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
  }
  document.addEventListener('keydown', key, true);
  input.oninput = debounce(update, 120);
  listEl.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) run(Number(b.dataset.i)); };
  el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
  input.value = initial;
  update();
  setTimeout(() => input.focus(), 20);
}
