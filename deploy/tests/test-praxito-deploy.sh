#!/usr/bin/env bash
# Exercises deploy/vps/praxito-deploy end to end, as root, with a systemctl shim:
#   sudo deploy/tests/test-praxito-deploy.sh <release-archive> <commit-sha>
# 1. first deploy succeeds; 2. redeploying another release succeeds (cleanup path);
# 3. a release with a failing migration rolls back to the previous one.
set -Eeuo pipefail
archive="$1"; sha="$2"
here="$(cd "$(dirname "$0")" && pwd)"
deploy=(env PATH="$here/shim:$PATH" bash "$here/../vps/praxito-deploy" dev)
fail() { echo "FAIL: $*" >&2; exit 1; }
health() {  # waits for the service to start, as praxito-deploy does
  curl -fsS --retry 15 --retry-delay 1 --retry-connrefused --retry-all-errors http://127.0.0.1:8082/health
}

id praxis >/dev/null 2>&1 || useradd --system --home-dir /srv/praxis --shell /usr/sbin/nologin praxis
install -d -m 700 /etc/praxis && printf 'PRAXIS_PORT=8082\nPRAXIS_BASE_URL=https://tasks-dev.example.com\n' > /etc/praxis/dev.conf
rm -rf /srv/praxis/dev
install -d -m 755 /srv/praxis /srv/praxis/dev /srv/praxis/dev/releases
install -d -m 700 -o praxis -g praxis /srv/praxis/dev/data
work="$(mktemp -d)"; trap 'rm -rf "$work"; "$here/shim/systemctl" stop praxis@dev' EXIT

# The real secrets.dev.env is encrypted for the VPS key, which CI does not have:
# use a throwaway age key and re-encrypt a test secret for it, so that the test
# also exercises decryption at deploy time (needs age and sops, as on the VPS).
rm -f /etc/praxis/age-dev.key  # age-keygen does not overwrite a key
age-keygen -o /etc/praxis/age-dev.key 2>/dev/null
chmod 600 /etc/praxis/age-dev.key
test_recipient="$(age-keygen -y /etc/praxis/age-dev.key)"
with_test_secrets() {  # with_test_secrets <release-dir>
  rm -f "$1"/secrets.*.env
  printf 'PRAXIS_TEST_SECRET=decrypted\n' \
    | (cd / && sops --encrypt --age "$test_recipient" --input-type dotenv --output-type dotenv /dev/stdin) \
    > "$1/secrets.dev.env"
}
mkdir "$work/orig" && tar -xzf "$archive" -C "$work/orig"
with_test_secrets "$work/orig/praxis-$sha"
tar -C "$work/orig" -czf "$work/praxis-$sha.tar.gz" "praxis-$sha"
archive="$work/praxis-$sha.tar.gz"

# Builds a copy of the release under another (fake) commit SHA.
fork_release() {  # fork_release <new-sha> [extra migration file]
  rm -rf "$work/x" && mkdir "$work/x"
  tar -xzf "$archive" -C "$work/x"
  mv "$work/x/praxis-$sha" "$work/x/praxis-$1"
  echo "$1" > "$work/x/praxis-$1/REVISION"
  with_test_secrets "$work/x/praxis-$1"
  [[ -z "${2:-}" ]] || cp "$2" "$work/x/praxis-$1/migrations/versions/"
  tar -C "$work/x" -czf "$work/praxis-$1.tar.gz" "praxis-$1"
}

echo "== 1. first deploy"
"${deploy[@]}" "$sha" < "$archive" || fail "first deploy exited $?"
grep -q "\"version\":\"$sha\"" <<<"$(health)" || fail "first release not serving"
grep -qx "PRAXIS_TEST_SECRET=decrypted" /run/praxis/dev.env || fail "secrets not decrypted"

echo "== 2. second deploy (with cleanup)"
sha2="$(printf '2%.0s' {1..40})"
fork_release "$sha2"
"${deploy[@]}" "$sha2" < "$work/praxis-$sha2.tar.gz" || fail "second deploy exited $?"
grep -q "\"version\":\"$sha2\"" <<<"$(health)" || fail "second release not serving"

echo "== 3. failing migration rolls back"
# The broken migration must follow the current head, or Alembic would refuse the
# release for having two heads instead of running (and failing) the migration.
head="$(python3 -I - "$here/../../api/migrations/versions" <<'PY'
import ast, pathlib, sys
revisions, parents = set(), set()
for path in pathlib.Path(sys.argv[1]).glob("*.py"):
    for node in ast.parse(path.read_text()).body:
        if isinstance(node, ast.AnnAssign | ast.Assign) and node.value is not None:
            target = node.target if isinstance(node, ast.AnnAssign) else node.targets[0]
            name = getattr(target, "id", "")
            if name in ("revision", "down_revision"):
                value = ast.literal_eval(node.value)
                (revisions if name == "revision" else parents).add(value)
heads = revisions - parents
assert len(heads) == 1, heads
print(heads.pop())
PY
)"
db_revision() {
  python3 -I -c 'import sqlite3, sys; print(sqlite3.connect(sys.argv[1]).execute("SELECT version_num FROM alembic_version").fetchone()[0])' \
    /srv/praxis/dev/data/praxis.db
}
[[ "$(db_revision)" == "$head" ]] || fail "database not migrated to $head"
cat > "$work/9999_broken.py" <<PY
revision = "9999_broken"
down_revision = "$head"
branch_labels = None
depends_on = None


def upgrade() -> None:
    raise RuntimeError("broken migration (expected by the test)")


def downgrade() -> None:
    pass
PY
sha3="$(printf '3%.0s' {1..40})"
fork_release "$sha3" "$work/9999_broken.py"
if "${deploy[@]}" "$sha3" < "$work/praxis-$sha3.tar.gz"; then fail "broken deploy succeeded"; fi
grep -q "\"version\":\"$sha2\"" <<<"$(health)" || fail "previous release not restored"
[[ "$(readlink -f /srv/praxis/dev/current)" == "/srv/praxis/dev/releases/$sha2" ]] \
  || fail "current does not point to the previous release"
[[ "$(db_revision)" == "$head" ]] || fail "database not restored to $head"

echo "OK: praxito-deploy deploys, redeploys and rolls back"
