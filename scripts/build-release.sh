#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tmp_dir="$project_dir/.tmp"

rm -rf "$tmp_dir"
mkdir -p "$tmp_dir"
trap 'rm -rf "$tmp_dir"' EXIT

cd "$project_dir"
TMPDIR="$tmp_dir" TMP="$tmp_dir" npx electron-builder --linux AppImage deb
(cd release && sha256sum writefreely-studio-*.AppImage writefreely-studio-*.deb > SHA256SUMS)
