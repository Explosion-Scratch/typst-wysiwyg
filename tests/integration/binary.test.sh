#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BINARY="$ROOT/bin/typst-wysiwyg"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/typst-wysiwyg-test.XXXXXX")"
PID=""
CURL_PID=""

cleanup() {
  if [[ -n "$CURL_PID" ]]; then kill "$CURL_PID" 2>/dev/null || true; fi
  if [[ -n "$PID" ]]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

[[ -x "$BINARY" ]] || { echo "Missing $BINARY; run make build first." >&2; exit 1; }

mkdir -p "$TMP/project/chapters" "$TMP/cache"
printf '= Integration\n' > "$TMP/project/main.typ"
printf '= Chapter\n' > "$TMP/project/chapters/part.typ"
cp "$BINARY" "$TMP/typst-wysiwyg"

(
  cd "$TMP"
  ./typst-wysiwyg --no-open --package-cache-dir "$TMP/cache" "$TMP/project" >"$TMP/server.log" 2>&1
) &
PID=$!

for _ in $(seq 1 100); do
  if grep -q '^Open: ' "$TMP/server.log" 2>/dev/null; then break; fi
  sleep 0.05
done

OPEN_URL="$(sed -n 's/^Open: //p' "$TMP/server.log" | head -n1)"
TOKEN="$(printf '%s' "$OPEN_URL" | sed -n 's/.*[?&]token=\([^&]*\).*/\1/p')"
BASE_URL="${OPEN_URL%%/\?token=*}"
[[ -n "$OPEN_URL" && -n "$TOKEN" && -n "$BASE_URL" ]]

for _ in $(seq 1 100); do
  if curl -fsS "$BASE_URL/healthz" >/dev/null 2>&1; then break; fi
  sleep 0.05
done

[[ "$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/api/workspace")" == "401" ]]
curl -fsS -c "$TMP/cookies.txt" -o /dev/null -D "$TMP/root.headers" "$OPEN_URL"
grep -q '^HTTP/1.1 302' "$TMP/root.headers"
grep -q 'typst_wysiwyg_session' "$TMP/cookies.txt"

curl -fsS -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/workspace" > "$TMP/workspace.json"
python3 - "$TMP/workspace.json" <<'PY'
import json, sys
snapshot = json.load(open(sys.argv[1]))
assert snapshot["activeFile"] == "main.typ", snapshot
assert [item["path"] for item in snapshot["files"]] == ["chapters/part.typ", "main.typ"], snapshot
assert snapshot["directories"] == ["chapters"], snapshot
PY

curl -fsS -H "Authorization: Bearer $TOKEN" -D "$TMP/file.headers" \
  "$BASE_URL/api/file?path=main.typ" -o "$TMP/main.typ"
ETAG="$(sed -n 's/^ETag: //p' "$TMP/file.headers" | tr -d '\r')"
[[ "$(cat "$TMP/main.typ")" == "= Integration" ]]

printf '= Updated\n' | curl -fsS -X PUT \
  -H "Authorization: Bearer $TOKEN" -H "If-Match: $ETAG" --data-binary @- \
  "$BASE_URL/api/file?path=main.typ" > "$TMP/write.json"
[[ "$(cat "$TMP/project/main.typ")" == "= Updated" ]]
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" \
  "$BASE_URL/api/file?path=../escape.typ")" == "400" ]]
[[ "$(curl -sS -o /dev/null -w '%{http_code}' -b "$TMP/cookies.txt" \
  "$BASE_URL/fonts/LinLibertine_R.ttf")" == "200" ]]

curl -Ns -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/events" > "$TMP/events.txt" 2>/dev/null &
CURL_PID=$!
sleep 0.2
printf '= External\n' > "$TMP/project/main.typ"
sleep 1
kill "$CURL_PID" 2>/dev/null || true
wait "$CURL_PID" 2>/dev/null || true
CURL_PID=""
grep -q 'event: workspace' "$TMP/events.txt"
[[ "$(cat "$TMP/project/main.typ")" == "= External" ]]

echo "Binary integration checks passed."
