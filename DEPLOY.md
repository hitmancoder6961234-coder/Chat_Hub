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

When this is on, every member's note files (My Notes, General Notes, Academic Materials) are saved in **their own Google Drive**, in a `Chat-Dock` folder, instead of on the server. Chat attachments, avatars and wallpapers always stay on the server. Until it is turned on, notes use server storage, and members can move those files to their Drive later (**Settings → Google Drive storage → Move my notes files to my Drive**).

It uses the same OAuth client as 3D.

1. In the Google Cloud project: **APIs & Services → Library → Google Drive API → Enable**.
2. **OAuth consent screen → Data access (Scopes) → Add or remove scopes**: add `.../auth/drive.file` (plus `openid` and `email`). `drive.file` is a *non-sensitive* scope: Chat-Dock can only see files it created itself, never the rest of a member's Drive.
3. **Credentials → your OAuth client → Authorized redirect URIs**: add `https://chat-hub.opscloud.eu.cc/auth/drive/callback` (keep the `/auth/google/callback` one).
4. **Branding**: set the app home page `https://chat-hub.opscloud.eu.cc/` and privacy policy `https://chat-hub.opscloud.eu.cc/privacy.html` (the page ships with the app).
5. **Audience → Publish app** (status *In production*). While the app is in *Testing*, Google allows at most **100 listed test users**, and their access **expires after 7 days** (then members must reconnect). Apps that use only non-sensitive scopes like `drive.file` need only Google's basic (brand) verification, and members do not see the "unverified app" warning.
6. On the server only, in `~/chat-hub/docker-compose.yml`, set `TOKEN_ENC_KEY` to a long random value, for example from `openssl rand -base64 48`. Then run `docker compose up -d`.
   - The key encrypts the members' Google tokens. **Keep it with your backups.** If it is lost or changed, every member has to reconnect Google Drive (their files are not lost).
   - Never commit it.
7. Check: Settings → **Google Drive storage** shows *Not connected* with a **Connect Google Drive** button. The first note upload asks for permission in a pop-up, then continues by itself.

Limits to know:

- Downloads are streamed through the server with the uploader's permission, so members don't need Google to open shared files. This uses server bandwidth, but not disk.
- If an uploader disconnects Drive, deletes a file in Drive, or Google removes access, that file shows a clear "unavailable" message until they reconnect or upload it again.
- Google API quotas are far above what 100–200 members use. A member's own Drive space (15 GB free) is their limit; a full Drive gives a clear message.
- Owners and admins can see connection health and security events in **Settings → Google Drive health & security log**.

## 4. First run

1. Open your https address and **create the first account**. It becomes the **admin**, so do this before sharing the link.
2. Save the recovery code it shows.
3. In Settings → Members & roles, make your news posters *News editor*.
4. Share the link. On phones, use **Install app** (Android: Chrome menu → Install app; iPhone: Safari → Share → Add to Home Screen).

## 5. Backups (do this!)

Everything on the server (database and server-stored files) is in one folder. Notes saved in members' Google Drives are not in it, but they stay safe in those Drives. Also keep a copy of `TOKEN_ENC_KEY` with your backups:

- **Docker:** the `~/chat-hub/data` folder
  ```bash
  cd ~/chat-hub && tar czf ~/chat-hub-backup-$(date +%F).tgz data
  ```
- **systemd:** `tar czf ~/nn-backup-$(date +%F).tgz -C ~/notenexus-data .`

To make it automatic, add the line to `crontab -e`, for example daily at 3 am: `0 3 * * * <command>`.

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
