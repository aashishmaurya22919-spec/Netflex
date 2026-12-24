#!/usr/bin/env bash
set -euo pipefail

# Standalone AdminNet Control Panel Android APK Build Script
if [ -d "/opt/android-sdk" ]; then
  DEFAULT_SDK="/opt/android-sdk"
else
  DEFAULT_SDK="/tmp/android-sdk"
fi
SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-${DEFAULT_SDK}}}"
export ANDROID_HOME="${SDK_ROOT}"
export ANDROID_SDK_ROOT="${SDK_ROOT}"

BUILD_TOOLS="${SDK_ROOT}/build-tools/34.0.0"
if [ -x "/opt/gradle-8.7/bin/gradle" ]; then
  DEFAULT_GRADLE="/opt/gradle-8.7/bin/gradle"
else
  DEFAULT_GRADLE="/tmp/gradle-8.7/bin/gradle"
fi
GRADLE_BIN="${GRADLE_BIN:-${DEFAULT_GRADLE}}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-/opt/gradle-home}"
export GRADLE_OPTS="${GRADLE_OPTS:--Xms32m -Xmx96m}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUT_APK="${1:-${SCRIPT_DIR}/adminnet.apk}"
DOWNLOADS_DIR="${REPO_ROOT}/public/downloads"

if [ ! -x "${GRADLE_BIN}" ]; then
  echo "ERROR: Gradle 8.7 not found at ${GRADLE_BIN}" >&2
  exit 1
fi

echo "1/5 Building latest web bundle (admin entry)..."
(cd "${REPO_ROOT}" && npm run build)

echo "2/5 Syncing AdminNet web assets into android-admin-src/assets/www..."
mkdir -p "${SCRIPT_DIR}/assets/www"
rm -rf "${SCRIPT_DIR}/assets/www/"*
cp -f "${REPO_ROOT}/dist/admin.html" "${SCRIPT_DIR}/assets/www/admin.html"
if [ -d "${REPO_ROOT}/dist/assets" ]; then
  cp -R "${REPO_ROOT}/dist/assets" "${SCRIPT_DIR}/assets/www/"
fi
for asset_file in favicon.svg icon.svg pwa-192x192.png; do
  if [ -f "${REPO_ROOT}/dist/${asset_file}" ]; then
    cp -f "${REPO_ROOT}/dist/${asset_file}" "${SCRIPT_DIR}/assets/www/"
  fi
done

# Provide PNG mipmap fallbacks for Android API 24-25 alongside mipmap-anydpi-v26 adaptive icon
for density in mipmap-xhdpi mipmap-xxxhdpi; do
  if [ -f "${REPO_ROOT}/android-src/res/${density}/ic_launcher.png" ]; then
    mkdir -p "${SCRIPT_DIR}/res/${density}"
    cp -f "${REPO_ROOT}/android-src/res/${density}/ic_launcher.png" "${SCRIPT_DIR}/res/${density}/ic_launcher.png"
  fi
done

echo "3/5 Ensuring AdminNet release keystore exists..."
KEYSTORE="${SCRIPT_DIR}/adminnet-release.jks"
if [ ! -f "${KEYSTORE}" ]; then
  keytool -genkeypair -noprompt \
    -keystore "${KEYSTORE}" \
    -storepass adminnet2026 \
    -keypass adminnet2026 \
    -alias adminnet \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=AdminNet, OU=ControlPanel, O=Netflex, L=Global, S=Global, C=US" >/dev/null 2>&1
fi

echo "4/5 Compiling & packaging AdminNet Release APK via Gradle..."
(cd "${SCRIPT_DIR}" && "${GRADLE_BIN}" --no-daemon --max-workers=1 assembleRelease -x lintVitalAnalyzeRelease -x lintVitalRelease)

BUILT_APK="${SCRIPT_DIR}/build/outputs/apk/release/android-admin-src-release.apk"
if [ ! -f "${BUILT_APK}" ]; then
  BUILT_APK="$(find "${SCRIPT_DIR}/build/outputs/apk/release" -maxdepth 1 -name '*.apk' | head -n 1 || true)"
fi
if [ -z "${BUILT_APK}" ] || [ ! -f "${BUILT_APK}" ]; then
  echo "ERROR: AdminNet Release APK not found in ${SCRIPT_DIR}/build/outputs/apk/release" >&2
  exit 1
fi

cp -f "${BUILT_APK}" "${OUT_APK}"

if [ -x "${BUILD_TOOLS}/apksigner" ]; then
  "${BUILD_TOOLS}/apksigner" verify --verbose "${OUT_APK}"
fi

echo "5/5 Publishing downloadable adminnet.apk, AdminNet-APK.zip & SHA256SUMS..."
mkdir -p "${DOWNLOADS_DIR}"
cp -f "${OUT_APK}" "${DOWNLOADS_DIR}/adminnet.apk"
rm -f "${DOWNLOADS_DIR}/AdminNet-APK.zip"
zip -j -9 "${DOWNLOADS_DIR}/AdminNet-APK.zip" "${DOWNLOADS_DIR}/adminnet.apk" >/dev/null
(cd "${DOWNLOADS_DIR}" && sha256sum $(ls -1 *.apk *.zip 2>/dev/null | sort) > SHA256SUMS.txt)

echo "Built & verified AdminNet APK: ${OUT_APK} ($(stat -c%s "${OUT_APK}") bytes)"
ls -lh "${DOWNLOADS_DIR}"
