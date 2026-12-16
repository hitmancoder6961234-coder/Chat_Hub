# Chat-Dock

*(formerly NoteNexus. The code, the database file `notenexus.db` and the Docker image keep their old names, so existing installs keep working.)*

A website and installable app for a college crew to share **notes, blogs and campus news**. It includes one group chat, private chats and per-section **4K–8K wallpapers**.

## What's inside

| Section | What it does |
|---|---|
| **Blogs** | Write posts with simple formatting (bold, italic, code, lists, links). Others react with emoji and comment, with replies. |
| **Notes Library** | Upload images, PDF, Word, PowerPoint, Excel, text, code and zip files (up to 10 per post, 50 MB each). Filter by file type and subject. PDFs preview inline on desktop. |
| **Group – The Lobby** | One group chat for everyone. Replies, reactions, edit/delete, files and images, paste a screenshot, drag and drop. |
| **Private** | One-to-one chats, **🔒 Secret chats** (end-to-end encrypted, nothing stored) and **Saved Messages**, a private space only you can see. Find anyone by **@username** right in the list. |
| **Campus Radar** (news) | Study, Jobs, Internships, Tech, Exams, Events and Scholarships news. Posts can have an apply link and a deadline countdown, and can be pinned. Only admins and news editors can post; everyone can react and comment. |
| **Search** | One box that searches blogs, notes, news, file names, people and your own chats. Filters: `from:@user`, `in:notes`, `in:chats`, `type:pdf`, `#tag`. |
| **Saved** | Bookmark any blog, note or news post and find it later. Only you see your list. |
| **Nexus Stats** | Community dashboard: members online, posts, activity over 14 days, storage by file type, top tags and contributors, plus live system diagnostics. |
| **Settings** | Profile, username, theme, accent colour, text size, wallpapers per section, privacy, password, devices, notifications, install app, and member roles (admin). |

### New in 1.9.3

- **Pop-up forms always fit the phone's screen:** the "Upload notes", "Post news" and "Write a blog" forms (and every other pop-up) are now limited to 92 % of the app's visible area itself instead of a screen-height unit, which some phones and installed apps measured differently. The form no longer runs off the bottom of the screen; it scrolls and the Publish button stays visible.

### New in 1.9.2

- **Pop-up forms scroll on every phone:** on phones whose browser doesn't know the newer screen-height unit (older iPhones and Android browsers), the "Upload notes" form (and other pop-ups) grew taller than the screen and could not be scrolled, so the files and the Publish button were out of reach. They now always fit the screen and scroll.

### New in 1.9.1

- **Telegram-style profile photo:** after choosing a photo you can drag it, zoom it (pinch, slider or mouse wheel) and rotate it inside a round frame, then save. Only the cropped 512 × 512 image is uploaded.
- **Photos are always round:** a tall photo used to stretch into an oval.
- **The owner's badge says OWNER**, not ADMIN, everywhere.
- **Display names can be up to 64 characters**, counted as you see them, so fancy Unicode letters no longer use up the limit twice as fast. Initials for names without a photo also handle those letters.

### New in 1.9 (login approval)

- **The owner approves new accounts.** Someone who signs up (with a username or with Google) sees "Waiting for approval" and can't open anything until the owner accepts them. After that they log in normally.
- **Settings → Login requests** (owner only): tabs for Pending, Muted, Accepted, Rejected and History, with search. Each request shows the username, when it was made, its status, when and by whom it was decided, and whether it is muted.
- **Accept** lets the person in for good. **Reject** keeps them out and ends their sessions. **Mute** hides the request from the owner's pop-up; it stays waiting, and the person still can't enter.
- **Pop-up:** when the owner opens the app and requests are waiting (not muted), it says "You have new login requests." with the number and a button to open them.
- **Checked on the server:** a waiting or rejected account gets nothing from any page, file, chat, upload or Drive link. Typing a URL directly doesn't help.
- **Nobody is locked out by the update:** every account that already exists is approved automatically. The owner never needs approval.
- **Old usernames are retired:** after a rename nobody else can take the old name, and old @mentions lead to the same person.
- **Owner fixed in the server settings (optional, recommended):** `CHATDOCK_OWNER` names the only account that can ever be owner, so nobody can take ownership from the website. The password goes in only as a one-way token made on your own PC (`node scripts/owner-password-hash.mjs`). See DEPLOY.md, section 4A.

### New in 1.8

Google Drive storage is ready for production testing. It is still off until the owner configures Google; see DEPLOY.md, section 3E.

- **Subject folders in Drive:** `Academic Materials/<Subject>/Notes, Practicals, Assignments`. Renaming a subject renames its folder.
- **One Google account per member**, matched by Google's account ID.
- **Folders:** a deleted or trashed Chat-Dock folder is recreated once, and simultaneous uploads never create duplicate folders.
- **Upload checks:** after each upload, the file's folder, size and owner are checked. Empty files are refused.
- **Nothing can hang:** every call to Google has a time limit, and simultaneous requests share one token refresh.
- **Unfinished uploads are never lost.** Press Publish again, or use **Settings → Recover unfinished uploads**.
- **Private notes are never cached**, so revoking access blocks every later download.
- **Troubleshooting:** error messages show a reference code that matches the server log. The owner's health page shows upload and download counts.

**Phone fixes in 1.8:**

- **Two-row top bar:** row 1 shows the app name (plus the speed chip in Technical view and your profile), row 2 the section title, the buttons and a **search button**. Tapping search opens the section's search box; tapping again closes it.
- **Nothing wider than the screen:** checked at 320, 360, 384, 412 and 480 px and in landscape, with Technical view on and with larger text. Every screen and the main pop-ups were tested.
- **Pop-up forms:** Cancel and Publish stay visible at the bottom while the form scrolls. The round **+** button never covers them.
- **Login:** "Continue with Google" is on the first screen. The sign-up and login cards fit even the smallest phones.
- **Chat:** only one date label is shown at a time; the next day's label replaces it. A quoted or pinned message gets a Telegram-style highlight across the whole row for about 3.5 seconds, even with "reduce motion" turned on.
- **No pinch or double-tap zoom.**
- **Settings:** removing or deleting something asks a short question with **No / Yes**.

### New in 1.7.2

- **New Chat-Dock logo** (the "CD" chat mark) for the app, the browser tab, `favicon.ico`, the iPhone home-screen icon and the installed-app icons, including the Android "maskable" ones.
- **Branding updates reach installed apps:**
  - The icon files have new names, so no cache can keep showing old ones.
  - App code, the manifest and the page are always checked for updates, which also applies through Cloudflare.
  - The offline cache bypasses the browser's stored copies when it updates.
- **Jump to quoted and pinned messages:**
  - Tapping a quote or the pinned bar scrolls to the original message and highlights it for about 2.6 seconds.
  - If the message isn't loaded yet, the older history is loaded first, without gaps.
  - Quotes of deleted messages say "This message was deleted".

### New in 1.7

- The app is renamed **Chat-Dock**, with a new logo. Installed apps pick up the new name and icon after their next update. Nothing else changed: accounts, logins and data stay as they are.
- The Google Drive folder made for each member is called `Chat-Dock`.

### New in 1.6

- **Notes, reorganised:** three tabs.
  - **General Notes** is for everyone.
  - **Academic Materials** has subjects, each with separate **Notes / Practical / Assignment** collections.
  - **My Notes** is private to you. You can share a note read-only with chosen members.
- **Subjects:** add, rename, archive, restore, delete and search them. Deleting a subject moves its materials to General Notes and never deletes files.
- **Who manages Academic Materials:** the owner, admins, and members given these authorities in **Settings → Notes authorities**: manage subjects, add, edit or delete materials. Everyone can view and download. Every rule is checked on the server.
- **Google Drive storage (optional):** note files are saved in the uploader's **own Google Drive** (`Chat-Dock/Personal Notes`, `Shared Files` and `Academic Materials`), using Google's narrow `drive.file` permission.
  - You are asked to connect at your first upload, and the upload then continues by itself.
  - Other members download through Chat-Dock, so they don't need Google.
  - Tokens are stored encrypted. Disconnecting never deletes Drive files.
  - Until the owner turns this on, notes use server storage, and the files can be moved to Drive later.
  - Setup: DEPLOY.md, section 3E.
- Existing notes appear in General Notes. Nothing was moved or deleted.

### New in 1.5

- **Every admin action is announced publicly and names the admin**, like Telegram's service messages. For example: "⛔ **Pixel Ranger** (@PixelRanger3524) banned **X** (@x). Reason: spam". This covers mute, unmute, warn, ban, unban, delete, purge, pin, unpin, lock, unlock, slow mode, anti-flood, media, links, filters, rules, welcome, promote and demote. Automatic flood mutes are signed by Nexus Bot. Info commands stay private.
- **Admin log:** `/log` shows who did what to whom, and when. It is stored permanently.
- **New commands (35 in total, all in `/help` and the `/` menu):** `/members` `/mutelist` `/banlist` `/log` `/settings` `/ping` `/say` `/media on|off` `/links on|off` `/filter` `/unfilter` `/filters`.
- The `/` menu shows every command and puts the closest match first (`/mu` → `/mute`).
- **Admins can't moderate admins; the owner can do anything.** An admin cannot mute, ban, warn, unmute, unban, unwarn, `/del` or delete another admin's (or the owner's) messages, and `/purge` skips them. The owner can, and an owner's mute or ban on an admin really applies: that admin can neither write nor use commands until the owner lifts it.

### New in 1.4

- **Phone layout like a messaging app:** a big section title, a rounded search bar, one sideways-scrolling row of filter chips, a floating rounded bottom bar and a floating **+** button. Nothing is wider than the screen; markdown tables are real tables that scroll inside their own box.
- **Phones always get the phone layout**, even with Chrome's "Desktop site" mode on (also in the installed app).
- **Updates apply by themselves:** when a new version is installed, the app reloads once (never while you are typing).
- **Admin console:** the `>_` button in the Group turns the message box into a Linux-style terminal (`username@nexus:~$`). Commands don't need "/". Commands and private bot answers show as terminal blocks, visible to admins only.
- **Anti-flood:** 6 messages within 10 seconds mutes a member for 10 minutes automatically (admins excluded). Change it with `/antiflood 5 10s 30m` or turn it off with `/antiflood off`.

### New in 1.3

- **Group owner and admins, plus Nexus Bot** (Telegram-style). 👑 The owner is the site's first admin. The owner can `/promote` members to ⭐ group admins (site admins are always group admins).
- **Admin-only bot commands:** typing `/` in the Group opens the command menu for admins only. Commands are stored as *admins only*, and the bot's info answers are visible *only to you*. Members see neither, only public results such as "@x was muted".
- **Commands:** `/help` `/stats` `/whois` `/admins` · `/mute` `/unmute` `/warn` (3 = 1 h mute) `/unwarn` `/ban` `/unban` · `/del` `/purge N` `/pin` `/unpin` `/announce` · `/lock` `/unlock` `/slowmode` `/rules` `/welcome` · owner: `/promote` `/demote`.
- Members who are muted, banned or locked out see why instead of the message box. Slow mode shows a countdown.

### New in 1.2

- **Sections in priority order:** Notes → News → Blogs → Group → Private. The app opens on Notes.
- **Automatic anime wallpapers:** every section gets its own 4K–8K anime picture (Notes: books, News: city, Blogs: sunset, Group: night sky, Private: rain), refreshed daily, in phone or desktop shape. The **Wallpaper** button (sidebar / top bar) opens the picker for the section you are in: *Edit current* (position, zoom, blur, dim), *New anime picture*, or turn auto off.
- **Top 20 series:** the 20 most-favourited 4K–8K wallpapers for Demon Slayer, Attack on Titan, Hell's Paradise (Gabimaru) and One Piece.
- **Pinterest:** paste a pin's image address (`i.pinimg.com`) in *My uploads*. No Pinterest account or ID needed.
- **Continue with Google:** new users pick their display name + @username (pre-filled, editable; changeable later). Only the Google account ID is stored, never the email. Members can connect or disconnect Google in Settings. Accounts made with Google can add a password. Setup: DEPLOY.md, section 3D.
- **Show password** (eye button) on every password box.
- **Technical handles** instead of gamer tags; the group chat shows each sender's name **and @username**.
- **Example content**, added once per database (also to an existing one, the first time 1.2 starts): 5 demo members, 4 blogs, 3 notes with files, 3 news posts, comments and a group conversation. Demo members cannot be logged into. Admins can remove all of it in Settings → *Remove example content*. Set `SEED_DEMO=0` to skip it.

### New in 1.1
- **Pin a comment.** The post's author (or an admin) can pin one comment to the top of the discussion.
- **Chat by username.** Search `@username` in Private, Search, or the command palette, then tap ✈ to message or 🔒 for a secret chat. Share links like `https://your-site/#/@YourName` that open a chat with you.
- **Secret chats**, like Telegram's:
  - Keys are made in the browser (ECDH P-256 → HKDF-SHA-256 → AES-256-GCM). The server only relays scrambled data, keeps it in memory until the other device picks it up, and never writes it to the database or disk.
  - Messages live only in the open tab. There is no history and no drafts, and closing or reloading the tab wipes them.
  - Optional **self-destruct timer**: 5 s to 1 day, counting from when the message is read.
  - Both people can compare a **key fingerprint** (a colour grid plus code) to confirm nobody is in the middle.
  - No forwarding, and the chat blurs when you switch apps.
  - Photos and files up to 5 MB, encrypted.
  - Secret chats need https (or localhost). One live secret chat is allowed per pair, and a server restart ends all secret chats.
- **Chat upgrades:**
  - Pinned message bar (in the group, admins only).
  - "is typing…" indicator.
  - ✓✓ read receipts in private chats.
  - Swipe a message left to reply (phone).
  - Drafts are kept per chat.
  - Message IDs show in technical view.
- **Posts:**
  - View counts (unique members).
  - Sort by Latest / Top / Discussed / Viewed.
  - Bookmarks.
  - "Copy as Markdown".
  - Code blocks with syntax highlighting, a language label and a Copy button.
  - `||spoilers||`.
- **Technical view** (Settings → Chat settings, or Ctrl K): shows post/file/message IDs, exact bytes and MIME types, UTC timestamps, word count and read time, and a live latency meter.
- **Terminal theme**: green-on-black monospace.
- **Command palette** (**Ctrl/⌘ K**): jump anywhere, switch theme, start a post, or type `@username` to chat. Other shortcuts:
  - `/` opens search.
  - `?` shows help.
  - `g` then `b`/`n`/`g`/`p`/`r`/`s`/`t` jumps to a section.
- **Offline banner** and connection status.

### Identity, no real names
- Signing up gives you a **random technical handle** such as `@AsyncKernel_404` or *Quantum Socket*. Generate more, or type your own.
- No email or phone number is needed. The username must be unique, and you can change it at any time in Settings, like Telegram.
- **You log in once per device.** The session lasts a year and renews itself while you use it.
- After sign-up you get a **recovery code**, the only way to reset a forgotten password. Keep it safe.
- The **first account created becomes the admin.** The admin can make others *News editor* or *Admin* in Settings → Members & roles.

### Wallpapers
- Each section (Blogs, Notes, Group, Private, News, everywhere else) can have its own wallpaper.
- **Anime 4K–8K**: an in-app search of [wallhaven.cc](https://wallhaven.cc). It is forced to safe-for-work and also filters out suggestive tags. Choose 4K, 5K or 8K, and Phone (portrait), Desktop (landscape) or Any.
- **Photos 4K–8K**: free photos from Lorem Picsum (Unsplash photographers), delivered in your screen's shape.
- **Built-in**: 8 original wallpapers drawn in code (Nexus Doodle, Sakura Dusk, Neon Horizon, Starfall, Aurora, Ocean Shrine, Rain City, Paper). They stay sharp at any resolution.
- **Colours / gradients**, or **upload your own** image (up to 60 MB).
- **Adjust for mobile**: drag to move the focus point, pinch or scroll to zoom, and set blur and dim. Phone (portrait) and desktop (landscape) each remember their own position.
- Big images are saved on the device after the first download, so they don't use data again.

## Run it on your PC

Needs **Node.js 22.13 or newer** (download the LTS from https://nodejs.org).

```bash
cd Chat-Dock
npm install
npm start
```

Open http://localhost:3000, create the first account (it becomes admin), and share the link.

Settings (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `DATA_DIR` | `./data` | Where the database (`notenexus.db`) and uploads are stored. **Back this folder up.** |
| `MAX_UPLOAD_MB` | `50` | Max size per uploaded file |
| `COOKIE_SECURE` | off | Set `1` to force Secure cookies (only if the site is always https) |

## Put it online

See **[DEPLOY.md](DEPLOY.md)** for a step-by-step guide to running it on your own Linux server (Docker or plain Node, with https via Caddy, Nginx or a Cloudflare Tunnel).


The app is a single Node server with a built-in SQLite database. It has no external database or services to set up.

**Docker:** every push to `main` is built, smoke-tested and published by GitHub Actions to `ghcr.io/hitmancoder6961234-coder/chat_hub` (`latest`, `sha-xxxxxxx`, and `x.y.z` for `v*` tags; amd64 and arm64). The server only needs `docker-compose.yml`:

```bash
mkdir -p ~/chat-hub && cd ~/chat-hub   # copy docker-compose.yml here
docker compose pull && docker compose up -d
```

All settings are in the compose file. Data lives in the `./data` folder next to it. The container joins the external `proxy` network and carries Traefik labels for `chat-hub.opscloud.eu.cc` on port 3000. See DEPLOY.md, section 2A.

It also runs on any host that keeps a Node process and a disk, such as a VPS, Render (with a persistent disk) or Railway. Hosts without a persistent disk would lose uploads on every restart.

## Install as an app (download & use)

Chat-Dock is a **Progressive Web App**. Once it is online over **https**:

- **Android (Chrome)**: menu ⋮ → *Install app*, or tap the install button in the app.
- **iPhone (Safari)**: Share → *Add to Home Screen*.
- **Windows / Mac (Chrome or Edge)**: the install icon in the address bar, or the *Install the app* card in the sidebar.

It opens full-screen with its own icon, shows unread counts, and works offline for the app shell.

To publish a real **Android APK / Play Store** listing later, put your https URL into https://www.pwabuilder.com. It packages this same PWA without code changes.

## Project layout

```
server/server.js   API, auth, uploads, chats, search, stats, wallpaper proxy
server/secret.js   memory-only relay for end-to-end encrypted secret chats
server/db.js       SQLite schema (node:sqlite, no native packages)
server/names.js    random technical handle generator
server/google.js   "Continue with Google" (OpenID Connect + PKCE, no Google script in the page)
server/groupbot.js group owner/admins + Nexus Bot commands + anti-flood
public/js/fit.js   keeps the phone layout in Chrome "Desktop site" mode
server/seed.js     example content for a new database (SEED_DEMO=0 turns it off)
public/            the whole frontend (no build step): index.html, css/, js/, sw.js, manifest, icons
```

## Security notes
- Passwords are hashed with scrypt. Sessions are random tokens stored hashed, in an HttpOnly, SameSite cookie.
- Every write request needs a custom header (CSRF guard), and the site sends a strict Content-Security-Policy.
- Upload types are allow-listed, and executables are rejected. Only images and PDFs are shown inline; everything else downloads.
- Private-chat and Saved-Messages files are visible only to the people in that chat.
- Logins, posts, messages and reactions are rate-limited.
- Secret chats are end-to-end encrypted in the browser. The relay holds only ciphertext, in RAM, and deletes each message as soon as it is delivered. Pending invites and idle chats expire after 24 hours.
- Run a **single instance**: secret chats and "typing…" live in memory, so do not load-balance across several copies.
