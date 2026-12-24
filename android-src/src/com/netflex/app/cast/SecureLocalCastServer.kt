package com.netflex.app.cast

import android.content.res.AssetManager
import com.netflex.app.MovieBoxApi
import com.netflex.app.TvCastEngine
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

class SecureLocalCastServer(
    private val assets: AssetManager,
    private val localEnginePortProvider: () -> Int,
    private val onStateReported: (CastState) -> Unit,
) {
    private val pool = Executors.newCachedThreadPool()
    private val sseClients = CopyOnWriteArrayList<OutputStream>()
    private val commandSeq = AtomicLong(0L)
    private val secureRandom = SecureRandom()

    private var serverSocket: ServerSocket? = null
    private val boundPort = AtomicInteger(0)

    @Volatile
    private var running = false

    @Volatile
    private var sessionToken: String = generateHexToken()

    @Volatile
    private var currentState: CastState = CastState()

    @Volatile
    private var lastCommandJson: JSONObject? = null

    private fun generateHexToken(): String {
        val bytes = ByteArray(24)
        secureRandom.nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(Locale.US, it.toInt() and 0xff) }
    }

    @Synchronized
    fun ensureStarted(): Int {
        if (running && boundPort.get() > 0) return boundPort.get()
        val sock = try {
            ServerSocket(8765, 32, InetAddress.getByName("0.0.0.0"))
        } catch (_: IOException) {
            ServerSocket(0, 32, InetAddress.getByName("0.0.0.0"))
        }
        serverSocket = sock
        val p = sock.localPort
        boundPort.set(p)
        running = true
        pool.execute {
            while (running) {
                try {
                    val client = sock.accept()
                    pool.execute { handleClient(client) }
                } catch (_: IOException) {
                    if (!running) break
                }
            }
        }
        return p
    }

    fun getPort(): Int = boundPort.get()

    fun getLanBaseUrl(): String {
        val p = ensureStarted()
        val ip = TvCastEngine.getLanIpAddress() ?: "127.0.0.1"
        return "http://$ip:$p"
    }

    fun getToken(): String = sessionToken

    fun buildCastStreamUrlForLan(rawUrl: String): String {
        val clean = rawUrl.trim()
        if (clean.isEmpty()) return ""
        val token = sessionToken
        val base = getLanBaseUrl()
        if (clean.startsWith("/api/")) {
            val engUrl = "http://127.0.0.1:${localEnginePortProvider()}$clean"
            return "$base/api/cast/proxy?token=$token&url=${urlEncode(engUrl)}"
        }
        return "$base/api/cast/proxy?token=$token&url=${urlEncode(clean)}"
    }

    fun buildCastSubtitleUrlForLan(subUrl: String): String {
        val clean = subUrl.trim()
        if (clean.isEmpty()) return ""
        val base = getLanBaseUrl()
        val target = if (clean.startsWith("/api/")) {
            "http://127.0.0.1:${localEnginePortProvider()}$clean"
        } else clean
        return "$base/api/cast/subtitle?token=$sessionToken&url=${urlEncode(target)}"
    }

    fun startOrUpdateSession(payload: CastMediaPayload): CastState {
        ensureStarted()
        if (sessionToken.isBlank()) {
            sessionToken = generateHexToken()
        }
        val base = getLanBaseUrl()
        val receiverUrl = "$base/receiver?token=$sessionToken"
        val qrUri = QrCodeGenerator.generateSvgDataUri(receiverUrl)
        val lanStream = buildCastStreamUrlForLan(
            if (payload.streamUrl.isNotBlank()) payload.streamUrl else payload.rawStreamUrl
        )

        val next = CastState(
            connected = true,
            mode = "browser",
            deviceName = currentState.deviceName ?: "Smart TV Browser",
            title = payload.title,
            streamUrl = payload.rawStreamUrl.ifBlank { payload.streamUrl },
            receiverStreamUrl = "/api/cast/proxy?url=${urlEncode(if (payload.streamUrl.isNotBlank()) payload.streamUrl else payload.rawStreamUrl)}",
            format = payload.format,
            isPlaying = true,
            isBuffering = false,
            positionSec = payload.positionSec,
            durationSec = payload.durationSec,
            volume = currentState.volume,
            muted = currentState.muted,
            activeSubUrl = payload.activeSubUrl,
            subtitles = payload.subtitles,
            receiverUrl = receiverUrl,
            qrSvgDataUri = qrUri,
            sessionToken = sessionToken,
            error = null,
            reconnecting = false,
            updatedAt = System.currentTimeMillis()
        )
        currentState = next
        broadcastSse("state", buildStateJsonForReceiver())
        onStateReported(next)
        return next
    }

    fun sendRemoteCommand(cmdObj: JSONObject): Boolean {
        val action = cmdObj.optString("action", "").trim()
        if (action !in setOf("play", "pause", "seek", "seekBy", "setVolume", "mute", "setSubtitle", "stop")) {
            return false
        }
        val seq = commandSeq.incrementAndGet()
        val cmd = JSONObject(cmdObj.toString()).put("seq", seq)
        lastCommandJson = cmd

        var next = currentState.copy(updatedAt = System.currentTimeMillis())
        when (action) {
            "play" -> next = next.copy(isPlaying = true)
            "pause" -> next = next.copy(isPlaying = false)
            "seek" -> if (cmdObj.has("positionSec")) {
                next = next.copy(positionSec = cmdObj.optDouble("positionSec", 0.0).coerceAtLeast(0.0))
            }
            "seekBy" -> if (cmdObj.has("deltaSec")) {
                next = next.copy(positionSec = (next.positionSec + cmdObj.optDouble("deltaSec", 0.0)).coerceAtLeast(0.0))
            }
            "setVolume" -> if (cmdObj.has("volume")) {
                val v = cmdObj.optDouble("volume", 1.0).coerceIn(0.0, 1.0)
                next = next.copy(volume = v, muted = v <= 0.01)
            }
            "mute" -> next = next.copy(muted = cmdObj.optBoolean("muted", false))
            "setSubtitle" -> next = next.copy(activeSubUrl = cmdObj.optString("subtitleUrl", ""))
        }

        currentState = next
        broadcastSse("command", cmd)

        if (action == "stop") {
            stopSession()
        } else {
            onStateReported(next)
        }
        return true
    }

    fun stopSession() {
        sessionToken = generateHexToken()
        lastCommandJson = null
        currentState = CastState(connected = false, mode = "none", updatedAt = System.currentTimeMillis())
        for (clientOut in sseClients) {
            try { clientOut.close() } catch (_: IOException) {}
        }
        sseClients.clear()
        onStateReported(currentState)
    }

    fun getCurrentState(): CastState = currentState

    fun shutdown() {
        running = false
        stopSession()
        try { serverSocket?.close() } catch (_: IOException) {}
        pool.shutdownNow()
    }

    private fun buildStateJsonForReceiver(): JSONObject {
        val obj = currentState.toJson(includeSensitiveToken = false)
        lastCommandJson?.let { obj.put("lastCommand", it) }
        return obj
    }

    private fun isValidToken(candidate: String): Boolean {
        val clean = candidate.trim()
        if (clean.isEmpty() || sessionToken.isEmpty()) return false
        return MessageDigest.isEqual(
            clean.toByteArray(StandardCharsets.UTF_8),
            sessionToken.toByteArray(StandardCharsets.UTF_8)
        )
    }

    private fun extractToken(query: Map<String, String>, headers: Map<String, String>): String {
        query["token"]?.takeIf { it.isNotBlank() }?.let { return it }
        headers["authorization"]?.let { auth ->
            if (auth.lowercase(Locale.US).startsWith("bearer ")) return auth.substring(7).trim()
        }
        headers["x-cast-token"]?.takeIf { it.isNotBlank() }?.let { return it }
        return ""
    }

    private fun isSafeTargetUrl(rawUrl: String): Boolean {
        return try {
            val u = URL(rawUrl)
            val proto = u.protocol.lowercase(Locale.US)
            if (proto != "http" && proto != "https") return false
            val host = u.host.lowercase(Locale.US)
            val localPort = localEnginePortProvider()
            if ((host == "127.0.0.1" || host == "localhost") && localPort > 0 && u.port == localPort) {
                return true
            }
            if (host == "localhost" || host == "127.0.0.1" || host == "::1") return false
            val addr = InetAddress.getByName(host)
            if (addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isSiteLocalAddress) {
                return false
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun handleClient(socket: Socket) {
        var keepOpenForSse = false
        try {
            socket.soTimeout = 45_000
            socket.tcpNoDelay = true
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), StandardCharsets.ISO_8859_1))
            val reqLine = reader.readLine() ?: return
            val parts = reqLine.split(" ")
            val method = parts.getOrNull(0) ?: "GET"
            val rawTarget = parts.getOrNull(1) ?: "/"

            val headers = HashMap<String, String>()
            while (true) {
                val h = reader.readLine() ?: break
                if (h.isEmpty()) break
                val colon = h.indexOf(':')
                if (colon > 0) {
                    headers[h.substring(0, colon).trim().lowercase(Locale.US)] =
                        h.substring(colon + 1).trim()
                }
            }

            var body = ""
            headers["content-length"]?.toIntOrNull()?.let { cl ->
                if (cl in 1..524_288) {
                    val buf = CharArray(cl)
                    var off = 0
                    while (off < cl) {
                        val n = reader.read(buf, off, cl - off)
                        if (n < 0) break
                        off += n
                    }
                    body = String(String(buf, 0, off).toByteArray(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8)
                }
            }

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val query = parseQuery(if (qIdx >= 0) rawTarget.substring(qIdx + 1) else "")
            val out = socket.getOutputStream()

            if ("OPTIONS".equals(method, ignoreCase = true)) {
                writeResponse(out, 204, "text/plain", ByteArray(0))
                return
            }

            if (!isValidToken(extractToken(query, headers))) {
                writeJson(out, 401, JSONObject().put("error", "Unauthorized cast request: invalid or missing token").toString())
                return
            }

            when (path) {
                "/receiver", "/tv-receiver" -> {
                    val html = readAssetBytes("tv-receiver.html")
                        ?: "<h1>TV Receiver Unavailable</h1>".toByteArray(StandardCharsets.UTF_8)
                    writeResponse(out, 200, "text/html; charset=utf-8", html)
                }
                "/api/cast/state" -> {
                    writeJson(out, 200, buildStateJsonForReceiver().toString())
                }
                "/api/cast/events" -> {
                    keepOpenForSse = true
                    socket.soTimeout = 0
                    val hdr = (
                        "HTTP/1.1 200 OK\r\n" +
                            "Content-Type: text/event-stream; charset=utf-8\r\n" +
                            "Cache-Control: no-cache, no-transform\r\n" +
                            "Connection: keep-alive\r\n\r\n"
                        ).toByteArray(StandardCharsets.ISO_8859_1)
                    out.write(hdr)
                    out.write("event: state\ndata: ${buildStateJsonForReceiver()}\n\n".toByteArray(StandardCharsets.UTF_8))
                    out.flush()
                    sseClients.add(out)
                }
                "/api/cast/report" -> {
                    val req = if (body.isNotBlank()) JSONObject(body) else JSONObject()
                    var next = currentState.copy(updatedAt = System.currentTimeMillis())
                    req.optString("deviceName", "").trim().takeIf { it.isNotEmpty() }?.let {
                        next = next.copy(deviceName = it.take(60))
                    }
                    if (req.has("positionSec")) {
                        next = next.copy(positionSec = req.optDouble("positionSec", next.positionSec).coerceAtLeast(0.0))
                    }
                    if (req.has("durationSec")) {
                        next = next.copy(durationSec = req.optDouble("durationSec", next.durationSec).coerceAtLeast(0.0))
                    }
                    if (req.has("isPlaying")) next = next.copy(isPlaying = req.optBoolean("isPlaying", next.isPlaying))
                    if (req.has("isBuffering")) next = next.copy(isBuffering = req.optBoolean("isBuffering", next.isBuffering))
                    if (req.has("volume")) next = next.copy(volume = req.optDouble("volume", next.volume).coerceIn(0.0, 1.0))
                    if (req.has("muted")) next = next.copy(muted = req.optBoolean("muted", next.muted))
                    if (req.has("activeSubUrl")) next = next.copy(activeSubUrl = req.optString("activeSubUrl", next.activeSubUrl))
                    val errText = if (req.isNull("error")) null else req.optString("error", "").trim().takeIf { it.isNotEmpty() }
                    next = next.copy(error = errText)
                    currentState = next
                    onStateReported(next)
                    writeJson(out, 200, """{"ok":true}""")
                }
                "/api/cast/command" -> {
                    val req = if (body.isNotBlank()) JSONObject(body) else JSONObject()
                    if (sendRemoteCommand(req)) {
                        writeJson(out, 200, JSONObject().put("ok", true).toString())
                    } else {
                        writeJson(out, 400, JSONObject().put("error", "Unsupported command").toString())
                    }
                }
                "/api/cast/proxy" -> {
                    val rawTargetUrl = query["url"].orEmpty()
                    val targetUrl = if (rawTargetUrl.startsWith("/api/")) {
                        "http://127.0.0.1:${localEnginePortProvider()}$rawTargetUrl"
                    } else rawTargetUrl
                    if (!isSafeTargetUrl(targetUrl)) {
                        writeJson(out, 400, """{"error":"Blocked or invalid stream URL"}""")
                        return
                    }
                    proxyCastStream(targetUrl, headers["range"], out)
                }
                "/api/cast/subtitle" -> {
                    val rawTargetUrl = query["url"].orEmpty()
                    val targetUrl = if (rawTargetUrl.startsWith("/api/")) {
                        "http://127.0.0.1:${localEnginePortProvider()}$rawTargetUrl"
                    } else rawTargetUrl
                    if (!isSafeTargetUrl(targetUrl)) {
                        writeJson(out, 400, """{"error":"Blocked or invalid subtitle URL"}""")
                        return
                    }
                    proxySubtitleToVtt(targetUrl, out)
                }
                else -> writeJson(out, 404, """{"error":"Not found"}""")
            }
        } catch (_: Throwable) {
        } finally {
            if (!keepOpenForSse) {
                try { socket.close() } catch (_: IOException) {}
            }
        }
    }

    private fun broadcastSse(eventName: String, payload: JSONObject) {
        val msg = "event: $eventName\ndata: $payload\n\n".toByteArray(StandardCharsets.UTF_8)
        for (clientOut in sseClients) {
            try {
                clientOut.write(msg)
                clientOut.flush()
            } catch (_: IOException) {
                sseClients.remove(clientOut)
            }
        }
    }

    private fun proxyCastStream(targetUrl: String, rangeHeader: String?, out: OutputStream) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 10_000
                readTimeout = 20_000
                setRequestProperty("User-Agent", MovieBoxApi.BROWSER_UA)
                if (!rangeHeader.isNullOrBlank()) {
                    setRequestProperty("Range", rangeHeader)
                }
            }
            val status = conn.responseCode
            val ctype = conn.contentType ?: "application/octet-stream"
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            if (stream == null) {
                writeJson(out, 502, """{"error":"Upstream closed"}""")
                return
            }

            if (targetUrl.lowercase(Locale.US).contains(".m3u8") ||
                ctype.lowercase(Locale.US).contains("mpegurl")
            ) {
                val rawText = MovieBoxApi.readStreamToString(stream)
                val rewritten = rewriteCastM3u8(rawText, targetUrl)
                writeResponse(
                    out,
                    status,
                    "application/vnd.apple.mpegurl; charset=utf-8",
                    rewritten.toByteArray(StandardCharsets.UTF_8)
                )
                return
            }

            val sb = StringBuilder()
            sb.append("HTTP/1.1 ").append(status).append(' ').append(httpReason(status)).append("\r\n")
            sb.append("Content-Type: ").append(ctype).append("\r\n")
            sb.append("Accept-Ranges: bytes\r\n")
            sb.append("Access-Control-Allow-Origin: *\r\n")
            conn.getHeaderField("Content-Range")?.let { sb.append("Content-Range: ").append(it).append("\r\n") }
            val cl = conn.contentLengthLong
            if (cl >= 0) sb.append("Content-Length: ").append(cl).append("\r\n")
            sb.append("Connection: close\r\n\r\n")
            out.write(sb.toString().toByteArray(StandardCharsets.ISO_8859_1))

            val buf = ByteArray(65_536)
            BufferedInputStream(stream, 65_536).use { bis ->
                while (true) {
                    val n = bis.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
            }
            out.flush()
        } catch (_: Throwable) {
            try { writeJson(out, 502, """{"error":"Cast stream proxy failed"}""") } catch (_: IOException) {}
        } finally {
            conn?.disconnect()
        }
    }

    private fun rewriteCastM3u8(raw: String, baseUrl: String): String {
        val base = URL(baseUrl)
        val lanBase = getLanBaseUrl()
        val token = sessionToken
        return raw.split(Regex("\\r?\\n")).joinToString("\n") { line ->
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.startsWith("#")) line
            else {
                val abs = URL(base, trimmed).toString()
                "$lanBase/api/cast/proxy?token=$token&url=${urlEncode(abs)}"
            }
        }
    }

    private fun proxySubtitleToVtt(targetUrl: String, out: OutputStream) {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8_000
                readTimeout = 10_000
                setRequestProperty("User-Agent", MovieBoxApi.BROWSER_UA)
            }
            val raw = MovieBoxApi.readStreamToString(conn.inputStream)
            val vtt = if (raw.trimStart().startsWith("WEBVTT")) {
                raw
            } else {
                "WEBVTT\n\n" + raw
                    .replace("\r\n", "\n")
                    .replace(Regex("(\\d{2}:\\d{2}:\\d{2}),(\\d{3})"), "$1.$2")
            }
            writeResponse(out, 200, "text/vtt; charset=utf-8", vtt.toByteArray(StandardCharsets.UTF_8))
        } catch (_: Throwable) {
            writeResponse(out, 200, "text/vtt; charset=utf-8", "WEBVTT\n\n".toByteArray(StandardCharsets.UTF_8))
        } finally {
            conn?.disconnect()
        }
    }

    private fun readAssetBytes(name: String): ByteArray? {
        return try {
            assets.open(name).use { input ->
                val bos = ByteArrayOutputStream()
                val buf = ByteArray(16_384)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    bos.write(buf, 0, n)
                }
                bos.toByteArray()
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun writeJson(out: OutputStream, status: Int, json: String) {
        writeResponse(out, status, "application/json; charset=utf-8", json.toByteArray(StandardCharsets.UTF_8))
    }

    private fun writeResponse(out: OutputStream, status: Int, contentType: String, body: ByteArray) {
        val hdr = (
            "HTTP/1.1 $status ${httpReason(status)}\r\n" +
                "Content-Type: $contentType\r\n" +
                "Content-Length: ${body.size}\r\n" +
                "Cache-Control: no-store\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Connection: close\r\n\r\n"
            ).toByteArray(StandardCharsets.ISO_8859_1)
        out.write(hdr)
        if (body.isNotEmpty()) out.write(body)
        out.flush()
    }

    private fun httpReason(status: Int): String = when (status) {
        200 -> "OK"
        204 -> "No Content"
        206 -> "Partial Content"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        404 -> "Not Found"
        else -> "Error"
    }

    private fun parseQuery(raw: String): Map<String, String> {
        val map = HashMap<String, String>()
        if (raw.isBlank()) return map
        for (pair in raw.split("&")) {
            val eq = pair.indexOf('=')
            val k = if (eq > 0) pair.substring(0, eq) else pair
            val v = if (eq > 0) pair.substring(eq + 1) else ""
            if (k.isNotBlank()) {
                map[URLDecoder.decode(k, "UTF-8")] = URLDecoder.decode(v, "UTF-8")
            }
        }
        return map
    }

    private fun urlEncode(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.name())
}
