#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Check for wasm-pack
if ! command -v wasm-pack &> /dev/null; then
  echo "wasm-pack not found — installing via cargo..."
  cargo install wasm-pack
fi

wasm-pack build --target nodejs --out-dir pkg --release
