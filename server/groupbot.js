// Group admin system + "Nexus Bot" (Telegram-style).
//
// Roles in the group:  owner (one person: the site's first admin)  ·  admins (promoted by the owner, plus every
// site admin)  ·  members.  Only owner/admins can use /commands. Their command messages are stored as
// "staff only", so members never see them; the bot's answers are either public (actions everyone should
// see, e.g. "@x was muted") or private to the admin who asked (help, stats, whois, errors).
//
// Message visibility (messages.visible_to):  NULL = everyone  ·  'staff' = owner + admins  ·  'u:<id>' = one person.

const MAX_MUTE = 30 * 86400_000;
const UNIT = { s: 1000, m: 60_000, h: 3600_000, d: 86400_000, w: 7 * 86400_000 };

export const COMMANDS = [
  { cmd: 'help', args: '', desc: 'Show all admin commands', group: 'Info' },
  { cmd: 'stats', args: '', desc: 'Group statistics (only you see it)', group: 'Info' },
  { cmd: 'whois', args: '@user', desc: 'Details, warnings and mute status of a member', group: 'Info' },
  { cmd: 'admins', args: '', desc: 'List the owner and admins', group: 'Info' },
  { cmd: 'members', args: '[N]', desc: 'Member count and the newest members', group: 'Info' },
  { cmd: 'mutelist', args: '', desc: 'Who is muted right now, and until when', group: 'Info' },
  { cmd: 'banlist', args: '', desc: 'Who is banned', group: 'Info' },
  { cmd: 'log', args: '[N]', desc: 'Recent admin actions: who did what, and when', group: 'Info' },
  { cmd: 'settings', args: '', desc: 'All group settings at a glance', group: 'Info' },
  { cmd: 'ping', args: '', desc: 'Check the bot and server are alive', group: 'Info' },
  { cmd: 'mute', args: '@user [10m|2h|1d]', desc: 'Stop someone from writing (default 1h). Reply to a message to pick the person.', group: 'Moderation' },
  { cmd: 'unmute', args: '@user', desc: 'Let a muted member write again', group: 'Moderation' },
  { cmd: 'warn', args: '@user [reason]', desc: 'Warn a member. 3 warnings = muted for 1 hour', group: 'Moderation' },
  { cmd: 'unwarn', args: '@user', desc: 'Clear a member\'s warnings', group: 'Moderation' },
  { cmd: 'ban', args: '@user [reason]', desc: 'Ban from writing in the group', group: 'Moderation' },
  { cmd: 'unban', args: '@user', desc: 'Lift a ban', group: 'Moderation' },
  { cmd: 'del', args: '', desc: 'Delete the message you are replying to', group: 'Messages' },
  { cmd: 'purge', args: 'N', desc: 'Delete the last N messages (max 50)', group: 'Messages' },
  { cmd: 'pin', args: '', desc: 'Pin the message you are replying to', group: 'Messages' },
  { cmd: 'unpin', args: '', desc: 'Remove the pinned message', group: 'Messages' },
  { cmd: 'announce', args: 'text', desc: 'Post an announcement from the bot and pin it', group: 'Messages' },
  { cmd: 'say', args: 'text', desc: 'The bot posts your text in the group (shows which admin sent it)', group: 'Messages' },
  { cmd: 'lock', args: '', desc: 'Only admins can write', group: 'Group settings' },
  { cmd: 'unlock', args: '', desc: 'Everyone can write again', group: 'Group settings' },
  { cmd: 'slowmode', args: '30s|2m|off', desc: 'Members must wait between messages', group: 'Group settings' },
  { cmd: 'antiflood', args: '6 10s 10m|off', desc: 'Auto-mute anyone who sends N messages within a short time (default: 6 in 10 s, muted 10 min)', group: 'Group settings' },
  { cmd: 'media', args: 'on|off', desc: 'Allow or block photos and files from members', group: 'Group settings' },
  { cmd: 'links', args: 'on|off', desc: 'Allow or block links from members', group: 'Group settings' },
  { cmd: 'filter', args: 'word', desc: 'Block messages from members that contain this word', group: 'Group settings' },
  { cmd: 'unfilter', args: 'word', desc: 'Remove a blocked word', group: 'Group settings' },
  { cmd: 'filters', args: '', desc: 'List the blocked words', group: 'Group settings' },
  { cmd: 'rules', args: '[text]', desc: 'Set the rules (with text) or post them (without)', group: 'Group settings' },
  { cmd: 'welcome', args: 'text|off', desc: 'Greeting the bot posts for every new member ({name} = their name)', group: 'Group settings' },
  { cmd: 'promote', args: '@user', desc: 'Make a member a group admin (owner only)', group: 'Owner' },
  { cmd: 'demote', args: '@user', desc: 'Remove a group admin (owner only)', group: 'Owner' },
];

export function mountGroupBot(app, d) {
  const { db, one, all, run, now, fail, requireUser, hashPassword, deleteMessage } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_mod (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      muted_until INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0, warns INTEGER NOT NULL DEFAULT 0,
      last_msg_at INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS group_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, admin_id INTEGER, action TEXT NOT NULL,
      target_id INTEGER, detail TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS group_log_at ON group_log(at);`);
  const logAct = (adminId, action, targetId = null, detail = '') =>
    run('INSERT INTO group_log (at, admin_id, action, target_id, detail) VALUES (?,?,?,?,?)', now(), adminId, action, targetId, String(detail).slice(0, 300));

  // ---------- settings (stored in meta)
  const getSetting = (k, def) => { const r = one('SELECT value FROM meta WHERE key = ?', `group:${k}`); return r ? JSON.parse(r.value) : def; };
  const setSetting = (k, v) => run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', `group:${k}`, JSON.stringify(v));

  // ---------- the bot account (cannot log in, cannot be messaged)
  function ensureBot() {
    let b = one('SELECT * FROM users WHERE bot = 1 LIMIT 1');
    if (b) return b;
    const name = one("SELECT 1 FROM users WHERE username = 'NexusBot'") ? `NexusBot_${Date.now() % 10000}` : 'NexusBot';
    const junk = `${Math.random()}${now()}`;
    run(`INSERT INTO users (username, display_name, bio, avatar_seed, pass_hash, recovery_hash, role, dm_privacy, show_seen, created_at, last_seen, bot, has_password, approval)
         VALUES (?, 'Nexus Bot', 'Group assistant. Admins: type /help in the group.', 'nexusbot', ?, ?, 'member', 'nobody', 0, ?, ?, 1, 0, 'approved')`,
    name, hashPassword(junk), hashPassword(junk), now(), now());
    return one('SELECT * FROM users WHERE bot = 1 LIMIT 1');
  }
  // The owner is the site's first admin, unless someone already holds the role.
  function ensureOwner() {
    if (d.ownerPinned) return; // the owner is fixed in the server settings (server/owner.js)
    if (one("SELECT 1 FROM users WHERE group_role = 'owner'")) return;
    const first = one("SELECT id FROM users WHERE role = 'admin' AND bot = 0 ORDER BY id LIMIT 1");
    if (first) run("UPDATE users SET group_role = 'owner' WHERE id = ?", first.id);
  }
  const BOT = ensureBot();
  ensureOwner();

  const isOwner = (u) => u?.group_role === 'owner';
  const isStaff = (u) => !!u && !u.bot && (u.group_role === 'owner' || u.group_role === 'admin' || u.role === 'admin');
  const groupRole = (u) => (u?.bot ? 'bot' : isOwner(u) ? 'owner' : isStaff(u) ? 'admin' : 'member');
  // SQL condition: which messages this person may see (alias m).
  const visibleSql = (u) => `(m.visible_to IS NULL OR m.visible_to = 'u:${Number(u.id)}'${isStaff(u) ? " OR m.visible_to = 'staff'" : ''})`;

  const modOf = (uid) => one('SELECT * FROM group_mod WHERE user_id = ?', uid) || { muted_until: 0, banned: 0, warns: 0, last_msg_at: 0, reason: '' };
  const setMod = (uid, patch) => {
    const cur = { ...modOf(uid), ...patch };
    run(`INSERT INTO group_mod (user_id, muted_until, banned, warns, last_msg_at, reason) VALUES (?,?,?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET muted_until = excluded.muted_until, banned = excluded.banned, warns = excluded.warns,
         last_msg_at = excluded.last_msg_at, reason = excluded.reason`, uid, cur.muted_until, cur.banned, cur.warns, cur.last_msg_at, cur.reason);
  };

  function say(body, { to = null, staff = false, replyTo = null } = {}) {
    const vis = to ? `u:${to}` : staff ? 'staff' : null;
    const info = run('INSERT INTO messages (chat_key, user_id, body, reply_to, created_at, visible_to) VALUES (?,?,?,?,?,?)',
      'group', BOT.id, body.slice(0, 4000), replyTo, now(), vis);
    return Number(info.lastInsertRowid);
  }
  const fmtDur = (ms) => { for (const [u, n] of [['d', UNIT.d], ['h', UNIT.h], ['m', UNIT.m]]) if (ms >= n && ms % n === 0) return `${ms / n}${u === 'd' ? ' day' : u === 'h' ? ' h' : ' min'}${u === 'd' && ms / n > 1 ? 's' : ''}`; return `${Math.round(ms / 1000)} s`; };
  function parseDur(s, def) {
    if (!s) return def;
    const m = /^(\d{1,4})([smhdw])$/i.exec(s);
    if (!m) return null;
    return Math.min(MAX_MUTE, Number(m[1]) * UNIT[m[2].toLowerCase()]);
  }
  const tag = (u) => `**${u.display_name}** (@${u.username})`;

  // ---------- what the client needs to know about the group
  function stateFor(user) {
    const mod = modOf(user.id);
    const staff = isStaff(user);
    return {
      role: groupRole(user), staff,
      locked: !!getSetting('locked', false), slowmode: Number(getSetting('slowmode', 0)) || 0,
      mutedUntil: mod.muted_until > now() ? mod.muted_until : 0, banned: !!mod.banned,
      noMedia: getSetting('media', true) === false, noLinks: getSetting('links', true) === false,
      nextAt: !staff && getSetting('slowmode', 0) ? mod.last_msg_at + getSetting('slowmode', 0) * 1000 : 0,
    };
  }

  // Called before a member's message is saved. Throws if they may not write.
  const LINK_RE = /https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|in|net|org|io|me|gg|ly|xyz|app|dev|co|info|link|site|online|store)\b/i;
  // A mute or ban stops the person writing. Admins can only be muted/banned by the owner.
  function blockedReason(user) {
    if (isOwner(user)) return '';
    const mod = modOf(user.id);
    if (mod.banned) return 'You are banned from writing in the group.';
    if (mod.muted_until > now()) return `You are muted until ${new Date(mod.muted_until).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.`;
    return '';
  }
  function checkCanWrite(user, { body = '', files = 0 } = {}) {
    if (isOwner(user)) return;
    if (isStaff(user)) { const b = blockedReason(user); if (b) fail(403, b); return; }
    if (files && getSetting('media', true) === false) fail(403, 'Photos and files from members are turned off in this group.');
    if (body && getSetting('links', true) === false && LINK_RE.test(body)) fail(403, 'Links from members are turned off in this group.');
    const words = getSetting('filters', []);
    if (body && words.length) {
      const low = body.toLowerCase();
      if (words.some((w) => low.includes(w))) fail(403, 'Your message contains a word that is blocked in this group.');
    }
    const mod = modOf(user.id);
    if (mod.banned) fail(403, 'You are banned from writing in the group.');
    if (mod.muted_until > now()) fail(403, `You are muted until ${new Date(mod.muted_until).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.`);
    if (getSetting('locked', false)) fail(403, 'The group is locked: only admins can write right now.');
    const slow = Number(getSetting('slowmode', 0)) || 0;
    if (slow && now() - mod.last_msg_at < slow * 1000) fail(429, `Slow mode is on: wait ${Math.ceil((slow * 1000 - (now() - mod.last_msg_at)) / 1000)} s.`);
  }
  // Anti-flood: N messages within a few seconds = automatic mute (admins are never limited).
  const FLOOD_DEFAULT = { count: 6, within: 10, mute: 600 };
  const floodOf = () => { const f = getSetting('antiflood', FLOOD_DEFAULT); return f && f.count ? f : null; };
  const recent = new Map(); // userId -> timestamps of their latest group messages (memory only)
  function afterWrite(user) {
    if (isStaff(user)) return;
    setMod(user.id, { last_msg_at: now() });
    const f = floodOf();
    if (!f) return;
    const t = now();
    const list = (recent.get(user.id) || []).filter((x) => t - x < f.within * 1000);
    list.push(t);
    recent.set(user.id, list);
    if (list.length >= f.count) {
      recent.delete(user.id);
      setMod(user.id, { muted_until: t + f.mute * 1000, reason: `flooding (${list.length} messages in ${f.within} s)` });
      say(`🌊 **Nexus Bot** muted **${user.display_name}** (@${user.username}) for ${fmtDur(f.mute * 1000)}: ${list.length} messages in ${f.within} seconds (anti-flood). Please slow down.`);
      logAct(BOT.id, 'auto-mute (flood)', user.id, `${list.length} msgs in ${f.within}s, ${fmtDur(f.mute * 1000)}`);
    }
  }

  function onJoin(user) {
    const w = getSetting('welcome', '');
    if (w) say(w.replaceAll('{name}', user.display_name).replaceAll('{username}', `@${user.username}`));
  }

  // ---------- commands
  // Returns true when the text was a command (it has then been stored as staff-only + answered).
  function handle(user, text, replyToId) {
    if (!isStaff(user) || !text.startsWith('/')) return null;
    const m = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
    if (!m) return null;
    const blocked = blockedReason(user);
    if (blocked) fail(403, `${blocked} The owner has to unmute/unban you before you can use commands.`);
    const name = m[1].toLowerCase();
    const argStr = (m[2] || '').trim();
    const spec = COMMANDS.find((c) => c.cmd === name) || (name === 'commands' ? COMMANDS[0] : null);
    const cmdId = Number(run('INSERT INTO messages (chat_key, user_id, body, reply_to, created_at, visible_to) VALUES (?,?,?,?,?,?)',
      'group', user.id, text.slice(0, 4000), replyToId, now(), 'staff').lastInsertRowid);
    const priv = (body) => say(body, { to: user.id, replyTo: cmdId });
    const pub = (body) => say(body);
    // Every action is announced publicly and names the admin who did it (like Telegram's service messages).
    const me = tag(user);
    const act = (body, action, targetId = null, detail = '') => { logAct(user.id, action, targetId, detail); return pub(body); };
    const why = (r) => (r ? `\nReason: ${r}` : '');
    if (!spec) { priv(`Unknown command **/${name}**. Type **/help** to see what I can do.`); return cmdId; }

    const replied = replyToId ? one("SELECT m.*, u.username FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.chat_key = 'group'", replyToId) : null;
    const words = argStr.split(/\s+/).filter(Boolean);
    // Target: @username argument, or the author of the replied message.
    const target = () => {
      const at = words.find((w) => w.startsWith('@'));
      const u = at ? one('SELECT * FROM users WHERE username = ?', at.slice(1)) : replied ? one('SELECT * FROM users WHERE id = ?', replied.user_id) : null;
      if (!u) { priv(at ? `No member called ${at}.` : `Tell me who: **/${name} @username**, or reply to one of their messages.`); return null; }
      return u;
    };
    const rest = () => words.filter((w) => !w.startsWith('@')).join(' ');
    const protectedTarget = (u) => {
      if (u.bot) { priv('I can\'t do that to myself 🤖'); return true; }
      if (u.id === user.id) { priv('You can\'t do that to yourself.'); return true; }
      if (isStaff(u) && !isOwner(user)) { priv(`${tag(u)} is an admin. Only the owner can act on admins.`); return true; }
      if (isOwner(u)) { priv('The owner can\'t be moderated.'); return true; }
      return false;
    };
    // unmute / unban / unwarn: undoing something on an admin is the owner's call too.
    const protectedUndo = (u) => {
      if (u.bot) { priv("I can't do that to myself 🤖"); return true; }
      if (isOwner(user)) return false;
      if (u.id === user.id) { priv('Only the 👑 owner can lift that for you.'); return true; }
      if (isStaff(u)) { priv(`${tag(u)} is an admin. Only the owner can act on admins.`); return true; }
      return false;
    };

    switch (spec.cmd) {
      case 'help': {
        const groups = [...new Set(COMMANDS.map((c) => c.group))].filter((g) => g !== 'Owner' || isOwner(user));
        priv(`🛡️ **Admin commands** (only admins see these)\n\n${groups.map((g) => `**${g}**\n${COMMANDS.filter((c) => c.group === g)
          .map((c) => `\`/${c.cmd}${c.args ? ` ${c.args}` : ''}\` ${c.desc}`).join('\n')}`).join('\n\n')}`);
        break;
      }
      case 'stats': {
        const day = now() - 86400_000; const week = now() - 7 * 86400_000;
        const members = one("SELECT COUNT(*) AS n FROM users WHERE bot = 0 AND approval = 'approved'").n;
        const today = one("SELECT COUNT(*) AS n FROM messages WHERE chat_key = 'group' AND visible_to IS NULL AND created_at > ?", day).n;
        const wk = one("SELECT COUNT(*) AS n FROM messages WHERE chat_key = 'group' AND visible_to IS NULL AND created_at > ?", week).n;
        const active = one("SELECT COUNT(DISTINCT user_id) AS n FROM messages WHERE chat_key = 'group' AND visible_to IS NULL AND created_at > ?", week).n;
        const top = all(`SELECT u.username, COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.user_id
                         WHERE m.chat_key = 'group' AND m.visible_to IS NULL AND m.created_at > ? AND u.bot = 0 GROUP BY m.user_id ORDER BY n DESC LIMIT 5`, week);
        const muted = one('SELECT COUNT(*) AS n FROM group_mod WHERE muted_until > ?', now()).n;
        const banned = one('SELECT COUNT(*) AS n FROM group_mod WHERE banned = 1').n;
        const slow = getSetting('slowmode', 0);
        const fl = floodOf();
        priv(`📊 **Group stats**\n- Members: **${members}** · active this week: **${active}**\n- Messages: **${today}** today · **${wk}** this week\n- Muted: ${muted} · banned: ${banned}\n- Locked: ${getSetting('locked', false) ? 'yes 🔒' : 'no'} · slow mode: ${slow ? `${slow} s` : 'off'} · anti-flood: ${fl ? `${fl.count} in ${fl.within} s` : 'off'}\n\n**Top this week**\n${top.length ? top.map((t, i) => `${i + 1}. @${t.username}: ${t.n}`).join('\n') : 'No messages yet.'}`);
        break;
      }
      case 'whois': {
        const u = target(); if (!u) break;
        const mod = modOf(u.id);
        const n = one("SELECT COUNT(*) AS n FROM messages WHERE chat_key = 'group' AND user_id = ? AND visible_to IS NULL", u.id).n;
        priv(`👤 ${tag(u)}\n- Group role: **${groupRole(u)}** · site role: ${u.role}\n- Joined: ${new Date(u.created_at).toLocaleDateString('en-GB', { dateStyle: 'medium' })}\n- Group messages: ${n}\n- Warnings: ${mod.warns}/3${mod.muted_until > now() ? `\n- 🔇 Muted until ${new Date(mod.muted_until).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}${mod.banned ? '\n- ⛔ Banned' : ''}${mod.reason ? `\n- Last reason: ${mod.reason}` : ''}`);
        break;
      }
      case 'admins': {
        const rows = all("SELECT * FROM users WHERE bot = 0 AND (group_role IN ('owner','admin') OR role = 'admin') ORDER BY (group_role = 'owner') DESC, id");
        priv(`🛡️ **Group staff**\n${rows.map((u) => `- ${isOwner(u) ? '👑 Owner' : '⭐ Admin'}: ${tag(u)}`).join('\n')}`);
        break;
      }
      case 'mute': {
        const u = target(); if (!u || protectedTarget(u)) break;
        const durWord = words.find((w) => /^\d+[smhdw]$/i.test(w));
        const dur = parseDur(durWord, 3600_000);
        if (!dur) { priv('Duration looks wrong. Examples: 30m, 2h, 1d.'); break; }
        const reason = rest().replace(durWord || '', '').trim();
        setMod(u.id, { muted_until: now() + dur, reason });
        act(`🔇 ${me} muted ${tag(u)} for ${fmtDur(dur)}.${why(reason)}`, 'mute', u.id, `${fmtDur(dur)} ${reason}`);
        break;
      }
      case 'unmute': {
        const u = target(); if (!u || protectedUndo(u)) break;
        setMod(u.id, { muted_until: 0 });
        act(`🔊 ${me} unmuted ${tag(u)}. They can write again.`, 'unmute', u.id);
        break;
      }
      case 'warn': {
        const u = target(); if (!u || protectedTarget(u)) break;
        const warns = modOf(u.id).warns + 1;
        const reason = rest();
        if (warns >= 3) {
          setMod(u.id, { warns: 0, muted_until: now() + 3600_000, reason: reason || '3 warnings' });
          act(`⚠️ ${me} warned ${tag(u)} for the 3rd time, so they are muted for 1 hour.${why(reason)}`, 'warn 3/3 + mute 1h', u.id, reason);
        } else {
          setMod(u.id, { warns, reason });
          act(`⚠️ ${me} warned ${tag(u)} (${warns}/3).${why(reason)}`, `warn ${warns}/3`, u.id, reason);
        }
        break;
      }
      case 'unwarn': {
        const u = target(); if (!u || protectedUndo(u)) break;
        setMod(u.id, { warns: 0 });
        act(`🧽 ${me} cleared the warnings of ${tag(u)}.`, 'unwarn', u.id);
        break;
      }
      case 'ban': {
        const u = target(); if (!u || protectedTarget(u)) break;
        setMod(u.id, { banned: 1, reason: rest() });
        act(`⛔ ${me} banned ${tag(u)} from writing in the group.${why(rest())}`, 'ban', u.id, rest());
        break;
      }
      case 'unban': {
        const u = target(); if (!u || protectedUndo(u)) break;
        setMod(u.id, { banned: 0, muted_until: 0 });
        act(`✅ ${me} unbanned ${tag(u)}.`, 'unban', u.id);
        break;
      }
      case 'del': {
        if (!replied) { priv('Reply to the message you want to delete, then type **/del**.'); break; }
        if (replied.visible_to === 'staff' && replied.user_id !== user.id && !isOwner(user)) { priv('That is another admin\'s command.'); break; }
        const author = one('SELECT * FROM users WHERE id = ?', replied.user_id);
        if (author && author.id !== user.id && !isOwner(user) && (isStaff(author) || isOwner(author))) { priv(`${tag(author)} is an admin. Only the owner can delete admins' messages.`); break; }
        deleteMessage(replied);
        if (replied.visible_to) priv('🗑️ Message deleted.');
        else act(`🗑️ ${me} deleted a message from ${author ? tag(author) : 'a member'}.`, 'delete message', author?.id, replied.body.slice(0, 120));
        break;
      }
      case 'purge': {
        const n = Math.min(50, Math.max(1, Number(words[0]) || 0));
        if (!Number(words[0])) { priv('How many? Example: **/purge 10** (max 50).'); break; }
        const last = all("SELECT m.*, u.group_role AS a_gr, u.role AS a_role, u.bot AS a_bot FROM messages m JOIN users u ON u.id = m.user_id WHERE m.chat_key = 'group' AND m.visible_to IS NULL AND m.id < ? ORDER BY m.id DESC LIMIT ?", cmdId, n);
        const rows = isOwner(user) ? last : last.filter((r) => r.user_id === user.id || r.a_bot || !(r.a_gr === 'owner' || r.a_gr === 'admin' || r.a_role === 'admin'));
        rows.forEach(deleteMessage);
        const kept = last.length - rows.length;
        act(`🧹 ${me} removed the last ${rows.length} message${rows.length === 1 ? '' : 's'}.`, 'purge', null, String(rows.length));
        if (kept) priv(`Kept ${kept} message${kept === 1 ? '' : 's'} from other admins (only the owner can remove those).`);
        break;
      }
      case 'pin': {
        if (!replied || replied.visible_to) { priv('Reply to a normal (public) message, then type **/pin**.'); break; }
        run(`INSERT INTO chat_pins (chat_key, message_id, pinned_by, pinned_at) VALUES ('group', ?, ?, ?)
             ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`, replied.id, user.id, now());
        act(`📌 ${me} pinned a message.`, 'pin', replied.user_id, replied.body.slice(0, 120));
        break;
      }
      case 'unpin': run("DELETE FROM chat_pins WHERE chat_key = 'group'"); act(`📌 ${me} unpinned the pinned message.`, 'unpin'); break;
      case 'announce': {
        if (!argStr) { priv('Write the announcement after the command: **/announce Exams start Monday!**'); break; }
        const id = act(`📢 **Announcement** from ${me}\n\n${argStr}`, 'announce', null, argStr.slice(0, 120));
        run(`INSERT INTO chat_pins (chat_key, message_id, pinned_by, pinned_at) VALUES ('group', ?, ?, ?)
             ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`, id, user.id, now());
        break;
      }
      case 'lock': setSetting('locked', true); act(`🔒 ${me} locked the group. Only admins can write for now.`, 'lock'); break;
      case 'unlock': setSetting('locked', false); act(`🔓 ${me} unlocked the group. Everyone can write again.`, 'unlock'); break;
      case 'slowmode': {
        if (!words[0] || /^(off|0)$/i.test(words[0])) { setSetting('slowmode', 0); act(`🐇 ${me} turned slow mode off.`, 'slowmode off'); break; }
        const ms = parseDur(words[0], 0);
        if (!ms || ms > 3600_000) { priv('Use a value up to 1 hour, e.g. **/slowmode 30s** or **/slowmode 2m**, or **/slowmode off**.'); break; }
        setSetting('slowmode', Math.round(ms / 1000));
        act(`🐢 ${me} turned on slow mode: members can send one message every ${fmtDur(ms)}.`, 'slowmode', null, fmtDur(ms));
        break;
      }
      case 'antiflood': {
        if (!words[0]) {
          const f = floodOf();
          priv(f ? `🌊 Anti-flood is **on**: ${f.count} messages within ${f.within} s = muted for ${fmtDur(f.mute * 1000)}.\nChange: **/antiflood 5 10s 30m** · turn off: **/antiflood off**` : '🌊 Anti-flood is **off**. Turn on: **/antiflood 6 10s 10m**');
          break;
        }
        if (/^(off|0)$/i.test(words[0])) { setSetting('antiflood', { count: 0 }); act(`🌊 ${me} turned anti-flood off.`, 'antiflood off'); break; }
        const count = Number(words[0]);
        const within = parseDur(words[1] || '10s', 0);
        const mute = parseDur(words[2] || '10m', 0);
        if (!Number.isInteger(count) || count < 3 || count > 30 || !within || within > 120_000 || !mute) {
          priv('Use: **/antiflood COUNT WITHIN MUTE**, e.g. **/antiflood 6 10s 10m** (count 3-30, within up to 2m), or **/antiflood off**.');
          break;
        }
        setSetting('antiflood', { count, within: Math.round(within / 1000), mute: Math.round(mute / 1000) });
        act(`🌊 ${me} set anti-flood: ${count} messages within ${Math.round(within / 1000)} s = muted for ${fmtDur(mute)}.`, 'antiflood', null, `${count}/${Math.round(within / 1000)}s/${fmtDur(mute)}`);
        break;
      }
      case 'rules': {
        if (argStr) { setSetting('rules', argStr.slice(0, 3000)); act(`📜 ${me} updated the group rules.`, 'rules updated'); priv('✅ Rules saved. Type **/rules** to post them.'); break; }
        const r = getSetting('rules', '');
        if (!r) { priv('No rules yet. Set them with **/rules 1. Be kind 2. No spam…**'); break; }
        pub(`📜 **Group rules**\n\n${r}`);
        break;
      }
      case 'welcome': {
        if (!argStr) { const w = getSetting('welcome', ''); priv(w ? `Current welcome message:\n\n${w}` : 'No welcome message. Set one: **/welcome Welcome {name}! Read the pinned rules.**'); break; }
        if (/^off$/i.test(argStr)) { setSetting('welcome', ''); act(`👋 ${me} turned the welcome message off.`, 'welcome off'); break; }
        setSetting('welcome', argStr.slice(0, 1000));
        act(`👋 ${me} changed the welcome message for new members.`, 'welcome set', null, argStr.slice(0, 120));
        priv(`✅ New members will be greeted with:\n\n${argStr.replaceAll('{name}', 'Their Name').replaceAll('{username}', '@their_username')}`);
        break;
      }
      case 'promote':
      case 'demote': {
        if (!isOwner(user)) { priv('Only the 👑 owner can promote or demote admins.'); break; }
        const u = target(); if (!u) break;
        if (u.bot || u.id === user.id) { priv('Pick another member.'); break; }
        if (spec.cmd === 'promote') {
          if (isStaff(u)) { priv(`${tag(u)} is already an admin.`); break; }
          run("UPDATE users SET group_role = 'admin' WHERE id = ?", u.id);
          act(`⭐ ${me} promoted ${tag(u)} to group admin.`, 'promote', u.id);
        } else {
          if (u.role === 'admin') { priv(`${tag(u)} is a site admin. Change that in Settings → Members & roles.`); break; }
          if (u.group_role !== 'admin') { priv(`${tag(u)} is not a group admin.`); break; }
          run('UPDATE users SET group_role = NULL WHERE id = ?', u.id);
          act(`${me} removed ${tag(u)} from the group admins.`, 'demote', u.id);
        }
        break;
      }
      case 'members': {
        const n = Math.min(30, Math.max(1, Number(words[0]) || 10));
        const total = one("SELECT COUNT(*) AS n FROM users WHERE bot = 0 AND approval = 'approved'").n;
        const rows = all("SELECT * FROM users WHERE bot = 0 AND approval = 'approved' ORDER BY created_at DESC LIMIT ?", n);
        priv(`👥 **${total} members** · newest ${rows.length}:\n${rows.map((u) => `- ${tag(u)} · ${groupRole(u)} · joined ${new Date(u.created_at).toLocaleDateString('en-GB', { dateStyle: 'medium' })}`).join('\n')}`);
        break;
      }
      case 'mutelist': {
        const rows = all('SELECT u.*, g.muted_until, g.reason AS why FROM group_mod g JOIN users u ON u.id = g.user_id WHERE g.muted_until > ? ORDER BY g.muted_until', now());
        priv(rows.length ? `🔇 **Muted (${rows.length})**\n${rows.map((u) => `- ${tag(u)} until ${new Date(u.muted_until).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${u.why ? ` · ${u.why}` : ''}`).join('\n')}` : '🔇 Nobody is muted.');
        break;
      }
      case 'banlist': {
        const rows = all('SELECT u.*, g.reason AS why FROM group_mod g JOIN users u ON u.id = g.user_id WHERE g.banned = 1 ORDER BY u.username');
        priv(rows.length ? `⛔ **Banned (${rows.length})**\n${rows.map((u) => `- ${tag(u)}${u.why ? ` · ${u.why}` : ''}`).join('\n')}` : '⛔ Nobody is banned.');
        break;
      }
      case 'log': {
        const n = Math.min(50, Math.max(1, Number(words[0]) || 15));
        const rows = all(`SELECT l.*, a.username AS admin, t.username AS target FROM group_log l
                          LEFT JOIN users a ON a.id = l.admin_id LEFT JOIN users t ON t.id = l.target_id ORDER BY l.id DESC LIMIT ?`, n);
        priv(rows.length ? `🧾 **Admin log** (newest first)\n${rows.map((r) => `- ${new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · @${r.admin || '?'} · **${r.action}**${r.target ? ` → @${r.target}` : ''}${r.detail ? ` · ${r.detail}` : ''}`).join('\n')}` : '🧾 No admin actions yet.');
        break;
      }
      case 'settings': {
        const f = floodOf(); const slow = getSetting('slowmode', 0); const fl = getSetting('filters', []);
        priv(`⚙️ **Group settings**\n- Locked: ${getSetting('locked', false) ? 'yes 🔒' : 'no'}\n- Slow mode: ${slow ? `${slow} s` : 'off'}\n- Anti-flood: ${f ? `${f.count} messages in ${f.within} s → muted ${fmtDur(f.mute * 1000)}` : 'off'}\n- Media from members: ${getSetting('media', true) === false ? 'blocked' : 'allowed'}\n- Links from members: ${getSetting('links', true) === false ? 'blocked' : 'allowed'}\n- Blocked words: ${fl.length}\n- Welcome message: ${getSetting('welcome', '') ? 'on' : 'off'} · rules: ${getSetting('rules', '') ? 'set' : 'not set'}`);
        break;
      }
      case 'ping': {
        const t0 = process.hrtime.bigint();
        one('SELECT 1');
        const dbMs = Number(process.hrtime.bigint() - t0) / 1e6;
        priv(`🏓 pong · server time ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC · uptime ${Math.floor(process.uptime() / 3600)} h ${Math.floor((process.uptime() % 3600) / 60)} min · database ${dbMs.toFixed(2)} ms`);
        break;
      }
      case 'say': {
        if (!argStr) { priv('Write the text after the command: **/say Hello everyone!**'); break; }
        act(`${argStr}\n\n— sent by ${me} via Nexus Bot`, 'say', null, argStr.slice(0, 120));
        break;
      }
      case 'media':
      case 'links': {
        const v = (words[0] || '').toLowerCase();
        if (!['on', 'off'].includes(v)) { priv(`Use **/${spec.cmd} on** or **/${spec.cmd} off**. Now: ${getSetting(spec.cmd, true) === false ? 'off' : 'on'}.`); break; }
        setSetting(spec.cmd, v === 'on');
        const what = spec.cmd === 'media' ? 'photos and files' : 'links';
        act(v === 'on' ? `✅ ${me} allowed ${what} from members again.` : `🚫 ${me} blocked ${what} from members.`, `${spec.cmd} ${v}`);
        break;
      }
      case 'filter': {
        const w = argStr.toLowerCase().trim();
        if (w.length < 2 || w.length > 40) { priv('Give a word or phrase (2-40 characters): **/filter spamword**'); break; }
        const list = getSetting('filters', []);
        if (list.includes(w)) { priv(`"${w}" is already blocked.`); break; }
        if (list.length >= 100) { priv('Up to 100 blocked words.'); break; }
        setSetting('filters', [...list, w]);
        logAct(user.id, 'filter add', null, w);
        act(`🚫 ${me} added a blocked word (${list.length + 1} in total).`, 'filter', null, '');
        priv(`Members' messages containing "${w}" are now refused.`);
        break;
      }
      case 'unfilter': {
        const w = argStr.toLowerCase().trim();
        const list = getSetting('filters', []);
        if (!list.includes(w)) { priv(`"${w}" is not in the list. See **/filters**.`); break; }
        setSetting('filters', list.filter((x) => x !== w));
        logAct(user.id, 'filter remove', null, w);
        act(`✅ ${me} removed a blocked word (${list.length - 1} left).`, 'unfilter', null, '');
        break;
      }
      case 'filters': {
        const list = getSetting('filters', []);
        priv(list.length ? `🚫 **Blocked words (${list.length})**\n${list.map((w) => `\`${w}\``).join(' · ')}` : '🚫 No blocked words. Add one with **/filter word**.');
        break;
      }
      default: priv('Not available.');
    }
    return cmdId;
  }

  // ---------- Telegram bots page: public bots chosen by the owner (links only; the site never talks to them).
  const TG_USER = /^[A-Za-z][A-Za-z0-9_]{3,30}[Bb][Oo][Tt]$/;
  if (!one("SELECT 1 FROM meta WHERE key = 'group:tgbots'")) {
    setSetting('tgbots', [
      { username: 'FileToLinkiBot', title: 'File to Link', desc: '' },
      { username: 'Heioiekbot', title: 'Heioiek Bot', desc: '' },
    ]);
  }
  const canManageBots = (u) => isOwner(u) || (u?.role === 'admin' && !one("SELECT 1 FROM users WHERE group_role = 'owner'"));
  app.get('/api/tgbots', requireUser, (req, res) => {
    res.json({ bots: getSetting('tgbots', []), canManage: canManageBots(req.user) });
  });
  app.put('/api/tgbots', requireUser, (req, res) => {
    if (!canManageBots(req.user)) fail(403, 'Only the owner can change the bot list.');
    const list = Array.isArray(req.body?.bots) ? req.body.bots.slice(0, 20) : null;
    if (!list) fail(400, 'Bad list.');
    const seen = new Set();
    const clean = list.map((b) => {
      const username = String(b?.username || '').trim().replace(/^@/, '');
      if (!TG_USER.test(username)) fail(400, `"${username || '(empty)'}" is not a Telegram bot username (5-32 letters, digits or _, ending in "bot").`);
      if (seen.has(username.toLowerCase())) fail(400, `@${username} is listed twice.`);
      seen.add(username.toLowerCase());
      return { username, title: String(b.title || '').trim().slice(0, 40), desc: String(b.desc || '').trim().slice(0, 160) };
    });
    setSetting('tgbots', clean);
    res.json({ bots: clean });
  });

  // Command list for the "/" menu: admins only (members get 403 and never learn the list).
  app.get('/api/group/commands', requireUser, (req, res) => {
    if (!isStaff(req.user)) fail(403, 'Admins only.');
    res.json({ commands: COMMANDS.filter((c) => c.group !== 'Owner' || isOwner(req.user)) });
  });

  return { BOT, isStaff, isOwner, groupRole, visibleSql, stateFor, checkCanWrite, afterWrite, handle, onJoin, ensureOwner };
}
