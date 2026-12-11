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
  return db;
}
