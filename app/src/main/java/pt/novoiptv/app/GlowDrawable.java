package pt.novoiptv.app;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Outline;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

import java.util.ArrayList;
import java.util.List;

/** Vertical gradient with soft elliptical glows, as in the home screen of the Windows and TV apps. */
final class GlowDrawable extends Drawable {
    private static final class Glow {
        final float centerX;
        final float centerY;
        final float radiusX;
        final float radiusY;
        final int color;
        Shader shader;

        Glow(float centerX, float centerY, float radiusX, float radiusY, int color) {
            this.centerX = centerX;
            this.centerY = centerY;
            this.radiusX = radiusX;
            this.radiusY = radiusY;
            this.color = color;
        }
    }

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
    private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF area = new RectF();
    private final List<Glow> glows = new ArrayList<>();
    private final int top;
    private final int bottom;
    private final float radius;
    private Shader base;

    GlowDrawable(int top, int bottom, float radius) {
        this.top = top;
        this.bottom = bottom;
        this.radius = radius;
        border.setStyle(Paint.Style.STROKE);
    }

    /** Position and size are fractions of the width and height. */
    GlowDrawable glow(float centerX, float centerY, float radiusX, float radiusY, int color) {
        glows.add(new Glow(centerX, centerY, radiusX, radiusY, color));
        return this;
    }

    GlowDrawable border(int color, float width) {
        border.setColor(color);
        border.setStrokeWidth(width);
        invalidateSelf();
        return this;
    }

    float radius() { return radius; }

    static int mix(int first, float share, int second) {
        return Color.rgb(Math.round(Color.red(first) * share + Color.red(second) * (1 - share)),
                Math.round(Color.green(first) * share + Color.green(second) * (1 - share)),
                Math.round(Color.blue(first) * share + Color.blue(second) * (1 - share)));
    }

    @Override protected void onBoundsChange(Rect bounds) {
        area.set(bounds);
        if (bounds.isEmpty()) return;
        base = new LinearGradient(0, area.top, 0, area.bottom, top, bottom, Shader.TileMode.CLAMP);
        for (Glow glow : glows) {
            glow.shader = new RadialGradient(0, 0, 1, glow.color, glow.color & 0x00FFFFFF,
                    Shader.TileMode.CLAMP);
            Matrix matrix = new Matrix();
            matrix.setScale(area.width() * glow.radiusX, area.height() * glow.radiusY);
            matrix.postTranslate(area.left + area.width() * glow.centerX,
                    area.top + area.height() * glow.centerY);
            glow.shader.setLocalMatrix(matrix);
        }
    }

    @Override public void draw(Canvas canvas) {
        if (area.isEmpty()) return;
        fill.setShader(base);
        canvas.drawRoundRect(area, radius, radius, fill);
        for (Glow glow : glows) {
            fill.setShader(glow.shader);
            canvas.drawRoundRect(area, radius, radius, fill);
        }
        float width = border.getStrokeWidth();
        if (width <= 0) return;
        float inset = width / 2;
        canvas.drawRoundRect(area.left + inset, area.top + inset, area.right - inset,
                area.bottom - inset, radius - inset, radius - inset, border);
    }

    @Override public void getOutline(Outline outline) {
        outline.setRoundRect(getBounds(), radius);
    }

    @Override public void setAlpha(int alpha) { }

    @Override public void setColorFilter(ColorFilter filter) { }

    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
