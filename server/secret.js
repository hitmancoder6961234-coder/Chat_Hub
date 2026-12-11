// Secret chats: end-to-end encrypted, memory-only relay.
//
// The browser makes an ECDH key pair, swaps only the PUBLIC keys through this relay and derives an
// AES-256-GCM key that never leaves the device. The server only ever sees opaque ciphertext.
// Nothing here touches the database or the disk: an envelope is deleted the moment the other
// device picks it up, idle chats expire after 24 h, and a server restart wipes everything.
import crypto from 'node:crypto';

const PENDING_MS = 24 * 3600_000;      // unanswered invite
const IDLE_MS = 24 * 3600_000;         // no traffic at all
const TOMBSTONE_MS = 3600_000;         // remember "ended" for a while so both sides notice
const MAX_ITEM_CHARS = 7_500_000;      // ~5 MB file after encryption + base64
const MAX_QUEUE_ITEMS = 300;
const MAX_QUEUE_BYTES = 30 * 1024 * 1024;
const MAX_SESSIONS_PER_USER = 12;

const DEV_RE = /^[A-Za-z0-9-]{16,64}$/;
const B64_RE = /^[A-Za-z0-9+/=]+$/;

export function mountSecret(app, { express, requireUser, fail, limit, one, publicUser }) {
  const sessions = new Map(); // id -> session
  const now = () => Date.now();

  const dev = (v) => { if (typeof v !== 'string' || !DEV_RE.test(v)) fail(400, 'Bad device id.'); return v; };
  const pubKey = (v) => { if (typeof v !== 'string' || v.length > 200 || !B64_RE.test(v)) fail(400, 'Bad public key.'); return v; };
  const sideOf = (s, uid) => (s.a === uid ? 'a' : s.b === uid ? 'b' : null);
  const peerOf = (s, uid) => (s.a === uid ? s.b : s.a);

  function get(req) {
    const s = sessions.get(String(req.params.id));
    if (!s || !sideOf(s, req.user.id)) fail(404, 'This secret chat does not exist any more.');
    return s;
  }
  function end(s, by) {
    if (s.status === 'ended') return;
    s.status = 'ended';
    s.endedBy = by;
    s.endedAt = now();
    s.queue = { a: [], b: [] }; // drop undelivered ciphertext immediately
    s.bytes = { a: 0, b: 0 };
    s.aPub = null; s.bPub = null;
  }

  setInterval(() => {
    const t = now();
    for (const [id, s] of sessions) {
      if (s.status === 'pending' && t - s.created > PENDING_MS) end(s, 0);
      else if (s.status === 'active' && t - s.touched > IDLE_MS) end(s, 0);
      else if (s.status === 'ended' && t - s.endedAt > TOMBSTONE_MS) sessions.delete(id);
    }
  }, 60_000).unref();

  const json = express.json({ limit: '8mb' });

  function shape(s, uid, myDev) {
    const side = sideOf(s, uid);
    const peer = one('SELECT * FROM users WHERE id = ?', peerOf(s, uid));
    const here = side === 'a' ? s.aDev === myDev : (s.status === 'pending' || s.bDev === myDev);
    return {
      id: s.id,
      role: side === 'a' ? 'creator' : 'invitee',
      status: s.status,
      here,
      peer: peer ? publicUser(peer, { id: uid }) : null,
      created: s.created,
      queued: s.queue[side].length,
      endedByMe: s.status === 'ended' && s.endedBy === uid,
    };
  }

  // Start a secret chat with someone.
  app.post('/api/secret', requireUser, json, (req, res) => {
    limit(`secret-new:${req.user.id}`, 20, 10 * 60_000);
    const b = req.body || {};
    const to = Number(b.to);
    const other = one('SELECT * FROM users WHERE id = ?', to);
    if (!other || other.id === req.user.id) fail(404, 'User not found.');
    const key = `dm:${Math.min(req.user.id, to)}:${Math.max(req.user.id, to)}`;
    if (other.dm_privacy === 'nobody' && req.user.role !== 'admin' && !one('SELECT 1 FROM messages WHERE chat_key = ? LIMIT 1', key)) {
      fail(403, 'This user does not accept new private chats.');
    }
    const mine = [...sessions.values()].filter((s) => s.status !== 'ended' && (s.a === req.user.id || s.b === req.user.id));
    if (mine.length >= MAX_SESSIONS_PER_USER) fail(400, 'Too many open secret chats. End one first.');
    if (sessions.size > 5000) fail(503, 'Secret chats are busy right now. Try again later.');
    // One live secret chat per pair: a new one replaces the old one.
    for (const s of mine) if (peerOf(s, req.user.id) === to) end(s, req.user.id);
    const s = {
      id: crypto.randomBytes(12).toString('base64url'),
      a: req.user.id, b: to, aDev: dev(b.dev), bDev: null, aPub: pubKey(b.pub), bPub: null,
      status: 'pending', created: now(), touched: now(), queue: { a: [], b: [] }, bytes: { a: 0, b: 0 }, seq: 0, endedBy: null, endedAt: 0,
    };
    sessions.set(s.id, s);
    res.json({ session: shape(s, req.user.id, s.aDev) });
  });

  app.get('/api/secret', requireUser, (req, res) => {
    const myDev = String(req.query.dev || '');
    const list = [...sessions.values()].filter((s) => sideOf(s, req.user.id) && !(s.status === 'ended' && s.endedBy === req.user.id))
      .sort((x, y) => y.created - x.created).map((s) => shape(s, req.user.id, myDev));
    res.json({ sessions: list });
  });

  app.post('/api/secret/:id/accept', requireUser, json, (req, res) => {
    const s = get(req);
    if (s.b !== req.user.id) fail(403, 'Only the invited person can accept.');
    if (s.status !== 'pending') fail(409, s.status === 'ended' ? 'This secret chat was cancelled.' : 'Already accepted on another device.');
    s.bDev = dev(req.body?.dev);
    s.bPub = pubKey(req.body?.pub);
    s.status = 'active';
    s.touched = now();
    res.json({ session: shape(s, req.user.id, s.bDev), peerPub: s.aPub });
  });

  app.post('/api/secret/:id/decline', requireUser, (req, res) => {
    end(get(req), req.user.id);
    res.json({ ok: true });
  });
  app.delete('/api/secret/:id', requireUser, (req, res) => {
    const s = sessions.get(String(req.params.id));
    if (s && sideOf(s, req.user.id)) end(s, req.user.id);
    res.json({ ok: true });
  });

  app.post('/api/secret/:id/send', requireUser, json, (req, res) => {
    limit(`secret-send:${req.user.id}`, 120, 60_000);
    const s = get(req);
    const side = sideOf(s, req.user.id);
    if (s.status !== 'active') fail(409, s.status === 'ended' ? 'This secret chat has ended.' : 'Waiting for the other person to accept.');
    if ((side === 'a' ? s.aDev : s.bDev) !== req.body?.dev) fail(403, 'This secret chat is open on another device.');
    const { iv, ct } = req.body || {};
    if (typeof iv !== 'string' || iv.length > 32 || !B64_RE.test(iv)) fail(400, 'Bad envelope.');
    if (typeof ct !== 'string' || !ct || ct.length > MAX_ITEM_CHARS || !B64_RE.test(ct)) fail(400, 'Message is too big (max 5 MB).');
    const to = side === 'a' ? 'b' : 'a';
    if (s.queue[to].length >= MAX_QUEUE_ITEMS || s.bytes[to] + ct.length > MAX_QUEUE_BYTES) fail(429, 'The other person has too many undelivered messages. Wait until they come online.');
    s.seq += 1;
    s.queue[to].push({ seq: s.seq, from: req.user.id, iv, ct, at: now() });
    s.bytes[to] += ct.length;
    s.touched = now();
    res.json({ seq: s.seq });
  });

  // Pick up (and thereby delete from the server) everything waiting for this device.
  app.get('/api/secret/:id/poll', requireUser, (req, res) => {
    const s = get(req);
    const side = sideOf(s, req.user.id);
    const myDev = String(req.query.dev || '');
    const out = { status: s.status, endedByMe: s.endedBy === req.user.id, items: [], peerPub: null };
    if (s.status === 'active') {
      if ((side === 'a' ? s.aDev : s.bDev) !== myDev) fail(403, 'This secret chat is open on another device.');
      out.items = s.queue[side];
      s.queue[side] = [];
      s.bytes[side] = 0;
      if (side === 'a') out.peerPub = s.bPub;
      if (out.items.length) s.touched = now();
    }
    res.json(out);
  });

  return {
    activeCount: () => [...sessions.values()].filter((s) => s.status === 'active').length,
    pingFor(uid) {
      let invites = 0;
      let queued = 0;
      for (const s of sessions.values()) {
        if (s.status === 'pending' && s.b === uid) invites += 1;
        const side = sideOf(s, uid);
        if (side && s.status === 'active') queued += s.queue[side].length;
      }
      return { invites, queued };
    },
  };
}
