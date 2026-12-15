package com.radhethakur.campusbite;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import com.google.android.material.button.MaterialButton;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String APP_URL = BuildConfig.APP_URL;
    private static final Uri PRIMARY_URI = Uri.parse(APP_URL);
    private static final String PRIMARY_HOST = PRIMARY_URI.getHost() != null
            ? PRIMARY_URI.getHost().toLowerCase(Locale.US)
            : "college-canteen-frontend-beta.vercel.app";

    private static final Set<String> EXTERNAL_PAYMENT_SCHEMES = new HashSet<>(Arrays.asList(
            "upi", "tez", "phonepe", "paytmmp", "bhim", "gpay", "credpay", "mailto", "tel"
    ));

    private static final int MAX_BASE64_BYTES = 15 * 1024 * 1024;
    private static final long BACK_PRESS_EXIT_WINDOW_MS = 2000L;

    private View rootContainer;
    private SwipeRefreshLayout swipeRefresh;
    private WebView webView;
    private ProgressBar progressBar;
    private View initialLoadingOverlay;
    private View offlineErrorView;
    private TextView offlineErrorDetail;

    private ValueCallback<Uri[]> pendingFileCallback;
    private ActivityResultLauncher<Intent> fileChooserLauncher;

    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private boolean callbackRegistered = false;

    private Dialog activePopupDialog;
    private WebView activePopupWebView;

    private boolean mainPageLoadedOnce = false;
    private boolean lastLoadFailed = false;
    private long lastBackPressMs = 0L;

    private volatile String expectedBlobDownloadToken = null;
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        rootContainer = findViewById(R.id.root_container);
        swipeRefresh = findViewById(R.id.swipe_refresh);
        webView = findViewById(R.id.webview);
        progressBar = findViewById(R.id.loading_progress_bar);
        initialLoadingOverlay = findViewById(R.id.initial_loading_overlay);
        offlineErrorView = findViewById(R.id.offline_error_view);
        offlineErrorDetail = findViewById(R.id.offline_error_detail);

        MaterialButton retryBtn = findViewById(R.id.retry_btn);
        MaterialButton networkSettingsBtn = findViewById(R.id.network_settings_btn);

        setupEdgeToEdgeInsets();
        setupFileChooserLauncher();
        setupSwipeRefresh();
        setupWebView();
        setupBackNavigation();

        retryBtn.setOnClickListener(v -> reloadOrStartApp());
        networkSettingsBtn.setOnClickListener(v -> openWirelessSettings());

        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
            mainPageLoadedOnce = true;
            initialLoadingOverlay.setVisibility(View.GONE);
        } else {
            loadInitialUrl();
        }
    }

    private void setupEdgeToEdgeInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime()
            );
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
    }

    private void setupFileChooserLauncher() {
        fileChooserLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (pendingFileCallback == null) {
                        return;
                    }
                    Uri[] results = null;
                    if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                        Intent data = result.getData();
                        if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                            int count = data.getClipData().getItemCount();
                            results = new Uri[count];
                            for (int i = 0; i < count; i++) {
                                results[i] = data.getClipData().getItemAt(i).getUri();
                            }
                        } else if (data.getData() != null) {
                            results = new Uri[]{data.getData()};
                        } else {
                            results = WebChromeClient.FileChooserParams.parseResult(
                                    result.getResultCode(), data
                            );
                        }
                    }
                    pendingFileCallback.onReceiveValue(results);
                    pendingFileCallback = null;
                }
        );
    }

    private void setupSwipeRefresh() {
        swipeRefresh.setColorSchemeColors(
                ContextCompat.getColor(this, R.color.saffron_chili),
                ContextCompat.getColor(this, R.color.turmeric_gold),
                ContextCompat.getColor(this, R.color.espresso_dark)
        );
        swipeRefresh.setProgressBackgroundColorSchemeColor(
                ContextCompat.getColor(this, R.color.parchment_light)
        );
        swipeRefresh.setOnRefreshListener(() -> {
            if (!isNetworkAvailable()) {
                swipeRefresh.setRefreshing(false);
                showOfflineView("No active internet connection detected.");
                return;
            }
            if (lastLoadFailed || TextUtils.isEmpty(webView.getUrl())) {
                loadInitialUrl();
            } else {
                webView.reload();
            }
        });

        // Allow pull-to-refresh only when scrolled to top and no checkout popup is open
        webView.getViewTreeObserver().addOnScrollChangedListener(() -> {
            boolean canRefresh = webView.getScrollY() == 0 && activePopupDialog == null;
            swipeRefresh.setEnabled(canRefresh);
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebSettings(@NonNull WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && !defaultUa.contains("CampusBiteAndroid")) {
            settings.setUserAgentString(defaultUa + " CampusBiteAndroid/" + BuildConfig.VERSION_NAME);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        configureWebSettings(webView.getSettings());
        webView.addJavascriptInterface(new CampusBiteDownloadBridge(), "CampusBiteAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                boolean isMainFrame = request.isForMainFrame();
                String currentUrl = view != null ? view.getUrl() : null;
                return handleNavigationUri(request.getUrl(), isMainFrame, false, currentUrl);
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                lastLoadFailed = false;
                offlineErrorView.setVisibility(View.GONE);
                progressBar.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                swipeRefresh.setRefreshing(false);
                CookieManager.getInstance().flush();
                if (!lastLoadFailed) {
                    mainPageLoadedOnce = true;
                    initialLoadingOverlay.setVisibility(View.GONE);
                }
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error
            ) {
                if (request != null && request.isForMainFrame()) {
                    lastLoadFailed = true;
                    swipeRefresh.setRefreshing(false);
                    progressBar.setVisibility(View.GONE);
                    initialLoadingOverlay.setVisibility(View.GONE);
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "Unable to reach server";
                    showOfflineView(desc);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                    if (!lastLoadFailed) {
                        initialLoadingOverlay.setVisibility(View.GONE);
                    }
                } else {
                    if (progressBar.getVisibility() != View.VISIBLE) {
                        progressBar.setVisibility(View.VISIBLE);
                    }
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                    pendingFileCallback = null;
                }
                pendingFileCallback = filePathCallback;

                Intent intent;
                try {
                    intent = fileChooserParams.createIntent();
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("image/*");
                }

                try {
                    fileChooserLauncher.launch(
                            Intent.createChooser(intent, getString(R.string.chooser_upload_file))
                    );
                    return true;
                } catch (ActivityNotFoundException e) {
                    pendingFileCallback.onReceiveValue(null);
                    pendingFileCallback = null;
                    Toast.makeText(MainActivity.this,
                            "No file picker available on this device.", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }

            @Override
            public boolean onCreateWindow(
                    WebView view,
                    boolean isDialog,
                    boolean isUserGesture,
                    Message resultMsg
            ) {
                openCheckoutPopupWindow(resultMsg);
                return true;
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url == null) return;
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            if (TextUtils.isEmpty(fileName) || "downloadfile.bin".equals(fileName)) {
                fileName = "CampusBite-Receipt.pdf";
            }

            if (url.startsWith("blob:") || url.startsWith("data:")) {
                triggerTrustedBlobDownload(url, fileName, mimeType != null ? mimeType : "application/pdf");
                return;
            }

            if (url.startsWith("https://")) {
                enqueueHttpsDownload(url, userAgent, contentDisposition, mimeType, fileName);
            }
        });
    }

    private void loadInitialUrl() {
        if (!isNetworkAvailable()) {
            showOfflineView("No active internet connection detected.");
            return;
        }
        lastLoadFailed = false;
        offlineErrorView.setVisibility(View.GONE);
        webView.loadUrl(APP_URL);
    }

    private void reloadOrStartApp() {
        if (!isNetworkAvailable()) {
            Toast.makeText(this, "Still offline. Check Wi-Fi or mobile data.", Toast.LENGTH_SHORT).show();
            return;
        }
        offlineErrorView.setVisibility(View.GONE);
        if (TextUtils.isEmpty(webView.getUrl()) || "about:blank".equals(webView.getUrl())) {
            loadInitialUrl();
        } else {
            lastLoadFailed = false;
            webView.reload();
        }
    }

    private boolean isTrustedAppOrigin(@Nullable String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        return "https".equalsIgnoreCase(scheme)
                && host != null
                && host.toLowerCase(Locale.US).equals(PRIMARY_HOST);
    }

    private boolean isRazorpayHost(@Nullable String host) {
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        return lower.equals("razorpay.com") || lower.endsWith(".razorpay.com");
    }

    private boolean isAllowedInMainWebView(@Nullable String host, @Nullable String currentUrl) {
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        if (lower.equals(PRIMARY_HOST) || isRazorpayHost(lower)) {
            return true;
        }
        // Allow bank 3DS / NetBanking redirect hops directly initiated from an active Razorpay checkout page
        if (currentUrl != null) {
            Uri cur = Uri.parse(currentUrl);
            if (isRazorpayHost(cur.getHost())) {
                return true;
            }
        }
        return false;
    }

    private boolean handleNavigationUri(
            @Nullable Uri uri,
            boolean isMainFrame,
            boolean isPopupWindow,
            @Nullable String currentUrl
    ) {
        if (uri == null) return true;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";

        // Block unsafe schemes outright
        if ("file".equals(scheme) || "javascript".equals(scheme) || "data".equals(scheme)) {
            return true;
        }

        // Route UPI & external app deep links cleanly
        if (EXTERNAL_PAYMENT_SCHEMES.contains(scheme)) {
            launchExternalUri(uri);
            return true;
        }

        if ("intent".equals(scheme)) {
            handleSafeIntentScheme(uri);
            return true;
        }

        if (!"https".equals(scheme)) {
            return true;
        }

        // Keep HTTPS subframes (e.g., Razorpay Checkout iframe & 3DS ACS challenges) inside WebView
        if (!isMainFrame || isPopupWindow) {
            return false;
        }

        String host = uri.getHost();
        if (isAllowedInMainWebView(host, currentUrl)) {
            return false;
        }

        // Open unrelated external HTTPS sites in default browser
        launchExternalUri(uri);
        return true;
    }

    private void handleSafeIntentScheme(@NonNull Uri uri) {
        try {
            Intent parsed = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
            parsed.addCategory(Intent.CATEGORY_BROWSABLE);
            parsed.setComponent(null);
            parsed.setSelector(null);
            parsed.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            String parsedScheme = parsed.getData() != null ? parsed.getData().getScheme() : null;
            if (parsedScheme != null && ("https".equalsIgnoreCase(parsedScheme)
                    || EXTERNAL_PAYMENT_SCHEMES.contains(parsedScheme.toLowerCase(Locale.US)))) {
                try {
                    startActivity(parsed);
                    return;
                } catch (ActivityNotFoundException ignored) {
                    // Fall through to fallback URL if provided
                }
            }

            String fallback = parsed.getStringExtra("browser_fallback_url");
            if (fallback != null && fallback.startsWith("https://")) {
                launchExternalUri(Uri.parse(fallback));
            } else {
                Toast.makeText(this, R.string.upi_no_app, Toast.LENGTH_SHORT).show();
            }
        } catch (URISyntaxException e) {
            Toast.makeText(this, R.string.upi_no_app, Toast.LENGTH_SHORT).show();
        }
    }

    private void launchExternalUri(@NonNull Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.upi_no_app, Toast.LENGTH_SHORT).show();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openCheckoutPopupWindow(@NonNull Message resultMsg) {
        closePopupWindow();

        Dialog dialog = new Dialog(this, android.R.style.Theme_DeviceDefault_Light_NoActionBar);
        Window win = dialog.getWindow();
        if (win != null) {
            win.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(ContextCompat.getColor(this, R.color.parchment_light));

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(ContextCompat.getColor(this, R.color.espresso_dark));
        int padH = dpToPx(14);
        int padV = dpToPx(10);
        topBar.setPadding(padH, padV, padH, padV);

        TextView titleView = new TextView(this);
        titleView.setText(R.string.popup_title);
        titleView.setTextColor(ContextCompat.getColor(this, R.color.parchment_light));
        titleView.setTextSize(15f);
        titleView.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        MaterialButton closeBtn = new MaterialButton(this);
        closeBtn.setText(R.string.popup_close);
        closeBtn.setTextColor(ContextCompat.getColor(this, R.color.ink_espresso));
        closeBtn.setBackgroundColor(ContextCompat.getColor(this, R.color.turmeric_gold));
        closeBtn.setAllCaps(false);
        closeBtn.setOnClickListener(v -> closePopupWindow());

        topBar.addView(titleView);
        topBar.addView(closeBtn);

        WebView popupWebView = new WebView(this);
        configureWebSettings(popupWebView.getSettings());
        CookieManager.getInstance().setAcceptThirdPartyCookies(popupWebView, true);

        popupWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String currentUrl = view != null ? view.getUrl() : null;
                return handleNavigationUri(request.getUrl(), request.isForMainFrame(), true, currentUrl);
            }
        });
        popupWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onCloseWindow(WebView window) {
                closePopupWindow();
            }
        });

        container.addView(topBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        container.addView(popupWebView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        dialog.setContentView(container);
        dialog.setOnDismissListener(d -> {
            if (activePopupWebView != null) {
                activePopupWebView.destroy();
                activePopupWebView = null;
            }
            activePopupDialog = null;
            swipeRefresh.setEnabled(webView.getScrollY() == 0);
        });
        dialog.setOnKeyListener((d, keyCode, event) -> {
            if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                if (popupWebView.canGoBack()) {
                    popupWebView.goBack();
                } else {
                    closePopupWindow();
                }
                return true;
            }
            return false;
        });

        activePopupDialog = dialog;
        activePopupWebView = popupWebView;
        swipeRefresh.setEnabled(false);

        dialog.show();
        WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
        transport.setWebView(popupWebView);
        resultMsg.sendToTarget();
    }

    private void closePopupWindow() {
        if (activePopupDialog != null && activePopupDialog.isShowing()) {
            activePopupDialog.dismiss();
        }
        activePopupDialog = null;
        if (activePopupWebView != null) {
            activePopupWebView.destroy();
            activePopupWebView = null;
        }
    }

    private void triggerTrustedBlobDownload(
            @NonNull String blobOrDataUrl,
            @NonNull String rawFileName,
            @NonNull String mimeType
    ) {
        if (!isTrustedAppOrigin(webView.getUrl())) {
            return;
        }
        String token = UUID.randomUUID().toString();
        expectedBlobDownloadToken = token;

        String js = "(function(){"
                + "var u=" + JSONObject.quote(blobOrDataUrl) + ";"
                + "var t=" + JSONObject.quote(token) + ";"
                + "var fn=" + JSONObject.quote(rawFileName) + ";"
                + "var mt=" + JSONObject.quote(mimeType) + ";"
                + "if(u.indexOf('data:')===0){window.CampusBiteAndroid.onBlobDownloaded(t,u,fn,mt);return;}"
                + "fetch(u).then(function(r){return r.blob();}).then(function(b){"
                + "var fr=new FileReader();"
                + "fr.onloadend=function(){if(typeof fr.result==='string'){window.CampusBiteAndroid.onBlobDownloaded(t,fr.result,fn,b.type||mt);}};"
                + "fr.readAsDataURL(b);"
                + "}).catch(function(){});"
                + "})();";

        webView.evaluateJavascript(js, null);
    }

    private void enqueueHttpsDownload(
            @NonNull String url,
            @Nullable String userAgent,
            @Nullable String contentDisposition,
            @Nullable String mimeType,
            @NonNull String rawFileName
    ) {
        if (!isTrustedAppOrigin(webView.getUrl())) {
            launchExternalUri(Uri.parse(url));
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
                ContextCompat.checkSelfPermission(this, android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
            launchExternalUri(Uri.parse(url));
            return;
        }
        try {
            String safeName = sanitizeFileName(rawFileName, mimeType);
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setMimeType(mimeType);
            req.addRequestHeader("User-Agent", userAgent);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) {
                req.addRequestHeader("Cookie", cookies);
            }
            req.setTitle(safeName);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName);
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(req);
                Toast.makeText(this, getString(R.string.pdf_saved_downloads, safeName), Toast.LENGTH_SHORT).show();
            }
        } catch (Exception e) {
            launchExternalUri(Uri.parse(url));
        }
    }

    public class CampusBiteDownloadBridge {
        @JavascriptInterface
        public void onBlobDownloaded(
                String token,
                String dataUrl,
                String rawFileName,
                String mimeType
        ) {
            if (TextUtils.isEmpty(token) || !token.equals(expectedBlobDownloadToken)) {
                return;
            }
            expectedBlobDownloadToken = null;

            if (TextUtils.isEmpty(dataUrl) || dataUrl.length() > MAX_BASE64_BYTES) {
                return;
            }

            mainHandler.post(() -> {
                if (!isTrustedAppOrigin(webView.getUrl())) {
                    return;
                }
                ioExecutor.execute(() -> saveAndOpenDownloadedFile(dataUrl, rawFileName, mimeType));
            });
        }
    }

    private void saveAndOpenDownloadedFile(
            @NonNull String dataUrl,
            @Nullable String rawFileName,
            @Nullable String mimeType
    ) {
        try {
            int commaIdx = dataUrl.indexOf(',');
            if (commaIdx < 0) {
                throw new IllegalArgumentException("Invalid data URL payload");
            }
            String base64Payload = dataUrl.substring(commaIdx + 1);
            byte[] bytes = Base64.decode(base64Payload, Base64.DEFAULT);
            String resolvedMime = !TextUtils.isEmpty(mimeType) ? mimeType : "application/pdf";
            String safeName = sanitizeFileName(rawFileName, resolvedMime);

            // Save a FileProvider-accessible copy in private cache for immediate PDF viewing
            File cacheReceiptsDir = new File(getCacheDir(), "receipts");
            if (!cacheReceiptsDir.exists()) {
                cacheReceiptsDir.mkdirs();
            }
            File cacheFile = new File(cacheReceiptsDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                fos.write(bytes);
                fos.flush();
            }

            // Persist a copy in device Downloads folder
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, resolvedMime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CampusBite");
                Uri inserted = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (inserted != null) {
                    try (OutputStream out = getContentResolver().openOutputStream(inserted)) {
                        if (out != null) {
                            out.write(bytes);
                            out.flush();
                        }
                    }
                }
            } else if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED) {
                File pubDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (pubDir != null && (pubDir.exists() || pubDir.mkdirs())) {
                    File dest = new File(pubDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(dest)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                }
            }

            Uri shareUri = FileProvider.getUriForFile(
                    this,
                    BuildConfig.APPLICATION_ID + ".fileprovider",
                    cacheFile
            );

            mainHandler.post(() -> {
                Toast.makeText(this, R.string.pdf_saved_open, Toast.LENGTH_SHORT).show();
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(shareUri, resolvedMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivity(Intent.createChooser(viewIntent, getString(R.string.chooser_open_pdf)));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(this, getString(R.string.pdf_saved_downloads, safeName), Toast.LENGTH_LONG).show();
                }
            });
        } catch (Exception e) {
            mainHandler.post(() ->
                    Toast.makeText(this, R.string.pdf_save_failed, Toast.LENGTH_LONG).show()
            );
        }
    }

    @NonNull
    private String sanitizeFileName(@Nullable String raw, @Nullable String mimeType) {
        String name = raw != null ? raw.replaceAll("[^a-zA-Z0-9._-]", "_") : "CampusBite-Receipt.pdf";
        if (name.length() > 100) {
            name = name.substring(0, 100);
        }
        if (TextUtils.isEmpty(name) || ".".equals(name) || "..".equals(name)) {
            name = "CampusBite-Receipt.pdf";
        }
        if ("application/pdf".equalsIgnoreCase(mimeType) && !name.toLowerCase(Locale.US).endsWith(".pdf")) {
            name = name + ".pdf";
        }
        return name;
    }

    private void setupBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (activePopupDialog != null && activePopupDialog.isShowing()) {
                    if (activePopupWebView != null && activePopupWebView.canGoBack()) {
                        activePopupWebView.goBack();
                    } else {
                        closePopupWindow();
                    }
                    return;
                }
                if (offlineErrorView.getVisibility() == View.VISIBLE) {
                    finish();
                    return;
                }
                if (webView.canGoBack()) {
                    webView.goBack();
                    return;
                }
                long now = System.currentTimeMillis();
                if (now - lastBackPressMs <= BACK_PRESS_EXIT_WINDOW_MS) {
                    finish();
                } else {
                    lastBackPressMs = now;
                    Toast.makeText(MainActivity.this, R.string.press_back_again_exit, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void showOfflineView(@Nullable String detail) {
        offlineErrorView.setVisibility(View.VISIBLE);
        if (!TextUtils.isEmpty(detail)) {
            offlineErrorDetail.setText(detail);
            offlineErrorDetail.setVisibility(View.VISIBLE);
        } else {
            offlineErrorDetail.setVisibility(View.GONE);
        }
    }

    private void openWirelessSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_WIRELESS_SETTINGS));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Settings.ACTION_SETTINGS));
        }
    }

    private boolean isNetworkAvailable() {
        if (connectivityManager == null) return true;
        Network active = connectivityManager.getActiveNetwork();
        if (active == null) return false;
        NetworkCapabilities caps = connectivityManager.getNetworkCapabilities(active);
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    private void registerConnectivityObserver() {
        if (connectivityManager == null || callbackRegistered) return;
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                mainHandler.post(() -> {
                    if (offlineErrorView.getVisibility() == View.VISIBLE && lastLoadFailed) {
                        reloadOrStartApp();
                    }
                });
            }
        };
        try {
            NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
            connectivityManager.registerNetworkCallback(req, networkCallback);
            callbackRegistered = true;
        } catch (Exception ignored) {
            callbackRegistered = false;
        }
    }

    private void unregisterConnectivityObserver() {
        if (connectivityManager != null && callbackRegistered && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
                // Ignore if already unregistered
            }
            callbackRegistered = false;
        }
    }

    private int dpToPx(int dp) {
        return Math.round(dp * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onStart() {
        super.onStart();
        registerConnectivityObserver();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onStop() {
        unregisterConnectivityObserver();
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        closePopupWindow();
        ioExecutor.shutdownNow();
        if (webView != null) {
            webView.removeJavascriptInterface("CampusBiteAndroid");
            webView.destroy();
        }
        super.onDestroy();
    }
}
