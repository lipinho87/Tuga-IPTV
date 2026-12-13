package pt.novoiptv.app;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

public class PlayerActivity extends Activity {
    public static final String EXTRA_CHANNEL_NAME = "channel_name";
    public static final String EXTRA_STREAM_URL = "stream_url";
    public static final String EXTRA_STREAM_HEADERS = "stream_headers";

    private ExoPlayer player;
    private PlayerView playerView;
    private View controlsOverlay;
    private TextView playPause;
    private boolean controlsVisible = true;
    private boolean fullscreen = true;
    private float uiScale = 1f;
    private String channelName;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        uiScale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        channelName = getIntent().getStringExtra(EXTRA_CHANNEL_NAME);
        if (channelName == null) channelName = "Canal";
        buildPlayer();
    }

    private void buildPlayer() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        playerView = new PlayerView(this);
        playerView.setUseController(false);
        playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        FrameLayout.LayoutParams videoParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        root.addView(playerView, videoParams);

        Map<String, String> requestHeaders = new HashMap<>();
        try {
            JSONObject json = new JSONObject(getIntent().getStringExtra(EXTRA_STREAM_HEADERS));
            Iterator<String> keys = json.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                requestHeaders.put(key, json.optString(key));
            }
        } catch (Exception ignored) { }
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true);
        if (!requestHeaders.isEmpty()) httpFactory.setDefaultRequestProperties(requestHeaders);
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(this)
                .setDataSourceFactory(httpFactory);
        player = new ExoPlayer.Builder(this).setMediaSourceFactory(mediaSourceFactory).build();
        playerView.setPlayer(player);

        String streamUrl = getIntent().getStringExtra(EXTRA_STREAM_URL);
        if (streamUrl != null && !streamUrl.trim().isEmpty()) {
            player.setMediaItem(MediaItem.fromUri(Uri.parse(streamUrl)));
            player.prepare();
            player.play();
        } else {
            TextView waiting = label("Sem transmissão ligada\n\nAdiciona uma lista IPTV para reproduzir canais.",
                    17, Color.WHITE, true);
            waiting.setGravity(Gravity.CENTER);
            FrameLayout.LayoutParams waitingParams = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
            root.addView(waiting, waitingParams);
        }

        controlsOverlay = buildOverlay();
        root.addView(controlsOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.setOnClickListener(v -> toggleControls());
        setContentView(root);
    }

    private View buildOverlay() {
        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setPadding(dp(18), dp(12), dp(18), dp(10));
        overlay.setBackground(new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0x99000000, 0x00000000, 0x00000000, 0xCC000000}));

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = control("‹", 28, false);
        back.setOnClickListener(v -> finish());
        top.addView(back, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView spacer = new TextView(this);
        top.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1));
        String[] icons = {"▤", "♥", "▣", "⌕", "□"};
        String[] titles = {"Programação", "Favoritos", "Bloquear", "Pesquisar", "Ecrã inteiro"};
        for (int i = 0; i < icons.length; i++) {
            TextView action = control(icons[i], 20, false);
            String actionTitle = titles[i];
            action.setContentDescription(actionTitle);
            if ("Ecrã inteiro".equals(actionTitle)) {
                action.setOnClickListener(v -> toggleFullscreen());
            } else {
                action.setOnClickListener(v -> showMessage(actionTitle,
                        "Esta opção será ligada numa próxima etapa."));
            }
            LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(dp(38), dp(42));
            actionParams.leftMargin = dp(6);
            top.addView(action, actionParams);
        }
        overlay.addView(top, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44)));

        FrameLayout center = new FrameLayout(this);
        LinearLayout.LayoutParams centerParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        overlay.addView(center, centerParams);

        LinearLayout playback = new LinearLayout(this);
        playback.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams playbackParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        center.addView(playback, playbackParams);
        TextView previous = control("|◀", 22, true);
        previous.setOnClickListener(v -> showMessage("Canal anterior", "Ainda não há outros canais carregados."));
        playback.addView(previous, new LinearLayout.LayoutParams(dp(56), dp(56)));
        playPause = control(player.getMediaItemCount() > 0 ? "Ⅱ" : "▶", 26, true);
        playPause.setOnClickListener(v -> togglePlayback());
        LinearLayout.LayoutParams playParams = new LinearLayout.LayoutParams(dp(62), dp(62));
        playParams.leftMargin = dp(48);
        playParams.rightMargin = dp(48);
        playback.addView(playPause, playParams);
        TextView next = control("▶|", 22, true);
        next.setOnClickListener(v -> showMessage("Canal seguinte", "Ainda não há outros canais carregados."));
        playback.addView(next, new LinearLayout.LayoutParams(dp(56), dp(56)));

        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        TextView channel = label("1   " + channelName, 19, Color.WHITE, true);
        bottom.addView(channel);
        bottom.addView(label("Sem informação de programação", 12, Color.WHITE, false));
        LinearLayout.LayoutParams timelineParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(3));
        timelineParams.topMargin = dp(12);
        timelineParams.bottomMargin = dp(6);
        View timeline = new View(this);
        timeline.setBackgroundColor(Color.WHITE);
        bottom.addView(timeline, timelineParams);
        LinearLayout status = new LinearLayout(this);
        status.setGravity(Gravity.CENTER_VERTICAL);
        TextView live = label("● LIVE", 12, Color.rgb(238, 72, 72), true);
        status.addView(live);
        TextView resolution = label("  ·  Qualidade indisponível", 11, Color.WHITE, false);
        status.addView(resolution);
        bottom.addView(status);
        overlay.addView(bottom);
        return overlay;
    }

    private TextView control(String text, int size, boolean circular) {
        TextView control = label(text, size, Color.WHITE, true);
        control.setGravity(Gravity.CENTER);
        control.setFocusable(true);
        control.setClickable(true);
        if (circular) control.setBackground(rounded(0x66000000, dp(40)));
        return control;
    }

    private void togglePlayback() {
        if (player.getMediaItemCount() == 0) {
            showMessage("Player pronto", "A interface está pronta. A reprodução começa quando adicionarmos uma lista com o endereço do canal.");
            return;
        }
        if (player.isPlaying()) {
            player.pause();
            playPause.setText("▶");
        } else {
            player.play();
            playPause.setText("Ⅱ");
        }
    }

    private void toggleControls() {
        controlsVisible = !controlsVisible;
        controlsOverlay.setVisibility(controlsVisible ? View.VISIBLE : View.GONE);
    }

    private void toggleFullscreen() {
        fullscreen = !fullscreen;
        WindowManager.LayoutParams params = getWindow().getAttributes();
        if (fullscreen) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
        getWindow().setAttributes(params);
    }

    private void showMessage(String title, String message) {
        new android.app.AlertDialog.Builder(this).setTitle(title).setMessage(message)
                .setPositiveButton("OK", (dialog, which) -> dialog.dismiss()).show();
    }

    private TextView label(String value, int sizeSp, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(color);
        text.setTextSize(sizeSp * uiScale);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    private GradientDrawable rounded(int color, int radiusPx) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(radiusPx);
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * uiScale * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
