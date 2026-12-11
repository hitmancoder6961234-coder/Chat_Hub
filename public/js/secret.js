// Secret chats (Telegram-style): end-to-end encrypted, nothing saved anywhere.
//
// * Each side makes an ECDH P-256 key pair in this tab. The private key is non-extractable and lives
//   only in memory; only public keys travel through the server.
// * Both sides derive the same AES-256-GCM key (ECDH -> HKDF-SHA-256). The server relays opaque
//   ciphertext, keeps it in RAM only until the other device picks it up, then forgets it.
// * Messages live only in this tab's memory: close/reload the tab and they are gone. No drafts,
//   no cache, no forwarding, optional self-destruct timers, privacy blur when you switch apps.
import { api } from './api.js';
import { state } from './store.js';
import {
  $, esc, md, icon, avatar, roleBadge, clock, fmtSize, FILE_ICON, toast, errToast, openMenu, openModal,
  confirmBox, openLightbox, autosize, copyText, isMobile, lastSeenText,
} from './ui.js';

const subtle = globalThis.crypto?.subtle;
export const secretSupported = () => !!(window.isSecureContext && subtle);
const randId = () => (crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));
export const DEV = randId(); // this tab only
const MAX_FILE = 5 * 1024 * 1024;
export const TTLS = [[0, 'Off'], [5, '5 s'], [15, '15 s'], [30, '30 s'], [60, '1 min'], [300, '5 min'], [3600, '1 hour'], [86400, '1 day']];
const ttlLabel = (t) => TTLS.find(([v]) => v === t)?.[1] || `${t}s`;

const sessions = new Map(); // id -> local session (memory only)
const bus = new EventTarget();
const emit = (id) => bus.dispatchEvent(new CustomEvent('change', { detail: id }));
export const onSecretChange = (fn) => { const h = (e) => fn(e.detail); bus.addEventListener('change', h); return () => bus.removeEventListener('change', h); };

// ---------------------------------------------------------------- bytes & crypto helpers
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
function toB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}
async function makeKeys() {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { kp, pub: toB64(await subtle.exportKey('raw', kp.publicKey)) };
}
async function derive(s, peerPub) {
  const peerKey = await subtle.importKey('raw', fromB64(peerPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: peerKey }, s.kp.privateKey, 256);
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  s.key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc(s.id), info: enc('NoteNexus secret chat v1') },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const [x, y] = [s.pub, peerPub].sort();
  const a = fromB64(x);
  const b = fromB64(y);
  const both = new Uint8Array(a.length + b.length);
  both.set(a); both.set(b, a.length);
  s.fp = new Uint8Array(await subtle.digest('SHA-256', both)); // same on both devices -> compare to rule out a man in the middle
  s.status = 'active';
}
// Envelope = [4-byte header length][header JSON][optional file bytes], encrypted as one blob.
async function seal(s, header, fileBytes = null) {
  const h = enc(JSON.stringify(header));
  const body = new Uint8Array(4 + h.length + (fileBytes ? fileBytes.byteLength : 0));
  new DataView(body.buffer).setUint32(0, h.length);
  body.set(h, 4);
  if (fileBytes) body.set(new Uint8Array(fileBytes), 4 + h.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(`${s.id}|${state.me.id}`) }, s.key, body);
  return { iv: toB64(iv), ct: toB64(ct) };
}
async function unseal(s, item) {
  if (item.from !== s.peer.id) throw new Error('unexpected sender');
  const plainBuf = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(item.iv), additionalData: enc(`${s.id}|${item.from}`) }, s.key, fromB64(item.ct)));
  const n = new DataView(plainBuf.buffer).getUint32(0);
  return { header: JSON.parse(dec(plainBuf.subarray(4, 4 + n))), file: plainBuf.length > 4 + n ? plainBuf.slice(4 + n) : null };
}

// ---------------------------------------------------------------- session lifecycle
function wipe(s, reason) {
  for (const m of s.msgs) if (m.file?.url) URL.revokeObjectURL(m.file.url);
  s.msgs = [];
  s.kp = null;
  s.key = null;
  s.status = 'ended';
  s.endReason = reason;
  emit(s.id);
}

export async function startSecretChat(peer) {
  if (!secretSupported()) { toast('Secret chats need a secure (https) connection.', 'error', 5000); return null; }
  try {
    const { kp, pub } = await makeKeys();
    const { session } = await api('/api/secret', { method: 'POST', body: { to: peer.id, pub, dev: DEV } });
    for (const old of sessions.values()) if (old.peer.id === peer.id && old.status !== 'ended') wipe(old, 'replaced');
    sessions.set(session.id, { id: session.id, peer: session.peer || peer, role: 'creator', status: 'pending', kp, pub, key: null, fp: null, msgs: [], ttl: 0, unread: 0, created: Date.now() });
    loop();
    location.hash = `#/private/secret-${session.id}`;
    return session.id;
  } catch (e) { errToast(e); return null; }
}

export async function acceptSecret(id, peer) {
  if (!secretSupported()) { toast('Secret chats need a secure (https) connection.', 'error', 5000); return; }
  try {
    const { kp, pub } = await makeKeys();
    const r = await api(`/api/secret/${id}/accept`, { method: 'POST', body: { pub, dev: DEV } });
    const s = { id, peer: r.session.peer || peer, role: 'invitee', status: 'pending', kp, pub, key: null, fp: null, msgs: [], ttl: 0, unread: 0, created: Date.now() };
    sessions.set(id, s);
    await derive(s, r.peerPub);
    service(s, 'Secret chat started. Messages are end-to-end encrypted and are never stored.');
    loop();
    location.hash = `#/private/secret-${id}`;
  } catch (e) { errToast(e); }
}

export async function declineSecret(id) {
  try { await api(`/api/secret/${id}/decline`, { method: 'POST' }); } catch (e) { errToast(e); }
}

export async function endSecret(id) {
  const s = sessions.get(id);
  try { await api(`/api/secret/${id}`, { method: 'DELETE' }); } catch { /* ended anyway on this side */ }
  if (s) { wipe(s, 'you'); sessions.delete(id); emit(id); }
}

// Server list (invites + chats) merged with what this tab holds.
export async function listSecret() {
  const { sessions: list } = await api(`/api/secret?dev=${DEV}`);
  return list.map((x) => {
    const s = sessions.get(x.id);
    return { ...x, local: !!s && s.status !== 'ended', unread: s?.unread || 0, last: s?.msgs.filter((m) => !m.service).slice(-1)[0] || null };
  });
}
export const localUnread = () => [...sessions.values()].reduce((n, s) => n + (s.status === 'active' ? s.unread : 0), 0);

// ---------------------------------------------------------------- messages
function service(s, text) {
  s.msgs.push({ mid: randId(), service: true, text, ts: Date.now() });
  emit(s.id);
}

async function receive(s, item) {
  let opened;
  try { opened = await unseal(s, item); } catch { service(s, '⚠️ A message could not be decrypted and was dropped.'); return; }
  const { header: h, file } = opened;
  if (h.k === 'msg') {
    if (s.msgs.some((m) => m.mid === h.mid)) return;
    const m = { mid: String(h.mid).slice(0, 64), mine: false, text: String(h.text || '').slice(0, 4000), ttl: Number(h.ttl) || 0, ts: item.at, expiresAt: null, seen: false };
    if (file && h.file) {
      const mime = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(h.file.mime) ? h.file.mime : 'application/octet-stream';
      m.file = { name: String(h.file.name || 'file').slice(0, 120), mime, size: file.length, url: URL.createObjectURL(new Blob([file], { type: mime })), image: mime.startsWith('image/') };
    }
    s.msgs.push(m);
    s.unread += 1;
    bus.dispatchEvent(new CustomEvent('incoming', { detail: { id: s.id, m } }));
  } else if (h.k === 'read') {
    const ids = new Set((h.mids || []).map(String));
    for (const m of s.msgs) {
      if (m.mine && ids.has(m.mid) && m.status !== 'read') {
        m.status = 'read';
        if (m.ttl && !m.expiresAt) m.expiresAt = Date.now() + m.ttl * 1000;
      }
    }
  } else if (h.k === 'del') {
    const m = s.msgs.find((x) => x.mid === String(h.mid));
    if (m) drop(s, m);
  } else if (h.k === 'ttl') {
    s.ttl = Number(h.ttl) || 0;
    service(s, `${s.peer.displayName} set the self-destruct timer to ${ttlLabel(s.ttl)}.`);
  }
  emit(s.id);
}

function drop(s, m) {
  if (m.file?.url) URL.revokeObjectURL(m.file.url);
  s.msgs = s.msgs.filter((x) => x !== m);
}

async function sendEnvelope(s, header, fileBytes) {
  const env = await seal(s, header, fileBytes);
  await api(`/api/secret/${s.id}/send`, { method: 'POST', body: { dev: DEV, ...env } });
}

export async function sendSecret(id, text, file) {
  const s = sessions.get(id);
  if (!s || s.status !== 'active') return;
  if (file && file.size > MAX_FILE) { toast('Files in secret chats can be up to 5 MB.', 'error'); return; }
  const m = { mid: randId(), mine: true, text, ttl: s.ttl, ts: Date.now(), status: 'sending', expiresAt: null };
  let bytes = null;
  if (file) {
    bytes = await file.arrayBuffer();
    const mime = file.type || 'application/octet-stream';
    m.file = { name: file.name, mime, size: file.size, url: URL.createObjectURL(new Blob([bytes], { type: mime })), image: /^image\//.test(mime) };
  }
  s.msgs.push(m);
  emit(id);
  try {
    await sendEnvelope(s, { k: 'msg', mid: m.mid, text, ttl: s.ttl, file: file ? { name: file.name, mime: m.file.mime } : undefined }, bytes);
    m.status = 'sent';
  } catch (e) { m.status = 'failed'; errToast(e); }
  emit(id);
}

async function deleteForBoth(s, m) {
  drop(s, m);
  emit(s.id);
  if (m.mine || !m.service) sendEnvelope(s, { k: 'del', mid: m.mid }).catch(() => {});
}

async function setTtl(s, ttl) {
  s.ttl = ttl;
  service(s, `You set the self-destruct timer to ${ttlLabel(ttl)}.`);
  try { await sendEnvelope(s, { k: 'ttl', ttl }); } catch (e) { errToast(e); }
}

// Mark incoming messages as seen (starts their timers) and tell the sender.
function markSeen(s) {
  const fresh = s.msgs.filter((m) => !m.mine && !m.service && !m.seen);
  if (!fresh.length) return;
  for (const m of fresh) { m.seen = true; if (m.ttl) m.expiresAt = Date.now() + m.ttl * 1000; }
  s.unread = 0;
  sendEnvelope(s, { k: 'read', mids: fresh.map((m) => m.mid) }).catch(() => {});
  emit(s.id);
}

// ---------------------------------------------------------------- background loop
let loopTimer = null;
let polling = false;
async function tick() {
  if (polling) return;
  polling = true;
  try {
    for (const s of [...sessions.values()]) {
      if (s.status === 'ended') continue;
      let r;
      try { r = await api(`/api/secret/${s.id}/poll?dev=${DEV}`); } catch (e) {
        if (e.status === 404 || e.status === 403) { wipe(s, e.status === 403 ? 'elsewhere' : 'gone'); }
        continue;
      }
      if (r.status === 'ended') { wipe(s, r.endedByMe ? 'you' : 'peer'); continue; }
      if (s.status === 'pending' && r.status === 'active' && r.peerPub && s.role === 'creator') {
        await derive(s, r.peerPub);
        service(s, `${s.peer.displayName} joined. Messages are end-to-end encrypted and are never stored.`);
      }
      for (const item of r.items) await receive(s, item);
    }
  } finally { polling = false; }
}
function loop() {
  clearTimeout(loopTimer);
  const live = [...sessions.values()].some((s) => s.status !== 'ended');
  if (!live) return;
  loopTimer = setTimeout(async () => { await tick(); loop(); }, document.hidden ? 5000 : 1500);
}
// Self-destruct clock.
setInterval(() => {
  const t = Date.now();
  for (const s of sessions.values()) {
    const gone = s.msgs.filter((m) => m.expiresAt && m.expiresAt <= t);
    if (gone.length) { gone.forEach((m) => drop(s, m)); emit(s.id); }
    else if (s.msgs.some((m) => m.expiresAt)) bus.dispatchEvent(new CustomEvent('tick', { detail: s.id }));
  }
}, 1000);
window.addEventListener('beforeunload', (e) => {
  if ([...sessions.values()].some((s) => s.status === 'active' && s.msgs.length)) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------- fingerprint (key visualisation)
const FP_COLORS = ['#22c55e', '#0ea5e9', '#f59e0b', '#ef4444'];
export function fingerprintHTML(fp, size = 168) {
  let cells = '';
  for (let i = 0; i < 64; i += 1) {
    const v = (fp[i >> 2] >> ((i & 3) * 2)) & 3;
    cells += `<i style="background:${FP_COLORS[v]}"></i>`;
  }
  const hex = [...fp.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().match(/.{4}/g).join(' ');
  return `<div class="fp-grid" style="--fp:${size}px">${cells}</div><code class="fp-hex">${hex}</code>`;
}

// ---------------------------------------------------------------- chat view
export function renderSecretChat(host, id, { onBack, peerHint } = {}) {
  const s0 = sessions.get(id);
  host.innerHTML = `<div class="chat secret-chat">
    <header class="chat-head glass">
      ${onBack ? `<button class="icon-btn back" aria-label="Back">${icon('back')}</button>` : ''}
      <div class="ch-av"></div>
      <div class="ch-title"><b></b><small></small></div>
      <button class="icon-btn" data-ttl title="Self-destruct timer">${icon('timer')}<span class="ttl-badge"></span></button>
      <button class="icon-btn" data-fp title="Encryption key">${icon('key')}</button>
      <button class="icon-btn" data-more title="More">${icon('more')}</button>
    </header>
    <div class="chat-scroll"><div class="msgs"></div></div>
    <div class="composer-wrap glass">
      <div class="cmp-files"></div>
      <div class="cmp-blocked" hidden></div>
      <form class="cmp">
        <label class="icon-btn attach" title="Send a photo or file (max 5 MB, encrypted)">${icon('attach')}<input type="file" hidden></label>
        <textarea rows="1" maxlength="4000" placeholder="Secret message" autocomplete="off" spellcheck="false"></textarea>
        <button class="icon-btn send" type="submit" aria-label="Send">${icon('send')}</button>
      </form>
    </div>
    <div class="veil-cover">${icon('lock', 40)}<b>Secret chat hidden</b><small>Tap to show</small></div>
  </div>`;
  const root = $('.chat', host);
  const list = $('.msgs', root);
  const scroller = $('.chat-scroll', root);
  const form = $('.cmp', root);
  const ta = $('textarea', form);
  const fit = autosize(ta, 160);
  let file = null;
  if (onBack) $('.back', root).onclick = onBack;

  const sess = () => sessions.get(id);
  const peer = () => sess()?.peer || peerHint;

  function head() {
    const s = sess();
    const p = peer();
    $('.ch-av', root).innerHTML = p ? `<span class="secret-av">${avatar(p, 42)}<i>${icon('lock', 12)}</i></span>` : '';
    $('.ch-title b', root).innerHTML = p ? `<span class="lock-ic">${icon('lock', 15)}</span>${esc(p.displayName)}${roleBadge(p)}` : 'Secret chat';
    $('.ch-title small', root).textContent = !s ? 'not on this device'
      : s.status === 'pending' ? 'waiting for them to accept…'
        : s.status === 'ended' ? 'ended' : `end-to-end encrypted · ${p && p.online !== null ? lastSeenText(p) : `@${p?.username || ''}`}`;
    $('.ttl-badge', root).textContent = s?.ttl ? ttlLabel(s.ttl).replace(' ', '') : '';
    const active = s?.status === 'active';
    $('[data-ttl]', root).hidden = !active;
    $('[data-fp]', root).hidden = !active;
    form.hidden = !active;
    const blocked = $('.cmp-blocked', root);
    blocked.hidden = active;
    if (!s) blocked.innerHTML = 'The keys for this secret chat exist only in the browser tab that opened it. You can end it from the list.';
    else if (s.status === 'pending') blocked.innerHTML = `<span class="spin"></span> Waiting for @${esc(p.username)} to accept. Keep this tab open.`;
    else if (s.status === 'ended') blocked.innerHTML = 'This secret chat has ended. Nothing was saved.';
  }

  function msgHTML(m) {
    if (m.service) return `<div class="svc"><span>${icon('lock', 13)} ${esc(m.text)}</span></div>`;
    const left = m.expiresAt ? Math.max(0, Math.ceil((m.expiresAt - Date.now()) / 1000)) : null;
    const fileHTML = m.file ? (m.file.image
      ? `<div class="m-imgs n1"><button class="m-img" data-simg><img src="${m.file.url}" alt="${esc(m.file.name)}"></button></div>`
      : `<a class="m-file" href="${m.file.url}" download="${esc(m.file.name)}"><span class="f-ic">${FILE_ICON.doc}</span><span><b>${esc(m.file.name)}</b><small>${fmtSize(m.file.size)} · decrypted on this device</small></span></a>`) : '';
    const tick = m.mine ? (m.status === 'read' ? ' ✓✓' : m.status === 'sent' ? ' ✓' : m.status === 'failed' ? ' ⚠' : ' ⏳') : '';
    return `<div class="msg ${m.mine ? 'out' : 'in'} first last" data-smid="${esc(m.mid)}">
      <div class="m-col"><div class="bubble ${m.file?.image && !m.text ? 'media-only' : ''}">
        ${fileHTML}${m.text ? `<div class="m-text md">${md(m.text)}</div>` : ''}
        <span class="m-time">${m.ttl ? `<span class="burn ${left !== null && left <= 5 ? 'soon' : ''}">${icon('timer', 12)}${left !== null ? `${left}s` : ttlLabel(m.ttl)}</span> ` : ''}${clock(m.ts)}${tick}</span>
      </div></div></div>`;
  }

  function render() {
    const s = sess();
    head();
    const near = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
    const intro = `<div class="secret-intro glass">${icon('lock', 30)}<b>Secret chat</b>
      <ul><li>End-to-end encrypted — the server only relays scrambled data</li><li>Nothing is stored: no history, no cloud copy, no drafts</li>
      <li>Messages vanish when this tab closes, or earlier with the ⏱ timer</li><li>No forwarding; the screen blurs when you switch apps</li></ul></div>`;
    list.innerHTML = intro + (s ? s.msgs.map(msgHTML).join('') : '');
    if (near) scroller.scrollTop = scroller.scrollHeight;
    if (s && s.status === 'active' && !document.hidden && document.hasFocus()) markSeen(s);
  }

  const offChange = onSecretChange((cid) => { if (cid === id) render(); });
  const onTick = (e) => {
    if (e.detail !== id) return;
    const s = sess();
    if (!s) return;
    for (const m of s.msgs) {
      if (!m.expiresAt) continue;
      const el = $(`[data-smid="${CSS.escape(m.mid)}"] .burn`, list);
      if (el) { const left = Math.max(0, Math.ceil((m.expiresAt - Date.now()) / 1000)); el.lastChild.textContent = `${left}s`; el.classList.toggle('soon', left <= 5); }
    }
  };
  bus.addEventListener('tick', onTick);

  // Privacy veil when the app loses focus (best a web page can do: screenshots cannot be blocked).
  const veil = () => root.classList.add('veil');
  const unveil = () => { root.classList.remove('veil'); const s = sess(); if (s?.status === 'active') markSeen(s); };
  const onVis = () => (document.hidden ? veil() : null);
  window.addEventListener('blur', veil);
  document.addEventListener('visibilitychange', onVis);
  $('.veil-cover', root).onclick = unveil;
  window.addEventListener('focus', unveil);

  $('.attach input', form).onchange = (e) => {
    file = e.target.files[0] || null;
    e.target.value = '';
    if (file && file.size > MAX_FILE) { toast('Files in secret chats can be up to 5 MB.', 'error'); file = null; }
    $('.cmp-files', root).innerHTML = file ? `<span class="pick">${file.type.startsWith('image/') ? '🖼️' : '📎'} ${esc(file.name)} <small>${fmtSize(file.size)}</small><button type="button" data-rm>✕</button></span>` : '';
  };
  $('.cmp-files', root).onclick = (e) => { if (e.target.closest('[data-rm]')) { file = null; $('.cmp-files', root).innerHTML = ''; } };
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); form.requestSubmit(); }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text && !file) return;
    const f = file;
    ta.value = ''; fit(); file = null; $('.cmp-files', root).innerHTML = '';
    scroller.scrollTop = scroller.scrollHeight;
    await sendSecret(id, text, f);
    scroller.scrollTop = scroller.scrollHeight;
  };

  $('[data-ttl]', root).onclick = (e) => {
    const s = sess();
    if (!s) return;
    openMenu(e.currentTarget, TTLS.map(([v, l]) => ({ label: `${v === s.ttl ? '✓ ' : ''}${v ? `Self-destruct after ${l}` : 'Timer off'}`, icon: 'timer', onClick: () => setTtl(s, v) })));
  };
  $('[data-fp]', root).onclick = () => {
    const s = sess();
    if (!s?.fp) return;
    openModal({
      title: 'Encryption key',
      body: `<div class="fp-box">${fingerprintHTML(s.fp)}<p class="muted small">If this picture and code look the same on <b>${esc(s.peer.displayName)}</b>'s screen, the chat is end-to-end encrypted and no one (not even the server) can read it.</p>
        <p class="muted small mono">ECDH P-256 → HKDF-SHA-256 → AES-256-GCM · keys never leave this tab</p></div>`,
    });
  };
  $('[data-more]', root).onclick = (e) => {
    const s = sess();
    const p = peer();
    openMenu(e.currentTarget, [
      p ? { label: 'View profile', icon: 'user', onClick: () => { location.hash = `#/u/${p.username}`; } } : null,
      s?.status === 'active' ? { label: 'Clear messages on this device', icon: 'trash', onClick: () => { s.msgs.forEach((m) => m.file?.url && URL.revokeObjectURL(m.file.url)); s.msgs = []; emit(id); } } : null,
      { label: 'End secret chat', icon: 'close', danger: true, onClick: async () => {
        if (!(await confirmBox('End this secret chat for both of you? All its messages disappear.', { danger: true, okText: 'End chat' }))) return;
        await endSecret(id);
        location.hash = '#/private';
      } },
    ]);
  };
  list.addEventListener('click', (e) => {
    const el = e.target.closest('[data-smid]');
    if (!el) return;
    const s = sess();
    const m = s?.msgs.find((x) => x.mid === el.dataset.smid);
    if (!m) return;
    if (e.target.closest('[data-simg]')) { openLightbox([{ url: m.file.url, name: m.file.name }], 0, { noDownload: true }); return; }
    if (e.target.closest('a')) return;
    openMenu({ x: e.clientX, y: e.clientY }, [
      m.text ? { label: 'Copy text', icon: 'copy', onClick: () => copyText(m.text) } : null,
      { label: m.mine ? 'Delete for both' : 'Delete for both of us', icon: 'trash', danger: true, onClick: () => deleteForBoth(s, m) },
    ]);
  });

  render();
  if (!isMobile()) setTimeout(() => ta.focus(), 100);
  if (s0) loop();
  return () => {
    offChange();
    bus.removeEventListener('tick', onTick);
    window.removeEventListener('blur', veil);
    window.removeEventListener('focus', unveil);
    document.removeEventListener('visibilitychange', onVis);
  };
}

export const hasLocal = (id) => sessions.has(id);
