package pt.novoiptv.app;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.util.DisplayMetrics;

/**
 * Keeps the phone's larger text and display sizes from cutting the screens, which have fixed
 * heights and already scale themselves to the height of the display.
 */
abstract class BaseActivity extends Activity {
    /** Height in dp of a common phone lying on its side, which every screen fits. */
    private static final int MIN_HEIGHT_DP = 392;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        Configuration current = base.getResources().getConfiguration();
        DisplayMetrics metrics = base.getResources().getDisplayMetrics();
        int maxDensity = Math.min(metrics.widthPixels, metrics.heightPixels)
                * DisplayMetrics.DENSITY_DEFAULT / MIN_HEIGHT_DP;
        Configuration fitted = new Configuration();
        fitted.fontScale = Math.min(1f, current.fontScale);
        if (maxDensity > 0 && metrics.densityDpi > maxDensity) fitted.densityDpi = maxDensity;
        applyOverrideConfiguration(fitted);
    }
}
