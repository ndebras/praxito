# Backups

Each environment's SQLite database and the files attached to comments are copied every
night to the owner's Google Drive.
No rclone and **10 days** of retention. Backups are not encrypted by Praxito: anyone with
access to the Drive folder can read them.

| | |
| --- | --- |
| What | Consistent online copy (SQLite backup API, safe while the app runs), checked with `PRAGMA integrity_check`, gzip-compressed |
| Attached files | Every file of `/srv/praxis/<env>/data/attachments/`, in a second archive of the same date, complete every night. None is sent while there is no file |
| Where | Google Drive of the owner's account: `Praxis backups/prod/` and `Praxis backups/dev/` at the root |
| Name | `praxis-<env>-YYYYMMDDTHHMMSSZ.db.gz` and `praxis-<env>-YYYYMMDDTHHMMSSZ.files.tar` (UTC) |
| When | Daily at 03:30 Europe/Brussels (+ up to 15 min), timer `praxis-backup@<env>.timer`; a run missed while the VPS was off happens at boot |
| Retention | Backups older than 10 days are deleted after each upload; the newest backup and the newest archive of files are always kept |
| Check | The MD5 returned by Drive must match the uploaded file |

Code: `api/src/praxis/backup/` (Drive v3 over `httpx`, no Google library). Settings:
`PRAXIS_BACKUP_DRIVE_FOLDER` (default `Praxis backups`), `PRAXIS_BACKUP_RETENTION_DAYS`
(default 10).

Independently, `praxito-deploy` still copies the database to `/srv/praxis/<env>/backups/`
on the VPS before each migration (kept 30 days): see [ci-cd.md](ci-cd.md).

## Google access

- Your own Google Cloud project, with the Google Drive API enabled.
- OAuth consent screen: external, **in production** (in "Testing", Google revokes refresh
  tokens after 7 days), one non-sensitive scope, `drive.file`, so no Google verification.
  Praxito only sees the folders and files it created. Home, privacy and terms pages:
  `https://tasks.example.com`, `/privacy`, `/terms` (served by `praxis.legal`).
- OAuth client **Praxis backups**, type "Desktop app".
- Runtime secrets, same values in dev and prod: `PRAXIS_GDRIVE_CLIENT_ID`,
  `PRAXIS_GDRIVE_CLIENT_SECRET`, `PRAXIS_GDRIVE_REFRESH_TOKEN`.

### Getting or renewing the refresh token

On a computer with a browser (Python 3.10+, no dependency), with the client's JSON file
downloaded from the Google Cloud console:

```sh
python3 deploy/google-drive-authorize.py ~/Downloads/client_secret_XXXX.json
```

Sign in with the Google account that receives the backups and allow access (Google may warn that the app is not
verified: "Advanced", then "Go to Praxis"). Put the three printed lines in
`sops deploy/secrets.dev.env` and `sops deploy/secrets.prod.env`; they reach the VPS at
the next deploy. Revoke access at <https://myaccount.google.com/connections>.

## Operations (on the VPS, as root)

```sh
systemctl list-timers 'praxis-backup@*'      # next and last runs
systemctl start praxis-backup@prod            # back up now
journalctl -u praxis-backup@prod -n 20        # result of the last runs
praxito-restore prod list                      # backups in Drive, newest first
```

A failed backup leaves the unit in the `failed` state (`systemctl --failed`). To be told
about it, set `PRAXIS_BACKUP_PING_URL`: see [supervision.md](supervision.md).

The backup units read the runtime secrets from `/run/praxis/<env>.env`, written by each
deploy. `/run` is emptied at reboot, like for `praxis@<env>`: after a reboot, backups fail
until the next deploy of the environment.

## Restoring

```sh
praxito-restore prod                                   # the newest backup
praxito-restore prod praxis-prod-20261221T023012Z.db.gz  # a given one
```

`praxito-restore` downloads the backup as `praxis` and checks it, puts back the attached
files of that backup that are missing on the VPS (a file never changes, so those present are
left alone), stops `praxis@<env>`,
keeps the current database in `/srv/praxis/<env>/backups/…-before-restore.db`, puts the
backup in place, runs the migrations (a backup taken before a newer release is brought up
to date), restarts the service and checks `/health`. Changes made after the backup are
lost.

To look into a backup without restoring it, on any machine: download it from Drive, then
`gunzip praxis-prod-….db.gz && sqlite3 praxis-prod-….db`.

To put back only the attached files, without touching the database, run
`praxito-backup fetch-files praxis-prod-….db.gz` with the environment of the service, as
`praxito-restore` does.

## Installing on the VPS

`deploy/vps/bootstrap.sh` installs `praxis-backup@.service`, `praxis-backup@.timer` and
`/usr/local/sbin/praxito-restore`, and enables the timers of dev and prod. On the existing
VPS, once, as root, from an up-to-date clone:

```sh
install -m 644 deploy/vps/praxis-backup@.service deploy/vps/praxis-backup@.timer /etc/systemd/system/
install -m 755 deploy/vps/praxito-restore /usr/local/sbin/praxito-restore
systemctl daemon-reload
systemctl enable --now praxis-backup@prod.timer praxis-backup@dev.timer
```

The command was named `praxis-backup` before V1.5. Releases still answer to that name, for a
VPS whose unit was not updated, and the unit and `praxito-restore` fall back to it for an
older release. The systemd units keep their `praxis-backup@` name.

`praxito-restore` was named `praxis-restore` before V1.5, and changed in V1.2 to put back the
attached files. Where the old one is installed, run the second `install` line, then
`rm /usr/local/sbin/praxis-restore`. The backup itself needs nothing: it comes with the
release.
