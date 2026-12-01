#!/usr/bin/env bash
# The production image: built from source (the WASM compiler included), started, and checked over
# HTTP: health, the app shell, the compiler served as application/wasm, caching. Needs Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
name="compiler-ui-test-$$"
port="${COMPILER_UI_TEST_PORT:-18081}"
docker build -q -t "$name" . >/dev/null
docker run -d --rm --name "$name" -p "127.0.0.1:$port:80" "$name" >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker rmi -f "$name" >/dev/null 2>&1 || true' EXIT
base="http://127.0.0.1:$port"
for _ in $(seq 1 50); do curl -fs "$base/healthz" >/dev/null && break; sleep 0.2; done

fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fail=1; fi; }
header() { curl -s -D - -o /dev/null "$base$1" | tr -d '\r' | awk -v h="$2" 'tolower($1) == tolower(h)":" { $1 = ""; sub(/^ /, ""); print }'; }
status() { curl -s -o /dev/null -w '%{http_code}' "$base$1"; }

check "health" "ok" "$(curl -s "$base/healthz")"
check "app shell" "200" "$(status /)"
check "client-side routes fall back to the shell" "200" "$(status /some/route)"
check "compiler glue" "200" "$(status /wasm/chocopy_wasm.js)"
check "compiler binary" "200" "$(status /wasm/chocopy_wasm_bg.wasm)"
check "binary type (needed for streaming compilation)" "application/wasm" "$(header /wasm/chocopy_wasm_bg.wasm Content-Type)"
check "the compiler revalidates on every load" "no-cache" "$(header /wasm/chocopy_wasm_bg.wasm Cache-Control)"
head -c 4 <(curl -s "$base/wasm/chocopy_wasm_bg.wasm") | od -An -c | grep -q 'a   s   m' && echo "ok   binary is WebAssembly" || { echo "FAIL binary magic"; fail=1; }
immutable=$(curl -s "$base/" | grep -o '/_app/immutable/[^"]*\.js' | head -1)
[ -n "$immutable" ] && check "hashed assets are immutable" "public, max-age=31536000, immutable" "$(header "$immutable" Cache-Control)"
exit $fail
