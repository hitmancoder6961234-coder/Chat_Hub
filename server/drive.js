// Per-member Google Drive storage for notes (My Notes, General Notes, Academic Materials).
//
// - Each member connects their OWN Google Drive (OAuth 2.0 authorization code + PKCE, server side).
//   One Google account can be connected to one Chat-Dock member at a time (matched by Google's stable `sub`).
// - Scope: drive.file only (Chat-Dock can see only the files and folders it created itself).
// - The refresh token is stored encrypted (AES-256-GCM, key from TOKEN_ENC_KEY). Tokens never reach the browser.
// - Files are uploaded to the uploader's Drive and stay owned by them. The server keeps only metadata.
//   Folders: Chat-Dock/{Personal Notes, Shared Files, Academic Materials/<Subject>/{Notes, Practicals, Assignments}}.
// - Uploads are a recoverable, state-based workflow: files row "uploading" -> "ready" (in Drive, not yet attached
//   to a note) -> attached (post_id set). Retries with the same upload key never create a second Drive file, and
//   uploads that never got attached stay listed for the uploader to recover.
// - Downloads are streamed by the server with the owner's access, only to members Chat-Dock allows
//   (recipients don't need Google). Nothing is copied to the server's disk.
// - Disconnecting never deletes anything in Drive.
//
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (same OAuth client as Google sign-in), TOKEN_ENC_KEY (32+ chars),
//      PUBLIC_URL. Redirect URI to register: <PUBLIC_URL>/auth/drive/callback
// Optional: DRIVE_TIMEOUT_MS (base time limit for Google calls, default 20000).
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
const ACAT_FOLDER = { notes: 'Notes', practical: 'Practicals', assignment: 'Assignments' };
const FILE_FIELDS = 'id,name,mimeType,size,parents,trashed,owners(me)';
const FLOW_MS = 10 * 60_000;
// Time limits for Google calls. A hung connection must never freeze an upload or a download.
const BASE_MS = Math.max(500, Number(process.env.DRIVE_TIMEOUT_MS) || 20_000);
const TIMEOUT = { token: BASE_MS, api: BASE_MS * 1.5, stall: BASE_MS * 3, uploadMin: BASE_MS * 6, uploadMax: 20 * 60_000 };

export class DriveError extends Error {
  // code: not_connected | reconnect | quota | full | unavailable | timeout | missing | parent_missing | verify_failed
  //       | owner_disconnected | other_account | empty | failed
  constructor(code, message, status = 502) { super(message); this.code = code; this.status = status; }
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');
function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
}
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); // Drive query string literal
const folderName = (s) => String(s || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'Subject';
const isTimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.cause?.name === 'TimeoutError';
const timeoutError = () => new DriveError('timeout', 'Google Drive took too long to respond. Please try again.', 504);

// Runs fn after the previous call with the same key has finished (per-member folder setup, token refresh).
function serial(map, key, fn) {
  const prev = map.get(key) || Promise.resolve();
  const p = prev.catch(() => {}).then(fn);
  const tail = p.catch(() => {});
  map.set(key, tail);
  tail.then(() => { if (map.get(key) === tail) map.delete(key); });
  return p;
}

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
  // Daily success / failure counters for the owner's health page (no file names, no personal data).
  const bump = (kind, code) => {
    try {
      run(`INSERT INTO drive_stats (day, kind, code, n) VALUES (?, ?, ?, 1)
           ON CONFLICT(day, kind, code) DO UPDATE SET n = n + 1`, new Date(now()).toISOString().slice(0, 10), kind, String(code || 'error').slice(0, 30));
    } catch { /* stats must never break a request */ }
  };

  async function timedFetch(url, opts, ms) {
    try {
      return await fetch(url, { ...opts, signal: opts.signal || AbortSignal.timeout(ms) });
    } catch (e) {
      if (isTimeout(e)) throw timeoutError();
      throw new DriveError('unavailable', 'Google Drive could not be reached. Check the connection and try again.', 503);
    }
  }

  // ---------- access tokens (memory only). One refresh at a time per member: concurrent requests share it.
  const cache = new Map();      // userId -> { token, exp }
  const refreshing = new Map(); // userId -> Promise<token>
  async function tokenPost(params) {
    const r = await timedFetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) }, TIMEOUT.token);
    let j = {};
    try { j = await r.json(); } catch { /* */ }
    return { ok: r.ok, status: r.status, j };
  }
  async function refreshNow(userId) {
    const a = accountOf(userId);
    if (!a || !a.refresh_enc || a.status === 'disconnected') throw new DriveError('not_connected', 'Google Drive is not connected.', 409);
    if (a.status === 'revoked') throw new DriveError('reconnect', 'The Google Drive connection expired or was removed. Please reconnect Google Drive.', 409);
    let refresh;
    try { refresh = unseal(a.refresh_enc); } catch { throw new DriveError('reconnect', 'The Google Drive connection must be renewed. Please reconnect Google Drive.', 409); }
    const r = await tokenPost({ grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
    if (!r.ok) {
      if (r.j.error === 'invalid_grant') {
        // Only this member's own connection is marked as revoked; the encrypted token is removed.
        run("UPDATE drive_accounts SET status = 'revoked', refresh_enc = NULL, last_error = ?, updated_at = ? WHERE user_id = ? AND refresh_enc = ?",
          'Access was revoked or expired', now(), userId, a.refresh_enc);
        cache.delete(userId);
        secLog(userId, 'drive_revoked', r.j.error);
        throw new DriveError('reconnect', 'The Google Drive connection expired or was removed. Please reconnect Google Drive.', 409);
      }
      if (r.j.error === 'invalid_client' || r.j.error === 'unauthorized_client') {
        // Server configuration problem (wrong client id/secret): do not blame or disconnect the member.
        secLog(null, 'drive_client_config_error', r.j.error);
        throw new DriveError('unavailable', 'Google Drive is not set up correctly on this server. Please tell the site owner.', 503);
      }
      throw new DriveError('unavailable', 'Google Drive is unavailable right now. Try again in a moment.', 503);
    }
    cache.set(userId, { token: r.j.access_token, exp: now() + (Number(r.j.expires_in) || 3600) * 1000 });
    return r.j.access_token;
  }
  function accessToken(userId) {
    const c = cache.get(userId);
    if (c && c.exp > now() + 60_000) return Promise.resolve(c.token);
    let p = refreshing.get(userId);
    if (!p) {
      p = refreshNow(userId).finally(() => refreshing.delete(userId));
      refreshing.set(userId, p);
    }
    return p;
  }

  // ---------- Drive API calls with one automatic token renewal + friendly errors
  function driveErrorFor(status, j) {
    const reason = j.error?.errors?.[0]?.reason || j.error?.status || '';
    if (status === 404) return new DriveError('missing', 'This file is no longer in its owner\'s Google Drive (it was deleted or access was removed).', 410);
    if (reason === 'storageQuotaExceeded') return new DriveError('full', 'Your Google Drive is full. Free up space in Google Drive and try again.', 507);
    if (status === 429 || /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(reason)) return new DriveError('quota', 'Google Drive is busy (usage limit reached). Please try again in a minute.', 429);
    if (status === 401 || (status === 403 && /insufficient|forbidden|appNotAuthorized|authError/i.test(reason + (j.error?.message || '')))) {
      return new DriveError('reconnect', 'Chat-Dock no longer has access to this Google Drive. Please reconnect Google Drive.', 409);
    }
    if (status === 403) return new DriveError('missing', 'Access to this file in Google Drive was removed.', 403);
    if (status >= 500) return new DriveError('unavailable', 'Google Drive is unavailable right now. Try again in a moment.', 503);
    return new DriveError('failed', `Google Drive refused the request (${status}).`, 502);
  }
  async function driveFetch(userId, url, opts = {}, { raw = false, ms = TIMEOUT.api } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken(userId);
      const r = await timedFetch(url, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${token}` } }, ms);
      if (r.status === 401 && attempt === 0) {
        // Token no longer valid: renew once (unless another request already renewed it meanwhile).
        if (cache.get(userId)?.token === token) cache.delete(userId);
        continue;
      }
      if (r.ok) {
        if (raw) return r;
        try { const t = await r.text(); return t ? JSON.parse(t) : {}; } catch (e) { if (isTimeout(e)) throw timeoutError(); throw new DriveError('unavailable', 'Google Drive sent an incomplete answer. Please try again.', 503); }
      }
      let j = {};
      try { j = await r.json(); } catch { /* */ }
      throw driveErrorFor(r.status, j);
    }
    throw new DriveError('reconnect', 'Please reconnect Google Drive.', 409);
  }
  const getMeta = (userId, id) => driveFetch(userId, `${API}/drive/v3/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(FILE_FIELDS)}`);

  // ---------- folders (reused, recreated when deleted, never duplicated: one setup at a time per member)
  const folderLocks = new Map();
  const loadFolders = (userId) => { try { return JSON.parse(accountOf(userId)?.folders || '{}'); } catch { return {}; } };
  const saveFolders = (userId, f) => run('UPDATE drive_accounts SET folders = ?, updated_at = ? WHERE user_id = ?', JSON.stringify(f), now(), userId);
  const idOf = (v) => (v && typeof v === 'object' ? v.id : v) || null;

  async function findOrCreateFolder(userId, { name, marker }, parent, knownId) {
    if (knownId) {
      try {
        const f = await getMeta(userId, knownId);
        if (f.id && !f.trashed && (parent === 'root' || (f.parents || []).includes(parent))) return f.id;
      } catch (e) { if (!(e instanceof DriveError) || e.code !== 'missing') throw e; }
    }
    // Found by our own marker first (survives renames), then by name (folders made by older versions).
    for (const cond of [`appProperties has { key='nnFolder' and value='${q(marker)}' }`, `name = '${q(name)}'`]) {
      const query = `${cond} and mimeType = '${FOLDER_MIME}' and trashed = false and '${q(parent)}' in parents`;
      const found = await driveFetch(userId, `${API}/drive/v3/files?${new URLSearchParams({ q: query, fields: 'files(id)', pageSize: '1', spaces: 'drive' })}`);
      if (found.files?.length) return found.files[0].id;
    }
    const made = await driveFetch(userId, `${API}/drive/v3/files?fields=id`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent], appProperties: { chathub: 'folder', nnFolder: marker } }),
    });
    return made.id;
  }
  // The chain of folders for an upload target.
  function stepsFor(target) {
    const steps = [{ key: 'root', name: FOLDERS.root, marker: 'root' }];
    if (target.kind === 'personal') steps.push({ key: 'personal', name: FOLDERS.personal, marker: 'personal' });
    else if (target.kind === 'academic') {
      steps.push({ key: 'academic', name: FOLDERS.academic, marker: 'academic' });
      if (target.subjectId) {
        steps.push({ key: `s${target.subjectId}`, name: folderName(target.subjectName), marker: `subj-${target.subjectId}`, rename: true });
        if (ACAT_FOLDER[target.acat]) steps.push({ key: `s${target.subjectId}:${target.acat}`, name: ACAT_FOLDER[target.acat], marker: `subj-${target.subjectId}-${target.acat}` });
      }
    } else steps.push({ key: 'shared', name: FOLDERS.shared, marker: 'shared' });
    return steps;
  }
  // Returns the folder id for the target. verify=true re-checks every level in Drive (after "parent not found").
  function resolveFolder(userId, target, { verify = false } = {}) {
    return serial(folderLocks, userId, async () => {
      const f = loadFolders(userId);
      let parent = 'root';
      let changed = false;
      for (const step of stepsFor(target)) {
        const cur = f[step.key];
        let id = idOf(cur);
        if (!id || verify) {
          const got = await findOrCreateFolder(userId, step, parent, id);
          if (got !== id) changed = true;
          id = got;
        }
        // Subject renamed in Chat-Dock: rename its Drive folder too (same folder, nothing moved).
        if (step.rename && cur && typeof cur === 'object' && cur.name !== step.name) {
          try {
            await driveFetch(userId, `${API}/drive/v3/files/${encodeURIComponent(id)}?fields=id`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: step.name }) });
          } catch (e) { if (e instanceof DriveError && e.code === 'missing') { saveFolders(userId, { ...f, [step.key]: null }); throw new DriveError('parent_missing', 'folder missing', 409); } }
          changed = true;
        }
        const val = step.rename ? { id, name: step.name } : id;
        if (JSON.stringify(f[step.key]) !== JSON.stringify(val)) { f[step.key] = val; changed = true; }
        parent = id;
      }
      if (changed) saveFolders(userId, f);
      return parent;
    });
  }
  const ensureFolders = async (userId) => {
    for (const kind of ['personal', 'shared', 'academic']) await resolveFolder(userId, { kind }, { verify: true });
  };

  // ---------- upload one file: resumable upload, idempotent through the upload key, verified afterwards
  function problemsOf(meta, { folder, size }) {
    const p = [];
    if (!meta.id) p.push('no id');
    if (!(meta.parents || []).includes(folder)) p.push('parent folder');
    if (Number(meta.size) !== Number(size)) p.push('size');
    if (!Array.isArray(meta.owners) || !meta.owners.some((o) => o.me)) p.push('owner');
    return p;
  }
  async function verified(userId, meta, expect) {
    // The upload answer should already carry these fields; ask Drive again if any is missing.
    let m = meta;
    if (m.id && (m.parents === undefined || m.size === undefined || m.owners === undefined)) m = await getMeta(userId, m.id);
    const p = problemsOf(m, expect);
    if (p.length) {
      secLog(userId, 'drive_upload_mismatch', `${p.join(', ')} (file ${m.id || '?'})`);
      const e = new DriveError('verify_failed', 'Google Drive did not store the file as expected, so the upload was stopped. Please try again.', 502);
      e.driveId = m.id || null;
      throw e;
    }
    return m;
  }
  async function uploadOne(userId, { path: filePath, size, name, mime, target, key }) {
    for (let pass = 0; pass < 2; pass++) {
      const folder = await resolveFolder(userId, target, { verify: pass > 0 });
      try {
        // A retry with the same key reuses the file already created in Drive instead of making a duplicate.
        if (key) {
          const query = `appProperties has { key='nnKey' and value='${q(key)}' } and trashed = false`;
          const ex = await driveFetch(userId, `${API}/drive/v3/files?${new URLSearchParams({ q: query, fields: `files(${FILE_FIELDS})`, pageSize: '1', spaces: 'drive' })}`);
          if (ex.files?.length) {
            const m = ex.files[0];
            // The earlier copy must be complete; if it sits in another (older) folder that's fine, it is still the uploader's.
            if (Number(m.size) === Number(size) && (m.owners || []).some((o) => o.me)) return { id: m.id, folder: (m.parents || [])[0] || folder, reused: true };
          }
        }
        const meta = { name, parents: [folder], mimeType: mime, appProperties: { chathub: 'file', ...(key ? { nnKey: key } : {}) } };
        for (let attempt = 0; attempt < 2; attempt++) {
          let init;
          try {
            init = await driveFetch(userId, `${API}/upload/drive/v3/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mime, 'x-upload-content-length': String(size) },
              body: JSON.stringify(meta),
            }, { raw: true });
          } catch (e) {
            // The target folder was deleted in Drive since we last used it.
            if (e instanceof DriveError && e.code === 'missing') throw new DriveError('parent_missing', 'folder missing', 409);
            throw e;
          }
          const session = init.headers.get('location');
          if (!session) throw new DriveError('failed', 'Google Drive did not start the upload.', 502);
          let r;
          try {
            r = await fetch(session, {
              method: 'PUT', headers: { 'content-type': mime, 'content-length': String(size) },
              body: Readable.toWeb(fs.createReadStream(filePath)), duplex: 'half',
              signal: AbortSignal.timeout(Math.min(TIMEOUT.uploadMax, Math.max(TIMEOUT.uploadMin, (size / (50 * 1024)) * 1000))),
            });
          } catch (e) {
            if (attempt) throw isTimeout(e) ? timeoutError() : new DriveError('unavailable', 'The upload to Google Drive was interrupted. Please try again.', 503);
            continue;
          }
          if (r.ok) {
            let j = {};
            try { j = await r.json(); } catch { /* */ }
            const m = await verified(userId, j, { folder, size });
            return { id: m.id, folder };
          }
          let j = {};
          try { j = await r.json(); } catch { /* */ }
          if (j.error?.errors?.[0]?.reason === 'storageQuotaExceeded') throw new DriveError('full', 'Your Google Drive is full. Free up space in Google Drive and try again.', 507);
          if ((r.status < 500 && r.status !== 429) || attempt) throw driveErrorFor(r.status, j).code === 'missing' ? new DriveError('failed', `The upload to Google Drive failed (${r.status}).`, 502) : driveErrorFor(r.status, j);
        }
        throw new DriveError('unavailable', 'The upload to Google Drive failed. Please try again.', 503);
      } catch (e) {
        if (pass === 0 && e instanceof DriveError && e.code === 'parent_missing') { secLog(userId, 'drive_folder_recreated', target.kind); continue; }
        throw e;
      }
    }
    throw new DriveError('failed', 'The Chat-Dock folder in Google Drive could not be prepared. Please try again.', 502);
  }

  /**
   * Upload multer files to the member's Drive. State per file: uploading -> ready (unattached) or failed.
   * Returns the files row ids (ready, not yet attached). Never reports success before Drive confirmed and verified
   * the file. Retrying with the same keys reuses finished uploads. Temp files are always removed.
   */
  async function uploadFiles(user, files, target, keys = [], { kindOf, mimeOf, fixName }) {
    try {
      const a = accountOf(user.id);
      if (!a || !a.refresh_enc || a.status !== 'ok') {
        throw new DriveError(a?.status === 'revoked' ? 'reconnect' : 'not_connected',
          a?.status === 'revoked' ? 'Your Google Drive connection expired. Reconnect Google Drive to upload.' : 'Connect your Google Drive to upload notes.', 409);
      }
      const ids = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const key = /^[A-Za-z0-9-]{8,64}$/.test(keys[i] || '') ? `${user.id}-${keys[i]}` : null;
        const name = fixName(f.originalname);
        const mime = mimeOf(f.originalname);
        // Same upload key finished earlier (e.g. retry after the note could not be saved): reuse that row.
        const prev = key ? one("SELECT * FROM files WHERE owner_id = ? AND upload_key = ? AND storage = 'drive' AND post_id IS NULL ORDER BY id DESC LIMIT 1", user.id, key) : null;
        if (prev && prev.status === 'ready' && prev.google_sub === a.google_sub) { ids.push(prev.id); continue; }
        const row = prev && ['uploading', 'failed'].includes(prev.status)
          ? (run("UPDATE files SET status = 'uploading', orig_name = ?, size = ?, google_sub = ?, created_at = ? WHERE id = ?", name, f.size, a.google_sub, now(), prev.id), prev.id)
          : Number(run(`INSERT INTO files (owner_id, scope, orig_name, stored_name, mime, fkind, size, created_at, storage, status, upload_key, google_sub)
                        VALUES (?, 'post', ?, '', ?, ?, ?, ?, 'drive', 'uploading', ?, ?)`,
          user.id, name, mime, kindOf(f.originalname), f.size, now(), key, a.google_sub).lastInsertRowid);
        try {
          const up = await uploadOne(user.id, { path: f.path, size: f.size, name, mime, target, key });
          run("UPDATE files SET drive_id = ?, drive_folder = ?, status = 'ready' WHERE id = ?", up.id, up.folder, row);
          bump('upload', 'ok');
          ids.push(row);
        } catch (e) {
          run("UPDATE files SET status = 'failed', drive_id = COALESCE(?, drive_id) WHERE id = ?", e.driveId || null, row);
          markErr(user.id, e.message);
          bump('upload', e instanceof DriveError ? e.code : 'error');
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

  // ---------- stream a Drive file to an allowed member (permission was checked by the caller)
  async function streamDownload(f, res, { inline, cacheControl }) {
    try {
      const a = accountOf(f.owner_id);
      // Google access was revoked or expired (found earlier through invalid_grant): say so on every later attempt
      // too, not only on the request that found it. The caller words it for the owner or for other members.
      if (a && a.status === 'revoked') {
        throw new DriveError('reconnect', 'The Google Drive connection expired or was removed. Please reconnect Google Drive.', 409);
      }
      if (!a || !a.refresh_enc || a.status !== 'ok') {
        throw new DriveError('owner_disconnected', 'The uploader\'s Google Drive is disconnected, so this file can\'t be opened right now.', 409);
      }
      if (f.google_sub && a.google_sub !== f.google_sub) {
        throw new DriveError('other_account', 'This file is in a different Google account than the one the uploader has connected now.', 409);
      }
      // Time limit until Google starts answering; afterwards a stall limit (no data for a while) instead of a total limit.
      const ctl = new AbortController();
      let timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT.api);
      let r;
      try {
        r = await driveFetch(f.owner_id, `${API}/drive/v3/files/${encodeURIComponent(f.drive_id)}?alt=media`, { signal: ctl.signal }, { raw: true });
      } catch (e) {
        clearTimeout(timer);
        if (e instanceof DriveError && e.code === 'missing') run("UPDATE files SET status = 'missing' WHERE id = ?", f.id);
        throw e;
      }
      clearTimeout(timer);
      if (f.status === 'missing') run("UPDATE files SET status = 'ready' WHERE id = ?", f.id);
      markOk(f.owner_id);
      res.set('Content-Type', f.mime);
      const len = r.headers.get('content-length');
      if (len) res.set('Content-Length', len);
      res.set('Cache-Control', cacheControl);
      res.attachment(f.orig_name);
      if (inline) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
      const outcome = await new Promise((resolve) => {
        const s = Readable.fromWeb(r.body);
        const stall = () => { clearTimeout(timer); timer = setTimeout(() => { ctl.abort(); s.destroy(new Error('stalled')); }, TIMEOUT.stall); };
        stall();
        s.on('data', stall);
        s.on('error', () => { clearTimeout(timer); res.destroy(); resolve('interrupted'); });
        s.on('end', () => { clearTimeout(timer); resolve('ok'); });
        res.on('close', () => { clearTimeout(timer); if (!s.readableEnded) { ctl.abort(); s.destroy(); resolve('cancelled'); } });
        s.pipe(res);
      });
      bump('download', outcome);
    } catch (e) {
      bump('download', e instanceof DriveError ? e.code : 'error');
      throw e;
    }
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
    flows.delete(state); // one use only: a replayed callback finds nothing
    res.clearCookie('nn_dstate', { path: '/' });
    if (!flow || flow.until < now() || readCookie(req, 'nn_dstate') !== state || !req.user || req.user.id !== flow.userId) {
      secLog(req.user?.id || null, 'drive_state_rejected', '');
      return done(res, 'expired');
    }
    if (req.query.error) { secLog(req.user.id, 'drive_denied', String(req.query.error).slice(0, 60)); return done(res, 'denied'); }
    let r;
    try {
      r = await tokenPost({
        grant_type: 'authorization_code', code: String(req.query.code || ''), redirect_uri: redirectUri(req),
        client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code_verifier: flow.verifier,
      });
    } catch { secLog(req.user.id, 'drive_token_failed', 'unreachable'); return done(res, 'failed'); }
    if (!r.ok || !r.j.access_token) { secLog(req.user.id, 'drive_token_failed', r.j.error || String(r.status)); return done(res, 'failed'); }
    const scopes = String(r.j.scope || '').split(/\s+/);
    if (!scopes.includes(DRIVE_SCOPE)) { secLog(req.user.id, 'drive_scope_missing', ''); return done(res, 'noscope'); }
    const idt = decodeJwt(r.j.id_token);
    if (!idt || idt.aud !== CLIENT_ID || !ISSUERS.has(idt.iss) || (idt.exp && idt.exp * 1000 < now()) || (idt.nonce && idt.nonce !== flow.nonce) || !idt.sub) {
      secLog(req.user.id, 'drive_idtoken_rejected', ''); return done(res, 'failed');
    }
    // One Google account per Chat-Dock member (by Google's stable account id). The tokens just received are
    // discarded, not revoked: revoking would also cut off the member who already uses that account.
    const taken = one("SELECT user_id FROM drive_accounts WHERE google_sub = ? AND user_id != ? AND status != 'disconnected'", idt.sub, req.user.id);
    if (taken) { secLog(req.user.id, 'drive_account_taken', ''); return done(res, 'taken'); }
    const old = accountOf(req.user.id);
    const sameAccount = !!(old && old.google_sub === idt.sub);
    let refresh = r.j.refresh_token;
    // Google may leave out the refresh token: keep the stored one (same account only), never store an empty one.
    if (!refresh && sameAccount && old.refresh_enc) { try { refresh = unseal(old.refresh_enc); } catch { refresh = null; } }
    if (!refresh) { secLog(req.user.id, 'drive_no_refresh', ''); return done(res, 'failed'); }
    try {
      run(`INSERT INTO drive_accounts (user_id, google_sub, email, refresh_enc, folders, status, last_ok_at, last_error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'ok', ?, '', ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET google_sub = excluded.google_sub, email = excluded.email, refresh_enc = excluded.refresh_enc,
             folders = excluded.folders, status = 'ok', last_ok_at = excluded.last_ok_at, last_error = '', updated_at = excluded.updated_at`,
      req.user.id, idt.sub, String(idt.email || '').slice(0, 200), seal(refresh), sameAccount ? old.folders : '{}', now(), now(), now());
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) { secLog(req.user.id, 'drive_account_taken', 'race'); return done(res, 'taken'); }
      throw e;
    }
    cache.set(req.user.id, { token: r.j.access_token, exp: now() + (Number(r.j.expires_in) || 3600) * 1000 });
    try { await ensureFolders(req.user.id); } catch (e) { markErr(req.user.id, e.message); }
    secLog(req.user.id, 'drive_connected', sameAccount ? 'same account' : old ? 'different account' : 'new');
    done(res, 'ok');
  });

  // ---------- status / disconnect / migrate / unattached uploads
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
      files: a ? one("SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE owner_id = ? AND storage = 'drive' AND status = 'ready' AND post_id IS NOT NULL", req.user.id) : { n: 0, bytes: 0 },
      unattached: one("SELECT COUNT(*) AS n FROM files WHERE owner_id = ? AND storage = 'drive' AND post_id IS NULL AND status IN ('ready', 'uploading')", req.user.id).n,
      localNoteFiles: local,
      otherAccountFiles: elsewhere,
    });
  });

  app.post('/api/drive/disconnect', requireUser, async (req, res) => {
    const a = accountOf(req.user.id);
    if (!a) return res.json({ ok: true });
    if (a.refresh_enc) {
      try { await timedFetch(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: unseal(a.refresh_enc) }) }, TIMEOUT.token); } catch { /* best effort */ }
    }
    run("UPDATE drive_accounts SET refresh_enc = NULL, status = 'disconnected', updated_at = ? WHERE user_id = ?", now(), req.user.id);
    cache.delete(req.user.id);
    secLog(req.user.id, 'drive_disconnected', '');
    res.json({ ok: true });
  });

  // Uploads that reached Drive but never got attached to a note (e.g. the note could not be saved, the page was
  // closed). Stale "uploading" rows are checked against Drive first, so nothing is lost or listed twice.
  async function reconcile(userId) {
    const stale = all("SELECT * FROM files WHERE owner_id = ? AND storage = 'drive' AND post_id IS NULL AND status = 'uploading' AND created_at < ?", userId, now() - 10 * 60_000);
    for (const f of stale) {
      let found = null;
      if (f.upload_key && isConnected(userId)) {
        try {
          const query = `appProperties has { key='nnKey' and value='${q(f.upload_key)}' } and trashed = false`;
          const ex = await driveFetch(userId, `${API}/drive/v3/files?${new URLSearchParams({ q: query, fields: `files(${FILE_FIELDS})`, pageSize: '1', spaces: 'drive' })}`);
          found = ex.files?.[0] || null;
        } catch { continue; } // Drive unreachable: decide later
      }
      if (found && Number(found.size) === Number(f.size)) run("UPDATE files SET status = 'ready', drive_id = ?, drive_folder = ? WHERE id = ?", found.id, (found.parents || [])[0] || null, f.id);
      else run("UPDATE files SET status = 'failed' WHERE id = ?", f.id);
    }
  }
  const unattachedShape = (f) => ({ id: f.id, name: f.orig_name, size: f.size, kind: f.fkind, status: f.status, createdAt: f.created_at });
  app.get('/api/drive/unattached', requireUser, async (req, res) => {
    await reconcile(req.user.id);
    const rows = all("SELECT * FROM files WHERE owner_id = ? AND storage = 'drive' AND post_id IS NULL AND status IN ('ready', 'uploading') ORDER BY id DESC LIMIT 100", req.user.id);
    res.json({ files: rows.map(unattachedShape) });
  });

  // Move the member's own note files that are still on the server into their Drive (member-triggered, "migrate later").
  app.post('/api/drive/migrate', requireUser, async (req, res) => {
    limit(`drive-migrate:${req.user.id}`, 5, 60_000);
    if (!isConnected(req.user.id)) fail(409, 'Connect your Google Drive first.');
    const a = accountOf(req.user.id);
    const rows = all(`SELECT f.*, p.section, p.subject_id, p.acat, (SELECT name FROM subjects s WHERE s.id = p.subject_id) AS subject_name
                       FROM files f JOIN posts p ON p.id = f.post_id
                       WHERE p.user_id = ? AND p.kind = 'note' AND f.storage = 'local' ORDER BY f.id LIMIT 25`, req.user.id);
    let moved = 0; let failed = 0; let lastError = '';
    for (const f of rows) {
      const local = `${uploadDir}/${f.stored_name}`;
      if (!fs.existsSync(local)) { failed++; continue; }
      try {
        const target = f.section === 'personal' ? { kind: 'personal' } : f.section === 'academic'
          ? { kind: 'academic', subjectId: f.subject_id, subjectName: f.subject_name, acat: f.acat } : { kind: 'shared' };
        const up = await uploadOne(req.user.id, { path: local, size: fs.statSync(local).size, name: f.orig_name, mime: f.mime, target, key: `${req.user.id}-mig-${f.id}` });
        run("UPDATE files SET storage = 'drive', drive_id = ?, drive_folder = ?, google_sub = ?, status = 'ready', stored_name = '' WHERE id = ?", up.id, up.folder, a.google_sub, f.id);
        await fs.promises.rm(local, { force: true }).catch(() => {});
        moved++;
      } catch (e) {
        failed++; lastError = e.message;
        if (e instanceof DriveError && ['reconnect', 'full', 'quota', 'timeout'].includes(e.code)) break;
      }
    }
    if (moved) markOk(req.user.id);
    const left = one(`SELECT COUNT(*) AS n FROM files f JOIN posts p ON p.id = f.post_id WHERE p.user_id = ? AND p.kind = 'note' AND f.storage = 'local'`, req.user.id).n;
    secLog(req.user.id, 'drive_migrate', `moved ${moved}, failed ${failed}`);
    res.json({ moved, failed, left, error: lastError });
  });

  return { enabled, isConnected, uploadFiles, streamDownload, accountOf, reconcile };
}
