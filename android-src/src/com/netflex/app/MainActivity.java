package com.netflex.app;

import android.Manifest;
import androidx.appcompat.app.AppCompatActivity;
import com.netflex.app.cast.OttCastManager;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Rational;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.IOException;

public class MainActivity extends AppCompatActivity {

    private LocalNetflexServer localServer;
    private OttCastManager ottCastManager;
    private int serverPort = 0;
    private WebView webView;
    private WebChromeClient chromeClient;
    private FrameLayout rootContainer;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    private volatile boolean isVideoPlaying = false;
    private volatile boolean isVideoFullscreen = false;
    private long lastBackPressMs = 0L;
    private static final int REQ_CAST_PERMISSIONS = 4012;
    private static final int REQ_NOTIF_PERMISSIONS = 4013;
    private WifiManager.MulticastLock multicastLock;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("#000000"));
        window.setNavigationBarColor(Color.parseColor("#000000"));

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#000000"));
        setContentView(rootContainer);

        webView = createConfiguredWebView();
        rootContainer.addView(
            webView,
            new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );

        localServer = new LocalNetflexServer(getAssets(), getCacheDir(), getFilesDir());
        try {
            serverPort = localServer.start();
        } catch (IOException e) {
            Toast.makeText(
                this,
                "Failed to start Netflex local engine: " + e.getMessage(),
                Toast.LENGTH_LONG
            ).show();
        }

        ottCastManager = new OttCastManager(
            this,
            new kotlin.jvm.functions.Function0<WebView>() {
                @Override
                public WebView invoke() {
                    return webView;
                }
            },
            new kotlin.jvm.functions.Function0<Integer>() {
                @Override
                public Integer invoke() {
                    return serverPort;
                }
            }
        );
        ottCastManager.initialize();
        webView.addJavascriptInterface(ottCastManager, "NetflexCast");

        if (serverPort > 0) {
            clearStaleCacheOnAppUpdate();
            webView.loadUrl("http://127.0.0.1:" + serverPort + "/");
        }

        NetflexNotificationHelper.ensureChannel(this);
        NetflexNotificationHelper.schedulePeriodicCheck(this);
        if (Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                REQ_NOTIF_PERMISSIONS
            );
        }
        NetflexNotificationHelper.checkRemoteStatusAsync(this, this);
    }

    private void clearStaleCacheOnAppUpdate() {
        try {
            android.content.SharedPreferences prefs = getSharedPreferences("netflex_meta", MODE_PRIVATE);
            int curCode = 14;
            try {
                curCode = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (Throwable ignored) {}
            int lastCode = prefs.getInt("last_version_code", -1);
            if (lastCode != curCode) {
                if (webView != null) {
                    webView.clearCache(true);
                    webView.clearHistory();
                }
                deleteCacheFilesWithPrefix(new java.io.File(getCacheDir(), "netflex_api_cache"));
                deleteCacheFilesWithPrefix(new java.io.File(getCacheDir(), "netflex_img_cache"));
                prefs.edit().putInt("last_version_code", curCode).apply();
            }
        } catch (Throwable ignored) {}
    }

    private void deleteCacheFilesWithPrefix(java.io.File dir) {
        if (dir == null || !dir.exists() || !dir.isDirectory()) return;
        java.io.File[] files = dir.listFiles();
        if (files == null) return;
        for (java.io.File f : files) {
            try { f.delete(); } catch (Throwable ignored) {}
        }
    }

    private WebView createConfiguredWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(Color.parseColor("#000000"));
        view.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            settings.setOffscreenPreRaster(true);
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(view, true);

        view.addJavascriptInterface(new AndroidBridge(), "NetflexAndroid");

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    Uri uri = request.getUrl();
                    String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                    String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
                    boolean isLocal = "127.0.0.1".equals(host) || "localhost".equals(host);
                    if (!isLocal && ("http".equals(scheme) || "https".equals(scheme) || "tg".equals(scheme))) {
                        openExternalUrlInternal(uri.toString());
                        return true;
                    }
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                super.onPageFinished(v, url);
                v.evaluateJavascript(
                    "(function(){try{if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});});}if('caches' in window){window.caches.keys().then(function(ks){ks.forEach(function(k){window.caches.delete(k);});});}}catch(e){}})()",
                    null
                );
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                if (v == webView && rootContainer != null) {
                    rootContainer.removeView(webView);
                    try {
                        webView.destroy();
                    } catch (Throwable ignored) {}
                    webView = createConfiguredWebView();
                    if (ottCastManager != null) {
                        webView.addJavascriptInterface(ottCastManager, "NetflexCast");
                    }
                    rootContainer.addView(
                        webView,
                        new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    );
                    if (serverPort > 0) {
                        webView.loadUrl("http://127.0.0.1:" + serverPort + "/");
                    }
                    return true;
                }
                return super.onRenderProcessGone(v, detail);
            }
        });

        chromeClient = new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (request == null) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            request.grant(request.getResources());
                        } catch (Throwable ignored) {}
                    }
                });
            }

            @Override
            public void onShowCustomView(View v, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = v;
                customViewCallback = callback;
                if (webView != null) {
                    webView.setVisibility(View.GONE);
                }
                rootContainer.addView(
                    customView,
                    new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
                applyLandscapeImmersive(true);
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                rootContainer.removeView(customView);
                customView = null;
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
                if (webView != null) {
                    webView.setVisibility(View.VISIBLE);
                }
                applyLandscapeImmersive(false);
            }
        };
        view.setWebChromeClient(chromeClient);

        view.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                String url,
                String userAgent,
                String contentDisposition,
                String mimetype,
                long contentLength
            ) {
                Toast.makeText(
                    MainActivity.this,
                    "Downloads are stored privately inside the Netflex app",
                    Toast.LENGTH_SHORT
                ).show();
            }
        });

        return view;
    }

    private void applyLandscapeImmersive(final boolean enable) {
        isVideoFullscreen = enable;
        if (enable) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        } else {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    private boolean tryEnterPip() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isInPictureInPictureMode()) {
            try {
                PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build();
                return enterPictureInPictureMode(params);
            } catch (Throwable ignored) {
                return false;
            }
        }
        return false;
    }

    private boolean openExternalUrlInternal(final String url) {
        if (url == null) return false;
        final String trimmed = url.trim();
        if (trimmed.isEmpty()) return false;
        try {
            Uri uri = Uri.parse(trimmed);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
            if (!"https".equals(scheme) && !"http".equals(scheme) && !"tg".equals(scheme)) {
                return false;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private class AndroidBridge {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public String getAppVersion() {
            return NetflexNotificationHelper.getInstalledVersionName(MainActivity.this);
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            return NetflexNotificationHelper.hasPermission(MainActivity.this);
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                                != PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(
                                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                                    REQ_NOTIF_PERMISSIONS
                                );
                            }
                        } catch (Throwable ignored) {}
                    }
                });
            }
        }

        @JavascriptInterface
        public boolean showSystemNotification(
            final String id,
            final String title,
            final String message,
            final String url
        ) {
            return NetflexNotificationHelper.showSystemNotification(
                MainActivity.this,
                id,
                title,
                message,
                url
            );
        }

        @JavascriptInterface
        public boolean openExternalUrl(final String url) {
            return openExternalUrlInternal(url);
        }

        @JavascriptInterface
        public boolean hasJoinedTelegram() {
            try {
                String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
                    .format(new java.util.Date());
                String savedDay = getSharedPreferences("netflex_meta", MODE_PRIVATE)
                    .getString("telegram_joined_day_v2", "");
                return today.equals(savedDay);
            } catch (Throwable ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public void markTelegramJoined() {
            try {
                String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
                    .format(new java.util.Date());
                getSharedPreferences("netflex_meta", MODE_PRIVATE)
                    .edit()
                    .putString("telegram_joined_day_v2", today)
                    .apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void setKeepScreenOn(final boolean keepOn) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (keepOn) {
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                }
            });
        }

        @JavascriptInterface
        public void setScreenBrightness(final float brightness) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    if (brightness < 0f) {
                        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
                    } else {
                        float clamped = Math.max(0.05f, Math.min(1.0f, brightness));
                        lp.screenBrightness = clamped;
                    }
                    getWindow().setAttributes(lp);
                }
            });
        }

        @JavascriptInterface
        public void setFullscreenLandscape(final boolean enable) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyLandscapeImmersive(enable);
                }
            });
        }

        @JavascriptInterface
        public void setPlaybackActive(final boolean playing) {
            isVideoPlaying = playing;
        }

        @JavascriptInterface
        public boolean enterPip() {
            final boolean[] entered = new boolean[] { false };
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        entered[0] = tryEnterPip();
                    }
                });
                return true;
            }
            return entered[0];
        }

        @JavascriptInterface
        public boolean hasCastPermissions() {
            return checkCastPermissionsGranted();
        }

        @JavascriptInterface
        public boolean requestCastPermissions() {
            if (checkCastPermissionsGranted()) {
                acquireMulticastLock();
                dispatchCastPermissionEvent(true);
                return true;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= 33) {
                        requestPermissions(
                            new String[] { "android.permission.NEARBY_WIFI_DEVICES" },
                            REQ_CAST_PERMISSIONS
                        );
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        requestPermissions(
                            new String[] { Manifest.permission.ACCESS_FINE_LOCATION },
                            REQ_CAST_PERMISSIONS
                        );
                    } else {
                        acquireMulticastLock();
                        dispatchCastPermissionEvent(true);
                    }
                }
            });
            return false;
        }

        @JavascriptInterface
        public boolean openWirelessCastSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_CAST_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Throwable t) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_WIRELESS_SETTINGS);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(fallback);
                    return true;
                } catch (Throwable ignored) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean shareStreamToTvApp(final String streamUrl, final String title) {
            if (streamUrl == null || streamUrl.isEmpty()) return false;
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(Uri.parse(streamUrl), "video/*");
                if (title != null && !title.isEmpty()) {
                    intent.putExtra("title", title);
                }
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(Intent.createChooser(intent, "Open in Smart TV / Cast Player"));
                return true;
            } catch (Throwable ignored) {
                return false;
            }
        }
    }

    private boolean checkCastPermissionsGranted() {
        if (Build.VERSION.SDK_INT >= 33) {
            return checkSelfPermission("android.permission.NEARBY_WIFI_DEVICES")
                == PackageManager.PERMISSION_GRANTED;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private void acquireMulticastLock() {
        try {
            if (multicastLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    multicastLock = wm.createMulticastLock("NetflexCastLock");
                    multicastLock.setReferenceCounted(false);
                }
            }
            if (multicastLock != null && !multicastLock.isHeld()) {
                multicastLock.acquire();
            }
        } catch (Throwable ignored) {}
    }

    private void dispatchCastPermissionEvent(final boolean granted) {
        if (webView == null) return;
        final String script =
            "window.dispatchEvent(new CustomEvent('netflex:cast-permission', { detail: { granted: "
                + (granted ? "true" : "false")
                + " } }));";
        webView.post(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(script, null);
                }
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAST_PERMISSIONS) {
            boolean granted = grantResults != null
                && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                acquireMulticastLock();
                if (ottCastManager != null) {
                    ottCastManager.onPermissionGranted();
                }
            }
            dispatchCastPermissionEvent(granted);
        } else if (requestCode == REQ_NOTIF_PERMISSIONS) {
            boolean granted = grantResults != null
                && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                NetflexNotificationHelper.checkRemoteStatusAsync(this, this);
            }
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (isVideoPlaying || isVideoFullscreen) {
            tryEnterPip();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (webView != null) {
            final String script =
                "window.dispatchEvent(new CustomEvent('netflex:pip', { detail: { active: "
                    + (isInPictureInPictureMode ? "true" : "false")
                    + " } }));";
            webView.post(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.evaluateJavascript(script, null);
                    }
                }
            });
        }
        if (!isInPictureInPictureMode && isVideoFullscreen) {
            applyLandscapeImmersive(true);
        }
    }

    @Override
    public void onBackPressed() {
        if (customView != null && chromeClient != null) {
            chromeClient.onHideCustomView();
            return;
        }
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){try{return !!(window.__netflexHandleBack && window.__netflexHandleBack());}catch(e){return false;}})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if ("true".equals(value)) {
                            return;
                        }
                        if (webView != null && webView.canGoBack()) {
                            webView.goBack();
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(
                                MainActivity.this,
                                "Press back again to exit Netflex",
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
                }
            );
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
        if (ottCastManager != null) {
            ottCastManager.onResume();
        }
        if (isVideoFullscreen && !isInPictureInPictureMode()) {
            applyLandscapeImmersive(true);
        }
        NetflexNotificationHelper.checkRemoteStatusAsync(this, this);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
        if (webView != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !isInPictureInPictureMode()) {
            webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        try {
            if (multicastLock != null && multicastLock.isHeld()) {
                multicastLock.release();
            }
        } catch (Throwable ignored) {}
        if (ottCastManager != null) {
            ottCastManager.destroy();
        }
        if (webView != null) {
            webView.destroy();
        }
        if (localServer != null) {
            localServer.stop();
        }
        super.onDestroy();
    }
}
