package com.netflex.app.cast

import org.json.JSONArray
import org.json.JSONObject

data class CastSubtitle(
    val name: String,
    val url: String,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("name", name)
        .put("url", url)

    companion object {
        fun fromJsonList(arr: JSONArray?): List<CastSubtitle> {
            if (arr == null) return emptyList()
            val list = ArrayList<CastSubtitle>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val url = obj.optString("url", "").trim()
                if (url.isNotEmpty()) {
                    list.add(
                        CastSubtitle(
                            name = obj.optString("name", "Subtitles ${i + 1}").trim(),
                            url = url
                        )
                    )
                }
            }
            return list
        }
    }
}

data class CastDevice(
    val id: String,
    val name: String,
    val manufacturer: String,
    val model: String,
    val host: String,
    val locationUrl: String,
    val controlUrl: String,
    val serviceType: String,
    val kind: String, // "chromecast" | "dlna" | "dial" | "browser"
    val protocolLabel: String,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("name", name)
        .put("manufacturer", manufacturer)
        .put("model", model)
        .put("host", host)
        .put("locationUrl", locationUrl)
        .put("controlUrl", controlUrl)
        .put("serviceType", serviceType)
        .put("kind", kind)
        .put("protocolLabel", protocolLabel)
}

data class CastMediaPayload(
    val title: String,
    val streamUrl: String,
    val rawStreamUrl: String,
    val format: String, // "hls" | "mp4" | "dash"
    val positionSec: Double,
    val durationSec: Double,
    val activeSubUrl: String,
    val subtitles: List<CastSubtitle>,
    val posterUrl: String? = null,
) {
    companion object {
        fun fromJson(rawJson: String): CastMediaPayload {
            val obj = JSONObject(rawJson)
            return CastMediaPayload(
                title = obj.optString("title", "Netflex Stream").trim().ifEmpty { "Netflex Stream" },
                streamUrl = obj.optString("streamUrl", "").trim(),
                rawStreamUrl = obj.optString("rawStreamUrl", obj.optString("streamUrl", "")).trim(),
                format = obj.optString("format", "hls").trim().lowercase(),
                positionSec = obj.optDouble("positionSec", 0.0).coerceAtLeast(0.0),
                durationSec = obj.optDouble("durationSec", 0.0).coerceAtLeast(0.0),
                activeSubUrl = obj.optString("activeSubUrl", "").trim(),
                subtitles = CastSubtitle.fromJsonList(obj.optJSONArray("subtitles")),
                posterUrl = obj.optString("posterUrl", "").trim().ifEmpty { null }
            )
        }
    }
}

data class CastState(
    val connected: Boolean = false,
    val mode: String = "none", // "none" | "chromecast" | "browser" | "dlna"
    val deviceName: String? = null,
    val title: String? = null,
    val streamUrl: String? = null,
    val receiverStreamUrl: String? = null,
    val format: String = "hls",
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val volume: Double = 1.0,
    val muted: Boolean = false,
    val activeSubUrl: String = "",
    val subtitles: List<CastSubtitle> = emptyList(),
    val receiverUrl: String? = null,
    val qrSvgDataUri: String? = null,
    val sessionToken: String? = null,
    val error: String? = null,
    val reconnecting: Boolean = false,
    val updatedAt: Long = System.currentTimeMillis(),
) {
    fun toJson(includeSensitiveToken: Boolean = true): JSONObject {
        val subsArr = JSONArray()
        for (s in subtitles) subsArr.put(s.toJson())

        return JSONObject()
            .put("connected", connected)
            .put("mode", mode)
            .put("deviceName", deviceName ?: JSONObject.NULL)
            .put("title", title ?: JSONObject.NULL)
            .put("streamUrl", streamUrl ?: JSONObject.NULL)
            .put("receiverStreamUrl", receiverStreamUrl ?: JSONObject.NULL)
            .put("format", format)
            .put("isPlaying", isPlaying)
            .put("isBuffering", isBuffering)
            .put("positionSec", positionSec)
            .put("durationSec", durationSec)
            .put("volume", volume)
            .put("muted", muted)
            .put("activeSubUrl", activeSubUrl)
            .put("subtitles", subsArr)
            .put("receiverUrl", if (includeSensitiveToken) receiverUrl ?: JSONObject.NULL else JSONObject.NULL)
            .put("qrSvgDataUri", if (includeSensitiveToken) qrSvgDataUri ?: JSONObject.NULL else JSONObject.NULL)
            .put("sessionToken", if (includeSensitiveToken) sessionToken ?: JSONObject.NULL else JSONObject.NULL)
            .put("error", error ?: JSONObject.NULL)
            .put("reconnecting", reconnecting)
            .put("updatedAt", updatedAt)
    }
}
