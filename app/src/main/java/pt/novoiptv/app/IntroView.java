package pt.novoiptv.app;

import android.animation.ObjectAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.util.Property;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Opening screen: the logo on black, lit in red, yellow and green, while the app gets ready. */
final class IntroView extends FrameLayout {
    /** How long the whole animation takes. */
    static final int DURATION_MS = 5_000;

    private static final int BACKGROUND = Color.rgb(6, 6, 7);
    private static final int RED = Color.rgb(240, 51, 61);
    private static final int YELLOW = Color.rgb(255, 201, 40);
    private static final int GREEN = Color.rgb(18, 176, 102);

    private final int screenHeight;
    private final View redGlow;
    private final View greenGlow;
    private final View yellowGlow;
    private final View tile;
    private final View name;
    private final View tagline;
    private final View progress;
    private final View status;
    private final ClipDrawable progressFill;
    private boolean started;

    IntroView(Context context) {
        super(context);
        screenHeight = Math.min(getResources().getDisplayMetrics().heightPixels,
                getResources().getDisplayMetrics().widthPixels);
        setBackgroundColor(BACKGROUND);

        redGlow = addGlow(0.34f, 0.36f, 0.34f, 0.78f, Color.argb(192, 216, 31, 45));
        greenGlow = addGlow(0.66f, 0.36f, 0.34f, 0.78f, Color.argb(176, 10, 157, 87));
        yellowGlow = addGlow(0.5f, 0.3f, 0.15f, 0.46f, Color.argb(160, 255, 201, 40));

        LinearLayout content = new LinearLayout(context);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER);

        ImageView mark = new ImageView(context);
        mark.setImageResource(R.drawable.tuga_iptv_mark);
        mark.setContentDescription("Logótipo TugaIPTV");
        int padding = share(7.5f);
        mark.setPadding(padding, padding, padding, padding);
        GradientDrawable square = new GradientDrawable();
        square.setColor(Color.BLACK);
        square.setCornerRadius(share(8));
        mark.setBackground(square);
        tile = mark;
        content.addView(tile, new LinearLayout.LayoutParams(share(41), share(41)));

        SpannableString brand = new SpannableString("Tuga IPTV");
        // Same colours as the logo on the home screen.
        brand.setSpan(new ForegroundColorSpan(Color.rgb(255, 75, 85)), 0, 4,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        brand.setSpan(new ForegroundColorSpan(Color.rgb(52, 229, 173)), 5, 9,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        name = addText(content, brand, "fonts/plus-jakarta-sans-800.ttf", 14, Color.WHITE, 3);
        ((TextView) name).setLetterSpacing(-0.02f);
        tagline = addText(content, AppLanguage.text(context, "Televisão ao vivo, filmes e séries"),
                "fonts/plus-jakarta-sans-500.ttf", 5.8f, Color.rgb(210, 210, 215), 0.5f);

        GradientDrawable track = new GradientDrawable();
        track.setColor(Color.argb(36, 255, 255, 255));
        track.setCornerRadius(share(0.6f));
        GradientDrawable flag = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{RED, YELLOW, GREEN});
        flag.setCornerRadius(share(0.6f));
        progressFill = new ClipDrawable(flag, Gravity.LEFT, ClipDrawable.HORIZONTAL);
        progress = new View(context);
        progress.setBackground(new LayerDrawable(
                new Drawable[]{track, progressFill}));
        LinearLayout.LayoutParams progressParams =
                new LinearLayout.LayoutParams(share(68), share(1.2f));
        progressParams.topMargin = share(2.8f);
        content.addView(progress, progressParams);

        status = addText(content, AppLanguage.text(context, "A preparar o dispositivo"),
                "fonts/plus-jakarta-sans-500.ttf", 4.6f, Color.rgb(165, 165, 173), 2.4f);

        addView(content, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    @Override protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (started) return;
        started = true;
        float side = getResources().getDisplayMetrics().widthPixels * 0.4f;
        enter(redGlow, 0, 1_800).translationX(-side, 0);
        enter(greenGlow, 0, 1_800).translationX(side, 0);
        enter(yellowGlow, 800, 1_400);
        enter(tile, 500, 1_000).scale(0.8f);
        enter(name, 1_100, 900).translationY(share(5), 0);
        enter(tagline, 1_500, 700).translationY(share(5), 0);
        enter(progress, 1_900, 600);
        enter(status, 2_000, 600);

        ObjectAnimator fill = ObjectAnimator.ofInt(progressFill, "level", 0, 4_800, 5_500, 10_000);
        fill.setStartDelay(2_000);
        fill.setDuration(DURATION_MS - 2_000);
        fill.start();
    }

    private View addGlow(float centerX, float centerY, float radiusX, float radiusY, int color) {
        View glow = new View(getContext());
        glow.setBackground(new GlowDrawable(Color.TRANSPARENT, Color.TRANSPARENT, 0)
                .glow(centerX, centerY, radiusX, radiusY, color));
        addView(glow, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        return glow;
    }

    private TextView addText(LinearLayout parent, CharSequence value, String font, float size,
                             int color, float topMargin) {
        TextView text = new TextView(getContext());
        text.setText(value);
        text.setTextColor(color);
        text.setTextSize(TypedValue.COMPLEX_UNIT_PX, screenHeight * size / 100);
        text.setTypeface(Typeface.createFromAsset(getContext().getAssets(), font));
        text.setIncludeFontPadding(false);
        text.setSingleLine(true);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.topMargin = share(topMargin);
        parent.addView(text, params);
        return text;
    }

    /** Percentage of the screen height, so the intro looks the same on phones and televisions. */
    private int share(float percent) {
        return Math.round(screenHeight * percent / 100);
    }

    private static Entrance enter(View view, int delay, int duration) {
        return new Entrance(view, delay, duration);
    }

    /** Fades a view in after a delay, optionally moving or growing it into place. */
    private static final class Entrance {
        private final View view;
        private final int delay;
        private final int duration;

        Entrance(View view, int delay, int duration) {
            this.view = view;
            this.delay = delay;
            this.duration = duration;
            animate(View.ALPHA, 0, 1);
        }

        Entrance translationX(float from, float to) { return animate(View.TRANSLATION_X, from, to); }

        Entrance translationY(float from, float to) { return animate(View.TRANSLATION_Y, from, to); }

        Entrance scale(float from) {
            return animate(View.SCALE_X, from, 1).animate(View.SCALE_Y, from, 1);
        }

        private Entrance animate(Property<View, Float> property, float from, float to) {
            // The animation only applies its first value once the delay is over.
            property.set(view, from);
            ObjectAnimator animator = ObjectAnimator.ofFloat(view, property, from, to);
            animator.setStartDelay(delay);
            animator.setDuration(duration);
            animator.setInterpolator(new DecelerateInterpolator(1.6f));
            animator.start();
            return this;
        }
    }
}
