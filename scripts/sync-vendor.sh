#!/usr/bin/env bash
# 从 thu-info-app sparse-checkout 同步 packages/thu-info-lib 到 vendor/（只读拷贝，不手改）
set -euo pipefail

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/thu-info-community/thu-info-app.git "$TMP_DIR"

git -C "$TMP_DIR" sparse-checkout set packages/thu-info-lib

rm -rf vendor/thu-info-lib
mkdir -p vendor
cp -r "$TMP_DIR/packages/thu-info-lib" vendor/thu-info-lib

git -C "$TMP_DIR" rev-parse HEAD > vendor/thu-info-lib/.upstream-commit
echo "Synced thu-info-lib at $(cat vendor/thu-info-lib/.upstream-commit)"
