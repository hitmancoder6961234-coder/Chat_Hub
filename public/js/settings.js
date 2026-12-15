// Settings, Telegram-style but only what is needed.
import { api, upload } from './api.js';
import { driveSettingsHTML, bindDriveSettings, manageAuthorities, showDriveHealth } from './drive.js';
import { state, prefs, savePrefs, setMe } from './store.js';
import { $, $$, esc, icon, avatar, roleBadge, toast, errToast, openModal, confirmBox, ask, debounce, timeAgo, fmtSize, lastSeenText } from './ui.js';
import { SECTIONS, openWallpaperPicker, setThumb, autoOn } from './wallpaper.js';
import { showRecovery } from './auth.js';
import { cropImage } from './cropper.js';

const G_LOGO = '<svg class="g-logo" viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
const ACCENTS = ['#8b5cf6', '#3b82f6', '#06b6d4', '#10b981', '#84cc16', '#f59e0b', '#f43f5e', '#ec4899'];

export function renderSettings(el) {
  const me = state.me;
  const p = prefs();
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  el.innerHTML = `<div class="page narrow settings">
    <section class="card me-card">
      <label class="me-av" title="Change photo">${avatar(me, 84)}<span class="cam">${icon('image', 18)}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden></label>
      <div class="me-info"><h2>${esc(me.displayName)} ${roleBadge(me)}</h2><p>@${esc(me.username)}</p>${me.bio ? `<p class="muted small">${esc(me.bio)}</p>` : ''}</div>
      <button class="btn ghost sm" data-a="profile">${icon('edit', 16)} Edit</button>
    </section>

    ${me.groupRole === 'owner' ? `<section class="card set-group lr-group"><h4>Login requests</h4>
      <a class="set-row" href="#/requests">${icon('shield')}<span>Login requests <small>Accept, reject or mute new accounts. Pending · Accepted · Rejected · Muted · History.</small></span><em class="lr-badge" ${state.ping?.loginRequests ? '' : 'hidden'}>${state.ping?.loginRequests || ''}</em></a>
    </section>` : ''}
    <section class="card set-group"><h4>Account</h4>
      <button class="set-row" data-a="profile">${icon('user')}<span>Name, username & bio</span><em>@${esc(me.username)}</em></button>
      <button class="set-row" data-a="identity">${icon('dice')}<span>Generate a new random identity</span><em>tech handle</em></button>
      ${me.avatar ? `<button class="set-row" data-a="rm-photo">${icon('trash')}<span>Remove profile photo</span></button>` : ''}
      <a class="set-row" href="#/u/${esc(me.username)}">${icon('open')}<span>View my public profile</span></a>
      <button class="set-row" data-a="copy-link">${icon('link')}<span>Copy my chat link</span><em>/#/@${esc(me.username)}</em></button>
      <a class="set-row" href="#/saved">${icon('saved')}<span>Saved posts</span></a>
      <a class="set-row" href="#/bots">${icon('send')}<span>Telegram Bots</span><em>open in Telegram</em></a>
      <a class="set-row" href="#/stats">${icon('chart')}<span>Dock Stats</span><em>dashboard</em></a>
    </section>

    <section class="card set-group"><h4>Chat settings</h4>
      <div class="set-sub">${icon('wallpaper')}<span>Wallpapers <small>Each section has its own. Auto mode gives every section a different 4K–8K anime picture, refreshed daily. Tap a section to choose, shuffle or edit (position, zoom, blur, dim).</small></span></div>
      <label class="set-row static">${icon('image')}<span>Auto anime wallpapers <small>Off = built-in art until you choose one.</small></span><input type="checkbox" class="switch" data-pref-toggle="autoWp" ${autoOn() ? 'checked' : ''}></label>
      <div class="wp-sections">${SECTIONS.map((s) => `<button class="wp-sec" data-wp="${s.key}"><span class="wp-sec-thumb"></span><span>${esc(s.label)}</span></button>`).join('')}</div>
      <div class="set-row static">${icon('palette')}<span>Theme</span>
        <div class="seg" data-pref="theme">${[['dark', 'Dark'], ['light', 'Light'], ['amoled', 'AMOLED'], ['terminal', 'Terminal']].map(([v, l]) => `<button data-v="${v}" class="${p.theme === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="set-row static"><span class="dot-ic" style="background:${p.accent}"></span><span>Accent colour</span>
        <div class="accents">${ACCENTS.map((c) => `<button class="acc ${p.accent === c ? 'on' : ''}" data-acc="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div></div>
      <label class="set-row static"><span class="aa">Aa</span><span>Text size <b class="fs-val">${p.fontSize}</b></span>
        <input type="range" min="13" max="20" value="${p.fontSize}" class="fs-range"></label>
      <label class="set-row static">${icon('terminal')}<span>Technical view <small>Show IDs, exact sizes & MIME types, UTC timestamps, word counts and a live latency meter.</small></span><input type="checkbox" class="switch" data-pref-toggle="tech" ${p.tech ? 'checked' : ''}></label>
      <button class="set-row" data-a="palette">${icon('command')}<span>Command palette & shortcuts</span><em>Ctrl K · ?</em></button>
    </section>

    <section class="card set-group"><h4>Privacy & security</h4>
      <div class="set-row static">${icon('private')}<span>Who can message me</span>
        <div class="seg" data-me="dmPrivacy"><button data-v="everyone" class="${me.dmPrivacy === 'everyone' ? 'on' : ''}">Everyone</button><button data-v="nobody" class="${me.dmPrivacy === 'nobody' ? 'on' : ''}">Nobody</button></div></div>
      <label class="set-row static">${icon('shield')}<span>Show my last seen & online <small>If off, others see “last seen recently”.</small></span><input type="checkbox" class="switch" data-me-toggle="showSeen" ${me.showSeen ? 'checked' : ''}></label>
      <button class="set-row" data-a="password">${icon('key')}<span>${me.hasPassword ? 'Change password' : 'Set a password'}</span>${me.hasPassword ? '' : '<em>optional, for logging in without Google</em>'}</button>
      ${me.hasPassword ? `<button class="set-row" data-a="recovery">${icon('shield')}<span>New recovery code</span><em>for password reset</em></button>` : ''}
      <div class="set-row static g-row">${G_LOGO}<span>Google account <small>${me.google ? 'Connected. You can log in with “Continue with Google”. Only an account number is stored, not your email.' : 'Connect it to log in with one tap. Your email is not stored.'}</small></span>
        ${me.google ? `<button class="btn ghost sm" data-a="g-off">Disconnect</button>` : '<a class="btn ghost sm g-connect" href="/auth/google?mode=link" hidden>Connect</a>'}</div>
      <button class="set-row" data-a="sessions">${icon('devices')}<span>Devices</span><em>logged-in sessions</em></button>
      <div class="set-row static">${icon('lock')}<span>Secret chats <small>End-to-end encrypted (ECDH P-256 + AES-256-GCM). Nothing is stored on the server or this device — messages live only in the open tab, with optional self-destruct timers. Start one from anyone's profile, the 🔒 in a private chat, or Ctrl K → @username.</small></span></div>
    </section>

    <section class="card set-group"><h4>Notifications</h4>
      <label class="set-row static">${icon('bell')}<span>Message sound</span><input type="checkbox" class="switch" data-pref-toggle="sound" ${p.sound ? 'checked' : ''}></label>
      <label class="set-row static">${icon('bell')}<span>Pop-up notifications <small>New group & private messages while the app is open in the background.</small></span><input type="checkbox" class="switch" data-a-toggle="notify" ${p.notify && 'Notification' in window && Notification.permission === 'granted' ? 'checked' : ''}></label>
    </section>

    ${driveSettingsHTML()}

    <section class="card set-group"><h4>Data & storage</h4>
      <div class="set-row static">${icon('data')}<span>Storage on this device</span><em class="storage-used">…</em></div>
      <button class="set-row" data-a="clear-cache">${icon('trash')}<span>Clear saved wallpapers & cache</span></button>
    </section>

    <section class="card set-group"><h4>App</h4>
      <button class="set-row" data-a="install">${icon('install')}<span>${standalone ? 'App installed ✓' : 'Install Chat-Dock app'}</span><em>${standalone ? '' : 'Android · iPhone · Windows · Mac'}</em></button>
      ${me.role === 'admin' ? `<button class="set-row" data-a="members">${icon('crown')}<span>Members & roles</span><em>admin</em></button>
      <button class="set-row demo-row" data-a="demo" hidden>${icon('trash')}<span>Remove example content <small>Deletes the demo members and every example blog, note, news post and group message.</small></span><em class="demo-n"></em></button>` : ''}
      ${me.notesAdmin ? `<button class="set-row" data-a="authorities">${icon('notes')}<span>Notes authorities <small>Who may manage subjects and academic materials.</small></span><em>owner/admin</em></button>
      <button class="set-row" data-a="drive-health">${icon('data')}<span>Google Drive health & security log</span><em>owner/admin</em></button>` : ''}
      <div class="set-row static">${icon('notes')}<span>Chat-Dock 1.9.1 <small>Your role: ${me.groupRole === 'owner' ? '👑 Owner (full control)' : me.role === 'admin' ? 'Admin' : me.role === 'editor' ? 'News editor' : 'Member'}</small></span></div>
    </section>

    <button class="btn danger block logout" data-a="logout">${icon('logout', 18)} Log out</button>
  </div>`;

  $$('.wp-sec', el).forEach((b) => setThumb($('.wp-sec-thumb', b), b.dataset.wp));
  const onPrefs = () => $$('.wp-sec', el).forEach((b) => setThumb($('.wp-sec-thumb', b), b.dataset.wp));
  window.addEventListener('nn:prefs', onPrefs);
  window.addEventListener('nn:autowp', onPrefs);

  // Back from Google (connect from Settings).
  const gq = new URLSearchParams(location.hash.split('?')[1] || '').get('google');
  if (gq) {
    const msg = { linked: ['Google account connected ✓', 'info'], taken: ['That Google account is already used by another member.', 'error'], cancel: ['Google connection cancelled.', 'error'], failed: ['Google could not confirm it. Please try again.', 'error'] }[gq];
    if (msg) toast(msg[0], msg[1]);
    history.replaceState(null, '', '/#/settings');
    if (gq === 'linked') api('/api/me').then((r) => { if (r.user) { setMe(r.user); renderSettings(el); } }).catch(() => {});
  }
  if (!me.google) api('/api/auth/options').then((o) => { const a = $('.g-connect', el); if (a && o.google) a.hidden = false; else if (a) $('.g-row small', el).textContent = 'Google sign-in is not set up on this site yet (the admin adds a Google Client ID on the server).'; }).catch(() => {});
  if (me.role === 'admin') {
    api('/api/admin/demo').then((r) => { const row = $('.demo-row', el); if (row && r.users) { row.hidden = false; $('.demo-n', el).textContent = `${r.users} demo members`; } }).catch(() => {});
  }
  bindDriveSettings(el);
  const dq = new URLSearchParams(location.hash.split('?')[1] || '').get('drive');
  if (dq) {
    toast(dq === 'ok' ? 'Google Drive connected ✓' : 'Google Drive was not connected.', dq === 'ok' ? 'info' : 'error');
    history.replaceState(null, '', '/#/settings');
  }
  if (navigator.storage?.estimate) {
    navigator.storage.estimate().then((e) => { $('.storage-used', el).textContent = fmtSize(e.usage || 0); }).catch(() => {});
  }

  $('.me-av input', el).onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // choosing the same photo again opens the cropper again
    if (!file) return;
    // Telegram-style: crop first (move, zoom, rotate), then upload only the cropped square.
    let blob;
    try { blob = await cropImage(file); } catch (err) { errToast(err); return; }
    if (!blob) return;
    const fd = new FormData();
    fd.append('file', blob, 'avatar.jpg');
    try { const r = await upload('/api/me/avatar', fd); setMe(r.user); toast('Photo updated'); renderSettings(el); } catch (err) { errToast(err); }
  };

  el.addEventListener('click', async (e) => {
    const wp = e.target.closest('[data-wp]');
    if (wp) { openWallpaperPicker(wp.dataset.wp); return; }
    const seg = e.target.closest('.seg button');
    if (seg) {
      const box = seg.parentElement;
      $$('button', box).forEach((b) => b.classList.toggle('on', b === seg));
      if (box.dataset.pref) savePrefs({ [box.dataset.pref]: seg.dataset.v });
      if (box.dataset.me) await patchMe({ [box.dataset.me]: seg.dataset.v });
      return;
    }
    const acc = e.target.closest('[data-acc]');
    if (acc) {
      $$('.acc', el).forEach((b) => b.classList.toggle('on', b === acc));
      $('.dot-ic', el).style.background = acc.dataset.acc;
      savePrefs({ accent: acc.dataset.acc });
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    const actions = {
      profile: () => editProfile(() => renderSettings(el)),
      identity: () => rollIdentity(() => renderSettings(el)),
      'rm-photo': async () => { if (!(await ask('Remove your profile photo?'))) return; try { const r = await api('/api/me/avatar', { method: 'DELETE' }); setMe(r.user); renderSettings(el); } catch (err) { errToast(err); } },
      password: changePassword,
      'g-off': async () => {
        if (!state.me.hasPassword) { toast('Set a password first, otherwise you could not log in any more.', 'error'); return; }
        if (!(await ask('Disconnect your Google account?', { note: 'You will log in with your username and password.' }))) return;
        try { const r = await api('/api/me/google', { method: 'DELETE' }); setMe(r.user); toast('Google disconnected'); renderSettings(el); } catch (err) { errToast(err); }
      },
      demo: async () => {
        if (!(await ask('Remove all example content?', { note: 'Your own posts and messages stay.' }))) return;
        try { const r = await api('/api/admin/demo', { method: 'DELETE' }); toast(`Removed ${r.removed} demo member${r.removed === 1 ? '' : 's'} and their content`); renderSettings(el); } catch (err) { errToast(err); }
      },
      recovery: newRecovery,
      sessions: showSessions,
      'clear-cache': async () => {
        if (!(await ask('Clear saved wallpapers and cache?'))) return;
        if ('caches' in window) for (const k of await caches.keys()) if (k.includes('wallpapers')) await caches.delete(k);
        toast('Saved wallpapers cleared. They download again when needed.');
        navigator.storage?.estimate?.().then((x) => { $('.storage-used', el).textContent = fmtSize(x.usage || 0); });
      },
      install: installApp,
      palette: async () => (await import('./palette.js')).showShortcuts(),
      'copy-link': async () => { const { copyText } = await import('./ui.js'); copyText(`${location.origin}/#/@${me.username}`); },
      members: showMembers,
      authorities: manageAuthorities,
      'drive-health': showDriveHealth,
      logout: async () => {
        if (!(await ask('Log out on this device?'))) return;
        await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
        location.hash = '';
        location.reload();
      },
    };
    actions[a]?.();
  });

  el.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.prefToggle) savePrefs({ [t.dataset.prefToggle]: t.checked });
    if (t.dataset.meToggle) await patchMe({ [t.dataset.meToggle]: t.checked });
    if (t.dataset.aToggle === 'notify') {
      if (t.checked) {
        if (!('Notification' in window)) { toast('This browser does not support notifications', 'error'); t.checked = false; return; }
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { toast('Notifications are blocked in your browser settings', 'error'); t.checked = false; savePrefs({ notify: false }); return; }
      }
      savePrefs({ notify: t.checked });
    }
  });
  const fs = $('.fs-range', el);
  fs.oninput = () => { $('.fs-val', el).textContent = fs.value; savePrefs({ fontSize: Number(fs.value) }); };

  return () => { window.removeEventListener('nn:prefs', onPrefs); window.removeEventListener('nn:autowp', onPrefs); };
}

async function patchMe(body) {
  try { const r = await api('/api/me', { method: 'PATCH', body }); setMe(r.user); toast('Saved'); } catch (e) { errToast(e); }
}

function editProfile(done) {
  const me = state.me;
  const m = openModal({ title: 'Edit profile' });
  m.body.innerHTML = `<form class="form">
    <label class="field"><span>Display name</span><input name="displayName" maxlength="128" required value="${esc(me.displayName)}"></label>
    <label class="field"><span>Username</span><div class="prefix-input"><i>@</i><input name="username" maxlength="32" required spellcheck="false" autocapitalize="off" value="${esc(me.username)}">
      <button type="button" class="icon-btn" data-roll title="Suggest">${icon('dice', 20)}</button></div>
      <small class="check">5–32 letters, numbers or _. People can find you by it. Use it to log in.</small></label>
    <div class="chips sugg"></div>
    <label class="field"><span>Bio</span><textarea name="bio" maxlength="140" rows="2" placeholder="Coder, 3rd-year CSE, Linux & networks…">${esc(me.bio)}</textarea></label>
    <div class="row-end"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn primary">Save</button></div></form>`;
  const f = $('form', m.el);
  const out = $('.check', m.el);
  const check = debounce(async () => {
    const u = f.username.value.trim();
    if (u === me.username) { out.textContent = 'This is your current username.'; out.className = 'check'; return; }
    try {
      const r = await api(`/api/names/check?u=${encodeURIComponent(u)}`);
      out.textContent = r.ok ? '✓ Available' : r.reason;
      out.className = `check ${r.ok ? 'ok' : 'bad'}`;
    } catch { /* ignore */ }
  }, 350);
  f.username.oninput = check;
  $('[data-roll]', m.el).onclick = async () => {
    try {
      const { names } = await api('/api/names/suggest?n=6');
      $('.sugg', m.el).innerHTML = names.map((n) => `<button type="button" class="chip" data-u="${esc(n.username)}">@${esc(n.username)}</button>`).join('');
    } catch (e) { errToast(e); }
  };
  $('.sugg', m.el).onclick = (e) => { const c = e.target.closest('[data-u]'); if (c) { f.username.value = c.dataset.u; check(); } };
  $('[data-cancel]', m.el).onclick = () => m.close();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/me', { method: 'PATCH', body: { displayName: f.displayName.value, username: f.username.value.trim(), bio: f.bio.value } });
      setMe(r.user);
      toast(r.user.username !== me.username ? `You are now @${r.user.username}. Use it next time you log in.` : 'Profile saved');
      m.close();
      done();
    } catch (err) { errToast(err); }
  };
}

async function rollIdentity(done) {
  try {
    const { names } = await api('/api/names/suggest?n=6');
    const m = openModal({ title: 'New random identity' });
    m.body.innerHTML = `<p class="muted small">Pick one. Your posts and chats stay — only your name, username and avatar colour change.</p>
      <div class="user-list">${names.map((n, i) => `<button class="user-row" data-i="${i}">${avatar({ displayName: n.displayName, seed: n.username }, 42)}<span><b>${esc(n.displayName)}</b><small>@${esc(n.username)}</small></span></button>`).join('')}</div>`;
    $('.user-list', m.el).onclick = async (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const n = names[Number(b.dataset.i)];
      try {
        const r = await api('/api/me', { method: 'PATCH', body: { username: n.username, displayName: n.displayName, regenSeed: true } });
        setMe(r.user);
        toast(`You are now @${n.username}. Use it to log in on other devices.`, 'info', 5000);
        m.close();
        done();
      } catch (err) { errToast(err); }
    };
  } catch (e) { errToast(e); }
}

function changePassword() {
  const first = !state.me.hasPassword;
  const m = openModal({ title: first ? 'Set a password' : 'Change password' });
  m.body.innerHTML = `<form class="form">
    ${first ? '<p class="muted small">Your account was made with Google. A password lets you also log in with your @username.</p>' : '<label class="field"><span>Current password</span><input name="current" type="password" required autocomplete="current-password"></label>'}
    <label class="field"><span>New password</span><input name="next" type="password" minlength="6" required autocomplete="new-password"></label>
    <label class="field"><span>Repeat new password</span><input name="next2" type="password" minlength="6" required autocomplete="new-password"></label>
    <p class="muted small">Other devices will be logged out.</p>
    <div class="row-end"><button class="btn primary">Change</button></div></form>`;
  const f = $('form', m.el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.next.value !== f.next2.value) { toast('New passwords do not match', 'error'); return; }
    try {
      await api('/api/me/password', { method: 'POST', body: { current: f.current?.value || '', next: f.next.value } });
      toast(first ? 'Password set. You can now also log in with @' + state.me.username : 'Password changed');
      if (first) setMe({ ...state.me, hasPassword: true });
      m.close();
      if (first) window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { errToast(err); }
  };
}

function newRecovery() {
  const m = openModal({ title: 'New recovery code' });
  m.body.innerHTML = `<form class="form"><p class="muted small">Your old recovery code will stop working.</p>
    <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
    <div class="row-end"><button class="btn primary">Create code</button></div></form>`;
  $('form', m.el).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/me/recovery', { method: 'POST', body: { password: e.target.password.value } });
      m.close();
      showRecovery(r.recoveryCode);
    } catch (err) { errToast(err); }
  };
}

async function showSessions() {
  const m = openModal({ title: 'Devices' });
  const draw = async () => {
    try {
      const { sessions } = await api('/api/me/sessions');
      m.body.innerHTML = `<div class="user-list">${sessions.map((s) => `<div class="user-row">${icon('devices', 26)}<span><b>${esc(deviceName(s.device))}${s.current ? ' · this device' : ''}</b>
          <small>Active ${timeAgo(s.lastUsed)} · since ${new Date(s.createdAt).toLocaleDateString()}</small></span>
          ${s.current ? '' : `<button class="btn ghost sm" data-end="${s.id}">End</button>`}</div>`).join('')}</div>
        ${sessions.length > 1 ? '<button class="btn danger block" data-end="others">Log out all other devices</button>' : ''}`;
    } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; }
  };
  m.body.onclick = async (e) => {
    const b = e.target.closest('[data-end]');
    if (!b) return;
    if (!(await ask('Log out that device?'))) return;
    try { await api(`/api/me/sessions/${b.dataset.end}`, { method: 'DELETE' }); toast('Logged out'); draw(); } catch (err) { errToast(err); }
  };
  draw();
}
function deviceName(ua) {
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

export async function installApp() {
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) { toast('Chat-Dock is already installed on this device ✓'); return; }
  if (state.installEvent) {
    state.installEvent.prompt();
    const { outcome } = await state.installEvent.userChoice;
    if (outcome === 'accepted') toast('Installing Chat-Dock…');
    state.installEvent = null;
    window.dispatchEvent(new Event('nn:install'));
    return;
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  openModal({
    title: 'Install the app',
    body: ios
      ? '<ol class="steps"><li>Open this site in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with arrow).</li><li>Choose <b>Add to Home Screen</b> → <b>Add</b>.</li></ol>'
      : `<ol class="steps"><li><b>Android (Chrome):</b> menu ⋮ → <b>Install app</b> / <b>Add to Home screen</b>.</li>
         <li><b>Windows / Mac (Chrome or Edge):</b> click the install icon ⊕ at the right end of the address bar, or menu → <b>Apps → Install Chat-Dock</b>.</li>
         <li>The site must be opened over <b>https://</b> (or localhost) for the install option to appear.</li></ol>`,
  });
}

async function showMembers() {
  const m = openModal({ title: 'Members & roles', wide: true });
  try {
    const { users } = await api('/api/admin/users');
    m.body.innerHTML = `<p class="muted small"><b>Admin</b>: full control, delete anything, pin posts. <b>News editor</b>: can post & pin Campus Radar news. <b>Member</b>: everything else.</p>
      <div class="user-list">${users.map((u) => `<div class="user-row">${avatar(u, 42)}<span><b>${esc(u.displayName)}</b><small>@${esc(u.username)} · ${esc(u.online === null ? 'hidden' : lastSeenText(u))}</small></span>
        <select data-uid="${u.id}" ${u.id === state.me.id ? 'title="You"' : ''}><option value="member">Member</option><option value="editor">News editor</option><option value="admin">Admin</option></select></div>`).join('')}</div>`;
    users.forEach((u) => { $(`select[data-uid="${u.id}"]`, m.el).value = u.role; });
    m.body.onchange = async (e) => {
      const s = e.target.closest('select[data-uid]');
      if (!s) return;
      try { await api(`/api/admin/users/${s.dataset.uid}`, { method: 'PATCH', body: { role: s.value } }); toast('Role updated'); } catch (err) { errToast(err); }
    };
  } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; }
}
