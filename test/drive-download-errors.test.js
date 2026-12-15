// Lightweight checks for streamDownload's error codes (O6): first and repeated attempts after Google access is
// revoked, manual disconnect, reconnect restoring access, deleted file and a temporary Google failure.
// Uses an in-process stand-in for Google's token + Drive endpoints (the module's own test-only URL overrides)
// and an in-memory fake of the few database calls involved. No real Google, database or app server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { Writable } from 'node:stream';

// ---------- stand-in Google (token endpoint + Drive files endpoint)
const google = { token: 'ok', file: 'ok', calls: { token: 0, files: 0, other: 0 } };
const server = http.createServer((req, res) => {
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(body); };
  if (req.method === 'POST' && req.url === '/token') {
    google.calls.token++;
    req.resume();
    if (google.token === 'invalid_grant') return send(400, JSON.stringify({ error: 'invalid_grant' }));
    return send(200, JSON.stringify({ access_token: `at-${google.calls.token}`, expires_in: 3600 }));
  }
  if (req.method === 'GET' && req.url.startsWith('/drive/v3/files/') && req.url.includes('alt=media')) {
    google.calls.files++;
    if (google.file === 'missing') return send(404, JSON.stringify({ error: { code: 404 } }));
    if (google.file === 'down') return send(503, JSON.stringify({ error: { code: 503 } }));
    return send(200, 'PDF-BYTES', 'application/pdf');
  }
  google.calls.other++;
  send(500, '{}');
});

let mountDrive, DriveError;
const KEY_TEXT = 'test-only-token-encryption-key-0123456789abcdef';
before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    GOOGLE_TOKEN_URL: `${base}/token`, GOOGLE_DRIVE_API: base, GOOGLE_REVOKE_URL: `${base}/revoke`,
    GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'test-secret', TOKEN_ENC_KEY: KEY_TEXT,
    DRIVE_TIMEOUT_MS: '2000',
  });
  ({ mountDrive, DriveError } = await import('../server/drive.js'));
});
after(() => server.close());

// Same sealed-token format as server/drive.js (v1.iv.tag.ciphertext, AES-256-GCM, key = sha256(TOKEN_ENC_KEY)).
function seal(text) {
  const key = crypto.createHash('sha256').update(KEY_TEXT).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}

// ---------- in-memory fake of the database calls streamDownload uses
function setup(account) {
  const accounts = new Map(account ? [[account.user_id, account]] : []);
  const events = [];
  const filesMarkedMissing = [];
  const deps = {
    one: (sql, ...a) => (/FROM drive_accounts WHERE user_id = \?/.test(sql) ? accounts.get(a[0]) : undefined),
    all: () => [],
    run: (sql, ...a) => {
      if (/UPDATE drive_accounts SET status = 'revoked'/.test(sql)) {
        const row = accounts.get(a[2]);
        if (row && row.refresh_enc === a[3]) Object.assign(row, { status: 'revoked', refresh_enc: null, last_error: a[0] });
      }
      if (/UPDATE files SET status = 'missing'/.test(sql)) filesMarkedMissing.push(a[0]);
      return { changes: 1 };
    },
    now: () => Date.now(), fail: (s, m) => { throw new Error(m); }, limit: () => {}, requireUser: (_q, _s, n) => n(),
    secureCookie: () => false, readCookie: () => null, secLog: (_u, e, d) => events.push(`${e}${d ? ` [${d}]` : ''}`), uploadDir: os.tmpdir(),
  };
  const app = new Proxy({}, { get: () => () => {} }); // routes are not exercised here
  const drive = mountDrive(app, deps);
  return { drive, accounts, events, filesMarkedMissing };
}

function fakeRes() {
  const chunks = [];
  const headers = {};
  const res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
  Object.assign(res, {
    set: (k, v) => { headers[k.toLowerCase()] = v; return res; },
    get: (k) => headers[k.toLowerCase()],
    attachment: (name) => { headers['content-disposition'] = `attachment; filename="${name}"`; return res; },
  });
  res.body = () => Buffer.concat(chunks).toString();
  return res;
}

const OWNER = 3;
const file = { id: 11, owner_id: OWNER, drive_id: 'drive-file-11', google_sub: 'sub-A', mime: 'application/pdf', orig_name: 'a.pdf', status: 'ready' };
const accountOk = () => ({ user_id: OWNER, google_sub: 'sub-A', status: 'ok', refresh_enc: seal('refresh-token-A'), folders: '{}' });
const reset = (token = 'ok', f = 'ok') => Object.assign(google, { token, file: f, calls: { token: 0, files: 0, other: 0 } });
async function attempt(drive) {
  try { await drive.streamDownload({ ...file }, fakeRes(), { inline: true, cacheControl: 'private, no-store' }); return null; } catch (e) { return e; }
}

test('revoked access: first attempt detects it, second and later attempts report the same reconnect code', async () => {
  reset('invalid_grant');
  const { drive, accounts, events } = setup(accountOk());
  const first = await attempt(drive);
  assert.ok(first instanceof DriveError);
  assert.equal(first.code, 'reconnect');
  assert.equal(accounts.get(OWNER).status, 'revoked');
  assert.ok(events.includes('drive_revoked [invalid_grant]'));
  assert.equal(google.calls.token, 1);
  for (let i = 0; i < 3; i++) {
    const e = await attempt(drive);
    assert.ok(e instanceof DriveError);
    assert.equal(e.code, 'reconnect', `attempt ${i + 2} should still be "reconnect", got "${e.code}"`);
    assert.equal(e.status, 409);
  }
  assert.equal(google.calls.token, 1, 'later attempts must not contact Google again');
  assert.equal(google.calls.files, 0);
});

test('manual disconnect: reported as owner_disconnected, without contacting Google', async () => {
  reset();
  const { drive } = setup({ ...accountOk(), status: 'disconnected', refresh_enc: null });
  const e = await attempt(drive);
  assert.equal(e.code, 'owner_disconnected');
  assert.equal(google.calls.token + google.calls.files, 0);
});

test('owner never connected: reported as owner_disconnected', async () => {
  reset();
  const { drive } = setup(null);
  assert.equal((await attempt(drive)).code, 'owner_disconnected');
});

test('after reconnecting (status ok, new token) the same file opens again', async () => {
  reset('invalid_grant');
  const { drive, accounts } = setup(accountOk());
  assert.equal((await attempt(drive)).code, 'reconnect');
  // What the existing OAuth callback stores on a successful same-account reconnect: a new sealed token, status ok.
  Object.assign(accounts.get(OWNER), { status: 'ok', refresh_enc: seal('refresh-token-A2'), last_error: '' });
  reset('ok', 'ok');
  const res = fakeRes();
  await drive.streamDownload({ ...file }, res, { inline: true, cacheControl: 'private, no-store' });
  assert.equal(res.body(), 'PDF-BYTES');
  assert.equal(google.calls.other, 0, 'no folder or upload calls on a download');
});

test('permanently deleted file: "missing" (not an authorization error) and the file is marked missing', async () => {
  reset('ok', 'missing');
  const { drive, filesMarkedMissing } = setup(accountOk());
  const e = await attempt(drive);
  assert.equal(e.code, 'missing');
  assert.equal(e.status, 410);
  assert.deepEqual(filesMarkedMissing, [file.id]);
});

test('temporary Google failure: "unavailable", connection left as it was', async () => {
  reset('ok', 'down');
  const { drive, accounts } = setup(accountOk());
  const e = await attempt(drive);
  assert.equal(e.code, 'unavailable');
  assert.equal(accounts.get(OWNER).status, 'ok');
});
