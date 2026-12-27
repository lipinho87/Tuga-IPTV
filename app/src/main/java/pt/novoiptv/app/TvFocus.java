package pt.novoiptv.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.EditText;
import android.widget.ScrollView;

import java.util.ArrayList;
import java.util.List;

/** What the screens need to be used with a TV remote instead of a finger. */
final class TvFocus {
    private static final int RING = Color.rgb(244, 171, 63);
    /** Before Android 8 a view with a click listener is not reachable with the remote by itself. */
    private static final boolean CLICKABLE_IS_FOCUSABLE = Build.VERSION.SDK_INT >= 26;

    private TvFocus() { }

    static boolean isTv(Context context) {
        UiModeManager modes = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
        return modes != null && modes.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION
                || context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }

    /** Draws a gold ring, as on the LG and Samsung apps, around the focused view of this window. */
    static void attach(View root) {
        root.getViewTreeObserver().addOnGlobalFocusChangeListener(
                new android.view.ViewTreeObserver.OnGlobalFocusChangeListener() {
            private View ringed;

            @Override public void onGlobalFocusChanged(View oldFocus, View newFocus) {
                if (ringed != null) ringed.setForeground(null);
                ringed = null;
                if (newFocus == null || newFocus.isInTouchMode() || newFocus.getForeground() != null
                        || newFocus instanceof AbsListView || fillsWindow(newFocus)) return;
                if (CLICKABLE_IS_FOCUSABLE) newFocus.setDefaultFocusHighlightEnabled(false);
                ringed = newFocus;
                if (newFocus.isLaidOut() && !newFocus.isLayoutRequested()) {
                    newFocus.setForeground(ring(newFocus));
                    return;
                }
                // The ring takes its size from the view, which does not have one yet.
                newFocus.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
                    @Override public void onLayoutChange(View view, int left, int top, int right,
                            int bottom, int oldLeft, int oldTop, int oldRight, int oldBottom) {
                        view.removeOnLayoutChangeListener(this);
                        view.post(() -> {
                            if (ringed == view && !fillsWindow(view)) view.setForeground(ring(view));
                        });
                    }
                });
            }
        });
        if (!CLICKABLE_IS_FOCUSABLE) {
            root.getViewTreeObserver().addOnGlobalLayoutListener(() -> makeFocusable(root));
        }
    }

    /**
     * Redraws rows that may contain the focused view. Without this the focus would jump to the
     * first button of the screen each time a list is drawn again.
     */
    static void keep(ViewGroup rows, Runnable render) {
        View focused = rows.findFocus();
        if (focused == null || focused == rows) {
            render.run();
            return;
        }
        List<Integer> path = new ArrayList<>();
        for (View view = focused; view != rows; view = (View) view.getParent()) {
            path.add(0, ((ViewGroup) view.getParent()).indexOfChild(view));
        }
        render.run();
        if (!CLICKABLE_IS_FOCUSABLE) makeFocusable(rows);
        View target = rows;
        for (int index : path) {
            if (!(target instanceof ViewGroup) || ((ViewGroup) target).getChildCount() == 0) break;
            ViewGroup group = (ViewGroup) target;
            target = group.getChildAt(Math.min(index, group.getChildCount() - 1));
        }
        focusFirst(target);
        if (rows.findFocus() == null) focusFirst(rows);
    }

    /** Up and down leave a text box at once; by default they first move the cursor inside it. */
    static void leaveWithArrows(EditText field) {
        field.setOnKeyListener((view, code, event) -> {
            if (code != KeyEvent.KEYCODE_DPAD_UP && code != KeyEvent.KEYCODE_DPAD_DOWN) return false;
            View next = view.focusSearch(code == KeyEvent.KEYCODE_DPAD_UP
                    ? View.FOCUS_UP : View.FOCUS_DOWN);
            if (next == null || next == view) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN) next.requestFocus();
            return true;
        });
    }

    /** Moves the focus to this view, or to the first one inside it. Does nothing under a finger. */
    static void request(View view) {
        if (view == null || view.isInTouchMode()) return;
        if (!CLICKABLE_IS_FOCUSABLE) makeFocusable(view);
        focusFirst(view);
    }

    /** Skips lists without rows; a list just drawn would otherwise keep the focus to itself. */
    private static void focusFirst(View view) {
        for (View candidate : view.getFocusables(View.FOCUS_DOWN)) {
            if (!(candidate instanceof ScrollView) && candidate.requestFocus()) return;
        }
    }

    private static void makeFocusable(View view) {
        if (view.isClickable() && !view.isFocusable()) view.setFocusable(true);
        if (!(view instanceof ViewGroup)) return;
        ViewGroup group = (ViewGroup) view;
        for (int i = 0; i < group.getChildCount(); i++) makeFocusable(group.getChildAt(i));
    }

    private static boolean fillsWindow(View view) {
        View root = view.getRootView();
        return view.getWidth() > 0 && view.getWidth() >= root.getWidth()
                && view.getHeight() >= root.getHeight();
    }

    private static Drawable ring(View view) {
        float density = view.getResources().getDisplayMetrics().density;
        Drawable background = view.getBackground();
        float radius = 5 * density;
        if (background instanceof GlowDrawable) {
            radius = ((GlowDrawable) background).radius();
        } else if (background instanceof GradientDrawable && Build.VERSION.SDK_INT >= 24) {
            radius = ((GradientDrawable) background).getCornerRadius();
        }
        GradientDrawable ring = new GradientDrawable();
        ring.setColor(Color.TRANSPARENT);
        ring.setCornerRadius(radius);
        ring.setStroke(Math.round(2.5f * density), RING);
        return ring;
    }
}
