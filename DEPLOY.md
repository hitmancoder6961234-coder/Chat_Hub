# Deploying Chat-Dock on your own Linux server

This guide takes you from a fresh Linux server (Ubuntu/Debian; other distros work the same way) to Chat-Dock running on **https** with your own domain. Pick **one** path in step 2 and **one** https option in step 3.

> **https matters.** The installable app (PWA), secret chats (browser encryption) and secure cookies all need https. Plain `http://IP:3000` works only for a quick test.

---

## 1. Prepare the server

```bash
ssh youruser@your-server-ip
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ufw
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp     # skip this if you use a Cloudflare Tunnel (step 3C)
sudo ufw enable
```

Get the code:

```bash
cd ~
git clone https://github.com/hitmancoder6961234-coder/Chat_Hub.git notenexus
cd notenexus
```

---

## 2A. Run with Docker (recommended): image from GHCR

GitHub Actions (`.github/workflows/docker-publish.yml`) builds the image on every push to `main`, runs it once as a smoke test (API, page and data folder), and pushes it to
`ghcr.io/hitmancoder6961234-coder/chat_hub` with the tags `latest`, `sha-<commit>`, and `x.y.z` when you push a `vx.y.z` tag. Pull requests are built and tested but not pushed.

**One-time on GitHub:** after the first run, open the repo → **Packages → chat_hub → Package settings** and either make it **Public**, or keep it private and log the server in:
`echo <PAT with read:packages> | docker login ghcr.io -u hitmancoder6961234-coder --password-stdin`

**On the server** you only need the compose file. You don't need the source code:

```bash
docker network create proxy 2>/dev/null || true      # skip if the proxy network already exists
mkdir -p ~/chat-hub/data && cd ~/chat-hub
curl -fsSLO https://raw.githubusercontent.com/hitmancoder6961234-coder/Chat_Hub/main/docker-compose.yml
docker compose pull
docker compose up -d
docker compose ps                                     # STATUS should become "healthy"
docker compose logs -f                                # Ctrl+C to stop watching
docker exec chat-hub wget -qO- localhost:3000/api/me  # prints {"user":null}
```

What `docker-compose.yml` sets up:

| Item | Value |
|---|---|
| Container | `chat-hub`, `restart: unless-stopped`, 384 MB memory cap, logs rotated (3 × 10 MB) |
| Environment | written in the yaml itself (no `.env` file): `PORT=3000`, `DATA_DIR=/app/data`, `MAX_UPLOAD_MB=50`, `COOKIE_SECURE=1`, `TZ` |
| Data | folder mount `./data` → `/app/data` (SQLite database + uploads). The container fixes the folder's owner itself and then runs as the non-root `node` user. |
| Network | external `proxy` network; no host port is opened |
| Traefik | router `chat-hub`, ``Host(`chat-hub.opscloud.eu.cc`)``, entrypoint `websecure`, certresolver `letsencrypt`, service port `3000` |

Change the hostname in the `traefik.http.routers.chat-hub.rule` label if you want a different subdomain.

**Updating**
- Automatic: push to `main` and the workflow publishes a new `latest`. Then on the server: `cd ~/chat-hub && docker compose pull && docker compose up -d`.
- Fully automatic deploy (optional): in GitHub **Settings → Secrets and variables → Actions**, add the secrets `SSH_HOST` (server IP), `SSH_USER`, `SSH_KEY` (a private key whose public key is in the server's `~/.ssh/authorized_keys`, ideally a dedicated deploy key), and the variable `AUTO_DEPLOY=true`. The `deploy` job then runs the same pull + up over SSH after each push to `main`. Set `APP_DIR` (variable) if the folder isn't `~/chat-hub`.
- Roll back: change `:latest` to an older `:sha-xxxxxxx` tag in the compose file and run `docker compose up -d`.
- Stop: `docker compose down`. Your data stays in `./data`.

**Build locally instead** (from a clone of the repo): `docker compose up -d --build`.

## 2B. Run with plain Node + systemd (no Docker)

```bash
# Node.js 22 LTS or newer
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v                          # must be v22.13+ (node:sqlite is built in)

cd ~/notenexus
npm ci --omit=dev
```

Create a service so it runs forever and starts on boot:

```bash
sudo tee /etc/systemd/system/notenexus.service >/dev/null <<EOF
[Unit]
Description=Chat-Dock
After=network.target

[Service]
User=$USER
WorkingDirectory=$HOME/notenexus
Environment=PORT=3000
Environment=DATA_DIR=$HOME/notenexus-data
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now notenexus
systemctl status notenexus        # should say active (running)
journalctl -u notenexus -f        # live logs
```

To update: `cd ~/notenexus && git pull && npm ci --omit=dev && sudo systemctl restart notenexus`

---

## 3. Put it on https (choose one)

First point a domain or subdomain at the server: add an **A record** for `notes.yourdomain.com` → your server's public IP. Skip this if you use option C.

### 3A. Caddy (easiest: automatic free certificates)

```bash
sudo apt install -y caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
notes.yourdomain.com {
    reverse_proxy 127.0.0.1:3000
    request_body {
        max_size 120MB
    }
}
EOF
sudo systemctl reload caddy
```

Open `https://notes.yourdomain.com`. The certificate is issued automatically.

### 3B. Nginx + Let's Encrypt

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo tee /etc/nginx/sites-available/notenexus >/dev/null <<'EOF'
server {
    server_name notes.yourdomain.com;
    client_max_body_size 120m;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF
sudo ln -s /etc/nginx/sites-available/notenexus /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d notes.yourdomain.com
```

### 3C. Cloudflare Tunnel (no open ports, no public IP needed)

1. In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels → Create a tunnel** (type *Cloudflared*), and copy the install command it shows. Run it on the server.
2. Under **Public Hostname**, add `chat-hub.yourdomain.com` → service `http://chat-hub:3000`. This works when cloudflared runs in Docker on the same `proxy` network, which is how the compose file is set up. With the Docker setup you can use either Traefik (its labels are already in the compose file) or a tunnel. You don't need both.
3. If cloudflared runs directly on the host instead, add `ports: ["127.0.0.1:3000:3000"]` to the service and use `http://localhost:3000`.

Keep the tunnel token secret. Don't commit it to git.

---

## 3D. "Continue with Google" (optional)

The site uses Google's standard sign-in redirect. It asks only for an account ID plus the name (offered as an optional suggestion). It never asks for the email and stores only the account ID.

1. Open https://console.cloud.google.com, then create or pick a project.
2. Go to **APIs & Services → OAuth consent screen**. Choose **External**, fill in the app name and support email, and keep the default scopes. Under **Audience**, publish the app (or add testers).
3. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID** and set:
   - Application type: **Web application**
   - Authorized redirect URI: `https://chat-hub.opscloud.eu.cc/auth/google/callback` (use your own domain if it differs)
4. Copy the **Client ID** and **Client secret** into `~/chat-hub/docker-compose.yml` **on the server only** (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), then run `docker compose up -d`.
5. The login screen now shows **Continue with Google**. New Google users pick a display name and @username (both pre-filled and editable, changeable later in Settings). Existing members can connect Google in **Settings → Privacy & security**. Accounts made with Google can set a password later.

Never commit the client secret. If it leaks, reset it in the Google console.

## 3E. Google Drive storage for notes (optional)

When this is on, every member's note files (My Notes, General Notes, Academic Materials) are saved in **their own Google Drive** instead of on the server. The folders are:

```
Chat-Dock/
  Personal Notes/          (My Notes)
  Shared Files/            (General Notes)
  Academic Materials/
    <Subject>/
      Notes/  Practicals/  Assignments/
```

- **Always on the server:** chat attachments, avatars and wallpapers.
- **Before Drive is turned on:** notes use server storage. Members can later move those files to their own Drive (**Settings → Google Drive storage → Move my notes files to my Drive**). Nothing moves automatically.
- **Once Drive is on:** a member must connect Google Drive before uploading notes. Files are never silently stored on the server instead.
- **One Google account per member:** each Google account can be connected to only one Chat-Dock member at a time, matched by Google's account ID.

### Google Cloud configuration (same project and OAuth client as 3D)

1. **APIs & Services → Library → Google Drive API → Enable.**
2. **OAuth consent screen → Branding**:
   - App name `Chat-Dock` and a user-support email.
   - App logo: optional. Use a square PNG of 120×120 px, under 1 MB.
   - **Application home page:** a public page that describes Chat-Dock and links to the privacy policy. Google does **not** accept a page that is only a login screen, and Chat-Dock's `/` currently shows only the login screen to visitors. See "Verification" below.
   - **Privacy policy:** `https://chat-hub.opscloud.eu.cc/privacy.html` (included with the app).
   - **Authorized domains:** the site's domain. Add it **before** adding redirect URIs.
   - Developer contact email.
3. **OAuth consent screen → Data access → Add or remove scopes:** `openid`, `.../auth/userinfo.email` and `.../auth/drive.file`. Nothing broader is needed. `drive.file` is a *non-sensitive* scope: Chat-Dock can see only files and folders it created.
4. **Credentials → your OAuth client (type Web application) → Authorized redirect URIs:**
   - `https://chat-hub.opscloud.eu.cc/auth/drive/callback`
   - `https://chat-hub.opscloud.eu.cc/auth/google/callback` (sign-in)
   - For the local test in `docs/DRIVE_REAL_ACCOUNT_TEST.md`, also the two `http://localhost:3000/...` versions.
   - Authorized JavaScript origins are **not** needed: everything runs on the server.
5. **Audience:**
   - User type: **External**.
   - While the publishing status is **Testing**, only listed test users (at most 100) can connect, and each person's access **expires 7 days** after they consent.
   - For 100–200 members, set the status to **In production** (**Publish app**).

### Verification: what Google requires (checked December 2026)

- **Full app verification:** for apps that use only non-sensitive scopes like `drive.file`, Google says *"it is not mandatory for your app to complete the app verification process"*. There is no user cap for non-sensitive scopes, and members don't see the "unverified app" warning.
- **Brand verification:** to show **your app name and logo** on Google's sign-in screen, an external app in production needs Google's lighter **brand verification**. Without it, *"only your application domain will be visible to users"*, so members see `chat-hub.opscloud.eu.cc` instead of "Chat-Dock". Sign-in still works.
- **What brand verification needs:**
  - a home page on a domain verified in Google Search Console, which must describe the app and must not be only a login page;
  - a privacy policy on the same domain, linked from the home page and the consent screen;
  - authorized domains set up;
  - an app name that can't be confused with Google's or other brands.
- **Your domain:** `opscloud.eu.cc` has to be verified in Google Search Console by whoever controls its DNS. If that isn't possible, consider a domain you fully control.
- Publishing does **not** complete these steps for you. Check the consent screen's **Verification Center** after publishing.

### Server configuration (on the server only, never in Git)

In `~/chat-hub/docker-compose.yml` set:

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from the OAuth client |
| `TOKEN_ENC_KEY` | a long random value, e.g. `openssl rand -base64 48`. It encrypts the members' Google tokens. **Keep a copy with your backups.** If it is lost or changed, every member must reconnect Drive (their files are not lost). |
| `PUBLIC_URL` | `https://chat-hub.opscloud.eu.cc` (already set) |
| `DRIVE_TIMEOUT_MS` | optional, default `20000`: the base time limit for Google calls |

Then run `docker compose up -d chat-hub`. The first upload asks for permission in a pop-up, then continues by itself.

### How it behaves

- **Downloads:** the server streams each file with the uploader's permission, so other members don't need Google. This uses server bandwidth but no disk.
- **Permission checks:** every download is checked against Chat-Dock's rules (private notes, sharing, Academic authorities).
- **Caching:** My Notes files are never cached (`no-store`), so revoking someone's access blocks every later download. A copy someone already saved on their own device can't be erased remotely.
- **Each upload is checked:** Drive must report the file in the right folder, with the right size, owned by the uploader. If not, the upload is refused, and an empty (0-byte) file is refused before anything is sent.
- **Unfinished uploads are never lost:** if a file reaches Drive but the note can't be saved, pressing **Publish** again uses the same file (no duplicate). Otherwise the uploader recovers it in **Settings → Google Drive storage → Recover unfinished uploads**.
- **Deleted folders:** if a member deletes or trashes a Chat-Dock folder in Drive, the next upload recreates it, once.
- **Subjects:**
  - Renaming a subject renames its Drive folder.
  - Archiving or restoring a subject changes nothing in Drive.
  - Deleting a subject moves its materials to General Notes and deletes no Drive files.
- **Time limits:** Google calls give up after about 30 seconds, upload transfers after at least 2 minutes (longer for big files), and a download is cut off after 60 seconds without data. Nothing can hang forever.
- **Disconnecting** removes the stored token and never deletes Drive files. The member's shared files show "unavailable" until they reconnect **the same** Google account. Files are never moved to another account.
- **Errors** show a reference code, e.g. `(ref 1A2B3C4D)`. The same code is in `docker logs chat-hub`. Logs never contain tokens, the client secret, authorization codes, file names of private notes, or file contents.
- **Owner's health page:** **Settings → Google Drive health & security log** shows 7-day upload and download counts by result, the last successful operation, members with a connection problem, and security events. It shows no file names or contents.
- **Quotas:** Google's API quotas are far above what 100–200 members use. A member's own Drive space (15 GB free) is their limit, and a full Drive gives a clear message.

## 4. First run

1. Open your https address and **create the first account**. It becomes the **admin**, so do this before sharing the link.
2. Save the recovery code it shows.
3. In Settings → Members & roles, make your news posters *News editor*.
4. Share the link. On phones, use **Install app** (Android: Chrome menu → Install app; iPhone: Safari → Share → Add to Home Screen).

## 4A. Fix the owner in the server settings (recommended)

Without this, the first account ever created becomes the owner. Pinning the owner in the server settings means nobody can get ownership from the website, not even on an empty database.

1. **Make a password token on your own PC** (only needed if the owner account doesn't exist yet). In PowerShell, in the Chat-Dock folder, run `node scripts/owner-password-hash.mjs`. Type the password twice; nothing shows while you type. It prints a token: a one-way scrypt hash, which can check the password but never reveal it.
2. **Add the settings on the server only**, never in Git or a chat. In `~/chat-hub/docker-compose.yml`, under `environment:`:
   ```yaml
   CHATDOCK_OWNER: YourOwnerName                # the owner's username: letters, numbers and _
   CHATDOCK_OWNER_PASSWORD_HASH: "<token>"     # optional: only used to create the account if it doesn't exist
   # or, to keep your CURRENT owner account and password under the new name (one time, then ignored):
   # CHATDOCK_OWNER_RENAME_FROM: Darkness
   ```
   With `CHATDOCK_OWNER_RENAME_FROM`, the current owner account is renamed: the same account, password, posts and chats. The old name is retired, so nobody can take it, and old `@mentions` lead to the new name. It refuses to run if that account isn't the current owner.
3. **Restart:** `docker compose up -d`. The log shows `Owner pinned: @<name>`.

**What it does:**
- On every start, that account becomes owner and site admin, and anyone else who was owner becomes a group admin.
- Nobody can sign up with, or rename to, the owner's name, in any upper or lower case.
- The first sign-up no longer becomes admin; it waits for approval like everyone else.
- The owner can't change their username, and no admin can change the owner's role.

**Good to know:**
- If the account already exists, its password stays the same; the token is only used to create the account. After the account exists you can delete the token line.
- To change the owner's password later, use Settings → Change password.
- If a setting is wrong (an invalid name, a broken token, or a token without a name), the server refuses to start and says why in `docker compose logs`.


Everything on the server (database and server-stored files) is in one folder. Notes saved in members' Google Drives are not in it, but they stay safe in those Drives. Also keep a copy of `TOKEN_ENC_KEY` with your backups:

- **Docker:** the `~/chat-hub/data` folder
  ```bash
  cd ~/chat-hub && tar czf ~/chat-hub-backup-$(date +%F).tgz data
  ```
- **systemd:** `tar czf ~/nn-backup-$(date +%F).tgz -C ~/notenexus-data .`

To make it automatic, add the line to `crontab -e`, for example daily at 3 am: `0 3 * * * <command>`.

## 5A. Warning: rolling back from 1.9 to 1.8 (login approval)

From 1.9, the owner must accept each new account (Settings → Login requests). Version 1.8 does not know about approval and does not check it.

**Risk:** if you roll back to a 1.8 image but keep the current data, every account that is **waiting** or **rejected** can log in and see everything a member sees. Waiting accounts may already be logged in, and their sessions work again at once. Rejected accounts can log in with their password. Anyone who signs up while 1.8 is running is let in at once.

**Precautions:**

1. Take a backup right before upgrading to 1.9 (see 5). Fix problems forward when you can, instead of rolling back.
2. Before rolling back with current data, open Settings → Login requests and check the **Pending**, **Muted** and **Rejected** tabs. If any account there must not get in, don't roll back with this data.
3. If you must roll back and keep them out, restore the backup taken before the 1.9 upgrade together with the 1.8 image. Everything written after that backup is lost.
4. When you return to 1.9, accounts created while 1.8 was running are treated as waiting and cannot enter, even if they are already logged in. On start, 1.9 adds them to Login requests → Pending, so the owner can accept or reject them there. Accounts that were rejected or still waiting before the rollback keep their old status. Anything they saw or posted while 1.8 was running stays.

## 6. Good to know

| Topic | Note |
|---|---|
| Upload size | `MAX_UPLOAD_MB` (default 50). Keep the proxy's body limit higher (the examples use 120 MB). |
| One instance only | Secret chats and "typing…" live in memory. Run one copy of the app, not several behind a load balancer. |
| Restarting | Normal posts and chats are safe. Open secret chats end, which is by design: nothing is stored. |
| Wallpapers | The server fetches wallhaven.cc and picsum.photos for the picker, so allow outgoing https. |
| Logs | `docker compose logs -f` (in `~/chat-hub`) or `journalctl -u notenexus -f` |
| Health check | `curl -s localhost:3000/api/me` returns `{"user":null}` |
| Android APK | Once it's live on https, enter the URL at https://www.pwabuilder.com to get a Play Store package. |
