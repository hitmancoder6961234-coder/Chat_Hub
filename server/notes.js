// Notes structure: General Notes (everyone), Academic Materials (subjects × Notes/Practical/Assignment, managed by
// owner/admins/authorised members) and My Notes (private to the uploader unless shared with chosen members).
// All permission checks happen here, on the server.
export const SECTIONS = ['general', 'academic', 'personal'];
export const ACATS = ['notes', 'practical', 'assignment'];
export const PERMS = {
  subjects: 'Create, rename, archive and delete subjects',
  materials_add: 'Add academic materials',
  materials_edit: 'Edit and move academic materials',
  materials_delete: 'Delete academic materials',
};

export function mountNotes(app, d) {
  const { one, all, run, now, fail, limit, requireUser, str, publicUser, secLog } = d;

  const isOwner = (u) => u?.group_role === 'owner';
  const isAdmin = (u) => !!u && (u.role === 'admin' || isOwner(u));      // site admins + the owner
  const permsOf = (u) => {
    if (!u) return {};
    if (isAdmin(u)) return Object.fromEntries(Object.keys(PERMS).map((p) => [p, true]));
    const have = new Set(all('SELECT perm FROM user_perms WHERE user_id = ?', u.id).map((r) => r.perm));
    return Object.fromEntries(Object.keys(PERMS).map((p) => [p, have.has(p)]));
  };
  const can = (u, perm) => isAdmin(u) || !!one('SELECT 1 FROM user_perms WHERE user_id = ? AND perm = ?', u.id, perm);
  const canManageAuthorities = (u) => isAdmin(u);

  // SQL that hides other members' private notes. Use with the posts alias `p`.
  const visibleSql = (viewerId) => [
    `(p.section != 'personal' OR p.user_id = ? OR EXISTS (SELECT 1 FROM note_shares s WHERE s.post_id = p.id AND s.recipient_id = ? AND s.status = 'active'))`,
    [viewerId || 0, viewerId || 0],
  ];
  const canSeePost = (viewerId, p) => {
    if (!p) return false;
    if (p.section !== 'personal' || p.user_id === viewerId) return true;
    return !!one("SELECT 1 FROM note_shares WHERE post_id = ? AND recipient_id = ? AND status = 'active'", p.id, viewerId);
  };
  // Who may edit / delete a post (all kinds). Returns true/false.
  const canEditPost = (u, p) => {
    if (p.kind === 'note' && p.section === 'personal') return p.user_id === u.id;
    if (p.kind === 'note' && p.section === 'academic') return p.user_id === u.id || can(u, 'materials_edit');
    return p.user_id === u.id || u.role === 'admin';
  };
  const canDeletePost = (u, p) => {
    if (p.kind === 'note' && p.section === 'personal') return p.user_id === u.id;
    if (p.kind === 'note' && p.section === 'academic') return p.user_id === u.id || can(u, 'materials_delete');
    return p.user_id === u.id || u.role === 'admin';
  };

  // ---------- subjects
  const subjectShape = (s) => ({ id: s.id, name: s.name, status: s.status, createdAt: s.created_at, counts: { notes: s.c_notes || 0, practical: s.c_practical || 0, assignment: s.c_assignment || 0 } });
  app.get('/api/subjects', requireUser, (req, res) => {
    const wantArchived = req.query.archived === '1' && can(req.user, 'subjects');
    const qtext = String(req.query.q || '').trim().slice(0, 60);
    const rows = all(`SELECT s.*,
        (SELECT COUNT(*) FROM posts p WHERE p.subject_id = s.id AND p.section = 'academic' AND p.acat = 'notes') AS c_notes,
        (SELECT COUNT(*) FROM posts p WHERE p.subject_id = s.id AND p.section = 'academic' AND p.acat = 'practical') AS c_practical,
        (SELECT COUNT(*) FROM posts p WHERE p.subject_id = s.id AND p.section = 'academic' AND p.acat = 'assignment') AS c_assignment
      FROM subjects s WHERE ${wantArchived ? '1' : "s.status = 'active'"} ${qtext ? 'AND s.name LIKE ?' : ''} ORDER BY s.status, s.name COLLATE NOCASE`,
    ...(qtext ? [`%${qtext}%`] : []));
    res.json({ subjects: rows.map(subjectShape), perms: permsOf(req.user) });
  });
  const subjectName = (v) => {
    const n = str(v, 60, { required: true, name: 'Subject name' }).replace(/\s+/g, ' ');
    if (n.length < 2) fail(400, 'Subject name is too short.');
    return n;
  };
  app.post('/api/subjects', requireUser, (req, res) => {
    if (!can(req.user, 'subjects')) fail(403, 'Only the owner, admins and members allowed to manage subjects can add subjects.');
    limit(`subj:${req.user.id}`, 30, 60_000);
    const name = subjectName(req.body?.name);
    const dup = one('SELECT * FROM subjects WHERE name = ? COLLATE NOCASE', name);
    if (dup) fail(409, dup.status === 'archived' ? `"${dup.name}" exists but is archived. Restore it instead.` : `"${dup.name}" already exists.`);
    const id = Number(run('INSERT INTO subjects (name, created_by, created_at, updated_at) VALUES (?,?,?,?)', name, req.user.id, now(), now()).lastInsertRowid);
    secLog(req.user.id, 'subject_created', name);
    res.json({ subject: subjectShape(one('SELECT * FROM subjects WHERE id = ?', id)) });
  });
  app.patch('/api/subjects/:id', requireUser, (req, res) => {
    if (!can(req.user, 'subjects')) fail(403, 'Not allowed to manage subjects.');
    const s = one('SELECT * FROM subjects WHERE id = ?', Number(req.params.id));
    if (!s) fail(404, 'Subject not found.');
    const b = req.body || {};
    if (b.name !== undefined) {
      const name = subjectName(b.name);
      const dup = one('SELECT id FROM subjects WHERE name = ? COLLATE NOCASE AND id != ?', name, s.id);
      if (dup) fail(409, 'Another subject already has that name.');
      run('UPDATE subjects SET name = ?, updated_at = ? WHERE id = ?', name, now(), s.id);
      secLog(req.user.id, 'subject_renamed', `${s.name} -> ${name}`);
    }
    if (b.status !== undefined) {
      if (!['active', 'archived'].includes(b.status)) fail(400, 'Bad status.');
      run('UPDATE subjects SET status = ?, updated_at = ? WHERE id = ?', b.status, now(), s.id);
      secLog(req.user.id, b.status === 'archived' ? 'subject_archived' : 'subject_restored', s.name);
    }
    res.json({ subject: subjectShape(one('SELECT * FROM subjects WHERE id = ?', s.id)) });
  });
  // Deleting a subject never deletes materials or Drive files: its materials move to General Notes.
  app.delete('/api/subjects/:id', requireUser, (req, res) => {
    if (!can(req.user, 'subjects')) fail(403, 'Not allowed to manage subjects.');
    const s = one('SELECT * FROM subjects WHERE id = ?', Number(req.params.id));
    if (!s) return res.json({ ok: true, moved: 0 });
    const moved = Number(run(`UPDATE posts SET section = 'general', subject_id = NULL, acat = '',
                               category = CASE WHEN category = '' THEN ? ELSE category END WHERE subject_id = ?`, s.name, s.id).changes);
    run('DELETE FROM subjects WHERE id = ?', s.id);
    secLog(req.user.id, 'subject_deleted', `${s.name} (${moved} materials moved to General Notes)`);
    res.json({ ok: true, moved });
  });

  // ---------- authorities (owner + site admins manage them)
  app.get('/api/notes/authorities', requireUser, (req, res) => {
    if (!canManageAuthorities(req.user)) fail(403, 'Only the owner and admins can manage authorities.');
    const rows = all('SELECT user_id, perm FROM user_perms');
    const map = {};
    for (const r of rows) (map[r.user_id] ||= []).push(r.perm);
    const users = all('SELECT * FROM users WHERE bot = 0 ORDER BY created_at').map((u) => ({ ...publicUser(u, req.user), notesAdmin: isAdmin(u) }));
    res.json({ perms: PERMS, granted: map, users });
  });
  app.put('/api/notes/authorities/:userId', requireUser, (req, res) => {
    if (!canManageAuthorities(req.user)) fail(403, 'Only the owner and admins can manage authorities.');
    const u = one('SELECT * FROM users WHERE id = ? AND bot = 0', Number(req.params.userId));
    if (!u) fail(404, 'Member not found.');
    const want = new Set((Array.isArray(req.body?.perms) ? req.body.perms : []).filter((p) => PERMS[p]));
    const had = new Set(all('SELECT perm FROM user_perms WHERE user_id = ?', u.id).map((r) => r.perm));
    for (const p of had) if (!want.has(p)) { run('DELETE FROM user_perms WHERE user_id = ? AND perm = ?', u.id, p); secLog(req.user.id, 'perm_revoked', `${p} @${u.username}`); }
    for (const p of want) if (!had.has(p)) { run('INSERT INTO user_perms (user_id, perm, granted_by, granted_at) VALUES (?,?,?,?)', u.id, p, req.user.id, now()); secLog(req.user.id, 'perm_granted', `${p} @${u.username}`); }
    res.json({ perms: [...want] });
  });

  // ---------- sharing My Notes with chosen members (read-only, through Chat-Dock)
  const notePost = (id) => one("SELECT * FROM posts WHERE id = ? AND kind = 'note'", Number(id));
  app.get('/api/notes/:id/shares', requireUser, (req, res) => {
    const p = notePost(req.params.id);
    if (!p || p.section !== 'personal' || (p.user_id !== req.user.id && !isAdmin(req.user))) fail(404, 'Note not found.');
    const rows = all(`SELECT u.*, s.level AS s_level, s.granted_at AS s_granted FROM note_shares s JOIN users u ON u.id = s.recipient_id
                       WHERE s.post_id = ? AND s.status = 'active' ORDER BY s.granted_at`, p.id);
    res.json({ shares: rows.map((r) => ({ user: publicUser(r, req.user), level: r.s_level, grantedAt: r.s_granted })) });
  });
  app.post('/api/notes/:id/shares', requireUser, (req, res) => {
    limit(`share:${req.user.id}`, 60, 60_000);
    const p = notePost(req.params.id);
    if (!p || p.section !== 'personal' || p.user_id !== req.user.id) fail(403, 'Only the owner of a private note can share it.');
    const uname = String(req.body?.username || '').trim().replace(/^@/, '');
    const u = one('SELECT * FROM users WHERE username = ? AND bot = 0', uname);
    if (!u) fail(404, `No member called @${uname}.`);
    if (u.id === req.user.id) fail(400, 'That is you.');
    run(`INSERT INTO note_shares (post_id, owner_id, recipient_id, level, status, granted_at, revoked_at) VALUES (?,?,?,'read','active',?,NULL)
         ON CONFLICT(post_id, recipient_id) DO UPDATE SET status = 'active', granted_at = excluded.granted_at, revoked_at = NULL`, p.id, req.user.id, u.id, now());
    secLog(req.user.id, 'share_granted', `note ${p.id} -> @${u.username}`);
    res.json({ ok: true, user: publicUser(u, req.user) });
  });
  app.delete('/api/notes/:id/shares/:userId', requireUser, (req, res) => {
    const p = notePost(req.params.id);
    if (!p || p.section !== 'personal' || (p.user_id !== req.user.id && !isAdmin(req.user))) fail(403, 'Only the note owner or an admin can remove access.');
    run("UPDATE note_shares SET status = 'revoked', revoked_at = ? WHERE post_id = ? AND recipient_id = ?", now(), p.id, Number(req.params.userId));
    secLog(req.user.id, 'share_revoked', `note ${p.id} -/-> user ${req.params.userId}`);
    res.json({ ok: true });
  });

  // ---------- owner/admin overview: Drive health + security events
  app.get('/api/notes/health', requireUser, (req, res) => {
    if (!isAdmin(req.user)) fail(403, 'Admins only.');
    const st = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM drive_accounts GROUP BY status').map((r) => [r.status, r.n]));
    const files = Object.fromEntries(all("SELECT storage || ':' || status AS k, COUNT(*) AS n FROM files WHERE scope = 'post' GROUP BY k").map((r) => [r.k, r.n]));
    const events = all('SELECT l.*, u.username FROM security_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 40')
      .map((e) => ({ at: e.at, user: e.username || null, event: e.event, detail: e.detail }));
    const since = new Date(now() - 6 * 86400_000).toISOString().slice(0, 10);
    const ops = { upload: {}, download: {} };
    for (const r of all('SELECT kind, code, SUM(n) AS n FROM drive_stats WHERE day >= ? GROUP BY kind, code', since)) (ops[r.kind] ||= {})[r.code] = r.n;
    const lastOk = one('SELECT MAX(last_ok_at) AS t FROM drive_accounts').t || null;
    const problems = one("SELECT COUNT(*) AS n FROM drive_accounts WHERE last_error != '' AND status = 'ok'").n;
    const unattached = one("SELECT COUNT(*) AS n FROM files WHERE storage = 'drive' AND post_id IS NULL AND status = 'ready'").n;
    res.json({ accounts: st, files, events, ops, lastOk, problems, unattached });
  });

  return { isAdmin, permsOf, can, visibleSql, canSeePost, canEditPost, canDeletePost };
}
