package com.axon.touchpad;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.speech.RecognizerIntent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Junlira 触控板：WebView 壳 + 局域网 UDP 自动发现。
 *
 * 一级：本地 home.html —— 连接（自动发现 / 扫码 / 手动输入）、设置、反馈。
 * 二级：电脑下发 http://IP:6969/?token=... 的触控页，原样保留。
 * 返回手势统一两段式：2 秒内连滑两次才生效，防边缘误触。
 */
public class MainActivity extends Activity {

    private static final int DISCOVER_PORT = 6968;
    private static final int DISCOVER_TIMEOUT_MS = 1500;
    private static final int REQ_VOICE = 1001;
    private static final int REQ_SCAN = 1002;
    private static final int REQ_CAMERA_PERM = 1003;

    private WebView web;
    private long lastBackAt = 0;
    private long backConfirmMs = 2000;
    private boolean scanAfterPermission = false;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        backConfirmMs = prefs().getLong("backMs", 2000);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);

        web.setBackgroundColor(Color.parseColor("#0A0F1C"));
        web.setWebViewClient(new WebViewClient());
        web.setLongClickable(false);
        web.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                return true; // 长按交给页面做拖拽手势
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");

        setContentView(web);
        applyFullscreen();
        web.loadUrl("file:///android_asset/home.html");
    }

    private void applyFullscreen() {
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        View d = getWindow().getDecorView();
        d.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyFullscreen();
    }

    @Override
    public void onBackPressed() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastBackAt < backConfirmMs) {
            lastBackAt = 0;
            doBack();
        } else {
            lastBackAt = now;
            Toast.makeText(this, "再滑一次返回", Toast.LENGTH_SHORT).show();
        }
    }

    /** 真正执行返回：二级回一级，一级回桌面（不杀进程）。 */
    private void doBack() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            moveTaskToBack(true);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyFullscreen();
        // 系统深浅色变化时，通知首页刷新主题
        if (web != null) {
            web.evaluateJavascript(
                    "window.__onSystemTheme && window.__onSystemTheme(" + (isSystemDark() ? "true" : "false") + ")",
                    null);
        }
    }

    private boolean isSystemDark() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("pr", MODE_PRIVATE);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_VOICE && resultCode == RESULT_OK && data != null) {
            ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (results != null && !results.isEmpty()) {
                try {
                    String js = "window.__onVoice && window.__onVoice(" + JSONObject.quote(results.get(0)) + ")";
                    web.evaluateJavascript(js, null);
                } catch (Exception ignore) {
                }
            }
        }
        if (requestCode == REQ_SCAN && resultCode == RESULT_OK && data != null) {
            String text = data.getStringExtra("data");
            if (text != null && !text.isEmpty()) {
                handleScanResult(text);
            }
        }
    }

    /** 扫码结果：带 token 的地址直接连；apk 链接交给浏览器下载。 */
    private void handleScanResult(String text) {
        String t = text.trim();
        try {
            if (t.startsWith("http://") || t.startsWith("https://")) {
                if (t.contains("/axon.apk") || t.endsWith(".apk")) {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(t)));
                    return;
                }
                // 直连触控页
                web.loadUrl(t);
                applyFullscreen();
                return;
            }
            if (t.startsWith("axon://")) {
                // axon://connect?host=...&port=...&token=...
                Uri u = Uri.parse(t);
                String host = u.getQueryParameter("host");
                String port = u.getQueryParameter("port");
                String token = u.getQueryParameter("token");
                if (host != null && port != null) {
                    StringBuilder url = new StringBuilder("http://").append(host).append(':').append(port).append('/');
                    if (token != null) url.append("?token=").append(Uri.encode(token));
                    web.loadUrl(url.toString());
                    applyFullscreen();
                    return;
                }
            }
            // 裸 IP:port 形式
            if (t.matches("^[\\d.]+:\\d+$")) {
                web.loadUrl("http://" + t + "/");
                applyFullscreen();
                return;
            }
        } catch (Exception ignore) {
        }
        Toast.makeText(this, "没认出这个二维码", Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQ_CAMERA_PERM) {
            boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            if (granted && scanAfterPermission) {
                startScan();
            } else if (!granted) {
                Toast.makeText(this, "需要相机权限才能扫码", Toast.LENGTH_SHORT).show();
            }
            scanAfterPermission = false;
        }
    }

    private void startScan() {
        try {
            startActivityForResult(new Intent(this, ScanActivity.class), REQ_SCAN);
        } catch (Exception e) {
            Toast.makeText(this, "无法启动扫一扫", Toast.LENGTH_SHORT).show();
        }
    }

    public class Bridge {

        /** Android.discover() 返回 [{"host","port","token","name"}]。 */
        @JavascriptInterface
        public String discover() {
            DatagramSocket sock = null;
            Map<String, JSONObject> found = new LinkedHashMap<>();
            try {
                sock = new DatagramSocket();
                sock.setBroadcast(true);
                sock.setSoTimeout(250);
                byte[] req = "AXON:DISCOVER".getBytes("UTF-8");

                List<InetAddress> targets = new ArrayList<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                try {
                    Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
                    while (ifs.hasMoreElements()) {
                        NetworkInterface ni = ifs.nextElement();
                        if (!ni.isUp() || ni.isLoopback()) continue;
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            InetAddress b = ia.getBroadcast();
                            if (b != null) {
                                boolean dup = false;
                                for (InetAddress t : targets) {
                                    if (t.equals(b)) { dup = true; break; }
                                }
                                if (!dup) targets.add(b);
                            }
                        }
                    }
                } catch (Exception ignore) {
                }

                for (InetAddress t : targets) {
                    try {
                        sock.send(new DatagramPacket(req, req.length, t, DISCOVER_PORT));
                    } catch (Exception ignore) {
                    }
                }

                long deadline = System.currentTimeMillis() + DISCOVER_TIMEOUT_MS;
                byte[] buf = new byte[1024];
                while (System.currentTimeMillis() < deadline) {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    try {
                        sock.receive(p);
                    } catch (java.net.SocketTimeoutException e) {
                        continue;
                    } catch (Exception e) {
                        break;
                    }
                    String host = p.getAddress().getHostAddress();
                    String raw = new String(p.getData(), 0, p.getLength(), "UTF-8").trim();
                    try {
                        JSONObject o = new JSONObject(raw);
                        JSONObject item = new JSONObject();
                        item.put("host", host);
                        item.put("port", o.getInt("port"));
                        item.put("token", o.getString("token"));
                        item.put("name", o.getString("name"));
                        found.put(host, item);
                    } catch (Exception ignore) {
                    }
                }
            } catch (Exception e) {
                return "[]";
            } finally {
                if (sock != null) sock.close();
            }
            StringBuilder sb = new StringBuilder("[");
            boolean first = true;
            for (JSONObject o : found.values()) {
                if (!first) sb.append(',');
                sb.append(o.toString());
                first = false;
            }
            return sb.append(']').toString();
        }

        @JavascriptInterface
        public void saveLast(String addr) {
            prefs().edit().putString("last", addr).apply();
        }

        @JavascriptInterface
        public String getLast() {
            return prefs().getString("last", "");
        }

        /** 返回构建版本号，启动页显示出来，避免装了旧包还不知道。 */
        @JavascriptInterface
        public String getVersion() {
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pi.versionName + " (" + pi.versionCode + ")";
            } catch (Exception e) {
                return "unknown";
            }
        }

        @JavascriptInterface
        public void toast(String msg) {
            final String text = msg;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show();
                }
            });
        }

        /** 加载二级触控页。 */
        @JavascriptInterface
        public void openUrl(String url) {
            final String target = url;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (getPreferLandscape()) {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                    }
                    web.loadUrl(target);
                    applyFullscreen();
                }
            });
        }

        /** 回到一级页。 */
        @JavascriptInterface
        public void goHome() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    if (web != null && web.canGoBack()) {
                        web.goBack();
                    } else {
                        web.loadUrl("file:///android_asset/home.html");
                    }
                    applyFullscreen();
                }
            });
        }

        /** 启动扫码。 */
        @JavascriptInterface
        public void scan() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (checkSelfPermission("android.permission.CAMERA")
                            != PackageManager.PERMISSION_GRANTED) {
                        scanAfterPermission = true;
                        requestPermissions(new String[]{"android.permission.CAMERA"}, REQ_CAMERA_PERM);
                    } else {
                        startScan();
                    }
                }
            });
        }

        /** 外观：black / blue / system。 */
        @JavascriptInterface
        public String getTheme() {
            return prefs().getString("appearance", "blue");
        }

        @JavascriptInterface
        public void setTheme(String theme) {
            if (theme == null) return;
            if (!theme.equals("black") && !theme.equals("blue") && !theme.equals("system")) return;
            prefs().edit().putString("appearance", theme).apply();
        }

        @JavascriptInterface
        public boolean getSystemDark() {
            return isSystemDark();
        }

        /** 反馈走系统分享，不读取已装应用。 */
        @JavascriptInterface
        public void shareFeedback(final String text) {
            final String body = (text == null || text.trim().isEmpty())
                    ? "Junlira 触控板 反馈（" + getVersion() + "）"
                    : text;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    send.putExtra(Intent.EXTRA_SUBJECT, "Junlira 触控板反馈");
                    send.putExtra(Intent.EXTRA_TEXT, body);
                    try {
                        startActivity(Intent.createChooser(send, "分享反馈到"));
                    } catch (Exception e) {
                        Toast.makeText(MainActivity.this, "没有可用的分享应用", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("axon", text == null ? "" : text));
                    Toast.makeText(MainActivity.this, "已复制", Toast.LENGTH_SHORT).show();
                }
            });
        }

        /** 诊断信息：只含版本/机型/系统/最后连接。 */
        @JavascriptInterface
        public String getDiagnostics() {
            String last = prefs().getString("last", "未连接");
            return "Axon 触控板 " + getVersion()
                    + "\n机型: " + Build.MANUFACTURER + " " + Build.MODEL
                    + "\n系统: Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")"
                    + "\n电脑: " + last;
        }

        /** 系统语音识别，结果通过 window.__onVoice 回传网页。 */
        @JavascriptInterface
        public void startVoice() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                            RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
                    intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "说完自动发送到电脑");
                    try {
                        startActivityForResult(intent, REQ_VOICE);
                    } catch (ActivityNotFoundException e) {
                        web.evaluateJavascript("window.__noVoice && window.__noVoice()", null);
                    }
                }
            });
        }

        /** 双击返回间隔（毫秒）。 */
        @JavascriptInterface
        public long getBackMs() {
            return prefs().getLong("backMs", 2000);
        }

        @JavascriptInterface
        public void setBackMs(long ms) {
            if (ms < 1000) ms = 1000;
            if (ms > 5000) ms = 5000;
            prefs().edit().putLong("backMs", ms).apply();
            backConfirmMs = ms;
        }

        /** 默认横屏。 */
        @JavascriptInterface
        public boolean getPreferLandscape() {
            return prefs().getBoolean("landscape", false);
        }

        @JavascriptInterface
        public void setPreferLandscape(boolean v) {
            prefs().edit().putBoolean("landscape", v).apply();
        }

        /** 横屏/竖屏切换。 */
        @JavascriptInterface
        public void toggleOrientation() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    boolean landscape = getResources().getConfiguration().orientation
                            == Configuration.ORIENTATION_LANDSCAPE;
                    setRequestedOrientation(landscape
                            ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                            : ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                }
            });
        }
    }
}
