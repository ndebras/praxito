#!/usr/bin/env bash
# One-time (idempotent) setup of the VPS for Praxis deployments.
# Run as root on the VPS, from a copy of deploy/vps:
#   scp -r deploy/vps root@VPS:/tmp/praxis-vps && ssh root@VPS bash /tmp/praxis-vps/bootstrap.sh
# Public values for GitHub are printed with their exact names. The SSH deploy
# private keys are never printed: they go to /root/praxis-bootstrap/ (root only).
# To rotate them: sed -i '/praxito-deploy-ssh /d' /home/deploy/.ssh/authorized_keys
# then run this script again.
set -Eeuo pipefail
umask 077

readonly SOPS_VERSION=3.13.0
HERE="$(cd "$(dirname "$0")" && pwd)"
readonly HERE
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

echo "== packages"
# A broken third-party APT source must not stop the setup.
apt-get update -qq || echo "  warning: apt-get update reported errors (see above), continuing"
apt-get install -y -qq age curl python3-venv >/dev/null
if ! grep -q "$SOPS_VERSION" <<<"$(sops --version 2>/dev/null || true)"; then
  tmp="$(mktemp -d)"
  base="https://github.com/getsops/sops/releases/download/v$SOPS_VERSION"
  curl -fsSLo "$tmp/sops-v$SOPS_VERSION.linux.amd64" "$base/sops-v$SOPS_VERSION.linux.amd64"
  curl -fsSLo "$tmp/checksums.txt" "$base/sops-v$SOPS_VERSION.checksums.txt"
  (cd "$tmp" && grep " sops-v$SOPS_VERSION.linux.amd64\$" checksums.txt | sha256sum -c -)
  install -m 755 "$tmp/sops-v$SOPS_VERSION.linux.amd64" /usr/local/bin/sops
  rm -rf "$tmp"
fi
python3 -c "import sys; assert sys.version_info[:2] == (3, 12), sys.version"

echo "== deploy scripts"
install -m 755 -o root -g root "$HERE/praxito-deploy" /usr/local/sbin/praxito-deploy
install -m 755 -o root -g root "$HERE/praxito-deploy-ssh" /usr/local/sbin/praxito-deploy-ssh
install -m 755 -o root -g root "$HERE/praxito-restore" /usr/local/sbin/praxito-restore
cat > /etc/sudoers.d/praxito-deploy <<'SUDOERS'
deploy ALL=(root) NOPASSWD: /usr/local/sbin/praxito-deploy
SUDOERS
chmod 440 /etc/sudoers.d/praxito-deploy
visudo -cq

echo "== praxis service account and systemd units"
id praxis >/dev/null 2>&1 || useradd --system --home-dir /srv/praxis --shell /usr/sbin/nologin praxis
install -m 644 -o root -g root "$HERE/praxis@.service" /etc/systemd/system/praxis@.service
install -m 644 -o root -g root "$HERE/praxis-backup@.service" /etc/systemd/system/praxis-backup@.service
install -m 644 -o root -g root "$HERE/praxis-backup@.timer" /etc/systemd/system/praxis-backup@.timer
systemctl daemon-reload

echo "== deploy account (no password, no shell access: forced command only)"
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/sh deploy
passwd -l deploy >/dev/null
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
touch /home/deploy/.ssh/authorized_keys
# Names before V1.5: the installed keys follow, then the old commands go. In this order,
# a deploy works at any moment.
sed -i 's#/usr/local/sbin/praxis-deploy-ssh #/usr/local/sbin/praxito-deploy-ssh #' \
  /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
rm -f /usr/local/sbin/praxis-deploy /usr/local/sbin/praxis-deploy-ssh \
  /usr/local/sbin/praxis-restore /etc/sudoers.d/praxis-deploy

echo "== directories"
install -d -m 700 /etc/praxis
install -d -m 755 /srv/praxis
declare -A ports=([prod]=8081 [dev]=8082)
for env in dev prod; do
  install -d -m 755 "/srv/praxis/$env" "/srv/praxis/$env/releases"
  install -d -m 700 "/srv/praxis/$env/backups"
  install -d -m 700 -o praxis -g praxis "/srv/praxis/$env/data"
  [[ -f "/etc/praxis/$env.conf" ]] || echo "PRAXIS_PORT=${ports[$env]}" > "/etc/praxis/$env.conf"
  chmod 644 "/etc/praxis/$env.conf"
  systemctl enable "praxis@$env" >/dev/null 2>&1   # starts with the first deploy
  systemctl enable --now "praxis-backup@$env.timer" >/dev/null 2>&1   # daily, docs/backups.md
done

echo "== age keys (one per environment)"
for env in dev prod; do
  key="/etc/praxis/age-$env.key"
  [[ -f "$key" ]] || age-keygen -o "$key" 2>/dev/null
  chmod 600 "$key"
  echo "  $env public key: $(age-keygen -y "$key")"
done
echo "  -> put these public keys in .sops.yaml, and save a copy of the two"
echo "     /etc/praxis/age-*.key files in your password manager."

echo "== SSH deploy keys"
for env in dev prod; do
  if grep -q "praxito-deploy-ssh $env\"" /home/deploy/.ssh/authorized_keys; then
    echo "  $env: key already installed (delete its line in authorized_keys to rotate)"
    continue
  fi
  tmp="$(mktemp -d)"
  ssh-keygen -q -t ed25519 -N "" -C "github-actions-praxis-$env" -f "$tmp/id"
  printf 'command="/usr/local/sbin/praxito-deploy-ssh %s",restrict %s\n' \
    "$env" "$(cat "$tmp/id.pub")" >> /home/deploy/.ssh/authorized_keys
  secret="DEPLOY_SSH_KEY_$(tr '[:lower:]' '[:upper:]' <<<"$env")"
  # Never printed (terminal output gets copied into chats and logs): root-only file.
  install -d -m 700 /root/praxis-bootstrap
  install -m 600 "$tmp/id" "/root/praxis-bootstrap/$secret"
  echo "  $env: private key written to /root/praxis-bootstrap/$secret"
  echo "       -> copy it into the GitHub secret $secret, then delete the file"
  rm -rf "$tmp"
done

echo "== GitHub (Settings > Secrets and variables > Actions): VPS_HOST and VPS_KNOWN_HOSTS"
echo "   are secrets, so that public logs mask them; VPS_SSH_PORT is a variable, only if not 22"
port="$( (sshd -T 2>/dev/null || true) | awk '/^port /{print $2; exit}')"
port="${port:-22}"
host="${PRAXIS_VPS_HOST:-$(curl -4 -fsS --max-time 5 https://ifconfig.me 2>/dev/null || hostname -f)}"
known_host="$host"
[[ "$port" == 22 ]] || known_host="[$host]:$port"
echo "  VPS_HOST        = $host"
echo "  VPS_SSH_PORT    = $port"
host_key="$(awk '{print $1, $2}' /etc/ssh/ssh_host_ed25519_key.pub)"
echo "  VPS_KNOWN_HOSTS = $known_host $host_key"
echo "  (set PRAXIS_VPS_HOST=... before running to use a host name instead of the public IP)"
echo
echo "Done. Apache: see deploy/apache/praxis.conf.example."
