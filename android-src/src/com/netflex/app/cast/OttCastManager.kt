package com.netflex.app.cast

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject

class OttCastManager(
    private val activity: Activity,
    private val webViewProvider: () -> WebView?,
    private val localEnginePortProvider: () -> Int,
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var latestState: CastState = CastState()

    private val localCastServer = SecureLocalCastServer(
        assets = activity.assets,
        localEnginePortProvider = localEnginePortProvider,
        onStateReported = { state ->
            // Prefer Google Cast state if active; otherwise broadcast local browser receiver state
            if (!googleCastController.isConnected()) {
                publishState(state)
            }
        }
    )

    private val googleCastController = GoogleCastController(
        activity = activity,
        onStateUpdate = { state ->
            publishState(state)
        }
    )

    private val discoveryManager = WiFiDiscoveryManager(
        context = activity.applicationContext,
        onDevicesChanged = { devices ->
            emitDevicesJsEvent(devices)
        }
    )

    fun initialize() {
        localCastServer.ensureStarted()
        googleCastController.initialize(
            streamResolver = { payload ->
                localCastServer.buildCastStreamUrlForLan(
                    if (payload.streamUrl.isNotBlank()) payload.streamUrl else payload.rawStreamUrl
                )
            },
            subtitleResolver = { sub ->
                localCastServer.buildCastSubtitleUrlForLan(sub.url)
            }
        )
    }

    fun onResume() {
        googleCastController.onResume()
    }

    fun onPermissionGranted() {
        discoveryManager.startDiscovery()
    }

    fun destroy() {
        discoveryManager.stopDiscovery()
        googleCastController.release()
        localCastServer.shutdown()
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = true

    @JavascriptInterface
    fun isGoogleCastSdkAvailable(): Boolean = googleCastController.isSdkAvailable()

    @JavascriptInterface
    fun startDiscovery() {
        discoveryManager.startDiscovery()
    }

    @JavascriptInterface
    fun getDiscoveredDevicesJson(): String {
        val arr = JSONArray()
        for (dev in discoveryManager.getDiscoveredDevices()) {
            arr.put(dev.toJson())
        }
        return JSONObject()
            .put("devices", arr)
            .put("googleCastSdkAvailable", googleCastController.isSdkAvailable())
            .toString()
    }

    @JavascriptInterface
    fun openGoogleCastChooser(payloadJson: String?): Boolean {
        val payload = payloadJson?.takeIf { it.isNotBlank() }?.let {
            try { CastMediaPayload.fromJson(it) } catch (_: Throwable) { null }
        }
        return googleCastController.openNativeChooser(discoveryManager.getMediaRouteSelector(), payload)
    }

    @JavascriptInterface
    fun connectGoogleCastRoute(routeId: String, payloadJson: String): Boolean {
        val payload = try { CastMediaPayload.fromJson(payloadJson) } catch (_: Throwable) { return false }
        val route = discoveryManager.findRouteById(routeId)
        if (route != null) {
            return googleCastController.connectToRoute(route, payload)
        }
        return googleCastController.openNativeChooser(discoveryManager.getMediaRouteSelector(), payload)
    }

    @JavascriptInterface
    fun startBrowserCastSession(payloadJson: String): String {
        val payload = CastMediaPayload.fromJson(payloadJson)
        if (googleCastController.isConnected()) {
            googleCastController.loadMedia(payload)
            return latestState.toJson().toString()
        }
        val state = localCastServer.startOrUpdateSession(payload)
        return state.toJson().toString()
    }

    @JavascriptInterface
    fun updateBrowserCastMedia(payloadJson: String): Boolean {
        return try {
            val payload = CastMediaPayload.fromJson(payloadJson)
            if (googleCastController.isConnected()) {
                googleCastController.loadMedia(payload)
            } else {
                localCastServer.startOrUpdateSession(payload)
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun sendCommand(commandJson: String): Boolean {
        return try {
            val cmd = JSONObject(commandJson)
            val action = cmd.optString("action", "")
            if (googleCastController.isConnected()) {
                when (action) {
                    "play" -> googleCastController.play()
                    "pause" -> googleCastController.pause()
                    "seek" -> googleCastController.seekTo(cmd.optDouble("positionSec", 0.0))
                    "seekBy" -> googleCastController.seekBy(cmd.optDouble("deltaSec", 0.0))
                    "setVolume" -> googleCastController.setVolume(cmd.optDouble("volume", 1.0))
                    "mute" -> googleCastController.setMuted(cmd.optBoolean("muted", false))
                    "setSubtitle" -> googleCastController.selectSubtitle(cmd.optString("subtitleUrl", ""))
                    "stop" -> googleCastController.stopAndDisconnect()
                    else -> return false
                }
                true
            } else {
                localCastServer.sendRemoteCommand(cmd)
            }
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun disconnect() {
        if (googleCastController.isConnected()) {
            googleCastController.stopAndDisconnect()
        }
        localCastServer.stopSession()
        publishState(CastState(connected = false, mode = "none"))
    }

    @JavascriptInterface
    fun getStateJson(): String {
        return latestState.toJson().toString()
    }

    private fun publishState(state: CastState) {
        latestState = state
        val payloadStr = state.toJson().toString()
        evalJs("window.dispatchEvent(new CustomEvent('netflex:cast-state', { detail: $payloadStr }));")
    }

    private fun emitDevicesJsEvent(devices: List<CastDevice>) {
        val arr = JSONArray()
        for (d in devices) arr.put(d.toJson())
        val payloadStr = JSONObject().put("devices", arr).toString()
        evalJs("window.dispatchEvent(new CustomEvent('netflex:cast-devices', { detail: $payloadStr }));")
    }

    private fun evalJs(script: String) {
        mainHandler.post {
            webViewProvider()?.evaluateJavascript(script, null)
        }
    }
}
