#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT_DIR"

JSC_BIN="/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

if command -v node >/dev/null 2>&1; then
  node tests/run.js
elif [ -x "$JSC_BIN" ]; then
  "$JSC_BIN" -m tests/run.js
else
  echo "Error: neither node nor macOS jsc was found." >&2
  exit 1
fi
