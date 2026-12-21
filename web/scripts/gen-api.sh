#!/usr/bin/env bash
# Regenerates src/api/schema.d.ts from the API's OpenAPI schema.
# Run after any change to the REST API: cd web && npm run gen:api
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
(cd "$here/../api" && PRAXIS_ENVIRONMENT=test uv run --quiet python -c \
  "import json; from praxis.main import create_app; print(json.dumps(create_app().openapi()))" > "$tmp")
# openapi-typescript is not a dev dependency: its peer range does not accept TypeScript 6 yet.
npx --yes openapi-typescript@7.13.0 "$tmp" -o "$here/src/api/schema.d.ts"
