// Group chat ("The Lobby"), private direct messages and Saved Messages.
import { api, upload } from './api.js';
import { state } from './store.js';
import {
  $, $$, esc, md, plain, icon, avatar, roleBadge, groupBadge, clock, dayLabel, timeAgo, fmtSize, FILE_ICON, toast, errToast,
  openMenu, openLightbox, confirmBox, copyText, autosize, lastSeenText, openModal, debounce, isMobile,
} from './ui.js';
import { reactsHTML, EMOJIS } from './reactions.js';
import { openWallpaperPicker } from './wallpaper.js';
import { local } from './ui.js';
import {
  startSecretChat, acceptSecret, declineSecret, endSecret, listSecret, renderSecretChat, onSecretChange, secretSupported, hasLocal,
} from './secret.js';

const POLL_MS = 2500;

// ---------------------------------------------------------------- chat component
function mountChat(host, chatId, { onBack, onActivity } = {}) {
  const st = { msgs: new Map(), order: [], firstId: null, lastId: 0, since: 0, more: false, replyTo: null, editing: null, files: [], peer: null, timer: null, alive: true, sending: false, pinned: null, typing: [], peerRead: 0 };
  const isGroup = chatId === 'group';
  const isSaved = chatId === 'saved';
  host.innerHTML = `<div class="chat">
    <header class="chat-head glass">
      ${onBack ? `<button class="icon-btn back" aria-label="Back">${icon('back')}</button>` : ''}
      <div class="ch-av"></div>
      <div class="ch-title"><b></b><small></small></div>
      ${!isGroup && !isSaved ? `<button class="icon-btn" data-secret title="Start a secret chat (end-to-end encrypted, nothing saved)">${icon('lock')}</button>` : ''}
      ${isGroup ? `<button class="icon-btn console-btn" data-console hidden title="Admin console (only admins see it)" aria-pressed="false">${icon('terminal')}</button>` : ''}
      <button class="icon-btn" data-wp title="Wallpaper">${icon('wallpaper')}</button>
    </header>
    <button class="pin-bar glass" hidden></button>
    <div class="chat-scroll">
      <div class="older" hidden><button class="btn ghost sm">Load older messages</button></div>
      <div class="msgs"><div class="loading-row"><span class="spin"></span></div></div>
    </div>
    <button class="jump" hidden aria-label="Scroll to newest">${icon('back', 20)}<span></span></button>
    <div class="composer-wrap glass">
      <div class="cmp-bar" hidden></div>
      <div class="cmp-files"></div>
      <div class="progress" hidden><i></i></div>
      <div class="cmp-blocked" hidden>This user doesn't accept new private messages.</div>
      <div class="cmd-menu glass" hidden role="listbox" aria-label="Admin commands"></div>
      <div class="cmp-slow" hidden></div>
      <form class="cmp">
        <label class="icon-btn attach" title="Attach files">${icon('attach')}<input type="file" multiple hidden></label>
        <span class="term-prompt" aria-hidden="true"></span>
        <textarea rows="1" maxlength="4000" placeholder="${isSaved ? 'Save a note, link or file…' : 'Message'}"></textarea>
        <button class="icon-btn send" type="submit" aria-label="Send">${icon('send')}</button>
      </form>
    </div>
  </div>`;
  const root = $('.chat', host);
  const scroller = $('.chat-scroll', root);
  const list = $('.msgs', root);
  const form = $('.cmp', root);
  const ta = $('textarea', form);
  const fit = autosize(ta, 160);
  const jump = $('.jump', root);
  let unseenBelow = 0;

  if (onBack) $('.back', root).onclick = onBack;
  $('[data-wp]', root).onclick = () => openWallpaperPicker(isGroup ? 'group' : 'private');
  const secretBtn = $('[data-secret]', root);
  if (secretBtn) secretBtn.onclick = () => { if (st.peer) startSecretChat(st.peer); };

  // Pinned message bar
  const pinBar = $('.pin-bar', root);
  function showPin() {
    pinBar.hidden = !st.pinned;
    if (!st.pinned) return;
    pinBar.innerHTML = `${icon('pin', 18)}<span><b>Pinned message</b><small>${esc(plain(st.pinned.body) || (st.pinned.hasFile ? '📎 Attachment' : ''))}</small></span>`;
  }
  pinBar.onclick = () => { if (st.pinned) navigateToMessage(st.pinned.id); };
  async function setPin(messageId) {
    try { const r = await api(`/api/chats/${chatId}/pin`, { method: 'POST', body: { messageId } }); st.pinned = r.pinned; showPin(); toast(messageId ? 'Pinned 📌' : 'Unpinned'); } catch (e) { errToast(e); }
  }

  function header() {
    const av = $('.ch-av', root);
    const title = $('.ch-title b', root);
    const sub = $('.ch-title small', root);
    if (isGroup) {
      av.innerHTML = '<span class="av group-av" style="--s:42px">🛰️</span>';
      title.textContent = 'The Lobby';
      if (st.typing.length) sub.innerHTML = typingText();
      else if (st.membersText) sub.textContent = st.membersText;
      else api('/api/chats').then((c) => { st.membersText = `${c.group.members} member${c.group.members === 1 ? '' : 's'} · everyone is here`; if (!st.typing.length) sub.textContent = st.membersText; }).catch(() => {});
    } else if (isSaved) {
      av.innerHTML = `<span class="av saved-av" style="--s:42px">${icon('bookmark', 22)}</span>`;
      title.textContent = 'Saved Messages';
      sub.textContent = 'Private space — only you can see this';
    } else if (st.peer) {
      av.innerHTML = `<a href="#/u/${esc(st.peer.username)}">${avatar(st.peer, 42)}</a>`;
      title.innerHTML = `<a href="#/u/${esc(st.peer.username)}">${esc(st.peer.displayName)}</a>${roleBadge(st.peer)}`;
      if (st.typing.length) sub.innerHTML = typingText();
      else sub.textContent = st.peer.online === null ? `@${st.peer.username}` : `${lastSeenText(st.peer)} · @${st.peer.username}`;
      const blocked = !st.peer.acceptsDm && !st.order.length;
      $('.cmp-blocked', root).hidden = !blocked;
      form.hidden = blocked;
    }
  }

  function typingText() {
    const who = isGroup ? `${esc(st.typing.slice(0, 2).join(', '))}${st.typing.length > 2 ? ' and others' : ''} ${st.typing.length > 1 ? 'are' : 'is'} typing` : 'typing';
    return `<span class="typing">${who}<i></i><i></i><i></i></span>`;
  }

  // ---------- rendering
  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
  const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; };

  // Highlight after jumping to a message. Kept in state so a re-render (new messages arriving) doesn't cut it short:
  // the animation continues where it was (negative delay).
  const FLASH_MS = 3500;
  const flashAttr = (id) => {
    if (st.flash?.id !== id) return '';
    const elapsed = Date.now() - st.flash.at;
    return elapsed < FLASH_MS ? ` style="--flash-delay:-${elapsed}ms"` : '';
  };
  const flashClass = (id) => (st.flash?.id === id && Date.now() - st.flash.at < FLASH_MS ? ' flash' : '');

  function msgHTML(m, prev, next) {
    const sameRun = (a, b) => a && b && a.author.id === b.author.id && Math.abs(a.createdAt - b.createdAt) < 5 * 60_000
      && new Date(a.createdAt).toDateString() === new Date(b.createdAt).toDateString();
    const first = !sameRun(prev, m);
    const last = !sameRun(m, next);
    const showAuthor = isGroup && !m.mine;
    const imgs = m.files.filter((f) => f.kind === 'image');
    const others = m.files.filter((f) => f.kind !== 'image');
    const onlyEmoji = !m.files.length && /^(\p{Extended_Pictographic}|‍|️|\s){1,8}$/u.test(m.body) && m.body.trim().length <= 16;
    // Admin console: commands and the bot's private answers look like a Linux terminal.
    if (isGroup && ((m.visibleTo === 'staff' && m.body.startsWith('/')) || (m.author.bot && m.visibleTo === 'me'))) {
      const isCmd = !m.author.bot;
      return `<div class="msg term-msg ${isCmd ? 'term-cmd' : 'term-out'} ${m.mine ? 'out' : 'in'}${flashClass(m.id)}" data-mid="${m.id}"${flashAttr(m.id)}><div class="m-col">
        <div class="bubble term">
          ${isCmd ? `<div class="term-bar"><i></i><i></i><i></i><span>nexus — admin console</span><em>🛡️ admins only</em></div>` : ''}
          <div class="term-body">${isCmd
            ? `<span class="term-user">${esc(m.author.username)}@nexus</span>:<span class="term-path">~</span>$ <span class="term-cmdtext">${esc(m.body)}</span>`
            : `<div class="term-res md">${md(m.body)}</div><div class="term-meta">nexus-bot · only you can see this · ${clock(m.createdAt)}</div>`}</div>
        </div></div></div>`;
    }
    const visTag = m.visibleTo === 'staff' ? '<span class="vis-tag staff" title="Only the owner and admins can see this">🛡️ admins only</span>'
      : m.visibleTo === 'me' ? '<span class="vis-tag me" title="Nobody else can see this">👁️ only you</span>' : '';
    return `<div class="msg ${m.mine ? 'out' : 'in'} ${first ? 'first' : ''} ${last ? 'last' : ''} ${m.author.bot ? 'from-bot' : ''} ${m.visibleTo ? 'vis-' + m.visibleTo : ''}${flashClass(m.id)}" data-mid="${m.id}"${flashAttr(m.id)}>
      ${showAuthor ? `<div class="m-av">${last ? `<a href="#/u/${esc(m.author.username)}">${avatar(m.author, 34)}</a>` : ''}</div>` : ''}
      <div class="m-col">
        <div class="bubble ${onlyEmoji ? 'emoji-only' : ''} ${imgs.length && !m.body && !others.length ? 'media-only' : ''}">
          ${showAuthor && first ? `<a class="m-name" href="#/u/${esc(m.author.username)}" style="--h:${hue(m.author.seed)}">${esc(m.author.displayName)}</a><span class="m-user">@${esc(m.author.username)}</span>${isGroup ? groupBadge(m.author) : roleBadge(m.author)}` : ''}
          ${visTag}
          ${m.replyTo ? `<button class="m-reply ${m.replyTo.deleted ? 'gone' : ''}" data-jump="${m.replyTo.id}"><b>${esc(m.replyTo.author)}</b><span>${m.replyTo.deleted ? '🚫 This message was deleted' : esc(plain(m.replyTo.body) || '📎 Attachment')}</span></button>` : ''}
          ${imgs.length ? `<div class="m-imgs n${Math.min(imgs.length, 4)}">${imgs.map((f, i) => `<button class="m-img" data-img="${i}"><img src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy" decoding="async"></button>`).join('')}</div>` : ''}
          ${others.map((f) => `<a class="m-file" href="${esc(f.url)}${f.kind === 'pdf' ? '' : '?download'}" ${f.kind === 'pdf' ? 'target="_blank" rel="noopener"' : 'download'}>
              <span class="f-ic k-${f.kind}">${FILE_ICON[f.kind] || '📎'}</span><span><b>${esc(f.name)}</b><small>${fmtSize(f.size)}</small></span></a>`).join('')}
          ${m.body ? `<div class="m-text md">${md(m.body)}</div>` : ''}
          <span class="m-time"><span class="tech-only">#${m.id} · </span>${st.pinned?.id === m.id ? '📌 ' : ''}${m.editedAt ? 'edited ' : ''}<span title="${esc(new Date(m.createdAt).toLocaleString())}">${clock(m.createdAt)}</span>${m.mine && !isSaved ? (!isGroup && m.id <= st.peerRead ? '<b class="ticks read" title="Read">✓✓</b>' : '<b class="ticks" title="Sent">✓</b>') : ''}</span>
        </div>
        ${m.reactions.length ? reactsHTML('msg', m.id, m.reactions, { add: false }) : ''}
      </div>
    </div>`;
  }

  function render({ keepBottom = nearBottom(), anchorOld = null } = {}) {
    if (!st.order.length) {
      list.innerHTML = `<div class="chat-empty glass">${isSaved ? '🔖 Save notes, links and files here. Only you can see them.'
        : isGroup ? '🛰️ Welcome to The Lobby! Say hi to everyone.' : '👋 Say hi! Messages here are private between you two.'}</div>`;
      return;
    }
    let out = '';
    let lastDay = '';
    st.order.forEach((id, i) => {
      const m = st.msgs.get(id);
      const d = new Date(m.createdAt).toDateString();
      if (d !== lastDay) { out += `${lastDay ? '</section>' : ''}<section class="day-group"><div class="day-sep"><span>${dayLabel(m.createdAt)}</span></div>`; lastDay = d; }
      out += msgHTML(m, st.msgs.get(st.order[i - 1]), st.msgs.get(st.order[i + 1]));
    });
    if (lastDay) out += '</section>';
    const oldH = scroller.scrollHeight;
    const oldTop = scroller.scrollTop;
    list.innerHTML = out;
    if (anchorOld) scroller.scrollTop = scroller.scrollHeight - oldH + oldTop;
    else if (keepBottom) toBottom();
    $('.older', root).hidden = !st.more;
  }
  const hue = (seed) => { let h = 0; for (const c of String(seed || 'x')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

  function add(msgs) {
    for (const m of msgs) {
      if (!st.msgs.has(m.id)) st.order.push(m.id);
      st.msgs.set(m.id, m);
    }
    st.order.sort((a, b) => a - b);
    if (st.order.length) { st.firstId = st.order[0]; st.lastId = Math.max(st.lastId, st.order[st.order.length - 1]); }
  }

  let readT;
  function markRead() {
    clearTimeout(readT);
    readT = setTimeout(() => {
      if (document.hidden || !st.lastId) return;
      api(`/api/chats/${chatId}/read`, { method: 'POST', body: { lastId: st.lastId } }).then(() => onActivity?.()).catch(() => {});
    }, 400);
  }

  // ---------- loading
  async function first() {
    try {
      const d = await api(`/api/chats/${chatId}/messages`);
      if (!st.alive) return;
      st.peer = d.peer;
      st.since = d.serverTime;
      st.more = d.more;
      st.pinned = d.pinned;
      st.peerRead = d.peerRead || 0;
      st.typing = d.typing || [];
      st.group = d.group || null;
      groupState();
      showPin();
      add(d.messages);
      header();
      render({ keepBottom: true });
      markRead();
      requestAnimationFrame(toBottom);
    } catch (e) {
      list.innerHTML = `<div class="chat-empty glass">${esc(e.message)}</div>`;
    }
    schedule();
  }
  async function poll() {
    if (!st.alive) return;
    if (document.hidden) { schedule(); return; }
    try {
      const d = await api(`/api/chats/${chatId}/messages?after=${st.lastId || 0}&since=${st.since}`);
      if (!st.alive) return;
      st.since = d.serverTime;
      if (d.peer) st.peer = d.peer;
      const typingChanged = (d.typing || []).join() !== st.typing.join();
      st.typing = d.typing || [];
      if (d.peer || typingChanged) header();
      if ((d.pinned?.id || 0) !== (st.pinned?.id || 0)) { st.pinned = d.pinned; showPin(); }
      if (d.group && JSON.stringify(d.group) !== JSON.stringify(st.group)) { st.group = d.group; groupState(); }
      const fresh = d.messages.filter((m) => !st.msgs.has(m.id));
      let dirty = fresh.length > 0;
      if ((d.peerRead || 0) !== st.peerRead) { st.peerRead = d.peerRead || 0; dirty = true; }
      for (const m of d.changed) if (st.msgs.has(m.id)) { st.msgs.set(m.id, m); dirty = true; }
      for (const id of d.deleted) if (st.msgs.has(id)) { st.msgs.delete(id); st.order = st.order.filter((x) => x !== id); dirty = true; }
      if (dirty) {
        const wasBottom = nearBottom();
        add(fresh);
        render({ keepBottom: wasBottom });
        const fromOthers = fresh.filter((m) => !m.mine).length;
        if (!wasBottom && fromOthers) { unseenBelow += fromOthers; showJump(); }
        if (fromOthers) markRead();
      }
    } catch { /* offline: try again next tick */ }
    schedule();
  }
  function schedule() { clearTimeout(st.timer); if (st.alive) st.timer = setTimeout(poll, POLL_MS); }
  async function older() {
    try {
      const d = await api(`/api/chats/${chatId}/messages?before=${st.firstId}`);
      st.more = d.more;
      add(d.messages);
      render({ keepBottom: false, anchorOld: true });
    } catch (e) { errToast(e); }
  }
  $('.older button', root).onclick = older;

  // ---------- jump to a message (quoted reply, pinned message, ...) by its id
  // Loads older history down to the message if needed (continuous, no gaps), waits until it is rendered,
  // scrolls it into the visible part of the chat (below the header / pinned bar, above the composer) and highlights it.
  let navSeq = 0;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  async function navigateToMessage(id) {
    id = Number(id);
    if (!id) return;
    const seq = ++navSeq; // a newer jump cancels an older one still loading
    if (!st.msgs.has(id)) {
      if (st.firstId && id >= st.firstId) { toast('That message was deleted or is no longer available.'); return; }
      scroller.dataset.loading = '1'; // stop the scroll-to-top loader from racing with us
      const tId = setTimeout(() => toast('Loading older messages…'), 400);
      try {
        for (let guard = 0; guard < 50 && !st.msgs.has(id); guard++) {
          const d = await api(`/api/chats/${chatId}/messages?before=${st.firstId || 2147483647}&to=${id}`);
          if (seq !== navSeq || !st.alive) return;
          if (d.missing) { toast('That message was deleted or is no longer available.'); return; }
          st.more = d.more;
          if (!d.messages.length) break;
          add(d.messages);
        }
        render({ keepBottom: false, anchorOld: true });
      } catch (e) { errToast(e); return; } finally { clearTimeout(tId); delete scroller.dataset.loading; }
      if (!st.msgs.has(id)) { toast('That message was deleted or is no longer available.'); return; }
    }
    await frame(); await frame(); // rendered + laid out
    if (seq !== navSeq) return;
    const el = $(`.msg[data-mid="${id}"]`, list);
    if (!el) { toast('That message is not available.'); return; }
    st.flash = { id, at: Date.now() };
    el.classList.remove('flash'); void el.offsetWidth; el.style.removeProperty('--flash-delay'); el.classList.add('flash');
    const place = (behavior) => {
      // Visible area of the chat = scroller minus anything overlapping it (header, pinned bar, composer, phone bars).
      const sr = scroller.getBoundingClientRect();
      let top = sr.top; let bottom = sr.bottom;
      for (const o of $$('.chat-head, .pin-bar:not([hidden]), .composer-wrap', root)) {
        const r = o.getBoundingClientRect();
        if (!r.height) continue;
        if (r.bottom > top && r.top <= top + 1) top = Math.max(top, r.bottom);
        if (r.top < bottom && r.bottom >= bottom - 1) bottom = Math.min(bottom, r.top);
      }
      const r = el.getBoundingClientRect();
      const room = bottom - top;
      const delta = r.height > room - 24 ? r.top - top - 12 : (r.top + r.height / 2) - (top + room / 2);
      scroller.scrollTo({ top: scroller.scrollTop + delta, behavior });
    };
    place('smooth');
    // Images above it may still be loading and push it down: settle once more.
    setTimeout(() => { if (seq === navSeq && el.isConnected) place('smooth'); }, 450);
    setTimeout(() => { if (st.flash?.id === id) { st.flash = null; $(`.msg[data-mid="${id}"]`, list)?.classList.remove('flash'); } }, FLASH_MS + 50);
  }
  scroller.addEventListener('scroll', () => {
    if (nearBottom()) { unseenBelow = 0; jump.hidden = true; } else if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 500) showJump();
    if (scroller.scrollTop < 40 && st.more && !scroller.dataset.loading) {
      scroller.dataset.loading = '1';
      older().finally(() => { delete scroller.dataset.loading; });
    }
  }, { passive: true });
  function showJump() { jump.hidden = false; $('span', jump).textContent = unseenBelow ? String(unseenBelow) : ''; }
  jump.onclick = () => { scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }); unseenBelow = 0; jump.hidden = true; };

  // ---------- composer
  const bar = $('.cmp-bar', root);
  function setBar() {
    if (st.editing) {
      bar.hidden = false;
      bar.innerHTML = `${icon('edit', 18)}<div><b>Editing message</b><span>${esc(plain(st.msgs.get(st.editing)?.body || ''))}</span></div><button class="icon-btn" type="button">${icon('close', 18)}</button>`;
    } else if (st.replyTo) {
      const m = st.msgs.get(st.replyTo);
      bar.hidden = false;
      bar.innerHTML = `${icon('reply', 18)}<div><b>Reply to ${esc(m?.author.displayName || '')}</b><span>${esc(plain(m?.body || '') || '📎 Attachment')}</span></div><button class="icon-btn" type="button">${icon('close', 18)}</button>`;
    } else bar.hidden = true;
    const x = $('button', bar);
    if (x) x.onclick = () => { if (st.editing) { ta.value = ''; fit(); } st.editing = null; st.replyTo = null; setBar(); };
  }
  const filesBox = $('.cmp-files', root);
  function showFiles() {
    filesBox.innerHTML = st.files.map((f, i) => `<span class="pick">${f.type.startsWith('image/') ? '🖼️' : '📎'} ${esc(f.name)} <small>${fmtSize(f.size)}</small><button type="button" data-rm="${i}" aria-label="Remove">✕</button></span>`).join('');
  }
  filesBox.onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { st.files.splice(Number(b.dataset.rm), 1); showFiles(); } };
  $('.attach input', form).onchange = (e) => { st.files = [...st.files, ...e.target.files].slice(0, 10); e.target.value = ''; showFiles(); };
  ta.addEventListener('paste', (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (imgs.length) { e.preventDefault(); st.files = [...st.files, ...imgs].slice(0, 10); showFiles(); }
  });
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); root.classList.add('drop'); } });
  root.addEventListener('dragleave', (e) => { if (e.target === root || !root.contains(e.relatedTarget)) root.classList.remove('drop'); });
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drop'); st.files = [...st.files, ...e.dataTransfer.files].slice(0, 10); showFiles(); });
  // Drafts survive switching chats or closing the app (this device only).
  const draftKey = `draft:${chatId}`;
  ta.value = local.get(draftKey, '');
  fit();
  let lastTyping = 0;
  ta.addEventListener('input', () => {
    if (!st.editing) local.set(draftKey, ta.value);
    // No "typing…" for admin commands, so members can't tell an admin is using the bot.
    if (!isSaved && ta.value && !(isGroup && st.group?.staff && ta.value.startsWith('/')) && Date.now() - lastTyping > 3000) {
      lastTyping = Date.now();
      api(`/api/chats/${chatId}/typing`, { method: 'POST' }).catch(() => {});
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); form.requestSubmit(); }
    if (e.key === 'ArrowUp' && !ta.value) {
      const mine = [...st.order].reverse().map((id) => st.msgs.get(id)).find((m) => m.mine && m.body);
      if (mine) { e.preventDefault(); startEdit(mine.id); }
    }
    if (e.key === 'Escape' && (st.editing || st.replyTo)) { st.editing = null; st.replyTo = null; ta.value = ''; fit(); setBar(); }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (st.sending) return;
    let body = ta.value.trim();
    if (!body && !st.files.length) return;
    if (isGroup && st.console && st.group?.staff && body && !body.startsWith('/') && !st.editing) body = `/${body}`;
    st.sending = true;
    try {
      if (st.editing) {
        const { message } = await api(`/api/messages/${st.editing}`, { method: 'PATCH', body: { body } });
        st.msgs.set(message.id, message);
        st.editing = null;
      } else {
        const fd = new FormData();
        fd.append('body', body);
        if (st.replyTo) fd.append('replyTo', String(st.replyTo));
        for (const f of st.files) fd.append('files', f);
        const prog = $('.progress', root);
        if (st.files.length) prog.hidden = false;
        const { message, command } = await upload(`/api/chats/${chatId}/messages`, fd, (p) => { $('i', prog).style.width = `${Math.round(p * 100)}%`; });
        prog.hidden = true;
        add([message]);
        if (command) setTimeout(poll, 150); // the bot has already answered: fetch it now
        else if (isGroup && st.group?.slowmode && !st.group.staff) { st.group.nextAt = Date.now() + st.group.slowmode * 1000; groupState(); }
        st.replyTo = null;
        st.files = [];
        showFiles();
      }
      ta.value = '';
      termMode();
      localStorage.removeItem(`nn:${draftKey}`);
      lastTyping = 0;
      fit();
      setBar();
      render({ keepBottom: true });
      header();
      onActivity?.();
    } catch (err) { errToast(err); $('.progress', root).hidden = true; } finally { st.sending = false; }
  };

  // ---------- group: who may write, slow mode, admin "/" command menu
  const slowEl = $('.cmp-slow', root);
  let slowT;
  function groupState() {
    if (!isGroup || !st.group) return;
    const g = st.group;
    const blockedEl = $('.cmp-blocked', root);
    // The owner is never limited; admins only by a mute/ban from the owner; members by everything.
    const reason = g.role === 'owner' ? '' : g.banned ? '⛔ You are banned from writing in this group.'
      : g.mutedUntil > Date.now() ? `🔇 You are muted until ${new Date(g.mutedUntil).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`
        : g.locked && !g.staff ? '🔒 The group is locked. Only admins can write right now.' : '';
    termMode();
    const attach = $('.attach', form);
    if (attach) attach.hidden = !!(g.noMedia && !g.staff);
    blockedEl.textContent = reason;
    blockedEl.hidden = !reason;
    form.hidden = !!reason;
    clearTimeout(slowT);
    const tick = () => {
      const left = Math.ceil(((g.nextAt || 0) - Date.now()) / 1000);
      if (!g.staff && g.slowmode && !reason) {
        slowEl.hidden = false;
        slowEl.textContent = left > 0 ? `🐢 Slow mode: you can write again in ${left} s` : `🐢 Slow mode: one message every ${g.slowmode} s`;
        if (left > 0) slowT = setTimeout(tick, 1000);
      } else if (g.staff && (g.locked || g.slowmode)) {
        slowEl.hidden = false;
        slowEl.textContent = [g.locked ? '🔒 Locked for members' : '', g.slowmode ? `🐢 Slow mode ${g.slowmode} s` : ''].filter(Boolean).join(' · ') + ' (admins are not limited)';
      } else slowEl.hidden = true;
    };
    tick();
  }

  // Console mode: the message box becomes a terminal prompt "username@nexus:~$" (admins only).
  const consoleBtn = $('[data-console]', root);
  const promptEl = $('.term-prompt', form);
  st.console = isGroup && local.get('console:group', false);
  function termMode() {
    const on = isGroup && !!st.group?.staff && (st.console || ta.value.startsWith('/'));
    form.classList.toggle('term-mode', on);
    promptEl.textContent = on ? `${state.me.username}@nexus:~$` : '';
    ta.placeholder = on ? (st.console ? 'mute @user 10m · ban @user · help' : '') : (isSaved ? 'Save a note, link or file…' : 'Message');
    if (consoleBtn) { consoleBtn.hidden = !st.group?.staff; consoleBtn.classList.toggle('on', !!st.console); consoleBtn.setAttribute('aria-pressed', String(!!st.console)); }
  }
  if (consoleBtn) {
    consoleBtn.onclick = () => {
      st.console = !st.console;
      local.set('console:group', st.console);
      termMode();
      ta.focus();
      toast(st.console ? 'Admin console on: type commands without "/"' : 'Admin console off');
    };
  }
  ta.addEventListener('input', termMode);

  const cmdMenu = $('.cmd-menu', root);
  let commands = null;
  let cmdSel = 0;
  let cmdList = [];
  async function loadCommands() {
    if (commands || !st.group?.staff) return commands;
    try { ({ commands } = await api('/api/group/commands')); } catch { commands = []; }
    return commands;
  }
  function hideCmds() { cmdMenu.hidden = true; cmdList = []; }
  function drawCmds() {
    cmdMenu.innerHTML = `<div class="cmd-head">🛡️ Admin commands · only admins see this</div>${cmdList.map((c, i) => `<button type="button" class="cmd ${i === cmdSel ? 'on' : ''}" data-i="${i}" role="option">
      <b>/${esc(c.cmd)}</b>${c.args ? `<i>${esc(c.args)}</i>` : ''}<span>${esc(c.desc)}</span></button>`).join('')}`;
    cmdMenu.hidden = !cmdList.length;
    $('.cmd.on', cmdMenu)?.scrollIntoView({ block: 'nearest' });
  }
  async function updateCmds() {
    const v = ta.value;
    if (!isGroup || !st.group?.staff || !(/^\/\w*$/.test(v) || (st.console && /^\w+$/.test(v)))) { hideCmds(); return; }
    const all = await loadCommands();
    const q = v.replace(/^\//, '').toLowerCase();
    // All matches; while typing, the closest (shortest) command comes first, e.g. "/mu" picks /mute before /mutelist.
    cmdList = (all || []).filter((c) => c.cmd.startsWith(q));
    if (q) cmdList.sort((x, y) => x.cmd.length - y.cmd.length);
    cmdSel = Math.min(cmdSel, Math.max(0, cmdList.length - 1));
    drawCmds();
  }
  function pickCmd(c) {
    ta.value = `/${c.cmd}${c.args ? ' ' : ''}`;
    hideCmds();
    fit();
    ta.focus();
    if (!c.args) form.requestSubmit();
  }
  cmdMenu.addEventListener('pointerdown', (e) => e.preventDefault());
  cmdMenu.onclick = (e) => { const b = e.target.closest('.cmd'); if (b) pickCmd(cmdList[Number(b.dataset.i)]); };
  ta.addEventListener('input', updateCmds);
  ta.addEventListener('keydown', (e) => {
    if (cmdMenu.hidden || !cmdList.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); cmdSel = (cmdSel + (e.key === 'ArrowDown' ? 1 : cmdList.length - 1)) % cmdList.length; drawCmds(); }
    else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); e.stopImmediatePropagation(); pickCmd(cmdList[cmdSel]); }
    else if (e.key === 'Escape') { e.stopImmediatePropagation(); hideCmds(); }
  }, true);
  ta.addEventListener('blur', () => setTimeout(hideCmds, 150));

  function startEdit(id) {
    const m = st.msgs.get(id);
    st.editing = id;
    st.replyTo = null;
    ta.value = m.body;
    fit();
    setBar();
    ta.focus();
  }

  async function react(id, emoji) {
    try {
      const { reactions } = await api('/api/react', { method: 'POST', body: { type: 'msg', id, emoji } });
      const m = st.msgs.get(id);
      if (m) { m.reactions = reactions; render({ keepBottom: nearBottom() }); }
    } catch (e) { errToast(e); }
  }

  // ---------- message interactions
  list.addEventListener('click', (e) => {
    const msgEl = e.target.closest('.msg');
    if (!msgEl) return;
    const id = Number(msgEl.dataset.mid);
    const m = st.msgs.get(id);
    if (!m) return;
    const chip = e.target.closest('.react');
    if (chip) { react(id, chip.dataset.emoji); return; }
    const img = e.target.closest('[data-img]');
    if (img) { openLightbox(m.files.filter((f) => f.kind === 'image'), Number(img.dataset.img)); return; }
    const j = e.target.closest('[data-jump]');
    if (j) {
      navigateToMessage(Number(j.dataset.jump));
      return;
    }
    if (e.target.closest('a, .m-file')) return;
    if (!e.target.closest('.bubble')) return;
    const authorStaff = ['owner', 'admin'].includes(m.author?.groupRole);
    const canDelete = m.mine || (isGroup && !!st.group?.staff && (!authorStaff || st.group.role === 'owner'));
    const menu = openMenu({ x: e.clientX, y: e.clientY }, [
      { label: 'Reply', icon: 'reply', onClick: () => { st.replyTo = id; st.editing = null; setBar(); ta.focus(); } },
      m.body ? { label: 'Copy text', icon: 'copy', onClick: () => copyText(m.body) } : null,
      m.mine && (m.body || !m.files.length) ? { label: 'Edit', icon: 'edit', onClick: () => startEdit(id) } : null,
      (!isGroup || st.group?.staff) && !m.visibleTo ? { label: st.pinned?.id === id ? 'Unpin' : 'Pin message', icon: 'pin', onClick: () => setPin(st.pinned?.id === id ? null : id) } : null,
      !isSaved ? { label: 'Save to Saved Messages', icon: 'bookmark', onClick: async () => {
        if (!m.body) { toast('Only text can be forwarded to Saved for now', 'error'); return; }
        try {
          const fd = new FormData();
          fd.append('body', `${m.body}\n\n— ${m.author.displayName}, ${timeAgo(m.createdAt)}`);
          await upload('/api/chats/saved/messages', fd);
          toast('Saved 🔖');
        } catch (err) { errToast(err); }
      } } : null,
      canDelete ? { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmBox(isSaved || m.mine ? 'Delete this message for everyone?' : 'Delete this message from the group?', { danger: true, okText: 'Delete' }))) return;
        try {
          await api(`/api/messages/${id}`, { method: 'DELETE' });
          st.msgs.delete(id); st.order = st.order.filter((x) => x !== id); render({ keepBottom: false });
        } catch (err) { errToast(err); }
      } } : null,
    ], { top: `<div class="menu-emojis">${EMOJIS.slice(0, 8).map((x) => `<button data-e="${x}">${x}</button>`).join('')}</div>` });
    $('.menu-emojis', menu).onclick = (ev) => {
      const b = ev.target.closest('[data-e]');
      if (b) { menu.remove(); react(id, b.dataset.e); }
    };
  });

  // Swipe a bubble left to reply (phones).
  let sw = null;
  list.addEventListener('touchstart', (e) => {
    const el = e.target.closest('.msg');
    if (!el || e.touches.length !== 1) return;
    sw = { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, lock: null };
  }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    if (!sw) return;
    if (e.touches.length !== 1) { sw.el.style.transform = ''; sw.el.classList.remove('swipe-ready'); sw = null; return; } // pinch-zoom: cancel the swipe
    const dx = e.touches[0].clientX - sw.x;
    const dy = e.touches[0].clientY - sw.y;
    if (sw.lock === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) sw.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (sw.lock !== 'x') return;
    sw.dx = Math.max(-80, Math.min(0, dx));
    sw.el.style.transform = `translateX(${sw.dx}px)`;
    sw.el.classList.toggle('swipe-ready', sw.dx <= -56);
  }, { passive: true });
  list.addEventListener('touchend', () => {
    if (!sw) return;
    const { el, dx } = sw;
    sw = null;
    el.style.transform = '';
    el.classList.remove('swipe-ready');
    if (dx <= -56) {
      st.replyTo = Number(el.dataset.mid); st.editing = null; setBar(); ta.focus();
      navigator.vibrate?.(12);
    }
  });

  const onVis = () => { if (!document.hidden) { poll(); markRead(); } };
  document.addEventListener('visibilitychange', onVis);
  header();
  first();
  if (!isMobile()) setTimeout(() => ta.focus(), 100);

  return () => {
    st.alive = false;
    clearTimeout(st.timer);
    document.removeEventListener('visibilitychange', onVis);
  };
}

// ---------------------------------------------------------------- group page
export function renderGroup(el, { onActivity } = {}) {
  el.innerHTML = '<div class="chat-page single"></div>';
  return mountChat($('.chat-page', el), 'group', { onActivity });
}

// ---------------------------------------------------------------- private page
export function renderPrivate(el, sub, { onActivity } = {}) {
  el.innerHTML = `<div class="chat-page split ${sub ? 'has-chat' : ''}">
    <aside class="chat-side glass">
      <header class="side-head"><div class="ph-title">${icon('private', 24)}<div><h1>Private</h1><p>Direct, secret & saved chats</p></div></div>
        <button class="icon-btn" data-new title="New chat">${icon('plus')}</button></header>
      <div class="side-search"><div class="search-inline">${icon('search', 18)}<input type="search" placeholder="Find by @username or name" spellcheck="false" autocapitalize="off"></div></div>
      <div class="side-found" hidden></div>
      <div class="chat-items"></div>
    </aside>
    <section class="chat-main">${sub ? '' : `<div class="chat-placeholder glass">${icon('private', 44)}<p>Pick a chat or start a new one.<br><small>Type an @username above to find anyone.<br>🔒 Secret chats are end-to-end encrypted and never stored.</small></p></div>`}</section>
  </div>`;
  const items = $('.chat-items', el);
  const found = $('.side-found', el);
  let stopChat = null;
  let timer = null;
  let alive = true;
  let peerHint = null;

  async function refresh() {
    try {
      const [c, secrets] = await Promise.all([api('/api/chats'), listSecret().catch(() => [])]);
      if (!alive) return;
      const row = (id, av, name, last, unread, extra = '') => `
        <a class="chat-item ${sub === id ? 'on' : ''}" href="#/private/${id}">
          ${av}<div class="ci-main"><div class="ci-top"><b>${name}</b>${last ? `<small>${timeAgo(last.at)}</small>` : ''}</div>
          <div class="ci-bottom"><span>${last ? `${last.mine ? 'You: ' : ''}${esc(plain(last.body) || (last.hasFile ? '📎 File' : ''))}` : esc(extra)}</span>${unread ? `<i class="badge">${unread}</i>` : ''}</div></div></a>`;
      const lockAv = (peer) => `<span class="secret-av">${avatar(peer, 48)}<i>${icon('lock', 12)}</i></span>`;
      const invites = secrets.filter((x) => x.role === 'invitee' && x.status === 'pending');
      const live = secrets.filter((x) => !(x.role === 'invitee' && x.status === 'pending') && x.status !== 'ended' && x.peer);
      const ended = secrets.filter((x) => x.status === 'ended' && x.local === false && x.peer && !x.endedByMe);
      let html = invites.map((x) => `<div class="chat-item invite">${lockAv(x.peer)}<div class="ci-main"><div class="ci-top"><b class="secret-name">${esc(x.peer.displayName)}</b><small>${timeAgo(x.created)}</small></div>
          <div class="ci-bottom"><span>🔒 wants a secret chat</span></div>
          <div class="inv-actions"><button class="btn primary sm" data-accept="${esc(x.id)}">Accept</button><button class="btn ghost sm" data-decline="${esc(x.id)}">Decline</button></div></div></div>`).join('');
      html += row('saved', `<span class="av saved-av" style="--s:48px">${icon('bookmark', 24)}</span>`, 'Saved Messages', c.saved.last, 0, 'Notes to self — only you see these');
      html += live.map((x) => {
        const here = x.here && hasLocal(x.id);
        const id = `secret-${x.id}`;
        const lastTxt = !here ? 'open in another tab or device' : x.status === 'pending' ? 'waiting for them to accept…'
          : x.last ? `${x.last.mine ? 'You: ' : ''}${x.last.text ? plain(x.last.text) : '📎 File'}` : 'end-to-end encrypted';
        return `<a class="chat-item secret ${sub === id ? 'on' : ''} ${here ? '' : 'away'}" href="#/private/${id}">${lockAv(x.peer)}<div class="ci-main">
          <div class="ci-top"><b class="secret-name">${esc(x.peer.displayName)}</b>${here ? '' : `<button class="link-sm danger" data-end="${esc(x.id)}">End</button>`}</div>
          <div class="ci-bottom"><span>${esc(lastTxt)}</span>${x.unread ? `<i class="badge secret-badge">${x.unread}</i>` : ''}</div></div></a>`;
      }).join('');
      html += ended.map((x) => `<div class="chat-item secret away">${lockAv(x.peer)}<div class="ci-main"><div class="ci-top"><b class="secret-name">${esc(x.peer.displayName)}</b></div><div class="ci-bottom"><span>secret chat ended</span></div></div></div>`).join('');
      html += c.dms.length ? c.dms.map((d) => row(d.id, avatar(d.peer, 48), `${esc(d.peer.displayName)}${roleBadge(d.peer)}`, d.last, d.unread)).join('')
        : '<p class="muted small side-empty">No private chats yet. Search an @username above, tap +, or open someone\'s profile.</p>';
      items.innerHTML = html;
      if (sub?.startsWith('secret-')) peerHint = secrets.find((x) => `secret-${x.id}` === sub)?.peer || peerHint;
    } catch (e) { items.innerHTML = `<p class="muted small side-empty">${esc(e.message)}</p>`; }
  }
  function loop() { clearTimeout(timer); if (alive) timer = setTimeout(async () => { if (!document.hidden) await refresh(); loop(); }, 6000); }

  items.addEventListener('click', async (e) => {
    const acc = e.target.closest('[data-accept]');
    if (acc) {
      const x = (await listSecret()).find((y) => y.id === acc.dataset.accept);
      if (x) acceptSecret(x.id, x.peer); else { toast('That invite has expired.', 'error'); refresh(); }
      return;
    }
    const dcl = e.target.closest('[data-decline]');
    if (dcl) { await declineSecret(dcl.dataset.decline); refresh(); return; }
    const end = e.target.closest('[data-end]');
    if (end) { e.preventDefault(); await endSecret(end.dataset.end); refresh(); }
  });

  // Username lookup right in the list.
  const search = $('.side-search input', el);
  search.oninput = debounce(async () => {
    const q = search.value.trim();
    if (q.replace(/^@/, '').length < 2) { found.hidden = true; return; }
    try {
      const { users } = await api(`/api/users?q=${encodeURIComponent(q)}`);
      const list = users.filter((u) => u.id !== state.me.id).slice(0, 8);
      found.hidden = false;
      found.innerHTML = list.length ? list.map((u) => userRowHTML(u, q)).join('') : `<p class="muted small side-empty">No one called “${esc(q)}”.</p>`;
    } catch (err) { errToast(err); }
  }, 250);
  found.addEventListener('click', (e) => onUserRowClick(e, () => { search.value = ''; found.hidden = true; }));

  $('[data-new]', el).onclick = () => newChat();
  const offSecret = onSecretChange(() => refresh());
  if (sub?.startsWith('secret-')) {
    stopChat = renderSecretChat($('.chat-main', el), sub.slice(7), { onBack: isMobile() ? () => { location.hash = '#/private'; } : null, peerHint });
  } else if (sub) {
    stopChat = mountChat($('.chat-main', el), sub, {
      onBack: isMobile() ? () => { location.hash = '#/private'; } : null,
      onActivity: () => { refresh(); onActivity?.(); },
    });
  }
  refresh();
  loop();
  return () => { alive = false; clearTimeout(timer); stopChat?.(); offSecret(); };
}

function userRowHTML(u, q = '') {
  const exact = q && u.username.toLowerCase() === q.replace(/^@/, '').toLowerCase();
  return `<div class="user-row ${exact ? 'exact' : ''}">
    <a href="#/u/${esc(u.username)}">${avatar(u, 42)}</a>
    <span><b>${esc(u.displayName)}${roleBadge(u)}${exact ? ' <em class="exact-tag">exact match</em>' : ''}</b><small>@${esc(u.username)}${u.online ? ' · online' : ''}</small></span>
    <a class="icon-btn" href="#/private/dm-${u.id}" title="Message">${icon('send', 19)}</a>
    <button class="icon-btn secret-btn" data-secret-uid="${u.id}" data-u="${esc(JSON.stringify(u))}" title="Secret chat">${icon('lock', 19)}</button>
  </div>`;
}
function onUserRowClick(e, done) {
  const b = e.target.closest('[data-secret-uid]');
  if (b) { done?.(); startSecretChat(JSON.parse(b.dataset.u)); return; }
  if (e.target.closest('a')) done?.();
}

export function newChat() {
  const m = openModal({ title: 'New chat' });
  m.body.innerHTML = `<div class="search-inline">${icon('search', 18)}<input type="search" placeholder="Search by @username or name" autofocus spellcheck="false" autocapitalize="off"></div>
    <p class="muted small">${icon('send', 14)} normal private chat &nbsp;·&nbsp; ${icon('lock', 14)} secret chat — end-to-end encrypted, nothing saved${secretSupported() ? '' : ' (needs https)'}</p>
    <div class="user-list"></div>`;
  const out = $('.user-list', m.el);
  const run = async (q) => {
    try {
      const { users } = await api(`/api/users?q=${encodeURIComponent(q)}`);
      out.innerHTML = users.filter((u) => u.id !== state.me.id).map((u) => userRowHTML(u, q)).join('') || '<p class="muted small">No one found.</p>';
    } catch (e) { out.innerHTML = `<p class="muted small">${esc(e.message)}</p>`; }
  };
  $('input', m.el).oninput = debounce((e) => run(e.target.value.trim()), 250);
  out.onclick = (e) => onUserRowClick(e, () => m.close());
  run('');
}
