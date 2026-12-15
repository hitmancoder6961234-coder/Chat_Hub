// Shared UI helpers: escaping, mini-markdown, time, avatars, toasts, modals, menus, lightbox.

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function html(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

export const debounce = (fn, ms = 300) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export const local = {
  get(k, d) { try { const v = localStorage.getItem(`nn:${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`nn:${k}`, JSON.stringify(v)); } catch { /* storage full */ } },
};

// ---------------------------------------------------------------- text
// A small, safe subset of markdown. Everything is escaped first.
export function md(text) {
  const keep = [];
  const stash = (h) => { keep.push(h); return `\u0000${keep.length - 1}\u0000`; };
  // Fenced code is pulled out of the RAW text first, so it can be highlighted token by token.
  let s = String(text ?? '').replace(/\u0000/g, '')
    .replace(/```([a-z0-9+#-]*)[^\n`]*\n?([\s\S]*?)```/gi, (_m, lang, code) => stash(codeBlock(code.replace(/\n$/, ''), lang)));
  s = esc(s);
  s = s.replace(/`([^`\n]+)`/g, (_m, c) => stash(`<code>${c}</code>`));
  s = s.replace(/https?:\/\/[^\s<\u0000]+/g, (url) => {
    let u = url;
    let tail = '';
    const m = /(&quot;|&#39;|[.,;:!?)\]])+$/.exec(u);
    if (m) { tail = m[0]; u = u.slice(0, -tail.length); }
    return stash(`<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${u}</a>`) + tail;
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
    .replace(/\|\|([^|\n]+)\|\|/g, '<span class="spoiler" tabindex="0">$1</span>')
    .replace(/(^|[\s(])@([A-Za-z][A-Za-z0-9_]{4,31})/g, '$1<a class="mention" href="#/u/$2">@$2</a>')
    .replace(/(^|[\s(])#([a-z0-9_+-]{2,30})/gi, '$1<a class="hashtag" href="#/search?q=%23$2">#$2</a>');
  const lines = s.split('\n');
  const out = [];
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Tables: a "| a | b |" row followed by a "|---|---|" separator. They scroll sideways inside
    // their own box, so they never make the page wider than the screen.
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      i -= 1;
      out.push(stash(`<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
        rows.map((r) => `<tr>${head.map((_h, k) => `<td>${r[k] ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`));
      continue;
    }
    if (/^#{1,3} /.test(line)) out.push(`<strong class="md-h">${line.replace(/^#{1,3} /, '')}</strong>`);
    else if (/^[-*] /.test(line)) out.push(`<span class="md-li">• ${line.slice(2)}</span>`);
    else if (/^\d{1,3}\. /.test(line)) out.push(`<span class="md-li">${line}</span>`);
    else if (/^&gt; /.test(line)) out.push(`<span class="md-quote">${line.slice(5)}</span>`);
    else out.push(line);
  }
  s = out.join('<br>');
  // Stashed parts can contain other stashed parts (a table cell with `code`), so restore until none are left.
  for (let n = 0; n < 3 && /\u0000\d+\u0000/.test(s); n += 1) s = s.replace(/\u0000(\d+)\u0000/g, (_m, k) => keep[Number(k)]);
  return s.replace(/(<\/div>)<br>/g, '$1');
}

// ---------------------------------------------------------------- code highlighting
const KEYWORDS = new Set(('auto break case catch char class const continue default delete do double else enum export extends false final finally float for '
  + 'function goto if implements import in instanceof int interface let long new null private protected public return short signed sizeof static '
  + 'struct super switch this throw throws true try typedef typeof union unsigned var void volatile while yield async await def elif except from '
  + 'global lambda nonlocal not or and pass raise with as is None True False print self fn mut pub use impl match mod crate func go package '
  + 'select insert update delete where join inner left right on group by order having values into create table primary key foreign references '
  + 'drop alter limit offset distinct union all set begin end then elseif include define bool string boolean std cout cin endl namespace using template').split(' '));
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#(?!include|define)[^\n]*|--[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b0x[\da-f]+\b)|(#include|#define|\b[A-Za-z_]\w*\b)/gi;
export function highlight(code, lang = '') {
  const l = lang.toLowerCase();
  const hashComments = ['py', 'python', 'sh', 'bash', 'rb', 'ruby', 'yaml', 'yml', 'r'].includes(l);
  const sql = l === 'sql';
  let out = '';
  let last = 0;
  const re = new RegExp(TOKEN.source, 'gi');
  let m;
  while ((m = re.exec(code))) {
    const [tok, com, str, num, word] = m;
    const at = m.index;
    if (com && ((com.startsWith('#') && !hashComments) || (com.startsWith('--') && !sql))) {
      out += esc(code.slice(last, at + 1)); // not a comment in this language: skip one char and keep scanning
      last = at + 1;
      re.lastIndex = at + 1;
      continue;
    }
    out += esc(code.slice(last, at));
    last = at + tok.length;
    if (com) out += `<span class="tk-c">${esc(com)}</span>`;
    else if (str) out += `<span class="tk-s">${esc(str)}</span>`;
    else if (num) out += `<span class="tk-n">${esc(num)}</span>`;
    else if (word) {
      const call = /^\s*\(/.test(code.slice(last));
      if (KEYWORDS.has(sql ? word.toLowerCase() : word) || word.startsWith('#')) out += `<span class="tk-k">${esc(word)}</span>`;
      else if (call) out += `<span class="tk-f">${esc(word)}</span>`;
      else if (/^[A-Z][a-z]\w*$/.test(word)) out += `<span class="tk-t">${esc(word)}</span>`;
      else out += esc(word);
    }
  }
  return out + esc(code.slice(last));
}
function codeBlock(code, lang) {
  const lines = code.split('\n').length;
  return `<div class="code"><div class="code-bar"><span>${esc(lang || 'code')}</span><small>${lines} line${lines === 1 ? '' : 's'}</small>`
    + `<button type="button" class="code-copy" title="Copy code">Copy</button></div><pre><code>${highlight(code, lang)}</code></pre></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('.code-copy');
  if (b) {
    e.stopPropagation();
    const code = b.closest('.code')?.querySelector('code')?.textContent || '';
    navigator.clipboard?.writeText(code).then(() => { b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = 'Copy'; }, 1400); }).catch(() => {});
    return;
  }
  const sp = e.target.closest('.spoiler');
  if (sp) { sp.classList.add('shown'); }
}, true);

export const plain = (s) => String(s || '').replace(/[`*~#>]/g, '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- time & size
export function timeAgo(ms) {
  const d = Date.now() - ms;
  if (d < 45_000) return 'just now';
  if (d < 3600_000) return `${Math.round(d / 60_000)}m ago`;
  if (d < 86400_000) return `${Math.round(d / 3600_000)}h ago`;
  if (d < 7 * 86400_000) return `${Math.round(d / 86400_000)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d > 300 * 86400_000 ? 'numeric' : undefined });
}
export const clock = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
export function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
export function lastSeenText(u) {
  if (u.online) return 'online';
  if (!u.lastSeen) return 'last seen recently';
  return `last seen ${timeAgo(u.lastSeen)}`;
}
export function fmtSize(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

// ---------------------------------------------------------------- avatars & icons
function hueOf(seed) {
  let h = 0;
  for (const c of String(seed || 'x')) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
export function initials(name) {
  // Whole characters (fancy Unicode letters are 2 code units) from the first two words that have a letter or digit.
  const firstChar = (w) => Array.from(w).find((ch) => /[\p{L}\p{N}]/u.test(ch)) || '';
  const parts = String(name || '').trim().split(/\s+/).map(firstChar).filter(Boolean);
  return ((parts[0] || '?') + (parts[1] || '')).toUpperCase();
}
export function avatar(u, size = 40) {
  if (!u) return '';
  const inner = u.avatar ? `<img src="/files/${u.avatar}" alt="" loading="lazy" decoding="async">` : esc(initials(u.displayName));
  const dot = u.online ? '<i class="av-online"></i>' : '';
  return `<span class="av" style="--s:${size}px;--h:${hueOf(u.seed)}">${inner}${dot}</span>`;
}
// The site owner shows OWNER (not ADMIN) everywhere.
export const roleBadge = (u) => (u?.groupRole === 'owner' ? '<span class="badge-role owner" title="Owner">👑 OWNER</span>'
  : u?.role === 'admin' ? '<span class="badge-role admin" title="Admin">ADMIN</span>'
  : u?.role === 'editor' ? '<span class="badge-role editor" title="News editor">EDITOR</span>' : '');

// Group chat badge: 👑 owner, ⭐ admin, BOT.
export const groupBadge = (u) => (u?.groupRole === 'owner' ? '<span class="badge-role owner" title="Group owner">👑 OWNER</span>'
  : u?.groupRole === 'admin' ? '<span class="badge-role gadmin" title="Group admin">⭐ ADMIN</span>'
    : u?.groupRole === 'bot' ? '<span class="badge-role bot" title="Automated assistant">BOT</span>' : '');

export const FILE_ICON = { image: '🖼️', pdf: '📕', doc: '📄', slide: '📊', sheet: '📗', archive: '🗜️', code: '💻' };

const P = {
  blogs: '<path d="M4 4h16v16H4z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  group: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.9.3 5 2.6 5 5.8"/>',
  private: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.5"/>',
  news: '<path d="M3 11v3l12 5V6L3 11z"/><path d="M15 9.5a3 3 0 0 1 0 5M18 7a6.5 6.5 0 0 1 0 10M6 14.5l1.5 5h3l-1.4-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>',
  attach: '<path d="M20.5 11.5l-8.4 8.4a5 5 0 0 1-7.1-7.1l8.4-8.4a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><circle cx="9" cy="10" r=".8"/><circle cx="15" cy="10" r=".8"/>',
  comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  reply: '<path d="M10 8L4 13l6 5"/><path d="M4 13h10a6 6 0 0 1 6 6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  pin: '<path d="M9 4h6l-1 6 4 3H6l4-3z"/><path d="M12 13v8"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  wallpaper: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="16" cy="8" r="1.6"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.3"/><circle cx="16" cy="16" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="16" cy="8" r="1.3"/><circle cx="8" cy="16" r="1.3"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/>',
  install: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 7v7M9 11l3 3 3-3M10 18h4"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.5-1.1-.3-.3-.5-.7-.5-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.6-9-7.6z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
  data: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  crown: '<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
  devices: '<rect x="2" y="4" width="14" height="10" rx="1.5"/><path d="M5 18h8"/><rect x="17" y="8" width="5" height="12" rx="1"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-3M20 16V6"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
  saved: '<path d="M6 3h12v18l-6-4-6 4z"/><path d="M9 9l2 2 4-4"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  sort: '<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
};
export const icon = (name, size = 22) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

// ---------------------------------------------------------------- toasts
export function toast(msg, type = 'info', ms = 3200) {
  const box = document.getElementById('toasts');
  const t = html(`<div class="toast ${type}">${esc(msg)}</div>`);
  box.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}
export const errToast = (e) => {
  const ref = e?.data?.ref && (e.status >= 500 || e.data.drive) && !String(e.message).includes(e.data.ref) ? ` (ref ${e.data.ref})` : '';
  toast(`${e?.message || String(e)}${ref}`, 'error', ref ? 6500 : 4500);
};

// ---------------------------------------------------------------- modals
const openModals = [];
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openModals.length) openModals[openModals.length - 1].close();
});

export function openModal({ title = '', body = '', wide = false, full = false, className = '', onClose } = {}) {
  const el = html(`
    <div class="modal-wrap ${full ? 'full' : ''} ${className}">
      <div class="modal-backdrop"></div>
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <header class="modal-head">
          <h2>${esc(title)}</h2>
          <button class="icon-btn modal-x" aria-label="Close">${icon('close')}</button>
        </header>
        <div class="modal-body"></div>
      </div>
    </div>`);
  const bodyEl = $('.modal-body', el);
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.append(body);
  let closed = false;
  const api = {
    el,
    body: bodyEl,
    close() {
      if (closed) return;
      closed = true;
      el.classList.remove('show');
      openModals.splice(openModals.indexOf(api), 1);
      setTimeout(() => el.remove(), 200);
      onClose?.();
    },
    setTitle(t) { $('.modal-head h2', el).textContent = t; },
  };
  $('.modal-backdrop', el).addEventListener('click', () => api.close());
  $('.modal-x', el).addEventListener('click', () => api.close());
  document.body.append(el);
  openModals.push(api);
  requestAnimationFrame(() => el.classList.add('show'));
  return api;
}

export function confirmBox(message, { okText = 'OK', noText = 'Cancel', danger = false, title = 'Are you sure?' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = openModal({
      title,
      body: `${message ? `<p class="confirm-text">${esc(message)}</p>` : ''}
        <div class="row-end"><button class="btn ghost" data-no>${esc(noText)}</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(okText)}</button></div>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-yes]', m.el).onclick = () => { answered = true; resolve(true); m.close(); };
  });
}

// Short yes/no question, e.g. ask('Clear cache?'). Optional one-line note under it.
export const ask = (question, { danger = true, note = '' } = {}) => confirmBox(note, { title: question, okText: 'Yes', noText: 'No', danger });

// ---------------------------------------------------------------- popover menus
let activeMenu = null;
export function closeMenu() { activeMenu?.remove(); activeMenu = null; }
document.addEventListener('pointerdown', (e) => { if (activeMenu && !activeMenu.contains(e.target)) closeMenu(); }, true);
window.addEventListener('resize', closeMenu);

export function openMenu(anchor, items, { top = '' } = {}) {
  closeMenu();
  const menu = html(`<div class="menu" role="menu">${top}${items.filter(Boolean).map((it, i) =>
    `<button class="menu-item ${it.danger ? 'danger' : ''}" data-i="${i}" role="menuitem">${it.icon ? icon(it.icon, 18) : ''}<span>${esc(it.label)}</span></button>`).join('')}</div>`);
  const list = items.filter(Boolean);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('.menu-item');
    if (!b) return;
    closeMenu();
    list[Number(b.dataset.i)].onClick?.();
  });
  document.body.append(menu);
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let x = Math.min(r.left, window.innerWidth - mw - 8);
  let y = r.bottom + 6;
  if (y + mh > window.innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${y}px`;
  activeMenu = menu;
  return menu;
}

// ---------------------------------------------------------------- lightbox
export function openLightbox(images, start = 0, { noDownload = false } = {}) {
  let i = start;
  const el = html(`<div class="lightbox">
      <img alt="">
      <div class="lb-bar">
        <span class="lb-name"></span>
        ${noDownload ? '' : `<a class="icon-btn lb-dl" download title="Download">${icon('download')}</a>`}
        <button class="icon-btn lb-x" title="Close">${icon('close')}</button>
      </div>
      ${images.length > 1 ? `<button class="lb-nav prev" aria-label="Previous">${icon('back', 30)}</button>
      <button class="lb-nav next" aria-label="Next">${icon('back', 30)}</button>` : ''}
    </div>`);
  const show = () => {
    const f = images[i];
    $('img', el).src = f.url;
    $('.lb-name', el).textContent = `${f.name}${images.length > 1 ? `  (${i + 1}/${images.length})` : ''}`;
    if (!noDownload) $('.lb-dl', el).href = `${f.url}?download`;
  };
  const close = () => { el.remove(); document.removeEventListener('keydown', key); };
  const go = (d) => { i = (i + d + images.length) % images.length; show(); };
  const key = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
  el.addEventListener('click', (e) => {
    if (e.target.closest('.lb-x') || e.target === el) close();
    else if (e.target.closest('.prev')) go(-1);
    else if (e.target.closest('.next')) go(1);
  });
  let sx = null;
  el.addEventListener('pointerdown', (e) => { sx = e.clientX; });
  el.addEventListener('pointerup', (e) => { if (sx !== null && Math.abs(e.clientX - sx) > 60 && images.length > 1) go(e.clientX < sx ? 1 : -1); sx = null; });
  document.addEventListener('keydown', key);
  document.body.append(el);
  show();
}

// ---------------------------------------------------------------- misc
export function autosize(ta, max = 180) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(max, ta.scrollHeight)}px`; };
  ta.addEventListener('input', fit);
  fit();
  return fit;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Could not copy', 'error'); }
}

// Phone layout? (Also true in Chrome's "Desktop site" mode on a phone; see fit.js.)
export const isMobile = () => document.documentElement.dataset.forcedPhone === '1' || window.matchMedia('(max-width: 820px)').matches;

// ---------------------------------------------------------------- show / hide password
// Every password box in the app (login, sign-up, reset, change password, delete account…)
// gets an eye button. Done once here, so new forms get it automatically.
const EYE_OFF = '<path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.6-.6 5-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>';
function addEye(input) {
  if (input.dataset.eye) return;
  input.dataset.eye = '1';
  const wrap = document.createElement('span');
  wrap.className = 'pw-wrap';
  input.replaceWith(wrap);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pw-eye';
  const paint = () => {
    const shown = input.type === 'text';
    btn.innerHTML = shown ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${EYE_OFF}</svg>` : icon('eye', 20);
    btn.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
    btn.title = shown ? 'Hide password' : 'Show password';
    btn.setAttribute('aria-pressed', String(shown));
  };
  btn.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus (and the keyboard) in the box
  btn.addEventListener('click', () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    paint();
    input.focus();
  });
  wrap.append(input, btn);
  paint();
}
function scanPasswords(root) {
  if (root.nodeType !== 1) return;
  if (root.matches?.('input[type=password]')) addEye(root);
  root.querySelectorAll?.('input[type=password]').forEach(addEye);
}
// Forms are rendered after this module loads, so watch the page for new password boxes.
new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(scanPasswords); })
  .observe(document.documentElement, { childList: true, subtree: true });
scanPasswords(document.body || document.documentElement);
