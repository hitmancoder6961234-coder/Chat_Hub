// SQLite storage using Node's built-in driver (no native packages to install).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'notenexus.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name  TEXT NOT NULL,
      bio           TEXT NOT NULL DEFAULT '',
      avatar_file   INTEGER,
      avatar_seed   TEXT NOT NULL,
      pass_hash     TEXT NOT NULL,
      recovery_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'member',   -- admin | editor | member
      dm_privacy    TEXT NOT NULL DEFAULT 'everyone', -- everyone | nobody
      show_seen     INTEGER NOT NULL DEFAULT 1,
      prefs         TEXT NOT NULL DEFAULT '{}',
      created_at    INTEGER NOT NULL,
      last_seen     INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash  TEXT NOT NULL UNIQUE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device      TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL,
      last_used   INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS posts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind        TEXT NOT NULL,                 -- blog | note | news
      title       TEXT NOT NULL,
      body        TEXT NOT NULL DEFAULT '',
      category    TEXT NOT NULL DEFAULT '',      -- subject for notes, topic for blogs, category for news
      tags        TEXT NOT NULL DEFAULT '',
      link        TEXT NOT NULL DEFAULT '',
      deadline    TEXT NOT NULL DEFAULT '',
      pinned      INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL,
      updated_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS posts_kind ON posts(kind, id);

    CREATE TABLE IF NOT EXISTS comments (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id   INTEGER,
      body        TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id, id);

    CREATE TABLE IF NOT EXISTS messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_key    TEXT NOT NULL,                 -- group | saved:<uid> | dm:<low>:<high>
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body        TEXT NOT NULL DEFAULT '',
      reply_to    INTEGER,
      created_at  INTEGER NOT NULL,
      edited_at   INTEGER
    );
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_key, id);

    CREATE TABLE IF NOT EXISTS deleted_messages (
      message_id  INTEGER PRIMARY KEY,
      chat_key    TEXT NOT NULL,
      deleted_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_reads (
      user_id   INTEGER NOT NULL,
      chat_key  TEXT NOT NULL,
      last_id   INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, chat_key)
    );

    CREATE TABLE IF NOT EXISTS files (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scope        TEXT NOT NULL,                -- post | message | avatar | wallpaper
      post_id      INTEGER,
      message_id   INTEGER,
      orig_name    TEXT NOT NULL,
      stored_name  TEXT NOT NULL,
      mime         TEXT NOT NULL,
      fkind        TEXT NOT NULL,                -- image | pdf | doc | slide | sheet | archive | code
      size         INTEGER NOT NULL,
      created_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS files_post ON files(post_id);
    CREATE INDEX IF NOT EXISTS files_msg ON files(message_id);

    CREATE TABLE IF NOT EXISTS reactions (
      target_type TEXT NOT NULL,                 -- post | comment | msg
      target_id   INTEGER NOT NULL,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji       TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      PRIMARY KEY (target_type, target_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS bookmarks (
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at  INTEGER NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS post_views (
      post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS chat_pins (
      chat_key    TEXT PRIMARY KEY,
      message_id  INTEGER NOT NULL,
      pinned_by   INTEGER NOT NULL,
      pinned_at   INTEGER NOT NULL
    );
  `);
  // Columns added after the first release (safe to run on an existing database).
  const cols = new Set(db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name));
  if (!cols.has('views')) db.exec('ALTER TABLE posts ADD COLUMN views INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('pinned_comment')) db.exec('ALTER TABLE posts ADD COLUMN pinned_comment INTEGER');
  const ucols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!ucols.has('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');      // Google account id (no email stored)
  if (!ucols.has('has_password')) db.exec('ALTER TABLE users ADD COLUMN has_password INTEGER NOT NULL DEFAULT 1');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub) WHERE google_sub IS NOT NULL');
  if (!ucols.has('group_role')) db.exec('ALTER TABLE users ADD COLUMN group_role TEXT');            // owner | admin (group chat)
  if (!ucols.has('bot')) db.exec('ALTER TABLE users ADD COLUMN bot INTEGER NOT NULL DEFAULT 0');     // the Nexus Bot account
  const mcols = new Set(db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name));
  if (!mcols.has('visible_to')) db.exec('ALTER TABLE messages ADD COLUMN visible_to TEXT');          // NULL all | 'staff' | 'u:<id>'

  // ---- 1.6: Notes sections, subjects, Academic Materials, Google Drive storage (additive only).
  db.exec(`
    CREATE TABLE IF NOT EXISTS subjects (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at  INTEGER NOT NULL,
      updated_at  INTEGER NOT NULL,
      status      TEXT NOT NULL DEFAULT 'active'      -- active | archived
    );
    CREATE UNIQUE INDEX IF NOT EXISTS subjects_name ON subjects(name COLLATE NOCASE);

    -- Extra authorities on top of the existing roles: subjects | materials_add | materials_edit | materials_delete
    CREATE TABLE IF NOT EXISTS user_perms (
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      perm        TEXT NOT NULL,
      granted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      granted_at  INTEGER NOT NULL,
      PRIMARY KEY (user_id, perm)
    );

    -- One Google Drive connection per member. The refresh token is encrypted (AES-256-GCM).
    CREATE TABLE IF NOT EXISTS drive_accounts (
      user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      google_sub   TEXT NOT NULL,
      email        TEXT NOT NULL DEFAULT '',
      refresh_enc  TEXT,                                -- NULL after disconnect / revocation
      folders      TEXT NOT NULL DEFAULT '{}',          -- {"root","personal","shared","academic"} Drive folder ids
      status       TEXT NOT NULL DEFAULT 'ok',          -- ok | revoked | disconnected | error
      last_ok_at   INTEGER,
      last_error   TEXT NOT NULL DEFAULT '',
      created_at   INTEGER NOT NULL,
      updated_at   INTEGER NOT NULL
    );

    -- Personal (My Notes) posts shared with specific members. Read-only.
    CREATE TABLE IF NOT EXISTS note_shares (
      post_id      INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      level        TEXT NOT NULL DEFAULT 'read',
      status       TEXT NOT NULL DEFAULT 'active',      -- active | revoked
      granted_at   INTEGER NOT NULL,
      revoked_at   INTEGER,
      PRIMARY KEY (post_id, recipient_id)
    );

    CREATE TABLE IF NOT EXISTS security_log (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      at       INTEGER NOT NULL,
      user_id  INTEGER,
      event    TEXT NOT NULL,
      detail   TEXT NOT NULL DEFAULT ''
    );
  `);
  const pcols = new Set(db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name));
  // Existing notes become General Notes automatically (the column default), nothing is moved or deleted.
  if (!pcols.has('section')) db.exec("ALTER TABLE posts ADD COLUMN section TEXT NOT NULL DEFAULT 'general'");   // general | academic | personal
  if (!pcols.has('subject_id')) db.exec('ALTER TABLE posts ADD COLUMN subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL');
  if (!pcols.has('acat')) db.exec("ALTER TABLE posts ADD COLUMN acat TEXT NOT NULL DEFAULT ''");                // notes | practical | assignment
  db.exec('CREATE INDEX IF NOT EXISTS posts_section ON posts(kind, section, subject_id, acat)');
  const fcols = new Set(db.prepare('PRAGMA table_info(files)').all().map((c) => c.name));
  if (!fcols.has('storage')) db.exec("ALTER TABLE files ADD COLUMN storage TEXT NOT NULL DEFAULT 'local'");   // local | drive
  if (!fcols.has('drive_id')) db.exec('ALTER TABLE files ADD COLUMN drive_id TEXT');
  if (!fcols.has('drive_folder')) db.exec('ALTER TABLE files ADD COLUMN drive_folder TEXT');
  if (!fcols.has('google_sub')) db.exec('ALTER TABLE files ADD COLUMN google_sub TEXT');
  if (!fcols.has('status')) db.exec("ALTER TABLE files ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'");      // uploading | ready | failed | missing
  if (!fcols.has('upload_key')) db.exec('ALTER TABLE files ADD COLUMN upload_key TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS files_upload_key ON files(owner_id, upload_key)');

  // ---- 1.8: Drive production readiness (additive only).
  // Daily success/failure counters for the owner's health page (no file names or personal data).
  db.exec(`CREATE TABLE IF NOT EXISTS drive_stats (
    day   TEXT NOT NULL,
    kind  TEXT NOT NULL,     -- upload | download
    code  TEXT NOT NULL,     -- ok | timeout | quota | full | unavailable | missing | ...
    n     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind, code)
  )`);
  // One Google account per Chat-Dock member at a time (a disconnected account frees it).
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS drive_accounts_sub ON drive_accounts(google_sub) WHERE status != 'disconnected'");
  } catch (e) {
    console.warn('Could not add the one-Google-account-per-member index (duplicate connections exist):', e.message);
  }
  return db;
}
