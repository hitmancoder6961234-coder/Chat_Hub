// First-time sign up / log in. After that the session lasts a year (renewed while used).
import { api } from './api.js';
import { $, esc, html, icon, avatar, toast, errToast, debounce, copyText, openModal } from './ui.js';

export function renderAuth(root, onDone) {
  root.innerHTML = '';
  const el = html(`<div class="auth">
    <div class="auth-card">
      <div class="brand big"><span class="logo"></span><span>Note<b>Nexus</b></span></div>
      <p class="tagline">Notes, blogs and campus news for your crew. No real names. Just your tag.</p>
      <div class="auth-body"></div>
    </div>
  </div>`);
  root.append(el);
  const body = $('.auth-body', el);

  const finish = (user, code) => {
    if (!code) { onDone(user); return; }
    showRecovery(code, () => onDone(user));
  };

  function welcome() {
    body.innerHTML = `
      <div class="auth-feats">
        <span>📚 Share notes (PDF, Word, images…)</span><span>✍️ Blogs with reactions & comments</span>
        <span>🎮 One group chat + private chats</span><span>📡 Study, jobs & tech news</span>
        <span>🖼️ 4K–8K anime wallpapers</span><span>📲 Install as an app</span>
      </div>
      <button class="btn primary block" data-go="signup">Create my gamer tag</button>
      <button class="btn ghost block" data-go="login">I already have an account</button>`;
    body.onclick = (e) => { const g = e.target.closest('[data-go]')?.dataset.go; if (g === 'signup') signup(); if (g === 'login') login(); };
  }

  async function signup() {
    body.onclick = null;
    body.innerHTML = `
      <h3>Pick your identity</h3>
      <p class="muted small">Random tech / gamer names. Tap one, roll again, or type your own — you can change it later in Settings.</p>
      <div class="id-card"><div class="id-av"></div><div><div class="id-name"></div><div class="id-user"></div></div>
        <button class="icon-btn roll" title="Roll new names">${icon('dice', 24)}</button></div>
      <div class="chips name-chips"></div>
      <form class="form" autocomplete="off">
        <label class="field"><span>Display name</span><input name="displayName" maxlength="40" required></label>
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
        finish(r.user, r.recoveryCode);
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
        <button class="btn link block" type="button" data-forgot>Forgot password? Use your recovery code</button>
        <button class="btn ghost block" type="button" data-back>Back</button>
      </form>`;
    const f = $('form', body);
    $('[data-back]', body).onclick = welcome;
    $('[data-forgot]', body).onclick = recover;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', f);
      btn.disabled = true;
      try {
        const r = await api('/api/auth/login', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
        finish(r.user);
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
        finish(r.user, r.recoveryCode);
      } catch (err) { errToast(err); }
    };
  }

  welcome();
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
