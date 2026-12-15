// "Continue with Google": OpenID Connect authorization-code flow with PKCE, done fully on the server.
// No Google script runs in the page. Only the Google account id (`sub`) is stored, never the email.
// The Google name is offered once as an optional suggestion while choosing a name, and is not saved.
//
// Needs GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (Google Cloud Console → OAuth client, type "Web application")
// and the redirect URI <PUBLIC_URL>/auth/google/callback registered there.
import crypto from 'node:crypto';

const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set((process.env.GOOGLE_ISSUERS || 'https://accounts.google.com,accounts.google.com').split(','));
const FLOW_MS = 10 * 60_000;   // time allowed between clicking the button and coming back
const SETUP_MS = 20 * 60_000;  // time allowed to pick a name for a new account

const b64url = (buf) => Buffer.from(buf).toString('base64url');
function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
}

export function mountGoogle(app, d) {
  const { one, run, fail, limit, requireUser, startSession, readCookie, randomName, usernameProblem, str, hashPassword, meShape, secureCookie } = d;
  const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
  const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
  const enabled = () => Boolean(CLIENT_ID && CLIENT_SECRET);
  const flows = new Map();   // state -> { verifier, nonce, mode, userId, until }
  const setups = new Map();  // ticket -> { sub, googleName, until }
  const prune = (m) => { const t = Date.now(); for (const [k, v] of m) if (v.until < t) m.delete(k); };
  const base = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const redirectUri = (req) => `${base(req)}/auth/google/callback`;
  const cookieOpts = (req, ms) => ({ httpOnly: true, sameSite: 'lax', secure: secureCookie(req), maxAge: ms, path: '/' });
  const back = (res, where) => res.redirect(303, where);

  app.get('/api/auth/options', (req, res) => res.json({ google: enabled() }));

  // Step 1: send the browser to Google.
  app.get('/auth/google', (req, res) => {
    if (!enabled()) return back(res, '/?gerror=off');
    limit(`g:${req.ip}`, 30, 10 * 60_000);
    const mode = req.query.mode === 'link' ? 'link' : 'login';
    if (mode === 'link' && !req.user) return back(res, '/?gerror=login');
    prune(flows);
    const state = b64url(crypto.randomBytes(24));
    const nonce = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(48));
    flows.set(state, { verifier, nonce, mode, userId: req.user?.id || null, until: Date.now() + FLOW_MS });
    res.cookie('nn_gstate', state, cookieOpts(req, FLOW_MS));
    const q = new URLSearchParams({
      client_id: CLIENT_ID, redirect_uri: redirectUri(req), response_type: 'code', scope: 'openid profile',
      state, nonce, code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    back(res, `${AUTH_URL}?${q}`);
  });

  // Step 2: Google sends the browser back with a one-time code.
  app.get('/auth/google/callback', async (req, res) => {
    limit(`g:${req.ip}`, 30, 10 * 60_000);
    const state = String(req.query.state || '');
    const flow = flows.get(state);
    flows.delete(state);
    res.clearCookie('nn_gstate', { path: '/' });
    // The state must match the cookie of THIS browser (stops someone else's login being slipped in).
    if (!flow || flow.until < Date.now() || readCookie(req, 'nn_gstate') !== state) return back(res, '/?gerror=expired');
    if (req.query.error || !req.query.code) return back(res, flow.mode === 'link' ? '/#/settings?google=cancel' : '/?gerror=cancel');
    let claims;
    try {
      const r = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: String(req.query.code), client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
          redirect_uri: redirectUri(req), grant_type: 'authorization_code', code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      const data = await r.json().catch(() => ({}));
      // The ID token comes straight from Google's token endpoint over TLS, so (per OpenID Connect)
      // checking issuer, audience, expiry and our nonce is enough.
      claims = r.ok ? decodeJwt(data.id_token) : null;
    } catch { claims = null; }
    const valid = claims && ISSUERS.has(claims.iss) && (claims.aud === CLIENT_ID || (Array.isArray(claims.aud) && claims.aud.includes(CLIENT_ID)))
      && Number(claims.exp) * 1000 > Date.now() && claims.nonce === flow.nonce && /^[\w-]{1,255}$/.test(String(claims.sub || ''));
    if (!valid) return back(res, flow.mode === 'link' ? '/#/settings?google=failed' : '/?gerror=failed');
    const sub = String(claims.sub);
    const owner = one('SELECT id FROM users WHERE google_sub = ?', sub);

    if (flow.mode === 'link') {
      if (!req.user || req.user.id !== flow.userId) return back(res, '/?gerror=login');
      if (owner && owner.id !== req.user.id) return back(res, '/#/settings?google=taken');
      run('UPDATE users SET google_sub = ? WHERE id = ?', sub, req.user.id);
      return back(res, '/#/settings?google=linked');
    }
    if (owner) {
      // Login approval: a declined account cannot sign in; a pending one gets the "waiting" screen.
      const acct = one('SELECT * FROM users WHERE id = ?', owner.id);
      if (!d.canEnter(acct) && acct.approval !== 'pending') return back(res, '/?gerror=declined');
      startSession(req, res, owner.id);
      return back(res, '/#/notes');
    }
    // New person: let them pick a display name + username first (nothing is created yet).
    prune(setups);
    const ticket = b64url(crypto.randomBytes(24));
    const googleName = typeof claims.name === 'string' ? claims.name.slice(0, 40) : '';
    setups.set(ticket, { sub, googleName, until: Date.now() + SETUP_MS });
    res.cookie('nn_gsetup', ticket, cookieOpts(req, SETUP_MS));
    back(res, '/?gsetup=1');
  });

  const setupOf = (req) => {
    const t = readCookie(req, 'nn_gsetup');
    const s = t && setups.get(t);
    return s && s.until > Date.now() ? { t, s } : null;
  };

  // Step 3 (new accounts only): show the name form.
  app.get('/api/auth/google/pending', (req, res) => {
    const x = setupOf(req);
    if (!x) return res.json({ pending: false });
    res.json({ pending: true, googleName: x.s.googleName, suggestion: randomName() });
  });

  // Step 4: create the account with the chosen name + username.
  app.post('/api/auth/google/complete', (req, res) => {
    limit(`auth:${req.ip}`, 20, 10 * 60_000);
    const x = setupOf(req);
    if (!x) fail(400, 'Google sign-in expired. Please press "Continue with Google" again.');
    const { username, displayName } = req.body || {};
    const problem = usernameProblem(username);
    if (problem) fail(400, problem);
    if (d.isPinnedName?.(username)) fail(409, 'That username is reserved.');
    const name = str(displayName, d.nameMax || 40, { required: true, name: 'Display name' });
    if (one('SELECT 1 FROM users WHERE username = ?', username)) fail(409, 'That username is taken. Pick another one.');
    if (one('SELECT 1 FROM users WHERE google_sub = ?', x.s.sub)) fail(409, 'This Google account already has an account here. Log in with Google.');
    const isFirst = d.firstAccountRule ? d.firstAccountRule() : !one("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
    const unusable = b64url(crypto.randomBytes(32)); // no password yet: one can be set later in Settings
    const info = run(
      `INSERT INTO users (username, display_name, avatar_seed, pass_hash, recovery_hash, role, created_at, last_seen, google_sub, has_password)
       VALUES (?,?,?,?,?,?,?,?,?,0)`,
      username, name, crypto.randomBytes(6).toString('hex'), hashPassword(unusable),
      crypto.createHash('sha256').update(unusable).digest('hex'), isFirst ? 'admin' : 'member', Date.now(), Date.now(), x.s.sub);
    setups.delete(x.t);
    res.clearCookie('nn_gsetup', { path: '/' });
    startSession(req, res, Number(info.lastInsertRowid));
    res.json(d.afterNewAccount(Number(info.lastInsertRowid), isFirst, 'google'));
  });

  app.post('/api/auth/google/cancel', (req, res) => {
    const x = setupOf(req);
    if (x) setups.delete(x.t);
    res.clearCookie('nn_gsetup', { path: '/' });
    res.json({ ok: true });
  });

  // Disconnect Google (only if the account also has a password, so nobody gets locked out).
  app.delete('/api/me/google', requireUser, (req, res) => {
    if (!req.user.has_password) fail(400, 'Set a password first, otherwise you could not log in any more.');
    run('UPDATE users SET google_sub = NULL WHERE id = ?', req.user.id);
    res.json({ user: meShape(one('SELECT * FROM users WHERE id = ?', req.user.id)) });
  });

  return { enabled };
}
