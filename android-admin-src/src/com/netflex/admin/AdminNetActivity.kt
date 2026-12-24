package com.netflex.admin

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.res.AssetManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.DownloadListener
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class AdminNetActivity : Activity() {
    private var webView: WebView? = null
    private var localServer: LocalAdminAssetServer? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#06070A")
        window.navigationBarColor = Color.parseColor("#06070A")

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#06070A"))
        setContentView(root)

        val view = WebView(this)
        view.setBackgroundColor(Color.parseColor("#06070A"))
        val settings = view.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE

        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host ?: ""
                val path = uri.path ?: ""
                if (host == "127.0.0.1" || host == "localhost") {
                    if (path.startsWith("/downloads/")) {
                        return openExternal(uri)
                    }
                    return false
                }
                return openExternal(uri)
            }
        }

        view.setDownloadListener(DownloadListener { url, _, _, _, _ ->
            try {
                openExternal(Uri.parse(url))
            } catch (_: Exception) {
            }
        })

        webView = view
        root.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        val server = LocalAdminAssetServer(assets)
        localServer = server
        try {
            val port = server.start()
            view.loadUrl("http://127.0.0.1:$port/admin.html")
        } catch (e: IOException) {
            Toast.makeText(
                this,
                "Failed to start AdminNet local server: ${e.message}",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun openExternal(uri: Uri): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, uri)
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val view = webView
        if (view != null && view.canGoBack()) {
            view.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        localServer?.stop()
        localServer = null
        webView?.destroy()
        webView = null
        super.onDestroy()
    }
}

private class LocalAdminAssetServer(private val assets: AssetManager) {
    private var serverSocket: ServerSocket? = null
    private val pool: ExecutorService = Executors.newCachedThreadPool()
    @Volatile
    private var running = false

    fun start(): Int {
        val loopback = InetAddress.getByName("127.0.0.1")
        val socket = try {
            ServerSocket(18499, 16, loopback)
        } catch (_: IOException) {
            ServerSocket(0, 16, loopback)
        }
        serverSocket = socket
        running = true
        val port = socket.localPort
        Thread({
            while (running) {
                try {
                    val client = socket.accept()
                    pool.execute { handleClient(client) }
                } catch (_: IOException) {
                    if (!running) break
                }
            }
        }, "AdminNetLocalServer").apply { isDaemon = true }.start()
        return port
    }

    fun stop() {
        running = false
        try {
            serverSocket?.close()
        } catch (_: IOException) {
        }
        pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        try {
            socket.soTimeout = 10000
            val input = BufferedInputStream(socket.getInputStream())
            val out = socket.getOutputStream()
            val reader = BufferedReader(InputStreamReader(input, StandardCharsets.US_ASCII))
            val requestLine = reader.readLine() ?: return
            while (true) {
                val hdr = reader.readLine() ?: break
                if (hdr.isEmpty()) break
            }
            val parts = requestLine.split(" ")
            if (parts.size < 2) {
                sendText(out, 400, "text/plain", "Bad Request")
                return
            }
            val rawTarget = parts[1]
            val qIdx = rawTarget.indexOf('?')
            val rawPath = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val decoded = try {
                URLDecoder.decode(rawPath, "UTF-8")
            } catch (_: Exception) {
                rawPath
            }
            val clean = sanitizeAssetPath(decoded)
            val assetPath = if (clean.isEmpty() || clean == "admin" || clean == "admin/") {
                "www/admin.html"
            } else {
                "www/$clean"
            }

            val bytes = readAssetBytes(assetPath) ?: readAssetBytes("www/admin.html")
            if (bytes == null) {
                sendText(out, 404, "text/plain", "Not Found")
                return
            }
            val effectivePath = if (readAssetExists(assetPath)) assetPath else "www/admin.html"
            sendBytes(out, 200, guessMime(effectivePath), bytes)
        } catch (_: Exception) {
        } finally {
            try {
                socket.close()
            } catch (_: IOException) {
            }
        }
    }

    private fun sanitizeAssetPath(raw: String): String {
        val segments = raw.split('/').filter { it.isNotEmpty() && it != "." && it != ".." }
        return segments.joinToString("/")
    }

    private fun readAssetExists(path: String): Boolean {
        return try {
            assets.open(path).use { true }
        } catch (_: IOException) {
            false
        }
    }

    private fun readAssetBytes(path: String): ByteArray? {
        return try {
            assets.open(path).use { input ->
                readAllBytes(input)
            }
        } catch (_: IOException) {
            null
        }
    }

    private fun readAllBytes(input: InputStream): ByteArray {
        val bos = ByteArrayOutputStream()
        val buf = ByteArray(16384)
        while (true) {
            val n = input.read(buf)
            if (n == -1) break
            bos.write(buf, 0, n)
        }
        return bos.toByteArray()
    }

    private fun sendText(out: OutputStream, status: Int, ct: String, body: String) {
        sendBytes(out, status, "$ct; charset=utf-8", body.toByteArray(StandardCharsets.UTF_8))
    }

    private fun sendBytes(out: OutputStream, status: Int, ct: String, data: ByteArray) {
        val reason = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            404 -> "Not Found"
            else -> "Error"
        }
        val hdr = "HTTP/1.1 $status $reason\r\n" +
            "Content-Type: $ct\r\n" +
            "Content-Length: ${data.size}\r\n" +
            "Cache-Control: no-cache\r\n" +
            "Connection: close\r\n\r\n"
        out.write(hdr.toByteArray(StandardCharsets.ISO_8859_1))
        out.write(data)
        out.flush()
    }

    private fun guessMime(path: String): String {
        val p = path.lowercase(Locale.US)
        return when {
            p.endsWith(".html") -> "text/html; charset=utf-8"
            p.endsWith(".js") || p.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            p.endsWith(".css") -> "text/css; charset=utf-8"
            p.endsWith(".json") || p.endsWith(".webmanifest") -> "application/json; charset=utf-8"
            p.endsWith(".svg") -> "image/svg+xml"
            p.endsWith(".png") -> "image/png"
            p.endsWith(".jpg") || p.endsWith(".jpeg") -> "image/jpeg"
            p.endsWith(".webp") -> "image/webp"
            p.endsWith(".woff2") -> "font/woff2"
            p.endsWith(".woff") -> "font/woff"
            else -> "application/octet-stream"
        }
    }
}
