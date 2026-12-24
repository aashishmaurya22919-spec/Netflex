package com.netflex.app;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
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
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

public class MovieBoxApi {

    public static final String STREAM_REFERER = "https://sportslive.wine";
    public static final String BROWSER_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final String[] HOST_POOL = {
        "https://api4sg.aoneroom.com",
        "https://api6.aoneroom.com",
        "https://api5.aoneroom.com",
        "https://api4.aoneroom.com",
        "https://api3.aoneroom.com",
        "https://api.inmoviebox.com",
    };

    private static final byte[] DEFAULT_SECRET = new byte[] {
        (byte) 0xef, (byte) 0xa8, (byte) 0x91, (byte) 0x97, (byte) 0x4e, (byte) 0xec,
        (byte) 0xd3, (byte) 0x14, (byte) 0x8d, (byte) 0xf6, (byte) 0x3a, (byte) 0xa6,
        (byte) 0x11, (byte) 0x60, (byte) 0x2d, (byte) 0xef, (byte) 0xd1, (byte) 0x01,
        (byte) 0x25, (byte) 0x9b, (byte) 0xa5, (byte) 0x21, (byte) 0x02, (byte) 0x2c,
        (byte) 0x57, (byte) 0xae, (byte) 0x05, (byte) 0x66, (byte) 0xbd, (byte) 0x8e
    };

    private static final String STOCK_CERT_SHA256 =
        "03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410";
    private static final String BUILD_TAG_SALT = "oneroom";
    private static final int SIGNATURE_BODY_MAX_BYTES = 102400;

    private static final String DRAMACHI_BASE = "https://api.nodeobjects.com/";
    private static final String DRAMACHI_IMG = "https://static.nodeobjects.com/thumbnail/";

    private volatile int activeHostIdx = 0;
    private volatile String token = null;
    private volatile long tokenExpiresAt = 0;
    private final Object loginLock = new Object();

    private final String userAgent;
    private final JSONObject baseClientInfo;
    private final String spoofedIp;

    private static class CacheEntry {
        final String value;
        final long expiresAt;
        CacheEntry(String value, long expiresAt) {
            this.value = value;
            this.expiresAt = expiresAt;
        }
    }

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, FutureTask<String>> inFlightHomeFeeds = new ConcurrentHashMap<>();
    private final ExecutorService parallelPool = Executors.newFixedThreadPool(12);
    private volatile File diskCacheDir = null;

    public void setDiskCacheDir(File dir) {
        if (dir == null) return;
        File sub = new File(dir, "netflex_api_cache");
        if (!sub.exists()) sub.mkdirs();
        this.diskCacheDir = sub;
    }

    public MovieBoxApi() {
        Random rnd = new Random();
        String[][] androidVersions = {
            {"11", "RP1A.200720.011"},
            {"12", "S1B.220414.015"},
            {"13", "TQ2A.230405.003"},
        };
        String[][] devices = {
            {"23078RKD5C", "Redmi"},
            {"2201117TY", "Redmi"},
            {"22101316G", "Redmi"},
            {"M2012K11AG", "Redmi"},
        };
        int[] versionCodes = {50020117, 50020118, 50020119, 50020120, 50020121};
        String[] android = androidVersions[rnd.nextInt(androidVersions.length)];
        String[] device = devices[rnd.nextInt(devices.length)];
        int versionCode = versionCodes[rnd.nextInt(versionCodes.length)];

        this.userAgent =
            "com.community.oneroom/" + versionCode + " (Linux; U; Android " + android[0]
            + "; en_US; " + device[0] + "; Build/" + android[1] + "; Cronet/135.0.7012.3)";

        String[] prefixes = {
            "103.241", "49.36", "117.195", "106.198", "122.162",
            "157.32", "182.70", "103.58", "27.60", "59.90"
        };
        this.spoofedIp = prefixes[rnd.nextInt(prefixes.length)]
            + "." + (1 + rnd.nextInt(253)) + "." + (1 + rnd.nextInt(253));

        JSONObject ci = new JSONObject();
        try {
            ci.put("package_name", "com.community.oneroom");
            ci.put("version_name", "4.0.01.0813.03");
            ci.put("version_code", versionCode);
            ci.put("os", "android");
            ci.put("os_version", android[0]);
            ci.put("install_ch", "ps");
            ci.put("device_id", randomHex(16));
            ci.put("install_store", "ps");
            ci.put("gaid", UUID.randomUUID().toString());
            ci.put("brand", device[1]);
            ci.put("model", device[0]);
            ci.put("system_language", "en");
            ci.put("net", "NETWORK_WIFI");
            ci.put("region", "US");
            ci.put("timezone", "Asia/Kolkata");
            ci.put("sp_code", "40401");
            ci.put("X-Play-Mode", "2");
        } catch (Exception ignored) {}
        this.baseClientInfo = ci;
    }

    public String getUserAgent() {
        return userAgent;
    }

    private static boolean isDiskCacheable(String key) {
        return key.startsWith("home:") || key.startsWith("details:") || key.startsWith("rawget:") || key.startsWith("tv:");
    }

    private File diskCacheFile(String key) {
        if (diskCacheDir == null) return null;
        return new File(diskCacheDir, md5Hex(key) + ".json");
    }

    private String readDiskCache(String key, boolean allowStale) {
        File f = diskCacheFile(key);
        if (f == null || !f.exists()) return null;
        try (FileInputStream fis = new FileInputStream(f)) {
            String raw = readStreamToString(fis);
            int nl = raw.indexOf('\n');
            if (nl <= 0) return null;
            long exp = Long.parseLong(raw.substring(0, nl).trim());
            if (!allowStale && System.currentTimeMillis() > exp) return null;
            return raw.substring(nl + 1);
        } catch (Exception e) {
            return null;
        }
    }

    private void writeDiskCache(String key, String value, long ttlMs) {
        if (!isDiskCacheable(key)) return;
        File f = diskCacheFile(key);
        if (f == null) return;
        try (FileOutputStream fos = new FileOutputStream(f)) {
            long exp = System.currentTimeMillis() + ttlMs;
            fos.write((exp + "\n" + value).getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }

    private String getCached(String key) {
        CacheEntry e = cache.get(key);
        if (e != null) {
            if (System.currentTimeMillis() <= e.expiresAt) {
                return e.value;
            }
            cache.remove(key);
        }
        if (isDiskCacheable(key)) {
            String diskVal = readDiskCache(key, false);
            if (diskVal != null) {
                cache.put(key, new CacheEntry(diskVal, System.currentTimeMillis() + 5 * 60 * 1000L));
                return diskVal;
            }
        }
        return null;
    }

    private String getStaleCached(String key) {
        CacheEntry e = cache.get(key);
        if (e != null && e.value != null) return e.value;
        return isDiskCacheable(key) ? readDiskCache(key, true) : null;
    }

    private void setCached(String key, String value, long ttlMs) {
        if (cache.size() > 150) {
            cache.clear();
        }
        cache.put(key, new CacheEntry(value, System.currentTimeMillis() + ttlMs));
        if (isDiskCacheable(key)) {
            writeDiskCache(key, value, ttlMs);
        }
    }

    private static String randomHex(int bytes) {
        byte[] buf = new byte[bytes];
        new Random().nextBytes(buf);
        StringBuilder sb = new StringBuilder(bytes * 2);
        for (byte b : buf) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static String md5Hex(byte[] input) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] dig = md.digest(input);
            StringBuilder sb = new StringBuilder(dig.length * 2);
            for (byte b : dig) {
                sb.append(String.format(Locale.US, "%02x", b & 0xff));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String md5Hex(String input) {
        return md5Hex(input.getBytes(StandardCharsets.UTF_8));
    }

    private static String hmacMd5Base64(byte[] key, String data) {
        try {
            Mac mac = Mac.getInstance("HmacMD5");
            mac.init(new SecretKeySpec(key, "HmacMD5"));
            byte[] raw = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(raw, Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }

    private static String sortedQueryString(String fullUrl) {
        try {
            String q = java.net.URI.create(fullUrl).getRawQuery();
            if (q == null || q.isEmpty()) return "";
            List<String[]> pairs = new ArrayList<>();
            for (String part : q.split("&")) {
                if (part.isEmpty()) continue;
                int eq = part.indexOf('=');
                String k = eq >= 0 ? URLDecoder.decode(part.substring(0, eq), "UTF-8") : URLDecoder.decode(part, "UTF-8");
                String v = eq >= 0 ? URLDecoder.decode(part.substring(eq + 1), "UTF-8") : "";
                pairs.add(new String[] { k, v });
            }
            Collections.sort(pairs, new Comparator<String[]>() {
                @Override
                public int compare(String[] a, String[] b) {
                    return a[0].compareTo(b[0]);
                }
            });
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < pairs.size(); i++) {
                if (i > 0) sb.append("&");
                sb.append(pairs.get(i)[0]).append("=").append(pairs.get(i)[1]);
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private Map<String, String> buildSignedHeaders(String method, String fullUrl, String bodyStr, String authToken) {
        long ts = System.currentTimeMillis();
        String rev = new StringBuilder(String.valueOf(ts)).reverse().toString();
        String clientToken = ts + "," + md5Hex(rev);

        String pathname = "/";
        try {
            pathname = new URL(fullUrl).getPath();
            if (pathname == null || pathname.isEmpty()) pathname = "/";
        } catch (Exception ignored) {}
        String qs = sortedQueryString(fullUrl);
        String canonUrl = qs.isEmpty() ? pathname : (pathname + "?" + qs);

        byte[] bodyBuf = bodyStr != null ? bodyStr.getBytes(StandardCharsets.UTF_8) : null;
        String bodyHash = "";
        String bodyLen = "";
        if (bodyBuf != null) {
            int len = Math.min(bodyBuf.length, SIGNATURE_BODY_MAX_BYTES);
            byte[] sub = new byte[len];
            System.arraycopy(bodyBuf, 0, sub, 0, len);
            bodyHash = md5Hex(sub);
            bodyLen = String.valueOf(bodyBuf.length);
        }

        String canonical = method.toUpperCase(Locale.US)
            + "\napplication/json\napplication/json\n"
            + bodyLen + "\n" + ts + "\n" + bodyHash + "\n" + canonUrl;
        String signature = ts + "|2|" + hmacMd5Base64(DEFAULT_SECRET, canonical);

        int randPart = new Random().nextInt(1000);
        String stamp = (ts / 1000) + String.format(Locale.US, "%03d", ts % 1000) + "000" + randPart;
        String buildTag = stamp + "." + md5Hex(STOCK_CERT_SHA256 + BUILD_TAG_SALT + stamp);

        String clientInfoStr = "{}";
        try {
            JSONObject ci = new JSONObject(baseClientInfo.toString());
            ci.put("X-Client-Build", buildTag);
            clientInfoStr = ci.toString();
        } catch (Exception ignored) {}

        Map<String, String> h = new HashMap<>();
        h.put("User-Agent", userAgent);
        h.put("Accept", "application/json");
        h.put("Content-Type", "application/json");
        h.put("Connection", "close");
        h.put("x-client-token", clientToken);
        h.put("x-tr-signature", signature);
        h.put("x-client-build", buildTag);
        h.put("x-client-info", clientInfoStr);
        h.put("x-client-status", "0");
        h.put("x-forwarded-for", spoofedIp);
        if (authToken != null && !authToken.isEmpty()) {
            h.put("Authorization", "Bearer " + authToken);
        }
        return h;
    }

    private String ensureSession() throws Exception {
        if (token != null && System.currentTimeMillis() < tokenExpiresAt) {
            return token;
        }
        synchronized (loginLock) {
            if (token != null && System.currentTimeMillis() < tokenExpiresAt) {
                return token;
            }
            Object res = requestHosts("POST", "/wefeed-mobile-bff/user-api/visitor-login", "{}", null);
            if (res instanceof JSONObject) {
                String t = ((JSONObject) res).optString("token", "");
                if (!t.isEmpty()) {
                    token = t;
                    tokenExpiresAt = System.currentTimeMillis() + 6L * 24 * 3600 * 1000L;
                    return t;
                }
            }
            throw new Exception("Visitor login returned no token");
        }
    }

    private Object requestHosts(String method, String pathAndQuery, String bodyStr, String authToken) throws Exception {
        int startIdx = activeHostIdx;
        int maxTries = HOST_POOL.length;
        for (int i = 0; i < maxTries; i++) {
            int idx = (startIdx + i) % HOST_POOL.length;
            String url = HOST_POOL[idx] + pathAndQuery;
            Map<String, String> hdrs = buildSignedHeaders(method, url, bodyStr, authToken);

            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(3500);
                conn.setReadTimeout(6500);
                conn.setInstanceFollowRedirects(true);
                for (Map.Entry<String, String> e : hdrs.entrySet()) {
                    conn.setRequestProperty(e.getKey(), e.getValue());
                }
                if (bodyStr != null) {
                    conn.setDoOutput(true);
                    byte[] bytes = bodyStr.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bytes);
                    }
                }
                int code = conn.getResponseCode();
                String xUser = conn.getHeaderField("x-user");
                if (xUser != null && !xUser.isEmpty()) {
                    try {
                        JSONObject parsed = new JSONObject(xUser);
                        String nt = parsed.optString("token", "");
                        if (!nt.isEmpty()) {
                            token = nt;
                            tokenExpiresAt = System.currentTimeMillis() + 6L * 24 * 3600 * 1000L;
                        }
                    } catch (Exception ignored) {}
                }

                if (code == 401) {
                    throw new SecurityException("Unauthorized");
                }
                if (code == 403 || code == 406 || code == 407 || code == 429 || code >= 500 || code < 200 || code >= 300) {
                    activeHostIdx = (idx + 1) % HOST_POOL.length;
                    continue;
                }

                String raw = readStreamToString(conn.getInputStream());
                JSONObject json = new JSONObject(raw);
                activeHostIdx = idx;
                if (json.has("data") && !json.isNull("data")) {
                    return json.get("data");
                }
                return json;
            } catch (SecurityException se) {
                throw se;
            } catch (Exception e) {
                activeHostIdx = (idx + 1) % HOST_POOL.length;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw new Exception("All Netflex API hosts exhausted");
    }

    public Object request(String method, String pathAndQuery, String bodyStr) throws Exception {
        String t = ensureSession();
        try {
            return requestHosts(method, pathAndQuery, bodyStr, t);
        } catch (Exception e) {
            token = null;
            tokenExpiresAt = 0;
            String fresh = ensureSession();
            return requestHosts(method, pathAndQuery, bodyStr, fresh);
        }
    }

    public static String readStreamToString(InputStream is) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String extractYear(String val) {
        if (val == null) return null;
        Matcher m = Pattern.compile("\\b(19|20)\\d{2}\\b").matcher(val);
        return m.find() ? m.group(0) : null;
    }

    private static boolean isDeprecationNoticeUrl(String url) {
        String lower = url.toLowerCase(Locale.US);
        return lower.contains("1c7de0bd3393702d9191801f15f88f8d")
            || lower.contains("9a0461bc39da389663bf3dbb17091d3f")
            || lower.contains("b164fbfb4347792950bdfbfb563d39d9")
            || lower.contains("/notice.mp4")
            || (lower.contains("macdn.aoneroom.com") && lower.contains("/other/"));
    }

    private static String resolveDashManifestFromPolicy(String signCookie) {
        if (signCookie == null || signCookie.isEmpty()) return null;
        int idx = signCookie.indexOf("urlprefix=");
        if (idx == -1) return null;
        String after = signCookie.substring(idx + "urlprefix=".length());
        String rawB64 = after.split("[:;]")[0].trim();
        if (rawB64.isEmpty()) return null;
        try {
            String b64 = rawB64.replace('-', '+').replace('_', '/');
            while (b64.length() % 4 != 0) b64 += "=";
            String decoded = new String(Base64.decode(b64, Base64.DEFAULT), StandardCharsets.UTF_8)
                .replaceAll("\\*+$", "")
                .replaceAll("/+$", "");
            if (decoded.startsWith("http") && (decoded.contains("/dash/") || decoded.contains("/preview/"))) {
                return decoded + "/index.mpd";
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static JSONObject subjectToCatalogItem(JSONObject s) {
        if (s == null) return null;
        String id = s.has("subjectId") ? String.valueOf(s.opt("subjectId"))
            : (s.has("id") ? String.valueOf(s.opt("id")) : "");
        if (id.isEmpty() || "0".equals(id) || "null".equals(id)) return null;

        String title = s.optString("title", s.optString("name", "")).trim();
        if (title.isEmpty() || "Untitled".equals(title)) return null;
        int stype = s.optInt("subjectType", s.optInt("stype", 1));
        String mediaType = (stype == 2 || stype == 7) ? "series" : "movie";
        String year = extractYear(s.optString("releaseDate", s.optString("year", s.optString("releaseInfo", ""))));

        String posterUrl = null;
        JSONObject cover = s.optJSONObject("cover");
        if (cover != null) posterUrl = cover.optString("url", null);
        if (posterUrl == null || posterUrl.isEmpty()) posterUrl = s.optString("coverUrl", s.optString("poster", s.optString("pic", null)));
        if (posterUrl != null && posterUrl.isEmpty()) posterUrl = null;

        String rating = null;
        if (s.has("imdbRatingValue") && !s.isNull("imdbRatingValue")) {
            rating = String.valueOf(s.opt("imdbRatingValue"));
        } else if (s.has("imdbRate") && !s.isNull("imdbRate")) {
            rating = String.valueOf(s.opt("imdbRate"));
        }
        if ("0".equals(rating)) rating = null;

        JSONObject out = new JSONObject();
        try {
            out.put("id", id);
            out.put("provider", "moviebox");
            out.put("title", title);
            out.put("mediaType", mediaType);
            out.put("year", year != null ? year : JSONObject.NULL);
            out.put("posterUrl", posterUrl != null ? posterUrl : JSONObject.NULL);
            out.put("rating", rating != null ? rating : JSONObject.NULL);
            out.put("genre", s.has("genre") && s.opt("genre") instanceof String ? s.optString("genre") : JSONObject.NULL);
            out.put("seasonCount", s.has("season") ? s.optInt("season") : JSONObject.NULL);
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> dedupeItems(List<JSONObject> list) {
        Set<String> seen = new HashSet<>();
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject item : list) {
            String k = item.optString("provider") + ":" + item.optString("id");
            if (seen.add(k)) out.add(item);
        }
        return out;
    }

    private List<JSONObject> fetchCuratedSearchBucket(String bucketKey, final String[] queries, int limit) {
        String cacheKey = "curated:v1:" + bucketKey;
        String cached = getCached(cacheKey);
        if (cached != null) {
            try {
                JSONArray arr = new JSONArray(cached);
                List<JSONObject> list = new ArrayList<>();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null) list.add(o);
                }
                return list;
            } catch (Exception ignored) {}
        }

        List<Future<List<JSONObject>>> futures = new ArrayList<>();
        for (final String q : queries) {
            futures.add(parallelPool.submit(new Callable<List<JSONObject>>() {
                @Override
                public List<JSONObject> call() {
                    try {
                        return searchMovieBox(q, 1);
                    } catch (Exception e) {
                        return new ArrayList<>();
                    }
                }
            }));
        }

        Set<String> seen = new HashSet<>();
        List<JSONObject> collected = new ArrayList<>();
        for (Future<List<JSONObject>> f : futures) {
            try {
                List<JSONObject> items = f.get(10, TimeUnit.SECONDS);
                if (items == null) continue;
                for (JSONObject item : items) {
                    if (item == null) continue;
                    String id = item.optString("id", "");
                    if (id.isEmpty() || !seen.add(id)) continue;
                    collected.add(item);
                    if (collected.size() >= limit) break;
                }
            } catch (Exception ignored) {}
            if (collected.size() >= limit) break;
        }
        if (!collected.isEmpty()) {
            JSONArray arr = new JSONArray();
            for (JSONObject it : collected) arr.put(it);
            setCached(cacheKey, arr.toString(), 15 * 60 * 1000L);
        }
        return collected;
    }

    private static List<JSONObject> makeHeroListFromItems(List<JSONObject> items, String tag) throws Exception {
        List<JSONObject> hero = new ArrayList<>();
        for (int i = 0; i < Math.min(6, items.size()); i++) {
            JSONObject item = items.get(i);
            JSONObject hb = new JSONObject();
            hb.put("id", item.optString("id"));
            hb.put("provider", item.optString("provider", "moviebox"));
            hb.put("title", item.optString("title"));
            hb.put("tag", tag);
            hb.put("backdropUrl", item.opt("posterUrl"));
            hb.put("posterUrl", item.opt("posterUrl"));
            hb.put("mediaType", item.optString("mediaType", "movie"));
            hb.put("year", item.opt("year"));
            hb.put("rating", item.opt("rating"));
            hb.put("genre", item.opt("genre"));
            hero.add(hb);
        }
        return hero;
    }

    private static double parseRatingSafe(JSONObject item) {
        if (item == null || item.isNull("rating")) return 0.0;
        try {
            return Double.parseDouble(item.optString("rating", "0").trim());
        } catch (Exception e) {
            return 0.0;
        }
    }

    private static List<JSONObject> buildBestOfBestList(
        List<JSONObject> poolSections,
        List<JSONObject> extraItems,
        int limit
    ) {
        Map<String, JSONObject> byId = new java.util.LinkedHashMap<>();
        if (poolSections != null) {
            for (JSONObject sec : poolSections) {
                JSONArray arr = sec.optJSONArray("items");
                if (arr == null) continue;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject it = arr.optJSONObject(i);
                    if (it == null) continue;
                    String id = it.optString("id", "");
                    if (!id.isEmpty() && !byId.containsKey(id)) byId.put(id, it);
                }
            }
        }
        if (extraItems != null) {
            for (JSONObject it : extraItems) {
                if (it == null) continue;
                String id = it.optString("id", "");
                if (!id.isEmpty() && !byId.containsKey(id)) byId.put(id, it);
            }
        }
        List<JSONObject> sorted = new ArrayList<>(byId.values());
        Collections.sort(sorted, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return Double.compare(parseRatingSafe(b), parseRatingSafe(a));
            }
        });
        return sorted.size() > limit ? sorted.subList(0, limit) : sorted;
    }

    private static JSONObject makeSectionRanked(String id, String title, List<JSONObject> items, boolean ranked) throws Exception {
        JSONObject s = makeSection(id, title, items);
        if (ranked) s.put("layout", "ranked");
        return s;
    }

    public String fetchHomeFeedJson(final String tab, final int page) throws Exception {
        final String cacheKey = "home:v2:" + tab + ":" + page;
        String cached = getCached(cacheKey);
        if (cached != null) return cached;

        FutureTask<String> existing = inFlightHomeFeeds.get(cacheKey);
        if (existing == null) {
            FutureTask<String> created = new FutureTask<>(new Callable<String>() {
                @Override
                public String call() throws Exception {
                    return fetchHomeFeedJsonInternal(tab, page, cacheKey);
                }
            });
            FutureTask<String> raced = inFlightHomeFeeds.putIfAbsent(cacheKey, created);
            if (raced == null) {
                existing = created;
                created.run();
            } else {
                existing = raced;
            }
        }
        try {
            return existing.get();
        } catch (java.util.concurrent.ExecutionException ee) {
            Throwable cause = ee.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw new Exception(cause);
        } finally {
            inFlightHomeFeeds.remove(cacheKey, existing);
        }
    }

    private List<JSONObject> awaitBucketWithDeadline(Future<List<JSONObject>> future, long deadlineMs) {
        try {
            long rem = Math.max(250L, deadlineMs - System.currentTimeMillis());
            List<JSONObject> res = future.get(rem, TimeUnit.MILLISECONDS);
            return res != null ? res : new ArrayList<JSONObject>();
        } catch (Exception ignored) {
            return new ArrayList<>();
        }
    }

    private String fetchHomeFeedJsonInternal(String tab, int page, String cacheKey) throws Exception {
        String cached = getCached(cacheKey);
        if (cached != null) return cached;

        if ("best".equals(tab) || "kdrama".equals(tab) || "cdrama".equals(tab) || "thriller".equals(tab) || "crime".equals(tab)) {
            List<JSONObject> hero = new ArrayList<>();
            List<JSONObject> sections = new ArrayList<>();
            if ("best".equals(tab)) {
                List<JSONObject> topMovies = fetchCuratedSearchBucket("best-movies", new String[]{"The Dark Knight", "Inception", "Interstellar", "Parasite", "The Godfather", "Oppenheimer"}, 16);
                List<JSONObject> topSeries = fetchCuratedSearchBucket("best-series", new String[]{"Breaking Bad", "Game of Thrones", "Stranger Things", "Chernobyl", "Peaky Blinders", "Dark"}, 16);
                List<JSONObject> topThriller = fetchCuratedSearchBucket("best-thriller", new String[]{"Shutter Island", "Gone Girl", "Se7en", "Prisoners"}, 14);
                List<JSONObject> topCrime = fetchCuratedSearchBucket("best-crime", new String[]{"True Detective", "Narcos", "Mindhunter", "Mirzapur"}, 14);
                List<JSONObject> combined = new ArrayList<>();
                combined.addAll(topMovies);
                combined.addAll(topSeries);
                combined.addAll(topThriller);
                List<JSONObject> top10 = buildBestOfBestList(null, combined, 10);
                if (!top10.isEmpty()) sections.add(makeSectionRanked("best-top10", "Best of the Best · Top 10", top10, true));
                if (!topMovies.isEmpty()) sections.add(makeSection("best-movies", "Critically Acclaimed Movies", topMovies));
                if (!topSeries.isEmpty()) sections.add(makeSection("best-series", "All-Time Top Rated Series", topSeries));
                if (!topThriller.isEmpty()) sections.add(makeSection("best-thriller", "Masterpiece Thrillers", topThriller));
                if (!topCrime.isEmpty()) sections.add(makeSection("best-crime", "Greatest Crime & Mystery Hits", topCrime));
                hero = makeHeroListFromItems(!top10.isEmpty() ? top10 : topMovies, "BEST OF THE BEST");
            } else if ("kdrama".equals(tab)) {
                List<JSONObject> topK = fetchCuratedSearchBucket("kdrama-top", new String[]{"Squid Game", "All of Us Are Dead", "Vincenzo", "Queen of Tears", "Goblin"}, 16);
                List<JSONObject> romK = fetchCuratedSearchBucket("kdrama-romance", new String[]{"Crash Landing on You", "Business Proposal", "King the Land", "Lovely Runner"}, 14);
                List<JSONObject> thrK = fetchCuratedSearchBucket("kdrama-thriller-crime", new String[]{"The Glory", "My Name", "Signal", "Flower of Evil", "Mouse"}, 14);
                List<JSONObject> actK = fetchCuratedSearchBucket("kdrama-action", new String[]{"Weak Hero Class", "Moving", "Bloodhounds", "Kingdom"}, 14);
                if (!topK.isEmpty()) sections.add(makeSectionRanked("kdrama-top10", "Top Korean Dramas (K-Drama)", topK.subList(0, Math.min(10, topK.size())), true));
                if (!romK.isEmpty()) sections.add(makeSection("kdrama-romance", "Romantic K-Dramas", romK));
                if (!thrK.isEmpty()) sections.add(makeSection("kdrama-thriller", "Korean Thriller & Crime Hits", thrK));
                if (!actK.isEmpty()) sections.add(makeSection("kdrama-action", "Action & Suspense K-Dramas", actK));
                hero = makeHeroListFromItems(topK, "K-DRAMA");
            } else if ("cdrama".equals(tab)) {
                List<JSONObject> topC = fetchCuratedSearchBucket("cdrama-top", new String[]{"Hidden Love", "When I Fly Towards You", "Falling Into Your Smile", "Lighter and Princess"}, 16);
                List<JSONObject> romC = fetchCuratedSearchBucket("cdrama-romance", new String[]{"Amidst a Snowstorm of Love", "Love O2O", "Put Your Head on My Shoulder", "You Are My Glory"}, 14);
                List<JSONObject> wuxC = fetchCuratedSearchBucket("cdrama-wuxia", new String[]{"Love Between Fairy and Devil", "The Untamed", "Till the End of the Moon", "Who Rules the World"}, 14);
                List<JSONObject> thrC = fetchCuratedSearchBucket("cdrama-thriller", new String[]{"Reset", "The Bad Kids", "Three-Body", "Chinese Drama"}, 14);
                if (!topC.isEmpty()) sections.add(makeSectionRanked("cdrama-top10", "Top Chinese Dramas (C-Drama)", topC.subList(0, Math.min(10, topC.size())), true));
                if (!romC.isEmpty()) sections.add(makeSection("cdrama-romance", "Modern Romance C-Dramas", romC));
                if (!wuxC.isEmpty()) sections.add(makeSection("cdrama-wuxia", "Historical, Fantasy & Wuxia C-Dramas", wuxC));
                if (!thrC.isEmpty()) sections.add(makeSection("cdrama-thriller", "Mystery & Sci-Fi C-Dramas", thrC));
                hero = makeHeroListFromItems(topC, "C-DRAMA");
            } else if ("thriller".equals(tab)) {
                List<JSONObject> topT = fetchCuratedSearchBucket("thriller-top", new String[]{"Shutter Island", "Gone Girl", "Prisoners", "Nightcrawler", "Zodiac"}, 16);
                List<JSONObject> psyT = fetchCuratedSearchBucket("thriller-psych", new String[]{"The Silence of the Lambs", "Black Swan", "Memento", "Parasite"}, 14);
                List<JSONObject> actT = fetchCuratedSearchBucket("thriller-action", new String[]{"Sicario", "John Wick", "Nobody", "Extraction"}, 14);
                List<JSONObject> serT = fetchCuratedSearchBucket("thriller-series", new String[]{"Severance", "Dark", "You", "Squid Game"}, 14);
                if (!topT.isEmpty()) sections.add(makeSectionRanked("thriller-top10", "Top 10 Thrillers", topT.subList(0, Math.min(10, topT.size())), true));
                if (!psyT.isEmpty()) sections.add(makeSection("thriller-psych", "Psychological & Mind-Bending Thrillers", psyT));
                if (!actT.isEmpty()) sections.add(makeSection("thriller-action", "High-Stakes Action Thrillers", actT));
                if (!serT.isEmpty()) sections.add(makeSection("thriller-series", "Binge-Worthy Thriller Series", serT));
                hero = makeHeroListFromItems(topT, "THRILLER");
            } else if ("crime".equals(tab)) {
                List<JSONObject> topCr = fetchCuratedSearchBucket("crime-top", new String[]{"Breaking Bad", "Peaky Blinders", "The Godfather", "Goodfellas", "The Batman"}, 16);
                List<JSONObject> detCr = fetchCuratedSearchBucket("crime-detective", new String[]{"True Detective", "Mindhunter", "Narcos", "Ozark"}, 14);
                List<JSONObject> hstCr = fetchCuratedSearchBucket("crime-heist", new String[]{"Money Heist", "The Wolf of Wall Street", "Heat", "Scarface"}, 14);
                List<JSONObject> indCr = fetchCuratedSearchBucket("crime-indian", new String[]{"Mirzapur", "Sacred Games", "Farzi", "Drishyam"}, 14);
                if (!topCr.isEmpty()) sections.add(makeSectionRanked("crime-top10", "Top 10 Crime & Mystery", topCr.subList(0, Math.min(10, topCr.size())), true));
                if (!detCr.isEmpty()) sections.add(makeSection("crime-detective", "Detective & True Crime Series", detCr));
                if (!hstCr.isEmpty()) sections.add(makeSection("crime-heist", "Heist & Gangster Classics", hstCr));
                if (!indCr.isEmpty()) sections.add(makeSection("crime-indian", "Crime Thrillers · India & Global", indCr));
                hero = makeHeroListFromItems(topCr, "CRIME");
            }
            JSONObject res = new JSONObject();
            res.put("tab", tab);
            JSONArray hArr = new JSONArray();
            for (JSONObject h : hero) hArr.put(h);
            res.put("hero", hArr);
            JSONArray sArr = new JSONArray();
            for (JSONObject s : sections) sArr.put(s);
            res.put("sections", sArr);
            String out = res.toString();
            if (!sections.isEmpty()) setCached(cacheKey, out, 10 * 60 * 1000L);
            return out;
        }

        if ("crunchyroll".equals(tab)) {
            final List<JSONObject> animeSections = new ArrayList<>();
            List<JSONObject> animeHero = new ArrayList<>();
            try {
                String animeJson = fetchHomeFeedJson("anime", 1);
                JSONObject animeObj = new JSONObject(animeJson);
                JSONArray aSecs = animeObj.optJSONArray("sections");
                if (aSecs != null) {
                    for (int i = 0; i < aSecs.length(); i++) {
                        JSONObject s = aSecs.optJSONObject(i);
                        if (s != null) animeSections.add(s);
                    }
                }
                JSONArray aHero = animeObj.optJSONArray("hero");
                if (aHero != null) {
                    for (int i = 0; i < aHero.length(); i++) {
                        JSONObject h = aHero.optJSONObject(i);
                        if (h != null) {
                            h.put("tag", "CRUNCHYROLL");
                            animeHero.add(h);
                        }
                    }
                }
            } catch (Exception ignored) {}

            List<JSONObject> simulcasts = fetchCuratedSearchBucket(
                "crunchyroll-popular",
                new String[]{
                    "Solo Leveling", "Jujutsu Kaisen", "Demon Slayer", "One Piece",
                    "Attack on Titan", "Chainsaw Man", "Kaiju No. 8", "Dan Da Dan",
                    "Spy x Family", "Blue Lock", "Frieren"
                },
                24
            );

            List<JSONObject> sections = new ArrayList<>();
            if (!simulcasts.isEmpty()) {
                sections.add(makeSectionRanked(
                    "crunchyroll-top10",
                    "Top 10 on Crunchyroll",
                    simulcasts.subList(0, Math.min(10, simulcasts.size())),
                    true
                ));
                sections.add(makeSection(
                    "crunchyroll-simulcasts",
                    "Crunchyroll Simulcasts & Hits",
                    simulcasts
                ));
            }
            sections.addAll(animeSections);

            List<JSONObject> hero = !simulcasts.isEmpty()
                ? makeHeroListFromItems(simulcasts, "CRUNCHYROLL")
                : animeHero;

            JSONObject res = new JSONObject();
            res.put("tab", "crunchyroll");
            JSONArray hArr = new JSONArray();
            for (int i = 0; i < Math.min(6, hero.size()); i++) hArr.put(hero.get(i));
            res.put("hero", hArr);
            JSONArray sArr = new JSONArray();
            for (JSONObject s : sections) sArr.put(s);
            res.put("sections", sArr);
            String out = res.toString();
            if (!sections.isEmpty()) setCached(cacheKey, out, 10 * 60 * 1000L);
            return out;
        }

        String tabId = "1";
        if ("series".equals(tab)) tabId = "5";
        else if ("anime".equals(tab)) tabId = "8";
        else if ("movies".equals(tab)) tabId = "2";
        else if ("shorttv".equals(tab)) tabId = "7";

        Object data;
        try {
            data = request("GET", "/wefeed-mobile-bff/tab-operating?page=" + page + "&tabId=" + tabId + "&version=", null);
        } catch (Exception netErr) {
            String stale = getStaleCached(cacheKey);
            if (stale != null) return stale;
            throw netErr;
        }
        JSONArray groups = new JSONArray();
        if (data instanceof JSONObject && ((JSONObject) data).optJSONArray("items") != null) {
            groups = ((JSONObject) data).optJSONArray("items");
        } else if (data instanceof JSONArray) {
            groups = (JSONArray) data;
        }

        List<JSONObject> hero = new ArrayList<>();
        List<JSONObject> sections = new ArrayList<>();
        Set<String> seenHero = new HashSet<>();
        Set<String> seenSecIds = new HashSet<>();

        for (int i = 0; i < groups.length(); i++) {
            JSONObject g = groups.optJSONObject(i);
            if (g == null) continue;
            String gTitle = g.optString("title", "").trim();
            String gType = g.optString("type", "");
            String gLower = gTitle.toLowerCase(Locale.US);

            if ("SINGLE_IMAGE".equals(gType) || "SPORT_LIVE".equals(gType)
                || gLower.contains("free premium") || gLower.contains("watch on tv")
                || gLower.contains("preschool") || gLower.contains("numbers")
                || gLower.contains("update now") || gLower.contains("update required")
                || gLower.contains("update app")) {
                continue;
            }

            JSONObject bannerObj = g.optJSONObject("banner");
            if (bannerObj != null && bannerObj.optJSONArray("banners") != null) {
                JSONArray banners = bannerObj.optJSONArray("banners");
                for (int j = 0; j < banners.length(); j++) {
                    JSONObject b = banners.optJSONObject(j);
                    if (b == null) continue;
                    JSONObject subj = b.optJSONObject("subject");
                    if (subj == null) subj = new JSONObject();
                    String sid = b.has("subjectId") ? String.valueOf(b.opt("subjectId")) : String.valueOf(subj.opt("subjectId"));
                    if (sid.isEmpty() || "null".equals(sid) || !seenHero.add(sid)) continue;

                    int stype = subj.optInt("subjectType", 1);
                    String bImg = b.optJSONObject("image") != null ? b.optJSONObject("image").optString("url", null) : null;
                    String sImg = subj.optJSONObject("cover") != null ? subj.optJSONObject("cover").optString("url", null) : null;

                    JSONObject hb = new JSONObject();
                    hb.put("id", sid);
                    hb.put("provider", "moviebox");
                    hb.put("title", subj.optString("title", b.optString("content", "Featured Title")));
                    hb.put("tag", "TRENDING");
                    hb.put("backdropUrl", bImg != null ? bImg : (sImg != null ? sImg : JSONObject.NULL));
                    hb.put("posterUrl", sImg != null ? sImg : (bImg != null ? bImg : JSONObject.NULL));
                    hb.put("mediaType", stype == 2 ? "series" : "movie");
                    String yr = extractYear(subj.optString("releaseDate", null));
                    hb.put("year", yr != null ? yr : JSONObject.NULL);
                    hb.put("rating", subj.has("imdbRatingValue") ? String.valueOf(subj.opt("imdbRatingValue")) : JSONObject.NULL);
                    hb.put("genre", subj.optString("genre", null));
                    hero.add(hb);
                }
            }

            JSONObject rankData = g.optJSONObject("rankingListData");
            if (rankData != null && rankData.optJSONArray("items") != null) {
                JSONArray tabGroups = rankData.optJSONArray("items");
                for (int t = 0; t < tabGroups.length(); t++) {
                    JSONObject tg = tabGroups.optJSONObject(t);
                    if (tg == null) continue;
                    JSONArray subs = tg.optJSONArray("subjects");
                    List<JSONObject> subItems = new ArrayList<>();
                    if (subs != null) {
                        for (int k = 0; k < subs.length(); k++) {
                            JSONObject item = subjectToCatalogItem(subs.optJSONObject(k));
                            if (item != null) {
                                subItems.add(item);
                                if (("Trending Movies".equals(gTitle) || "Trending TV Series".equals(gTitle))
                                    && seenHero.add(item.optString("id")) && hero.size() < 6) {
                                    JSONObject hb = new JSONObject();
                                    hb.put("id", item.optString("id"));
                                    hb.put("provider", "moviebox");
                                    hb.put("title", item.optString("title"));
                                    hb.put("tag", "TRENDING");
                                    hb.put("backdropUrl", item.opt("posterUrl"));
                                    hb.put("posterUrl", item.opt("posterUrl"));
                                    hb.put("mediaType", item.optString("mediaType"));
                                    hb.put("year", item.opt("year"));
                                    hb.put("rating", item.opt("rating"));
                                    hb.put("genre", item.opt("genre"));
                                    hero.add(0, hb);
                                }
                            }
                        }
                    }
                    List<JSONObject> uniq = dedupeItems(subItems);
                    if (!uniq.isEmpty()) {
                        String tgTitle = tg.optString("title", "");
                        String secTitle = !tgTitle.isEmpty() ? (gTitle + " · " + tgTitle) : gTitle;
                        String rawSecId = g.optString("opId", gTitle) + "-" + (!tgTitle.isEmpty() ? tgTitle : "list");
                        boolean ranked = secTitle.toLowerCase(Locale.US).contains("trending") || secTitle.toLowerCase(Locale.US).contains("top");
                        sections.add(makeSectionRanked(uniqueSectionId(seenSecIds, rawSecId, sections.size()), secTitle, uniq, ranked));
                    }
                }
            }

            JSONArray subjects = g.optJSONArray("subjects");
            if (subjects != null && subjects.length() > 0) {
                List<JSONObject> items = new ArrayList<>();
                for (int k = 0; k < subjects.length(); k++) {
                    JSONObject it = subjectToCatalogItem(subjects.optJSONObject(k));
                    if (it != null) items.add(it);
                }
                items = dedupeItems(items);
                if (!items.isEmpty()) {
                    String rawSecId = g.optString("opId", !gTitle.isEmpty() ? gTitle : String.valueOf(sections.size()));
                    sections.add(makeSection(uniqueSectionId(seenSecIds, rawSecId, sections.size()), !gTitle.isEmpty() ? gTitle : "Featured", items));
                }
            }

            JSONObject customData = g.optJSONObject("customData");
            if (customData != null && customData.optJSONArray("items") != null) {
                JSONArray cItems = customData.optJSONArray("items");
                List<JSONObject> items = new ArrayList<>();
                for (int k = 0; k < cItems.length(); k++) {
                    JSONObject c = cItems.optJSONObject(k);
                    if (c == null) continue;
                    JSONObject it = subjectToCatalogItem(c.optJSONObject("subject") != null ? c.optJSONObject("subject") : c);
                    if (it != null) items.add(it);
                }
                items = dedupeItems(items);
                if (!items.isEmpty()) {
                    String rawSecId = g.optString("opId", !gTitle.isEmpty() ? gTitle : String.valueOf(sections.size()));
                    sections.add(makeSection(uniqueSectionId(seenSecIds, rawSecId, sections.size()), !gTitle.isEmpty() ? gTitle : "Curated", items));
                }
            }
        }

        if (("home".equals(tab) || "asian".equals(tab)) && page == 1) {
            Future<List<JSONObject>> kdFut = parallelPool.submit(new Callable<List<JSONObject>>() {
                @Override
                public List<JSONObject> call() {
                    return fetchCuratedSearchBucket("home-kdrama", new String[]{"Squid Game", "Vincenzo", "Queen of Tears", "All of Us Are Dead"}, 14);
                }
            });
            Future<List<JSONObject>> cdFut = parallelPool.submit(new Callable<List<JSONObject>>() {
                @Override
                public List<JSONObject> call() {
                    return fetchCuratedSearchBucket("home-cdrama", new String[]{"Hidden Love", "When I Fly Towards You", "Love Between Fairy and Devil"}, 14);
                }
            });
            Future<List<JSONObject>> thFut = parallelPool.submit(new Callable<List<JSONObject>>() {
                @Override
                public List<JSONObject> call() {
                    return fetchCuratedSearchBucket("home-thriller", new String[]{"Shutter Island", "Gone Girl", "Prisoners"}, 14);
                }
            });
            Future<List<JSONObject>> crFut = parallelPool.submit(new Callable<List<JSONObject>>() {
                @Override
                public List<JSONObject> call() {
                    return fetchCuratedSearchBucket("home-crime", new String[]{"Breaking Bad", "Peaky Blinders", "Mirzapur"}, 14);
                }
            });
            long bucketDeadline = System.currentTimeMillis() + 4500L;
            List<JSONObject> kdItems = awaitBucketWithDeadline(kdFut, bucketDeadline);
            List<JSONObject> cdItems = awaitBucketWithDeadline(cdFut, bucketDeadline);
            List<JSONObject> thItems = awaitBucketWithDeadline(thFut, bucketDeadline);
            List<JSONObject> crItems = awaitBucketWithDeadline(crFut, bucketDeadline);

            if ("asian".equals(tab)) {
                String[] kws = {"k-drama", "c-drama", "asian", "korean", "chinese", "japanese", "anime", "thai", "indian", "bollywood", "south"};
                List<JSONObject> asianSections = new ArrayList<>();
                for (JSONObject sec : sections) {
                    String tl = sec.optString("title", "").toLowerCase(Locale.US);
                    for (String kw : kws) {
                        if (tl.contains(kw)) {
                            asianSections.add(sec);
                            break;
                        }
                    }
                }
                List<JSONObject> asianPool = new ArrayList<>();
                asianPool.addAll(kdItems);
                asianPool.addAll(cdItems);
                List<JSONObject> bestAsian = buildBestOfBestList(asianSections, asianPool, 10);
                List<JSONObject> curatedAsian = new ArrayList<>();
                if (!bestAsian.isEmpty()) curatedAsian.add(makeSectionRanked("asian-best-ranked", "Best of Asian Dramas · Top 10", bestAsian, true));
                if (!kdItems.isEmpty()) curatedAsian.add(makeSection("asian-korean-drama", "Korean Drama (K-Drama)", kdItems));
                if (!cdItems.isEmpty()) curatedAsian.add(makeSection("asian-chinese-drama", "Chinese Drama (C-Drama)", cdItems));
                for (JSONObject sec : asianSections) curatedAsian.add(sec);
                sections = curatedAsian;
                List<JSONObject> asianHero = makeHeroListFromItems(!bestAsian.isEmpty() ? bestAsian : kdItems, "ASIAN HITS");
                if (!asianHero.isEmpty()) hero = asianHero;
            } else {
                List<JSONObject> extra = new ArrayList<>();
                extra.addAll(thItems);
                extra.addAll(crItems);
                List<JSONObject> best10 = buildBestOfBestList(sections, extra, 10);
                List<JSONObject> enriched = new ArrayList<>();
                int headCount = Math.min(2, sections.size());
                for (int i = 0; i < headCount; i++) enriched.add(sections.get(i));
                if (!best10.isEmpty()) enriched.add(makeSectionRanked(uniqueSectionId(seenSecIds, "best-of-the-best", enriched.size()), "Best of the Best · Top 10", best10, true));
                if (!kdItems.isEmpty()) enriched.add(makeSection(uniqueSectionId(seenSecIds, "korean-drama", enriched.size()), "Korean Drama (K-Drama)", kdItems));
                if (!cdItems.isEmpty()) enriched.add(makeSection(uniqueSectionId(seenSecIds, "chinese-drama", enriched.size()), "Chinese Drama (C-Drama)", cdItems));
                if (!thItems.isEmpty()) enriched.add(makeSection(uniqueSectionId(seenSecIds, "thriller-picks", enriched.size()), "Thriller & Suspense", thItems));
                if (!crItems.isEmpty()) enriched.add(makeSection(uniqueSectionId(seenSecIds, "crime-picks", enriched.size()), "Crime & Mystery", crItems));
                for (int i = headCount; i < sections.size(); i++) enriched.add(sections.get(i));
                sections = enriched;
            }
        }

        if (sections.isEmpty() && hero.isEmpty()) {
            String stale = getStaleCached(cacheKey);
            if (stale != null) return stale;
        }

        JSONObject result = new JSONObject();
        result.put("tab", tab);
        JSONArray heroArr = new JSONArray();
        for (int i = 0; i < Math.min(6, hero.size()); i++) heroArr.put(hero.get(i));
        result.put("hero", heroArr);
        JSONArray secArr = new JSONArray();
        for (JSONObject s : sections) secArr.put(s);
        result.put("sections", secArr);

        String out = result.toString();
        if (!sections.isEmpty() || !hero.isEmpty()) {
            setCached(cacheKey, out, 5 * 60 * 1000L);
        }
        return out;
    }

    private static String uniqueSectionId(Set<String> seen, String rawId, int idx) {
        String base = (rawId == null || rawId.isEmpty()) ? ("sec-" + idx) : rawId;
        String cand = base;
        int c = 1;
        while (!seen.add(cand)) {
            cand = base + "-" + (c++);
        }
        return cand;
    }

    private static JSONObject makeSection(String id, String title, List<JSONObject> items) throws Exception {
        JSONObject s = new JSONObject();
        s.put("id", id);
        s.put("title", title);
        JSONArray arr = new JSONArray();
        for (JSONObject it : items) arr.put(it);
        s.put("items", arr);
        return s;
    }

    private static String stripSearchNoiseTokens(String q) {
        if (q == null) return "";
        String cleaned = q.replaceAll("(?i)\\b(part\\s*(?:one|two|three|iv|iii|ii|i|\\d+)|chapter\\s*\\d+|season\\s*\\d+|vol(?:ume)?\\s*\\d+)\\b", " ");
        cleaned = cleaned.replaceAll("(?i)\\b(full\\s*movie|movie|hindi|english|dubbed|subbed|cam|hd|4k|1080p|720p|(?:19|20)\\d{2})\\b", " ");
        cleaned = cleaned.replaceAll("[:\\-\u2013\u2014()\\[\\]]+", " ");
        return cleaned.replaceAll("\\s+", " ").trim();
    }

    private static String normalizeTitleForScore(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.US)
            .replaceAll("\\[[^\\]]*\\]", " ")
            .replaceAll("[^a-z0-9\\s]", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    private static class SearchEntry {
        final JSONObject item;
        boolean hasRes;
        final int firstSeenIdx;
        SearchEntry(JSONObject item, boolean hasRes, int firstSeenIdx) {
            this.item = item;
            this.hasRes = hasRes;
            this.firstSeenIdx = firstSeenIdx;
        }
    }

    private static void collectSearchV2Entries(Object dataObj, List<JSONObject> rawSubjects) {
        if (!(dataObj instanceof JSONObject)) return;
        JSONObject d = (JSONObject) dataObj;
        JSONArray results = d.optJSONArray("results");
        if (results != null) {
            for (int r = 0; r < results.length(); r++) {
                JSONObject grp = results.optJSONObject(r);
                if (grp == null) continue;
                String gTitle = grp.optString("title", "").toLowerCase(Locale.US);
                if (gTitle.contains("music") || gTitle.contains("sport")
                    || gTitle.contains("education") || gTitle.contains("fightzone")) {
                    continue;
                }
                JSONArray subs = grp.optJSONArray("subjects");
                if (subs != null) {
                    for (int k = 0; k < subs.length(); k++) {
                        JSONObject s = subs.optJSONObject(k);
                        if (s != null) rawSubjects.add(s);
                    }
                }
                JSONArray subGroups = grp.optJSONArray("groups");
                if (subGroups != null) {
                    for (int sg = 0; sg < subGroups.length(); sg++) {
                        JSONObject subGrp = subGroups.optJSONObject(sg);
                        JSONArray sgSubs = subGrp != null ? subGrp.optJSONArray("subjects") : null;
                        if (sgSubs != null) {
                            for (int k = 0; k < sgSubs.length(); k++) {
                                JSONObject s = sgSubs.optJSONObject(k);
                                if (s != null) rawSubjects.add(s);
                            }
                        }
                    }
                }
            }
        }
        JSONArray listArr = d.optJSONArray("list");
        if (listArr != null) {
            for (int k = 0; k < listArr.length(); k++) {
                JSONObject s = listArr.optJSONObject(k);
                if (s != null) rawSubjects.add(s);
            }
        }
        JSONArray topSubs = d.optJSONArray("subjects");
        if (topSubs != null) {
            for (int k = 0; k < topSubs.length(); k++) {
                JSONObject s = topSubs.optJSONObject(k);
                if (s != null) rawSubjects.add(s);
            }
        }
    }

    public List<JSONObject> searchMovieBox(String query, final int page) throws Exception {
        final String trimmed = query != null ? query.trim() : "";
        if (trimmed.isEmpty()) return new ArrayList<>();

        String cacheKey = "search:v2:" + trimmed.toLowerCase(Locale.US) + ":" + page;
        String cached = getCached(cacheKey);
        if (cached != null) {
            JSONArray arr = new JSONArray(cached);
            List<JSONObject> list = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) list.add(arr.optJSONObject(i));
            return list;
        }

        final String coreQuery = stripSearchNoiseTokens(trimmed);
        final boolean hasCoreVariant = page == 1
            && coreQuery.length() >= 2
            && !coreQuery.equalsIgnoreCase(trimmed);

        List<Future<Object>> futures = new ArrayList<>();
        futures.add(parallelPool.submit(new Callable<Object>() {
            @Override public Object call() {
                try {
                    JSONObject body = new JSONObject()
                        .put("keyword", trimmed)
                        .put("page", page)
                        .put("perPage", 20)
                        .put("subjectType", 0);
                    return request("POST", "/wefeed-mobile-bff/subject-api/search/v2", body.toString());
                } catch (Exception e) { return null; }
            }
        }));

        if (page == 1) {
            futures.add(parallelPool.submit(new Callable<Object>() {
                @Override public Object call() {
                    try {
                        JSONObject body = new JSONObject()
                            .put("keyword", trimmed)
                            .put("page", page)
                            .put("perPage", 20)
                            .put("subjectType", 0)
                            .put("tabId", "MovieTV");
                        return request("POST", "/wefeed-mobile-bff/subject-api/search/v2", body.toString());
                    } catch (Exception e) { return null; }
                }
            }));
            if (hasCoreVariant) {
                futures.add(parallelPool.submit(new Callable<Object>() {
                    @Override public Object call() {
                        try {
                            JSONObject body = new JSONObject()
                                .put("keyword", coreQuery)
                                .put("page", page)
                                .put("perPage", 20)
                                .put("subjectType", 0)
                                .put("tabId", "MovieTV");
                            return request("POST", "/wefeed-mobile-bff/subject-api/search/v2", body.toString());
                        } catch (Exception e) { return null; }
                    }
                }));
            }
        }

        Map<String, SearchEntry> byId = new HashMap<>();
        int orderIdx = 0;
        for (Future<Object> f : futures) {
            try {
                Object resObj = f.get(6000, TimeUnit.MILLISECONDS);
                List<JSONObject> rawSubjects = new ArrayList<>();
                collectSearchV2Entries(resObj, rawSubjects);
                for (JSONObject s : rawSubjects) {
                    int stype = s.optInt("subjectType", s.optInt("stype", 1));
                    if (stype == 5 || stype == 6 || stype == 9) continue;
                    JSONObject item = subjectToCatalogItem(s);
                    if (item == null) continue;
                    String id = item.optString("id");
                    boolean hasRes = s.optBoolean("hasResource", true);
                    SearchEntry existing = byId.get(id);
                    if (existing == null) {
                        byId.put(id, new SearchEntry(item, hasRes, orderIdx++));
                    } else if (hasRes && !existing.hasRes) {
                        existing.hasRes = true;
                    }
                }
            } catch (Exception ignored) {}
        }

        final String normFull = normalizeTitleForScore(trimmed);
        final String normCore = normalizeTitleForScore(coreQuery.isEmpty() ? trimmed : coreQuery);
        final List<String> queryTokens = new ArrayList<>();
        for (String w : normFull.split(" ")) {
            if (w.length() >= 2) queryTokens.add(w);
        }
        final List<String> coreTokens = new ArrayList<>();
        for (String w : normCore.split(" ")) {
            if (w.length() >= 2) coreTokens.add(w);
        }

        List<SearchEntry> entries = new ArrayList<>(byId.values());
        Collections.sort(entries, new Comparator<SearchEntry>() {
            private double score(SearchEntry entry) {
                String titleNorm = normalizeTitleForScore(entry.item.optString("title", ""));
                double s = 0;
                if (titleNorm.equals(normFull)) s += 200;
                else if (titleNorm.equals(normCore)) s += 160;
                else if (titleNorm.startsWith(normFull)) s += 130;
                else if (titleNorm.contains(normFull)) s += 110;
                else if (normCore.length() >= 3 && titleNorm.contains(normCore)) s += 90;

                if (!coreTokens.isEmpty()) {
                    int m = 0;
                    for (String t : coreTokens) if (titleNorm.contains(t)) m++;
                    s += ((double) m / coreTokens.size()) * 60.0;
                }
                if (!queryTokens.isEmpty()) {
                    int m = 0;
                    for (String t : queryTokens) if (titleNorm.contains(t)) m++;
                    s += ((double) m / queryTokens.size()) * 35.0;
                }
                if (entry.hasRes) s += 25;
                if (!entry.item.isNull("posterUrl")) s += 4;
                s -= entry.firstSeenIdx * 0.2;
                return s;
            }
            @Override
            public int compare(SearchEntry a, SearchEntry b) {
                return Double.compare(score(b), score(a));
            }
        });

        List<JSONObject> mapped = new ArrayList<>();
        JSONArray arr = new JSONArray();
        for (SearchEntry entry : entries) {
            mapped.add(entry.item);
            arr.put(entry.item);
        }
        if (!mapped.isEmpty()) {
            setCached(cacheKey, arr.toString(), 3 * 60 * 1000L);
        }
        return mapped;
    }

    public String fetchPlatformJson(String platform) throws Exception {
        String platKey = platform != null ? platform.toLowerCase(Locale.US) : "prime";
        if ("sonyliv".equals(platKey)) {
            JSONObject emptySony = new JSONObject();
            emptySony.put("platform", "sonyliv");
            emptySony.put("hero", new JSONArray());
            emptySony.put("sections", new JSONArray());
            emptySony.put("items", new JSONArray());
            return emptySony.toString();
        }
        if ("shorttv".equals(platKey) || "crunchyroll".equals(platKey)) {
            String feedStr = fetchHomeFeedJson(platKey, 1);
            JSONObject feedObj = new JSONObject(feedStr);
            JSONArray sections = feedObj.optJSONArray("sections");
            JSONArray items = new JSONArray();
            Set<String> seen = new HashSet<>();
            if (sections != null) {
                for (int i = 0; i < sections.length(); i++) {
                    JSONObject sec = sections.optJSONObject(i);
                    JSONArray secItems = sec != null ? sec.optJSONArray("items") : null;
                    if (secItems == null) continue;
                    for (int j = 0; j < secItems.length(); j++) {
                        JSONObject it = secItems.optJSONObject(j);
                        if (it == null) continue;
                        if (seen.add(it.optString("id"))) items.put(it);
                    }
                }
            }
            JSONObject res = new JSONObject();
            res.put("platform", platKey);
            res.put("hero", feedObj.optJSONArray("hero") != null ? feedObj.optJSONArray("hero") : new JSONArray());
            res.put("sections", sections != null ? sections : new JSONArray());
            res.put("items", items);
            return res.toString();
        }

        Map<String, String[]> qMap = new HashMap<>();
        qMap.put("prime", new String[] {"Mirzapur", "Panchayat", "Reacher", "The Boys", "Fallout", "Farzi"});
        qMap.put("hotstar", new String[] {"Special Ops", "Criminal Justice", "Shogun", "Aarya", "Taaza Khabar", "The Bear"});
        qMap.put("apple", new String[] {"Severance", "Silo", "Ted Lasso", "Foundation", "Slow Horses", "The Morning Show"});
        qMap.put("hbomax", new String[] {"House of the Dragon", "The Last of Us", "The Penguin", "Dune", "Succession", "Chernobyl"});
        qMap.put("zee5", new String[] {"Sunflower", "Rangbaaz", "Gadar 2", "Pitchers", "Abhay", "Sirf Ek Bandaa Kaafi Hai"});
        qMap.put("netflix", new String[] {"Stranger Things", "Squid Game", "Money Heist", "Wednesday", "Dark", "Sacred Games"});
        qMap.put("disney", new String[] {"Avengers", "Mandalorian", "Inside Out", "Loki", "Deadpool", "Moana"});

        String[] queries = qMap.get(platKey);
        if (queries == null) queries = new String[] {platform};

        Set<String> seen = new HashSet<>();
        JSONArray items = new JSONArray();
        for (String q : queries) {
            try {
                List<JSONObject> list = searchMovieBox(q, 1);
                for (int i = 0; i < Math.min(8, list.size()); i++) {
                    JSONObject it = list.get(i);
                    if (seen.add(it.optString("id"))) items.put(it);
                }
            } catch (Exception ignored) {}
        }
        JSONObject res = new JSONObject();
        res.put("platform", platform);
        res.put("items", items);
        return res.toString();
    }

    public String fetchDetailsJson(String subjectId) throws Exception {
        String cacheKey = "details:" + subjectId;
        String cached = getCached(cacheKey);
        if (cached != null) return cached;

        final String rawSeasonCached = getCached("rawseason:" + subjectId);
        Future<Object> seasonFut = parallelPool.submit(new Callable<Object>() {
            @Override
            public Object call() {
                try {
                    if (rawSeasonCached != null) {
                        String t = rawSeasonCached.trim();
                        return t.startsWith("[") ? new JSONArray(t) : new JSONObject(t);
                    }
                    Object seObj = request("GET", "/wefeed-mobile-bff/subject-api/season-info?subjectId=" + URLEncoder.encode(subjectId, "UTF-8"), null);
                    if (seObj != null) {
                        setCached("rawseason:" + subjectId, seObj.toString(), 10 * 60 * 1000L);
                    }
                    return seObj;
                } catch (Exception e) {
                    return null;
                }
            }
        });

        JSONObject raw;
        try {
            String rawCached = getCached("rawget:" + subjectId);
            raw = rawCached != null ? new JSONObject(rawCached)
                : (JSONObject) request("GET", "/wefeed-mobile-bff/subject-api/get?subjectId=" + URLEncoder.encode(subjectId, "UTF-8"), null);
            if (rawCached == null && raw != null) {
                setCached("rawget:" + subjectId, raw.toString(), 10 * 60 * 1000L);
            }
        } catch (Exception netErr) {
            seasonFut.cancel(true);
            String stale = getStaleCached(cacheKey);
            if (stale != null) return stale;
            throw netErr;
        }
        JSONObject subject = raw.optJSONObject("subject") != null ? raw.optJSONObject("subject") : raw;

        int stype = subject.optInt("subjectType", subject.optInt("stype", 1));
        String mediaType = (stype == 2 || stype == 7 || subject.optInt("seNum", 0) > 0) ? "series" : "movie";

        JSONArray seasons = new JSONArray();
        if ("series".equals(mediaType)) {
            try {
                Object seData = seasonFut.get(5000L, TimeUnit.MILLISECONDS);
                JSONArray seArr = null;
                if (seData instanceof JSONObject) seArr = ((JSONObject) seData).optJSONArray("seasons");
                else if (seData instanceof JSONArray) seArr = (JSONArray) seData;
                if (seArr != null) {
                    for (int i = 0; i < seArr.length(); i++) {
                        JSONObject se = seArr.optJSONObject(i);
                        if (se == null) continue;
                        int seNum = se.optInt("se", 1);
                        int maxEp = se.optInt("maxEp", 0);
                        JSONArray epNums = se.optJSONArray("episodeNumbers");
                        JSONArray eps = new JSONArray();
                        if (epNums != null && epNums.length() > 0) {
                            for (int j = 0; j < epNums.length(); j++) {
                                int num = epNums.optInt(j, j + 1);
                                JSONObject epObj = new JSONObject();
                                epObj.put("season", seNum);
                                epObj.put("number", num);
                                epObj.put("title", "Episode " + num);
                                eps.put(epObj);
                            }
                        } else {
                            int count = maxEp > 0 ? maxEp : 1;
                            for (int j = 1; j <= count; j++) {
                                JSONObject epObj = new JSONObject();
                                epObj.put("season", seNum);
                                epObj.put("number", j);
                                epObj.put("title", "Episode " + j);
                                eps.put(epObj);
                            }
                        }
                        JSONObject seObj = new JSONObject();
                        seObj.put("number", seNum);
                        seObj.put("episodes", eps);
                        seasons.put(seObj);
                    }
                }
            } catch (Exception ignored) {}
            if (seasons.length() == 0) {
                JSONObject ep1 = new JSONObject().put("season", 1).put("number", 1).put("title", "Episode 1");
                seasons.put(new JSONObject().put("number", 1).put("episodes", new JSONArray().put(ep1)));
            }
        } else {
            seasonFut.cancel(true);
        }

        JSONArray dubs = new JSONArray();
        JSONArray rawDubs = subject.optJSONArray("dubs");
        if (rawDubs != null) {
            for (int i = 0; i < rawDubs.length(); i++) {
                JSONObject d = rawDubs.optJSONObject(i);
                if (d == null) continue;
                dubs.put(new JSONObject()
                    .put("subjectId", d.optString("subjectId", subjectId))
                    .put("language", d.optString("lanCode", ""))
                    .put("label", d.optString("lanName", "Audio")));
            }
        }

        List<String> staff = new ArrayList<>();
        JSONArray castArr = new JSONArray();
        Map<String, JSONObject> castByKey = new java.util.LinkedHashMap<>();
        JSONArray staffList = subject.optJSONArray("staffList");
        if (staffList != null) {
            for (int i = 0; i < staffList.length(); i++) {
                JSONObject stObj = staffList.optJSONObject(i);
                if (stObj == null) continue;
                String n = stObj.optString("name", "").trim();
                if (n.isEmpty()) continue;
                String stId = stObj.optString("staffId", "").trim();
                String key = !stId.isEmpty() ? stId : n.toLowerCase(Locale.US);
                String avatar = stObj.optString("avatarUrl", "").trim();
                if (avatar.isEmpty()) avatar = stObj.optString("avatar", "").trim();
                String charName = stObj.optString("character", "").trim();
                if (charName.isEmpty()) charName = stObj.optString("role", "").trim();

                if (castByKey.containsKey(key)) {
                    JSONObject prev = castByKey.get(key);
                    if (prev != null) {
                        if (prev.optString("avatarUrl", "").isEmpty() && !avatar.isEmpty()) {
                            prev.put("avatarUrl", avatar);
                        }
                        if (prev.optString("character", "").isEmpty() && !charName.isEmpty()) {
                            prev.put("character", charName);
                        }
                    }
                    continue;
                }
                if (castByKey.size() >= 16) break;
                JSONObject cObj = new JSONObject();
                if (!stId.isEmpty()) cObj.put("id", stId);
                cObj.put("name", n);
                if (!charName.isEmpty()) cObj.put("character", charName);
                cObj.put("avatarUrl", !avatar.isEmpty() ? avatar : JSONObject.NULL);
                castByKey.put(key, cObj);
                castArr.put(cObj);
                if (staff.size() < 8) staff.add(n);
            }
        }

        JSONArray genres = new JSONArray();
        Object gObj = subject.opt("genre");
        if (gObj instanceof JSONArray) {
            genres = (JSONArray) gObj;
        } else if (gObj instanceof String) {
            for (String p : ((String) gObj).split(",")) {
                if (!p.trim().isEmpty()) genres.put(p.trim());
            }
        }

        final String resolvedId = subject.optString("subjectId", subjectId);
        final String resolvedTitle = subject.optString("title", "Unknown Title");

        JSONArray relatedArr = new JSONArray();
        Set<String> seenRel = new HashSet<>();
        seenRel.add(resolvedId);
        for (Map.Entry<String, CacheEntry> ce : cache.entrySet()) {
            if (!ce.getKey().startsWith("home:") || ce.getValue() == null || ce.getValue().value == null) continue;
            try {
                JSONObject homeObj = new JSONObject(ce.getValue().value);
                JSONArray secs = homeObj.optJSONArray("sections");
                if (secs == null) continue;
                for (int si = 0; si < secs.length(); si++) {
                    JSONObject sec = secs.optJSONObject(si);
                    JSONArray items = sec != null ? sec.optJSONArray("items") : null;
                    if (items == null) continue;
                    for (int ii = 0; ii < items.length(); ii++) {
                        JSONObject it = items.optJSONObject(ii);
                        if (it == null) continue;
                        String itId = it.optString("id", "");
                        if (itId.isEmpty() || seenRel.contains(itId)) continue;
                        seenRel.add(itId);
                        relatedArr.put(it);
                        if (relatedArr.length() >= 18) break;
                    }
                    if (relatedArr.length() >= 18) break;
                }
            } catch (Exception ignored) {}
            if (relatedArr.length() >= 18) break;
        }

        long durSec = subject.optLong("durationSeconds", subject.optLong("duration", 0));
        String duration = durSec > 60 ? (Math.round(durSec / 60.0) + "m") : null;
        String coverUrl = subject.optJSONObject("cover") != null ? subject.optJSONObject("cover").optString("url", null) : subject.optString("coverUrl", null);
        JSONArray stills = subject.optJSONArray("stills");
        String backdropUrl = (stills != null && stills.length() > 0 && stills.optJSONObject(0) != null)
            ? stills.optJSONObject(0).optString("url", coverUrl) : coverUrl;

        JSONObject details = new JSONObject();
        details.put("id", resolvedId);
        details.put("provider", "moviebox");
        details.put("title", resolvedTitle);
        details.put("mediaType", mediaType);
        String yr = extractYear(subject.optString("releaseDate", subject.optString("year", "")));
        details.put("year", yr != null ? yr : JSONObject.NULL);
        String desc = subject.optString("description", subject.optString("intro", ""));
        details.put("description", !desc.isEmpty() ? desc : JSONObject.NULL);
        details.put("imdbRating", subject.has("imdbRatingValue") ? String.valueOf(subject.opt("imdbRatingValue")) : JSONObject.NULL);
        details.put("director", !subject.optString("director", "").isEmpty() ? subject.optString("director") : JSONObject.NULL);
        String stars = subject.optString("stars", "");
        if (stars.isEmpty() && !staff.isEmpty()) stars = String.join(", ", staff);
        details.put("stars", !stars.isEmpty() ? stars : JSONObject.NULL);
        details.put("posterUrl", coverUrl != null ? coverUrl : JSONObject.NULL);
        details.put("backdropUrl", backdropUrl != null ? backdropUrl : JSONObject.NULL);
        details.put("duration", duration != null ? duration : JSONObject.NULL);
        details.put("genres", genres);
        details.put("country", !subject.optString("countryName", "").isEmpty() ? subject.optString("countryName") : JSONObject.NULL);
        details.put("seasons", seasons);
        details.put("dubs", dubs);
        details.put("cast", castArr);
        details.put("related", relatedArr);

        String out = details.toString();
        setCached(cacheKey, out, 10 * 60 * 1000L);
        return out;
    }

    public String fetchStreamsJson(String subjectId, int season, int episode) throws Exception {
        String streamsCacheKey = "streams:" + subjectId + ":" + season + ":" + episode;
        String cachedStreams = getCached(streamsCacheKey);
        if (cachedStreams != null) return cachedStreams;

        final String encId = URLEncoder.encode(subjectId, "UTF-8");
        final String qs = (season == 0 && episode == 0)
            ? ("subjectId=" + encId)
            : ("subjectId=" + encId + "&se=" + season + "&ep=" + episode);
        final String playV1Path = "/wefeed-mobile-bff/subject-api/play-info?" + qs;
        final String playV2Path = "/wefeed-mobile-bff/subject-api/play-info/v2?" + qs;
        final String resPath = "/wefeed-mobile-bff/subject-api/resource?" + qs + "&page=1&perPage=20";

        final String rawGetCached = getCached("rawget:" + subjectId);

        Future<JSONObject> playV1Fut = parallelPool.submit(new Callable<JSONObject>() {
            @Override public JSONObject call() {
                try { return (JSONObject) request("GET", playV1Path, null); } catch (Exception e) { return null; }
            }
        });
        Future<JSONObject> playV2Fut = parallelPool.submit(new Callable<JSONObject>() {
            @Override public JSONObject call() {
                try { return (JSONObject) request("GET", playV2Path, null); } catch (Exception e) { return null; }
            }
        });
        Future<JSONObject> resFut = parallelPool.submit(new Callable<JSONObject>() {
            @Override public JSONObject call() {
                try { return (JSONObject) request("GET", resPath, null); } catch (Exception e) { return null; }
            }
        });
        Future<JSONObject> detFut = parallelPool.submit(new Callable<JSONObject>() {
            @Override public JSONObject call() {
                try {
                    if (rawGetCached != null) return new JSONObject(rawGetCached);
                    JSONObject r = (JSONObject) request("GET", "/wefeed-mobile-bff/subject-api/get?subjectId=" + encId, null);
                    if (r != null) setCached("rawget:" + subjectId, r.toString(), 10 * 60 * 1000L);
                    return r;
                } catch (Exception e) { return null; }
            }
        });

        JSONObject playV1Data = playV1Fut.get();
        JSONObject playV2Data = playV2Fut.get();
        JSONObject resData = resFut.get();
        JSONObject detData = detFut.get();

        final List<JSONObject> fullReleases = new ArrayList<>();
        final List<JSONObject> previewReleases = new ArrayList<>();
        final List<JSONObject> subtitles = new ArrayList<>();
        final Set<String> seenUrls = new HashSet<>();
        final Set<String> seenMp4Res = new HashSet<>();
        final Set<String> seenSubUrls = new HashSet<>();
        final List<String> captionResIds = new ArrayList<>();

        JSONArray resList = resData != null ? resData.optJSONArray("list") : null;
        collectResourceArray(resList, season, episode, fullReleases, subtitles, seenUrls, seenMp4Res, seenSubUrls, captionResIds);

        if (fullReleases.isEmpty() && resData != null) {
            JSONObject pager = resData.optJSONObject("pager");
            boolean hasMore = pager != null && pager.optBoolean("hasMore", false);
            if (hasMore) {
                List<Future<JSONObject>> extraPages = new ArrayList<>();
                for (int page = 2; page <= 3; page++) {
                    final int pg = page;
                    extraPages.add(parallelPool.submit(new Callable<JSONObject>() {
                        @Override public JSONObject call() {
                            try {
                                String nextPath = "/wefeed-mobile-bff/subject-api/resource?" + qs + "&page=" + pg + "&perPage=20";
                                return (JSONObject) request("GET", nextPath, null);
                            } catch (Exception e) { return null; }
                        }
                    }));
                }
                for (Future<JSONObject> pf : extraPages) {
                    try {
                        JSONObject nextRes = pf.get(3500, TimeUnit.MILLISECONDS);
                        JSONArray pageItems = nextRes != null ? nextRes.optJSONArray("list") : null;
                        if (pageItems != null && pageItems.length() > 0) {
                            collectResourceArray(pageItems, season, episode, fullReleases, subtitles, seenUrls, seenMp4Res, seenSubUrls, captionResIds);
                        }
                    } catch (Exception ignored) {}
                }
            }
        }

        if (subtitles.isEmpty() && !captionResIds.isEmpty()) {
            final String rid = captionResIds.get(0);
            Future<JSONObject> capFut = parallelPool.submit(new Callable<JSONObject>() {
                @Override public JSONObject call() {
                    try {
                        return (JSONObject) request("GET",
                            "/wefeed-mobile-bff/subject-api/get-ext-captions?subjectId=" + encId + "&resourceId=" + URLEncoder.encode(rid, "UTF-8"), null);
                    } catch (Exception e) { return null; }
                }
            });
            try {
                JSONObject capData = capFut.get(250, TimeUnit.MILLISECONDS);
                JSONArray extCaps = capData != null ? capData.optJSONArray("extCaptions") : null;
                if (extCaps != null) {
                    for (int c = 0; c < extCaps.length(); c++) {
                        JSONObject cap = extCaps.optJSONObject(c);
                        if (cap != null && !cap.optString("url", "").isEmpty() && seenSubUrls.add(cap.optString("url"))) {
                            subtitles.add(new JSONObject()
                                .put("name", cap.optString("lanName", cap.optString("lan", "Subtitles")))
                                .put("url", cap.optString("url")));
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        if (detData != null) {
            JSONArray detectors = detData.optJSONArray("resourceDetectors");
            if (detectors != null) {
                for (int i = 0; i < detectors.length(); i++) {
                    JSONObject det = detectors.optJSONObject(i);
                    if (det == null) continue;
                    JSONArray resArr = det.optJSONArray("resolutionList");
                    if (resArr != null && resArr.length() > 0) {
                        collectResourceArray(resArr, season, episode, fullReleases, subtitles, seenUrls, seenMp4Res, seenSubUrls, captionResIds);
                    }
                    String dUrl = det.optString("downloadUrl", "");
                    if (season == 0 && episode == 0 && dUrl.startsWith("http") && !isDeprecationNoticeUrl(dUrl)) {
                        String baseUrl = dUrl.split("\\?")[0];
                        if (seenUrls.add(baseUrl)) {
                            String codec = det.optString("codecName", "");
                            JSONObject mirror = new JSONObject()
                                .put("label", "Direct MP4")
                                .put("url", dUrl)
                                .put("headers", new JSONObject().put("User-Agent", userAgent))
                                .put("format", "mp4");
                            JSONObject rel = new JSONObject();
                            rel.put("id", det.optString("resourceId", "det-" + fullReleases.size()));
                            rel.put("filename", detData.optString("title", "Movie") + " " + (!codec.isEmpty() ? codec : "MP4"));
                            rel.put("quality", "480p");
                            rel.put("codec", !codec.isEmpty() ? codec : JSONObject.NULL);
                            rel.put("sizeBytes", det.has("firstSize") ? det.optLong("firstSize") : JSONObject.NULL);
                            rel.put("season", JSONObject.NULL);
                            rel.put("episode", JSONObject.NULL);
                            rel.put("mirrors", new JSONArray().put(mirror));
                            fullReleases.add(rel);
                        }
                    }
                }
            }
        }

        collectPlayInfoData(playV1Data, season, episode, fullReleases, previewReleases, seenUrls, seenMp4Res);
        collectPlayInfoData(playV2Data, season, episode, fullReleases, previewReleases, seenUrls, seenMp4Res);

        List<JSONObject> releases = !fullReleases.isEmpty() ? fullReleases : previewReleases;

        Collections.sort(releases, new Comparator<JSONObject>() {
            private int fmtRank(JSONObject r) {
                JSONArray m = r.optJSONArray("mirrors");
                String fmt = (m != null && m.length() > 0) ? m.optJSONObject(0).optString("format", "dash") : "dash";
                if ("mp4".equals(fmt)) return 0;
                if ("hls".equals(fmt)) return 1;
                return 2;
            }
            private int codecRank(JSONObject r) {
                String c = r.optString("codec", "").toLowerCase(Locale.US);
                if (c.contains("264") || c.contains("avc")) return 0;
                if (c.isEmpty() || "null".equals(c)) return 1;
                if (c.contains("265") || c.contains("hevc") || c.contains("hev")) return 2;
                return 1;
            }
            private int resNum(JSONObject r) {
                try {
                    return Integer.parseInt(r.optString("quality", "0").replaceAll("[^0-9]", ""));
                } catch (Exception e) {
                    return 0;
                }
            }
            @Override
            public int compare(JSONObject a, JSONObject b) {
                int fd = fmtRank(a) - fmtRank(b);
                if (fd != 0) return fd;
                int rd = resNum(b) - resNum(a);
                if (rd != 0) return rd;
                return codecRank(a) - codecRank(b);
            }
        });

        Set<String> seenRelIds = new HashSet<>();
        Set<String> seenQualityFmt = new HashSet<>();
        List<JSONObject> dedupedReleases = new ArrayList<>();
        for (int i = 0; i < releases.size(); i++) {
            JSONObject rel = releases.get(i);
            String rid = rel.optString("id", "rel-" + i);
            if (!seenRelIds.add(rid)) {
                rid = rid + "-m" + i;
                rel.put("id", rid);
            }
            String qKey = rel.optString("quality", "").trim().toLowerCase(Locale.US);
            JSONArray ms = rel.optJSONArray("mirrors");
            String fmtKey = (ms != null && ms.length() > 0 && ms.optJSONObject(0) != null)
                ? ms.optJSONObject(0).optString("format", "mp4").toLowerCase(Locale.US)
                : "mp4";
            if (!qKey.isEmpty() && !"auto".equals(qKey) && !seenQualityFmt.add(qKey + "|" + fmtKey)) {
                continue;
            }
            dedupedReleases.add(rel);
        }

        JSONObject out = new JSONObject();
        out.put("releases", new JSONArray(dedupedReleases));
        out.put("subtitles", new JSONArray(subtitles));
        String outStr = out.toString();
        if (!dedupedReleases.isEmpty()) {
            setCached(streamsCacheKey, outStr, 5 * 60 * 1000L);
        }
        return outStr;
    }

    private void collectPlayInfoData(
        JSONObject playData,
        int season,
        int episode,
        List<JSONObject> fullReleases,
        List<JSONObject> previewReleases,
        Set<String> seenUrls,
        Set<String> seenMp4Res
    ) throws Exception {
        if (playData == null || playData.optJSONArray("streams") == null) return;
        JSONArray streams = playData.optJSONArray("streams");
        for (int i = 0; i < streams.length(); i++) {
            JSONObject s = streams.optJSONObject(i);
            if (s == null) continue;
            String signCookie = s.optString("signCookie", "");
            String rawUrl = s.optString("url", "");
            String resolvedFromPolicy = resolveDashManifestFromPolicy(signCookie);
            boolean isRawValid = rawUrl.startsWith("http") && !isDeprecationNoticeUrl(rawUrl);
            String resolved = (isRawValid && !rawUrl.toLowerCase(Locale.US).contains("/preview/"))
                ? rawUrl
                : (resolvedFromPolicy != null ? resolvedFromPolicy : (isRawValid ? rawUrl : null));
            if (resolved == null) continue;
            String baseUrl = resolved.split("\\?")[0];

            boolean isPreviewClip = resolved.toLowerCase(Locale.US).contains("/preview/")
                || rawUrl.toLowerCase(Locale.US).contains("/preview/");

            String sFmt = s.optString("format", "").toUpperCase(Locale.US);
            String format = resolved.contains(".m3u8") ? "hls"
                : ((resolved.contains(".mpd") || "DASH".equals(sFmt)) ? "dash" : "mp4");

            String resStr = s.optString("resolutions", playData.optString("displayResolutions", "720"));
            List<Integer> resList = new ArrayList<>();
            for (String p : resStr.split(",")) {
                try {
                    int n = Integer.parseInt(p.trim());
                    if (n > 0 && !resList.contains(n)) resList.add(n);
                } catch (Exception ignored) {}
            }
            if (resList.isEmpty()) resList.add(720);
            Collections.sort(resList, Collections.reverseOrder());

            JSONObject hdrs = new JSONObject().put("User-Agent", userAgent);
            if (!"mp4".equals(format) || !signCookie.isEmpty()) {
                hdrs.put("Referer", STREAM_REFERER);
            }
            if (!signCookie.isEmpty()) hdrs.put("Cookie", signCookie.replaceAll(";+$", ""));

            int emitCount = "dash".equals(format) ? resList.size() : 1;
            for (int rIdx = 0; rIdx < emitCount; rIdx++) {
                int resValNum = resList.get(rIdx);
                String dedupKey = "dash".equals(format) ? (baseUrl + "#" + resValNum) : baseUrl;
                if (!seenUrls.add(dedupKey)) continue;
                if ("mp4".equals(format)) {
                    seenMp4Res.add(resValNum + "p");
                }

                JSONObject mirror = new JSONObject()
                    .put("label", isPreviewClip ? (resValNum + "p 15m Preview") : (resValNum + "p " + format.toUpperCase(Locale.US)))
                    .put("url", resolved)
                    .put("headers", hdrs)
                    .put("format", format);

                String codec = s.optString("codecName", "");
                JSONObject rel = new JSONObject();
                String baseId = s.optString("id", "stream-" + (fullReleases.size() + previewReleases.size()));
                rel.put("id", "dash".equals(format) ? (baseId + "-" + resValNum) : baseId);
                rel.put("filename", playData.optString("title", "Stream " + resValNum + "p"));
                rel.put("quality", isPreviewClip ? (resValNum + "p (15m Preview)") : (resValNum + "p"));
                rel.put("codec", !codec.isEmpty() ? codec : JSONObject.NULL);
                rel.put("sizeBytes", s.has("size") ? s.optLong("size") : JSONObject.NULL);
                rel.put("season", season > 0 ? season : JSONObject.NULL);
                rel.put("episode", episode > 0 ? episode : JSONObject.NULL);
                rel.put("mirrors", new JSONArray().put(mirror));
                if (isPreviewClip) {
                    previewReleases.add(rel);
                } else {
                    fullReleases.add(rel);
                }
            }
        }
    }

    private void collectResourceArray(
        JSONArray resList,
        int season,
        int episode,
        List<JSONObject> fullReleases,
        List<JSONObject> subtitles,
        Set<String> seenUrls,
        Set<String> seenMp4Res,
        Set<String> seenSubUrls,
        List<String> captionResIds
    ) throws Exception {
        if (resList == null) return;
        for (int i = 0; i < resList.length(); i++) {
            JSONObject item = resList.optJSONObject(i);
            if (item == null) continue;
            int itemSe = item.optInt("se", 0);
            int itemEp = item.optInt("ep", 0);
            if ((season != 0 || episode != 0) && (itemSe != season || itemEp != episode)) continue;

            JSONArray caps = item.optJSONArray("extCaptions");
            if (caps != null) {
                for (int c = 0; c < caps.length(); c++) {
                    JSONObject cap = caps.optJSONObject(c);
                    if (cap != null && !cap.optString("url", "").isEmpty() && seenSubUrls.add(cap.optString("url"))) {
                        subtitles.add(new JSONObject()
                            .put("name", cap.optString("lanName", cap.optString("lan", "Subtitles")))
                            .put("url", cap.optString("url")));
                    }
                }
            }

            String link = item.optString("resourceLink", item.optString("url", ""));
            if (link.startsWith("http") && !isDeprecationNoticeUrl(link)) {
                String baseUrl = link.split("\\?")[0];
                if (seenUrls.add(baseUrl)) {
                    String resNum = item.optInt("resolution", 0) > 0 ? (item.optInt("resolution") + "p") : "HD";
                    seenMp4Res.add(resNum);
                    String format = link.contains(".m3u8") ? "hls" : (link.contains(".mpd") ? "dash" : "mp4");
                    JSONObject hdrs = new JSONObject().put("User-Agent", userAgent);
                    JSONObject mirror = new JSONObject()
                        .put("label", resNum + " Direct " + format.toUpperCase(Locale.US))
                        .put("url", link)
                        .put("headers", hdrs)
                        .put("format", format);

                    JSONObject rel = new JSONObject();
                    rel.put("id", item.optString("resourceId", item.optString("id", "res-" + fullReleases.size())));
                    rel.put("filename", item.optString("title", item.optString("fileName", "Stream " + resNum)));
                    rel.put("quality", resNum);
                    String codec = item.optString("codecName", "");
                    rel.put("codec", !codec.isEmpty() ? codec : JSONObject.NULL);
                    rel.put("sizeBytes", item.has("size") ? item.optLong("size") : JSONObject.NULL);
                    rel.put("season", season > 0 ? season : JSONObject.NULL);
                    rel.put("episode", episode > 0 ? episode : JSONObject.NULL);
                    rel.put("mirrors", new JSONArray().put(mirror));
                    fullReleases.add(rel);
                }
            }

            String resourceId = item.optString("resourceId", "");
            if (!resourceId.isEmpty()) captionResIds.add(resourceId);
        }
    }

    // --- Dramachi Helper ---
    private JSONObject safeGetJson(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(5500);
            if (conn.getResponseCode() >= 400) return null;
            String txt = readStreamToString(conn.getInputStream()).trim();
            if (txt.isEmpty()) return null;
            return new JSONObject(txt);
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static List<String> tokenizeDramachiQuery(String q) {
        String clean = q.toLowerCase(Locale.US).replaceAll("[^a-z0-9\\s]", " ");
        List<String> tokens = new ArrayList<>();
        for (String w : clean.split("\\s+")) {
            if (w.length() >= 2 && !"the".equals(w) && !"part".equals(w)
                && !"movie".equals(w) && !"full".equals(w) && !"hindi".equals(w)) {
                tokens.add(w);
            }
        }
        return tokens;
    }

    public List<JSONObject> searchDramachi(String query) {
        List<JSONObject> out = new ArrayList<>();
        String trimmed = query != null ? query.trim() : "";
        if (trimmed.isEmpty()) return out;
        try {
            // api.nodeobjects.com filters on &q= (it ignores &keyword=)
            JSONObject json = safeGetJson(DRAMACHI_BASE + "?interface=search&q=" + URLEncoder.encode(trimmed, "UTF-8"));
            if (json == null || json.optJSONArray("data") == null) return out;
            List<String> tokens = tokenizeDramachiQuery(trimmed);
            JSONArray arr = json.optJSONArray("data");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.optJSONObject(i);
                if (it == null) continue;
                String itemTitle = it.optString("title", "Unknown");
                if (!tokens.isEmpty()) {
                    String tl = itemTitle.toLowerCase(Locale.US);
                    boolean anyMatch = false;
                    for (String tok : tokens) {
                        if (tl.contains(tok)) {
                            anyMatch = true;
                            break;
                        }
                    }
                    if (!anyMatch) continue;
                }
                String content = it.optString("content", "").toLowerCase(Locale.US);
                boolean isMovie = "movies".equals(content) || "movie".equals(content);
                String thumb = it.optString("thumb", "").trim();
                out.add(new JSONObject()
                    .put("id", it.optString("id"))
                    .put("provider", "dramachi")
                    .put("title", itemTitle)
                    .put("mediaType", isMovie ? "movie" : "series")
                    .put("year", !it.optString("year", "").isEmpty() ? it.optString("year") : JSONObject.NULL)
                    .put("posterUrl", !thumb.isEmpty() ? (DRAMACHI_IMG + thumb) : JSONObject.NULL));
            }
        } catch (Exception ignored) {}
        return out;
    }

    public String fetchDramachiDetailsJson(String id) throws Exception {
        String titleId = id.contains("::") ? id.split("::")[0].trim() : id.trim();
        String targetRip = id.contains("::") ? id.split("::")[1].trim() : null;
        JSONObject data = safeGetJson(DRAMACHI_BASE + "?interface=title_v2&id=" + URLEncoder.encode(titleId, "UTF-8"));
        if (data == null || data.optJSONArray("album") == null || data.optJSONArray("album").length() == 0) {
            throw new Exception("Dramachi title not found");
        }
        JSONObject album = data.optJSONArray("album").optJSONObject(0);
        String content = album.optString("content", "").toLowerCase(Locale.US);
        String mediaType = ("movies".equals(content) || "movie".equals(content)) ? "movie" : "series";

        JSONArray dubs = new JSONArray();
        JSONArray seasons = new JSONArray();
        JSONObject seasonsObj = data.optJSONObject("seasons");
        if (seasonsObj != null) {
            Iterator<String> keys = seasonsObj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                JSONObject grp = seasonsObj.optJSONObject(k);
                if (grp == null) continue;
                JSONArray vers = grp.optJSONArray("versions");
                if (vers == null) continue;
                for (int i = 0; i < vers.length(); i++) {
                    JSONObject v = vers.optJSONObject(i);
                    dubs.put(new JSONObject()
                        .put("subjectId", titleId + "::" + v.optString("rip"))
                        .put("language", v.optString("version_name", ""))
                        .put("label", v.optString("version_name", "Audio")));
                }
                if ("series".equals(mediaType)) {
                    seasons.put(new JSONObject().put("number", 1).put("episodes",
                        new JSONArray().put(new JSONObject().put("season", 1).put("number", 1).put("title", "Episode 1"))));
                }
            }
        }
        String thumb = album.optString("thumb", "").trim();
        String poster = !thumb.isEmpty() ? (DRAMACHI_IMG + thumb) : null;
        JSONArray genres = new JSONArray();
        for (String g : album.optString("genres", "").split(",")) {
            if (!g.trim().isEmpty()) genres.put(g.trim());
        }

        return new JSONObject()
            .put("id", targetRip != null ? (titleId + "::" + targetRip) : titleId)
            .put("provider", "dramachi")
            .put("title", album.optString("title", "Unknown"))
            .put("mediaType", mediaType)
            .put("year", !album.optString("year", "").isEmpty() ? album.optString("year") : JSONObject.NULL)
            .put("description", !album.optString("storyline", "").isEmpty() ? album.optString("storyline") : JSONObject.NULL)
            .put("imdbRating", JSONObject.NULL)
            .put("director", !album.optString("director", "").isEmpty() ? album.optString("director") : JSONObject.NULL)
            .put("stars", JSONObject.NULL)
            .put("posterUrl", poster != null ? poster : JSONObject.NULL)
            .put("backdropUrl", poster != null ? poster : JSONObject.NULL)
            .put("duration", JSONObject.NULL)
            .put("genres", genres)
            .put("country", !album.optString("category", "").isEmpty() ? album.optString("category") : JSONObject.NULL)
            .put("seasons", seasons)
            .put("dubs", dubs)
            .toString();
    }

    public String fetchDramachiStreamsJson(String id, int season, int episode) throws Exception {
        String titleId = id.contains("::") ? id.split("::")[0].trim() : id.trim();
        String targetRip = id.contains("::") ? id.split("::")[1].trim() : null;
        JSONObject data = safeGetJson(DRAMACHI_BASE + "?interface=title_v2&id=" + URLEncoder.encode(titleId, "UTF-8"));
        JSONArray releases = new JSONArray();
        if (data != null && data.optJSONObject("seasons") != null) {
            JSONObject seasons = data.optJSONObject("seasons");
            if (targetRip == null && seasons.keys().hasNext()) {
                String k = seasons.keys().next();
                JSONArray vers = seasons.optJSONObject(k).optJSONArray("versions");
                if (vers != null && vers.length() > 0) targetRip = vers.optJSONObject(0).optString("rip");
            }
            if (targetRip != null) {
                JSONObject epJson = safeGetJson(DRAMACHI_BASE + "?interface=eplist&id=" + URLEncoder.encode(titleId, "UTF-8")
                    + "&rip=" + URLEncoder.encode(targetRip, "UTF-8"));
                JSONArray epList = epJson != null ? epJson.optJSONArray("episode_list") : null;
                if (epList != null && epList.length() > 0) {
                    JSONObject ep = epList.optJSONObject(Math.min(Math.max(0, episode - 1), epList.length() - 1));
                    if (ep != null && !ep.optString("fid", "").isEmpty()) {
                        JSONObject fJson = safeGetJson(DRAMACHI_BASE + "?interface=file_info&fid="
                            + URLEncoder.encode(ep.optString("fid"), "UTF-8")
                            + "&disk=" + URLEncoder.encode(ep.optString("disk"), "UTF-8"));
                        String host = (fJson != null && fJson.optJSONObject("hostInfo") != null)
                            ? fJson.optJSONObject("hostInfo").optString("host", "") : "";
                        JSONArray files = fJson != null ? fJson.optJSONArray("fileInfo") : null;
                        if (files != null) {
                            for (int i = 0; i < files.length(); i++) {
                                JSONObject f = files.optJSONObject(i);
                                String u = f.optString("url", "");
                                if (u.isEmpty() && !host.isEmpty() && !f.optString("filename", "").isEmpty()) {
                                    u = host + "/" + f.optString("filename");
                                }
                                if (u.isEmpty()) continue;
                                if (!u.startsWith("http")) u = "https://" + u.replaceAll("^/+", "");
                                releases.put(new JSONObject()
                                    .put("id", f.optString("fid", ep.optString("fid")))
                                    .put("filename", f.optString("f_title", ep.optString("f_title", "Dramachi Stream")))
                                    .put("quality", ep.optString("quality", "720p"))
                                    .put("codec", f.optString("ext", null))
                                    .put("sizeBytes", JSONObject.NULL)
                                    .put("season", season > 0 ? season : JSONObject.NULL)
                                    .put("episode", episode > 0 ? episode : JSONObject.NULL)
                                    .put("mirrors", new JSONArray().put(new JSONObject()
                                        .put("label", ep.optString("quality", "HD") + " Direct")
                                        .put("url", u)
                                        .put("headers", new JSONObject())
                                        .put("format", u.contains(".m3u8") ? "hls" : "mp4"))));
                            }
                        }
                    }
                }
            }
        }
        return new JSONObject().put("releases", releases).put("subtitles", new JSONArray()).toString();
    }

    private static JSONObject tvItem(String id, String name, String logo, String group, String streamUrl) throws Exception {
        return new JSONObject()
            .put("id", id)
            .put("name", name)
            .put("logo", logo)
            .put("group", group)
            .put("streamUrl", streamUrl);
    }

    private String buildVerifiedTvChannelsJson() throws Exception {
        JSONArray ch = new JSONArray();
        ch.put(tvItem("MoviesAction.pluto", "00s Replay Movies", "https://images.pluto.tv/channels/62ba60f059624e000781c436/colorLogoPNG.png", "Movies", "https://jmp2.uk/plu-62ba60f059624e000781c436.m3u8"));
        ch.put(tvItem("24HourFreeMovies.us", "24 Hour Free Movies", "https://i.imgur.com/iSVnzR1.png", "Movies", "https://d1j2u714xk898n.cloudfront.net/scheduler/scheduleMaster/145.m3u8"));
        ch.put(tvItem("50CentAction.us", "50 Cent Action", "https://provider-static.plex.tv/epg/cms/production/bcfb9977-809f-49ae-acc7-430f2c6ffb26/50CentAction_Logo_1500x1000_DarkBG_-_Chris_Connors.png", "Movies", "https://jmp2.uk/plu-68487fb3f212bedacf5a53e3.m3u8"));
        ch.put(tvItem("70sCinema.us", "70s Cinema", "https://i.imgur.com/mgXeEE4.png", "Movies", "https://jmp2.uk/plu-5f4d878d3d19b30007d2e782.m3u8"));
        ch.put(tvItem("80sRewind.us", "80s Rewind", "https://i.imgur.com/nkEeYfI.png", "Movies", "https://jmp2.uk/plu-5ca525b650be2571e3943c63.m3u8"));
        ch.put(tvItem("90sThrowback.us", "90s Throwback", "https://i.imgur.com/KoGko6M.png", "Movies", "https://jmp2.uk/plu-5f4d86f519358a00072b978e.m3u8"));
        ch.put(tvItem("30AMovies.us", "30A Classic Movies", "", "Movies", "https://30a-tv.com/feeds/pzaz/30atvmovies.m3u8"));
        ch.put(tvItem("9XM.in", "9XM Bollywood Music", "https://i.imgur.com/YtL6uK8.png", "Hindi & Music", "https://wiselp.wiseplayout.com/9XM/master.m3u8"));
        ch.put(tvItem("9XJalwa.in", "9X Jalwa Evergreen", "https://i.imgur.com/F8Z2K2M.png", "Hindi & Music", "https://wiselp.wiseplayout.com/9X_Jalwa/master.m3u8"));
        ch.put(tvItem("7XPunjabi.in", "7X Punjabi Hits", "", "Hindi & Music", "https://7xshreeshyam.akamaized.net/7XPunjabi/index.m3u8"));
        ch.put(tvItem("RedBullTV.global", "Red Bull TV", "https://upload.wikimedia.org/wikipedia/commons/thumb/3/3e/Red_Bull_TV_logo.svg/512px-Red_Bull_TV_logo.svg.png", "Sports & Action", "https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8"));
        ch.put(tvItem("DWEnglish.de", "DW English News", "https://upload.wikimedia.org/wikipedia/commons/thumb/7/75/Deutsche_Welle_symbol_2012.svg/512px-Deutsche_Welle_symbol_2012.svg.png", "News", "https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8"));
        ch.put(tvItem("France24.fr", "France 24 English", "https://upload.wikimedia.org/wikipedia/en/thumb/6/65/FRANCE_24_logo.svg/512px-FRANCE_24_logo.svg.png", "News", "https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8"));
        ch.put(tvItem("ABCNews.us", "ABC News Live", "https://upload.wikimedia.org/wikipedia/commons/thumb/2/2a/ABC_News_logo_2021.svg/512px-ABC_News_logo_2021.svg.png", "News", "https://abc-news-dmd-streams-1.akamaized.net/out/v1/701126012d044971b3fa89406a440133/index.m3u8"));
        return new JSONObject().put("channels", ch).toString();
    }

    // --- Live TV M3U Helper ---
    public String fetchTvPlaylistsJson() throws Exception {
        JSONArray arr = new JSONArray();
        arr.put(new JSONObject().put("name", "Popular Live TV").put("url", "builtin://verified-tv"));
        arr.put(new JSONObject().put("name", "Global Movies TV").put("url", "https://iptv-org.github.io/iptv/categories/movies.m3u"));
        arr.put(new JSONObject().put("name", "India & Hindi Live").put("url", "https://iptv-org.github.io/iptv/languages/hin.m3u"));
        arr.put(new JSONObject().put("name", "Live News Channels").put("url", "https://iptv-org.github.io/iptv/categories/news.m3u"));
        arr.put(new JSONObject().put("name", "Music & Entertainment").put("url", "https://iptv-org.github.io/iptv/categories/music.m3u"));
        return new JSONObject().put("playlists", arr).toString();
    }

    private static String firstM3uChildUrl(String m3uText, String baseUrl) {
        for (String raw : m3uText.split("\\r?\\n")) {
            String line = raw.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            try {
                return new URL(new URL(baseUrl), line).toString();
            } catch (Exception e) {
                return null;
            }
        }
        return null;
    }

    private static HttpURLConnection openTvUrlWithRedirect(
        String rawUrl, String method, String referer, String ua, boolean rangeZero
    ) throws Exception {
        return openTvUrlWithRedirect(rawUrl, method, referer, ua, rangeZero, 3500);
    }

    private static HttpURLConnection openTvUrlWithRedirect(
        String rawUrl, String method, String referer, String ua, boolean rangeZero, int timeoutMs
    ) throws Exception {
        String curUrl = rawUrl;
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(curUrl).openConnection();
            conn.setRequestMethod(method);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", ua);
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Encoding", "identity");
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
            if (rangeZero) conn.setRequestProperty("Range", "bytes=0-63");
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
        throw new Exception("Too many TV redirects");
    }

    private static HttpURLConnection openTvProbeConn(
        String url, String method, String referer, String ua, boolean rangeZero
    ) throws Exception {
        HttpURLConnection conn = openTvUrlWithRedirect(url, method, referer, ua, rangeZero);
        int code = conn.getResponseCode();
        if (code == 403 || code == 406 || code == 428) {
            conn.disconnect();
            conn = openTvUrlWithRedirect(url, method, referer, "VLC/3.0.20 LibVLC/3.0.20", rangeZero);
            conn.getResponseCode();
        }
        return conn;
    }

    private static String readConnPrefix(InputStream is, int maxBytes) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int total = 0;
        int n;
        while (total < maxBytes && (n = is.read(buf, 0, Math.min(buf.length, maxBytes - total))) != -1) {
            bos.write(buf, 0, n);
            total += n;
        }
        return new String(bos.toByteArray(), StandardCharsets.UTF_8).replaceFirst("^\\uFEFF", "");
    }

    private static boolean isTvSegmentAccessible(String segUrl, String referer, String ua) {
        HttpURLConnection conn = null;
        try {
            conn = openTvProbeConn(segUrl, "HEAD", referer, ua, false);
            int code = conn.getResponseCode();
            if (code == 405 || code == 501) {
                conn.disconnect();
                conn = openTvProbeConn(segUrl, "GET", referer, ua, true);
                code = conn.getResponseCode();
            }
            String ct = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.US) : "";
            return code < 400 && !ct.contains("text/html");
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isTvChannelReachable(JSONObject ch) {
        String streamUrl = ch.optString("streamUrl", "");
        if (streamUrl.isEmpty()) return false;
        String referer = ch.optString("referer", "");
        String ua = ch.optString("userAgent", "");
        if (ua.isEmpty()) ua = BROWSER_UA;
        HttpURLConnection conn = null;
        try {
            conn = openTvProbeConn(streamUrl, "GET", referer, ua, false);
            int code = conn.getResponseCode();
            String ct = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.US) : "";
            if (code >= 400 || ct.contains("text/html")) return false;
            String finalUrl = conn.getURL().toString();
            String lowerFinal = finalUrl.toLowerCase(Locale.US);
            String lowerReq = streamUrl.toLowerCase(Locale.US);
            boolean isHlsCandidate = lowerFinal.contains(".m3u8") || lowerReq.contains(".m3u8")
                || ct.contains("mpegurl") || ct.contains("text/plain");
            if (isHlsCandidate) {
                InputStream mStream = "gzip".equalsIgnoreCase(conn.getContentEncoding())
                    ? new java.util.zip.GZIPInputStream(conn.getInputStream())
                    : conn.getInputStream();
                String manifest = readConnPrefix(mStream, 24576);
                if (!manifest.trim().startsWith("#EXTM3U")) return false;
                String childUrl = firstM3uChildUrl(manifest, finalUrl);
                if (childUrl == null) return false;
                boolean isMaster = manifest.contains("#EXT-X-STREAM-INF")
                    || childUrl.toLowerCase(Locale.US).contains(".m3u8");
                if (isMaster) {
                    conn.disconnect();
                    conn = openTvProbeConn(childUrl, "GET", referer, ua, false);
                    int cCode = conn.getResponseCode();
                    String cCt = conn.getContentType() != null ? conn.getContentType().toLowerCase(Locale.US) : "";
                    if (cCode >= 400 || cCt.contains("text/html")) return false;
                    String childFinal = conn.getURL().toString();
                    InputStream cStream = "gzip".equalsIgnoreCase(conn.getContentEncoding())
                        ? new java.util.zip.GZIPInputStream(conn.getInputStream())
                        : conn.getInputStream();
                    String childText = readConnPrefix(cStream, 24576);
                    if (!childText.trim().startsWith("#EXTM3U")) return false;
                    String segUrl = firstM3uChildUrl(childText, childFinal);
                    return segUrl != null && isTvSegmentAccessible(segUrl, referer, ua);
                }
                return isTvSegmentAccessible(childUrl, referer, ua);
            }
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String sanitizeHdneaToken(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        if (raw.toLowerCase(Locale.US).contains("error code:")) return "";
        Matcher m = Pattern.compile("__hdnea__=[^\\s&;\"']+").matcher(raw);
        return m.find() ? m.group(0) : "";
    }

    private static long parseHdneaExp(String token) {
        if (token == null || token.isEmpty()) return 0L;
        Matcher m = Pattern.compile("exp=(\\d{9,12})").matcher(token);
        if (!m.find()) return 0L;
        try {
            return Long.parseLong(m.group(1));
        } catch (Exception e) {
            return 0L;
        }
    }

    private static boolean isHdneaTokenFresh(String token, long minRemainingSec) {
        String clean = sanitizeHdneaToken(token);
        if (clean.isEmpty()) return false;
        long exp = parseHdneaExp(clean);
        if (exp <= 0L) return false;
        return exp > (System.currentTimeMillis() / 1000L) + minRemainingSec;
    }

    private static String stripHdneaFromUrl(String rawUrl) {
        if (rawUrl == null) return "";
        String cleaned = rawUrl.replaceAll("([?&])__hdnea__=[^&#]*&?", "$1");
        cleaned = cleaned.replace("?&", "?").replaceAll("[?&]$", "");
        return cleaned;
    }

    private static String getHostLower(String rawUrl) {
        try {
            return new URL(rawUrl).getHost().toLowerCase(Locale.US);
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean isJioCdnHost(String rawUrl) {
        String h = getHostLower(rawUrl);
        return "cdn.jio.com".equals(h) || h.endsWith(".cdn.jio.com");
    }

    private static boolean isWildcardJioHost(String rawUrl) {
        String h = getHostLower(rawUrl);
        return "jiotvmblive.cdn.jio.com".equals(h) || "nw18live.cdn.jio.com".equals(h);
    }

    private static boolean isPlLiveJioHost(String rawUrl) {
        return "jiotvpllive.cdn.jio.com".equals(getHostLower(rawUrl));
    }

    private static boolean isKnownBrokenThirdPartyHost(String rawUrl) {
        String h = getHostLower(rawUrl);
        if (h.isEmpty()) return true;
        return h.endsWith(".sunnxt.com")
            || "mumt03.tangotv.in".equals(h)
            || "ranapkz.site".equals(h)
            || "sliv.tgaadi.workers.dev".equals(h)
            || h.endsWith(".runn.tv")
            || h.endsWith(".amagi.tv")
            || "d2o8pibksxtln6.cloudfront.net".equals(h);
    }

    private static JSONObject parseJioClearKeys(String rawKeyId, String rawKey, JSONArray rawKeysArr) {
        JSONObject map = new JSONObject();
        try {
            if (rawKeysArr != null) {
                for (int i = 0; i < rawKeysArr.length(); i++) {
                    JSONObject pair = rawKeysArr.optJSONObject(i);
                    if (pair == null) continue;
                    String k = pair.optString("keyId", "").trim().replace("-", "").toLowerCase(Locale.US);
                    String v = pair.optString("key", "").trim().replace("-", "").toLowerCase(Locale.US);
                    if (k.matches("[0-9a-f]{16,64}") && v.matches("[0-9a-f]{16,64}")) {
                        map.put(k, v);
                    }
                }
            }
            String kidStr = rawKeyId != null ? rawKeyId.trim() : "";
            String keyStr = rawKey != null ? rawKey.trim() : "";
            if (kidStr.contains(":")) {
                for (String pair : kidStr.split(",")) {
                    int colon = pair.indexOf(':');
                    if (colon <= 0) continue;
                    String k = pair.substring(0, colon).trim().replace("-", "").toLowerCase(Locale.US);
                    String v = pair.substring(colon + 1).trim().replace("-", "").toLowerCase(Locale.US);
                    if (k.matches("[0-9a-f]{16,64}") && v.matches("[0-9a-f]{16,64}")) {
                        map.put(k, v);
                    }
                }
            } else if (!kidStr.isEmpty() && !keyStr.isEmpty()) {
                String k = kidStr.replace("-", "").toLowerCase(Locale.US);
                String v = keyStr.replace("-", "").toLowerCase(Locale.US);
                if (k.matches("[0-9a-f]{16,64}") && v.matches("[0-9a-f]{16,64}")) {
                    map.put(k, v);
                }
            }
        } catch (Exception ignored) {}
        return map.length() > 0 ? map : null;
    }

    private static JSONObject mergeClearKeys(JSONObject primary, JSONObject extra) {
        JSONObject merged = new JSONObject();
        try {
            if (extra != null) {
                Iterator<String> it = extra.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    merged.put(k, extra.optString(k));
                }
            }
            if (primary != null) {
                Iterator<String> it = primary.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    merged.put(k, primary.optString(k));
                }
            }
        } catch (Exception ignored) {}
        return merged.length() > 0 ? merged : null;
    }

    private static String fetchRawJioJsonBody(String apiUrl, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            conn = openTvUrlWithRedirect(apiUrl, "GET", "", BROWSER_UA, false, timeoutMs);
            if (conn.getResponseCode() >= 400) return "";
            InputStream pStream = "gzip".equalsIgnoreCase(conn.getContentEncoding())
                ? new java.util.zip.GZIPInputStream(conn.getInputStream())
                : conn.getInputStream();
            return readStreamToString(pStream).trim();
        } catch (Exception ignored) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static JSONArray fetchRawJioJsonArray(String apiUrl) {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                String body = fetchRawJioJsonBody(apiUrl, 15000);
                if (body.startsWith("[")) {
                    JSONArray arr = new JSONArray(body);
                    if (arr.length() > 0) return arr;
                } else if (body.startsWith("{")) {
                    JSONObject obj = new JSONObject(body);
                    if (obj.has("channels")) {
                        JSONArray arr = obj.optJSONArray("channels");
                        if (arr != null && arr.length() > 0) return arr;
                    }
                    if (obj.has("cookie")) return new JSONArray().put(obj);
                }
            } catch (Exception ignored) {}
        }
        return new JSONArray();
    }

    private static String fetchLiveJioWildcardCookie() {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                String body = fetchRawJioJsonBody("https://allinonereborn2.online/jstrweb2/cookies.json", 10000);
                JSONArray arr = null;
                if (body.startsWith("[")) arr = new JSONArray(body);
                else if (body.startsWith("{")) arr = new JSONArray().put(new JSONObject(body));
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject obj = arr.optJSONObject(i);
                        if (obj == null) continue;
                        String tok = sanitizeHdneaToken(obj.optString("cookie", ""));
                        if (!tok.isEmpty() && isHdneaTokenFresh(tok, 30L)) return tok;
                    }
                }
            } catch (Exception ignored) {}
        }
        return "";
    }

    private static final String JIO_STAR_PLIVE_REFRESH = "https://allinonereborn2.online/jtv-fetch/jstarcookie/plive.php";
    private static volatile long lastStarPlivePingMs = 0L;

    private static class StarCookieBundle {
        final Map<String, JSONObject> byId = new HashMap<>();
        final Map<String, JSONObject> byNormKey = new HashMap<>();
        final List<JSONObject> entries = new ArrayList<>();
    }

    private static StarCookieBundle fetchLiveStarCookieMap() {
        StarCookieBundle best = new StarCookieBundle();
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                String body = fetchRawJioJsonBody("https://allinonereborn2.online/jtv-fetch/jstarcookie/cookie.json", 9000);
                if (body.startsWith("{")) {
                    JSONObject obj = new JSONObject(body);
                    StarCookieBundle parsed = new StarCookieBundle();
                    JSONArray[] buckets = new JSONArray[] {
                        obj.optJSONArray("successful_results"),
                        obj.optJSONArray("failed_results")
                    };
                    for (JSONArray arr : buckets) {
                        if (arr == null) continue;
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            String cid = item.optString("channel_id", "").trim();
                            JSONObject errDet = item.optJSONObject("error_details");
                            String rawUrl = errDet != null ? errDet.optString("final_url", "") : "";
                            if (rawUrl.isEmpty()) rawUrl = item.optString("final_url", "");
                            String tok = sanitizeHdneaToken(rawUrl);
                            if (tok.isEmpty() || !isHdneaTokenFresh(tok, 30L)) continue;
                            String cleanUrl = stripHdneaFromUrl(rawUrl).trim();
                            if (!cleanUrl.startsWith("http")) continue;
                            String cname = item.optString("channel_name", "").trim();
                            if (cname.isEmpty()) cname = item.optString("name", "").trim();
                            if (cname.isEmpty()) cname = item.optString("title", "").trim();
                            if (cname.isEmpty() && !cid.isEmpty()) cname = "Channel " + cid;
                            JSONObject resolved = new JSONObject();
                            resolved.put("id", cid.isEmpty() ? cname : cid);
                            resolved.put("name", cname.isEmpty() ? cid : cname);
                            resolved.put("streamUrl", cleanUrl);
                            resolved.put("cookie", tok);
                            resolved.put("logo", item.optString("logo", "").trim());
                            resolved.put("group", item.optString("category", "").trim());
                            if (!cid.isEmpty() && !parsed.byId.containsKey(cid)) {
                                parsed.byId.put(cid, resolved);
                            }
                            String nk = normalizeChannelLookupKey(cname);
                            if (!nk.isEmpty() && !parsed.byNormKey.containsKey(nk)) {
                                parsed.byNormKey.put(nk, resolved);
                            }
                            parsed.entries.add(resolved);
                        }
                    }
                    if (parsed.entries.size() > best.entries.size()) best = parsed;
                    if (best.entries.size() >= 20) return best;
                }
            } catch (Exception ignored) {}

            long now = System.currentTimeMillis();
            if (attempt == 0 && best.entries.size() < 20 && now - lastStarPlivePingMs > 6 * 60 * 1000L) {
                lastStarPlivePingMs = now;
                fetchRawJioJsonBody(JIO_STAR_PLIVE_REFRESH, 3800);
            }
        }
        return best;
    }

    private static boolean areGeoChannelsTokensFresh(String cachedJson) {
        if (cachedJson == null || cachedJson.isEmpty()) return false;
        try {
            JSONObject root = new JSONObject(cachedJson);
            JSONArray arr = root.optJSONArray("channels");
            if (arr == null || arr.length() < 1000) return false;
            int checked = 0;
            int freshCount = 0;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject ch = arr.optJSONObject(i);
                if (ch == null) continue;
                String ck = ch.optString("cookie", "").trim();
                if (ck.isEmpty()) continue;
                checked++;
                if (isHdneaTokenFresh(ck, 60L)) freshCount++;
                if (checked >= 15) break;
            }
            return freshCount > 0 || checked == 0;
        } catch (Exception e) {
            return false;
        }
    }

    private static String normalizeJioGroup(String rawGroup) {
        String g = rawGroup != null ? rawGroup.trim() : "";
        if (g.isEmpty() || "unknown".equalsIgnoreCase(g)) return "General";
        if ("malyalam".equalsIgnoreCase(g)) return "Malayalam";
        return g;
    }

    private static String normalizeChannelLookupKey(String name) {
        if (name == null) return "";
        return name.toLowerCase(Locale.US)
            .replaceAll("\\b(hd|sd|fhd|uhd|4k|in|india)\\b", "")
            .replaceAll("[^a-z0-9]+", "");
    }

    private static void parseIndiaM3uText(
        String text,
        List<JSONObject> outList,
        Map<String, JSONObject> fallbackByKey,
        Set<String> seenFallbackUrls
    ) {
        if (text == null || text.isEmpty()) return;
        text = text.replaceFirst("^\\uFEFF", "");
        String curId = null, curName = null, curLogo = null, curGroup = null, curRef = "", curUa = "";
        for (String raw : text.split("\\r?\\n")) {
            String line = raw.replaceFirst("^\\uFEFF", "").trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTINF:")) {
                int comma = findExtinfTitleComma(line);
                String meta = comma != -1 ? line.substring(0, comma) : line;
                curName = comma != -1 ? line.substring(comma + 1).trim() : "Live Channel";
                if (curName.isEmpty()) curName = "Live Channel";
                curId = extractAttr(meta, "tvg-id");
                if (curId.isEmpty()) curId = "in-" + (outList.size() + 1);
                curLogo = extractAttr(meta, "tvg-logo");
                curGroup = extractAttr(meta, "group-title");
                if (curGroup.isEmpty()) curGroup = "General";
                curRef = extractAttr(meta, "http-referrer");
                if (curRef.isEmpty()) curRef = extractAttr(meta, "http-referer");
                curUa = extractAttr(meta, "http-user-agent");
            } else if (line.startsWith("#EXTVLCOPT:") && curName != null) {
                String opt = line.substring("#EXTVLCOPT:".length()).trim();
                int eq = opt.indexOf('=');
                if (eq > 0) {
                    String k = opt.substring(0, eq).trim().toLowerCase(Locale.US);
                    String v = opt.substring(eq + 1).trim();
                    if ("http-referrer".equals(k) || "http-referer".equals(k)) curRef = v;
                    else if ("http-user-agent".equals(k)) curUa = v;
                }
            } else if (!line.startsWith("#") && curName != null) {
                String lowerName = curName.toLowerCase(Locale.US);
                if (line.startsWith("https://")
                    && !lowerName.contains("[geo-blocked]")
                    && !lowerName.contains("[not 24/7]")
                    && !isKnownBrokenThirdPartyHost(line)
                    && seenFallbackUrls.add(line)) {
                    try {
                        JSONObject obj = tvItem(curId, curName, curLogo, curGroup, line);
                        if (!curRef.isEmpty()) obj.put("referer", curRef);
                        if (!curUa.isEmpty()) obj.put("userAgent", curUa);
                        outList.add(obj);
                        String normKey = normalizeChannelLookupKey(curName);
                        if (!normKey.isEmpty() && !fallbackByKey.containsKey(normKey)) {
                            fallbackByKey.put(normKey, obj);
                        }
                    } catch (Exception ignored) {}
                }
                curName = null;
                curRef = "";
                curUa = "";
            }
        }
    }

    private static void appendReadyJioChannel(
        JSONObject item,
        String id,
        String name,
        JSONObject secMatch,
        String wildcardCookie,
        StarCookieBundle starBundle,
        Map<String, JSONObject> inFallbackByKey,
        Set<String> seenUrls,
        List<JSONObject> tier0,
        List<JSONObject> tier1,
        List<JSONObject> tier2,
        List<JSONObject> tier3
    ) throws Exception {
        String streamUrl = item.optString("url", "").trim().replace("bpk-tv//", "bpk-tv/");
        if (streamUrl.isEmpty()) return;

        JSONObject ck = parseJioClearKeys(
            item.optString("keyId", ""),
            item.optString("key", ""),
            item.optJSONArray("keys")
        );
        JSONObject secCk = secMatch != null
            ? parseJioClearKeys(
                secMatch.optString("keyId", ""),
                secMatch.optString("key", ""),
                secMatch.optJSONArray("keys")
            )
            : null;

        String cookie = sanitizeHdneaToken(item.optString("cookie", ""));
        if (!isHdneaTokenFresh(cookie, 30L)) cookie = "";
        if (cookie.isEmpty()) {
            String fromUrl = sanitizeHdneaToken(streamUrl);
            if (isHdneaTokenFresh(fromUrl, 30L)) cookie = fromUrl;
        }

        String secUrl = secMatch != null ? secMatch.optString("url", "").trim().replace("bpk-tv//", "bpk-tv/") : "";
        if (secMatch != null) {
            ck = mergeClearKeys(ck, secCk);
        }

        String normKey = normalizeChannelLookupKey(name);
        JSONObject starEntry = null;
        if (starBundle != null) {
            starEntry = starBundle.byId.get(id);
            if (starEntry == null && !normKey.isEmpty()) {
                starEntry = starBundle.byNormKey.get(normKey);
            }
        }

        JSONObject fallbackMatch = null;
        int tier = 1;
        if (starEntry != null && isHdneaTokenFresh(starEntry.optString("cookie", ""), 30L)) {
            streamUrl = starEntry.optString("streamUrl", streamUrl);
            cookie = starEntry.optString("cookie", "");
            tier = 0;
        } else {
            boolean canSwapToSecondary =
                !secUrl.isEmpty()
                && isWildcardJioHost(secUrl)
                && !wildcardCookie.isEmpty()
                && ((isPlLiveJioHost(streamUrl) && cookie.isEmpty())
                    || (!isJioCdnHost(streamUrl) && isKnownBrokenThirdPartyHost(streamUrl)));

            if (canSwapToSecondary) {
                streamUrl = secUrl;
                ck = mergeClearKeys(secCk, ck);
            }

            if (isWildcardJioHost(streamUrl)) {
                if (!wildcardCookie.isEmpty()) {
                    cookie = wildcardCookie;
                    tier = 0;
                } else {
                    fallbackMatch = !normKey.isEmpty() ? inFallbackByKey.get(normKey) : null;
                    tier = fallbackMatch != null ? 1 : 3;
                }
                streamUrl = stripHdneaFromUrl(streamUrl);
            } else if (isPlLiveJioHost(streamUrl)) {
                streamUrl = stripHdneaFromUrl(streamUrl);
                if (!cookie.isEmpty() && isHdneaTokenFresh(cookie, 30L)) {
                    tier = 0;
                } else {
                    fallbackMatch = !normKey.isEmpty() ? inFallbackByKey.get(normKey) : null;
                    tier = fallbackMatch != null ? 1 : 3;
                }
            } else if (isKnownBrokenThirdPartyHost(streamUrl)) {
                fallbackMatch = !normKey.isEmpty() ? inFallbackByKey.get(normKey) : null;
                if (fallbackMatch == null) return;
                tier = 2;
            } else if (!cookie.isEmpty() && isHdneaTokenFresh(cookie, 30L)) {
                tier = 0;
            }
        }

        if (fallbackMatch != null) {
            streamUrl = fallbackMatch.optString("streamUrl", "");
            cookie = "";
            ck = null;
        }
        if (streamUrl.isEmpty() || !seenUrls.add(streamUrl)) return;

        String rawGroup = item.optString("category", "").trim();
        if (rawGroup.isEmpty() && secMatch != null) rawGroup = secMatch.optString("category", "").trim();
        if (rawGroup.isEmpty() && starEntry != null) rawGroup = starEntry.optString("group", "").trim();
        if (rawGroup.isEmpty() && fallbackMatch != null) rawGroup = fallbackMatch.optString("group", "").trim();
        String normGroup = normalizeJioGroup(rawGroup);

        String logo = item.optString("logo", "").trim();
        if (logo.isEmpty() && secMatch != null) logo = secMatch.optString("logo", "").trim();
        if (logo.isEmpty() && starEntry != null) logo = starEntry.optString("logo", "").trim();
        if (logo.isEmpty() && fallbackMatch != null) logo = fallbackMatch.optString("logo", "").trim();

        JSONObject chObj = tvItem(id, name, logo, normGroup, streamUrl);
        if (isJioCdnHost(streamUrl)) {
            chObj.put("referer", "https://www.jiotv.com/");
            chObj.put("userAgent", "plaYtv/7.1.5 (Linux;Android 14) ExoPlayerLib/2.11.7");
        } else if (fallbackMatch != null) {
            String fbRef = fallbackMatch.optString("referer", "");
            String fbUa = fallbackMatch.optString("userAgent", "");
            if (!fbRef.isEmpty()) chObj.put("referer", fbRef);
            if (!fbUa.isEmpty()) chObj.put("userAgent", fbUa);
        }
        if (!cookie.isEmpty()) chObj.put("cookie", cookie);
        if (ck != null) chObj.put("clearKeys", ck);
        if (tier == 0) tier0.add(chObj);
        else if (tier == 1) tier1.add(chObj);
        else if (tier == 2) tier2.add(chObj);
        else tier3.add(chObj);
    }

    private String fetchGeoIndiaTvChannelsJson(boolean forceRefresh) throws Exception {
        String cacheKey = "tv:geo:in:v5";
        if (!forceRefresh) {
            String cached = getCached(cacheKey);
            if (cached != null && areGeoChannelsTokensFresh(cached)) return cached;
        }

        ExecutorService jioPool = Executors.newFixedThreadPool(6);
        Future<JSONArray> f1 = jioPool.submit(new Callable<JSONArray>() {
            @Override
            public JSONArray call() {
                return fetchRawJioJsonArray("https://jiotv-api.manishjaiswal.workers.dev/");
            }
        });
        Future<JSONArray> f2 = jioPool.submit(new Callable<JSONArray>() {
            @Override
            public JSONArray call() {
                return fetchRawJioJsonArray("https://jjtvxweb.pages.dev/jstr4web.json");
            }
        });
        Future<String> f3 = jioPool.submit(new Callable<String>() {
            @Override
            public String call() {
                return fetchLiveJioWildcardCookie();
            }
        });
        Future<StarCookieBundle> f4 = jioPool.submit(new Callable<StarCookieBundle>() {
            @Override
            public StarCookieBundle call() {
                return fetchLiveStarCookieMap();
            }
        });
        Future<String> f5 = jioPool.submit(new Callable<String>() {
            @Override
            public String call() {
                return fetchRawJioJsonBody("https://iptv-org.github.io/iptv/countries/in.m3u", 12000);
            }
        });
        Future<String> f6 = jioPool.submit(new Callable<String>() {
            @Override
            public String call() {
                return fetchRawJioJsonBody("https://iptv-org.github.io/iptv/languages/hin.m3u", 12000);
            }
        });
        JSONArray primary = new JSONArray();
        JSONArray secondary = new JSONArray();
        String wildcardCookie = "";
        StarCookieBundle starBundle = new StarCookieBundle();
        String inM3uText = "";
        String hinM3uText = "";
        try { primary = f1.get(24000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        try { secondary = f2.get(24000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        try { wildcardCookie = f3.get(14000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        try { starBundle = f4.get(16000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        try { inM3uText = f5.get(14000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        try { hinM3uText = f6.get(14000, TimeUnit.MILLISECONDS); } catch (Exception ignored) {}
        jioPool.shutdownNow();

        // Rescue wildcard cookie or full Jio list from Cloud Run relay if direct endpoint failed/blocked on mobile ISP
        String preloadedRelayBody = "";
        JSONArray preloadedRelayChannels = null;
        if (wildcardCookie.isEmpty() || ((primary == null || primary.length() == 0) && (secondary == null || secondary.length() == 0))) {
            try {
                String relayUrl =
                    "https://ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app/api/tv/channels?playlist=builtin%3A%2F%2Fin-geo-locked"
                    + (forceRefresh ? "&refresh=1" : "");
                String relayBody = fetchRawJioJsonBody(relayUrl, 16000);
                if (relayBody.startsWith("{")) {
                    JSONObject relayRoot = new JSONObject(relayBody);
                    JSONArray relayCh = relayRoot.optJSONArray("channels");
                    if (relayCh != null && relayCh.length() > 0) {
                        preloadedRelayBody = relayBody;
                        preloadedRelayChannels = relayCh;
                        if (wildcardCookie.isEmpty()) {
                            for (int i = 0; i < relayCh.length(); i++) {
                                JSONObject rc = relayCh.optJSONObject(i);
                                if (rc == null) continue;
                                String su = rc.optString("streamUrl", "");
                                if (isWildcardJioHost(su)) {
                                    String tok = sanitizeHdneaToken(rc.optString("cookie", ""));
                                    if (!tok.isEmpty() && isHdneaTokenFresh(tok, 30L)) {
                                        wildcardCookie = tok;
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        List<JSONObject> extraIndiaChannels = new ArrayList<>();
        Map<String, JSONObject> inFallbackByKey = new HashMap<>();
        Set<String> seenFallbackUrls = new HashSet<>();
        parseIndiaM3uText(inM3uText, extraIndiaChannels, inFallbackByKey, seenFallbackUrls);
        parseIndiaM3uText(hinM3uText, extraIndiaChannels, inFallbackByKey, seenFallbackUrls);

        Map<String, JSONObject> secById = new HashMap<>();
        Map<String, JSONObject> secByName = new HashMap<>();
        Map<String, JSONObject> secByNormKey = new HashMap<>();
        if (secondary != null) {
            for (int i = 0; i < secondary.length(); i++) {
                JSONObject sItem = secondary.optJSONObject(i);
                if (sItem == null) continue;
                String sid = sItem.optString("id", "").trim();
                String sname = sItem.optString("name", "").trim().toLowerCase(Locale.US);
                String snorm = normalizeChannelLookupKey(sItem.optString("name", ""));
                if (!sid.isEmpty() && !secById.containsKey(sid)) secById.put(sid, sItem);
                if (!sname.isEmpty() && !secByName.containsKey(sname)) secByName.put(sname, sItem);
                if (!snorm.isEmpty() && !secByNormKey.containsKey(snorm)) secByNormKey.put(snorm, sItem);
            }
        }

        List<JSONObject> tier0 = new ArrayList<>();
        List<JSONObject> tier1 = new ArrayList<>();
        List<JSONObject> tier2 = new ArrayList<>();
        List<JSONObject> tier3 = new ArrayList<>();
        Set<String> seenIds = new HashSet<>();
        Set<String> seenNames = new HashSet<>();
        Set<String> seenUrls = new HashSet<>();

        if (primary != null) {
            for (int i = 0; i < primary.length(); i++) {
                JSONObject item = primary.optJSONObject(i);
                if (item == null) continue;
                String streamUrl = item.optString("url", "").trim();
                String name = item.optString("name", "").trim();
                if (streamUrl.isEmpty() || name.isEmpty()) continue;
                String id = item.optString("id", name).trim();
                if (id.isEmpty()) id = name;
                String normName = name.toLowerCase(Locale.US);
                if (seenIds.contains(id) || seenNames.contains(normName)) continue;
                seenIds.add(id);
                seenNames.add(normName);

                JSONObject secMatch = secById.containsKey(id)
                    ? secById.get(id)
                    : (secByName.containsKey(normName)
                        ? secByName.get(normName)
                        : secByNormKey.get(normalizeChannelLookupKey(name)));
                appendReadyJioChannel(item, id, name, secMatch, wildcardCookie, starBundle, inFallbackByKey, seenUrls, tier0, tier1, tier2, tier3);
            }
        }

        if (secondary != null) {
            for (int i = 0; i < secondary.length(); i++) {
                JSONObject item = secondary.optJSONObject(i);
                if (item == null) continue;
                String streamUrl = item.optString("url", "").trim();
                String name = item.optString("name", "").trim();
                if (streamUrl.isEmpty() || name.isEmpty()) continue;
                String id = item.optString("id", name).trim();
                if (id.isEmpty()) id = name;
                String normName = name.toLowerCase(Locale.US);
                if (seenIds.contains(id) || seenNames.contains(normName)) continue;
                seenIds.add(id);
                seenNames.add(normName);

                appendReadyJioChannel(item, id, name, null, wildcardCookie, starBundle, inFallbackByKey, seenUrls, tier0, tier1, tier2, tier3);
            }
        }

        if (starBundle != null) {
            for (JSONObject entry : starBundle.entries) {
                String eid = entry.optString("id", "").trim();
                String ename = entry.optString("name", "").trim();
                String eurl = entry.optString("streamUrl", "").trim();
                if (ename.isEmpty() || eurl.isEmpty()) continue;
                String normName = ename.toLowerCase(Locale.US);
                if (seenIds.contains(eid) || seenNames.contains(normName) || seenUrls.contains(eurl)) continue;
                seenIds.add(eid);
                seenNames.add(normName);
                seenUrls.add(eurl);
                JSONObject chObj = tvItem(eid, ename, entry.optString("logo", ""), normalizeJioGroup(entry.optString("group", "Entertainment")), eurl);
                chObj.put("referer", "https://www.jiotv.com/");
                chObj.put("userAgent", "plaYtv/7.1.5 (Linux;Android 14) ExoPlayerLib/2.11.7");
                chObj.put("cookie", entry.optString("cookie", ""));
                tier0.add(chObj);
            }
        }

        int totalCount = tier0.size() + tier1.size() + tier2.size() + tier3.size();
        for (JSONObject ch : extraIndiaChannels) {
            if (totalCount >= 1650) break;
            String chName = ch.optString("name", "").trim();
            String chUrl = ch.optString("streamUrl", "").trim();
            if (chName.isEmpty() || chUrl.isEmpty()) continue;
            String normName = chName.toLowerCase(Locale.US);
            if (seenNames.contains(normName) || seenUrls.contains(chUrl)) continue;
            String uniqId = ch.optString("id", normName);
            if (uniqId.isEmpty() || seenIds.contains(uniqId)) uniqId = "in-" + (totalCount + 1);
            seenIds.add(uniqId);
            seenNames.add(normName);
            seenUrls.add(chUrl);
            ch.put("id", uniqId);
            ch.put("group", normalizeJioGroup(ch.optString("group", "General")));
            tier2.add(ch);
            totalCount++;
        }

        List<JSONObject> readyChannels = new ArrayList<>(totalCount);
        readyChannels.addAll(tier0);
        readyChannels.addAll(tier1);
        readyChannels.addAll(tier2);
        readyChannels.addAll(tier3);

        JSONArray merged = new JSONArray();
        for (JSONObject ch : readyChannels) merged.put(ch);

        if (merged.length() < 900) {
            if (preloadedRelayChannels != null && preloadedRelayChannels.length() > merged.length()) {
                setCached(cacheKey, preloadedRelayBody, 4 * 60 * 1000L);
                return preloadedRelayBody;
            }
            try {
                String relayUrl =
                    "https://ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app/api/tv/channels?playlist=builtin%3A%2F%2Fin-geo-locked"
                    + (forceRefresh ? "&refresh=1" : "");
                String relayBody = fetchRawJioJsonBody(relayUrl, 16000);
                if (relayBody.startsWith("{")) {
                    JSONObject relayRoot = new JSONObject(relayBody);
                    JSONArray relayCh = relayRoot.optJSONArray("channels");
                    if (relayCh != null && relayCh.length() > merged.length()) {
                        setCached(cacheKey, relayBody, 4 * 60 * 1000L);
                        return relayBody;
                    }
                }
            } catch (Exception ignored) {}
            String stale = getStaleCached(cacheKey);
            if (stale != null && areGeoChannelsTokensFresh(stale)) return stale;
        }
        String outJson = new JSONObject().put("channels", merged).toString();
        if (merged.length() >= 900) {
            setCached(cacheKey, outJson, 4 * 60 * 1000L);
        }
        return outJson;
    }

    public String fetchTvChannelsJson(String playlistUrl) throws Exception {
        return fetchTvChannelsJson(playlistUrl, false);
    }

    public String fetchTvChannelsJson(String playlistUrl, boolean forceRefresh) throws Exception {
        if ("builtin://verified-tv".equals(playlistUrl)) {
            return buildVerifiedTvChannelsJson();
        }
        if ("builtin://in-geo-locked".equals(playlistUrl)) {
            return fetchGeoIndiaTvChannelsJson(forceRefresh);
        }
        String cacheKey = "tv:v4:" + playlistUrl;
        if (!forceRefresh) {
            String cached = getCached(cacheKey);
            if (cached != null) return cached;
        }

        String text;
        HttpURLConnection conn = null;
        try {
            conn = openTvUrlWithRedirect(playlistUrl, "GET", "", BROWSER_UA, false, 12000);
            int tvHttpCode = conn.getResponseCode();
            if (tvHttpCode == 404 && playlistUrl.contains("iptv-org.github.io/iptv/countries/")) {
                String emptyOut = "{\"channels\":[]}";
                setCached(cacheKey, emptyOut, 10 * 60 * 1000L);
                return emptyOut;
            }
            if (tvHttpCode >= 400) {
                throw new Exception("Playlist returned HTTP " + tvHttpCode);
            }
            InputStream pStream = "gzip".equalsIgnoreCase(conn.getContentEncoding())
                ? new java.util.zip.GZIPInputStream(conn.getInputStream())
                : conn.getInputStream();
            text = readStreamToString(pStream);
        } catch (Exception netErr) {
            String stale = getStaleCached(cacheKey);
            if (stale != null) return stale;
            throw netErr;
        } finally {
            if (conn != null) conn.disconnect();
        }

        text = text.replaceFirst("^\\uFEFF", "");
        List<JSONObject> parsed = new ArrayList<>();
        Set<String> seenUrls = new HashSet<>();
        String curId = null, curName = null, curLogo = null, curGroup = null, curRef = "", curUa = "";
        for (String raw : text.split("\\r?\\n")) {
            String line = raw.replaceFirst("^\\uFEFF", "").trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTINF:")) {
                int comma = findExtinfTitleComma(line);
                String meta = comma != -1 ? line.substring(0, comma) : line;
                curName = comma != -1 ? line.substring(comma + 1).trim() : "Live Channel";
                if (curName.isEmpty()) curName = "Live Channel";
                curId = extractAttr(meta, "tvg-id");
                if (curId.isEmpty()) curId = "ch-" + (parsed.size() + 1);
                curLogo = extractAttr(meta, "tvg-logo");
                curGroup = extractAttr(meta, "group-title");
                if (curGroup.isEmpty()) curGroup = "General";
                curRef = extractAttr(meta, "http-referrer");
                if (curRef.isEmpty()) curRef = extractAttr(meta, "http-referer");
                curUa = extractAttr(meta, "http-user-agent");
            } else if (line.startsWith("#EXTVLCOPT:") && curName != null) {
                String opt = line.substring("#EXTVLCOPT:".length()).trim();
                int eq = opt.indexOf('=');
                if (eq > 0) {
                    String k = opt.substring(0, eq).trim().toLowerCase(Locale.US);
                    String v = opt.substring(eq + 1).trim();
                    if ("http-referrer".equals(k) || "http-referer".equals(k)) curRef = v;
                    else if ("http-user-agent".equals(k)) curUa = v;
                }
            } else if (!line.startsWith("#") && curName != null) {
                String lowerName = curName.toLowerCase(Locale.US);
                if ((line.startsWith("http://") || line.startsWith("https://"))
                    && !lowerName.contains("[geo-blocked]")
                    && !lowerName.contains("[not 24/7]")
                    && seenUrls.add(line)) {
                    JSONObject obj = tvItem(curId, curName, curLogo, curGroup, line);
                    if (!curRef.isEmpty()) obj.put("referer", curRef);
                    if (!curUa.isEmpty()) obj.put("userAgent", curUa);
                    parsed.add(obj);
                }
                curName = null;
                curRef = "";
                curUa = "";
            }
        }
        Collections.sort(parsed, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                String au = a.optString("streamUrl", "");
                String bu = b.optString("streamUrl", "");
                int as = (au.startsWith("https://") ? 2 : 0) + (au.contains(".m3u8") ? 1 : 0);
                int bs = (bu.startsWith("https://") ? 2 : 0) + (bu.contains(".m3u8") ? 1 : 0);
                return Integer.compare(bs, as);
            }
        });

        int probeCount = Math.min(40, parsed.size());
        List<JSONObject> verifiedTop = new ArrayList<>();
        if (probeCount > 0) {
            ExecutorService tvPool = Executors.newFixedThreadPool(Math.min(10, probeCount));
            List<Future<Boolean>> futures = new ArrayList<>(probeCount);
            for (int i = 0; i < probeCount; i++) {
                final JSONObject cand = parsed.get(i);
                futures.add(tvPool.submit(new Callable<Boolean>() {
                    @Override
                    public Boolean call() {
                        return isTvChannelReachable(cand);
                    }
                }));
            }
            for (int i = 0; i < probeCount; i++) {
                try {
                    if (Boolean.TRUE.equals(futures.get(i).get(5000, TimeUnit.MILLISECONDS))) {
                        verifiedTop.add(parsed.get(i));
                    }
                } catch (Exception ignored) {
                }
            }
            tvPool.shutdownNow();
        }

        List<JSONObject> combined = new ArrayList<>(verifiedTop);
        int tailStart = probeCount;
        int tailLimit = Math.min(parsed.size(), tailStart + 460);
        for (int i = tailStart; i < tailLimit; i++) {
            combined.add(parsed.get(i));
        }

        JSONArray channels = new JSONArray();
        for (int i = 0; i < Math.min(500, combined.size()); i++) {
            channels.put(combined.get(i));
        }
        String tvOut = new JSONObject().put("channels", channels).toString();
        setCached(cacheKey, tvOut, 15 * 60 * 1000L);
        return tvOut;
    }

    private static int findExtinfTitleComma(String line) {
        char quote = 0;
        int lastComma = -1;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (quote != 0) {
                if (ch == quote) quote = 0;
            } else if (ch == '"' || ch == '\'') {
                quote = ch;
            } else if (ch == ',') {
                lastComma = i;
            }
        }
        return lastComma;
    }

    private static String extractAttr(String meta, String attr) {
        Matcher m = Pattern.compile(attr + "=(?:\"([^\"]*)\"|'([^']*)')", Pattern.CASE_INSENSITIVE).matcher(meta);
        if (!m.find()) return "";
        String val = m.group(1) != null ? m.group(1) : m.group(2);
        return val != null ? val.trim() : "";
    }

    // --- Stremio Addons ---
    public String fetchAddonManifestJson(String rawUrl) throws Exception {
        String url = rawUrl.trim();
        if (url.startsWith("stremio://")) url = "https://" + url.substring("stremio://".length());
        else if (!url.startsWith("http://") && !url.startsWith("https://")) url = "https://" + url;
        if (!url.contains("/manifest.json")) url = url.replaceAll("/+$", "") + "/manifest.json";
        String baseUrl = url.replaceAll("/manifest\\.json.*$", "");

        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        if (conn.getResponseCode() >= 400) throw new Exception("Addon returned HTTP " + conn.getResponseCode());
        JSONObject json = new JSONObject(readStreamToString(conn.getInputStream()));
        conn.disconnect();

        JSONArray catalogs = new JSONArray();
        JSONArray rawCats = json.optJSONArray("catalogs");
        if (rawCats != null) {
            for (int i = 0; i < Math.min(6, rawCats.length()); i++) {
                JSONObject c = rawCats.optJSONObject(i);
                catalogs.put(new JSONObject()
                    .put("type", c.optString("type", "movie"))
                    .put("id", c.optString("id", "top"))
                    .put("name", c.optString("name", null)));
            }
        }
        return new JSONObject()
            .put("id", json.optString("id", baseUrl))
            .put("name", json.optString("name", "Addon"))
            .put("description", json.optString("description", null))
            .put("version", json.optString("version", null))
            .put("manifestUrl", url)
            .put("baseUrl", baseUrl)
            .put("catalogs", catalogs)
            .toString();
    }

    public String fetchAddonCatalogJson(String baseUrl, String type, String catalogId) throws Exception {
        String url = baseUrl.replaceAll("/+$", "") + "/catalog/"
            + URLEncoder.encode(type, "UTF-8") + "/" + URLEncoder.encode(catalogId, "UTF-8") + ".json";
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        JSONArray items = new JSONArray();
        if (conn.getResponseCode() < 400) {
            JSONObject json = new JSONObject(readStreamToString(conn.getInputStream()));
            JSONArray metas = json.optJSONArray("metas");
            if (metas != null) {
                for (int i = 0; i < Math.min(24, metas.length()); i++) {
                    JSONObject m = metas.optJSONObject(i);
                    String relInfo = m.optString("releaseInfo", "");
                    items.put(new JSONObject()
                        .put("id", m.optString("id", ""))
                        .put("provider", "addon")
                        .put("title", m.optString("name", "Untitled"))
                        .put("mediaType", "series".equals(m.optString("type")) ? "series" : "movie")
                        .put("year", relInfo.length() >= 4 ? relInfo.substring(0, 4) : JSONObject.NULL)
                        .put("posterUrl", m.optString("poster", null))
                        .put("rating", m.optString("imdbRating", null)));
                }
            }
        }
        conn.disconnect();
        return new JSONObject().put("items", items).toString();
    }
}
