#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE_DIR="$ROOT_DIR/.tooling/node/node-v24.14.1-darwin-arm64/bin"

export PATH="$NODE_DIR:$PATH"
exec node "$@"
