// Owner pinned in the server settings (1.9). Optional: without CHATDOCK_OWNER nothing changes (the first admin
// becomes owner, as before).
//
//   CHATDOCK_OWNER                 the owner's username (letters, numbers, _). Only this account can ever be owner.
//   CHATDOCK_OWNER_RENAME_FROM     optional, one time: the CURRENT owner's username. If the pinned account does not
//                                  exist yet, that owner account is renamed to CHATDOCK_OWNER (same account, same
//                                  password, posts and chats); the old name is retired. Ignored once the pinned
//                                  account exists, so it is safe to leave set.
//   CHATDOCK_OWNER_PASSWORD_HASH   optional token made by scripts/owner-password-hash.mjs on the owner's own PC.
//                                  Used only to CREATE the owner account if it does not exist yet. It is a one-way
//                                  scrypt hash (base64url-wrapped so it needs no escaping in Docker files); the real
//                                  password is never stored or sent anywhere.
//
// With a pinned owner:
// - at every start that account is made owner + site admin + approved; anyone else holding "owner" becomes admin;
// - nobody can sign up with (or rename to) the owner's username, in any upper/lower case;
// - the first sign-up on an empty database no longer becomes admin or skips approval;
// - the owner cannot rename itself away from the pinned name, and nobody can change the owner's site role.
import crypto from 'node:crypto';

export function ownerConfig(usernameProblem) {
  const name = String(process.env.CHATDOCK_OWNER || '').trim().replace(/^@/, '');
  const token = String(process.env.CHATDOCK_OWNER_PASSWORD_HASH || '').trim();
  const renameFrom = String(process.env.CHATDOCK_OWNER_RENAME_FROM || '').trim().replace(/^@/, '');
  if (!name) {
    if (token) throw new Error('CHATDOCK_OWNER_PASSWORD_HASH is set but CHATDOCK_OWNER is empty.');
    if (renameFrom) throw new Error('CHATDOCK_OWNER_RENAME_FROM is set but CHATDOCK_OWNER is empty.');
    return null;
  }
  if (renameFrom && token) throw new Error('Use CHATDOCK_OWNER_RENAME_FROM or CHATDOCK_OWNER_PASSWORD_HASH, not both.');
  const problem = usernameProblem(name);
  if (problem) throw new Error(`CHATDOCK_OWNER "${name}" is not a valid username: ${problem}`);
  let passHash = null;
  if (token) {
    let decoded = '';
    try { decoded = Buffer.from(token, 'base64url').toString('utf8'); } catch { decoded = ''; }
    const m = /^scrypt\$([A-Za-z0-9+/]+={0,2})\$([A-Za-z0-9+/]+={0,2})$/.exec(decoded);
    if (!m || Buffer.from(m[1], 'base64').length !== 16 || Buffer.from(m[2], 'base64').length !== 64) {
      throw new Error('CHATDOCK_OWNER_PASSWORD_HASH is not a token made by scripts/owner-password-hash.mjs.');
    }
    passHash = decoded;
  }
  return { name, passHash, renameFrom: renameFrom || null };
}

export function makeOwnerPin(cfg, { one, run, now }) {
  const pinned = !!cfg;
  const isPinnedName = (u) => pinned && String(u || '').replace(/^@/, '').toLowerCase() === cfg.name.toLowerCase();

  // Runs at start-up (after the database and the bot exist). Returns a short status line for the log.
  function apply() {
    if (!pinned) return null;
    let u = one('SELECT * FROM users WHERE username = ?', cfg.name); // username column is COLLATE NOCASE
    const t = now();
    let renamed = '';
    if (!u && cfg.renameFrom) {
      const old = one('SELECT * FROM users WHERE username = ?', cfg.renameFrom);
      if (!old) return `CHATDOCK_OWNER_RENAME_FROM: no account "${cfg.renameFrom}" and no "${cfg.name}". Nothing renamed; there is no owner.`;
      if (old.group_role !== 'owner' || old.bot) throw new Error(`CHATDOCK_OWNER_RENAME_FROM "${cfg.renameFrom}" is not the current owner. Nothing renamed.`);
      run('UPDATE users SET username = ? WHERE id = ?', cfg.name, old.id);
      run('INSERT OR REPLACE INTO retired_usernames (name, user_id, retired_at) VALUES (?,?,?)', old.username, old.id, t);
      u = one('SELECT * FROM users WHERE id = ?', old.id);
      renamed = ` (renamed from @${old.username}; the old name is retired)`;
    }
    if (!u && cfg.passHash) {
      const info = run(
        `INSERT INTO users (username, display_name, avatar_seed, pass_hash, recovery_hash, role, created_at, last_seen, approval, group_role)
         VALUES (?, ?, ?, ?, ?, 'admin', ?, ?, 'approved', 'owner')`,
        cfg.name, cfg.name, crypto.randomBytes(6).toString('hex'), cfg.passHash,
        crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex'), t, t);
      u = one('SELECT * FROM users WHERE id = ?', Number(info.lastInsertRowid));
    }
    // Only the pinned account may be owner; anyone else who held it stays staff as a group admin.
    run("UPDATE users SET group_role = 'admin' WHERE group_role = 'owner' AND (? IS NULL OR id != ?)", u?.id ?? null, u?.id ?? null);
    if (!u) return `Owner "${cfg.name}" is pinned but the account does not exist yet (set CHATDOCK_OWNER_PASSWORD_HASH to create it). There is no owner until then.`;
    if (u.bot) throw new Error(`CHATDOCK_OWNER "${cfg.name}" is the bot account.`);
    run("UPDATE users SET group_role = 'owner', role = 'admin', approval = 'approved' WHERE id = ?", u.id);
    const r = one('SELECT * FROM login_requests WHERE user_id = ?', u.id);
    if (!r) {
      const info = run("INSERT INTO login_requests (user_id, status, source, created_at, decided_at) VALUES (?, 'approved', 'system', ?, ?)", u.id, u.created_at, t);
      run("INSERT INTO login_request_log (request_id, user_id, username, action, at) VALUES (?, ?, ?, 'accepted', ?)", Number(info.lastInsertRowid), u.id, u.username, t);
    } else if (r.status !== 'approved') {
      run("UPDATE login_requests SET status = 'approved', muted = 0, decided_at = ? WHERE id = ?", t, r.id);
      run("INSERT INTO login_request_log (request_id, user_id, username, action, at) VALUES (?, ?, ?, 'accepted', ?)", r.id, u.id, u.username, t);
    }
    return `Owner pinned: @${u.username}${renamed}.`;
  }

  return { pinned, isPinnedName, apply, name: cfg?.name || null };
}
