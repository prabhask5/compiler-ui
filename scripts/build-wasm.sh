#!/usr/bin/env bash
# Build the compiler for the browser: wasm/ (which wraps typed-python-compiler/chocopy) compiled
# to wasm32 and bound with wasm-bindgen into static/wasm/, where the app fetches it at run time.
# Used by the Dockerfile, CI and local development. Needs rustup and cargo.
set -euo pipefail
cd "$(dirname "$0")/.."

# wasm-bindgen's CLI must be exactly the version of the wasm-bindgen crate in wasm/Cargo.lock.
version=$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/[^0-9.]/, ""); print; exit }' wasm/Cargo.lock)
[ -n "$version" ] || { echo "build-wasm: no wasm-bindgen in wasm/Cargo.lock" >&2; exit 1; }

rustup target add wasm32-unknown-unknown >/dev/null
if [ "$(wasm-bindgen --version 2>/dev/null | awk '{print $2}')" != "$version" ]; then
  echo "build-wasm: installing wasm-bindgen-cli $version"
  cargo install wasm-bindgen-cli --version "$version" --locked --quiet
fi

cargo build --manifest-path wasm/Cargo.toml --release --locked --target wasm32-unknown-unknown
rm -rf static/wasm
wasm-bindgen --target web --out-dir static/wasm --no-typescript \
  wasm/target/wasm32-unknown-unknown/release/chocopy_wasm.wasm
ls -l static/wasm
