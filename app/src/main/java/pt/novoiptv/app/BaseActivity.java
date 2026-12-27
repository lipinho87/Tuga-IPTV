package pt.novoiptv.app;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.view.KeyEvent;
import android.view.View;

/**
 * Keeps the phone's larger text and display sizes from cutting the screens, which have fixed
 * heights and already scale themselves to the height of the display. On a TV it makes them fill
 * the screen and work with the remote.
 */
abstract class BaseActivity extends Activity {
    /** Height in dp of a common phone lying on its side, which every screen fits. */
    private static final int MIN_HEIGHT_DP = 392;
    /** Height in dp for which the screens were drawn; TVs report 540, which leaves them small. */
    private static final int TV_HEIGHT_DP = 480;

    protected boolean tv;
    private boolean remoteUsed;
    private View startView;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        tv = TvFocus.isTv(base);
        Configuration current = base.getResources().getConfiguration();
        DisplayMetrics metrics = base.getResources().getDisplayMetrics();
        int maxDensity = Math.min(metrics.widthPixels, metrics.heightPixels)
                * DisplayMetrics.DENSITY_DEFAULT / (tv ? TV_HEIGHT_DP : MIN_HEIGHT_DP);
        Configuration fitted = new Configuration();
        fitted.fontScale = Math.min(1f, current.fontScale);
        if (maxDensity > 0 && (tv || metrics.densityDpi > maxDensity)) fitted.densityDpi = maxDensity;
        applyOverrideConfiguration(fitted);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TvFocus.attach(getWindow().getDecorView());
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        remoteUsed = true;
        return super.dispatchKeyEvent(event);
    }

    /**
     * Chooses where the remote starts, unless the viewer has already moved. Waits for the window,
     * because only then does the system tell a remote from a finger.
     */
    protected void startFocus(View view) {
        boolean waiting = startView != null;
        startView = view;
        if (waiting) return;
        getWindow().getDecorView().post(() -> {
            if (tv && !remoteUsed) TvFocus.request(startView);
            startView = null;
        });
    }

    /** Goes back inside this screen. False if there is nowhere to go, which closes it. */
    protected boolean goBack() { return false; }

    /** Screens that override goBack() call this in onCreate(). */
    protected void handleBack() {
        if (Build.VERSION.SDK_INT < 33) return;
        // From Android 16 on, onBackPressed() is no longer called.
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> {
                    if (goBack()) return;
                    if (isTaskRoot()) moveTaskToBack(true);
                    else finish();
                });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (!goBack()) super.onBackPressed();
    }
}
