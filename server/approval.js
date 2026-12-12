// Login approval (1.9): a new account cannot enter Chat-Dock until the site owner accepts it.
//
// Where it is enforced: the session loader in server.js only sets req.user for accounts whose approval is
// 'approved' (or for the owner). A pending account gets req.pendingUser instead, so every route that needs a
// signed-in member (APIs, file downloads, uploads, chats, secret chats, Drive) answers 401 for it, exactly as for
// a visitor who is not logged in. The pending person can only see their own request status and log out.
// A rejected account's sessions are deleted and it cannot log in again.
//
// Only the owner (users.group_role = 'owner') can list, accept, reject, mute or unmute requests.
export function mountApproval(app, d) {
  const { one, all, run, now, fail, limit, requireUser, onApproved } = d;

  // Test-only: the older automated test suites create many accounts and use them at once. Never honoured in
  // production (the Docker image sets NODE_ENV=production).
  const TEST_AUTO = process.env.CHATDOCK_TEST_AUTO_APPROVE === '1' && process.env.NODE_ENV !== 'production';
  if (TEST_AUTO) console.warn('[test] CHATDOCK_TEST_AUTO_APPROVE=1: new accounts are approved automatically (test mode only).');

  const isOwner = (u) => !!u && !u.bot && u.group_role === 'owner';
  // The owner can never be locked out by this feature.
  const canEnter = (u) => !!u && (u.approval === 'approved' || isOwner(u));
  const requireOwner = (req, _res, next) => {
    if (!isOwner(req.user)) fail(403, 'Only the owner can manage login requests.');
    next();
  };

  const log = (r, user, action, by) => run(
    'INSERT INTO login_request_log (request_id, user_id, username, action, by_id, by_name, at) VALUES (?,?,?,?,?,?,?)',
    r.id, user?.id ?? r.user_id, user?.username || '', action, by?.id ?? null, by?.username || '', now());

  // Called right after a new account is inserted. The very first account (the future owner) is approved at once;
  // everyone else waits in the owner's request box.
  function onNewAccount(userId, { first = false, source = 'signup' } = {}) {
    const u = one('SELECT * FROM users WHERE id = ?', userId);
    const t = now();
    if (first || TEST_AUTO) {
      run("UPDATE users SET approval = 'approved' WHERE id = ?", userId);
      run(`INSERT OR IGNORE INTO login_requests (user_id, status, source, created_at, decided_at) VALUES (?, 'approved', ?, ?, ?)`, userId, source, t, t);
      const r = one('SELECT * FROM login_requests WHERE user_id = ?', userId);
      log(r, u, 'accepted', null);
      return 'approved';
    }
    run("UPDATE users SET approval = 'pending' WHERE id = ?", userId);
    run(`INSERT OR IGNORE INTO login_requests (user_id, status, source, created_at) VALUES (?, 'pending', ?, ?)`, userId, source, t);
    log(one('SELECT * FROM login_requests WHERE user_id = ?', userId), u, 'requested', null);
    return 'pending';
  }

  // What a signed-in but not-yet-approved person may see about themselves.
  const statusOf = (u) => {
    const r = one('SELECT * FROM login_requests WHERE user_id = ?', u.id);
    return { status: u.approval, username: u.username, displayName: u.display_name, requestedAt: r?.created_at || u.created_at };
  };

  const shape = (r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    source: r.source,
    status: r.status,
    muted: !!r.muted,
    requestedAt: r.created_at,
    decidedAt: r.decided_at,
    decidedBy: r.decided_by_name || null,
    mutedAt: r.muted_at,
  });
  const BASE = `SELECT r.*, u.username, u.display_name, b.username AS decided_by_name
                FROM login_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users b ON b.id = r.decided_by`;
  const TAB = {
    pending: "r.status = 'pending' AND r.muted = 0",
    muted: "r.status = 'pending' AND r.muted = 1",
    accepted: "r.status = 'approved'",
    rejected: "r.status = 'rejected'",
  };
  const counts = () => {
    const c = one(`SELECT SUM(status = 'pending' AND muted = 0) AS pending, SUM(status = 'pending' AND muted = 1) AS muted,
                          SUM(status = 'approved') AS accepted, SUM(status = 'rejected') AS rejected FROM login_requests`);
    return { pending: c.pending || 0, muted: c.muted || 0, accepted: c.accepted || 0, rejected: c.rejected || 0 };
  };

  // Small summary for the owner's "You have new login requests" pop-up (muted requests are not counted).
  app.get('/api/login-requests/summary', requireUser, requireOwner, (_req, res) => res.json(counts()));

  app.get('/api/login-requests', requireUser, requireOwner, (req, res) => {
    // Own keys only: inherited names such as "constructor" or "__proto__" are not tabs.
    const tab = typeof req.query.tab === 'string' && Object.hasOwn(TAB, req.query.tab) ? req.query.tab : 'pending';
    const q = String(req.query.q || '').trim().replace(/^@/, '').slice(0, 40);
    const where = [TAB[tab]];
    const args = [];
    if (q) { where.push('(u.username LIKE ? OR u.display_name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
    const order = tab === 'accepted' || tab === 'rejected' ? 'COALESCE(r.decided_at, r.created_at) DESC' : 'r.created_at DESC';
    const rows = all(`${BASE} WHERE ${where.join(' AND ')} ORDER BY ${order}, r.id DESC LIMIT 200`, ...args);
    res.json({ tab, requests: rows.map(shape), counts: counts() });
  });

  // Searchable history of every action.
  app.get('/api/login-requests/history', requireUser, requireOwner, (req, res) => {
    const q = String(req.query.q || '').trim().replace(/^@/, '').slice(0, 40);
    const rows = q
      ? all(`SELECT * FROM login_request_log WHERE username LIKE ? OR by_name LIKE ? OR action LIKE ? ORDER BY id DESC LIMIT 300`, `%${q}%`, `%${q}%`, `${q}%`)
      : all('SELECT * FROM login_request_log ORDER BY id DESC LIMIT 300');
    res.json({ history: rows.map((h) => ({ id: h.id, requestId: h.request_id, username: h.username, action: h.action, by: h.by_name || null, at: h.at })) });
  });

  // Which action is allowed from which state.
  const ALLOWED = {
    accept: (r) => r.status === 'pending' || r.status === 'rejected',
    reject: (r) => r.status === 'pending',
    mute: (r) => r.status === 'pending' && !r.muted,
    unmute: (r) => r.status === 'pending' && !!r.muted,
  };
  app.post('/api/login-requests/:id/:action', requireUser, requireOwner, (req, res) => {
    limit(`lr:${req.user.id}`, 120, 60_000);
    const action = req.params.action;
    // Own keys only: inherited names such as "constructor", "toString", "valueOf" or "__proto__" are refused
    // before anything is read or written.
    if (typeof action !== 'string' || !Object.hasOwn(ALLOWED, action)) fail(404, 'Not found.');
    const r = one('SELECT * FROM login_requests WHERE id = ?', Number(req.params.id));
    if (!r) fail(404, 'Request not found.');
    const target = one('SELECT * FROM users WHERE id = ?', r.user_id);
    if (!target) fail(404, 'That account no longer exists.');
    if (target.id === req.user.id || isOwner(target)) fail(400, 'The owner does not need approval.');
    if (!ALLOWED[action](r)) fail(409, 'This request was already handled. Refresh the list.');
    const t = now();
    const by = req.user;
    if (action === 'accept') {
      run("UPDATE login_requests SET status = 'approved', muted = 0, decided_at = ?, decided_by = ? WHERE id = ?", t, by.id, r.id);
      run("UPDATE users SET approval = 'approved' WHERE id = ?", target.id);
      log(r, target, 'accepted', by);
      try { onApproved?.(one('SELECT * FROM users WHERE id = ?', target.id)); } catch { /* the welcome message is optional */ }
    } else if (action === 'reject') {
      run("UPDATE login_requests SET status = 'rejected', muted = 0, decided_at = ?, decided_by = ? WHERE id = ?", t, by.id, r.id);
      run("UPDATE users SET approval = 'rejected' WHERE id = ?", target.id);
      run('DELETE FROM sessions WHERE user_id = ?', target.id); // no session of a rejected account survives
      log(r, target, 'rejected', by);
    } else if (action === 'mute' || action === 'unmute') {
      const m = action === 'mute';
      run('UPDATE login_requests SET muted = ?, muted_at = ? WHERE id = ?', m ? 1 : 0, m ? t : null, r.id);
      log(r, target, m ? 'muted' : 'unmuted', by);
    }
    res.json({ request: shape(one(`${BASE} WHERE r.id = ?`, r.id)), counts: counts() });
  });

  return { isOwner, canEnter, onNewAccount, statusOf, counts };
}
