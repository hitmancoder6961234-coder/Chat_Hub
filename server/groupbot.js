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
  { cmd: 'lock', args: '', desc: 'Only admins can write', group: 'Group settings' },
  { cmd: 'unlock', args: '', desc: 'Everyone can write again', group: 'Group settings' },
  { cmd: 'slowmode', args: '30s|2m|off', desc: 'Members must wait between messages', group: 'Group settings' },
  { cmd: 'antiflood', args: '6 10s 10m|off', desc: 'Auto-mute anyone who sends N messages within a short time (default: 6 in 10 s, muted 10 min)', group: 'Group settings' },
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
      last_msg_at INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '')`);

  // ---------- settings (stored in meta)
  const getSetting = (k, def) => { const r = one('SELECT value FROM meta WHERE key = ?', `group:${k}`); return r ? JSON.parse(r.value) : def; };
  const setSetting = (k, v) => run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', `group:${k}`, JSON.stringify(v));

  // ---------- the bot account (cannot log in, cannot be messaged)
  function ensureBot() {
    let b = one('SELECT * FROM users WHERE bot = 1 LIMIT 1');
    if (b) return b;
    const name = one("SELECT 1 FROM users WHERE username = 'NexusBot'") ? `NexusBot_${Date.now() % 10000}` : 'NexusBot';
    const junk = `${Math.random()}${now()}`;
    run(`INSERT INTO users (username, display_name, bio, avatar_seed, pass_hash, recovery_hash, role, dm_privacy, show_seen, created_at, last_seen, bot, has_password)
         VALUES (?, 'Nexus Bot', 'Group assistant. Admins: type /help in the group.', 'nexusbot', ?, ?, 'member', 'nobody', 0, ?, ?, 1, 0)`,
    name, hashPassword(junk), hashPassword(junk), now(), now());
    return one('SELECT * FROM users WHERE bot = 1 LIMIT 1');
  }
  // The owner is the site's first admin, unless someone already holds the role.
  function ensureOwner() {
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
      nextAt: !staff && getSetting('slowmode', 0) ? mod.last_msg_at + getSetting('slowmode', 0) * 1000 : 0,
    };
  }

  // Called before a member's message is saved. Throws if they may not write.
  function checkCanWrite(user) {
    if (isStaff(user)) return;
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
      say(`🌊 **${user.display_name}** (@${user.username}) was muted for ${fmtDur(f.mute * 1000)}: ${list.length} messages in ${f.within} seconds. Please slow down.`);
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
    const name = m[1].toLowerCase();
    const argStr = (m[2] || '').trim();
    const spec = COMMANDS.find((c) => c.cmd === name) || (name === 'commands' ? COMMANDS[0] : null);
    const cmdId = Number(run('INSERT INTO messages (chat_key, user_id, body, reply_to, created_at, visible_to) VALUES (?,?,?,?,?,?)',
      'group', user.id, text.slice(0, 4000), replyToId, now(), 'staff').lastInsertRowid);
    const priv = (body) => say(body, { to: user.id, replyTo: cmdId });
    const pub = (body) => say(body);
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

    switch (spec.cmd) {
      case 'help': {
        const groups = [...new Set(COMMANDS.map((c) => c.group))].filter((g) => g !== 'Owner' || isOwner(user));
        priv(`🛡️ **Admin commands** (only admins see these)\n\n${groups.map((g) => `**${g}**\n${COMMANDS.filter((c) => c.group === g)
          .map((c) => `\`/${c.cmd}${c.args ? ` ${c.args}` : ''}\` ${c.desc}`).join('\n')}`).join('\n\n')}`);
        break;
      }
      case 'stats': {
        const day = now() - 86400_000; const week = now() - 7 * 86400_000;
        const members = one('SELECT COUNT(*) AS n FROM users WHERE bot = 0').n;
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
        setMod(u.id, { muted_until: now() + dur, reason: rest().replace(durWord || '', '').trim() });
        pub(`🔇 ${tag(u)} was muted for ${fmtDur(dur)}.`);
        break;
      }
      case 'unmute': {
        const u = target(); if (!u) break;
        setMod(u.id, { muted_until: 0 });
        pub(`🔊 ${tag(u)} can write again.`);
        break;
      }
      case 'warn': {
        const u = target(); if (!u || protectedTarget(u)) break;
        const warns = modOf(u.id).warns + 1;
        const reason = rest();
        if (warns >= 3) {
          setMod(u.id, { warns: 0, muted_until: now() + 3600_000, reason: reason || '3 warnings' });
          pub(`⚠️ ${tag(u)} got a 3rd warning${reason ? ` (${reason})` : ''} and is muted for 1 hour.`);
        } else {
          setMod(u.id, { warns, reason });
          pub(`⚠️ ${tag(u)} was warned (${warns}/3)${reason ? `: ${reason}` : '.'}`);
        }
        break;
      }
      case 'unwarn': {
        const u = target(); if (!u) break;
        setMod(u.id, { warns: 0 });
        priv(`Warnings for ${tag(u)} cleared.`);
        break;
      }
      case 'ban': {
        const u = target(); if (!u || protectedTarget(u)) break;
        setMod(u.id, { banned: 1, reason: rest() });
        pub(`⛔ ${tag(u)} was banned from writing in the group${rest() ? `: ${rest()}` : '.'}`);
        break;
      }
      case 'unban': {
        const u = target(); if (!u) break;
        setMod(u.id, { banned: 0, muted_until: 0 });
        pub(`✅ ${tag(u)} was unbanned.`);
        break;
      }
      case 'del': {
        if (!replied) { priv('Reply to the message you want to delete, then type **/del**.'); break; }
        if (replied.visible_to === 'staff' && replied.user_id !== user.id && !isOwner(user)) { priv('That is another admin\'s command.'); break; }
        deleteMessage(replied);
        priv('🗑️ Message deleted.');
        break;
      }
      case 'purge': {
        const n = Math.min(50, Math.max(1, Number(words[0]) || 0));
        if (!Number(words[0])) { priv('How many? Example: **/purge 10** (max 50).'); break; }
        const rows = all("SELECT * FROM messages WHERE chat_key = 'group' AND visible_to IS NULL AND id < ? ORDER BY id DESC LIMIT ?", cmdId, n);
        rows.forEach(deleteMessage);
        pub(`🧹 ${rows.length} message${rows.length === 1 ? '' : 's'} removed by an admin.`);
        break;
      }
      case 'pin': {
        if (!replied || replied.visible_to) { priv('Reply to a normal (public) message, then type **/pin**.'); break; }
        run(`INSERT INTO chat_pins (chat_key, message_id, pinned_by, pinned_at) VALUES ('group', ?, ?, ?)
             ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`, replied.id, user.id, now());
        priv('📌 Pinned.');
        break;
      }
      case 'unpin': run("DELETE FROM chat_pins WHERE chat_key = 'group'"); priv('Unpinned.'); break;
      case 'announce': {
        if (!argStr) { priv('Write the announcement after the command: **/announce Exams start Monday!**'); break; }
        const id = pub(`📢 **Announcement**\n\n${argStr}`);
        run(`INSERT INTO chat_pins (chat_key, message_id, pinned_by, pinned_at) VALUES ('group', ?, ?, ?)
             ON CONFLICT(chat_key) DO UPDATE SET message_id = excluded.message_id, pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`, id, user.id, now());
        break;
      }
      case 'lock': setSetting('locked', true); pub('🔒 The group is locked. Only admins can write for now.'); break;
      case 'unlock': setSetting('locked', false); pub('🔓 The group is open again. Everyone can write.'); break;
      case 'slowmode': {
        if (!words[0] || /^(off|0)$/i.test(words[0])) { setSetting('slowmode', 0); pub('🐇 Slow mode is off.'); break; }
        const ms = parseDur(words[0], 0);
        if (!ms || ms > 3600_000) { priv('Use a value up to 1 hour, e.g. **/slowmode 30s** or **/slowmode 2m**, or **/slowmode off**.'); break; }
        setSetting('slowmode', Math.round(ms / 1000));
        pub(`🐢 Slow mode is on: members can send one message every ${fmtDur(ms)}.`);
        break;
      }
      case 'antiflood': {
        if (!words[0]) {
          const f = floodOf();
          priv(f ? `🌊 Anti-flood is **on**: ${f.count} messages within ${f.within} s = muted for ${fmtDur(f.mute * 1000)}.\nChange: **/antiflood 5 10s 30m** · turn off: **/antiflood off**` : '🌊 Anti-flood is **off**. Turn on: **/antiflood 6 10s 10m**');
          break;
        }
        if (/^(off|0)$/i.test(words[0])) { setSetting('antiflood', { count: 0 }); pub('🌊 Anti-flood is off.'); break; }
        const count = Number(words[0]);
        const within = parseDur(words[1] || '10s', 0);
        const mute = parseDur(words[2] || '10m', 0);
        if (!Number.isInteger(count) || count < 3 || count > 30 || !within || within > 120_000 || !mute) {
          priv('Use: **/antiflood COUNT WITHIN MUTE**, e.g. **/antiflood 6 10s 10m** (count 3-30, within up to 2m), or **/antiflood off**.');
          break;
        }
        setSetting('antiflood', { count, within: Math.round(within / 1000), mute: Math.round(mute / 1000) });
        pub(`🌊 Anti-flood: ${count} messages within ${Math.round(within / 1000)} s = muted for ${fmtDur(mute)}.`);
        break;
      }
      case 'rules': {
        if (argStr) { setSetting('rules', argStr.slice(0, 3000)); priv('✅ Rules saved. Type **/rules** to post them.'); break; }
        const r = getSetting('rules', '');
        if (!r) { priv('No rules yet. Set them with **/rules 1. Be kind 2. No spam…**'); break; }
        pub(`📜 **Group rules**\n\n${r}`);
        break;
      }
      case 'welcome': {
        if (!argStr) { const w = getSetting('welcome', ''); priv(w ? `Current welcome message:\n\n${w}` : 'No welcome message. Set one: **/welcome Welcome {name}! Read the pinned rules.**'); break; }
        if (/^off$/i.test(argStr)) { setSetting('welcome', ''); priv('Welcome message turned off.'); break; }
        setSetting('welcome', argStr.slice(0, 1000));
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
          pub(`⭐ ${tag(u)} is now a group admin.`);
        } else {
          if (u.role === 'admin') { priv(`${tag(u)} is a site admin. Change that in Settings → Members & roles.`); break; }
          if (u.group_role !== 'admin') { priv(`${tag(u)} is not a group admin.`); break; }
          run('UPDATE users SET group_role = NULL WHERE id = ?', u.id);
          pub(`${tag(u)} is no longer a group admin.`);
        }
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
