// Per-member Google Drive storage for notes (My Notes, General Notes, Academic Materials).
//
// - Each member connects their OWN Google Drive (OAuth 2.0 authorization code + PKCE, server side).
// - Scope: drive.file only (Chat-Dock can see only the files and folders it created itself).
// - The refresh token is stored encrypted (AES-256-GCM, key from TOKEN_ENC_KEY). Tokens never reach the browser.
// - Files are uploaded to the uploader's Drive and stay owned by them. The server keeps only metadata.
// - Downloads are streamed by the server with the owner's access, only to members Chat-Dock allows
//   (recipients don't need Google). Nothing is copied to the server's disk.
// - Disconnecting never deletes anything in Drive.
//
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (same OAuth client as Google sign-in), TOKEN_ENC_KEY (32+ chars),
//      PUBLIC_URL. Redirect URI to register: <PUBLIC_URL>/auth/drive/callback
// Test-only overrides: GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL, GOOGLE_DRIVE_API, GOOGLE_REVOKE_URL, GOOGLE_ISSUERS.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';

const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const REVOKE_URL = process.env.GOOGLE_REVOKE_URL || 'https://oauth2.googleapis.com/revoke';
const API = (process.env.GOOGLE_DRIVE_API || 'https://www.googleapis.com').replace(/\/+$/, '');
const ISSUERS = new Set((process.env.GOOGLE_ISSUERS || 'https://accounts.google.com,accounts.google.com').split(','));
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FOLDERS = { root: 'Chat-Dock', personal: 'Personal Notes', shared: 'Shared Files', academic: 'Academic Materials' };
const FLOW_MS = 10 * 60_000;

export class DriveError extends Error {
  // code: not_connected | reconnect | quota | full | unavailable | missing | other_account | failed
  constructor(code, message, status = 502) { super(message); this.code = code; this.status = status; }
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');
function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
}
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); // Drive query string literal

export function mountDrive(app, d) {
  const { one, all, run, now, fail, limit, requireUser, secureCookie, readCookie, secLog, uploadDir } = d;
  const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
  const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
  const RAW_KEY = process.env.TOKEN_ENC_KEY || '';
  const KEY = RAW_KEY.length >= 32 ? crypto.createHash('sha256').update(RAW_KEY).digest() : null;
  const enabled = () => Boolean(CLIENT_ID && CLIENT_SECRET && KEY);
  if (CLIENT_ID && CLIENT_SECRET && !KEY) console.warn('Google Drive storage is OFF: set TOKEN_ENC_KEY (32+ random characters) to turn it on.');

  // ---------- token encryption
  function seal(text) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
    const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return `v1.${b64url(iv)}.${b64url(c.getAuthTag())}.${b64url(enc)}`;
  }
  function unseal(s) {
    const [v, iv, tag, enc] = String(s || '').split('.');
    if (v !== 'v1') throw new Error('bad token format');
    const dc = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64url'));
    dc.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([dc.update(Buffer.from(enc, 'base64url')), dc.final()]).toString('utf8');
  }

  const accountOf = (userId) => one('SELECT * FROM drive_accounts WHERE user_id = ?', userId);
  const isConnected = (userId) => { const a = accountOf(userId); return !!(a && a.refresh_enc && a.status === 'ok'); };
  const markOk = (userId) => run("UPDATE drive_accounts SET last_ok_at = ?, last_error = '' WHERE user_id = ?", now(), userId);
  const markErr = (userId, msg) => run('UPDATE drive_accounts SET last_error = ?, updated_at = ? WHERE user_id = ?', String(msg).slice(0, 300), now(), userId);

  // ---------- access tokens (memory only, refreshed when needed)
  const cache = new Map(); // userId -> { token, exp }
  async function tokenPost(params) {
    let r;
    try {
      r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    } catch { throw new DriveError('unavailable', 'Google could not be reached. Try again in a moment.', 503); }
    let j = {};
    try { j = await r.json(); } catch { /* */ }
    return { ok: r.ok, status: r.status, j };
  }
  async function accessToken(userId, force = false) {
    const c = cache.get(userId);
    if (!force && c && c.exp > now() + 60_000) return c.token;
    const a = accountOf(userId);
    if (!a || !a.refresh_enc || a.status === 'disconnected') throw new DriveError('not_connected', 'Google Drive is not connected.', 409);
    if (a.status === 'revoked') throw new DriveError('reconnect', 'The Google Drive connection expired or was removed. Please reconnect Google Drive.', 409);
    let refresh;
    try { refresh = unseal(a.refresh_enc); } catch { throw new DriveError('reconnect', 'The Google Drive connection must be renewed. Please reconnect Google Drive.', 409); }
    const r = await tokenPost({ grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
    if (!r.ok) {
      if (r.j.error === 'invalid_grant' || r.status === 400 || r.status === 401) {
        run("UPDATE drive_accounts SET status = 'revoked', refresh_enc = NULL, last_error = ?, updated_at = ? WHERE user_id = ?",
          'Access was revoked or expired', now(), userId);
        cache.delete(userId);
        secLog(userId, 'drive_revoked', r.j.error || String(r.status));
        throw new DriveError('reconnect', 'The Google Drive connection expired or was removed. Please reconnect Google Drive.', 409);
      }
      throw new DriveError('unavailable', 'Google Drive is unavailable right now. Try again in a moment.', 503);
    }
    cache.set(userId, { token: r.j.access_token, exp: now() + (Number(r.j.expires_in) || 3600) * 1000 });
    return r.j.access_token;
  }

  // ---------- Drive API calls with one automatic token refresh + friendly errors
  async function driveFetch(userId, url, opts = {}, { raw = false } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken(userId, attempt > 0);
      let r;
      try {
        r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${token}` } });
      } catch { throw new DriveError('unavailable', 'Google Drive could not be reached. Check the connection and try again.', 503); }
      if (r.status === 401 && attempt === 0) { cache.delete(userId); continue; }
      if (r.ok) { if (raw) return r; const t = await r.text(); return t ? JSON.parse(t) : {}; }
      let j = {};
      try { j = await r.json(); } catch { /* */ }
      const reason = j.error?.errors?.[0]?.reason || j.error?.status || '';
      if (r.status === 404) throw new DriveError('missing', 'This file is no longer in its owner\'s Google Drive (it was deleted or access was removed).', 410);
      if (reason === 'storageQuotaExceeded') throw new DriveError('full', 'Your Google Drive is full. Free up space in Google Drive and try again.', 507);
      if (r.status === 429 || /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(reason)) throw new DriveError('quota', 'Google Drive is busy (usage limit reached). Please try again in a minute.', 429);
      if (r.status === 401 || (r.status === 403 && /insufficient|forbidden|appNotAuthorized|authError/i.test(reason + (j.error?.message || '')))) {
        throw new DriveError('reconnect', 'Chat-Dock no longer has access to this Google Drive. Please reconnect Google Drive.', 409);
      }
      if (r.status === 403) throw new DriveError('missing', 'Access to this file in Google Drive was removed.', 403);
      if (r.status >= 500) throw new DriveError('unavailable', 'Google Drive is unavailable right now. Try again in a moment.', 503);
      throw new DriveError('failed', `Google Drive refused the request (${r.status}).`, 502);
    }
    throw new DriveError('reconnect', 'Please reconnect Google Drive.', 409);
  }

  // ---------- folders: Chat-Dock/{Personal Notes, Shared Files, Academic Materials}, reused if they already exist
  async function findOrCreateFolder(userId, name, parent, knownId) {
    if (knownId) {
      try {
        const f = await driveFetch(userId, `${API}/drive/v3/files/${encodeURIComponent(knownId)}?fields=id,trashed`);
        if (f.id && !f.trashed) return f.id;
      } catch (e) { if (!(e instanceof DriveError) || e.code !== 'missing') throw e; }
    }
    const query = `name = '${q(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false and '${q(parent)}' in parents`;
    const found = await driveFetch(userId, `${API}/drive/v3/files?${new URLSearchParams({ q: query, fields: 'files(id)', pageSize: '1', spaces: 'drive' })}`);
    if (found.files?.length) return found.files[0].id;
    const made = await driveFetch(userId, `${API}/drive/v3/files?fields=id`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent], appProperties: { chathub: 'folder' } }),
    });
    return made.id;
  }
  async function ensureFolders(userId) {
    const a = accountOf(userId);
    let f = {};
    try { f = JSON.parse(a?.folders || '{}'); } catch { f = {}; }
    const out = { root: await findOrCreateFolder(userId, FOLDERS.root, 'root', f.root) };
    for (const k of ['personal', 'shared', 'academic']) out[k] = await findOrCreateFolder(userId, FOLDERS[k], out.root, out.root === f.root ? f[k] : null);
    run('UPDATE drive_accounts SET folders = ?, updated_at = ? WHERE user_id = ?', JSON.stringify(out), now(), userId);
    return out;
  }
  async function folderFor(userId, key) {
    const a = accountOf(userId);
    let f = {};
    try { f = JSON.parse(a?.folders || '{}'); } catch { f = {}; }
    if (!f[key]) f = await ensureFolders(userId);
    return f[key];
  }

  // ---------- upload one file (resumable upload, idempotent through the upload key)
  async function uploadOne(userId, { path: filePath, size, name, mime, folderKey, key }) {
    const folder = await folderFor(userId, folderKey);
    // A retry with the same key reuses the file already created in Drive instead of making a duplicate.
    if (key) {
      const query = `appProperties has { key='nnKey' and value='${q(key)}' } and trashed = false`;
      const ex = await driveFetch(userId, `${API}/drive/v3/files?${new URLSearchParams({ q: query, fields: 'files(id,size)', pageSize: '1', spaces: 'drive' })}`);
      if (ex.files?.length) return { id: ex.files[0].id, folder, reused: true };
    }
    const meta = { name, parents: [folder], mimeType: mime, appProperties: { chathub: 'file', ...(key ? { nnKey: key } : {}) } };
    for (let attempt = 0; attempt < 2; attempt++) {
      const init = await driveFetch(userId, `${API}/upload/drive/v3/files?uploadType=resumable&fields=id`, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mime, 'x-upload-content-length': String(size) },
        body: JSON.stringify(meta),
      }, { raw: true });
      const session = init.headers.get('location');
      if (!session) throw new DriveError('failed', 'Google Drive did not start the upload.', 502);
      try {
        const r = await fetch(session, {
          method: 'PUT', headers: { 'content-type': mime, 'content-length': String(size) },
          body: Readable.toWeb(fs.createReadStream(filePath)), duplex: 'half',
        });
        if (r.ok) { const j = await r.json(); if (j.id) return { id: j.id, folder }; }
        if (r.status < 500 && r.status !== 429) {
          let j = {}; try { j = await r.json(); } catch { /* */ }
          if (j.error?.errors?.[0]?.reason === 'storageQuotaExceeded') throw new DriveError('full', 'Your Google Drive is full. Free up space in Google Drive and try again.', 507);
          throw new DriveError('failed', `The upload to Google Drive failed (${r.status}).`, 502);
        }
      } catch (e) {
        if (e instanceof DriveError) throw e;
        if (attempt) throw new DriveError('unavailable', 'The upload to Google Drive was interrupted. Please try again.', 503);
      }
    }
    throw new DriveError('unavailable', 'The upload to Google Drive failed. Please try again.', 503);
  }

  /**
   * Upload multer files to the member's Drive. Creates `files` rows (status uploading -> ready/failed) and returns
   * their ids. Never reports success before Drive confirmed the file id. Temp files are always removed.
   */
  async function uploadFiles(user, files, folderKey, keys = [], { kindOf, mimeOf, fixName }) {
    const a = accountOf(user.id);
    if (!a || !a.refresh_enc || a.status !== 'ok') {
      throw new DriveError(a?.status === 'revoked' ? 'reconnect' : 'not_connected',
        a?.status === 'revoked' ? 'Your Google Drive connection expired. Reconnect Google Drive to upload.' : 'Connect your Google Drive to upload notes.', 409);
    }
    const ids = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const key = /^[A-Za-z0-9-]{8,64}$/.test(keys[i] || '') ? `${user.id}-${keys[i]}` : null;
        const name = fixName(f.originalname);
        const mime = mimeOf(f.originalname);
        // Same upload key already finished earlier (e.g. a retry after a network error): reuse that row.
        const prev = key ? one("SELECT * FROM files WHERE owner_id = ? AND upload_key = ? AND storage = 'drive' AND status = 'ready' AND post_id IS NULL", user.id, key) : null;
        if (prev) { ids.push(prev.id); continue; }
        const row = Number(run(`INSERT INTO files (owner_id, scope, orig_name, stored_name, mime, fkind, size, created_at, storage, status, upload_key, google_sub)
                                VALUES (?, 'post', ?, '', ?, ?, ?, ?, 'drive', 'uploading', ?, ?)`,
        user.id, name, mime, kindOf(f.originalname), f.size, now(), key, a.google_sub).lastInsertRowid);
        try {
          const up = await uploadOne(user.id, { path: f.path, size: f.size, name, mime, folderKey, key });
          run("UPDATE files SET drive_id = ?, drive_folder = ?, status = 'ready' WHERE id = ?", up.id, up.folder, row);
          ids.push(row);
        } catch (e) {
          run("UPDATE files SET status = 'failed' WHERE id = ?", row);
          markErr(user.id, e.message);
          throw e;
        }
      }
      markOk(user.id);
      return ids;
    } finally {
      // Temporary upload data is always removed before answering (success or failure).
      await Promise.all(files.map((f) => fs.promises.rm(f.path, { force: true }).catch(() => {})));
    }
  }

  // ---------- stream a Drive file to an allowed member
  async function streamDownload(f, res, { inline }) {
    const a = accountOf(f.owner_id);
    if (!a || !a.refresh_enc || a.status !== 'ok') {
      throw new DriveError('owner_disconnected', 'The uploader\'s Google Drive is disconnected, so this file can\'t be opened right now.', 409);
    }
    if (f.google_sub && a.google_sub !== f.google_sub) {
      throw new DriveError('other_account', 'This file is in a different Google account than the one the uploader has connected now.', 409);
    }
    let r;
    try {
      r = await driveFetch(f.owner_id, `${API}/drive/v3/files/${encodeURIComponent(f.drive_id)}?alt=media`, {}, { raw: true });
    } catch (e) {
      if (e instanceof DriveError && e.code === 'missing') run("UPDATE files SET status = 'missing' WHERE id = ?", f.id);
      throw e;
    }
    if (f.status === 'missing') run("UPDATE files SET status = 'ready' WHERE id = ?", f.id);
    markOk(f.owner_id);
    res.set('Content-Type', f.mime);
    const len = r.headers.get('content-length');
    if (len) res.set('Content-Length', len);
    res.set('Cache-Control', 'private, max-age=86400');
    res.attachment(f.orig_name);
    if (inline) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
    await new Promise((resolve) => {
      const s = Readable.fromWeb(r.body);
      s.on('error', () => { res.destroy(); resolve(); });
      res.on('close', () => { s.destroy(); resolve(); });
      s.pipe(res);
    });
  }

  // ---------- OAuth: connect
  const flows = new Map();
  const prune = () => { const t = now(); for (const [k, v] of flows) if (v.until < t) flows.delete(k); };
  const base = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const redirectUri = (req) => `${base(req)}/auth/drive/callback`;
  const done = (res, r) => res.redirect(303, `/drive-done.html?r=${encodeURIComponent(r)}`);

  app.get('/drive/connect', (req, res) => {
    if (!req.user) return res.redirect(303, '/');
    if (!enabled()) return done(res, 'off');
    limit(`drive:${req.user.id}`, 20, 10 * 60_000);
    prune();
    const state = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(48));
    const nonce = b64url(crypto.randomBytes(16));
    flows.set(state, { verifier, nonce, userId: req.user.id, until: now() + FLOW_MS });
    res.cookie('nn_dstate', state, { httpOnly: true, sameSite: 'lax', secure: secureCookie(req), maxAge: FLOW_MS, path: '/' });
    const p = new URLSearchParams({
      client_id: CLIENT_ID, redirect_uri: redirectUri(req), response_type: 'code',
      scope: `openid email ${DRIVE_SCOPE}`, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
      state, nonce, code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
    });
    res.redirect(303, `${AUTH_URL}?${p}`);
  });

  app.get('/auth/drive/callback', async (req, res) => {
    const state = String(req.query.state || '');
    const flow = flows.get(state);
    flows.delete(state);
    res.clearCookie('nn_dstate', { path: '/' });
    if (!flow || flow.until < now() || readCookie(req, 'nn_dstate') !== state || !req.user || req.user.id !== flow.userId) {
      secLog(req.user?.id || null, 'drive_state_rejected', req.ip);
      return done(res, 'expired');
    }
    if (req.query.error) { secLog(req.user.id, 'drive_denied', String(req.query.error).slice(0, 60)); return done(res, 'denied'); }
    const r = await tokenPost({
      grant_type: 'authorization_code', code: String(req.query.code || ''), redirect_uri: redirectUri(req),
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code_verifier: flow.verifier,
    });
    if (!r.ok || !r.j.access_token) { secLog(req.user.id, 'drive_token_failed', r.j.error || String(r.status)); return done(res, 'failed'); }
    const scopes = String(r.j.scope || '').split(/\s+/);
    if (!scopes.includes(DRIVE_SCOPE)) { secLog(req.user.id, 'drive_scope_missing', ''); return done(res, 'noscope'); }
    const idt = decodeJwt(r.j.id_token);
    if (!idt || idt.aud !== CLIENT_ID || !ISSUERS.has(idt.iss) || (idt.exp && idt.exp * 1000 < now()) || (idt.nonce && idt.nonce !== flow.nonce) || !idt.sub) {
      secLog(req.user.id, 'drive_idtoken_rejected', ''); return done(res, 'failed');
    }
    const old = accountOf(req.user.id);
    let refresh = r.j.refresh_token;
    if (!refresh && old?.refresh_enc && old.google_sub === idt.sub) { try { refresh = unseal(old.refresh_enc); } catch { refresh = null; } }
    if (!refresh) { secLog(req.user.id, 'drive_no_refresh', ''); return done(res, 'failed'); }
    const sameAccount = old && old.google_sub === idt.sub;
    run(`INSERT INTO drive_accounts (user_id, google_sub, email, refresh_enc, folders, status, last_ok_at, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ok', ?, '', ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET google_sub = excluded.google_sub, email = excluded.email, refresh_enc = excluded.refresh_enc,
           folders = ?, status = 'ok', last_ok_at = excluded.last_ok_at, last_error = '', updated_at = excluded.updated_at`,
    req.user.id, idt.sub, String(idt.email || '').slice(0, 200), seal(refresh), '{}', now(), now(), now(), sameAccount ? old.folders : '{}');
    cache.set(req.user.id, { token: r.j.access_token, exp: now() + (Number(r.j.expires_in) || 3600) * 1000 });
    try { await ensureFolders(req.user.id); } catch (e) { markErr(req.user.id, e.message); }
    secLog(req.user.id, 'drive_connected', sameAccount ? 'same account' : old ? 'different account' : 'new');
    done(res, 'ok');
  });

  // ---------- status / disconnect / migrate
  app.get('/api/drive', requireUser, (req, res) => {
    const a = accountOf(req.user.id);
    const local = one(`SELECT COUNT(*) AS n FROM files f JOIN posts p ON p.id = f.post_id
                        WHERE p.user_id = ? AND p.kind = 'note' AND f.storage = 'local'`, req.user.id).n;
    const elsewhere = a ? one("SELECT COUNT(*) AS n FROM files WHERE owner_id = ? AND storage = 'drive' AND google_sub IS NOT NULL AND google_sub != ?", req.user.id, a.google_sub).n : 0;
    res.json({
      enabled: enabled(),
      connected: !!(a && a.refresh_enc && a.status === 'ok'),
      status: a?.status || 'none',
      email: a?.email || '',
      lastOkAt: a?.last_ok_at || null,
      problem: a?.last_error || '',
      files: a ? one("SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE owner_id = ? AND storage = 'drive' AND status = 'ready'", req.user.id) : { n: 0, bytes: 0 },
      localNoteFiles: local,
      otherAccountFiles: elsewhere,
    });
  });

  app.post('/api/drive/disconnect', requireUser, async (req, res) => {
    const a = accountOf(req.user.id);
    if (!a) return res.json({ ok: true });
    if (a.refresh_enc) {
      try { await fetch(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: unseal(a.refresh_enc) }) }); } catch { /* best effort */ }
    }
    run("UPDATE drive_accounts SET refresh_enc = NULL, status = 'disconnected', updated_at = ? WHERE user_id = ?", now(), req.user.id);
    cache.delete(req.user.id);
    secLog(req.user.id, 'drive_disconnected', '');
    res.json({ ok: true });
  });

  // Move the member's own note files that are still on the server into their Drive (the "migrate later" path).
  app.post('/api/drive/migrate', requireUser, async (req, res) => {
    limit(`drive-migrate:${req.user.id}`, 5, 60_000);
    if (!isConnected(req.user.id)) fail(409, 'Connect your Google Drive first.');
    const a = accountOf(req.user.id);
    const rows = all(`SELECT f.*, p.section FROM files f JOIN posts p ON p.id = f.post_id
                       WHERE p.user_id = ? AND p.kind = 'note' AND f.storage = 'local' ORDER BY f.id LIMIT 25`, req.user.id);
    let moved = 0; let failed = 0; let lastError = '';
    for (const f of rows) {
      const local = `${uploadDir}/${f.stored_name}`;
      if (!fs.existsSync(local)) { failed++; continue; }
      try {
        const folderKey = f.section === 'personal' ? 'personal' : f.section === 'academic' ? 'academic' : 'shared';
        const up = await uploadOne(req.user.id, { path: local, size: fs.statSync(local).size, name: f.orig_name, mime: f.mime, folderKey, key: `${req.user.id}-mig-${f.id}` });
        run("UPDATE files SET storage = 'drive', drive_id = ?, drive_folder = ?, google_sub = ?, status = 'ready', stored_name = '' WHERE id = ?", up.id, up.folder, a.google_sub, f.id);
        await fs.promises.rm(local, { force: true }).catch(() => {});
        moved++;
      } catch (e) {
        failed++; lastError = e.message;
        if (e instanceof DriveError && ['reconnect', 'full', 'quota'].includes(e.code)) break;
      }
    }
    if (moved) markOk(req.user.id);
    const left = one(`SELECT COUNT(*) AS n FROM files f JOIN posts p ON p.id = f.post_id WHERE p.user_id = ? AND p.kind = 'note' AND f.storage = 'local'`, req.user.id).n;
    secLog(req.user.id, 'drive_migrate', `moved ${moved}, failed ${failed}`);
    res.json({ moved, failed, left, error: lastError });
  });

  return { enabled, isConnected, uploadFiles, streamDownload, accountOf };
}
