#!/usr/bin/env bash
# Builds android/app/src/main/assets/{st.zip,runtime.zip} and the node binary in jniLibs.
# Usage: scripts/prepare_st.sh   (needs: git, node>=20, npm, python3, zip)
set -euo pipefail

ST_VERSION="${ST_VERSION:-1.19.0}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build"
ST="$BUILD/st"
ASSETS="$ROOT/android/app/src/main/assets"
ABI="${ABI:-arm64-v8a}"
case "$ABI" in arm64-v8a) TERMUX_ARCH=aarch64;; x86_64) TERMUX_ARCH=x86_64;; *) echo "bad ABI $ABI"; exit 1;; esac
export TERMUX_ARCH
JNI="$ROOT/android/app/src/main/jniLibs/$ABI"

mkdir -p "$BUILD" "$ASSETS" "$JNI"

if [ "${SKIP_ST:-0}" != "1" ]; then
echo "== Fetching SillyTavern $ST_VERSION"
rm -rf "$ST"
git clone --depth 1 --branch "$ST_VERSION" https://github.com/SillyTavern/SillyTavern.git "$ST"
rm -rf "$ST/.git" "$ST/.github"

echo "== Patching SillyTavern for Android"
node "$ROOT/scripts/patch_st.mjs" "$ST"

echo "== Adding mobile UI"
rm -rf "$ST/public/mobile"
cp -r "$ROOT/mobile-ui" "$ST/public/mobile"

echo "== Installing dependencies"
(cd "$ST" && npm ci --omit=dev --no-audit --no-fund)

echo "== Pre-building frontend libraries"
(cd "$ST" && GIT_CEILING_DIRECTORIES="$BUILD" ST_PREBUILT_LIB=1 node docker/build-lib.js)
find "$ST/dist/_webpack" -maxdepth 2 -name cache -type d -exec rm -rf {} + || true
test -n "$(find "$ST/dist/_webpack" -name lib.js)" || { echo "lib.js was not built"; exit 1; }

echo "== Pruning"
(cd "$ST" && find node_modules \( -name '*.map' -o -name '*.md' -o -name '*.markdown' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name 'CHANGELOG*' -o -name '.eslintrc*' \) -type f -delete)
(cd "$ST" && find node_modules -type d \( -name test -o -name tests -o -name __tests__ -o -name docs -o -name example -o -name examples -o -name .github \) -prune -exec rm -rf {} +)
rm -rf "$ST/tests" "$ST/colab" "$ST/docker" "$ST/backups" "$ST/data"
# Desktop-only launchers.
rm -f "$ST"/*.bat "$ST"/*.cmd

echo "== Zipping SillyTavern"
rm -f "$ASSETS/st.zip"
(cd "$ST" && zip -q -r -9 "$ASSETS/st.zip" .)

fi

echo "== Fetching Node.js runtime for Android ($ABI)"
python3 "$ROOT/scripts/fetch_termux_node.py" "$BUILD/termux"
rm -rf "$ROOT/android/app/src/main/jniLibs"; mkdir -p "$JNI"
cp "$BUILD/termux/jniLibs/$ABI/libnode.so" "$JNI/libnode.so"
rm -f "$ASSETS/runtime.zip"
(cd "$BUILD/termux/runtime" && zip -q -r -9 "$ASSETS/runtime.zip" .)

ls -la "$ASSETS" "$JNI"
