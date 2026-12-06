package com.axon.touchpad;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 极简扫码页：Camera1 预览 + zxing 实时解码，扫到即返回结果。
 * 只做一件事，不依赖第三方扫码 Activity。
 */
public class ScanActivity extends Activity implements SurfaceHolder.Callback, Camera.PreviewCallback {

    private SurfaceView surface;
    private Camera camera;
    private MultiFormatReader reader;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private volatile boolean busy = false;
    private volatile boolean done = false;
    private int previewW = 0;
    private int previewH = 0;
    private SurfaceHolder savedHolder = null;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (checkSelfPermission("android.permission.CAMERA") != PackageManager.PERMISSION_GRANTED) {
            setResult(RESULT_CANCELED);
            finish();
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.BLACK);

        reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, java.util.Arrays.asList(
                com.google.zxing.BarcodeFormat.QR_CODE,
                com.google.zxing.BarcodeFormat.CODE_128,
                com.google.zxing.BarcodeFormat.CODE_39,
                com.google.zxing.BarcodeFormat.EAN_13));
        reader.setHints(hints);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        surface = new SurfaceView(this);
        surface.getHolder().addCallback(this);
        root.addView(surface, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        TextView tip = new TextView(this);
        tip.setText("把电脑上的二维码放进框内");
        tip.setTextColor(Color.WHITE);
        tip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        tip.setGravity(Gravity.CENTER);
        tip.setShadowLayer(6f, 0, 1, Color.BLACK);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.BOTTOM;
        lp.bottomMargin = dp(90);
        root.addView(tip, lp);

        TextView close = new TextView(this);
        close.setText("✕");
        close.setTextColor(Color.WHITE);
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        close.setGravity(Gravity.CENTER);
        close.setBackgroundColor(0x66000000);
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(dp(48), dp(48));
        clp.gravity = Gravity.TOP | Gravity.END;
        clp.topMargin = dp(36);
        clp.rightMargin = dp(16);
        close.setOnClickListener(new android.view.View.OnClickListener() {
            @Override
            public void onClick(android.view.View v) {
                setResult(RESULT_CANCELED);
                finish();
            }
        });
        root.addView(close, clp);

        setContentView(root);
        hideSystemUi();
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density);
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                        | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        savedHolder = holder;
        openCamera(holder);
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int w, int h) {
        if (camera != null) {
            try {
                Camera.Parameters p = camera.getParameters();
                p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                camera.setParameters(p);
            } catch (Exception ignore) {
            }
        }
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        closeCamera();
    }

    private void openCamera(SurfaceHolder holder) {
        try {
            camera = Camera.open();
            if (camera == null) return;
            Camera.Parameters p = camera.getParameters();
            // 选一个接近 720p 的预览尺寸
            int bestW = 0, bestH = 0;
            for (Camera.Size s : p.getSupportedPreviewSizes()) {
                if (s.width <= 1280 && s.width * s.height > bestW * bestH) {
                    bestW = s.width;
                    bestH = s.height;
                }
            }
            if (bestW == 0) {
                Camera.Size s = p.getSupportedPreviewSizes().get(0);
                bestW = s.width;
                bestH = s.height;
            }
            p.setPreviewSize(bestW, bestH);
            previewW = bestW;
            previewH = bestH;
            camera.setParameters(p);
            camera.setDisplayOrientation(90);
            camera.setPreviewDisplay(holder);
            int size = previewW * previewH * 3 / 2;
            for (int i = 0; i < 3; i++) {
                camera.addCallbackBuffer(new byte[size]);
            }
            camera.setPreviewCallbackWithBuffer(this);
            camera.startPreview();
        } catch (Exception e) {
            toast("相机打开失败");
            finish();
        }
    }

    private void closeCamera() {
        if (camera != null) {
            try {
                camera.setPreviewCallbackWithBuffer(null);
                camera.stopPreview();
                camera.release();
            } catch (Exception ignore) {
            }
            camera = null;
        }
    }

    @Override
    public void onPreviewFrame(final byte[] data, Camera cam) {
        if (done || busy || data == null) {
            if (cam != null && !done) cam.addCallbackBuffer(data);
            return;
        }
        busy = true;
        final int w = previewW, h = previewH;
        pool.execute(new Runnable() {
            @Override
            public void run() {
                String text = null;
                try {
                    PlanarYUVLuminanceSource src = new PlanarYUVLuminanceSource(data, w, h, 0, 0, w, h, false);
                    BinaryBitmap bmp = new BinaryBitmap(new HybridBinarizer(src));
                    Result r = reader.decodeWithState(bmp);
                    if (r != null) text = r.getText();
                    reader.reset();
                } catch (Exception ignore) {
                    // 没解出来是常态，继续下一帧
                }
                if (text != null && !done) {
                    done = true;
                    final String out = text;
                    ui.post(new Runnable() {
                        @Override
                        public void run() {
                            setResult(RESULT_OK, new android.content.Intent().putExtra("data", out));
                            finish();
                        }
                    });
                }
                busy = false;
                if (cam != null && !done) cam.addCallbackBuffer(data);
            }
        });
    }

    private void toast(final String msg) {
        ui.post(new Runnable() {
            @Override
            public void run() {
                android.widget.Toast.makeText(ScanActivity.this, msg, android.widget.Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        closeCamera();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (camera == null && savedHolder != null && !done) {
            openCamera(savedHolder);
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        closeCamera();
        pool.shutdownNow();
    }
}
