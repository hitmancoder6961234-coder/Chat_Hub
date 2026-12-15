// First-time sign up / log in. After that the session lasts a year (renewed while used).
import { api } from './api.js';
import { $, esc, html, icon, avatar, toast, errToast, debounce, copyText, openModal } from './ui.js';

const G_LOGO = '<svg class="g-logo" viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
const G_ERRORS = {
  cancel: 'Google sign-in was cancelled.',
  expired: 'Google sign-in took too long or was opened in another tab. Please try again.',
  failed: 'Google could not confirm the sign-in. Please try again.',
  off: 'Google sign-in is not set up on this site yet.',
  login: 'Please log in first.',
  declined: 'Your login request was declined by the owner.',
};
let gOptions = null;
const googleOn = async () => {
  if (gOptions === null) gOptions = await api('/api/auth/options').then((o) => !!o.google).catch(() => false);
  return gOptions;
};
// A real link: the whole page goes to Google and comes back (no Google script runs in this site).
const googleBtn = (on = true) => (on
  ? `<a class="btn google block" href="/auth/google">${G_LOGO}<span>Continue with Google</span></a>`
  : `<button type="button" class="btn google block" data-google-off>${G_LOGO}<span>Continue with Google</span></button>`);
// Until the owner adds the Google keys on the server, the button is shown but explains itself.
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-google-off]')) toast('Google sign-in isn\'t set up yet. Use a username for now.', 'error', 4000);
});

export function renderAuth(root, onDone) {
  root.innerHTML = '';
  const el = html(`<div class="auth">
    <div class="auth-card">
      <div class="brand big"><span class="logo"></span><span>Chat-<b>Dock</b></span></div>
      <p class="tagline">Notes, blogs and campus news for your crew. No real names. Just your handle.</p>
      <div class="auth-body"></div>
    </div>
  </div>`);
  root.append(el);
  const body = $('.auth-body', el);

  // user is null while the account waits for the owner's approval (approval then says so).
  const finish = (user, code, approval) => {
    if (!code) { onDone(user, approval); return; }
    showRecovery(code, () => onDone(user, approval));
  };

  function welcome() {
    body.innerHTML = `
      <div class="auth-feats">
        <span>📚 Share notes (PDF, Word, images…)</span><span>✍️ Blogs with reactions & comments</span>
        <span>💬 Group chat + private & encrypted chats</span><span>📡 Study, jobs & tech news</span>
        <span>🖼️ 4K–8K anime wallpapers</span><span>📲 Install as an app</span>
      </div>
      <div class="g-slot">${googleBtn(true)}</div>
      <div class="or"><span>or</span></div>
      <button class="btn primary block" data-go="signup">Create developer account</button>
      <button class="btn ghost block" data-go="login">I already have an account</button>`;
    googleOn().then((on) => { const s = $('.g-slot', body); if (s) s.innerHTML = googleBtn(on); });
    body.onclick = (e) => { const g = e.target.closest('[data-go]')?.dataset.go; if (g === 'signup') signup(); if (g === 'login') login(); };
  }

  async function signup() {
    body.onclick = null;
    body.innerHTML = `
      <h3>Set up your developer ID</h3>
      <p class="muted small">Random technical handles (systems, networks, security, data). Tap one, generate again, or type your own. You can change it later in Settings.</p>
      <div class="id-card"><div class="id-av"></div><div><div class="id-name"></div><div class="id-user"></div></div>
        <button class="icon-btn roll" title="Generate new handles">${icon('dice', 24)}</button></div>
      <div class="chips name-chips"></div>
      <form class="form" autocomplete="off">
        <label class="field"><span>Display name</span><input name="displayName" maxlength="128" required></label>
        <label class="field"><span>Username</span><div class="prefix-input"><i>@</i><input name="username" maxlength="32" required spellcheck="false" autocapitalize="off"></div>
          <small class="check"></small></label>
        <label class="field"><span>Password</span><input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
        <label class="field"><span>Repeat password</span><input name="password2" type="password" minlength="6" required autocomplete="new-password"></label>
        <p class="muted small">No email or phone needed. You only log in once on each device — it stays signed in.</p>
        <button class="btn primary block" type="submit">Create account</button>
        <button class="btn ghost block" type="button" data-back>Back</button>
      </form>`;
    const f = $('form', body);
    const preview = () => {
      const u = { displayName: f.displayName.value || '?', seed: f.username.value };
      $('.id-av', body).innerHTML = avatar(u, 56);
      $('.id-name', body).textContent = f.displayName.value || 'Display name';
      $('.id-user', body).textContent = `@${f.username.value || 'username'}`;
    };
    const check = debounce(async () => {
      const u = f.username.value.trim();
      const out = $('.check', body);
      if (!u) { out.textContent = ''; return; }
      try {
        const r = await api(`/api/names/check?u=${encodeURIComponent(u)}`);
        out.textContent = r.ok ? '✓ Available' : r.reason;
        out.className = `check ${r.ok ? 'ok' : 'bad'}`;
      } catch { out.textContent = ''; }
    }, 350);
    const use = (n) => { f.displayName.value = n.displayName; f.username.value = n.username; preview(); check(); };
    async function roll() {
      try {
        const { names } = await api('/api/names/suggest?n=7');
        use(names[0]);
        $('.name-chips', body).innerHTML = names.slice(1).map((n, i) => `<button type="button" class="chip" data-i="${i + 1}">@${esc(n.username)}</button>`).join('');
        $('.name-chips', body).onclick = (e) => { const c = e.target.closest('.chip'); if (c) use(names[Number(c.dataset.i)]); };
      } catch (e) { errToast(e); }
    }
    $('.roll', body).onclick = roll;
    f.username.oninput = () => { preview(); check(); };
    f.displayName.oninput = preview;
    $('[data-back]', body).onclick = welcome;
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (f.password.value !== f.password2.value) { toast('Passwords do not match', 'error'); return; }
      const btn = $('button[type=submit]', f);
      btn.disabled = true;
      try {
        const r = await api('/api/auth/signup', { method: 'POST', body: { username: f.username.value.trim(), displayName: f.displayName.value.trim(), password: f.password.value } });
        finish(r.user, r.recoveryCode, r.approval);
      } catch (err) { errToast(err); btn.disabled = false; }
    };
    await roll();
  }

  function login() {
    body.onclick = null;
    body.innerHTML = `
      <h3>Welcome back</h3>
      <form class="form">
        <label class="field"><span>Username</span><div class="prefix-input"><i>@</i><input name="username" required autocomplete="username" autocapitalize="off" spellcheck="false"></div></label>
        <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary block" type="submit">Log in</button>
        <div class="g-slot"></div>
        <button class="btn link block" type="button" data-forgot>Forgot password? Use your recovery code</button>
        <button class="btn ghost block" type="button" data-back>Back</button>
      </form>`;
    const f = $('form', body);
    $('[data-back]', body).onclick = welcome;
    $('[data-forgot]', body).onclick = recover;
    googleOn().then((on) => { const s = $('.g-slot', body); if (s) s.innerHTML = `<div class="or"><span>or</span></div>${googleBtn(on)}`; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', f);
      btn.disabled = true;
      try {
        const r = await api('/api/auth/login', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
        finish(r.user, null, r.approval);
      } catch (err) { errToast(err); btn.disabled = false; }
    };
    f.username.focus();
  }

  function recover() {
    body.innerHTML = `
      <h3>Reset password</h3>
      <p class="muted small">Enter the recovery code you saved when you created your account.</p>
      <form class="form">
        <label class="field"><span>Username</span><div class="prefix-input"><i>@</i><input name="username" required autocapitalize="off"></div></label>
        <label class="field"><span>Recovery code</span><input name="code" required placeholder="XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" spellcheck="false"></label>
        <label class="field"><span>New password</span><input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
        <button class="btn primary block" type="submit">Reset & log in</button>
        <button class="btn ghost block" type="button" data-back>Back</button>
      </form>`;
    const f = $('form', body);
    $('[data-back]', body).onclick = login;
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/auth/recover', { method: 'POST', body: { username: f.username.value.trim(), code: f.code.value, newPassword: f.password.value } });
        toast('Password changed. Your old recovery code no longer works.');
        finish(r.user, r.recoveryCode, r.approval);
      } catch (err) { errToast(err); }
    };
  }

  // New Google user: pick a display name + username (pre-filled, every field can be changed).
  async function googleSetup() {
    let info;
    try { info = await api('/api/auth/google/pending'); } catch { info = { pending: false }; }
    if (!info.pending) { toast(G_ERRORS.expired, 'error'); welcome(); return; }
    body.onclick = null;
    body.innerHTML = `
      <h3>${G_LOGO} Google account confirmed</h3>
      <p class="muted small">Now choose how you appear here. Both can be changed later in Settings. Your email is not shared or stored.</p>
      <div class="id-card"><div class="id-av"></div><div><div class="id-name"></div><div class="id-user"></div></div>
        <button class="icon-btn roll" type="button" title="Generate new handles">${icon('dice', 24)}</button></div>
      <div class="chips name-chips"></div>
      <form class="form" autocomplete="off">
        <label class="field"><span>Display name</span><input name="displayName" maxlength="128" required></label>
        <label class="field"><span>Username</span><div class="prefix-input"><i>@</i><input name="username" maxlength="32" required spellcheck="false" autocapitalize="off"></div>
          <small class="check"></small></label>
        <button class="btn primary block" type="submit">Create account</button>
        <button class="btn ghost block" type="button" data-back>Cancel</button>
      </form>`;
    const f = $('form', body);
    const preview = () => {
      $('.id-av', body).innerHTML = avatar({ displayName: f.displayName.value || '?', seed: f.username.value }, 56);
      $('.id-name', body).textContent = f.displayName.value || 'Display name';
      $('.id-user', body).textContent = `@${f.username.value || 'username'}`;
    };
    const check = debounce(async () => {
      const u = f.username.value.trim();
      const out = $('.check', body);
      if (!u) { out.textContent = ''; return; }
      try { const r = await api(`/api/names/check?u=${encodeURIComponent(u)}`); out.textContent = r.ok ? '✓ Available' : r.reason; out.className = `check ${r.ok ? 'ok' : 'bad'}`; } catch { out.textContent = ''; }
    }, 350);
    const use = (n) => { f.displayName.value = n.displayName; f.username.value = n.username; preview(); check(); };
    async function roll() {
      try {
        const { names } = await api('/api/names/suggest?n=6');
        use(names[0]);
        const chips = names.slice(1).map((n, i) => `<button type="button" class="chip" data-i="${i + 1}">@${esc(n.username)}</button>`);
        if (info.googleName) chips.unshift(`<button type="button" class="chip g-name" data-g="1">Use my Google name: ${esc(info.googleName)}</button>`);
        $('.name-chips', body).innerHTML = chips.join('');
        $('.name-chips', body).onclick = (e) => {
          const c = e.target.closest('.chip');
          if (!c) return;
          if (c.dataset.g) { f.displayName.value = info.googleName; preview(); return; }
          use(names[Number(c.dataset.i)]);
        };
      } catch (e) { errToast(e); }
    }
    use(info.suggestion);
    $('.roll', body).onclick = roll;
    f.username.oninput = () => { preview(); check(); };
    f.displayName.oninput = preview;
    $('[data-back]', body).onclick = async () => { await api('/api/auth/google/cancel', { method: 'POST' }).catch(() => {}); welcome(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', f);
      btn.disabled = true;
      try {
        const r = await api('/api/auth/google/complete', { method: 'POST', body: { username: f.username.value.trim(), displayName: f.displayName.value.trim() } });
        finish(r.user, null, r.approval);
      } catch (err) { errToast(err); btn.disabled = false; }
    };
    roll();
  }

  const q = new URLSearchParams(location.search);
  if (q.has('gsetup') || q.has('gerror')) history.replaceState(null, '', '/' + location.hash);
  if (q.has('gerror')) toast(G_ERRORS[q.get('gerror')] || G_ERRORS.failed, 'error');
  if (q.has('gsetup')) googleSetup(); else welcome();
}

export function showRecovery(code, then) {
  const m = openModal({
    title: 'Save your recovery code',
    body: `<p>This code is the <b>only</b> way to reset your password (there is no email). Screenshot it or write it down.</p>
      <div class="recovery-code">${esc(code)}</div>
      <div class="row-end"><button class="btn ghost" data-copy>${icon('copy', 18)} Copy</button></div>
      <label class="check-row"><input type="checkbox" data-ok> I saved it somewhere safe</label>
      <button class="btn primary block" data-go disabled>Continue</button>`,
    onClose: () => then?.(),
  });
  $('[data-copy]', m.el).onclick = () => copyText(code);
  $('[data-ok]', m.el).onchange = (e) => { $('[data-go]', m.el).disabled = !e.target.checked; };
  $('[data-go]', m.el).onclick = () => m.close();
}
