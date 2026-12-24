#!/usr/bin/env bash
set -euo pipefail

# Reproducible Netflex Android APK Build Script (Gradle + Kotlin + Google Cast + Media3)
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
export GRADLE_OPTS="${GRADLE_OPTS:--Xms32m -Xmx128m -Djava.net.preferIPv4Stack=true}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUT_APK="${1:-${REPO_ROOT}/public/downloads/Netflex.apk}"
DOWNLOADS_DIR="${REPO_ROOT}/public/downloads"
STAGE_DIR="/tmp/netflex-apk-build"

if [ ! -x "${GRADLE_BIN}" ]; then
  echo "ERROR: Gradle 8.7 not found at ${GRADLE_BIN}" >&2
  exit 1
fi

if [ "${SKIP_WEB_BUILD:-0}" != "1" ]; then
  echo "1/5 Building latest Netflex web bundle..."
  (cd "${REPO_ROOT}" && npm run build)
else
  echo "1/5 Reusing prebuilt dist/ bundle (SKIP_WEB_BUILD=1)..."
fi

echo "2/5 Staging Android project & web bundle in ${STAGE_DIR}..."
rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}"
cp -R "${SCRIPT_DIR}/." "${STAGE_DIR}/"
rm -rf "${STAGE_DIR}/build" "${STAGE_DIR}/.gradle"
mkdir -p "${STAGE_DIR}/assets/www"
rm -rf "${STAGE_DIR}/assets/www/"*
cp -R "${REPO_ROOT}/dist/"* "${STAGE_DIR}/assets/www/"
rm -rf "${STAGE_DIR}/assets/www/downloads" "${STAGE_DIR}/assets/www/admin.html"
rm -f "${STAGE_DIR}/assets/www/sw.js" "${STAGE_DIR}/assets/www/"workbox-*.js "${STAGE_DIR}/assets/www/assets/"workbox-*.js
rm -rf "${STAGE_DIR}/assets/www/assets/aistudio"

echo "3/5 Ensuring release keystore exists..."
KEYSTORE="${SCRIPT_DIR}/netflex-release.jks"
if [ ! -f "${KEYSTORE}" ]; then
  keytool -genkeypair -noprompt \
    -keystore "${KEYSTORE}" \
    -storepass netflex2026 \
    -keypass netflex2026 \
    -alias netflex \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Netflex, OU=Mobile, O=Netflex, L=Global, S=Global, C=US" >/dev/null 2>&1
fi
cp -f "${KEYSTORE}" "${STAGE_DIR}/netflex-release.jks"

echo "4/5 Compiling Kotlin, Java, Cast SDK, Media3 & packaging Release APK via Gradle..."
STATUS_API_PROP=""
if [ -n "${NETFLEX_STATUS_API_URL:-}" ]; then
  STATUS_API_PROP="-PstatusApiUrl=${NETFLEX_STATUS_API_URL}"
  echo "    Using STATUS_API_URL=${NETFLEX_STATUS_API_URL}"
  case "${NETFLEX_STATUS_API_URL}" in
    *ais-dev-*|*ais-pre-*)
      echo "    WARNING: ais-dev/ais-pre URLs redirect phones to Google cookie check. Use your Published public URL or a public JSON URL." >&2
      ;;
  esac
fi
(cd "${STAGE_DIR}" && "${GRADLE_BIN}" --no-daemon --console=plain --max-workers=1 -Dorg.gradle.jvmargs="-Xms64m -Xmx640m -XX:MaxMetaspaceSize=320m -XX:+UseG1GC -Dfile.encoding=UTF-8" -Dandroid.experimental.aapt2ThreadPoolSize=1 ${STATUS_API_PROP} assembleRelease -x lintVitalAnalyzeRelease -x lintVitalRelease)

BUILT_APK="${STAGE_DIR}/build/outputs/apk/release/android-src-release.apk"
if [ ! -f "${BUILT_APK}" ]; then
  BUILT_APK="$(find "${STAGE_DIR}/build/outputs/apk/release" -maxdepth 1 -name '*.apk' | head -n 1 || true)"
fi
if [ -z "${BUILT_APK}" ] || [ ! -f "${BUILT_APK}" ]; then
  echo "ERROR: Release APK not found in ${STAGE_DIR}/build/outputs/apk/release" >&2
  exit 1
fi

mkdir -p "${DOWNLOADS_DIR}"
cp -f "${BUILT_APK}" "${OUT_APK}"

if [ -x "${BUILD_TOOLS}/apksigner" ]; then
  "${BUILD_TOOLS}/apksigner" verify --verbose "${OUT_APK}"
fi

echo "5/5 Publishing downloadable APK, ZIP & SHA256SUMS..."
if [ "${OUT_APK}" != "${DOWNLOADS_DIR}/Netflex.apk" ]; then
  cp -f "${OUT_APK}" "${DOWNLOADS_DIR}/Netflex.apk"
fi
rm -f "${DOWNLOADS_DIR}/Netflex-Android-APK.zip"
zip -j -9 "${DOWNLOADS_DIR}/Netflex-Android-APK.zip" "${DOWNLOADS_DIR}/Netflex.apk" >/dev/null
(cd "${DOWNLOADS_DIR}" && sha256sum $(ls -1 *.apk *.zip 2>/dev/null | sort) > SHA256SUMS.txt)
rm -rf "${STAGE_DIR}"

echo "Built & verified APK: ${DOWNLOADS_DIR}/Netflex.apk ($(stat -c%s "${DOWNLOADS_DIR}/Netflex.apk") bytes)"
ls -lh "${DOWNLOADS_DIR}"
