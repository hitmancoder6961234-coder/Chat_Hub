# Deploying NoteNexus on your own Linux server

This guide takes you from a fresh Linux server (Ubuntu/Debian; other distros work the same way) to NoteNexus running on **https** with your own domain. Pick **one** path in step 2 and **one** https option in step 3.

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

## 2A. Run with Docker (recommended)

```bash
# install Docker once
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER && newgrp docker

# build + start (restarts automatically after reboots)
docker compose up -d --build
docker compose logs -f          # Ctrl+C to stop watching
curl -s localhost:3000/api/me   # should print {"user":null}
```

The database and uploads live in the Docker volume `notenexus-data`.

- **Update to a new version:** `git pull && docker compose up -d --build`
- **Stop:** `docker compose down`. This keeps the data. Never add `-v` unless you want to delete everything.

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
Description=NoteNexus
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
2. Under **Public Hostname**, add `notes.yourdomain.com` → service `http://localhost:3000`. If cloudflared itself runs in Docker on a shared `proxy` network, use `http://notenexus:3000` instead.
3. If cloudflared runs in Docker, edit `docker-compose.yml`: remove the `ports:` lines and uncomment the `networks: [proxy]` parts.

Keep the tunnel token secret. Don't commit it to git.

---

## 4. First run

1. Open your https address and **create the first account**. It becomes the **admin**, so do this before sharing the link.
2. Save the recovery code it shows.
3. In Settings → Members & roles, make your news posters *News editor*.
4. Share the link. On phones, use **Install app** (Android: Chrome menu → Install app; iPhone: Safari → Share → Add to Home Screen).

## 5. Backups (do this!)

Everything (database and uploaded files) is in one folder:

- **Docker:** the `notenexus-data` volume
  ```bash
  docker run --rm -v notenexus_notenexus-data:/d -v $PWD:/b alpine tar czf /b/nn-backup-$(date +%F).tgz -C /d .
  ```
  The volume name may be prefixed with your folder name. Check with `docker volume ls`.
- **systemd:** `tar czf ~/nn-backup-$(date +%F).tgz -C ~/notenexus-data .`

To make it automatic, add the line to `crontab -e`, for example daily at 3 am: `0 3 * * * <command>`.

## 6. Good to know

| Topic | Note |
|---|---|
| Upload size | `MAX_UPLOAD_MB` (default 50). Keep the proxy's body limit higher (the examples use 120 MB). |
| One instance only | Secret chats and "typing…" live in memory. Run one copy of the app, not several behind a load balancer. |
| Restarting | Normal posts and chats are safe. Open secret chats end, which is by design: nothing is stored. |
| Wallpapers | The server fetches wallhaven.cc and picsum.photos for the picker, so allow outgoing https. |
| Logs | `docker compose logs -f` or `journalctl -u notenexus -f` |
| Health check | `curl -s localhost:3000/api/me` returns `{"user":null}` |
| Android APK | Once it's live on https, enter the URL at https://www.pwabuilder.com to get a Play Store package. |
