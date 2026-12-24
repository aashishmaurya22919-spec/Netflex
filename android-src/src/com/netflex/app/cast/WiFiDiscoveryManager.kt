package com.netflex.app.cast

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import androidx.mediarouter.media.MediaControlIntent
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.CastMediaControlIntent
import com.netflex.app.TvCastEngine
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class WiFiDiscoveryManager(
    private val context: Context,
    private val onDevicesChanged: (List<CastDevice>) -> Unit,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val bgExecutor = Executors.newSingleThreadExecutor()
    private val devicesMap = ConcurrentHashMap<String, CastDevice>()
    private val tvCastEngine = TvCastEngine()
    private val discovering = AtomicBoolean(false)

    private var mediaRouter: MediaRouter? = null
    private var selector: MediaRouteSelector? = null
    private var nsdManager: NsdManager? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    private var castNsdListener: NsdManager.DiscoveryListener? = null
    private var dialNsdListener: NsdManager.DiscoveryListener? = null

    private val routeCallback = object : MediaRouter.Callback() {
        override fun onRouteAdded(router: MediaRouter, route: MediaRouter.RouteInfo) {
            upsertRoute(route)
        }

        override fun onRouteChanged(router: MediaRouter, route: MediaRouter.RouteInfo) {
            upsertRoute(route)
        }

        override fun onRouteRemoved(router: MediaRouter, route: MediaRouter.RouteInfo) {
            devicesMap.remove("mr:${route.id}")
            emitSnapshot()
        }
    }

    fun getMediaRouteSelector(): MediaRouteSelector? = selector

    fun startDiscovery() {
        mainHandler.post {
            try {
                acquireMulticastLock()
                if (mediaRouter == null) {
                    mediaRouter = MediaRouter.getInstance(context)
                    selector = MediaRouteSelector.Builder()
                        .addControlCategory(
                            CastMediaControlIntent.categoryForCast(
                                CastMediaControlIntent.DEFAULT_MEDIA_RECEIVER_APPLICATION_ID
                            )
                        )
                        .addControlCategory(MediaControlIntent.CATEGORY_REMOTE_PLAYBACK)
                        .build()
                }
                val mr = mediaRouter
                val sel = selector
                if (mr != null && sel != null) {
                    mr.removeCallback(routeCallback)
                    mr.addCallback(
                        sel,
                        routeCallback,
                        MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY or
                            MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN
                    )
                    for (route in mr.routes) {
                        upsertRoute(route)
                    }
                }
            } catch (_: Throwable) {
            }
        }

        if (discovering.compareAndSet(false, true)) {
            startNsdDiscovery()
        }
        runSsdpFallbackScan()
    }

    fun stopDiscovery() {
        discovering.set(false)
        mainHandler.post {
            try {
                mediaRouter?.removeCallback(routeCallback)
            } catch (_: Throwable) {
            }
        }
        stopNsdListeners()
        releaseMulticastLock()
    }

    fun getDiscoveredDevices(): List<CastDevice> {
        return devicesMap.values.sortedWith(
            compareBy<CastDevice> {
                when (it.kind) {
                    "chromecast" -> 0
                    "dlna" -> 1
                    "dial" -> 2
                    else -> 3
                }
            }.thenBy { it.name.lowercase() }
        )
    }

    fun findRouteById(routeId: String): MediaRouter.RouteInfo? {
        val mr = mediaRouter ?: return null
        val clean = routeId.removePrefix("mr:")
        return mr.routes.firstOrNull { it.id == clean || it.id == routeId }
    }

    private fun upsertRoute(route: MediaRouter.RouteInfo) {
        if (route.isDefault || !route.isEnabled) return
        val name = route.name?.trim().orEmpty()
        if (name.isEmpty() || name.equals("Phone", ignoreCase = true)) return

        val key = "mr:${route.id}"
        devicesMap[key] = CastDevice(
            id = key,
            name = name,
            manufacturer = "Google Cast",
            model = route.description?.trim()?.ifEmpty { "Chromecast / Google TV" } ?: "Chromecast / Google TV",
            host = "",
            locationUrl = "",
            controlUrl = "route://${route.id}",
            serviceType = "googlecast",
            kind = "chromecast",
            protocolLabel = "Google Cast / Chromecast"
        )
        emitSnapshot()
    }

    private fun startNsdDiscovery() {
        try {
            val mgr = context.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return
            nsdManager = mgr
            castNsdListener = createNsdListener("_googlecast._tcp.", "chromecast", "Google Cast")
            dialNsdListener = createNsdListener("_dial._tcp.", "dial", "Smart TV (DIAL)")
            mgr.discoverServices("_googlecast._tcp.", NsdManager.PROTOCOL_DNS_SD, castNsdListener)
            mgr.discoverServices("_dial._tcp.", NsdManager.PROTOCOL_DNS_SD, dialNsdListener)
        } catch (_: Throwable) {
        }
    }

    private fun createNsdListener(
        serviceType: String,
        kind: String,
        label: String,
    ): NsdManager.DiscoveryListener {
        return object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {}
            override fun onServiceFound(service: NsdServiceInfo) {
                try {
                    nsdManager?.resolveService(service, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(info: NsdServiceInfo) {
                            val ip = info.host?.hostAddress ?: return
                            if (ip.isBlank() || ip == "127.0.0.1") return
                            val friendly = info.attributes["fn"]
                                ?.let { String(it, Charsets.UTF_8).trim() }
                                ?.ifEmpty { null }
                                ?: info.serviceName.trim()
                            val model = info.attributes["md"]
                                ?.let { String(it, Charsets.UTF_8).trim() }
                                ?: label
                            val devKey = "$kind:$ip"
                            // Skip adding duplicate NSD entry if MediaRouter already found same name
                            val hasMediaRouteWithSameName = devicesMap.values.any {
                                it.kind == "chromecast" && it.id.startsWith("mr:") &&
                                    it.name.equals(friendly, ignoreCase = true)
                            }
                            if (!hasMediaRouteWithSameName) {
                                devicesMap[devKey] = CastDevice(
                                    id = devKey,
                                    name = friendly,
                                    manufacturer = if (kind == "chromecast") "Google Cast" else "Smart TV",
                                    model = model,
                                    host = ip,
                                    locationUrl = "http://$ip:${info.port}",
                                    controlUrl = "$kind://$ip:${info.port}",
                                    serviceType = serviceType,
                                    kind = kind,
                                    protocolLabel = label
                                )
                                emitSnapshot()
                            }
                        }
                    })
                } catch (_: Throwable) {
                }
            }

            override fun onServiceLost(service: NsdServiceInfo) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
        }
    }

    private fun stopNsdListeners() {
        try {
            castNsdListener?.let { nsdManager?.stopServiceDiscovery(it) }
        } catch (_: Throwable) {}
        try {
            dialNsdListener?.let { nsdManager?.stopServiceDiscovery(it) }
        } catch (_: Throwable) {}
        castNsdListener = null
        dialNsdListener = null
    }

    private fun runSsdpFallbackScan() {
        bgExecutor.execute {
            try {
                val raw = tvCastEngine.discoverLocalTvsJson(1600)
                val arr: JSONArray = JSONObject(raw).optJSONArray("devices") ?: return@execute
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id", "")
                    val name = obj.optString("name", "")
                    if (id.isBlank() || name.isBlank()) continue
                    val kind = obj.optString("kind", "dlna")
                    val dupMr = kind == "chromecast" && devicesMap.values.any {
                        it.id.startsWith("mr:") && it.name.equals(name, ignoreCase = true)
                    }
                    if (!dupMr) {
                        devicesMap[id] = CastDevice(
                            id = id,
                            name = name,
                            manufacturer = obj.optString("manufacturer", "Smart TV"),
                            model = obj.optString("model", "Smart TV"),
                            host = obj.optString("host", ""),
                            locationUrl = obj.optString("locationUrl", ""),
                            controlUrl = obj.optString("controlUrl", ""),
                            serviceType = obj.optString("serviceType", ""),
                            kind = kind,
                            protocolLabel = obj.optString("protocolLabel", "Smart TV")
                        )
                    }
                }
                emitSnapshot()
            } catch (_: Throwable) {
            }
        }
    }

    private fun emitSnapshot() {
        val list = getDiscoveredDevices()
        mainHandler.post { onDevicesChanged(list) }
    }

    private fun acquireMulticastLock() {
        try {
            if (multicastLock == null) {
                val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                multicastLock = wm?.createMulticastLock("NetflexOttCast")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (multicastLock?.isHeld == false) {
                multicastLock?.acquire()
            }
        } catch (_: Throwable) {
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
            }
        } catch (_: Throwable) {
        }
    }
}
