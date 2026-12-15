// Chat-Dock server: Express + built-in SQLite + local file uploads.
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { randomName, usernameProblem } from './names.js';
import { mountSecret } from './secret.js';
import { seedDemo, demoUserIds } from './seed.js';
import { mountGoogle } from './google.js';
import { mountGroupBot } from './groupbot.js';
import { mountDrive, DriveError } from './drive.js';
import { driveFileMessage, canOfferReconnect, fileErrorPage } from './drive-messages.js';
import { mountNotes, SECTIONS, ACATS } from './notes.js';
import { mountApproval } from './approval.js';
import { ownerConfig, makeOwnerPin } from './owner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 50);
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const SESSION_DAYS = 365; // "log in once": the session lasts a year and renews itself while used
const COOKIE = 'nn_sid';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const db = openDb(DATA_DIR);
if (seedDemo(db, { hashPassword, uploadDir: UPLOAD_DIR, enabled: process.env.SEED_DEMO !== '0' })) console.log('Example content added (demo members, posts and group messages).');
const now = () => Date.now();

// ---------------------------------------------------------------- helpers
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

const NAME_MAX = 64; // display names (was 40)
function str(v, max, { required = false, name = 'Field' } = {}) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) fail(400, `${name} is required.`);
  // Counted in characters as people see them, so fancy Unicode letters (2 code units each) are not penalised.
  if ([...s].length > max) fail(400, `${name} is too long (max ${max} characters).`);
  return s;
}
const intOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number.isInteger(Number(v)) ? Number(v) : null);

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function newRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars = Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  return chars.match(/.{4}/g).join('-');
}
const normRecovery = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 6) fail(400, 'Password must be at least 6 characters.');
  if (pw.length > 200) fail(400, 'Password is too long.');
}

// Simple in-memory rate limiter.
const buckets = new Map();
function limit(key, max, windowMs) {
  const t = now();
  let b = buckets.get(key);
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.n += 1;
  if (b.n > max) fail(429, 'Too many requests. Slow down a little and try again.');
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60_000).unref();

// ---------------------------------------------------------------- shapes
const ONLINE_MS = 2 * 60_000;
function publicUser(u, viewer) {
  if (!u) return null;
  const self = viewer && viewer.id === u.id;
  const showSeen = self || u.show_seen;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    bio: u.bio,
    avatar: u.avatar_file || null,
    seed: u.avatar_seed,
    role: u.role,
    groupRole: groupRoleOf(u.bot, u.group_role, u.role),
    bot: !!u.bot,
    online: showSeen ? now() - u.last_seen < ONLINE_MS : null,
    lastSeen: showSeen ? u.last_seen : null,
    joined: u.created_at,
  };
}
// Group chat role shown as a badge: owner / admin / bot (members have none).
function groupRoleOf(bot, groupRole, role) {
  if (bot) return 'bot';
  if (groupRole === 'owner') return 'owner';
  if (groupRole === 'admin' || role === 'admin') return 'admin';
  return null;
}
function authorOf(row) {
  return {
    groupRole: groupRoleOf(row.a_bot, row.a_group_role, row.a_role),
    bot: !!row.a_bot,
    id: row.user_id,
    username: row.a_username,
    displayName: row.a_display_name,
    avatar: row.a_avatar_file || null,
    seed: row.a_avatar_seed,
    role: row.a_role,
  };
}
const AUTHOR_COLS = `u.username AS a_username, u.display_name AS a_display_name, u.avatar_file AS a_avatar_file,
  u.avatar_seed AS a_avatar_seed, u.role AS a_role, u.group_role AS a_group_role, u.bot AS a_bot`;

function fileShape(f) {
  return { id: f.id, name: f.orig_name, mime: f.mime, kind: f.fkind, size: f.size, url: `/files/${f.id}/${encodeURIComponent(f.orig_name)}`,
    storage: f.storage || 'local', status: f.status || 'ready' };
}

function reactionsFor(type, ids, viewerId) {
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  const rows = all(
    `SELECT target_id, emoji, COUNT(*) AS n, SUM(user_id = ?) AS mine, MIN(created_at) AS first
       FROM reactions WHERE target_type = ? AND target_id IN (${ids.map(() => '?').join(',')})
      GROUP BY target_id, emoji ORDER BY first`,
    viewerId, type, ...ids);
  for (const r of rows) map.get(r.target_id)?.push({ emoji: r.emoji, count: r.n, mine: !!r.mine });
  return map;
}
function filesFor(column, ids) {
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  const rows = all(`SELECT * FROM files WHERE ${column} IN (${ids.map(() => '?').join(',')}) AND status != 'uploading' AND status != 'failed' ORDER BY id`, ...ids);
  for (const f of rows) map.get(f[column])?.push(fileShape(f));
  return map;
}

function decoratePosts(rows, viewer) {
  const ids = rows.map((r) => r.id);
  const reacts = reactionsFor('post', ids, viewer.id);
  const files = filesFor('post_id', ids);
  const saved = new Set(ids.length ? all(`SELECT post_id FROM bookmarks WHERE user_id = ? AND post_id IN (${ids.map(() => '?').join(',')})`, viewer.id, ...ids).map((b) => b.post_id) : []);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    category: r.category,
    tags: r.tags ? r.tags.split(',').filter(Boolean) : [],
    link: r.link,
    deadline: r.deadline,
    pinned: !!r.pinned,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    author: authorOf(r),
    commentCount: r.comment_count ?? 0,
    reactions: reacts.get(r.id),
    files: files.get(r.id),
    views: r.views || 0,
    saved: saved.has(r.id),
    pinnedComment: r.pinned_comment || null,
    canEdit: nb.canEditPost(viewer, r),
    canDelete: nb.canDeletePost(viewer, r),
    section: r.kind === 'note' ? r.section : null,
    subject: r.subject_id ? { id: r.subject_id, name: r.subject_name || '' } : null,
    acat: r.acat || null,
    sharedWithMe: r.kind === 'note' && r.section === 'personal' && r.user_id !== viewer.id,
  }));
}

function decorateMessages(rows, viewer) {
  const ids = rows.map((r) => r.id);
  const reacts = reactionsFor('msg', ids, viewer.id);
  const files = filesFor('message_id', ids);
  const replyIds = [...new Set(rows.map((r) => r.reply_to).filter(Boolean))];
  const replies = new Map();
  if (replyIds.length) {
    for (const m of all(`SELECT m.id, m.body, u.display_name FROM messages m JOIN users u ON u.id = m.user_id
                          WHERE m.id IN (${replyIds.map(() => '?').join(',')})`, ...replyIds)) {
      replies.set(m.id, { id: m.id, body: m.body.slice(0, 140), author: m.display_name });
    }
  }
  return rows.map((r) => ({
    id: r.id,
    chat: r.chat_key,
    body: r.body,
    createdAt: r.created_at,
    editedAt: r.edited_at,
    author: authorOf(r),
    replyTo: r.reply_to ? (replies.get(r.reply_to) || { id: r.reply_to, body: 'Deleted message', author: '', deleted: true }) : null,
    reactions: reacts.get(r.id),
    files: files.get(r.id),
    mine: r.user_id === viewer.id,
    visibleTo: r.visible_to === 'staff' ? 'staff' : r.visible_to ? 'me' : null,
  }));
}

// ---------------------------------------------------------------- uploads
const KIND_BY_EXT = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'],
  pdf: ['pdf'],
  doc: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md'],
  slide: ['ppt', 'pptx', 'odp'],
  sheet: ['xls', 'xlsx', 'ods', 'csv'],
  archive: ['zip', 'rar', '7z'],
  code: ['c', 'cpp', 'h', 'java', 'py', 'js', 'ts', 'html', 'css', 'json', 'ipynb', 'sql', 'kt', 'go', 'rs'],
};
const EXT_KIND = Object.fromEntries(Object.entries(KIND_BY_EXT).flatMap(([k, exts]) => exts.map((e) => [e, k])));
const INLINE_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', avif: 'image/avif', pdf: 'application/pdf',
};
const extOf = (name) => path.extname(name).slice(1).toLowerCase();
function fixName(name) {
  // Browsers send UTF-8 names; multer decodes them as latin1.
  const fixed = Buffer.from(name, 'latin1').toString('utf8');
  const clean = (fixed.includes('�') ? name : fixed).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').trim();
  return clean.slice(0, 180) || 'file';
}

function makeUpload({ imagesOnly = false, maxMb = MAX_UPLOAD_MB, maxFiles = 10 } = {}) {
  return multer({
    storage: multer.diskStorage({
      destination: UPLOAD_DIR,
      filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(16).toString('hex')}.${extOf(file.originalname) || 'bin'}`),
    }),
    limits: { fileSize: maxMb * 1024 * 1024, files: maxFiles, fields: 20 },
    fileFilter: (_req, file, cb) => {
      const kind = EXT_KIND[extOf(file.originalname)];
      if (!kind || (imagesOnly && kind !== 'image')) {
        cb(new HttpError(400, imagesOnly ? 'Please choose an image (jpg, png, webp, gif, avif).'
          : `File type not allowed: ${file.originalname}`));
      } else cb(null, true);
    },
  });
}
const uploadAny = makeUpload();
const uploadAvatar = makeUpload({ imagesOnly: true, maxMb: 5, maxFiles: 1 });
const uploadWallpaper = makeUpload({ imagesOnly: true, maxMb: 60, maxFiles: 1 });

function saveFiles(files, ownerId, scope, { postId = null, messageId = null } = {}) {
  const out = [];
  for (const f of files || []) {
    const ext = extOf(f.originalname);
    const info = run(
      `INSERT INTO files (owner_id, scope, post_id, message_id, orig_name, stored_name, mime, fkind, size, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ownerId, scope, postId, messageId, fixName(f.originalname), f.filename,
      INLINE_MIME[ext] || 'application/octet-stream', EXT_KIND[ext], f.size, now());
    out.push(Number(info.lastInsertRowid));
  }
  return out;
}
function discardUploads(files) {
  for (const f of files || []) fs.rm(f.path, { force: true }, () => {});
}
function deleteFileRows(where, ...args) {
  for (const f of all(`SELECT id, stored_name, storage FROM files WHERE ${where}`, ...args)) {
    // Files in a member's Google Drive stay there: only the Chat-Dock record is removed.
    if (f.storage !== 'drive' && f.stored_name) fs.rm(path.join(UPLOAD_DIR, f.stored_name), { force: true }, () => {});
    run('DELETE FROM files WHERE id = ?', f.id);
  }
}

// ---------------------------------------------------------------- app
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Reference code for troubleshooting: sent as X-Request-Id, shown with server errors and written to the server log.
app.use((req, res, next) => {
  req.ref = crypto.randomBytes(4).toString('hex').toUpperCase();
  res.set('X-Request-Id', req.ref);
  next();
});

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://*.wallhaven.cc https://picsum.photos https://fastly.picsum.photos https://i.pinimg.com",
      "connect-src 'self' https://*.wallhaven.cc https://picsum.photos https://fastly.picsum.photos https://i.pinimg.com",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  });
  next();
});

const jsonSmall = express.json({ limit: '300kb' });
// Secret-chat routes parse their own (bigger, encrypted) bodies.
app.use((req, res, next) => (req.path.startsWith('/api/secret') ? next() : jsonSmall(req, res, next)));

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setSessionCookie(req, res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE || req.secure,
    maxAge: SESSION_DAYS * 86400_000,
    path: '/',
  });
}
function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const device = String(req.headers['user-agent'] || '').slice(0, 200);
  run(`INSERT INTO sessions (token_hash, user_id, device, created_at, last_used, expires_at) VALUES (?,?,?,?,?,?)`,
    sha256(token), userId, device, now(), now(), now() + SESSION_DAYS * 86400_000);
  setSessionCookie(req, res, token);
}

// Load the signed-in user (if any).
app.use((req, res, next) => {
  const token = readCookie(req, COOKIE);
  if (token) {
    const s = one('SELECT * FROM sessions WHERE token_hash = ?', sha256(token));
    if (s && s.expires_at > now()) {
      const u = one('SELECT * FROM users WHERE id = ?', s.user_id);
      // Login approval: only approved accounts (and the owner, who can never be locked out) become req.user.
      // A pending account is kept apart in req.pendingUser and can reach nothing that needs a member.
      // A rejected account loses the session at once.
      const entered = u && (u.approval === 'approved' || (u.group_role === 'owner' && !u.bot));
      if (u && !entered) {
        if (u.approval === 'pending') { req.pendingUser = u; req.sessionId = s.id; } else {
          run('DELETE FROM sessions WHERE user_id = ?', u.id);
          res.clearCookie(COOKIE, { path: '/' });
        }
      } else if (u) {
        req.user = u;
        req.sessionId = s.id;
        if (now() - s.last_used > 6 * 3600_000) {
          // Sliding renewal so an active user never has to log in again.
          run('UPDATE sessions SET last_used = ?, expires_at = ? WHERE id = ?', now(), now() + SESSION_DAYS * 86400_000, s.id);
          setSessionCookie(req, res, token);
        }
        if (now() - u.last_seen > 30_000) run('UPDATE users SET last_seen = ? WHERE id = ?', now(), u.id);
      }
    }
  }
  next();
});

// CSRF guard: every state-changing API call must carry our custom header
// (a cross-site form cannot set it, and the cookie is SameSite=Lax as well).
app.use('/api', (req, _res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-nn') !== '1') fail(403, 'Bad request origin.');
  next();
});

const requireUser = (req, _res, next) => { if (!req.user) fail(401, 'Please log in.'); next(); };
const requireAdmin = (req, _res, next) => { if (req.user?.role !== 'admin') fail(403, 'Admins only.'); next(); };

// Deletes one chat message with its files, reactions and pin (used by the delete button and the bot).
function deleteMessage(m) {
  deleteFileRows('message_id = ?', m.id);
  run(`DELETE FROM reactions WHERE target_type = 'msg' AND target_id = ?`, m.id);
  run('DELETE FROM messages WHERE id = ?', m.id);
  run('DELETE FROM chat_pins WHERE message_id = ?', m.id);
  run('INSERT OR REPLACE INTO deleted_messages (message_id, chat_key, deleted_at) VALUES (?,?,?)', m.id, m.chat_key, now());
}
// Optional owner pinned in the server settings (CHATDOCK_OWNER). A bad setting stops the server with a clear error.
const pin = makeOwnerPin(ownerConfig(usernameProblem), { one, run, now });
const gb = mountGroupBot(app, { db, one, all, run, now, fail, requireUser, hashPassword, deleteMessage, ownerPinned: pin.pinned });
// Security events (never tokens or secrets).
const secLog = (userId, event, detail = '') => run('INSERT INTO security_log (at, user_id, event, detail) VALUES (?,?,?,?)', now(), userId, event, String(detail).slice(0, 300));
// Login approval (owner accepts / rejects / mutes new accounts). onApproved = the group welcome, sent only then.
const ap = mountApproval(app, { one, all, run, now, fail, limit, requireUser, onApproved: (u) => gb.onJoin(u) });
{ const msg = pin.apply(); if (msg) console.log(msg); }
// The very first account becomes admin and skips approval, unless the owner is pinned in the server settings.
const firstAccountRule = () => !pin.pinned && !one("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
// A username is reserved if it is the pinned owner's name or someone's old (retired) name. selfId may reuse its own.
const reservedName = (name, selfId = null) => {
  if (pin.isPinnedName(name)) return !(selfId && pin.isPinnedName(one('SELECT username FROM users WHERE id = ?', selfId)?.username));
  const r = one('SELECT user_id FROM retired_usernames WHERE name = ?', String(name || '').replace(/^@/, ''));
  return !!r && r.user_id !== selfId;
};
// Finishes a new account: approved at once if it is the very first one, otherwise it waits for the owner.
function afterNewAccount(id, isFirst, source) {
  gb.ensureOwner();
  const status = ap.onNewAccount(id, { first: isFirst, source });
  const u = one('SELECT * FROM users WHERE id = ?', id);
  if (status === 'approved') { gb.onJoin(u); return { user: meShape(u) }; }
  return { user: null, approval: ap.statusOf(u) };
}
const nb = mountNotes(app, { one, all, run, now, fail, limit, requireUser, str, publicUser, secLog });
const drive = mountDrive(app, {
  one, all, run, now, fail, limit, requireUser, readCookie, secLog, uploadDir: UPLOAD_DIR,
  secureCookie: (req) => COOKIE_SECURE || req.secure,
});
// Drive upload rows that never got attached to a note (failed / abandoned) are cleaned up after a day (metadata only).
// Failed Drive upload rows that never got a Drive file are removed after a day (metadata only).
// Uploads that did reach Drive but were never attached to a note are kept: the uploader can recover them.
setInterval(() => { try { run("DELETE FROM files WHERE storage = 'drive' AND post_id IS NULL AND status = 'failed' AND drive_id IS NULL AND created_at < ?", now() - 86400_000); } catch { /* */ } }, 3600_000).unref();
// Drive errors answered to the app: message + code + reference (logged without tokens, file names or contents).
function driveFail(req, res, e) {
  console.warn(`[${req.ref}] drive ${e.code} on ${req.method} ${req.path}`);
  return res.status(e.status).json({ error: e.message, drive: e.code, ref: req.ref });
}
const canPostNews = (u) => u.role === 'admin' || u.role === 'editor';

// ---------------------------------------------------------------- names + auth
function suggestNames(n) {
  const out = [];
  for (let i = 0; i < n * 10 && out.length < n; i += 1) {
    const s = randomName();
    if (!usernameProblem(s.username) && !one('SELECT 1 FROM users WHERE username = ?', s.username)
        && !out.some((o) => o.username.toLowerCase() === s.username.toLowerCase())) out.push(s);
  }
  return out;
}
app.get('/api/names/suggest', (req, res) => {
  limit(`names:${req.ip}`, 120, 60_000);
  res.json({ names: suggestNames(Math.min(12, Math.max(1, Number(req.query.n) || 6))) });
});
app.get('/api/names/check', (req, res) => {
  limit(`names:${req.ip}`, 120, 60_000);
  const u = String(req.query.u || '');
  const problem = usernameProblem(u);
  if (problem) return res.json({ ok: false, reason: problem });
  if (reservedName(u, req.user?.id ?? null)) return res.json({ ok: false, reason: 'That username is reserved.' });
  const taken = one('SELECT id FROM users WHERE username = ?', u);
  if (taken && taken.id !== req.user?.id) return res.json({ ok: false, reason: 'Already taken.' });
  res.json({ ok: true });
});

app.post('/api/auth/signup', (req, res) => {
  limit(`auth:${req.ip}`, 20, 10 * 60_000);
  const { username, displayName, password } = req.body || {};
  const problem = usernameProblem(username);
  if (problem) fail(400, problem);
  checkPassword(password);
  const name = str(displayName, NAME_MAX, { required: true, name: 'Display name' });
  if (one('SELECT 1 FROM users WHERE username = ?', username)) fail(409, 'That username was just taken. Pick another one.');
  // The first real account becomes admin (demo accounts are never admins).
  if (reservedName(username)) fail(409, 'That username is reserved.');
  const isFirst = firstAccountRule();
  const code = newRecoveryCode();
  const info = run(
    `INSERT INTO users (username, display_name, avatar_seed, pass_hash, recovery_hash, role, created_at, last_seen)
     VALUES (?,?,?,?,?,?,?,?)`,
    username, name, crypto.randomBytes(6).toString('hex'), hashPassword(password), sha256(normRecovery(code)),
    isFirst ? 'admin' : 'member', now(), now());
  startSession(req, res, Number(info.lastInsertRowid));
  res.json({ ...afterNewAccount(Number(info.lastInsertRowid), isFirst, 'signup'), recoveryCode: code });
});

app.post('/api/auth/login', (req, res) => {
  limit(`auth:${req.ip}`, 20, 10 * 60_000);
  const { username, password } = req.body || {};
  const u = one('SELECT * FROM users WHERE username = ?', String(username || '').replace(/^@/, ''));
  if (!u || typeof password !== 'string' || !verifyPassword(password, u.pass_hash)) fail(401, 'Wrong username or password.');
  if (u.bot) fail(401, 'Wrong username or password.');
  if (!ap.canEnter(u) && u.approval !== 'pending') fail(403, 'Your login request was declined by the owner.');
  startSession(req, res, u.id);
  res.json(ap.canEnter(u) ? { user: meShape(u) } : { user: null, approval: ap.statusOf(u) });
});

app.post('/api/auth/recover', (req, res) => {
  limit(`auth:${req.ip}`, 10, 10 * 60_000);
  const { username, code, newPassword } = req.body || {};
  const u = one('SELECT * FROM users WHERE username = ?', String(username || '').replace(/^@/, ''));
  if (!u || u.recovery_hash !== sha256(normRecovery(code))) fail(401, 'Username or recovery code is wrong.');
  if (!ap.canEnter(u) && u.approval !== 'pending') fail(403, 'Your login request was declined by the owner.');
  checkPassword(newPassword);
  const next = newRecoveryCode();
  run('UPDATE users SET pass_hash = ?, recovery_hash = ? WHERE id = ?', hashPassword(newPassword), sha256(normRecovery(next)), u.id);
  run('DELETE FROM sessions WHERE user_id = ?', u.id);
  startSession(req, res, u.id);
  res.json({ ...(ap.canEnter(u) ? { user: meShape(u) } : { user: null, approval: ap.statusOf(u) }), recoveryCode: next });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.sessionId) run('DELETE FROM sessions WHERE id = ?', req.sessionId);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- me / settings
function meShape(u) {
  let prefs = {};
  try { prefs = JSON.parse(u.prefs || '{}'); } catch { prefs = {}; }
  return { ...publicUser(u, u), dmPrivacy: u.dm_privacy, showSeen: !!u.show_seen, prefs, google: !!u.google_sub, hasPassword: u.has_password !== 0,
    notesPerms: nb.permsOf(u), notesAdmin: nb.isAdmin(u) };
}
app.get('/api/me', (req, res) => {
  // A pending account sees only its own request status (nothing else of the app).
  if (!req.user && req.pendingUser) return res.json({ user: null, approval: ap.statusOf(req.pendingUser) });
  if (!req.user) return res.json({ user: null });
  res.json({ user: meShape(req.user) });
});

app.patch('/api/me', requireUser, (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (b.username !== undefined && b.username !== u.username) {
    const problem = usernameProblem(b.username);
    if (problem) fail(400, problem);
    if (pin.isPinnedName(u.username) && !pin.isPinnedName(b.username)) fail(400, "The owner's username is fixed in the server settings.");
    if (reservedName(b.username, u.id)) fail(409, 'That username is reserved.');
    const taken = one('SELECT id FROM users WHERE username = ?', b.username);
    if (taken && taken.id !== u.id) fail(409, 'That username is already taken.');
    run('UPDATE users SET username = ? WHERE id = ?', b.username, u.id);
    // Retire the old name for this person; taking one's own old name back frees it again.
    run('INSERT OR REPLACE INTO retired_usernames (name, user_id, retired_at) VALUES (?,?,?)', u.username, u.id, now());
    run('DELETE FROM retired_usernames WHERE name = ? AND user_id = ?', b.username, u.id);
  }
  if (b.displayName !== undefined) run('UPDATE users SET display_name = ? WHERE id = ?', str(b.displayName, NAME_MAX, { required: true, name: 'Display name' }), u.id);
  if (b.bio !== undefined) run('UPDATE users SET bio = ? WHERE id = ?', str(b.bio, 140, { name: 'Bio' }), u.id);
  if (b.dmPrivacy !== undefined) {
    if (!['everyone', 'nobody'].includes(b.dmPrivacy)) fail(400, 'Bad privacy value.');
    run('UPDATE users SET dm_privacy = ? WHERE id = ?', b.dmPrivacy, u.id);
  }
  if (b.showSeen !== undefined) run('UPDATE users SET show_seen = ? WHERE id = ?', b.showSeen ? 1 : 0, u.id);
  if (b.regenSeed) run('UPDATE users SET avatar_seed = ? WHERE id = ?', crypto.randomBytes(6).toString('hex'), u.id);
  if (b.prefs !== undefined) {
    if (typeof b.prefs !== 'object' || b.prefs === null || Array.isArray(b.prefs)) fail(400, 'Bad settings.');
    const json = JSON.stringify(b.prefs);
    if (json.length > 50_000) fail(400, 'Settings are too large.');
    run('UPDATE users SET prefs = ? WHERE id = ?', json, u.id);
  }
  res.json({ user: meShape(one('SELECT * FROM users WHERE id = ?', u.id)) });
});

app.post('/api/me/avatar', requireUser, uploadAvatar.single('file'), (req, res) => {
  if (!req.file) fail(400, 'No image received.');
  const old = req.user.avatar_file;
  const [id] = saveFiles([req.file], req.user.id, 'avatar');
  run('UPDATE users SET avatar_file = ? WHERE id = ?', id, req.user.id);
  if (old) deleteFileRows('id = ?', old);
  res.json({ user: meShape(one('SELECT * FROM users WHERE id = ?', req.user.id)) });
});
app.delete('/api/me/avatar', requireUser, (req, res) => {
  const old = req.user.avatar_file;
  run('UPDATE users SET avatar_file = NULL WHERE id = ?', req.user.id);
  if (old) deleteFileRows('id = ?', old);
  res.json({ user: meShape(one('SELECT * FROM users WHERE id = ?', req.user.id)) });
});

mountGoogle(app, {
  one, run, fail, limit, requireUser, startSession, readCookie, randomName, usernameProblem, str, hashPassword, meShape,
  secureCookie: (req) => COOKIE_SECURE || req.secure,
  afterNewAccount,
  nameMax: NAME_MAX,
  canEnter: (u) => ap.canEnter(u),
  firstAccountRule,
  isPinnedName: (u) => reservedName(u),
});

app.post('/api/me/password', requireUser, (req, res) => {
  limit(`pw:${req.user.id}`, 10, 10 * 60_000);
  const { current, next } = req.body || {};
  // Accounts made with Google have no password yet: they can set one without a "current" password.
  const firstPassword = req.user.has_password === 0;
  if (!firstPassword && (typeof current !== 'string' || !verifyPassword(current, req.user.pass_hash))) fail(401, 'Current password is wrong.');
  checkPassword(next);
  run('UPDATE users SET pass_hash = ?, has_password = 1 WHERE id = ?', hashPassword(next), req.user.id);
  run('DELETE FROM sessions WHERE user_id = ? AND id != ?', req.user.id, req.sessionId);
  res.json({ ok: true });
});
app.post('/api/me/recovery', requireUser, (req, res) => {
  limit(`pw:${req.user.id}`, 10, 10 * 60_000);
  if (req.user.has_password === 0) fail(400, 'Set a password first. A recovery code only resets a password.');
  const { password } = req.body || {};
  if (typeof password !== 'string' || !verifyPassword(password, req.user.pass_hash)) fail(401, 'Password is wrong.');
  const code = newRecoveryCode();
  run('UPDATE users SET recovery_hash = ? WHERE id = ?', sha256(normRecovery(code)), req.user.id);
  res.json({ recoveryCode: code });
});

app.get('/api/me/sessions', requireUser, (req, res) => {
  const rows = all('SELECT id, device, created_at, last_used FROM sessions WHERE user_id = ? ORDER BY last_used DESC', req.user.id);
  res.json({ sessions: rows.map((s) => ({ id: s.id, device: s.device, createdAt: s.created_at, lastUsed: s.last_used, current: s.id === req.sessionId })) });
});
app.delete('/api/me/sessions/:id', requireUser, (req, res) => {
  if (req.params.id === 'others') run('DELETE FROM sessions WHERE user_id = ? AND id != ?', req.user.id, req.sessionId);
  else run('DELETE FROM sessions WHERE user_id = ? AND id = ?', req.user.id, Number(req.params.id));
  res.json({ ok: true });
});

app.post('/api/me/wallpaper', requireUser, uploadWallpaper.single('file'), (req, res) => {
  if (!req.file) fail(400, 'No image received.');
  const count = one(`SELECT COUNT(*) AS n FROM files WHERE owner_id = ? AND scope = 'wallpaper'`, req.user.id).n;
  if (count >= 20) {
    discardUploads([req.file]);
    fail(400, 'You can keep up to 20 uploaded wallpapers. Delete one first.');
  }
  const [id] = saveFiles([req.file], req.user.id, 'wallpaper');
  res.json({ file: fileShape(one('SELECT * FROM files WHERE id = ?', id)) });
});
app.get('/api/me/wallpapers', requireUser, (req, res) => {
  res.json({ files: all(`SELECT * FROM files WHERE owner_id = ? AND scope = 'wallpaper' ORDER BY id DESC`, req.user.id).map(fileShape) });
});
app.delete('/api/me/wallpapers/:id', requireUser, (req, res) => {
  deleteFileRows(`id = ? AND owner_id = ? AND scope = 'wallpaper'`, Number(req.params.id), req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- users
app.get('/api/users', requireUser, (req, res) => {
  const raw = String(req.query.q || '').trim().replace(/^@/, '').slice(0, 40);
  const q = `%${raw}%`;
  // Exact username first, then usernames that start with it, then everything else.
  const rows = all(`SELECT * FROM users WHERE (username LIKE ? OR display_name LIKE ?) AND approval = 'approved'
                     ORDER BY (username = ?) DESC, (username LIKE ?) DESC, last_seen DESC LIMIT 30`, q, q, raw, `${raw}%`);
  res.json({ users: rows.map((u) => publicUser(u, req.user)) });
});
app.get('/api/users/:username', requireUser, (req, res) => {
  let u = one('SELECT * FROM users WHERE username = ?', req.params.username);
  // An old (retired) name leads to the same person, so old @mentions and links keep working.
  if (!u) { const r = one('SELECT user_id FROM retired_usernames WHERE name = ?', req.params.username); if (r) u = one('SELECT * FROM users WHERE id = ?', r.user_id); }
  if (!u || (u.approval !== 'approved' && req.user.role !== 'admin' && !ap.isOwner(req.user))) fail(404, 'User not found.');
  const counts = one(`SELECT SUM(kind='blog') AS blogs, SUM(kind='note' AND (section != 'personal' OR user_id = ?)) AS notes, SUM(kind='news') AS news FROM posts WHERE user_id = ?`, req.user.id, u.id);
  res.json({ user: { ...publicUser(u, req.user), acceptsDm: u.dm_privacy === 'everyone' || u.id === req.user.id }, counts });
});
app.get('/api/admin/users', requireUser, requireAdmin, (req, res) => {
  res.json({ users: all('SELECT * FROM users WHERE bot = 0 ORDER BY created_at').map((u) => publicUser(u, req.user)) });
});
app.patch('/api/admin/users/:id', requireUser, requireAdmin, (req, res) => {
  const role = req.body?.role;
  if (!['admin', 'editor', 'member'].includes(role)) fail(400, 'Bad role.');
  const id = Number(req.params.id);
  if (pin.pinned && role !== 'admin' && one("SELECT 1 FROM users WHERE id = ? AND group_role = 'owner'", id)) fail(403, "The owner's role can't be changed.");
  if (id === req.user.id && role !== 'admin' && one(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).n < 2) {
    fail(400, 'You are the only admin. Make someone else admin first.');
  }
  run('UPDATE users SET role = ? WHERE id = ?', role, id);
  res.json({ ok: true });
});

app.get('/api/admin/demo', requireUser, requireAdmin, (req, res) => {
  const ids = demoUserIds(db);
  const n = ids.length ? one(`SELECT COUNT(*) AS n FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).n : 0;
  res.json({ users: n });
});
// Removes the example members and everything they posted (posts, files, comments, messages, reactions).
app.delete('/api/admin/demo', requireUser, requireAdmin, (req, res) => {
  const ids = demoUserIds(db).filter((id) => id !== req.user.id);
  if (!ids.length) return res.json({ removed: 0 });
  const inList = `(${ids.map(() => '?').join(',')})`;
  deleteFileRows(`owner_id IN ${inList} OR post_id IN (SELECT id FROM posts WHERE user_id IN ${inList})`, ...ids, ...ids);
  run(`DELETE FROM chat_pins WHERE message_id IN (SELECT id FROM messages WHERE user_id IN ${inList})`, ...ids);
  const info = run(`DELETE FROM users WHERE id IN ${inList}`, ...ids);
  run("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo_users', '[]')");
  res.json({ removed: Number(info.changes) });
});

// ---------------------------------------------------------------- posts (blogs, notes, news)
const KINDS = ['blog', 'note', 'news'];
const NEWS_CATS = ['Study', 'Jobs', 'Internships', 'Tech', 'Exams', 'Events', 'Scholarships', 'Other'];

function postQuery(where, params, order, lim, viewerId = 0) {
  const [vis, visArgs] = nb.visibleSql(viewerId);
  return all(`SELECT p.*, ${AUTHOR_COLS}, (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comment_count,
                     (SELECT name FROM subjects sj WHERE sj.id = p.subject_id) AS subject_name
                FROM posts p JOIN users u ON u.id = p.user_id
               WHERE (${where}) AND ${vis} ORDER BY ${order} LIMIT ${lim}`, ...params, ...visArgs);
}
const postFor = (id, viewer) => postQuery('p.id = ?', [id], 'p.id', 1, viewer.id)[0];

app.get('/api/posts', requireUser, (req, res) => {
  const kind = String(req.query.kind || 'blog');
  if (!KINDS.includes(kind)) fail(400, 'Unknown section.');
  const where = ['p.kind = ?'];
  const params = [kind];
  let section = null;
  if (kind === 'note') {
    section = SECTIONS.includes(req.query.section) ? req.query.section : 'general';
    where.push('p.section = ?'); params.push(section);
    if (section === 'personal') { where.push(`(p.user_id = ? OR EXISTS (SELECT 1 FROM note_shares s WHERE s.post_id = p.id AND s.recipient_id = ? AND s.status = 'active'))`); params.push(req.user.id, req.user.id); }
    if (section === 'academic') {
      if (ACATS.includes(req.query.acat)) { where.push('p.acat = ?'); params.push(req.query.acat); }
      if (intOrNull(req.query.subject)) { where.push('p.subject_id = ?'); params.push(intOrNull(req.query.subject)); }
      else where.push("p.subject_id IN (SELECT id FROM subjects WHERE status = 'active')");
    }
  }
  if (req.query.category) { where.push('p.category = ? COLLATE NOCASE'); params.push(String(req.query.category)); }
  if (req.query.author) { where.push('u.username = ?'); params.push(String(req.query.author)); }
  if (req.query.ftype) { where.push('EXISTS (SELECT 1 FROM files f WHERE f.post_id = p.id AND f.fkind = ?)'); params.push(String(req.query.ftype)); }
  if (req.query.q) {
    const q = `%${String(req.query.q).slice(0, 80)}%`;
    where.push('(p.title LIKE ? OR p.body LIKE ? OR p.tags LIKE ? OR p.category LIKE ? OR EXISTS (SELECT 1 FROM files f WHERE f.post_id = p.id AND f.orig_name LIKE ?))');
    params.push(q, q, q, q, q);
  }
  // Sorting: latest (cursor by id) or top / discussed / viewed (offset paging).
  const sort = ['top', 'discussed', 'viewed'].includes(req.query.sort) ? req.query.sort : 'latest';
  const order = {
    latest: 'p.id DESC',
    top: `(SELECT COUNT(*) FROM reactions r WHERE r.target_type = 'post' AND r.target_id = p.id) DESC, p.id DESC`,
    discussed: 'comment_count DESC, p.id DESC',
    viewed: 'p.views DESC, p.id DESC',
  }[sort];
  const offset = Math.max(0, Math.min(5000, Number(req.query.offset) || 0));
  const before = intOrNull(req.query.before);
  let pinned = [];
  if (!before && !offset && !req.query.author) pinned = postQuery([...where, 'p.pinned = 1'].join(' AND '), params, 'p.id DESC', 10, req.user.id);
  const listWhere = [...where, 'p.pinned = 0'];
  const listParams = [...params];
  if (req.query.author) listWhere.pop();
  if (before && sort === 'latest') { listWhere.push('p.id < ?'); listParams.push(before); }
  const rows = postQuery(listWhere.join(' AND '), listParams, order, sort === 'latest' ? 20 : `20 OFFSET ${offset}`, req.user.id);
  const categories = section === 'general' || !section
    ? all(`SELECT category, COUNT(*) AS n FROM posts WHERE kind = ? AND category != '' AND section = 'general' GROUP BY category COLLATE NOCASE ORDER BY n DESC LIMIT 40`, kind).map((r) => r.category)
    : section === 'personal'
      ? all(`SELECT category, COUNT(*) AS n FROM posts WHERE kind = 'note' AND section = 'personal' AND user_id = ? AND category != '' GROUP BY category COLLATE NOCASE ORDER BY n DESC LIMIT 40`, req.user.id).map((r) => r.category)
      : [];
  res.json({
    pinned: decoratePosts(pinned, req.user),
    posts: decoratePosts(rows, req.user),
    more: rows.length === 20,
    categories,
    canPost: kind === 'news' ? canPostNews(req.user) : section === 'academic' ? nb.can(req.user, 'materials_add') : true,
    section,
    perms: kind === 'note' ? nb.permsOf(req.user) : undefined,
    drive: kind === 'note' ? { enabled: drive.enabled(), connected: drive.isConnected(req.user.id) } : undefined,
  });
});

app.get('/api/posts/:id', requireUser, (req, res) => {
  const pid = Number(req.params.id);
  if (!nb.canSeePost(req.user.id, one('SELECT * FROM posts WHERE id = ?', pid))) fail(404, 'This post was deleted.');
  // Count each member once per post.
  if (one('SELECT 1 FROM posts WHERE id = ?', pid) && run('INSERT OR IGNORE INTO post_views (post_id, user_id) VALUES (?,?)', pid, req.user.id).changes) {
    run('UPDATE posts SET views = views + 1 WHERE id = ?', pid);
  }
  const row = postFor(pid, req.user);
  if (!row) fail(404, 'This post was deleted.');
  const [post] = decoratePosts([row], req.user);
  post.canPinComment = row.user_id === req.user.id || req.user.role === 'admin';
  if (row.kind === 'note' && row.section === 'personal' && row.user_id === req.user.id) post.shareCount = one("SELECT COUNT(*) AS n FROM note_shares WHERE post_id = ? AND status = 'active'", row.id).n;
  const comments = all(`SELECT c.*, ${AUTHOR_COLS} FROM comments c JOIN users u ON u.id = c.user_id WHERE c.post_id = ? ORDER BY c.id`, row.id);
  const reacts = reactionsFor('comment', comments.map((c) => c.id), req.user.id);
  post.comments = comments.map((c) => ({
    id: c.id, body: c.body, parentId: c.parent_id, createdAt: c.created_at, author: authorOf(c), pinned: c.id === row.pinned_comment,
    reactions: reacts.get(c.id), canDelete: c.user_id === req.user.id || req.user.role === 'admin' || row.user_id === req.user.id,
  }));
  res.json({ post });
});

function cleanTags(t) {
  return String(t || '').split(/[,#\s]+/).map((x) => x.trim().toLowerCase().replace(/[^a-z0-9_+-]/g, '')).filter(Boolean).slice(0, 10).join(',');
}
function cleanLink(l) {
  const s = String(l || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) fail(400, 'Links must start with http:// or https://');
    return u.toString().slice(0, 500);
  } catch (e) { if (e instanceof HttpError) throw e; fail(400, 'That link does not look valid.'); }
}

const mimeOfName = (n) => INLINE_MIME[extOf(n)] || 'application/octet-stream';
// Create a note and attach already-uploaded Drive files in one SQLite transaction (all or nothing locally).
// Test-only fault injection (never active in production): header x-test-fault: attach.
function attachToNewPost(req, fileIds, insertPost) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const id = insertPost();
    let n = 0;
    for (const fid of fileIds) n += Number(run("UPDATE files SET post_id = ? WHERE id = ? AND owner_id = ? AND status = 'ready' AND post_id IS NULL", id, fid, req.user.id).changes);
    if (n !== fileIds.length) throw new Error('some uploads were already attached or missing');
    if (process.env.CHATDOCK_TEST_FAULTS === '1' && process.env.NODE_ENV !== 'production' && req.get('x-test-fault') === 'attach') throw new Error('injected attach fault');
    db.exec('COMMIT');
    return id;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const kindOfName = (n) => EXT_KIND[extOf(n)];
app.post('/api/posts', requireUser, uploadAny.array('files', 10), async (req, res) => {
  try {
    limit(`post:${req.user.id}`, 20, 60_000);
    const b = req.body || {};
    const kind = String(b.kind || 'blog');
    if (!KINDS.includes(kind)) fail(400, 'Unknown section.');
    if (kind === 'news' && !canPostNews(req.user)) fail(403, 'Only admins and news editors can post news.');
    const title = str(b.title, 150, { required: true, name: 'Title' });
    const body = str(b.body, 20000, { name: 'Text' });
    let category = str(b.category, 40, { name: 'Category' });
    if (kind === 'news' && !NEWS_CATS.includes(category)) category = 'Other';
    if (kind === 'note' && !(req.files || []).length) fail(400, 'Attach at least one file to share notes.');
    if (kind === 'note') { const empty = (req.files || []).find((f) => !f.size); if (empty) fail(400, `"${fixName(empty.originalname)}" is empty (0 bytes). Choose a file with content.`); }
    // Notes: which part of the Notes section, and who may add there.
    let section = 'general'; let subjectId = null; let acat = ''; let subjectName = '';
    if (kind === 'note') {
      section = SECTIONS.includes(b.section) ? b.section : 'general';
      if (section === 'academic') {
        if (!nb.can(req.user, 'materials_add')) fail(403, 'Only the owner, admins and members allowed to add academic materials can add here.');
        acat = ACATS.includes(b.acat) ? b.acat : fail(400, 'Choose Notes, Practical or Assignment.');
        const subj = one("SELECT * FROM subjects WHERE id = ? AND status = 'active'", intOrNull(b.subjectId));
        if (!subj) fail(400, 'Choose a subject.');
        subjectId = subj.id;
        subjectName = subj.name;
        category = subj.name;
      }
    }
    // Note files go to the uploader's own Google Drive when Drive storage is configured (server storage otherwise).
    let driveIds = null;
    if (kind === 'note' && drive.enabled()) {
      let keys = [];
      try { keys = JSON.parse(b.keys || '[]'); } catch { keys = []; }
      limit(`drive-up:${req.user.id}`, 30, 60_000);
      const target = section === 'personal' ? { kind: 'personal' } : section === 'academic' ? { kind: 'academic', subjectId, subjectName, acat } : { kind: 'shared' };
      try {
        driveIds = await drive.uploadFiles(req.user, req.files || [], target, Array.isArray(keys) ? keys : [], { kindOf: kindOfName, mimeOf: mimeOfName, fixName });
      } catch (e) {
        if (e instanceof DriveError) return driveFail(req, res, e);
        throw e;
      }
    }
    const pinned = b.pinned === '1' && (req.user.role === 'admin' || (kind === 'news' && canPostNews(req.user))) ? 1 : 0;
    const insertPost = () => Number(run(
      `INSERT INTO posts (user_id, kind, title, body, category, tags, link, deadline, pinned, created_at, updated_at, section, subject_id, acat)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      req.user.id, kind, title, body, category, cleanTags(b.tags), cleanLink(b.link), str(b.deadline, 20, { name: 'Deadline' }),
      pinned, now(), now(), section, subjectId, acat).lastInsertRowid);
    let id;
    if (driveIds) {
      // The files are safely in Drive (state "ready"). Creating the note and attaching them is one local step:
      // if it fails, nothing half-done is left and the uploads stay listed for retry / recovery.
      try { id = attachToNewPost(req, driveIds, insertPost); } catch (e) {
        console.error(`[${req.ref}] note could not be saved after Drive upload:`, e.message);
        return res.status(500).json({ error: `Your files are safe in your Google Drive, but the note could not be saved. Press Publish again, or recover the upload in Settings → Google Drive storage. (ref ${req.ref})`, drive: 'attach_failed', ref: req.ref });
      }
    } else {
      id = insertPost();
      saveFiles(req.files, req.user.id, 'post', { postId: id });
    }
    res.json({ post: decoratePosts([postFor(id, req.user)], req.user)[0] });
  } catch (e) { discardUploads(req.files); throw e; }
});

app.patch('/api/posts/:id', requireUser, (req, res) => {
  const p = one('SELECT * FROM posts WHERE id = ?', Number(req.params.id));
  if (!p || !nb.canSeePost(req.user.id, p)) fail(404, 'Post not found.');
  const isAdmin = req.user.role === 'admin';
  const b = req.body || {};
  // Move a note between General Notes and Academic Materials (subject + category).
  if (p.kind === 'note' && (b.section !== undefined || b.subjectId !== undefined || b.acat !== undefined)) {
    if (p.section === 'personal' || b.section === 'personal') fail(400, 'Private notes stay in My Notes.');
    if (!nb.can(req.user, 'materials_edit')) fail(403, 'Only the owner, admins and members allowed to edit academic materials can move notes.');
    const section = b.section === 'general' ? 'general' : 'academic';
    if (section === 'general') run("UPDATE posts SET section = 'general', subject_id = NULL, acat = '', updated_at = ? WHERE id = ?", now(), p.id);
    else {
      const subj = one("SELECT * FROM subjects WHERE id = ? AND status = 'active'", intOrNull(b.subjectId ?? p.subject_id));
      if (!subj) fail(400, 'Choose a subject.');
      const acat = ACATS.includes(b.acat ?? p.acat) ? (b.acat ?? p.acat) : fail(400, 'Choose Notes, Practical or Assignment.');
      run("UPDATE posts SET section = 'academic', subject_id = ?, acat = ?, category = ?, updated_at = ? WHERE id = ?", subj.id, acat, subj.name, now(), p.id);
    }
    secLog(req.user.id, 'material_moved', `post ${p.id} -> ${section}`);
  }
  if (b.pinned !== undefined) {
    if (p.section === 'personal' && p.kind === 'note') fail(400, 'Private notes cannot be pinned.');
    if (!(isAdmin || (p.kind === 'news' && canPostNews(req.user)) || (p.kind === 'note' && p.section === 'academic' && nb.can(req.user, 'materials_edit')))) fail(403, 'Not allowed to pin.');
    run('UPDATE posts SET pinned = ? WHERE id = ?', b.pinned ? 1 : 0, p.id);
  }
  const editing = ['title', 'body', 'category', 'tags', 'link', 'deadline'].some((k) => b[k] !== undefined);
  if (editing) {
    if (!nb.canEditPost(req.user, p)) fail(403, p.section === 'academic' ? 'You are not allowed to edit academic materials.' : 'You can only edit your own posts.');
    run(`UPDATE posts SET title = ?, body = ?, category = ?, tags = ?, link = ?, deadline = ?, updated_at = ? WHERE id = ?`,
      b.title !== undefined ? str(b.title, 150, { required: true, name: 'Title' }) : p.title,
      b.body !== undefined ? str(b.body, 20000, { name: 'Text' }) : p.body,
      b.category !== undefined ? str(b.category, 40, { name: 'Category' }) : p.category,
      b.tags !== undefined ? cleanTags(b.tags) : p.tags,
      b.link !== undefined ? cleanLink(b.link) : p.link,
      b.deadline !== undefined ? str(b.deadline, 20, { name: 'Deadline' }) : p.deadline,
      now(), p.id);
  }
  res.json({ post: decoratePosts([postFor(p.id, req.user)], req.user)[0] });
});

app.delete('/api/posts/:id', requireUser, (req, res) => {
  const p = one('SELECT * FROM posts WHERE id = ?', Number(req.params.id));
  if (!p || !nb.canSeePost(req.user.id, p)) return res.json({ ok: true });
  if (!nb.canDeletePost(req.user, p)) fail(403, p.section === 'academic' ? 'You are not allowed to delete academic materials.' : 'You can only delete your own posts.');
  if (p.kind === 'note' && p.section === 'academic') secLog(req.user.id, 'material_deleted', `post ${p.id} "${p.title.slice(0, 60)}"`);
  deleteFileRows('post_id = ?', p.id);
  run(`DELETE FROM reactions WHERE target_type = 'comment' AND target_id IN (SELECT id FROM comments WHERE post_id = ?)`, p.id);
  run(`DELETE FROM reactions WHERE target_type = 'post' AND target_id = ?`, p.id);
  run('DELETE FROM posts WHERE id = ?', p.id);
  res.json({ ok: true });
});

app.post('/api/posts/:id/comments', requireUser, (req, res) => {
  limit(`comment:${req.user.id}`, 30, 60_000);
  const p = one('SELECT * FROM posts WHERE id = ?', Number(req.params.id));
  if (!p || !nb.canSeePost(req.user.id, p)) fail(404, 'Post not found.');
  const body = str(req.body?.body, 2000, { required: true, name: 'Comment' });
  let parent = intOrNull(req.body?.parentId);
  if (parent) {
    const pc = one('SELECT id, parent_id FROM comments WHERE id = ? AND post_id = ?', parent, p.id);
    parent = pc ? (pc.parent_id || pc.id) : null; // keep threads one level deep
  }
  run('INSERT INTO comments (post_id, user_id, parent_id, body, created_at) VALUES (?,?,?,?,?)', p.id, req.user.id, parent, body, now());
  res.json({ ok: true });
});
app.delete('/api/comments/:id', requireUser, (req, res) => {
  const c = one('SELECT c.*, p.user_id AS post_owner FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?', Number(req.params.id));
  if (!c) return res.json({ ok: true });
  if (c.user_id !== req.user.id && c.post_owner !== req.user.id && req.user.role !== 'admin') fail(403, 'Not allowed.');
  const ids = [c.id, ...all('SELECT id FROM comments WHERE parent_id = ?', c.id).map((r) => r.id)];
  run(`DELETE FROM reactions WHERE target_type = 'comment' AND target_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  run(`DELETE FROM comments WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  run(`UPDATE posts SET pinned_comment = NULL WHERE pinned_comment IN (${ids.map(() => '?').join(',')})`, ...ids);
  res.json({ ok: true });
});

// Pin one comment to the top of a post (post owner or admin). commentId null = unpin.
app.post('/api/posts/:id/pin-comment', requireUser, (req, res) => {
  const p = one('SELECT * FROM posts WHERE id = ?', Number(req.params.id));
  if (!p) fail(404, 'Post not found.');
  if (p.user_id !== req.user.id && req.user.role !== 'admin') fail(403, 'Only the author or an admin can pin comments.');
  const cid = intOrNull(req.body?.commentId);
  if (cid && !one('SELECT 1 FROM comments WHERE id = ? AND post_id = ?', cid, p.id)) fail(404, 'Comment not found.');
  run('UPDATE posts SET pinned_comment = ? WHERE id = ?', cid, p.id);
  res.json({ pinnedComment: cid });
});

// ---------------------------------------------------------------- bookmarks
app.post('/api/bookmarks/:postId', requireUser, (req, res) => {
  const pid = Number(req.params.postId);
  if (!nb.canSeePost(req.user.id, one('SELECT * FROM posts WHERE id = ?', pid))) fail(404, 'Post not found.');
  const had = run('DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?', req.user.id, pid).changes;
  if (!had) run('INSERT INTO bookmarks (user_id, post_id, created_at) VALUES (?,?,?)', req.user.id, pid, now());
  res.json({ saved: !had });
});
app.get('/api/bookmarks', requireUser, (req, res) => {
  const rows = postQuery('p.id IN (SELECT post_id FROM bookmarks WHERE user_id = ?)', [req.user.id], 'p.id DESC', 200, req.user.id);
  res.json({ posts: decoratePosts(rows, req.user) });
});

// ---------------------------------------------------------------- reactions
export const EMOJIS = ['👍', '❤️', '🔥', '😂', '😮', '😢', '💻', '💯', '🧠', '🚀'];
app.post('/api/react', requireUser, (req, res) => {
  limit(`react:${req.user.id}`, 120, 60_000);
  const { type, id, emoji } = req.body || {};
  if (!['post', 'comment', 'msg'].includes(type) || !EMOJIS.includes(emoji)) fail(400, 'Bad reaction.');
  const tid = Number(id);
  if (type === 'post' && !nb.canSeePost(req.user.id, one('SELECT * FROM posts WHERE id = ?', tid))) fail(404, 'Not found.');
  if (type === 'comment' && !nb.canSeePost(req.user.id, one('SELECT p.* FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?', tid))) fail(404, 'Not found.');
  if (type === 'msg') {
    const m = one('SELECT chat_key FROM messages WHERE id = ?', tid);
    if (!m || !canSeeChat(req.user.id, m.chat_key)) fail(404, 'Not found.');
  }
  const exists = one('SELECT 1 FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ? AND emoji = ?', type, tid, req.user.id, emoji);
  if (exists) run('DELETE FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ? AND emoji = ?', type, tid, req.user.id, emoji);
  else run('INSERT INTO reactions (target_type, target_id, user_id, emoji, created_at) VALUES (?,?,?,?,?)', type, tid, req.user.id, emoji, now());
  res.json({ reactions: reactionsFor(type, [tid], req.user.id).get(tid) });
});

// ---------------------------------------------------------------- chats (group, saved, direct)
function chatKeyFor(user, chat) {
  if (chat === 'group') return 'group';
  if (chat === 'saved') return `saved:${user.id}`;
  const m = /^dm-(\d+)$/.exec(chat);
  if (m) {
    const other = Number(m[1]);
    if (other === user.id) return `saved:${user.id}`;
    if (!one('SELECT 1 FROM users WHERE id = ?', other)) fail(404, 'User not found.');
    return `dm:${Math.min(user.id, other)}:${Math.max(user.id, other)}`;
  }
  fail(404, 'Unknown chat.');
}
function canSeeChat(uid, key) {
  if (key === 'group') return true;
  if (key === `saved:${uid}`) return true;
  const m = /^dm:(\d+):(\d+)$/.exec(key);
  return !!m && (Number(m[1]) === uid || Number(m[2]) === uid);
}
const MSG_SELECT = `SELECT m.*, ${AUTHOR_COLS} FROM messages m JOIN users u ON u.id = m.user_id`;

app.get('/api/chats', requireUser, (req, res) => {
  const uid = req.user.id;
  const vis = gb.visibleSql(req.user);
  const lastOf = (key) => one(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} ORDER BY m.id DESC LIMIT 1`, key);
  const unread = (key) => one(`SELECT COUNT(*) AS n FROM messages m WHERE m.chat_key = ? AND m.user_id != ? AND ${vis}
                                AND m.id > COALESCE((SELECT last_id FROM chat_reads WHERE user_id = ? AND chat_key = ?), 0)`, key, uid, uid, key).n;
  const preview = (m) => (m ? { body: m.body, author: m.a_display_name, mine: m.user_id === uid, at: m.created_at,
    hasFile: !!one('SELECT 1 FROM files WHERE message_id = ?', m.id) } : null);
  const dmKeys = all(`SELECT chat_key, MAX(id) AS last FROM messages WHERE chat_key LIKE ? OR chat_key LIKE ? GROUP BY chat_key ORDER BY last DESC LIMIT 100`,
    `dm:${uid}:%`, `dm:%:${uid}`);
  const dms = dmKeys.map(({ chat_key: key }) => {
    const [, a, b] = key.split(':').map(Number);
    const other = one('SELECT * FROM users WHERE id = ?', a === uid ? b : a);
    return other ? { id: `dm-${other.id}`, peer: publicUser(other, req.user), last: preview(lastOf(key)), unread: unread(key) } : null;
  }).filter(Boolean);
  res.json({
    group: { id: 'group', last: preview(lastOf('group')), unread: unread('group'), members: one("SELECT COUNT(*) AS n FROM users WHERE bot = 0 AND approval = 'approved'").n },
    saved: { id: 'saved', last: preview(lastOf(`saved:${uid}`)) },
    dms,
  });
});

app.get('/api/chats/:chat/messages', requireUser, (req, res) => {
  const key = chatKeyFor(req.user, req.params.chat);
  const after = intOrNull(req.query.after);
  const before = intOrNull(req.query.before);
  const to = intOrNull(req.query.to); // jump to a message: load everything older than `before` down to `to` (no gaps)
  let rows;
  let missing = false;
  let more = null;
  const vis = gb.visibleSql(req.user);
  if (after) rows = all(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} AND m.id > ? ORDER BY m.id LIMIT 200`, key, after);
  else if (before && to) {
    if (!one(`SELECT 1 FROM messages m WHERE m.id = ? AND m.chat_key = ? AND ${vis}`, to, key)) { rows = []; missing = true; more = true; }
    else {
      // Newest first, so the loaded history stays continuous even if the target is very far back (client repeats).
      rows = all(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} AND m.id < ? AND m.id >= ? ORDER BY m.id DESC LIMIT 1000`, key, before, to);
      if (rows.length && rows[rows.length - 1].id === to) {
        // Reached it: add a little context above the target.
        rows = rows.concat(all(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} AND m.id < ? ORDER BY m.id DESC LIMIT 10`, key, to));
      }
      rows.reverse();
      more = rows.length ? !!one(`SELECT 1 FROM messages m WHERE m.chat_key = ? AND ${vis} AND m.id < ? LIMIT 1`, key, rows[0].id) : true;
    }
  } else rows = all(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} ${before ? 'AND m.id < ?' : ''} ORDER BY m.id DESC LIMIT 50`, key, ...(before ? [before] : [])).reverse();
  let peer = null;
  const m = /^dm-(\d+)$/.exec(req.params.chat);
  if (m && key.startsWith('dm:')) {
    const other = one('SELECT * FROM users WHERE id = ?', Number(m[1]));
    peer = { ...publicUser(other, req.user), acceptsDm: other.dm_privacy === 'everyone' || !!one('SELECT 1 FROM messages WHERE chat_key = ? LIMIT 1', key) };
  }
  // Edits and deletions since the client's last poll.
  let changed = [];
  const since = intOrNull(req.query.since);
  if (since) changed = decorateMessages(all(`${MSG_SELECT} WHERE m.chat_key = ? AND ${vis} AND m.edited_at > ?`, key, since), req.user);
  const deleted = since ? all('SELECT message_id FROM deleted_messages WHERE chat_key = ? AND deleted_at > ?', key, since).map((r) => r.message_id) : [];
  // Read receipts: how far the other person has read (private chats only).
  let peerRead = 0;
  if (key.startsWith('dm:')) {
    const [, a, b] = key.split(':').map(Number);
    peerRead = one('SELECT last_id FROM chat_reads WHERE user_id = ? AND chat_key = ?', a === req.user.id ? b : a, key)?.last_id || 0;
  }
  res.json({
    messages: decorateMessages(rows, req.user), peer, changed, deleted, serverTime: now(), more: more ?? (!after && rows.length === 50), missing,
    pinned: pinnedOf(key), typing: typingIn(key, req.user.id), peerRead,
    group: key === 'group' ? gb.stateFor(req.user) : null,
  });
});

function pinnedOf(key) {
  const pin = one(`SELECT m.id, m.body, u.display_name, (SELECT COUNT(*) FROM files f WHERE f.message_id = m.id) AS nfiles
                     FROM chat_pins p JOIN messages m ON m.id = p.message_id JOIN users u ON u.id = m.user_id WHERE p.chat_key = ?`, key);
  return pin ? { id: pin.id, body: pin.body.slice(0, 200), author: pin.display_name, hasFile: pin.nfiles > 0 } : null;
}

// "is typing…" lives only in memory for a few seconds.
const typing = new Map(); // chat_key -> Map(userId -> { name, at })
function typingIn(key, viewerId) {
  const m = typing.get(key);
  if (!m) return [];
  const out = [];
  for (const [uid, t] of m) {
    if (now() - t.at > 6000) m.delete(uid);
    else if (uid !== viewerId) out.push(t.name);
  }
  if (!m.size) typing.delete(key);
  return out.slice(0, 3);
}
app.post('/api/chats/:chat/typing', requireUser, (req, res) => {
  limit(`typing:${req.user.id}`, 60, 60_000);
  const key = chatKeyFor(req.user, req.params.chat);
  if (!key.startsWith('saved:')) {
    if (!typing.has(key)) typing.set(key, new Map());
    typing.get(key).set(req.user.id, { name: req.user.display_name, at: now() });
  }
  res.json({ ok: true });
});

// Pin a message at the top of a chat. Group: admins only. Private / saved: either person.
app.post('/api/chats/:chat/pin', requireUser, (req, res) => {
  const key = chatKeyFor(req.user, req.params.chat);
  if (key === 'group' && !gb.isStaff(req.user)) fail(403, 'Only admins can pin messages in the group.');
  const mid = intOrNull(req.body?.messageId);
  if (!mid) run('DELETE FROM chat_pins WHERE chat_key = ?', key);
  else {
    if (!one('SELECT 1 FROM messages WHERE id = ? AND chat_key = ? AND visible_to IS NULL', mid, key)) fail(404, 'Message not found.');
    run(`INSERT INTO chat_pins (chat_key, message_id, pinned_by, pinned_at) VALUES (?,?,?,?)
         ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`,
    key, mid, req.user.id, now());
  }
  res.json({ pinned: pinnedOf(key) });
});

app.post('/api/chats/:chat/messages', requireUser, uploadAny.array('files', 10), (req, res) => {
  try {
    limit(`msg:${req.user.id}`, 40, 60_000);
    const key = chatKeyFor(req.user, req.params.chat);
    if (key.startsWith('dm:')) {
      const [, a, b] = key.split(':').map(Number);
      const other = one('SELECT dm_privacy FROM users WHERE id = ?', a === req.user.id ? b : a);
      const started = one('SELECT 1 FROM messages WHERE chat_key = ? LIMIT 1', key);
      if (other.dm_privacy === 'nobody' && !started && req.user.role !== 'admin') fail(403, 'This user does not accept new private messages.');
    }
    const body = str(req.body?.body, 4000, { name: 'Message' });
    if (!body && !(req.files || []).length) fail(400, 'Message is empty.');
    let replyTo = intOrNull(req.body?.replyTo);
    if (replyTo && !one(`SELECT 1 FROM messages m WHERE m.id = ? AND m.chat_key = ? AND ${gb.visibleSql(req.user)}`, replyTo, key)) replyTo = null;
    if (key === 'group') {
      // Admin bot commands: stored for admins only and answered by Nexus Bot.
      if (!(req.files || []).length) {
        const cmdId = gb.handle(req.user, body, replyTo);
        if (cmdId) {
          run(`INSERT INTO chat_reads (user_id, chat_key, last_id) VALUES (?,?,?)
               ON CONFLICT(user_id, chat_key) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`, req.user.id, key, cmdId);
          return res.json({ message: decorateMessages([one(`${MSG_SELECT} WHERE m.id = ?`, cmdId)], req.user)[0], command: true });
        }
      }
      gb.checkCanWrite(req.user, { body, files: (req.files || []).length });
    }
    const info = run('INSERT INTO messages (chat_key, user_id, body, reply_to, created_at) VALUES (?,?,?,?,?)', key, req.user.id, body, replyTo, now());
    const id = Number(info.lastInsertRowid);
    if (key === 'group') gb.afterWrite(req.user);
    saveFiles(req.files, req.user.id, 'message', { messageId: id });
    typing.get(key)?.delete(req.user.id);
    run(`INSERT INTO chat_reads (user_id, chat_key, last_id) VALUES (?,?,?)
         ON CONFLICT(user_id, chat_key) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`, req.user.id, key, id);
    res.json({ message: decorateMessages([one(`${MSG_SELECT} WHERE m.id = ?`, id)], req.user)[0] });
  } catch (e) { discardUploads(req.files); throw e; }
});

app.patch('/api/messages/:id', requireUser, (req, res) => {
  const m = one('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m || m.user_id !== req.user.id) fail(403, 'You can only edit your own messages.');
  const body = str(req.body?.body, 4000, { name: 'Message' });
  if (!body && !one('SELECT 1 FROM files WHERE message_id = ?', m.id)) fail(400, 'Message is empty.');
  run('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?', body, now(), m.id);
  res.json({ message: decorateMessages([one(`${MSG_SELECT} WHERE m.id = ?`, m.id)], req.user)[0] });
});
app.delete('/api/messages/:id', requireUser, (req, res) => {
  const m = one('SELECT * FROM messages WHERE id = ?', Number(req.params.id));
  if (!m) return res.json({ ok: true });
  if (m.user_id !== req.user.id) {
    if (!(gb.isStaff(req.user) && m.chat_key === 'group')) fail(403, 'Not allowed.');
    const author = one('SELECT * FROM users WHERE id = ?', m.user_id);
    if (author && !author.bot && gb.isStaff(author) && !gb.isOwner(req.user)) fail(403, "Only the owner can delete admins' messages.");
  }
  deleteMessage(m);
  res.json({ ok: true });
});

app.post('/api/chats/:chat/read', requireUser, (req, res) => {
  const key = chatKeyFor(req.user, req.params.chat);
  const last = intOrNull(req.body?.lastId) || 0;
  run(`INSERT INTO chat_reads (user_id, chat_key, last_id) VALUES (?,?,?)
       ON CONFLICT(user_id, chat_key) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`, req.user.id, key, last);
  res.json({ ok: true });
});

// Lightweight poll for badges and notifications.
app.get('/api/ping', requireUser, (req, res) => {
  const uid = req.user.id;
  const unreadIn = (where, ...a) => one(`SELECT COUNT(*) AS n FROM messages m WHERE ${where} AND ${gb.visibleSql(req.user)} AND m.user_id != ?
      AND m.id > COALESCE((SELECT last_id FROM chat_reads r WHERE r.user_id = ? AND r.chat_key = m.chat_key), 0)`, ...a, uid, uid).n;
  const latest = (kind) => one("SELECT MAX(id) AS id FROM posts WHERE kind = ? AND section != 'personal'", kind).id || 0;
  const newest = one(`SELECT m.id, m.chat_key, m.body, u.display_name FROM messages m JOIN users u ON u.id = m.user_id
                       WHERE (m.chat_key = 'group' OR m.chat_key LIKE ? OR m.chat_key LIKE ?) AND ${gb.visibleSql(req.user)} AND m.user_id != ?
                       ORDER BY m.id DESC LIMIT 1`, `dm:${uid}:%`, `dm:%:${uid}`, uid);
  res.json({
    unread: {
      group: unreadIn(`m.chat_key = 'group'`),
      dms: unreadIn('(m.chat_key LIKE ? OR m.chat_key LIKE ?)', `dm:${uid}:%`, `dm:%:${uid}`),
    },
    latest: { blog: latest('blog'), note: latest('note'), news: latest('news') },
    secret: secret.pingFor(uid),
    loginRequests: ap.isOwner(req.user) ? ap.counts().pending : 0,
    newest: newest ? { id: newest.id, chat: newest.chat_key === 'group' ? 'group' : 'dm', body: newest.body.slice(0, 120), author: newest.display_name } : null,
  });
});

// ---------------------------------------------------------------- secret chats (E2E, memory only)
const secret = mountSecret(app, { express, requireUser, fail, limit, one, publicUser });

// ---------------------------------------------------------------- search
app.get('/api/search', requireUser, (req, res) => {
  // Operators: from:@user  in:notes|blogs|news|files|people|chats  type:pdf|image|doc|slide|sheet|code|archive
  const raw = String(req.query.q || '').trim().slice(0, 120);
  const ops = { from: null, in: null, type: null };
  const text = raw.replace(/(?:^|\s)(from|in|type):(@?[\w-]+)/gi, (_m, k, v) => { ops[k.toLowerCase()] = v.replace(/^@/, '').toLowerCase(); return ' '; })
    .replace(/\s+/g, ' ').trim();
  const empty = { posts: [], files: [], users: [], messages: [], ops };
  if (ops.type && !KIND_BY_EXT[ops.type]) ops.type = null;
  if (text.length < 2 && !ops.from && !ops.type) return res.json(empty);
  let author = null;
  if (ops.from) {
    author = one('SELECT id FROM users WHERE username = ?', ops.from);
    if (!author) return res.json({ ...empty, note: `No one is called @${ops.from}.` });
  }
  const scope = ops.in ? ({ blog: 'blog', blogs: 'blog', note: 'note', notes: 'note', news: 'news', file: 'files', files: 'files',
    people: 'people', users: 'people', chat: 'chats', chats: 'chats', messages: 'chats', group: 'chats', dm: 'chats' }[ops.in] || null) : null;
  const q = `%${text.replace(/^[@#]/, '')}%`;
  const uid = req.user.id;

  let posts = [];
  if (!scope || ['blog', 'note', 'news'].includes(scope)) {
    const w = []; const a = [];
    if (text) { w.push('(p.title LIKE ? OR p.body LIKE ? OR p.tags LIKE ? OR p.category LIKE ?)'); a.push(q, q, q, q); }
    if (author) { w.push('p.user_id = ?'); a.push(author.id); }
    if (scope) { w.push('p.kind = ?'); a.push(scope); }
    if (ops.type) { w.push('EXISTS (SELECT 1 FROM files f WHERE f.post_id = p.id AND f.fkind = ?)'); a.push(ops.type); }
    posts = postQuery(w.join(' AND ') || '1', a, 'p.id DESC', 40, uid);
  }
  let files = [];
  if (!scope || scope === 'files' || scope === 'note') {
    const w = ["f.scope = 'post'"]; const a = [];
    if (text) { w.push('f.orig_name LIKE ?'); a.push(q); }
    if (author) { w.push('f.owner_id = ?'); a.push(author.id); }
    if (ops.type) { w.push('f.fkind = ?'); a.push(ops.type); }
    const [vis, visArgs] = nb.visibleSql(uid);
    files = all(`SELECT f.*, p.title AS post_title, p.kind AS post_kind FROM files f JOIN posts p ON p.id = f.post_id
                  WHERE ${w.join(' AND ')} AND f.status NOT IN ('uploading', 'failed') AND ${vis} ORDER BY f.id DESC LIMIT 40`, ...a, ...visArgs)
      .map((f) => ({ ...fileShape(f), postId: f.post_id, postTitle: f.post_title, postKind: f.post_kind }));
  }
  const users = (!scope || scope === 'people') && !author && !ops.type && text
    ? all(`SELECT * FROM users WHERE (username LIKE ? OR display_name LIKE ?) AND approval = 'approved'
            ORDER BY (username = ?) DESC, (username LIKE ?) DESC LIMIT 20`, q, q, text.replace(/^@/, ''), `${text.replace(/^@/, '')}%`).map((u) => publicUser(u, req.user))
    : [];
  let msgs = [];
  if ((!scope || scope === 'chats') && !ops.type) {
    const w = [`(m.chat_key = 'group' OR m.chat_key = ? OR m.chat_key LIKE ? OR m.chat_key LIKE ?)`, gb.visibleSql(req.user)]; const a = [`saved:${uid}`, `dm:${uid}:%`, `dm:%:${uid}`];
    if (text) { w.push('m.body LIKE ?'); a.push(q); }
    if (author) { w.push('m.user_id = ?'); a.push(author.id); }
    msgs = all(`${MSG_SELECT} WHERE ${w.join(' AND ')} ORDER BY m.id DESC LIMIT 30`, ...a);
  }
  const messages = decorateMessages(msgs, req.user).map((m) => {
    let open = 'group';
    if (m.chat.startsWith('saved:')) open = 'saved';
    else if (m.chat.startsWith('dm:')) {
      const [, a, b] = m.chat.split(':').map(Number);
      open = `dm-${a === uid ? b : a}`;
    }
    return { ...m, open };
  });
  res.json({ posts: decoratePosts(posts, req.user), files, users, messages, ops });
});

// ---------------------------------------------------------------- stats (technical view)
const STARTED = now();
app.get('/api/stats', requireUser, (req, res) => {
  const t = now();
  const day = 86400_000;
  const since = t - 14 * day;
  const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const first = startOfDay(since + day);
  const days = Array.from({ length: 14 }, (_, i) => ({ day: first + i * day, posts: 0, messages: 0, comments: 0 }));
  const bucket = (rows, field) => {
    for (const r of rows) { const i = Math.floor((r.created_at - first) / day); if (i >= 0 && i < 14) days[i][field] += 1; }
  };
  // Only public activity is counted: private chats are never included.
  bucket(all('SELECT created_at FROM posts WHERE created_at >= ?', first), 'posts');
  bucket(all(`SELECT created_at FROM messages WHERE chat_key = 'group' AND created_at >= ?`, first), 'messages');
  bucket(all('SELECT created_at FROM comments WHERE created_at >= ?', first), 'comments');
  const tagCount = new Map();
  for (const { tags } of all(`SELECT tags FROM posts WHERE tags != '' AND section != 'personal'`)) for (const tg of tags.split(',')) if (tg) tagCount.set(tg, (tagCount.get(tg) || 0) + 1);
  const out = {
    users: one('SELECT COUNT(*) AS n FROM users').n,
    online: one('SELECT COUNT(*) AS n FROM users WHERE last_seen > ? AND show_seen = 1', t - ONLINE_MS).n,
    active7d: one('SELECT COUNT(*) AS n FROM users WHERE last_seen > ?', t - 7 * day).n,
    posts: Object.fromEntries(KINDS.map((k) => [k, one('SELECT COUNT(*) AS n FROM posts WHERE kind = ?', k).n])),
    comments: one('SELECT COUNT(*) AS n FROM comments').n,
    groupMessages: one(`SELECT COUNT(*) AS n FROM messages WHERE chat_key = 'group'`).n,
    reactions: one('SELECT COUNT(*) AS n FROM reactions').n,
    views: one('SELECT COALESCE(SUM(views), 0) AS n FROM posts').n,
    files: all(`SELECT fkind AS kind, COUNT(*) AS n, SUM(size) AS bytes FROM files WHERE scope = 'post' GROUP BY fkind ORDER BY bytes DESC`),
    topTags: [...tagCount].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag, n]) => ({ tag, n })),
    topPosters: all(`SELECT u.username, u.display_name AS displayName, COUNT(*) AS n FROM posts p JOIN users u ON u.id = p.user_id
                      GROUP BY p.user_id ORDER BY n DESC LIMIT 5`),
    activity: days,
    secretChats: secret.activeCount(),
    server: { uptime: t - STARTED, node: process.version, time: t, version: '1.1.0' },
  };
  if (req.user.role === 'admin') {
    let dbBytes = 0;
    for (const f of ['notenexus.db', 'notenexus.db-wal']) { try { dbBytes += fs.statSync(path.join(DATA_DIR, f)).size; } catch { /* none */ } }
    out.server.admin = {
      dbBytes,
      uploadBytes: one('SELECT COALESCE(SUM(size), 0) AS n FROM files').n,
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      sessions: one('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', t).n,
    };
  }
  res.json(out);
});

// ---------------------------------------------------------------- online wallpapers (4K-8K)
// Wallhaven has no CORS headers, so the server asks on the browser's behalf.
// purity=100 (safe for work only) is forced and cannot be changed by the client.
const wallCache = new Map();
async function cachedJson(url, ttlMs) {
  const hit = wallCache.get(url);
  if (hit && hit.until > now()) return hit.data;
  const r = await fetch(url, { headers: { 'User-Agent': 'Chat-Dock/1.0 (wallpaper picker)' }, signal: AbortSignal.timeout(12_000) });
  if (!r.ok) fail(502, r.status === 429 ? 'Wallpaper source is busy. Try again in a minute.' : 'Wallpaper source did not answer.');
  const data = await r.json();
  wallCache.set(url, { data, until: now() + ttlMs });
  if (wallCache.size > 300) wallCache.delete(wallCache.keys().next().value);
  return data;
}
const WALL_EXCLUDE = '-ecchi -cleavage -thighs -swimsuit -bikini -lingerie -underwear -panties -topless -ass -stockings -pantyhose -feet -nude';
const RES_MIN = { '4k': [3840, 2160], '5k': [5120, 2880], '8k': [7680, 4320] };

app.get('/api/wallpapers/online', requireUser, async (req, res) => {
  limit(`wall:${req.user.id}`, 60, 60_000);
  const cat = { anime: '010', general: '100', all: '110' }[req.query.cat] || '010';
  const [w, h] = RES_MIN[req.query.res] || RES_MIN['4k'];
  const ratio = ['portrait', 'landscape'].includes(req.query.ratio) ? req.query.ratio : '';
  const atleast = ratio === 'portrait' ? `${h}x${w}` : `${w}x${h}`;
  const sorting = ['toplist', 'random', 'date_added', 'views', 'favorites'].includes(req.query.sort) ? req.query.sort : 'favorites';
  const page = Math.min(50, Math.max(1, Number(req.query.page) || 1));
  const p = new URLSearchParams({ categories: cat, purity: '100', atleast, sorting, page: String(page) });
  if (ratio) p.set('ratios', ratio);
  if (sorting === 'toplist') p.set('topRange', '1y');
  if (sorting === 'random') p.set('seed', String(req.query.seed || 'nn').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'nn');
  // Even with purity=sfw, some art is suggestive; these tag exclusions keep a college feed clean.
  const q = String(req.query.q || '').replace(/[^\p{L}\p{N} _]/gu, '').slice(0, 60).trim();
  p.set('q', `${q} ${WALL_EXCLUDE}`.trim());
  const data = await cachedJson(`https://wallhaven.cc/api/v1/search?${p}`, 10 * 60_000);
  res.json({
    items: (data.data || []).filter((x) => x.purity === 'sfw').map((x) => ({
      id: `wh-${x.id}`, full: x.path, thumb: x.thumbs?.large || x.thumbs?.small, preview: x.thumbs?.original || x.thumbs?.large, w: x.dimension_x, h: x.dimension_y,
      size: x.file_size, colors: x.colors || [], source: x.url,
    })),
    page,
    lastPage: data.meta?.last_page || page,
  });
});

// Automatic wallpaper: one 4K-8K anime picture per section, from a themed pool of the most-favourited
// safe-for-work images. The browser keeps its pick for a day, then asks again for a fresh one.
const AUTO_THEMES = { notes: 'books', news: 'city', blogs: 'sunset', group: 'night sky', private: 'rain', default: 'clouds' };
app.get('/api/wallpapers/auto', requireUser, async (req, res) => {
  limit(`wall:${req.user.id}`, 60, 60_000);
  const section = Object.hasOwn(AUTO_THEMES, req.query.section) ? req.query.section : 'default';
  const portrait = req.query.ratio === 'portrait';
  const avoid = String(req.query.avoid || '').slice(0, 40);
  const pool = [];
  for (const page of [1, 2]) {
    const p = new URLSearchParams({
      categories: '010', purity: '100', sorting: 'favorites', page: String(page),
      atleast: portrait ? '2160x3840' : '3840x2160', ratios: portrait ? 'portrait' : 'landscape',
      q: `${AUTO_THEMES[section]} ${WALL_EXCLUDE}`,
    });
    const data = await cachedJson(`https://wallhaven.cc/api/v1/search?${p}`, 6 * 3600_000);
    pool.push(...(data.data || []).filter((x) => x.purity === 'sfw' && (!x.file_size || x.file_size < 22 * 1024 * 1024)));
    if ((data.meta?.last_page || 1) <= page) break;
  }
  const choices = pool.filter((x) => `wh-${x.id}` !== avoid);
  if (!choices.length) fail(404, 'No wallpaper found for this section.');
  const x = choices[crypto.randomInt(choices.length)];
  res.json({
    section, theme: AUTO_THEMES[section],
    item: { id: `wh-${x.id}`, full: x.path, thumb: x.thumbs?.large || x.thumbs?.small, preview: x.thumbs?.original || x.thumbs?.large, w: x.dimension_x, h: x.dimension_y, size: x.file_size, source: x.url },
  });
});

// Anime collections: the 20 most-favourited safe-for-work 4K-8K wallpapers of a series
// (wallhaven has no star ratings; "most favourited of all time" is the closest thing to a 10/10).
// Screen-shaped pictures come first; if a series has fewer than 20, the best of the other shape fill up.
const COLLECTIONS = {
  'demon-slayer': { label: 'Demon Slayer', q: 'Kimetsu no Yaiba' },
  'attack-on-titan': { label: 'Attack on Titan', q: 'Shingeki no Kyojin' },
  'hells-paradise': { label: "Hell's Paradise (Gabimaru)", q: 'Jigokuraku' },
  'one-piece': { label: 'One Piece', q: 'One Piece' },
};
async function wallSearch(q, ratio, page = 1) {
  const p = new URLSearchParams({
    categories: '010', purity: '100', sorting: 'favorites', page: String(page),
    atleast: ratio === 'portrait' ? '2160x3840' : '3840x2160', ratios: ratio, q: `${q} ${WALL_EXCLUDE}`,
  });
  const data = await cachedJson(`https://wallhaven.cc/api/v1/search?${p}`, 12 * 3600_000);
  return (data.data || []).filter((x) => x.purity === 'sfw');
}
app.get('/api/wallpapers/collections', requireUser, (req, res) => {
  res.json({ collections: Object.entries(COLLECTIONS).map(([id, c]) => ({ id, label: c.label })) });
});
app.get('/api/wallpapers/collection/:id', requireUser, async (req, res) => {
  limit(`wall:${req.user.id}`, 60, 60_000);
  const c = Object.hasOwn(COLLECTIONS, req.params.id) ? COLLECTIONS[req.params.id] : null;
  if (!c) fail(404, 'Unknown collection.');
  const ratio = req.query.ratio === 'portrait' ? 'portrait' : 'landscape';
  const other = ratio === 'portrait' ? 'landscape' : 'portrait';
  const picked = [];
  const seen = new Set();
  const take = (list, fits) => {
    for (const x of list) {
      if (picked.length >= 20) break;
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      picked.push({ x, fits });
    }
  };
  take(await wallSearch(c.q, ratio, 1), true);
  if (picked.length < 20) take(await wallSearch(c.q, other, 1), false);
  // Best first: screen-shaped pictures by favourites, then the other shape by favourites.
  picked.sort((a, b) => (Number(b.fits) - Number(a.fits)) || ((b.x.favorites || 0) - (a.x.favorites || 0)));
  res.json({
    id: req.params.id, label: c.label, ratio,
    items: picked.map(({ x, fits }, i) => ({
      rank: i + 1, fitsScreen: fits, favorites: x.favorites || 0, views: x.views || 0,
      id: `wh-${x.id}`, full: x.path, thumb: x.thumbs?.large || x.thumbs?.small, preview: x.thumbs?.original || x.thumbs?.large,
      w: x.dimension_x, h: x.dimension_y, size: x.file_size, source: x.url,
    })),
  });
});

app.get('/api/wallpapers/photos', requireUser, async (req, res) => {
  limit(`wall:${req.user.id}`, 60, 60_000);
  const page = Math.min(30, Math.max(1, Number(req.query.page) || 1));
  const portrait = req.query.ratio === 'portrait';
  const k8 = req.query.res === '8k';
  const [w, h] = k8 ? [7680, 4320] : [3840, 2160];
  const data = await cachedJson(`https://picsum.photos/v2/list?page=${page}&limit=30`, 60 * 60_000);
  res.json({
    items: data.map((x) => ({
      id: `ps-${x.id}`,
      full: `https://picsum.photos/id/${x.id}/${portrait ? h : w}/${portrait ? w : h}`,
      thumb: `https://picsum.photos/id/${x.id}/${portrait ? 270 : 480}/${portrait ? 480 : 270}`,
      preview: `https://picsum.photos/id/${x.id}/${portrait ? 540 : 960}/${portrait ? 960 : 540}`,
      w: portrait ? h : w, h: portrait ? w : h, author: x.author, source: x.url,
    })),
    page,
    lastPage: 30,
  });
});

// ---------------------------------------------------------------- files
// Errors for file links: a readable page when opened in the browser, JSON for the app.
// `reconnect` adds a "Reconnect Google Drive" action; only pass it for the file's own owner.
function fileError(req, res, status, message, { code, reconnect = false } = {}) {
  if (status >= 500 || status === 409) message = `${message} (ref ${req.ref})`;
  if ((req.get('accept') || '').includes('text/html')) {
    res.status(status).type('html').send(fileErrorPage(message, { reconnect }));
  } else res.status(status).json({ error: message, ...(code ? { code } : {}), ...(reconnect ? { reconnect: true } : {}) });
}
async function sendFile(req, res) {
  if (!req.user) fail(401, 'Please log in.');
  const f = one('SELECT * FROM files WHERE id = ?', Number(req.params.id));
  if (!f || ['uploading', 'failed'].includes(f.status)) return fileError(req, res, 404, 'File not found.');
  let allowed = false;
  const post = f.scope === 'post' ? one('SELECT * FROM posts WHERE id = ?', f.post_id) : null;
  if (f.scope === 'avatar') allowed = true;
  else if (f.scope === 'post') allowed = nb.canSeePost(req.user.id, post);
  else if (f.scope === 'wallpaper') allowed = f.owner_id === req.user.id;
  else if (f.scope === 'message') {
    const m = one('SELECT chat_key FROM messages WHERE id = ?', f.message_id);
    allowed = !!m && canSeeChat(req.user.id, m.chat_key);
  }
  if (!allowed) { secLog(req.user.id, 'file_access_denied', `file ${f.id}`); return fileError(req, res, 404, 'File not found.'); }
  const inline = f.mime !== 'application/octet-stream' && req.query.download === undefined;
  // Private (My Notes) files are never kept in browser or proxy caches, so removing someone's access stops every
  // later download. Copies a person already saved on their own device can't be taken back.
  const privateNote = post?.kind === 'note' && post.section === 'personal';
  const cacheControl = privateNote ? 'private, no-store' : f.storage === 'drive' ? 'private, max-age=3600' : 'private, max-age=604800';
  if (f.storage === 'drive') {
    limit(`dl:${req.user.id}`, 240, 60_000);
    try { await drive.streamDownload(f, res, { inline, cacheControl }); } catch (e) {
      if (!(e instanceof DriveError)) throw e;
      console.warn(`[${req.ref}] drive download ${e.code} (file ${f.id})`);
      // Same error, worded for the viewer: the owner is asked to reconnect (with a button), anyone else is told
      // the uploader has to. Permission was already checked above; this only changes the wording.
      const isOwner = f.owner_id === req.user.id;
      if (!res.headersSent) {
        fileError(req, res, e.status, driveFileMessage(e.code, { isOwner, fallback: e.message }),
          { code: e.code, reconnect: canOfferReconnect(e.code, { isOwner }) });
      }
    }
    return;
  }
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', cacheControl);
  res.attachment(f.orig_name);
  if (inline) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
  res.sendFile(path.join(UPLOAD_DIR, f.stored_name), (err) => { if (err && !res.headersSent) res.status(404).end(); });
}
app.get('/files/:id', sendFile);
app.get('/files/:id/:name', sendFile);

// ---------------------------------------------------------------- unattached Drive uploads (recovery)
// Files that are in the member's Drive but not attached to any note. Recover = make a private note (My Notes)
// with them; the member can then move/share it. Forget = remove Chat-Dock's record only (the Drive file stays).
app.post('/api/drive/unattached/recover', requireUser, async (req, res) => {
  limit(`drive-recover:${req.user.id}`, 20, 60_000);
  await drive.reconcile(req.user.id);
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 10);
  if (!ids.length) fail(400, 'Choose at least one upload.');
  const rows = all(`SELECT id FROM files WHERE id IN (${ids.map(() => '?').join(',')}) AND owner_id = ? AND storage = 'drive' AND status = 'ready' AND post_id IS NULL`, ...ids, req.user.id);
  if (rows.length !== ids.length) fail(409, 'Some of these uploads are not available any more. Refresh the list.');
  const title = str(req.body?.title, 150, { name: 'Title' }) || `Recovered upload (${new Date().toISOString().slice(0, 10)})`;
  const id = attachToNewPost(req, ids, () => Number(run(
    `INSERT INTO posts (user_id, kind, title, body, category, tags, link, deadline, pinned, created_at, updated_at, section, subject_id, acat)
     VALUES (?, 'note', ?, '', '', '', '', '', 0, ?, ?, 'personal', NULL, '')`, req.user.id, title, now(), now()).lastInsertRowid));
  secLog(req.user.id, 'drive_upload_recovered', `${ids.length} file(s) -> note ${id}`);
  res.json({ post: decoratePosts([postFor(id, req.user)], req.user)[0] });
});
app.delete('/api/drive/unattached/:id', requireUser, (req, res) => {
  const f = one("SELECT * FROM files WHERE id = ? AND owner_id = ? AND storage = 'drive' AND post_id IS NULL", Number(req.params.id), req.user.id);
  if (!f) return res.json({ ok: true });
  if (f.status === 'uploading' && now() - f.created_at < 10 * 60_000) fail(409, 'This upload is still in progress.');
  run('DELETE FROM files WHERE id = ?', f.id);
  secLog(req.user.id, 'drive_upload_forgotten', `file ${f.id}`);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- static app
const PUBLIC = path.join(ROOT, 'public');
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC, 'sw.js'));
});
app.use(express.static(PUBLIC, {
  setHeaders(res, file) {
    // App code, manifest and page: always revalidated (ETag → cheap 304), so a deploy is visible at once,
    // also through Cloudflare. Images keep a normal cache; icon files get a new name when they change.
    if (/\.(html|js|css|webmanifest|json)$/.test(file)) res.set('Cache-Control', 'no-cache');
    else res.set('Cache-Control', 'public, max-age=3600');
  },
}));
app.use('/api', (_req, _res) => fail(404, 'Not found.'));
app.get('/{*splat}', (_req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));

// ---------------------------------------------------------------- errors
app.use((err, req, res, _next) => {
  let status = err.status || 500;
  let message = err.message;
  if (err instanceof multer.MulterError) {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? `File is too big (max ${req.path.includes('wallpaper') ? 60 : req.path.includes('avatar') ? 5 : MAX_UPLOAD_MB} MB).`
      : err.code === 'LIMIT_FILE_COUNT' ? 'Too many files at once (max 10).' : 'Upload failed.';
  } else if (err.type === 'entity.too.large') { status = 413; message = 'Request is too large.'; }
  // Logged with the reference code and path only (no query string: OAuth codes must never reach the log).
  if (status >= 500) { console.error(`[${req.ref}] ${req.method} ${req.path}:`, err); message = `Something went wrong on the server. (ref ${req.ref})`; }
  res.status(status).json({ error: message, ref: req.ref });
});

app.listen(PORT, () => console.log(`Chat-Dock running on http://localhost:${PORT}`));
