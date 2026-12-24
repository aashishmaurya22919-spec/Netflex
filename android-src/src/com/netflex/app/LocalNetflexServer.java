package com.netflex.app;

import android.content.res.AssetManager;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

public class LocalNetflexServer {

    private final AssetManager assets;
    private final MovieBoxApi api = new MovieBoxApi();
    private final TvCastEngine tvCast = new TvCastEngine();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ExecutorService downloadPool = Executors.newFixedThreadPool(2);
    private final Semaphore imageFetchSlots = new Semaphore(10);
    private final File imgCacheDir;
    private final File vaultDir;
    private final Object vaultLock = new Object();
    private final Map<String, JSONObject> vaultItems = new ConcurrentHashMap<>();
    private final Map<String, VaultTask> activeTasks = new ConcurrentHashMap<>();
    private ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile int port = 0;

    private static class VaultTask {
        volatile boolean cancelled = false;
    }

    private static class CachedImage {
        final String contentType;
        final byte[] data;
        CachedImage(String contentType, byte[] data) {
            this.contentType = contentType;
            this.data = data;
        }
    }

    private static class CachedRedirect {
        final String finalUrl;
        final long expiresAt;
        CachedRedirect(String finalUrl, long expiresAt) {
            this.finalUrl = finalUrl;
            this.expiresAt = expiresAt;
        }
    }

    private final Map<String, CachedRedirect> redirectCache = new ConcurrentHashMap<>();

    private final Map<String, CachedImage> imageCache = new java.util.LinkedHashMap<String, CachedImage>(128, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, CachedImage> eldest) {
            return size() > 300;
        }
    };

    public LocalNetflexServer(AssetManager assets, File cacheDir) {
        this(assets, cacheDir, cacheDir);
    }

    public LocalNetflexServer(AssetManager assets, File cacheDir, File filesDir) {
        this.assets = assets;
        if (cacheDir != null) {
            this.api.setDiskCacheDir(cacheDir);
            File sub = new File(cacheDir, "netflex_img_cache");
            if (!sub.exists()) sub.mkdirs();
            this.imgCacheDir = sub;
        } else {
            this.imgCacheDir = null;
        }
        File basePrivate = filesDir != null ? filesDir : cacheDir;
        if (basePrivate != null) {
            File v = new File(basePrivate, "netflex_vault");
            if (!v.exists()) v.mkdirs();
            try {
                File nomedia = new File(v, ".nomedia");
                if (!nomedia.exists()) nomedia.createNewFile();
            } catch (IOException ignored) {}
            this.vaultDir = v;
        } else {
            this.vaultDir = null;
        }
        loadVaultIndex();
    }

    public int start() throws IOException {
        try {
            System.setProperty("java.net.preferIPv4Stack", "true");
        } catch (Throwable ignored) {}
        serverSocket = new ServerSocket(0, 64, InetAddress.getByName("0.0.0.0"));
        port = serverSocket.getLocalPort();
        running = true;

        Thread acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                while (running) {
                    try {
                        final Socket client = serverSocket.accept();
                        pool.execute(new Runnable() {
                            @Override
                            public void run() {
                                handleClient(client);
                            }
                        });
                    } catch (IOException e) {
                        if (running) {
                            try { Thread.sleep(50); } catch (InterruptedException ignored) {}
                        }
                    }
                }
            }
        }, "NetflexHttpAccept");
        acceptThread.start();
        pool.execute(new Runnable() {
            @Override
            public void run() {
                try { api.fetchHomeFeedJson("home", 1); } catch (Exception ignored) {}
                for (String warmTab : new String[] { "movies", "series", "anime" }) {
                    if (!running) break;
                    try { api.fetchHomeFeedJson(warmTab, 1); } catch (Exception ignored) {}
                }
                if (running) {
                    try { api.fetchTvChannelsJson("builtin://in-geo-locked", false); } catch (Exception ignored) {}
                }
            }
        });
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {}
        pool.shutdownNow();
        downloadPool.shutdownNow();
    }

    public int getPort() {
        return port;
    }

    private void handleClient(Socket socket) {
        try {
            socket.setSoTimeout(60000);
            socket.setTcpNoDelay(true);
            socket.setSendBufferSize(262144);
            String remoteIp = socket.getInetAddress() != null ? socket.getInetAddress().getHostAddress() : "";
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(socket.getInputStream(), StandardCharsets.ISO_8859_1)
            );
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                socket.close();
                return;
            }
            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0] : "GET";
            String rawTarget = parts.length > 1 ? parts[1] : "/";

            Map<String, String> reqHeaders = new HashMap<>();
            String hLine;
            while ((hLine = reader.readLine()) != null && !hLine.isEmpty()) {
                int colon = hLine.indexOf(':');
                if (colon > 0) {
                    reqHeaders.put(
                        hLine.substring(0, colon).trim().toLowerCase(Locale.US),
                        hLine.substring(colon + 1).trim()
                    );
                }
            }

            String body = "";
            String clStr = reqHeaders.get("content-length");
            if (clStr != null) {
                int cl = parseIntOr(clStr, 0);
                if (cl > 0 && cl <= 1024 * 1024) {
                    char[] cbuf = new char[cl];
                    int off = 0;
                    while (off < cl) {
                        int n = reader.read(cbuf, off, cl - off);
                        if (n < 0) break;
                        off += n;
                    }
                    byte[] rawBytes = new String(cbuf, 0, off).getBytes(StandardCharsets.ISO_8859_1);
                    body = new String(rawBytes, StandardCharsets.UTF_8);
                }
            }

            int qIdx = rawTarget.indexOf('?');
            String path = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;
            String rawQuery = qIdx >= 0 ? rawTarget.substring(qIdx + 1) : "";
            Map<String, String> query = parseQuery(rawQuery);

            OutputStream out = socket.getOutputStream();
            if ("OPTIONS".equalsIgnoreCase(method)) {
                String cors = "HTTP/1.1 204 No Content\r\n"
                    + "Access-Control-Allow-Origin: *\r\n"
                    + "Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n"
                    + "Access-Control-Allow-Headers: *\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(cors.getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
                return;
            }
            if (path.startsWith("/api/")) {
                handleApi(method, path, query, reqHeaders, body, remoteIp, out);
            } else {
                handleStatic(path, reqHeaders.get("range"), out);
            }
        } catch (Exception ignored) {
        } finally {
            try { socket.close(); } catch (IOException ignored) {}
        }
    }

    private void handleApi(
        String method,
        String path,
        Map<String, String> q,
        Map<String, String> reqHeaders,
        String body,
        String remoteIp,
        OutputStream out
    ) throws IOException {
        try {
            if ("/api/moviebox/home".equals(path)) {
                String tab = q.containsKey("tab") ? q.get("tab") : "home";
                int page = parseIntOr(q.get("page"), 1);
                sendJson(out, 200, api.fetchHomeFeedJson(tab, page));
                return;
            }
            if ("/api/moviebox/platform".equals(path)) {
                String name = q.containsKey("name") ? q.get("name") : "prime";
                sendJson(out, 200, api.fetchPlatformJson(name));
                return;
            }
            if ("/api/moviebox/search".equals(path)) {
                String term = q.containsKey("q") ? q.get("q").trim() : "";
                int page = parseIntOr(q.get("page"), 1);
                String provider = q.containsKey("provider") ? q.get("provider") : "all";
                if (term.isEmpty()) {
                    sendJson(out, 200, "{\"items\":[]}");
                    return;
                }
                JSONArray items = new JSONArray();
                java.util.Set<String> seen = new java.util.HashSet<>();
                if ("all".equals(provider) || "moviebox".equals(provider)) {
                    for (JSONObject it : api.searchMovieBox(term, page)) {
                        String key = it.optString("provider", "moviebox") + ":" + it.optString("id");
                        if (seen.add(key)) items.put(it);
                    }
                }
                if ("all".equals(provider) || "dramachi".equals(provider)) {
                    for (JSONObject it : api.searchDramachi(term)) {
                        String key = it.optString("provider", "dramachi") + ":" + it.optString("id");
                        if (seen.add(key)) items.put(it);
                    }
                }
                sendJson(out, 200, new JSONObject().put("items", items).toString());
                return;
            }
            if ("/api/moviebox/details".equals(path)) {
                String id = q.get("id");
                String provider = q.containsKey("provider") ? q.get("provider") : "moviebox";
                if (id == null || id.isEmpty()) {
                    sendJson(out, 400, "{\"error\":\"Missing id\"}");
                    return;
                }
                String json = "dramachi".equals(provider)
                    ? api.fetchDramachiDetailsJson(id)
                    : api.fetchDetailsJson(id);
                sendJson(out, 200, json);
                return;
            }
            if ("/api/moviebox/streams".equals(path)) {
                String id = q.get("id");
                String provider = q.containsKey("provider") ? q.get("provider") : "moviebox";
                int se = parseIntOr(q.get("se"), 0);
                int ep = parseIntOr(q.get("ep"), 0);
                if (id == null || id.isEmpty()) {
                    sendJson(out, 400, "{\"error\":\"Missing id\"}");
                    return;
                }
                String json = "dramachi".equals(provider)
                    ? api.fetchDramachiStreamsJson(id, se > 0 ? se : 1, ep > 0 ? ep : 1)
                    : api.fetchStreamsJson(id, se, ep);
                sendJson(out, 200, json);
                return;
            }
            if ("/api/tv/playlists".equals(path)) {
                sendJson(out, 200, api.fetchTvPlaylistsJson());
                return;
            }
            if ("/api/tv/channels".equals(path)) {
                String pl = q.containsKey("playlist") && !q.get("playlist").isEmpty()
                    ? q.get("playlist")
                    : "builtin://verified-tv";
                String refreshParam = q.get("refresh");
                boolean forceRefresh = "1".equals(refreshParam) || "true".equalsIgnoreCase(refreshParam);
                sendJson(out, 200, api.fetchTvChannelsJson(pl, forceRefresh));
                return;
            }
            if ("/api/addons/manifest".equals(path)) {
                String url = q.get("url");
                if (url == null || url.isEmpty()) {
                    sendJson(out, 400, "{\"error\":\"Missing manifest URL\"}");
                    return;
                }
                sendJson(out, 200, api.fetchAddonManifestJson(url));
                return;
            }
            if ("/api/addons/catalog".equals(path)) {
                String baseUrl = q.get("baseUrl");
                String type = q.containsKey("type") ? q.get("type") : "movie";
                String id = q.containsKey("id") ? q.get("id") : "top";
                sendJson(out, 200, api.fetchAddonCatalogJson(baseUrl, type, id));
                return;
            }
            if ("/api/proxy/image".equals(path)) {
                handleImageProxy(q.get("url"), out);
                return;
            }
            if ("/api/proxy/subtitle".equals(path)) {
                handleSubtitleProxy(q.get("url"), out);
                return;
            }
            if ("/api/proxy/stream".equals(path)) {
                handleStreamProxy(method, q.get("url"), q.get("cookie"), q.get("referer"), q.get("ua"), reqHeaders.get("range"), out);
                return;
            }
            if ("/api/proxy/download".equals(path)) {
                handleDownloadProxy(q.get("url"), q.get("filename"), q.get("cookie"), q.get("referer"), reqHeaders.get("range"), out);
                return;
            }
            if ("/api/inapp-downloads/capabilities".equals(path)) {
                sendJson(out, 200, "{\"nativeVault\":true,\"storageLabel\":\"App Private Vault\",\"transcodeH264\":false}");
                return;
            }
            if ("/api/inapp-downloads/list".equals(path)) {
                sendJson(out, 200, buildVaultListJson());
                return;
            }
            if ("/api/inapp-downloads/start".equals(path)) {
                handleVaultStart(body, out);
                return;
            }
            if ("/api/inapp-downloads/delete".equals(path) || "/api/inapp-downloads/cancel".equals(path)) {
                handleVaultDelete(q.get("id"), out);
                return;
            }
            if ("/api/inapp-downloads/stream".equals(path)) {
                handleVaultStream(method, q.get("id"), reqHeaders.get("range"), out);
                return;
            }
            if ("/api/tv-cast/discover".equals(path)) {
                sendJson(out, 200, tvCast.discoverLocalTvsJson(1900));
                return;
            }
            if ("/api/tv-cast/lan-info".equals(path)) {
                String lanIp = TvCastEngine.getLanIpAddress();
                JSONObject info = new JSONObject();
                info.put("lanIp", lanIp != null ? lanIp : JSONObject.NULL);
                info.put("port", port);
                sendJson(out, 200, info.toString());
                return;
            }
            if ("/api/tv-cast/dlna-command".equals(path)) {
                sendJson(out, 200, tvCast.handleDlnaCommand(body));
                return;
            }
            if ("/api/local-fetch".equals(path)) {
                handleLocalFetch(body, out);
                return;
            }
            sendJson(out, 404, "{\"error\":\"Not found\"}");
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage().replace("\"", "'") : "Internal error";
            sendJson(out, 502, "{\"error\":\"" + msg + "\"}");
        }
    }

    private static String safeVaultId(String raw) {
        if (raw == null || raw.isEmpty()) return "video_" + System.currentTimeMillis();
        return raw.replaceAll("[^a-zA-Z0-9._-]+", "_");
    }

    private void loadVaultIndex() {
        if (vaultDir == null) return;
        File idx = new File(vaultDir, "downloads.json");
        if (!idx.exists()) return;
        try (FileInputStream fis = new FileInputStream(idx)) {
            String json = MovieBoxApi.readStreamToString(fis);
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String id = obj.optString("id", "");
                if (id.isEmpty()) continue;
                String st = obj.optString("status", "");
                File mp4 = new File(vaultDir, safeVaultId(id) + ".mp4");
                if ("downloading".equals(st) || "queued".equals(st)) {
                    obj.put("status", "failed");
                    obj.put("error", "Download interrupted");
                } else if ("completed".equals(st) && (!mp4.exists() || mp4.length() == 0)) {
                    obj.put("status", "failed");
                    obj.put("error", "Local file missing");
                }
                vaultItems.put(id, obj);
            }
        } catch (Exception ignored) {}
    }

    private void saveVaultIndex() {
        if (vaultDir == null) return;
        synchronized (vaultLock) {
            try {
                JSONArray arr = new JSONArray();
                for (JSONObject obj : vaultItems.values()) {
                    arr.put(obj);
                }
                File tmp = new File(vaultDir, "downloads.json.tmp");
                File dst = new File(vaultDir, "downloads.json");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(arr.toString().getBytes(StandardCharsets.UTF_8));
                }
                if (dst.exists()) dst.delete();
                tmp.renameTo(dst);
            } catch (Exception ignored) {}
        }
    }

    private String buildVaultListJson() {
        List<JSONObject> list = new ArrayList<>();
        for (JSONObject item : vaultItems.values()) {
            try {
                String copyStr;
                synchronized (item) {
                    copyStr = item.toString();
                }
                list.add(new JSONObject(copyStr));
            } catch (Exception ignored) {}
        }
        Collections.sort(list, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return Long.compare(b.optLong("addedAt", 0L), a.optLong("addedAt", 0L));
            }
        });
        JSONArray arr = new JSONArray();
        for (JSONObject obj : list) arr.put(obj);
        try {
            return new JSONObject().put("items", arr).toString();
        } catch (Exception e) {
            return "{\"items\":[]}";
        }
    }

    private void handleVaultStart(String body, OutputStream out) throws IOException {
        if (vaultDir == null) {
            sendJson(out, 500, "{\"error\":\"Private storage unavailable\"}");
            return;
        }
        try {
            JSONObject req = new JSONObject(body != null && !body.isEmpty() ? body : "{}");
            final String id = safeVaultId(req.optString("id", ""));
            final String title = req.optString("title", "Netflex Video");
            final String filename = req.optString("filename", "video.mp4");
            final String quality = req.optString("quality", "MP4");
            final String codec = req.optString("codec", "");
            final Object posterUrl = req.isNull("posterUrl") ? JSONObject.NULL : req.optString("posterUrl", null);
            final long estSize = req.optLong("sizeBytes", 0L);
            final String downloadUrl = req.optString("downloadUrl", "");
            final String sourceUrl = req.optString("url", "");
            final String cookie = req.optString("cookie", "");
            final String referer = req.optString("referer", "");

            if (sourceUrl.isEmpty()) {
                sendJson(out, 400, "{\"error\":\"Missing source url\"}");
                return;
            }

            File finalFile = new File(vaultDir, id + ".mp4");
            JSONObject existing = vaultItems.get(id);
            if (existing != null && "completed".equals(existing.optString("status")) && finalFile.exists() && finalFile.length() > 0) {
                sendJson(out, 200, new JSONObject().put("item", existing).toString());
                return;
            }
            if (activeTasks.containsKey(id)) {
                sendJson(out, 200, new JSONObject().put("item", existing != null ? existing : new JSONObject()).toString());
                return;
            }

            final JSONObject entry = new JSONObject();
            entry.put("id", id);
            entry.put("title", title);
            entry.put("filename", filename);
            entry.put("quality", quality);
            entry.put("codec", !codec.isEmpty() ? codec : JSONObject.NULL);
            entry.put("posterUrl", posterUrl != null ? posterUrl : JSONObject.NULL);
            entry.put("downloadUrl", downloadUrl);
            entry.put("sourceUrl", sourceUrl);
            entry.put("cookie", cookie);
            entry.put("referer", referer);
            entry.put("sizeBytes", estSize > 0 ? estSize : JSONObject.NULL);
            entry.put("downloadedBytes", 0L);
            entry.put("progress", 0);
            entry.put("status", "downloading");
            entry.put("storageType", "android-vault");
            entry.put("localStreamUrl", "/api/inapp-downloads/stream?id=" + URLEncoder.encode(id, "UTF-8"));
            entry.put("addedAt", System.currentTimeMillis());

            vaultItems.put(id, entry);
            saveVaultIndex();

            final VaultTask task = new VaultTask();
            activeTasks.put(id, task);

            downloadPool.execute(new Runnable() {
                @Override
                public void run() {
                    File partFile = new File(vaultDir, id + ".mp4.part");
                    File dstFile = new File(vaultDir, id + ".mp4");
                    HttpURLConnection conn = null;
                    try {
                        if (partFile.exists()) partFile.delete();
                        long total = estSize > 0 ? estSize : -1L;
                        long written = 0L;
                        long lastUpdate = 0L;
                        int attempts = 0;

                        while (!task.cancelled && attempts < 4) {
                            attempts++;
                            String rangeReq = written > 0 ? ("bytes=" + written + "-") : null;
                            if (conn != null) conn.disconnect();
                            conn = openStreamWithRedirect("GET", sourceUrl, cookie, referer, rangeReq, false);
                            int code = conn.getResponseCode();
                            if ((code == 403 || code == 406 || code == 428) && !isBcdnHost(sourceUrl)) {
                                conn.disconnect();
                                conn = openStreamWithRedirect("GET", sourceUrl, cookie, referer, rangeReq, true);
                                code = conn.getResponseCode();
                            }
                            if (code >= 400) {
                                if (code >= 500 && attempts < 4) {
                                    try { Thread.sleep(600); } catch (InterruptedException ignored) {}
                                    continue;
                                }
                                throw new IOException("Upstream HTTP " + code);
                            }

                            boolean appending = (code == 206 && written > 0);
                            if (!appending && written > 0) {
                                written = 0L;
                            }
                            long cl = conn.getContentLengthLong();
                            if (!appending && cl > 0) {
                                total = cl;
                            } else if (appending && total <= 0 && cl > 0) {
                                total = written + cl;
                            }
                            if (total > 0) {
                                synchronized (entry) {
                                    entry.put("sizeBytes", total);
                                }
                            }

                            try (InputStream is = conn.getInputStream();
                                 FileOutputStream fos = new FileOutputStream(partFile, appending)) {
                                byte[] buf = new byte[65536];
                                int n;
                                while (!task.cancelled && (n = is.read(buf)) != -1) {
                                    fos.write(buf, 0, n);
                                    written += n;
                                    long now = System.currentTimeMillis();
                                    if (now - lastUpdate > 350) {
                                        lastUpdate = now;
                                        synchronized (entry) {
                                            entry.put("downloadedBytes", written);
                                            if (total > 0) {
                                                entry.put("progress", Math.min(99, (int) ((written * 100L) / total)));
                                            }
                                        }
                                    }
                                }
                                fos.flush();
                            } catch (IOException readErr) {
                                if (attempts >= 4 || task.cancelled) throw readErr;
                                try { Thread.sleep(500); } catch (InterruptedException ignored) {}
                                continue;
                            }

                            if (total <= 0 || written >= total) {
                                break;
                            }
                            if (attempts >= 4) {
                                throw new IOException("Download incomplete (" + written + "/" + total + " bytes)");
                            }
                            try { Thread.sleep(500); } catch (InterruptedException ignored) {}
                        }

                        if (task.cancelled) {
                            partFile.delete();
                            return;
                        }
                        if (written <= 0 || (total > 0 && written < (long) (total * 0.99))) {
                            throw new IOException("Incomplete MP4 file");
                        }
                        if (dstFile.exists()) dstFile.delete();
                        if (!partFile.renameTo(dstFile)) {
                            throw new IOException("Failed to finalize app storage file");
                        }
                        synchronized (entry) {
                            entry.put("sizeBytes", written);
                            entry.put("downloadedBytes", written);
                            entry.put("progress", 100);
                            entry.put("status", "completed");
                            entry.remove("error");
                        }
                        saveVaultIndex();
                    } catch (Exception e) {
                        partFile.delete();
                        if (!task.cancelled) {
                            try {
                                synchronized (entry) {
                                    entry.put("status", "failed");
                                    entry.put("error", e.getMessage() != null ? e.getMessage() : "Download failed");
                                }
                                saveVaultIndex();
                            } catch (Exception ignored) {}
                        }
                    } finally {
                        if (conn != null) conn.disconnect();
                        activeTasks.remove(id);
                    }
                }
            });

            sendJson(out, 200, new JSONObject().put("item", entry).toString());
        } catch (Exception e) {
            sendJson(out, 400, "{\"error\":\"Invalid download payload\"}");
        }
    }

    private void handleVaultDelete(String rawId, OutputStream out) throws IOException {
        String id = safeVaultId(rawId);
        VaultTask task = activeTasks.remove(id);
        if (task != null) task.cancelled = true;
        vaultItems.remove(id);
        if (vaultDir != null) {
            new File(vaultDir, id + ".mp4").delete();
            new File(vaultDir, id + ".mp4.part").delete();
        }
        saveVaultIndex();
        sendJson(out, 200, "{\"ok\":true}");
    }

    private void handleVaultStream(String method, String rawId, String rangeHeader, OutputStream out) throws IOException {
        if (vaultDir == null || rawId == null || rawId.isEmpty()) {
            sendText(out, 404, "text/plain", "Not found");
            return;
        }
        String id = safeVaultId(rawId);
        File file = new File(vaultDir, id + ".mp4");
        if (!file.exists() || !file.isFile()) {
            sendText(out, 404, "text/plain", "Offline video not found");
            return;
        }
        long length = file.length();
        long start = 0L;
        long end = length > 0 ? length - 1L : 0L;
        boolean partial = false;

        if (rangeHeader != null && rangeHeader.startsWith("bytes=") && length > 0) {
            try {
                String spec = rangeHeader.substring("bytes=".length()).split(",")[0].trim();
                int dash = spec.indexOf('-');
                if (dash == 0) {
                    long suffix = Long.parseLong(spec.substring(1));
                    start = Math.max(0L, length - suffix);
                } else {
                    start = dash > 0 ? Long.parseLong(spec.substring(0, dash)) : 0L;
                    if (dash >= 0 && dash < spec.length() - 1) {
                        end = Long.parseLong(spec.substring(dash + 1));
                    }
                }
                if (start < 0L) start = 0L;
                if (end >= length) end = length - 1L;
                if (start <= end) partial = true;
            } catch (Exception ignored) {
                start = 0L;
                end = length > 0 ? length - 1L : 0L;
                partial = false;
            }
        }

        long contentLen = length > 0 ? (end - start + 1L) : 0L;
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(partial ? "206 Partial Content" : "200 OK").append("\r\n");
        hdr.append("Content-Type: video/mp4\r\n");
        hdr.append("Content-Length: ").append(contentLen).append("\r\n");
        if (partial) {
            hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(length).append("\r\n");
        }
        hdr.append("Accept-Ranges: bytes\r\n");
        hdr.append("Cache-Control: no-transform\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.flush();

        if (!"HEAD".equalsIgnoreCase(method) && contentLen > 0) {
            try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
                raf.seek(start);
                byte[] buf = new byte[65536];
                long remaining = contentLen;
                while (remaining > 0) {
                    int toRead = (int) Math.min(buf.length, remaining);
                    int n = raf.read(buf, 0, toRead);
                    if (n < 0) break;
                    out.write(buf, 0, n);
                    remaining -= n;
                }
                out.flush();
            } catch (IOException ignored) {
                // Client aborted range probe while seeking
            }
        }
    }

    private static String md5Key(String s) {
        try {
            byte[] dig = MessageDigest.getInstance("MD5").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(dig.length * 2);
            for (byte b : dig) sb.append(String.format(Locale.US, "%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(s.hashCode());
        }
    }

    private CachedImage readDiskImage(String rawUrl) {
        if (imgCacheDir == null) return null;
        File f = new File(imgCacheDir, md5Key(rawUrl) + ".bin");
        if (!f.exists() || f.length() < 4) return null;
        try (FileInputStream fis = new FileInputStream(f)) {
            ByteArrayOutputStream ctBuf = new ByteArrayOutputStream();
            int b;
            while ((b = fis.read()) != -1 && b != '\n') {
                ctBuf.write(b);
            }
            String ct = ctBuf.toString("UTF-8");
            if (ct.isEmpty()) ct = "image/jpeg";
            ByteArrayOutputStream dataBuf = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) dataBuf.write(buf, 0, n);
            byte[] data = dataBuf.toByteArray();
            if (data.length == 0) return null;
            return new CachedImage(ct, data);
        } catch (Exception e) {
            return null;
        }
    }

    private void writeDiskImage(String rawUrl, String ct, byte[] data) {
        if (imgCacheDir == null || data == null || data.length == 0) return;
        File f = new File(imgCacheDir, md5Key(rawUrl) + ".bin");
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write((ct + "\n").getBytes(StandardCharsets.UTF_8));
            fos.write(data);
        } catch (Exception ignored) {}
    }

    private HttpURLConnection openImageConnWithRedirect(String rawUrl, boolean movieBoxMode) throws IOException {
        String curUrl = rawUrl;
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(curUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8");
            if (movieBoxMode) {
                conn.setRequestProperty("User-Agent", api.getUserAgent());
                conn.setRequestProperty("Referer", MovieBoxApi.STREAM_REFERER);
            } else {
                conn.setRequestProperty("User-Agent", MovieBoxApi.BROWSER_UA);
            }
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) return conn;
                curUrl = new URL(new URL(curUrl), loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many image redirects");
    }

    private void handleImageProxy(String rawUrl, OutputStream out) throws IOException {
        if (rawUrl == null || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Invalid image URL");
            return;
        }
        CachedImage cached;
        synchronized (imageCache) {
            cached = imageCache.get(rawUrl);
        }
        if (cached == null) {
            cached = readDiskImage(rawUrl);
            if (cached != null) {
                synchronized (imageCache) {
                    imageCache.put(rawUrl, cached);
                }
            }
        }
        if (cached != null) {
            String hdr = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + cached.contentType + "\r\n"
                + "Content-Length: " + cached.data.length + "\r\n"
                + "Cache-Control: public, max-age=604800, immutable\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Connection: close\r\n\r\n";
            out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
            out.write(cached.data);
            out.flush();
            return;
        }
        HttpURLConnection conn = null;
        boolean acquired = false;
        try {
            imageFetchSlots.acquire();
            acquired = true;
            boolean movieBoxHost = isMovieBoxHost(rawUrl);
            conn = openImageConnWithRedirect(rawUrl, movieBoxHost);
            int code = conn.getResponseCode();
            if ((code == 403 || code == 429) && movieBoxHost) {
                conn.disconnect();
                conn = openImageConnWithRedirect(rawUrl, false);
                code = conn.getResponseCode();
            }
            if (code >= 400 && rawUrl.contains("?x-oss-process=")) {
                conn.disconnect();
                String stripped = rawUrl.split("\\?")[0];
                conn = openImageConnWithRedirect(stripped, false);
                code = conn.getResponseCode();
            }
            if (code >= 400) {
                sendText(out, code, "text/plain", "Image fetch failed");
                return;
            }
            String ct = conn.getContentType();
            if (ct == null || ct.isEmpty()) ct = guessMime(rawUrl);
            if ("application/octet-stream".equalsIgnoreCase(ct)) ct = "image/png";
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            try (InputStream is = conn.getInputStream()) {
                while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            }
            byte[] data = baos.toByteArray();
            if (data.length > 0 && data.length <= 2 * 1024 * 1024) {
                synchronized (imageCache) {
                    imageCache.put(rawUrl, new CachedImage(ct, data));
                }
                writeDiskImage(rawUrl, ct, data);
            }
            String hdr = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + ct + "\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: public, max-age=604800, immutable\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Connection: close\r\n\r\n";
            out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
            out.write(data);
            out.flush();
        } catch (Exception e) {
            try { sendText(out, 502, "text/plain", "Image proxy error"); } catch (Exception ignored) {}
        } finally {
            if (conn != null) conn.disconnect();
            if (acquired) imageFetchSlots.release();
        }
    }

    private void handleSubtitleProxy(String rawUrl, OutputStream out) throws IOException {
        if (rawUrl == null || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Invalid subtitle URL");
            return;
        }
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(rawUrl).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", api.getUserAgent());
            int code = conn.getResponseCode();
            if (code >= 400) {
                sendText(out, code, "text/plain", "Subtitle fetch failed");
                return;
            }
            String text = MovieBoxApi.readStreamToString(conn.getInputStream());
            String clean = text.replace("\uFEFF", "").replace("\r\n", "\n").replace("\r", "\n");
            String converted = clean.replaceAll("(\\d{2}:\\d{2}:\\d{2}),(\\d{3})", "$1.$2");
            String vtt = converted.startsWith("WEBVTT") ? converted : ("WEBVTT\n\n" + converted);
            sendText(out, 200, "text/vtt; charset=utf-8", vtt);
        } catch (Exception e) {
            sendText(out, 502, "text/plain", "Subtitle error");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isBcdnHost(String rawUrl) {
        try {
            String host = new URL(rawUrl).getHost().toLowerCase(Locale.US);
            return "hakunaymatata.com".equals(host) || host.endsWith(".hakunaymatata.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isMovieBoxHost(String rawUrl) {
        try {
            String host = new URL(rawUrl).getHost().toLowerCase(Locale.US);
            return host.endsWith(".hakunaymatata.com")
                || host.endsWith(".aoneroom.com")
                || host.endsWith(".inmoviebox.com")
                || host.endsWith(".nodeobjects.com");
        } catch (Exception e) {
            return false;
        }
    }

    private HttpURLConnection openStreamWithRedirect(
        String method, String rawUrl, String cookie, String referer, String rangeHeader, boolean useBrowserUa
    ) throws IOException {
        return openStreamWithRedirect(method, rawUrl, cookie, referer, null, rangeHeader, useBrowserUa ? MovieBoxApi.BROWSER_UA : null);
    }

    private static boolean isWebMovieBoxRequest(String rawUrl, String referer) {
        if (referer != null && referer.toLowerCase(Locale.US).contains("officialmoviebox.com")) {
            return true;
        }
        try {
            String host = new URL(rawUrl).getHost().toLowerCase(Locale.US);
            return host.startsWith("bcdnxw.");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isPresignedObjectUrl(String rawUrl) {
        return rawUrl != null && (rawUrl.contains("X-Amz-Signature=") || rawUrl.contains(".r2.cloudflarestorage.com"));
    }

    private static boolean isJioCdnTarget(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            String host = new URL(rawUrl).getHost().toLowerCase(Locale.US);
            return "cdn.jio.com".equals(host) || host.endsWith(".cdn.jio.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isLiveStreamCandidate(String rawUrl) {
        if (rawUrl == null) return false;
        int q = rawUrl.indexOf('?');
        String clean = (q >= 0 ? rawUrl.substring(0, q) : rawUrl).toLowerCase(Locale.US);
        return clean.endsWith(".m3u8")
            || clean.endsWith(".mpd")
            || clean.endsWith(".ts")
            || clean.endsWith(".m4s")
            || clean.endsWith(".cmfv")
            || clean.endsWith(".cmfa")
            || clean.endsWith(".aac")
            || clean.endsWith(".woff2");
    }

    private static String attachJioHdneaQueryIfNeeded(String rawUrl, String cookie, boolean forceJio) {
        if (rawUrl == null || cookie == null || cookie.isEmpty()) return rawUrl;
        Matcher m = Pattern.compile("__hdnea__=[^\\s&;\"']+").matcher(cookie);
        if (!m.find()) return rawUrl;
        try {
            if (!forceJio && !isJioCdnTarget(rawUrl)) return rawUrl;
            String cleaned = rawUrl.replaceAll("([?&])__hdnea__=[^&#]*(&?)", "$1");
            cleaned = cleaned.replace("?&", "?").replaceAll("[?&]$", "");
            String sep = cleaned.contains("?") ? "&" : "?";
            return cleaned + sep + m.group(0);
        } catch (Exception e) {
            return rawUrl;
        }
    }

    private HttpURLConnection openStreamWithRedirect(
        String method, String rawUrl, String cookie, String referer, String explicitUa, String rangeHeader, String fallbackUa
    ) throws IOException {
        boolean webMovieBox = isWebMovieBoxRequest(rawUrl, referer);
        boolean movieBoxHost = !webMovieBox && isMovieBoxHost(rawUrl);
        boolean originIsJio = isJioCdnTarget(rawUrl);
        String uaToUse = movieBoxHost
            ? api.getUserAgent()
            : (explicitUa != null && !explicitUa.isEmpty())
                ? explicitUa
                : (fallbackUa != null && !fallbackUa.isEmpty())
                    ? fallbackUa
                    : MovieBoxApi.BROWSER_UA;
        String effectiveInputUrl = attachJioHdneaQueryIfNeeded(rawUrl, cookie, originIsJio);
        String cacheKey = uaToUse + ":" + effectiveInputUrl;
        String curUrl = effectiveInputUrl;
        CachedRedirect cachedRedir = redirectCache.get(cacheKey);
        if (cachedRedir != null) {
            if (System.currentTimeMillis() < cachedRedir.expiresAt) {
                curUrl = cachedRedir.finalUrl;
            } else {
                redirectCache.remove(cacheKey);
            }
        }
        String reqMethod = "HEAD".equalsIgnoreCase(method) ? "HEAD" : "GET";
        boolean isLive = isLiveStreamCandidate(rawUrl) || isJioCdnTarget(rawUrl);
        int connectMs = isLive ? 8000 : 12000;
        int readMs = isLive ? 15000 : 45000;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(curUrl).openConnection();
            conn.setRequestMethod(reqMethod);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectMs);
            conn.setReadTimeout(readMs);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Encoding", "identity");
            boolean curWebMovieBox = isWebMovieBoxRequest(curUrl, referer);
            boolean curMovieBoxHost = !curWebMovieBox && isMovieBoxHost(curUrl);
            String chosenUa = curMovieBoxHost ? api.getUserAgent() : uaToUse;
            conn.setRequestProperty("User-Agent", chosenUa);
            if ((curWebMovieBox || !isBcdnHost(curUrl)) && !isPresignedObjectUrl(curUrl)) {
                if (referer != null && !referer.isEmpty()) {
                    conn.setRequestProperty("Referer", referer);
                    String lowerCur = curUrl.toLowerCase(Locale.US);
                    boolean isNativePlayerUa = chosenUa.startsWith("plaYtv/") || isJioCdnTarget(curUrl);
                    if (!curMovieBoxHost && !isNativePlayerUa
                        && (lowerCur.contains(".m3u8") || lowerCur.contains(".ts") || lowerCur.contains(".woff2") || lowerCur.contains(".m4s"))) {
                        try {
                            URL refUrl = new URL(referer);
                            conn.setRequestProperty("Origin", refUrl.getProtocol() + "://" + refUrl.getAuthority());
                        } catch (Exception ignored) {}
                    }
                }
            }
            if (!isPresignedObjectUrl(curUrl) && cookie != null && !cookie.isEmpty() && !cookie.toLowerCase(Locale.US).startsWith("error code:")) {
                conn.setRequestProperty("Cookie", cookie);
            }
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                conn.setRequestProperty("Range", rangeHeader);
            }
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) return conn;
                curUrl = new URL(new URL(curUrl), loc).toString();
                curUrl = attachJioHdneaQueryIfNeeded(curUrl, cookie, originIsJio);
                continue;
            }
            boolean isManifestUrl = rawUrl.toLowerCase(Locale.US).contains(".m3u8")
                || curUrl.toLowerCase(Locale.US).contains(".m3u8")
                || rawUrl.toLowerCase(Locale.US).contains(".mpd")
                || curUrl.toLowerCase(Locale.US).contains(".mpd");
            if (!isManifestUrl && !curUrl.equals(rawUrl) && code < 400) {
                if (redirectCache.size() > 150) redirectCache.clear();
                redirectCache.put(cacheKey, new CachedRedirect(curUrl, System.currentTimeMillis() + 3 * 60 * 1000L));
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private void handleStreamProxy(
        String method, String rawUrl, String cookie, String referer, String customUa, String rangeHeader, OutputStream out
    ) throws IOException {
        if (rawUrl == null || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Invalid stream URL");
            return;
        }
        HttpURLConnection conn = null;
        try {
            int code = 502;
            boolean webMovieBox = isWebMovieBoxRequest(rawUrl, referer);
            boolean jioTarget = isJioCdnTarget(rawUrl);
            String effectiveUa = customUa;
            String effectiveReferer = referer;
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    if (conn != null) conn.disconnect();
                    effectiveUa = customUa;
                    effectiveReferer = referer;
                    conn = openStreamWithRedirect(method, rawUrl, cookie, effectiveReferer, effectiveUa, rangeHeader, null);
                    code = conn.getResponseCode();
                    if ((code == 403 || code == 406 || code == 428) && (webMovieBox || (!isBcdnHost(rawUrl) && !isMovieBoxHost(rawUrl)))) {
                        String retryUa = jioTarget
                            ? "plaYtv/7.1.5 (Linux;Android 14) ExoPlayerLib/2.11.7"
                            : "VLC/3.0.20 LibVLC/3.0.20";
                        if (!retryUa.equals(effectiveUa)) {
                            conn.disconnect();
                            effectiveUa = retryUa;
                            conn = openStreamWithRedirect(method, rawUrl, cookie, effectiveReferer, effectiveUa, rangeHeader, retryUa);
                            code = conn.getResponseCode();
                        }
                        if (jioTarget && (code == 403 || code == 406) && effectiveReferer != null && !effectiveReferer.isEmpty()) {
                            conn.disconnect();
                            effectiveReferer = "";
                            conn = openStreamWithRedirect(method, rawUrl, cookie, "", effectiveUa, rangeHeader, retryUa);
                            code = conn.getResponseCode();
                        }
                    }
                    if (code < 500) break;
                } catch (IOException retryErr) {
                    if (attempt == 1) throw retryErr;
                }
            }
            if (conn == null || code >= 400) {
                sendText(out, code, "text/plain", "Upstream HTTP " + code);
                return;
            }
            String finalUrl = conn.getURL().toString();
            String ct = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.US) : "application/octet-stream";
            String lowerFinal = finalUrl.toLowerCase(Locale.US);
            String lowerRaw = rawUrl.toLowerCase(Locale.US);
            boolean isExplicitHls = lowerFinal.contains(".m3u8")
                || lowerRaw.contains(".m3u8")
                || ct.contains("mpegurl");
            boolean isExplicitDash = lowerFinal.contains(".mpd")
                || lowerRaw.contains(".mpd")
                || ct.contains("dash+xml");
            long contentLen = conn.getContentLengthLong();
            boolean maybeExtLessManifest = !isExplicitHls && !isExplicitDash
                && !lowerFinal.matches(".*\\.(mp4|mkv|webm|ts|m4s|woff2|aac|mp3|png|jpg|jpeg|webp|key)(\\?.*)?$")
                && (ct.contains("text/plain") || ct.contains("application/octet-stream") || ct.contains("text/html") || ct.contains("xml"))
                && ((contentLen > 0 && contentLen < 512L * 1024L) || contentLen == -1L);

            InputStream rawStream = null;
            if (!"HEAD".equalsIgnoreCase(method) || isExplicitHls || isExplicitDash || maybeExtLessManifest) {
                rawStream = conn.getInputStream();
                if ("gzip".equalsIgnoreCase(conn.getContentEncoding())) {
                    rawStream = new java.util.zip.GZIPInputStream(rawStream);
                }
            }

            if (isExplicitHls) {
                String text = MovieBoxApi.readStreamToString(rawStream);
                String trimmed = text.replaceFirst("^\\uFEFF", "").trim();
                if (!trimmed.startsWith("#EXTM3U") && (ct.contains("text/html") || trimmed.startsWith("<"))) {
                    sendText(out, 502, "text/plain", "Upstream returned HTML instead of HLS manifest");
                    return;
                }
                String rewritten = rewriteM3u8(text, finalUrl, cookie, effectiveReferer, effectiveUa);
                sendText(out, 200, "application/vnd.apple.mpegurl; charset=utf-8", rewritten, "no-store");
                return;
            }

            if (isExplicitDash) {
                String text = MovieBoxApi.readStreamToString(rawStream);
                String trimmed = text.replaceFirst("^\\uFEFF", "").trim();
                if (!trimmed.contains("<MPD") && ct.contains("text/html")) {
                    sendText(out, 502, "text/plain", "Upstream returned HTML instead of DASH manifest");
                    return;
                }
                String rewritten = rewriteMpd(text, finalUrl, cookie, effectiveReferer, effectiveUa);
                sendText(out, 200, "application/dash+xml; charset=utf-8", rewritten, "no-store");
                return;
            }

            if (maybeExtLessManifest) {
                ByteArrayOutputStream peekBos = new ByteArrayOutputStream();
                byte[] pbuf = new byte[16384];
                InputStream is = rawStream;
                int firstN = is.read(pbuf);
                if (firstN > 0) {
                    peekBos.write(pbuf, 0, firstN);
                }
                String firstStr = new String(peekBos.toByteArray(), StandardCharsets.UTF_8)
                    .replaceFirst("^\\uFEFF", "").trim();
                boolean looksLikeM3u8 = firstStr.startsWith("#EXTM3U");
                boolean looksLikeDash = firstStr.startsWith("<MPD")
                    || (firstStr.startsWith("<?xml") && firstStr.contains("<MPD"));

                if (looksLikeM3u8 || looksLikeDash) {
                    int pn;
                    while (peekBos.size() < 1024 * 1024 && (pn = is.read(pbuf)) != -1) {
                        peekBos.write(pbuf, 0, pn);
                    }
                    is.close();
                    String fullStr = new String(peekBos.toByteArray(), StandardCharsets.UTF_8);
                    if (looksLikeDash || fullStr.contains("<MPD")) {
                        String rewritten = rewriteMpd(fullStr, finalUrl, cookie, effectiveReferer, effectiveUa);
                        sendText(out, 200, "application/dash+xml; charset=utf-8", rewritten, "no-store");
                        return;
                    }
                    String rewritten = rewriteM3u8(fullStr, finalUrl, cookie, effectiveReferer, effectiveUa);
                    sendText(out, 200, "application/vnd.apple.mpegurl; charset=utf-8", rewritten, "no-store");
                    return;
                }

                byte[] peekBytes = peekBos.toByteArray();
                StringBuilder phdr = new StringBuilder();
                phdr.append("HTTP/1.1 ").append(code).append(" OK\r\n");
                phdr.append("Content-Type: ").append(ct).append("\r\n");
                if (contentLen >= 0) {
                    phdr.append("Content-Length: ").append(contentLen).append("\r\n");
                }
                phdr.append("Accept-Ranges: bytes\r\n");
                phdr.append("Access-Control-Allow-Origin: *\r\n");
                phdr.append("Connection: close\r\n\r\n");
                out.write(phdr.toString().getBytes(StandardCharsets.ISO_8859_1));
                if (peekBytes.length > 0) out.write(peekBytes);
                int pn;
                while ((pn = is.read(pbuf)) != -1) {
                    out.write(pbuf, 0, pn);
                }
                is.close();
                out.flush();
                return;
            }

            if (lowerFinal.contains(".mpd")
                || lowerRaw.contains(".mpd")
                || ct.contains("dash+xml")) {
                String text = MovieBoxApi.readStreamToString(rawStream);
                String rewritten = rewriteMpd(text, finalUrl, cookie, effectiveReferer, effectiveUa);
                sendText(out, 200, "application/dash+xml; charset=utf-8", rewritten, "no-store");
                return;
            }

            String statusText = (code == 206) ? "Partial Content" : "OK";
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code).append(" ").append(statusText).append("\r\n");
            hdr.append("Content-Type: ").append(conn.getContentType() != null ? conn.getContentType() : "video/mp4").append("\r\n");
            String cl = conn.getHeaderField("Content-Length");
            if (cl != null) hdr.append("Content-Length: ").append(cl).append("\r\n");
            String cr = conn.getHeaderField("Content-Range");
            if (cr != null) hdr.append("Content-Range: ").append(cr).append("\r\n");
            String ar = conn.getHeaderField("Accept-Ranges");
            hdr.append("Accept-Ranges: ").append(ar != null ? ar : "bytes").append("\r\n");
            hdr.append("Access-Control-Allow-Origin: *\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.ISO_8859_1));
            out.flush();

            if (!"HEAD".equalsIgnoreCase(method) && rawStream != null) {
                try (InputStream is = rawStream) {
                    byte[] buf = new byte[131072];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                    out.flush();
                }
            } else if (rawStream != null) {
                try { rawStream.close(); } catch (Exception ignored) {}
            }
        } catch (Exception e) {
            try { sendText(out, 502, "text/plain", "Stream proxy error"); } catch (Exception ignored) {}
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void handleDownloadProxy(
        String rawUrl, String filename, String cookie, String referer, String rangeHeader, OutputStream out
    ) throws IOException {
        if (rawUrl == null || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            sendText(out, 400, "text/plain", "Invalid download URL");
            return;
        }
        String cleanName = (filename != null && !filename.trim().isEmpty())
            ? filename.replaceAll("[^\\w.\\- ]+", "_") : "netflex_video.mp4";
        if (!cleanName.endsWith(".mp4")) cleanName = cleanName + ".mp4";

        HttpURLConnection conn = null;
        try {
            conn = openStreamWithRedirect("GET", rawUrl, cookie, referer, rangeHeader, false);
            int code = conn.getResponseCode();
            if (code >= 400) {
                sendText(out, code, "text/plain", "Download failed");
                return;
            }
            String statusText = (code == 206) ? "Partial Content" : "OK";
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code).append(" ").append(statusText).append("\r\n");
            hdr.append("Content-Disposition: attachment; filename=\"").append(cleanName).append("\"\r\n");
            hdr.append("Content-Type: ").append(conn.getContentType() != null ? conn.getContentType() : "video/mp4").append("\r\n");
            String cl = conn.getHeaderField("Content-Length");
            if (cl != null) hdr.append("Content-Length: ").append(cl).append("\r\n");
            String cr = conn.getHeaderField("Content-Range");
            if (cr != null) hdr.append("Content-Range: ").append(cr).append("\r\n");
            hdr.append("Accept-Ranges: bytes\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.ISO_8859_1));

            try (InputStream is = conn.getInputStream()) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                out.flush();
            }
        } catch (Exception e) {
            try { sendText(out, 502, "text/plain", "Download error"); } catch (Exception ignored) {}
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String buildProxyUrl(String target, String cookie, String referer) {
        return buildProxyUrl(target, cookie, referer, null);
    }

    private static String buildProxyUrl(String target, String cookie, String referer, String ua) {
        try {
            StringBuilder sb = new StringBuilder("/api/proxy/stream?url=");
            sb.append(URLEncoder.encode(target, "UTF-8"));
            if (cookie != null && !cookie.isEmpty()) sb.append("&cookie=").append(URLEncoder.encode(cookie, "UTF-8"));
            if (referer != null && !referer.isEmpty()) sb.append("&referer=").append(URLEncoder.encode(referer, "UTF-8"));
            if (ua != null && !ua.isEmpty()) sb.append("&ua=").append(URLEncoder.encode(ua, "UTF-8"));
            return sb.toString();
        } catch (Exception e) {
            return target;
        }
    }

    private static String buildDashTemplateProxyUrl(String tpl, String cookie, String referer, String ua) {
        List<String> tokens = new ArrayList<>();
        Matcher m = Pattern.compile("\\$(?:RepresentationID|Number|SubNumber|Time|Bandwidth)(?:%0\\d+d)?\\$").matcher(tpl);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String marker = "__DASHTPL_" + tokens.size() + "__";
            tokens.add(m.group(0));
            m.appendReplacement(sb, marker);
        }
        m.appendTail(sb);
        String proxied = buildProxyUrl(sb.toString(), cookie, referer, ua);
        for (int i = 0; i < tokens.size(); i++) {
            proxied = proxied.replace("__DASHTPL_" + i + "__", tokens.get(i));
        }
        return proxied;
    }

    private static String resolveRel(String base, String rel) {
        try {
            return new URL(new URL(base), rel).toString();
        } catch (Exception e) {
            try {
                return URI.create(base).resolve(rel).toString();
            } catch (Exception ignored) {
                return rel;
            }
        }
    }

    private static String rewriteM3u8(String text, String baseUrl, String cookie, String referer, String ua) {
        StringBuilder out = new StringBuilder();
        String[] lines = text.split("\\r?\\n");
        Pattern uriPat = Pattern.compile("URI=\"([^\"]+)\"");
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) {
                Matcher m = uriPat.matcher(line);
                StringBuffer sb = new StringBuffer();
                while (m.find()) {
                    String abs = resolveRel(baseUrl, m.group(1));
                    m.appendReplacement(sb, Matcher.quoteReplacement("URI=\"" + buildProxyUrl(abs, cookie, referer, ua) + "\""));
                }
                m.appendTail(sb);
                out.append(sb.toString());
            } else {
                out.append(buildProxyUrl(resolveRel(baseUrl, trimmed), cookie, referer, ua));
            }
            if (i < lines.length - 1) out.append("\n");
        }
        return out.toString();
    }

    private static String resolveMpdBaseValue(String parentBase, String rawInner, boolean hasSegmentTpl) {
        String inner = rawInner.trim().replace("&amp;", "&");
        String resolved = (inner.startsWith("http://") || inner.startsWith("https://"))
            ? inner
            : resolveRel(parentBase, inner);
        if (hasSegmentTpl && !resolved.contains("?") && !resolved.contains("#") && !resolved.endsWith("/")) {
            String lower = resolved.toLowerCase(Locale.US);
            if (!lower.matches(".*\\.(mpd|mp4|m4s|cmfv|cmfa|ts|webm)$")) {
                resolved = resolved + "/";
            }
        }
        return resolved;
    }

    private static String rewriteMpdAttributes(String tagText, String currentBase, String cookie, String referer, String ua) {
        Pattern attrPat = Pattern.compile("(initialization|media|sourceURL)=([\"'])([^\"']+)\\2");
        Matcher am = attrPat.matcher(tagText);
        if (!am.find()) return tagText;
        am.reset();
        StringBuffer sb = new StringBuffer();
        while (am.find()) {
            String attr = am.group(1);
            String quote = am.group(2);
            String val = am.group(3).replace("&amp;", "&");
            String abs = (val.startsWith("http://") || val.startsWith("https://"))
                ? val
                : resolveRel(currentBase, val);
            String proxied = buildDashTemplateProxyUrl(abs, cookie, referer, ua).replace("&", "&amp;");
            am.appendReplacement(sb, Matcher.quoteReplacement(attr + "=" + quote + proxied + quote));
        }
        am.appendTail(sb);
        return sb.toString();
    }

    private static String rewriteMpd(String text, String finalUrl, String cookie, String referer, String ua) {
        boolean hasSegTpl = text.contains("<SegmentTemplate") || text.contains("<SegmentURL");
        List<String> baseStack = new ArrayList<>();
        baseStack.add(finalUrl);

        StringBuilder out = new StringBuilder(text.length() + 1024);
        Pattern tokenPat = Pattern.compile(
            "<BaseURL(?:\\s+[^>]*)?>([\\s\\S]*?)</BaseURL>|<[^>]+>",
            Pattern.CASE_INSENSITIVE
        );
        Matcher m = tokenPat.matcher(text);
        int lastIdx = 0;
        while (m.find()) {
            out.append(text, lastIdx, m.start());
            lastIdx = m.end();
            String tok = m.group(0);
            String baseInner = m.group(1);
            if (baseInner != null) {
                String parentBase = baseStack.get(baseStack.size() - 1);
                String resolvedBase = resolveMpdBaseValue(parentBase, baseInner, hasSegTpl);
                baseStack.set(baseStack.size() - 1, resolvedBase);
                String lowerResolved = resolvedBase.toLowerCase(Locale.US);
                boolean looksLikeMediaFile = lowerResolved.matches(".*\\.(mp4|m4s|m4v|m4a|cmfv|cmfa|ts|webm|aac|mp3)(\\?.*)?$");
                if (!hasSegTpl || looksLikeMediaFile) {
                    out.append("<BaseURL>")
                       .append(buildProxyUrl(resolvedBase, cookie, referer, ua).replace("&", "&amp;"))
                       .append("</BaseURL>");
                }
                continue;
            }

            if (tok.startsWith("<?") || tok.startsWith("<!")) {
                out.append(tok);
                continue;
            }

            if (tok.startsWith("</")) {
                if (baseStack.size() > 1) {
                    baseStack.remove(baseStack.size() - 1);
                }
                out.append(tok);
                continue;
            }

            boolean selfClosing = tok.endsWith("/>");
            String currentBase = baseStack.get(baseStack.size() - 1);
            if (!selfClosing) {
                baseStack.add(currentBase);
            }
            out.append(rewriteMpdAttributes(tok, currentBase, cookie, referer, ua));
        }
        if (lastIdx < text.length()) {
            out.append(text, lastIdx, text.length());
        }
        return out.toString();
    }

    private void handleStatic(String reqPath, String rangeHeader, OutputStream out) throws IOException {
        String clean = reqPath.replaceAll("\\.\\.+", "");
        if ("/".equals(clean) || clean.isEmpty()) clean = "/index.html";
        String assetPath = "www" + clean;
        InputStream is = null;
        try {
            is = assets.open(assetPath);
        } catch (IOException e) {
            assetPath = "www/index.html";
            is = assets.open(assetPath);
        }
        byte[] data;
        try (InputStream bis = new BufferedInputStream(is)) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = bis.read(buf)) != -1) baos.write(buf, 0, n);
            data = baos.toByteArray();
        }
        String ct = guessMime(assetPath);
        String cacheControl = assetPath.startsWith("www/assets/")
            ? "public, max-age=3600"
            : "no-cache";

        if (rangeHeader != null && rangeHeader.startsWith("bytes=") && data.length > 0) {
            try {
                String spec = rangeHeader.substring("bytes=".length()).split(",")[0].trim();
                int dash = spec.indexOf('-');
                int start = dash > 0 ? Integer.parseInt(spec.substring(0, dash)) : 0;
                int end = (dash >= 0 && dash < spec.length() - 1)
                    ? Integer.parseInt(spec.substring(dash + 1))
                    : (data.length - 1);
                if (start < 0) start = 0;
                if (end >= data.length) end = data.length - 1;
                if (start <= end) {
                    int len = end - start + 1;
                    String hdr = "HTTP/1.1 206 Partial Content\r\n"
                        + "Content-Type: " + ct + "\r\n"
                        + "Content-Length: " + len + "\r\n"
                        + "Content-Range: bytes " + start + "-" + end + "/" + data.length + "\r\n"
                        + "Accept-Ranges: bytes\r\n"
                        + "Cache-Control: " + cacheControl + "\r\n"
                        + "Connection: close\r\n\r\n";
                    out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
                    out.write(data, start, len);
                    out.flush();
                    return;
                }
            } catch (Exception ignored) {}
        }

        String hdr = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: " + ct + "\r\n"
            + "Content-Length: " + data.length + "\r\n"
            + "Accept-Ranges: bytes\r\n"
            + "Cache-Control: " + cacheControl + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
        out.write(data);
        out.flush();
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs") || p.endsWith(".cjs")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".mp4")) return "video/mp4";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    private static void sendJson(OutputStream out, int status, String json) throws IOException {
        sendText(out, status, "application/json; charset=utf-8", json);
    }

    private static String reasonPhrase(int status) {
        switch (status) {
            case 200: return "OK";
            case 206: return "Partial Content";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            case 503: return "Service Unavailable";
            default: return "Status " + status;
        }
    }

    private static void sendText(OutputStream out, int status, String contentType, String body) throws IOException {
        sendText(out, status, contentType, body, null);
    }

    private static void sendText(OutputStream out, int status, String contentType, String body, String cacheControl) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(status).append(" ").append(reasonPhrase(status)).append("\r\n");
        hdr.append("Content-Type: ").append(contentType).append("\r\n");
        hdr.append("Content-Length: ").append(bytes.length).append("\r\n");
        if (cacheControl != null && !cacheControl.isEmpty()) {
            hdr.append("Cache-Control: ").append(cacheControl).append("\r\n");
        }
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(bytes);
        out.flush();
    }

    private static Map<String, String> parseQuery(String raw) {
        Map<String, String> map = new HashMap<>();
        if (raw == null || raw.isEmpty()) return map;
        for (String pair : raw.split("&")) {
            if (pair.isEmpty()) continue;
            int eq = pair.indexOf('=');
            try {
                String k = eq >= 0 ? URLDecoder.decode(pair.substring(0, eq), "UTF-8") : URLDecoder.decode(pair, "UTF-8");
                String v = eq >= 0 ? URLDecoder.decode(pair.substring(eq + 1), "UTF-8") : "";
                map.put(k, v);
            } catch (Exception ignored) {}
        }
        return map;
    }

    private static boolean isBlockedPrivateHost(String host) {
        if (host == null) return true;
        String h = host.trim().toLowerCase(Locale.US);
        if (h.startsWith("[") && h.endsWith("]")) {
            h = h.substring(1, h.length() - 1);
        }
        if (h.isEmpty() || "localhost".equals(h) || "::1".equals(h) || h.endsWith(".local")) {
            return true;
        }
        String[] parts = h.split("\\.");
        if (parts.length == 4) {
            try {
                int a = Integer.parseInt(parts[0]);
                int b = Integer.parseInt(parts[1]);
                if (a == 0 || a == 10 || a == 127
                    || (a == 169 && b == 254)
                    || (a == 172 && b >= 16 && b <= 31)
                    || (a == 192 && b == 168)) {
                    return true;
                }
            } catch (NumberFormatException ignored) {}
        }
        return false;
    }

    private static byte[] readUpTo(InputStream is, int maxBytes) throws IOException {
        if (is == null) return new byte[0];
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        int total = 0;
        try (InputStream in = is) {
            while ((n = in.read(buf)) != -1) {
                baos.write(buf, 0, n);
                total += n;
                if (total >= maxBytes) break;
            }
        }
        return baos.toByteArray();
    }

    private void handleLocalFetch(String rawBody, OutputStream out) throws IOException {
        try {
            JSONObject req = new JSONObject(rawBody != null && !rawBody.isEmpty() ? rawBody : "{}");
            String rawUrl = req.optString("url", "").trim();
            if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
                sendJson(out, 400, "{\"error\":\"Invalid URL\"}");
                return;
            }
            String method = req.optString("method", "GET").toUpperCase(Locale.US);
            if (!"GET".equals(method) && !"POST".equals(method) && !"HEAD".equals(method)
                && !"PUT".equals(method) && !"DELETE".equals(method) && !"PATCH".equals(method)) {
                method = "GET";
            }
            int timeoutMs = req.optInt("timeoutMs", 20000);
            if (timeoutMs < 2000) timeoutMs = 2000;
            if (timeoutMs > 32000) timeoutMs = 32000;
            boolean followRedirects = req.optBoolean("followRedirects", true);
            JSONObject reqHdrs = req.optJSONObject("headers");
            String postBody = req.has("body") && !req.isNull("body") ? req.optString("body", "") : null;

            boolean allowRetry = "GET".equals(method) || "HEAD".equals(method);
            int maxAttempts = allowRetry ? 2 : 1;
            Exception lastErr = null;

            for (int attempt = 0; attempt < maxAttempts; attempt++) {
                String curUrl = rawUrl;
                String curMethod = method;
                StringBuilder redirectCookies = new StringBuilder();
                HttpURLConnection conn = null;
                int code = 0;
                try {
                    int maxHops = followRedirects ? 5 : 0;
                    for (int hop = 0; hop <= maxHops; hop++) {
                        URL parsed = new URL(curUrl);
                        if (isBlockedPrivateHost(parsed.getHost())) {
                            sendJson(out, 403, "{\"error\":\"Blocked private host\"}");
                            return;
                        }
                        conn = (HttpURLConnection) parsed.openConnection();
                        conn.setRequestMethod(curMethod);
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(Math.min(timeoutMs, 15000));
                        conn.setReadTimeout(timeoutMs);
                        conn.setRequestProperty("Accept-Encoding", "gzip");
                        java.util.LinkedHashMap<String, String[]> dedupHeaders = new java.util.LinkedHashMap<>();
                        String explicitCookie = "";
                        if (reqHdrs != null) {
                            java.util.Iterator<String> keys = reqHdrs.keys();
                            while (keys.hasNext()) {
                                String k = keys.next();
                                String v = reqHdrs.optString(k, "");
                                if (k != null && !k.isEmpty() && v != null && !v.isEmpty()) {
                                    String lk = k.toLowerCase(Locale.US);
                                    if ("accept-encoding".equals(lk) || "host".equals(lk)
                                        || "content-length".equals(lk) || "connection".equals(lk)) {
                                        continue;
                                    }
                                    if ("cookie".equals(lk)) {
                                        explicitCookie = v;
                                        continue;
                                    }
                                    dedupHeaders.put(lk, new String[] { k, v });
                                }
                            }
                        }
                        if (!dedupHeaders.containsKey("user-agent")) {
                            conn.setRequestProperty("User-Agent", MovieBoxApi.BROWSER_UA);
                        }
                        if (!dedupHeaders.containsKey("accept")) {
                            conn.setRequestProperty(
                                "Accept",
                                "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
                            );
                        }
                        if (!dedupHeaders.containsKey("accept-language")) {
                            conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                        }
                        for (String[] pair : dedupHeaders.values()) {
                            conn.setRequestProperty(pair[0], pair[1]);
                        }
                        if (!explicitCookie.isEmpty() || redirectCookies.length() > 0) {
                            String combined = explicitCookie;
                            if (redirectCookies.length() > 0) {
                                combined = combined.isEmpty()
                                    ? redirectCookies.toString()
                                    : (combined + "; " + redirectCookies.toString());
                            }
                            if (!combined.isEmpty()) {
                                conn.setRequestProperty("Cookie", combined);
                            }
                        }
                        if (("POST".equals(curMethod) || "PUT".equals(curMethod) || "PATCH".equals(curMethod)) && postBody != null) {
                            conn.setDoOutput(true);
                            byte[] bodyBytes = postBody.getBytes(StandardCharsets.UTF_8);
                            try (OutputStream os = conn.getOutputStream()) {
                                os.write(bodyBytes);
                            }
                        }
                        code = conn.getResponseCode();
                        if (followRedirects && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)) {
                            Map<String, List<String>> hdrs = conn.getHeaderFields();
                            if (hdrs != null) {
                                for (Map.Entry<String, List<String>> e : hdrs.entrySet()) {
                                    if (e.getKey() != null && "set-cookie".equalsIgnoreCase(e.getKey()) && e.getValue() != null) {
                                        for (String sc : e.getValue()) {
                                            if (sc == null || sc.isEmpty()) continue;
                                            String kv = sc.split(";", 2)[0].trim();
                                            if (!kv.isEmpty()) {
                                                if (redirectCookies.length() > 0) redirectCookies.append("; ");
                                                redirectCookies.append(kv);
                                            }
                                        }
                                    }
                                }
                            }
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null || loc.isEmpty()) break;
                            curUrl = new URL(parsed, loc).toString();
                            if (code != 307 && code != 308) {
                                curMethod = "GET";
                            }
                            continue;
                        }
                        break;
                    }

                    JSONObject respHeaders = new JSONObject();
                    JSONArray setCookies = new JSONArray();
                    if (conn != null) {
                        Map<String, List<String>> hdrFields = conn.getHeaderFields();
                        if (hdrFields != null) {
                            for (Map.Entry<String, List<String>> e : hdrFields.entrySet()) {
                                String k = e.getKey();
                                if (k == null || e.getValue() == null) continue;
                                String lk = k.toLowerCase(Locale.US);
                                if ("set-cookie".equals(lk) || "x-set-cookie".equals(lk)) {
                                    for (String ck : e.getValue()) {
                                        if (ck != null) setCookies.put(ck);
                                    }
                                } else if (!e.getValue().isEmpty()) {
                                    respHeaders.put(lk, e.getValue().get(0));
                                }
                            }
                        }
                        if (setCookies.length() > 0) {
                            respHeaders.put("set-cookie", setCookies);
                        }
                    }

                    String text = "";
                    if (conn != null && !"HEAD".equals(method)) {
                        InputStream rawIs = null;
                        if (code >= 400) {
                            rawIs = conn.getErrorStream();
                        }
                        if (rawIs == null) {
                            try {
                                rawIs = conn.getInputStream();
                            } catch (IOException ignored) {
                                rawIs = conn.getErrorStream();
                            }
                        }
                        byte[] rawBytes = readUpTo(rawIs, 4 * 1024 * 1024);
                        if (rawBytes.length > 0) {
                            String ce = conn.getContentEncoding();
                            boolean looksGzip = rawBytes.length >= 2
                                && (rawBytes[0] & 0xff) == 0x1f
                                && (rawBytes[1] & 0xff) == 0x8b;
                            boolean wantsGzip = looksGzip || (ce != null && ce.toLowerCase(Locale.US).contains("gzip"));
                            if (wantsGzip && looksGzip) {
                                try (GZIPInputStream gis = new GZIPInputStream(new java.io.ByteArrayInputStream(rawBytes))) {
                                    byte[] decodedBytes = readUpTo(gis, 4 * 1024 * 1024);
                                    text = new String(decodedBytes, StandardCharsets.UTF_8);
                                } catch (Exception ignored) {
                                    text = new String(rawBytes, StandardCharsets.UTF_8);
                                }
                            } else {
                                text = new String(rawBytes, StandardCharsets.UTF_8);
                            }
                        }
                    }

                    JSONObject outObj = new JSONObject();
                    outObj.put("status", code);
                    outObj.put("url", curUrl);
                    outObj.put("headers", respHeaders);
                    outObj.put("data", text);
                    sendJson(out, 200, outObj.toString());
                    return;
                } catch (Exception e) {
                    lastErr = e;
                    boolean transientNet = (e instanceof java.net.SocketTimeoutException
                        || e instanceof java.io.EOFException
                        || e instanceof javax.net.ssl.SSLException);
                    if (attempt + 1 < maxAttempts && transientNet) {
                        try { Thread.sleep(200); } catch (InterruptedException ignored) {}
                        continue;
                    }
                    break;
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            String msg = lastErr != null && lastErr.getMessage() != null && !lastErr.getMessage().isEmpty()
                ? lastErr.getMessage()
                : (lastErr != null ? lastErr.getClass().getSimpleName() : "Local fetch failed");
            JSONObject errJson = new JSONObject();
            errJson.put("error", msg);
            sendJson(out, 502, errJson.toString());
        } catch (Exception e) {
            String msg = e.getMessage() != null && !e.getMessage().isEmpty() ? e.getMessage() : "Local fetch failed";
            try {
                sendJson(out, 502, new JSONObject().put("error", msg).toString());
            } catch (Exception ignored) {
                sendJson(out, 502, "{\"error\":\"Local fetch failed\"}");
            }
        }
    }

    private static int parseIntOr(String val, int fallback) {
        if (val == null || val.isEmpty()) return fallback;
        try { return Integer.parseInt(val.trim()); } catch (Exception e) { return fallback; }
    }
}
