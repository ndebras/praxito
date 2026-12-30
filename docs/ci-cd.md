# CI/CD

Spec: section 15 of the specification (DEV-01 to DEV-08, SEC-01 to SEC-06).
Decision of 2026-12-21: **no Docker for now** (image builds were too slow). Each
environment runs as a systemd service with its own Python venv, behind Apache.

## Pipeline

| Trigger | Workflow | What happens |
| --- | --- | --- |
| Pull request | `ci.yml` | ruff and mypy (the API and `cli/`), pytest (coverage ≥ 90 %), ESLint, tsc, Vitest, pip-audit, npm audit, gitleaks, Playwright against the API serving the built web app, `praxito-deploy` test (deploy, redeploy, rollback) |
| `@claude` by the owner | `claude.yml` | Claude answers or works on the issue / PR |
| Merge into `main` | `deploy-dev.yml` | CI again, release archive built **once** (`praxis-<sha>.tar.gz`, kept 90 days as a workflow artifact), deployed to dev |
| Tag `vX.Y.Z` pushed by the owner | `deploy-prod.yml` | Checks the tag author, that the commit is on `main` and that `web/package.json` has the version of the tag, fetches the same archive (no rebuild), deploys it to production |
| GitHub release published | `release-skills.yml` | Attaches a ZIP of each [Claude skill](skills.md) to the release |
| Weekly | Dependabot | uv, npm and GitHub Actions updates, through the same CI |

The release archive (`deploy/build-release.sh`) holds the app wheel and the wheels of
every dependency (pinned with hashes), the Alembic migrations, the built web app and the
SOPS-encrypted secrets: the VPS installs it offline.

### Production approval

The approval is the tag: `deploy-prod.yml` fails unless the repository owner
pushed it. A commit can go to production for 90 days after its merge (artifact retention).
The app shows the version of `web/package.json` at the bottom of the settings. The archive is
built before the tag, so set the new version there first (`npm version --no-git-tag-version
1.2.3` in `web/`, in a pull request): the workflow refuses a tag that differs.
To release:

```sh
git switch main && git pull
git tag -a v1.0.0 -m "v1.0.0" && git push origin v1.0.0
```

## Runtime on the VPS

| | dev | prod |
| --- | --- | --- |
| systemd unit | `praxis@dev` | `praxis@prod` |
| Local port (Apache → uvicorn) | 127.0.0.1:8082 | 127.0.0.1:8081 |
| Code | `/srv/praxis/dev/current` → `releases/<sha>` | `/srv/praxis/prod/current` → `releases/<sha>` |
| Data (SQLite) | `/srv/praxis/dev/data` | `/srv/praxis/prod/data` |
| age key | `/etc/praxis/age-dev.key` | `/etc/praxis/age-prod.key` |
| SSH key / GitHub environment secret | `DEPLOY_SSH_KEY_DEV` in `dev` | `DEPLOY_SSH_KEY_PROD` in `production` |

The app runs as the `praxis` system user, with a hardened unit (`deploy/vps/praxis@.service`:
read-only system, writes only to its data directory). The API also serves the built web app.
Logs: `journalctl -u praxis@dev`. A restart gives open connections 5 seconds to close
(`--timeout-graceful-shutdown`) and systemd kills the process after 15 seconds
(`TimeoutStopSec`), so a client that keeps a connection open cannot delay a deploy.
The unit is installed by `bootstrap.sh`: after changing it, copy it again to
`/etc/systemd/system/` and run `systemctl daemon-reload`.

## Deployment

The runner connects as `deploy@VPS` with a key bound to one environment and sends the
archive on stdin. The key's `command=` option (`/usr/local/sbin/praxito-deploy-ssh <env>`)
only accepts `deploy <commit-sha>`, so a stolen key gives no shell (SEC-01).

`/usr/local/sbin/praxito-deploy <env> <sha>` (DEV-04):

1. unpacks the archive into `releases/<sha>` and checks its `REVISION`;
2. builds the release's venv offline from its wheels (`--require-hashes`);
3. decrypts `secrets.<env>.env` with `/etc/praxis/age-<env>.key` into `/run/praxis/<env>.env`
   (tmpfs, root only, read by systemd);
4. backs up the SQLite database to `/srv/praxis/<env>/backups/` (kept 30 days);
5. runs `alembic upgrade head`, points `current` to the release, restarts `praxis@<env>`;
6. checks that `/health` reports the new commit (a check of the MCP endpoint is still
   to be added);
7. on failure, restores the backup and restarts the previous release.

Manual rollback, on the VPS: `sudo praxito-deploy prod <previous-sha> < /dev/null`
(the last 5 releases stay on disk; restore a backup from `backups/` if a migration must
be undone). Nightly backups to Google Drive and `praxito-restore`: [backups.md](backups.md).

## One-time setup

### VPS (as root)

```sh
git clone https://github.com/<you>/praxito /tmp/praxis   # your fork
sudo bash /tmp/praxis/deploy/vps/bootstrap.sh
```

Idempotent. It installs `age`, `sops` and `python3-venv`, the deploy scripts, the sudo rule
and the systemd unit, creates the `praxis` and `deploy` accounts, the directories, the
configuration files `/etc/praxis/{dev,prod}.conf` (port only), one age key per environment and one SSH deploy key
per environment. It prints `VPS_HOST`, `VPS_SSH_PORT`, `VPS_KNOWN_HOSTS` and the age public
keys. The SSH private keys are never printed: they go to
`/root/praxis-bootstrap/DEPLOY_SSH_KEY_{DEV,PROD}` (root only); copy them into GitHub, then
delete the files. To rotate them, run
`sed -i '/praxito-deploy-ssh /d' /home/deploy/.ssh/authorized_keys` and the script again.
On a VPS set up before V1.5, the script also moves the `praxis-deploy`, `praxis-deploy-ssh`
and `praxis-restore` commands to their `praxito-` names: scripts, sudo rule, and the forced
command of the SSH keys already installed (the keys do not change). Until it is run, the old
commands keep working.
If `sshd` uses `AllowUsers` or `AllowGroups`, add `deploy`.

Then add the public URL of each environment to its configuration file; the app refuses to
start without it:

```sh
echo 'PRAXIS_BASE_URL=https://tasks.example.com' >> /etc/praxis/prod.conf
echo 'PRAXIS_BASE_URL=https://tasks-dev.example.com' >> /etc/praxis/dev.conf
# GitHub user ids that may sign in (https://api.github.com/users/<login> gives yours)
echo 'PRAXIS_ALLOWED_GITHUB_IDS=[1234567]' | tee -a /etc/praxis/prod.conf >> /etc/praxis/dev.conf
```

Apache: copy `deploy/apache/praxis.conf.example` into `/etc/apache2/sites-available/`,
`a2enmod proxy proxy_http headers ssl rewrite`, `a2ensite`, then
`certbot --apache -d tasks.example.com -d tasks-dev.example.com`.

### GitHub (repository settings)

- Install the Claude GitHub App on the repository.
- Environments: `dev` (deployment branch `main`) and `production` (tags `v*`).
- Environment secrets: `DEPLOY_SSH_KEY_DEV` in `dev` and `DEPLOY_SSH_KEY_PROD` in
  `production` (files written by `bootstrap.sh` in `/root/praxis-bootstrap/`). Do not
  create them as repository secrets: any workflow of the repository could read them.
- Repository secrets: `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`), `VPS_HOST` and
  `VPS_KNOWN_HOSTS` (printed by `bootstrap.sh`). These two are secrets, not variables,
  because GitHub masks only secrets in the logs, which are public here. For the same
  reason the workflows do not set the URL of the environments.
- Variable: `VPS_SSH_PORT`, only if it is not 22 (it shows in the logs).
- Dependabot alerts and security updates: on.

### Public repository: outside contributions

The repository is public under the MIT license. Anyone can fork it and open a pull
request; only the owner can push, merge, tag and deploy.

- Workflows triggered by a pull request from a fork get a read-only `GITHUB_TOKEN` and
  **no secrets** (deploy keys, Claude token). No workflow uses `pull_request_target`.
- Settings → Actions → General → "Approval for running fork pull request workflows from
  contributors": **Require approval for all external contributors**. Nothing runs on a
  fork's pull request until the owner approves the run.
- No self-hosted runner: CI runs on GitHub-hosted runners, free for public repositories.
- `claude.yml` only reacts to the owner's comments (`author_association == 'OWNER'`).
  There is no automatic Claude review of pull requests.
- Ruleset on `main` (Settings → Rules): pull request required, status checks of `ci.yml`
  required, no force push, no deletion. No required approval, since the owner cannot
  approve their own pull requests.
- Deploy keys: secrets of the `dev` and `production` environments, so that only a run on
  `main` or on a `v*` tag can read them.
- Commits: in GitHub settings → Emails, "Keep my email addresses private", so that
  merges are signed with the `noreply` address.

### Workstation

```sh
pipx install pre-commit && pre-commit install   # gitleaks + ruff before each commit
```
