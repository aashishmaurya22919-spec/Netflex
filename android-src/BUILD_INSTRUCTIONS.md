# Netflex Android APK — OTT Cast SDK, Media3 & Creator Control Build Guide

## 1. Architecture Overview

Netflex for Android wraps the responsive streaming app inside an edge-to-edge `AppCompatActivity` powered by a local embedded streaming server (`LocalProxyServer.java`) plus a dedicated native OTT casting subsystem (`com.netflex.app.cast.*`):

- **Playback**: Video playback stays completely decoupled inside `VideoPlayerModal.tsx` (HLS.js, dash.js, native Exo/HTML5 video, hardware codecs) without altering search, downloads, or login/remote state.
- **OTT TV Casting (`com.netflex.app.cast.*`)**:
  - **Google Cast / Chromecast**: `CastOptionsProvider`, `GoogleCastController`, `Media3CastHelper` (`androidx.media3:media3-cast` + `play-services-cast-framework`). Discovers receivers via `MediaRouter` + `CastContext`, supports HLS (`.m3u8`), DASH (`.mpd`), MP4, WebVTT subtitles, automatic session resumption/reconnection, and full playback sync.
  - **Browser-Based Smart TV Receiver**: `SecureLocalCastServer` binds on `0.0.0.0` (dynamic LAN port), issues a 24-byte CSPRNG `sessionToken`, renders `assets/tv-receiver.html`, validates tokens with constant-time `MessageDigest.isEqual`, enforces SSRF blocking on outbound URL proxies (only allowing external HTTPS/HTTP or the paired `127.0.0.1:<localServerPort>` MovieBox stream proxy), and exposes SSE live state sync (`/api/cast/events` & `/api/cast/controller-events`).
  - **Wi-Fi Discovery & QR Pairing**: `WiFiDiscoveryManager` combines `MediaRouter`, Android `NsdManager` (`_googlecast._tcp.`, `_airplay._tcp.`, `_http._tcp.`), SSDP UPnP (`urn:dial-multiscreen-org:service:dial:1`, `MediaRenderer`), and `WifiManager.MulticastLock`. `QrCodeGenerator` builds offline SVG QR codes via `com.google.zxing:core`.
  - **WebView Bridge**: `OttCastManager` exposes `@JavascriptInterface` `"NetflexCast"` on `window.NetflexCast` and broadcasts bidirectional updates via `window.dispatchEvent(new CustomEvent("netflex:cast-state", ...))`.

---

## 2. Gradle Dependencies (`android-src/build.gradle.kts`)

```kotlin
dependencies {
    implementation("org.jetbrains.kotlin:kotlin-stdlib:1.9.22")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.mediarouter:mediarouter:1.7.0")
    implementation("com.google.android.gms:play-services-cast-framework:21.5.0")

    // Media3 ExoPlayer & Cast integration
    implementation("androidx.media3:media3-common:1.3.1")
    implementation("androidx.media3:media3-exoplayer:1.3.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.3.1")
    implementation("androidx.media3:media3-cast:1.3.1")

    // Offline QR Code generation for TV browser pairing
    implementation("com.google.zxing:core:3.5.3")
}
```

---

## 3. Android Permissions & Manifest (`android-src/AndroidManifest.xml`)

- `android.permission.INTERNET`
- `android.permission.ACCESS_NETWORK_STATE`
- `android.permission.ACCESS_WIFI_STATE`
- `android.permission.CHANGE_WIFI_STATE`
- `android.permission.CHANGE_WIFI_MULTICAST_STATE` (required for SSDP & mDNS TV discovery)
- `android.permission.NEARBY_WIFI_DEVICES` (Android 13+ local Wi-Fi device discovery without location prompt)
- `android.permission.ACCESS_FINE_LOCATION` & `ACCESS_COARSE_LOCATION` (`maxSdkVersion="32"` fallback)
- `android.permission.WAKE_LOCK` & `FOREGROUND_SERVICE`
- Cast metadata inside `<application>`:
  ```xml
  <meta-data
      android:name="com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME"
      android:value="com.netflex.app.cast.CastOptionsProvider" />
  ```

---

## 4. Kotlin & Receiver File Map

- `android-src/src/com/netflex/app/cast/CastModels.kt` — Data structures & JSON serialization (`DiscoveredTvDevice`, `CastStateSnapshot`, `SubtitleItem`)
- `android-src/src/com/netflex/app/cast/CastOptionsProvider.kt` — Registers Google Cast default media receiver + ExpandedControllerActivity
- `android-src/src/com/netflex/app/cast/QrCodeGenerator.kt` — Offline ZXing QR SVG data URI generator
- `android-src/src/com/netflex/app/cast/Media3CastHelper.kt` — Media3 `MediaItem`, MIME inference, and `CastPlayer` helper
- `android-src/src/com/netflex/app/cast/WiFiDiscoveryManager.kt` — Parallel MediaRouter + mDNS/NSD + SSDP scanner
- `android-src/src/com/netflex/app/cast/GoogleCastController.kt` — Chromecast discovery, `CastSession` lifecycle, remote commands, subtitle tracks, reconnect listener
- `android-src/src/com/netflex/app/cast/SecureLocalCastServer.kt` — Token-authenticated local HTTP/SSE TV server + LAN proxy
- `android-src/src/com/netflex/app/cast/OttCastManager.kt` — Coordinator + `NetflexCast` WebView JS bridge
- `android-src/assets/tv-receiver.html` (and `public/tv-receiver.html`) — Fullscreen Smart TV web receiver (HLS.js + native video + WebVTT subtitles + bidirectional remote control SSE sync)

---

## 5. Creator Remote Control URLs

The Creator Control backend replaces static auth with instant URL-triggered app modes:

- **Live status feed**: `GET /api/app/status` & `GET /api/app/live-status` (SSE)
- **Instant power / state URLs** (requires Creator passkey via `Authorization: Bearer <token>`, header `x-creator-key`, or `?key=<passkey>`):
  - Bring app back online: `POST` or `GET /api/creator/on` (alias `/api/creator/online`)
  - Enable maintenance mode: `POST` or `GET /api/creator/maintenance`
  - Shut down app globally: `POST` or `GET /api/creator/shutdown`
  - Unified query URL: `/api/creator/power?state=online|maintenance|shutdown&key=<passkey>`
  - Full config & feature toggles: `POST /api/creator/config`
  - External JSON feed sync: `POST /api/creator/sync-external`
- **Visitor analytics**: `GET /api/server/stats` (creator-authenticated, returns active users, total unique devices, Web vs Android APK split).

---

## 6. Build Instructions

Prerequisites: Android SDK (`platforms/android-34`, `build-tools/34.0.0`), JDK 17, Gradle 8.7, Node.js 18+.

Run the reproducible build script from repository root:

```bash
chmod +x android-src/build-apk.sh
./android-src/build-apk.sh
```

Outputs generated automatically:
- `android-src/Netflex.apk` (signed v1+v2+v3 release APK)
- `public/downloads/Netflex.apk`
- `public/downloads/Netflex-Android-APK.zip`
- `public/downloads/SHA256SUMS.txt`
