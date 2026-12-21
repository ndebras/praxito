#!/usr/bin/env bash
# Builds the release archive of one commit, once, in CI (DEV-02):
#   deploy/build-release.sh <commit-sha> <output-dir>
# -> <output-dir>/praxis-<sha>.tar.gz, self-contained for an offline install
#    on the VPS (Ubuntu 24.04, Python 3.12, x86_64): Python wheels of the app
#    and of every dependency, Alembic migrations, the built web app and the
#    SOPS-encrypted secrets.
set -Eeuo pipefail

sha="${1:?commit sha}"; out="${2:?output dir}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "invalid commit SHA" >&2; exit 1; }
root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
rel="$work/praxis-$sha"
mkdir -p "$rel/wheels"

echo "== api"
(
  cd "$root/api"
  uv build --wheel --out-dir "$rel/wheels"
  uv export --frozen --no-dev --no-emit-project --format requirements.txt -o "$rel/requirements.txt"
  uv run --no-project --with pip python -m pip download --quiet --dest "$rel/wheels" \
    --requirement "$rel/requirements.txt" \
    --only-binary=:all: --implementation cp --python-version 3.12 \
    --platform manylinux_2_39_x86_64 --platform manylinux_2_28_x86_64 \
    --platform manylinux_2_17_x86_64 --platform manylinux2014_x86_64
  cp -R alembic.ini migrations "$rel/"
)

echo "== web"
(
  cd "$root/web"
  npm ci --no-audit --no-fund
  npm run build
  cp -R dist "$rel/web"
)

echo "== secrets (encrypted)"
for env in dev prod; do
  [[ ! -f "$root/deploy/secrets.$env.env" ]] || cp "$root/deploy/secrets.$env.env" "$rel/"
done

echo "$sha" > "$rel/REVISION"
tar -C "$work" -czf "$out/praxis-$sha.tar.gz" "praxis-$sha"
ls -lh "$out/praxis-$sha.tar.gz"
