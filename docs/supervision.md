# Supervision

Two watchers, because neither is enough alone:

| Watcher | Runs | Sees |
| --- | --- | --- |
| Uptime Kuma | On the VPS | The app of each environment, and the nightly backups |
| An external service, such as [UptimeRobot](https://uptimerobot.com/) (free plan: 50 monitors, every 5 minutes) | Elsewhere | The whole VPS going down, Uptime Kuma included |

Both use `GET /health`, which needs no sign-in and answers
`{"status": "ok", "environment": …, "version": …}`.

## External service

Create an account, then a monitor of type HTTP(S) on `https://tasks.example.com/health`,
with an alert to your email address or its phone app. One monitor, on production, is
enough: it fails when the VPS, Apache, the certificate or the app does.

## Uptime Kuma on the VPS

It needs Node.js 20.4 or later and Git, and no Docker. As root:

```sh
useradd --system --create-home --home-dir /srv/uptime-kuma --shell /usr/sbin/nologin uptime-kuma
cd /srv/uptime-kuma
runuser -u uptime-kuma -- git clone https://github.com/louislam/uptime-kuma.git app
cd app && runuser -u uptime-kuma -- env HOME=/srv/uptime-kuma npm run setup
```

`/etc/systemd/system/uptime-kuma.service`:

```ini
[Unit]
Description=Uptime Kuma
After=network-online.target
Wants=network-online.target

[Service]
User=uptime-kuma
Group=uptime-kuma
WorkingDirectory=/srv/uptime-kuma/app
Environment=NODE_ENV=production
Environment=UPTIME_KUMA_HOST=127.0.0.1
Environment=UPTIME_KUMA_PORT=3001
ExecStart=/usr/bin/env node server/server.js
Restart=always
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/srv/uptime-kuma
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

```sh
systemctl daemon-reload && systemctl enable --now uptime-kuma
```

It listens on the VPS only. Open it from your computer through SSH, then
<http://localhost:3001>, and create the administrator account at once:

```sh
ssh -L 3001:127.0.0.1:3001 <user>@<vps>
```

Monitors to create, with an email notification (the same SMTP account as the reminders):

| Monitor | Type | Settings |
| --- | --- | --- |
| Praxito | HTTP(s) | `https://tasks.example.com/health`, every 60 s, 3 retries |
| Praxito dev | HTTP(s) | The same on the dev address |
| Praxito backup | Push | Heartbeat interval 90,000 s (25 hours) |

## Backups

After each successful backup, `praxito-backup` calls `PRAXIS_BACKUP_PING_URL`. Give it the
push URL of the "Praxito backup" monitor: Uptime Kuma then raises an alert when no backup
came for 25 hours, whatever the reason (Google access revoked, timer off, disk full).

The URL is a secret. Set it with `sops deploy/secrets.prod.env`, using the local address
that the push monitor accepts, `http://127.0.0.1:3001/api/push/<token>?status=up`; it
reaches the VPS at the next deploy. Without it, nothing is called. A supervision that does
not answer never makes a backup fail.
