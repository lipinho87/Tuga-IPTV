package pt.novoiptv.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.media.AudioManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.ListView;
import android.widget.BaseAdapter;
import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.media3.common.MediaItem;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Iterator;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class PlayerActivity extends BaseActivity {
    public static final String EXTRA_CHANNEL_NAME = "channel_name";
    public static final String EXTRA_STREAM_URL = "stream_url";
    public static final String EXTRA_STREAM_HEADERS = "stream_headers";
    public static final String EXTRA_EPISODE_CODE = "episode_code";
    public static final String EXTRA_EPISODE_TITLE = "episode_title";
    public static final String EXTRA_MEDIA_KIND = "media_kind";
    static final String EXTRA_CATCHUP_PREFIX = "catchup_prefix";
    static final String EXTRA_CATCHUP_STREAM_ID = "catchup_stream_id";
    static final String EXTRA_CATCHUP_TIME_ZONE = "catchup_time_zone";
    static final String EXTRA_CATCHUP_START = "catchup_start";
    static final String EXTRA_CATCHUP_STOP = "catchup_stop";
    /** Set by the live preview, which takes the player back when this screen closes. */
    static final String EXTRA_FROM_PREVIEW = "from_preview";

    private static final class QueueItem {
        final IptvPlaylistLoader.Channel channel;

        QueueItem(IptvPlaylistLoader.Channel channel) {
            this.channel = channel;
        }
    }

    private static ArrayList<QueueItem> pendingQueue;
    private static int pendingQueueIndex;
    private static IptvPlaylistLoader.Result pendingPlaylist;
    private static ArrayList<IptvEpgLoader.Programme> pendingProgrammes;

    private ExoPlayer player;
    private boolean handedBack;
    private String catchupPrefix;
    private long catchupStart;
    private long catchupStop;
    private long catchupOffset;
    private TextView errorLabel;
    private String soundWarning = "";
    private int refusedAttempts;
    private androidx.media3.common.PlaybackException pendingRetryError;
    private final Runnable retryPlayback = () -> {
        pendingRetryError = null;
        if (player != null && !handedBack) player.prepare();
    };
    private PlayerView playerView;
    private View controlsOverlay;
    private TextView playPause;
    private View playerRoot;
    private boolean controlsVisible = true;
    /** Controls hide after this long without touches or key presses, as on the Windows player. */
    private static final long CONTROLS_HIDE_MS = 5_000L;
    private final Runnable hideControlsRunnable = () -> {
        if (controlsVisible) toggleControls();
    };
    private boolean fullscreen = true;
    private float uiScale = 1f;
    private String channelName;
    private String episodeCode = "";
    private String episodeTitle = "";
    private TextView channelLabel;
    private TextView favoriteTopAction;
    private TextView elapsedLabel;
    private TextView durationLabel;
    private TextView playbackModeLabel;
    private TextView qualityLabel;
    private TextView programmeLabel;
    private SeekBar playbackSeekBar;
    private boolean draggingPlaybackSeekBar;
    /** How far the remote skips, as on the Windows, LG and Samsung players. */
    private static final long SKIP_MS = 15_000L;
    /** Recordings can only be opened at whole minutes. */
    private static final long CATCHUP_SKIP_MS = 60_000L;
    private static final long NO_SKIP = -1;
    /** Position chosen with the remote; it is only opened when the viewer stops pressing. */
    private long skipTarget = NO_SKIP;
    private final Runnable openSkipTarget = () -> {
        long target = skipTarget;
        skipTarget = NO_SKIP;
        if (player == null || target == NO_SKIP) return;
        if (catchupPrefix != null) playCatchup(target);
        else player.seekTo(target);
        updatePlaybackTimeline();
    };
    /** Key press already handled here, whose release must not reach the buttons. */
    private int handledKey = KeyEvent.KEYCODE_UNKNOWN;
    private final Handler playbackUiHandler = new Handler(Looper.getMainLooper());
    private final Runnable playbackUiUpdater = new Runnable() {
        @Override public void run() {
            updatePlaybackTimeline();
            if (player != null) playbackUiHandler.postDelayed(this, 500);
        }
    };
    private final androidx.media3.common.Player.Listener playerListener =
            new androidx.media3.common.Player.Listener() {
        @Override public void onPlaybackStateChanged(int playbackState) {
            if (playbackState != androidx.media3.common.Player.STATE_IDLE && errorLabel != null) {
                errorLabel.setVisibility(View.GONE);
                showLeftOutTracks(player == null ? Tracks.EMPTY : player.getCurrentTracks());
            }
            if (playbackState == androidx.media3.common.Player.STATE_READY) refusedAttempts = 0;
            updatePlaybackTimeline();
        }
        @Override public void onPlayerError(androidx.media3.common.PlaybackException error) {
            if (!retryRefused(error)) showPlaybackError(error);
        }
        @Override public void onIsPlayingChanged(boolean isPlaying) {
            if (playPause != null) playPause.setText(isPlaying ? "Ⅱ" : "▶");
        }
        @Override public void onTracksChanged(Tracks tracks) {
            updateQualityFromTracks();
            showLeftOutTracks(tracks);
        }
        @Override public void onVideoSizeChanged(VideoSize videoSize) {
            updateQuality(videoSize.width, videoSize.height, -1);
        }
    };
    private AudioManager audioManager;
    private final ArrayList<QueueItem> channelQueue = new ArrayList<>();
    private final ArrayList<IptvEpgLoader.Programme> channelProgrammes = new ArrayList<>();
    private IptvPlaylistLoader.Result channelPlaylist;
    private String epgError = "";
    private int epgChannelIndex = -1;
    private int videoHeight;
    private int currentChannelIndex = -1;

    private static final class TrackOption {
        final Tracks.Group group;
        final int trackIndex;
        final boolean automatic;
        final boolean disabled;
        final String label;

        TrackOption(Tracks.Group group, int trackIndex, boolean automatic, boolean disabled,
                    String label) {
            this.group = group;
            this.trackIndex = trackIndex;
            this.automatic = automatic;
            this.disabled = disabled;
            this.label = label;
        }
    }

    static void setChannelQueue(List<IptvPlaylistLoader.Channel> channels, int selectedIndex) {
        setChannelQueue(channels, selectedIndex, null, null);
    }

    static void setChannelQueue(List<IptvPlaylistLoader.Channel> channels, int selectedIndex,
                                IptvPlaylistLoader.Result playlist,
                                List<IptvEpgLoader.Programme> programmes) {
        pendingQueue = new ArrayList<>();
        for (IptvPlaylistLoader.Channel channel : channels) pendingQueue.add(new QueueItem(channel));
        pendingQueueIndex = selectedIndex;
        pendingPlaylist = playlist;
        pendingProgrammes = programmes == null ? null : new ArrayList<>(programmes);
    }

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
        episodeCode = getIntent().getStringExtra(EXTRA_EPISODE_CODE);
        if (episodeCode == null) episodeCode = "";
        episodeTitle = getIntent().getStringExtra(EXTRA_EPISODE_TITLE);
        if (episodeTitle == null) episodeTitle = "";
        if (pendingQueue != null && !pendingQueue.isEmpty()) {
            channelQueue.addAll(pendingQueue);
            currentChannelIndex = Math.max(0, Math.min(pendingQueueIndex, channelQueue.size() - 1));
        }
        pendingQueue = null;
        channelPlaylist = pendingPlaylist;
        pendingPlaylist = null;
        if (pendingProgrammes != null && !pendingProgrammes.isEmpty()) {
            channelProgrammes.addAll(pendingProgrammes);
            epgChannelIndex = currentChannelIndex;
        }
        pendingProgrammes = null;
        buildPlayer();
    }

    private void buildPlayer() {
        FrameLayout root = new FrameLayout(this);
        playerRoot = root;
        root.setBackgroundColor(Color.BLACK);
        playerView = new PlayerView(this);
        playerView.setUseController(false);
        playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        FrameLayout.LayoutParams videoParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        root.addView(playerView, videoParams);

        ExoPlayer previewPlayer = !channelQueue.isEmpty()
                && getIntent().getBooleanExtra(EXTRA_FROM_PREVIEW, false)
                ? LivePlayer.take(channelQueue.get(currentChannelIndex).channel) : null;
        player = previewPlayer != null ? previewPlayer : LivePlayer.create(this);
        if ("vod".equals(getIntent().getStringExtra(EXTRA_MEDIA_KIND))) {
            String subtitleLanguage = AppLanguage.isEnglish(this) ? "en" : "pt";
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setPreferredTextLanguage(subtitleLanguage)
                    .build());
        }
        playerView.setPlayer(player);
        player.addListener(playerListener);

        errorLabel = label("", 15, Color.WHITE, true);
        errorLabel.setGravity(Gravity.CENTER);
        errorLabel.setVisibility(View.GONE);
        FrameLayout.LayoutParams errorParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        errorParams.bottomMargin = dp(90);
        root.addView(errorLabel, errorParams);

        String streamUrl = getIntent().getStringExtra(EXTRA_STREAM_URL);
        catchupPrefix = getIntent().getStringExtra(EXTRA_CATCHUP_PREFIX);
        catchupStart = getIntent().getLongExtra(EXTRA_CATCHUP_START, 0);
        catchupStop = getIntent().getLongExtra(EXTRA_CATCHUP_STOP, 0);
        if (previewPlayer != null) {
            channelName = channelQueue.get(currentChannelIndex).channel.name;
        } else if (!channelQueue.isEmpty()) {
            playChannel(currentChannelIndex);
        } else if (catchupPrefix != null) {
            playCatchup(0);
        } else if (streamUrl != null && !streamUrl.trim().isEmpty()) {
            playStream(channelName, streamUrl, readIntentHeaders());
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
        root.setFocusable(true);
        setContentView(root);
        startFocus(root);
        scheduleControlsHide();
        updateQuality(player.getVideoSize().width, player.getVideoSize().height, -1);
        updateQualityFromTracks();
        loadChannelEpg();
    }

    private View buildOverlay() {
        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackground(new android.graphics.drawable.GradientDrawable(
                android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{0x99000000, 0x00000000, 0x00000000, 0xCC000000}));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(18), dp(12), dp(18), dp(10));
        overlay.addView(content, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = control("‹", 28, false);
        back.setOnClickListener(v -> finish());
        top.addView(back, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView spacer = new TextView(this);
        top.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1));
        String[] icons = channelQueue.isEmpty()
                ? new String[]{"♫", "CC", "♥", "□"}
                : new String[]{"EPG", "♫", "CC", "♥", "□"};
        String[] titles = channelQueue.isEmpty()
                ? new String[]{"Áudio", "Legendas", "Favoritos", "Ecrã inteiro"}
                : new String[]{"Programação", "Áudio", "Legendas", "Favoritos", "Ecrã inteiro"};
        for (int i = 0; i < icons.length; i++) {
            // A TV app always fills the screen.
            if (tv && "Ecrã inteiro".equals(titles[i])) continue;
            TextView action = control(icons[i],
                    "CC".equals(icons[i]) || "EPG".equals(icons[i]) ? 13 : 20, false);
            String actionTitle = titles[i];
            action.setContentDescription(actionTitle);
            if ("Ecrã inteiro".equals(actionTitle)) {
                action.setOnClickListener(v -> toggleFullscreen());
            } else if ("Áudio".equals(actionTitle)) {
                action.setOnClickListener(v -> showTrackSelectionDialog(C.TRACK_TYPE_AUDIO));
            } else if ("Legendas".equals(actionTitle)) {
                action.setOnClickListener(v -> showTrackSelectionDialog(C.TRACK_TYPE_TEXT));
            } else if ("Favoritos".equals(actionTitle)) {
                favoriteTopAction = action;
                refreshFavoriteIcon();
                action.setOnClickListener(v -> toggleCurrentFavorite());
            } else if ("Programação".equals(actionTitle)) {
                action.setOnClickListener(v -> showEpgDialog());
            } else {
                action.setOnClickListener(v -> showMessage(actionTitle,
                        "Esta opção será ligada numa próxima etapa."));
            }
            LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
                    dp("EPG".equals(icons[i]) ? 46 : 38), dp(42));
            actionParams.leftMargin = dp(6);
            top.addView(action, actionParams);
        }
        content.addView(top, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44)));

        FrameLayout center = new FrameLayout(this);
        LinearLayout.LayoutParams centerParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        content.addView(center, centerParams);

        LinearLayout playback = new LinearLayout(this);
        playback.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams playbackParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        center.addView(playback, playbackParams);
        TextView previous = control("|◀", 22, true);
        previous.setOnClickListener(v -> moveChannel(-1));
        playback.addView(previous, new LinearLayout.LayoutParams(dp(56), dp(56)));
        playPause = control(player.getMediaItemCount() > 0 ? "Ⅱ" : "▶", 26, true);
        playPause.setOnClickListener(v -> togglePlayback());
        LinearLayout.LayoutParams playParams = new LinearLayout.LayoutParams(dp(62), dp(62));
        playParams.leftMargin = dp(48);
        playParams.rightMargin = dp(48);
        playback.addView(playPause, playParams);
        TextView next = control("▶|", 22, true);
        next.setOnClickListener(v -> moveChannel(1));
        playback.addView(next, new LinearLayout.LayoutParams(dp(56), dp(56)));

        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        channelLabel = label(channelNumberAndName(), 19, Color.WHITE, true);
        bottom.addView(channelLabel);
        if (!channelQueue.isEmpty()) {
            programmeLabel = label("A carregar programação…", 12, Color.WHITE, false);
            programmeLabel.setMaxLines(2);
            programmeLabel.setEllipsize(android.text.TextUtils.TruncateAt.END);
            bottom.addView(programmeLabel);
        } else if (!episodeTitle.isEmpty()) {
            bottom.addView(label(episodeTitle, 12, Color.WHITE, false));
        }
        LinearLayout timeline = new LinearLayout(this);
        timeline.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams timelineParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(32));
        timelineParams.topMargin = dp(6);
        timelineParams.bottomMargin = dp(2);
        elapsedLabel = label("00:00", 10, Color.WHITE, false);
        elapsedLabel.setGravity(Gravity.CENTER_VERTICAL | Gravity.LEFT);
        timeline.addView(elapsedLabel, new LinearLayout.LayoutParams(dp(44),
                LinearLayout.LayoutParams.MATCH_PARENT));
        playbackSeekBar = new SeekBar(this);
        playbackSeekBar.setMax(1000);
        playbackSeekBar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        playbackSeekBar.setThumbTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        playbackSeekBar.setProgressBackgroundTintList(
                android.content.res.ColorStateList.valueOf(0x99FFFFFF));
        playbackSeekBar.setEnabled(false);
        playbackSeekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                if (fromUser && player != null && playbackDuration() > 0) {
                    elapsedLabel.setText(formatTime(playbackDuration() * progress / seekBar.getMax()));
                }
            }
            @Override public void onStartTrackingTouch(SeekBar seekBar) {
                draggingPlaybackSeekBar = true;
            }
            @Override public void onStopTrackingTouch(SeekBar seekBar) {
                draggingPlaybackSeekBar = false;
                if (player != null && catchupPrefix != null) {
                    playCatchup(playbackDuration() * seekBar.getProgress() / seekBar.getMax());
                } else if (player != null && player.isCurrentMediaItemSeekable() && player.getDuration() > 0) {
                    player.seekTo(player.getDuration() * seekBar.getProgress() / seekBar.getMax());
                }
                updatePlaybackTimeline();
            }
        });
        playbackSeekBar.setOnKeyListener((view, code, event) -> {
            if (code != KeyEvent.KEYCODE_DPAD_LEFT
                    && code != KeyEvent.KEYCODE_DPAD_RIGHT) return false;
            if (event.getAction() == KeyEvent.ACTION_DOWN) {
                skip(code == KeyEvent.KEYCODE_DPAD_RIGHT, event.getRepeatCount());
            }
            return true;
        });
        timeline.addView(playbackSeekBar, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1));
        durationLabel = label("00:00", 10, Color.WHITE, false);
        durationLabel.setGravity(Gravity.CENTER_VERTICAL | Gravity.RIGHT);
        timeline.addView(durationLabel, new LinearLayout.LayoutParams(dp(44),
                LinearLayout.LayoutParams.MATCH_PARENT));
        bottom.addView(timeline, timelineParams);
        LinearLayout status = new LinearLayout(this);
        status.setGravity(Gravity.CENTER_VERTICAL);
        playbackModeLabel = label(channelQueue.isEmpty() ? "● VOD" : "● LIVE", 12,
                channelQueue.isEmpty() ? Color.rgb(78, 201, 145) : Color.rgb(238, 72, 72), true);
        status.addView(playbackModeLabel);
        qualityLabel = label("  ·  A detectar qualidade…", 11, Color.WHITE, false);
        status.addView(qualityLabel);
        bottom.addView(status);
        content.addView(bottom);

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        updatePlaybackTimeline();
        addSideSlider(overlay, true);
        addSideSlider(overlay, false);
        return overlay;
    }

    private void updatePlaybackTimeline() {
        if (playbackSeekBar == null || player == null) return;
        long duration = playbackDuration();
        boolean seekable = canSkip();
        playbackSeekBar.setEnabled(seekable);
        if (!draggingPlaybackSeekBar) {
            long position = skipTarget != NO_SKIP ? skipTarget : playbackPosition();
            elapsedLabel.setText(seekable ? formatTime(position) : "AO VIVO");
            durationLabel.setText(seekable ? formatTime(duration) : "LIVE");
            playbackSeekBar.setProgress(seekable
                    ? (int) Math.min(playbackSeekBar.getMax(), position * playbackSeekBar.getMax() / duration)
                    : 0);
        }
        if (playbackModeLabel != null) {
            boolean live = !channelQueue.isEmpty();
            playbackModeLabel.setText(live ? "● LIVE" : "● VOD");
            playbackModeLabel.setTextColor(live ? Color.rgb(238, 72, 72) : Color.rgb(78, 201, 145));
        }
        updateQualityFromTracks();
    }

    private boolean canSkip() {
        long duration = playbackDuration();
        return duration > 0 && duration != C.TIME_UNSET
                && (catchupPrefix != null || player.isCurrentMediaItemSeekable());
    }

    private long playbackPosition() {
        return catchupOffset + Math.max(0, player.getCurrentPosition());
    }

    /** Skips with the remote; holding the key goes faster. */
    private void skip(boolean forward, int repeatCount) {
        if (player == null || !canSkip()) return;
        long step = (catchupPrefix != null ? CATCHUP_SKIP_MS : SKIP_MS) * (repeatCount > 10 ? 4 : 1);
        long from = skipTarget != NO_SKIP ? skipTarget : playbackPosition();
        skipTarget = Math.max(0, Math.min(from + (forward ? step : -step), playbackDuration() - 1_000L));
        updatePlaybackTimeline();
        playbackUiHandler.removeCallbacks(openSkipTarget);
        playbackUiHandler.postDelayed(openSkipTarget, 600);
    }

    private void cancelSkip() {
        playbackUiHandler.removeCallbacks(openSkipTarget);
        skipTarget = NO_SKIP;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (event.getAction() == KeyEvent.ACTION_UP && code == handledKey) {
            handledKey = KeyEvent.KEYCODE_UNKNOWN;
            return true;
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN
                && remoteKey(code, event.getRepeatCount())) {
            handledKey = code;
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    /** Same keys as the LG and Samsung players. False leaves the key to the focused button. */
    private boolean remoteKey(int code, int repeatCount) {
        boolean live = !channelQueue.isEmpty();
        boolean first = repeatCount == 0;
        switch (code) {
            case KeyEvent.KEYCODE_CHANNEL_UP:
            case KeyEvent.KEYCODE_PAGE_UP:
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (first) changeChannel(1);
                return true;
            case KeyEvent.KEYCODE_CHANNEL_DOWN:
            case KeyEvent.KEYCODE_PAGE_DOWN:
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                if (first) changeChannel(-1);
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                if (first) togglePlayback();
                break;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                if (first && !player.isPlaying()) togglePlayback();
                break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (first && player.isPlaying()) togglePlayback();
                break;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                if (first) finish();
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                skip(false, repeatCount);
                break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                skip(true, repeatCount);
                break;
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                // Until a button is chosen, left and right change channel or skip.
                if (controlsVisible && controlsOverlay.hasFocus()) return false;
                boolean right = code == KeyEvent.KEYCODE_DPAD_RIGHT;
                if (!live) skip(right, repeatCount);
                else if (first) changeChannel(right ? 1 : -1);
                break;
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (controlsVisible && controlsOverlay.hasFocus()) return false;
                showControls();
                playPause.requestFocus();
                return true;
            default:
                return false;
        }
        showControls();
        return true;
    }

    private void changeChannel(int direction) {
        if (channelQueue.size() < 2) return;
        moveChannel(direction);
        showControls();
    }

    private void showControls() {
        if (controlsVisible) scheduleControlsHide();
        else toggleControls();
    }

    private long playbackDuration() {
        return catchupPrefix != null ? (catchupStop - catchupStart) * 1000L : player.getDuration();
    }

    /**
     * Plays a past programme from the given position. The provider only cuts recordings at whole
     * minutes, so seeking asks it for a later start instead of jumping inside the stream.
     */
    private void playCatchup(long positionMs) {
        long lastMinute = Math.max(0, (catchupStop - catchupStart - 1) / 60);
        long minute = Math.max(0, Math.min(positionMs / 60_000L, lastMinute));
        catchupOffset = minute * 60_000L;
        playStream(channelName, IptvCatchUpLoader.timeshiftUrl(catchupPrefix,
                getIntent().getStringExtra(EXTRA_CATCHUP_STREAM_ID),
                getIntent().getStringExtra(EXTRA_CATCHUP_TIME_ZONE),
                catchupStart + minute * 60L, catchupStop), null);
    }

    /**
     * Servers that allow one connection refuse the next one for a moment after another closes.
     * Waits and tries twice more; more often than that could get the account blocked.
     */
    private boolean retryRefused(androidx.media3.common.PlaybackException error) {
        if (!isRefused(httpStatus(error)) || refusedAttempts >= 2) return false;
        refusedAttempts++;
        pendingRetryError = error;
        playbackUiHandler.postDelayed(retryPlayback, refusedAttempts * 4_000L);
        errorLabel.setText(AppLanguage.text(this, "O servidor está ocupado. A tentar de novo…"));
        errorLabel.setVisibility(View.VISIBLE);
        return true;
    }

    private void cancelRetry() {
        playbackUiHandler.removeCallbacks(retryPlayback);
        pendingRetryError = null;
    }

    private static boolean isRefused(int status) { return status == 401 || status == 403; }

    private static int httpStatus(Throwable error) {
        Throwable cause = error instanceof androidx.media3.common.PlaybackException
                ? error.getCause() : error;
        return cause instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException
                ? ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) cause)
                .responseCode : 0;
    }

    /** What to tell the viewer, or null if the server's answer does not explain the failure. */
    static String serverErrorMessage(androidx.media3.common.PlaybackException error) {
        int status = httpStatus(error);
        if (status == 0) return null;
        return isRefused(status)
                ? "A tua lista pode estar a ser usada noutro aparelho ou ter expirado.\n"
                + "Fecha-a lá e tenta de novo daqui a uns minutos. (HTTP " + status + ")"
                : "O servidor recusou a transmissão. (HTTP " + status + ")";
    }

    private void showPlaybackError(androidx.media3.common.PlaybackException error) {
        if (errorLabel == null) return;
        String message = catchupPrefix != null && httpStatus(error) == 404
                ? "O servidor já não tem este programa gravado. (HTTP 404)" : serverErrorMessage(error);
        errorLabel.setText(message == null ? PlaybackProblem.describe(this, error)
                : AppLanguage.text(this, message));
        errorLabel.setVisibility(View.VISIBLE);
    }

    private void showLeftOutTracks(Tracks tracks) {
        Format picture = PlaybackProblem.leftOut(tracks, C.TRACK_TYPE_VIDEO);
        if (picture != null && errorLabel != null) {
            errorLabel.setText(PlaybackProblem.unsupported(this, picture));
            errorLabel.setVisibility(View.VISIBLE);
        }
        Format sound = PlaybackProblem.leftOut(tracks, C.TRACK_TYPE_AUDIO);
        String warning = sound == null ? "" : PlaybackProblem.unsupported(this, sound);
        if (warning.equals(soundWarning)) return;
        soundWarning = warning;
        if (!warning.isEmpty()) Toast.makeText(this, warning, Toast.LENGTH_LONG).show();
    }

    private void loadChannelEpg() {
        if (programmeLabel == null || channelQueue.isEmpty()) return;
        if (epgChannelIndex == currentChannelIndex && !channelProgrammes.isEmpty()) {
            updateProgrammeLabel();
            return;
        }
        QueueItem item = channelQueue.get(currentChannelIndex);
        if (channelPlaylist == null) {
            programmeLabel.setText("Sem informação de programação");
            return;
        }
        int requestedIndex = currentChannelIndex;
        epgError = "";
        programmeLabel.setText("A carregar programação…");
        IptvEpgLoader.load(channelPlaylist, item.channel, (programmes, error) -> {
            if (isFinishing() || currentChannelIndex != requestedIndex
                    || channelQueue.get(currentChannelIndex).channel != item.channel) return;
            channelProgrammes.clear();
            if (programmes != null) channelProgrammes.addAll(programmes);
            epgChannelIndex = requestedIndex;
            epgError = error == null ? "" : error;
            updateProgrammeLabel();
        });
    }

    private void updateProgrammeLabel() {
        if (programmeLabel == null) return;
        long now = System.currentTimeMillis();
        IptvEpgLoader.Programme current = null;
        IptvEpgLoader.Programme next = null;
        for (IptvEpgLoader.Programme programme : channelProgrammes) {
            if (programme.startMillis <= now
                    && (programme.endMillis <= 0 || programme.endMillis > now)) {
                current = programme;
            } else if (programme.startMillis > now
                    && (next == null || programme.startMillis < next.startMillis)) {
                next = programme;
            }
        }
        StringBuilder text = new StringBuilder();
        if (current != null) {
            text.append("NO AR  ·  ").append(formatProgrammeTime(current))
                    .append("  ").append(current.title);
            if (next != null) {
                text.append("\nA seguir  ·  ").append(formatProgrammeTime(next))
                        .append("  ").append(next.title);
            }
        } else if (next != null) {
            text.append("A seguir  ·  ").append(formatProgrammeTime(next))
                    .append("  ").append(next.title);
        } else {
            text.append(epgError.isEmpty()
                    ? "Sem informação de programação" : epgError);
        }
        programmeLabel.setText(text.toString());
    }

    private String formatProgrammeTime(IptvEpgLoader.Programme programme) {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("HH:mm",
                new java.util.Locale("pt", "PT"));
        String start = programme.startMillis > 0
                ? format.format(new java.util.Date(programme.startMillis)) : "--:--";
        String end = programme.endMillis > 0
                ? format.format(new java.util.Date(programme.endMillis)) : "--:--";
        return start + "–" + end;
    }

    private void updateQualityFromTracks() {
        if (qualityLabel == null || player == null || videoHeight > 0) return;
        Tracks tracks = player.getCurrentTracks();
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i) || !group.isTrackSelected(i)) continue;
                Format format = group.getTrackFormat(i);
                updateQuality(format.width, format.height, format.bitrate);
                return;
            }
        }
        if (player.getPlaybackState() == androidx.media3.common.Player.STATE_READY
                && videoHeight == 0) {
            qualityLabel.setText("  ·  Qualidade indisponível");
        }
    }

    private void updateQuality(int width, int height, int bitrate) {
        if (qualityLabel == null) return;
        if (height > 0) {
            videoHeight = height;
            String label = PlaybackProblem.isBeyond4K(width, height) ? "8K"
                    : width >= 3800 || height >= 2160 ? "4K" : height + "p";
            qualityLabel.setText("  ·  " + label);
        } else if (bitrate > 0) {
            qualityLabel.setText("  ·  " + String.format(java.util.Locale.getDefault(),
                    "%.1f Mbps", bitrate / 1_000_000f));
        }
    }

    private String formatTime(long timeMs) {
        long totalSeconds = Math.max(0, timeMs / 1000);
        long seconds = totalSeconds % 60;
        long minutes = (totalSeconds / 60) % 60;
        long hours = totalSeconds / 3600;
        return hours > 0
                ? String.format(java.util.Locale.getDefault(), "%d:%02d:%02d", hours, minutes, seconds)
                : String.format(java.util.Locale.getDefault(), "%02d:%02d", totalSeconds / 60, seconds);
    }

    private void addSideSlider(FrameLayout overlay, boolean volume) {
        LinearLayout side = new LinearLayout(this);
        side.setOrientation(LinearLayout.VERTICAL);
        side.setGravity(Gravity.CENTER_HORIZONTAL);
        side.setPadding(dp(5), dp(9), dp(5), dp(9));
        side.setBackground(rounded(0x66000000, dp(22)));

        TextView icon = control(volume ? "♪" : "☼", 20, false);
        icon.setContentDescription(volume ? "Volume" : "Brilho do ecrã");
        icon.setFocusable(false);
        side.addView(icon, new LinearLayout.LayoutParams(dp(38), dp(34)));

        TextView value = label("", 10, Color.WHITE, false);
        value.setGravity(Gravity.CENTER);
        side.addView(value, new LinearLayout.LayoutParams(dp(38), dp(20)));

        SeekBar slider = new SeekBar(this);
        slider.setMax(100);
        slider.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        slider.setThumbTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        FrameLayout sliderBox = new FrameLayout(this);
        int sliderLength = dp(172);
        FrameLayout.LayoutParams rotatedParams = new FrameLayout.LayoutParams(sliderLength,
                dp(34), Gravity.CENTER);
        slider.setRotation(270f);
        slider.setKeyProgressIncrement(5);
        slider.setOnKeyListener((view, code, event) -> {
            boolean up = code == KeyEvent.KEYCODE_DPAD_UP;
            boolean left = code == KeyEvent.KEYCODE_DPAD_LEFT;
            if (!up && !left && code != KeyEvent.KEYCODE_DPAD_DOWN
                    && code != KeyEvent.KEYCODE_DPAD_RIGHT) return false;
            if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
            if (up || code == KeyEvent.KEYCODE_DPAD_DOWN) {
                // The slider stands upright, but still expects left and right.
                view.onKeyDown(up ? KeyEvent.KEYCODE_DPAD_RIGHT
                        : KeyEvent.KEYCODE_DPAD_LEFT, event);
            } else if (left != volume) {
                playPause.requestFocus();
            }
            return true;
        });
        sliderBox.addView(slider, rotatedParams);
        side.addView(sliderBox, new LinearLayout.LayoutParams(dp(42), sliderLength));

        if (volume) {
            int maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            int currentVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            slider.setProgress(Math.round(currentVolume * 100f / maxVolume));
            value.setText(slider.getProgress() + "%");
            slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                    value.setText(progress + "%");
                    if (fromUser) {
                        int streamMax = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                        int streamVolume = Math.round(progress * streamMax / 100f);
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, streamVolume, 0);
                    }
                }
                @Override public void onStartTrackingTouch(SeekBar seekBar) { }
                @Override public void onStopTrackingTouch(SeekBar seekBar) { }
            });
        } else {
            slider.setProgress(getInitialBrightnessProgress());
            value.setText(slider.getProgress() + "%");
            slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                @Override public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                    value.setText(progress + "%");
                    if (fromUser) setWindowBrightness(progress);
                }
                @Override public void onStartTrackingTouch(SeekBar seekBar) { }
                @Override public void onStopTrackingTouch(SeekBar seekBar) { }
            });
        }

        FrameLayout.LayoutParams sideParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                (volume ? Gravity.LEFT : Gravity.RIGHT) | Gravity.CENTER_VERTICAL);
        sideParams.leftMargin = dp(8);
        sideParams.rightMargin = dp(8);
        overlay.addView(side, sideParams);
    }

    private int getInitialBrightnessProgress() {
        float brightness = getWindow().getAttributes().screenBrightness;
        if (brightness < 0f) {
            try {
                brightness = android.provider.Settings.System.getInt(getContentResolver(),
                        android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f;
            } catch (Exception ignored) {
                brightness = 0.5f;
            }
        }
        return Math.max(1, Math.min(100, Math.round(brightness * 100f)));
    }

    private void setWindowBrightness(int progress) {
        WindowManager.LayoutParams params = getWindow().getAttributes();
        params.screenBrightness = Math.max(0.01f, progress / 100f);
        getWindow().setAttributes(params);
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
        if (player.getPlaybackState() == androidx.media3.common.Player.STATE_IDLE) {
            cancelRetry();
            refusedAttempts = 0;
            player.prepare();
        }
        if (player.isPlaying()) {
            player.pause();
            playPause.setText("▶");
        } else {
            player.play();
            playPause.setText("Ⅱ");
        }
    }

    private void moveChannel(int direction) {
        if (channelQueue.size() < 2) {
            showMessage(direction > 0 ? "Canal seguinte" : "Canal anterior",
                    "Abre um canal a partir da lista TV ao vivo para mudar de canal neste player.");
            return;
        }
        int nextIndex = (currentChannelIndex + direction + channelQueue.size()) % channelQueue.size();
        playChannel(nextIndex);
    }

    private void playChannel(int index) {
        if (index < 0 || index >= channelQueue.size()) return;
        currentChannelIndex = index;
        if (epgChannelIndex != index) {
            channelProgrammes.clear();
            epgError = "";
            epgChannelIndex = -1;
        }
        videoHeight = 0;
        if (qualityLabel != null) qualityLabel.setText("  ·  A detectar qualidade…");
        QueueItem item = channelQueue.get(index);
        channelName = item.channel.name;
        if (channelLabel != null) channelLabel.setText(channelNumberAndName());
        playStream(item.channel.name,
                LiveStreamFormat.apply(this, item.channel.streamUrl), item.channel.headers);
        loadChannelEpg();
        UserMediaStore.addHistory(this, UserMediaStore.channelItem(item.channel));
        refreshFavoriteIcon();
    }

    private void playStream(String name, String streamUrl, Map<String, String> headers) {
        if (streamUrl == null || streamUrl.trim().isEmpty()) return;
        cancelRetry();
        cancelSkip();
        refusedAttempts = 0;
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true);
        if (headers != null && !headers.isEmpty()) httpFactory.setDefaultRequestProperties(headers);
        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(this)
                .setDataSourceFactory(catchupPrefix != null
                        ? () -> new SequentialDataSource(httpFactory.createDataSource()) : httpFactory);
        if (!streamUrl.toLowerCase(java.util.Locale.ROOT).contains(".m3u8")) {
            mediaSourceFactory.setLoadErrorHandlingPolicy(
                    new androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy() {
                @Override public long getRetryDelayMsFor(LoadErrorInfo info) {
                    // retryRefused() waits long enough for the server to free the connection.
                    return isRefused(httpStatus(info.exception))
                            ? C.TIME_UNSET : super.getRetryDelayMsFor(info);
                }
            });
        }
        MediaSource mediaSource = mediaSourceFactory.createMediaSource(
                MediaItem.fromUri(Uri.parse(streamUrl)));
        player.setMediaSource(mediaSource);
        player.prepare();
        player.play();
        if (playPause != null) playPause.setText("Ⅱ");
    }

    private Map<String, String> readIntentHeaders() {
        Map<String, String> headers = new HashMap<>();
        try {
            JSONObject json = new JSONObject(getIntent().getStringExtra(EXTRA_STREAM_HEADERS));
            Iterator<String> keys = json.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                headers.put(key, json.optString(key));
            }
        } catch (Exception ignored) { }
        return headers;
    }

    private String channelNumberAndName() {
        if (channelQueue.isEmpty()) {
            return episodeCode.isEmpty() ? channelName : channelName + "  ·  " + episodeCode;
        }
        int number = currentChannelIndex >= 0 ? currentChannelIndex + 1 : 1;
        return number + "   " + channelName;
    }

    private void toggleCurrentFavorite() {
        if (currentChannelIndex < 0 || currentChannelIndex >= channelQueue.size()) {
            Toast.makeText(this, "Abre um canal pela lista TV ao vivo primeiro.", Toast.LENGTH_SHORT).show();
            return;
        }
        boolean added = UserMediaStore.toggleFavorite(this,
                UserMediaStore.channelItem(channelQueue.get(currentChannelIndex).channel));
        refreshFavoriteIcon();
        Toast.makeText(this, added ? "Adicionado aos favoritos" : "Removido dos favoritos",
                Toast.LENGTH_SHORT).show();
    }

    private void refreshFavoriteIcon() {
        if (favoriteTopAction == null) return;
        boolean favorite = currentChannelIndex >= 0 && currentChannelIndex < channelQueue.size()
                && UserMediaStore.isFavorite(this,
                UserMediaStore.channelItem(channelQueue.get(currentChannelIndex).channel));
        favoriteTopAction.setText(favorite ? "♥" : "♡");
        favoriteTopAction.setContentDescription(favorite ? "Remover dos favoritos" : "Adicionar aos favoritos");
    }

    private void showTrackSelectionDialog(int trackType) {
        if (player == null || player.getMediaItemCount() == 0) {
            Toast.makeText(this, "Não há vídeo a reproduzir.", Toast.LENGTH_SHORT).show();
            return;
        }

        boolean subtitles = trackType == C.TRACK_TYPE_TEXT;
        String title = subtitles ? "Legendas" : "Áudio";
        ArrayList<TrackOption> options = new ArrayList<>();
        options.add(new TrackOption(null, -1, true, false, "Automático"));
        if (subtitles) {
            options.add(new TrackOption(null, -1, false, true, "Desativadas"));
        }

        Tracks currentTracks = player.getCurrentTracks();
        for (Tracks.Group group : currentTracks.getGroups()) {
            if (group.getType() != trackType) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                Format format = group.getTrackFormat(i);
                String label = format.label;
                if (label == null || label.trim().isEmpty()) label = format.language;
                if (label == null || label.trim().isEmpty()) {
                    label = (subtitles ? "Legenda" : "Faixa de áudio") + " " + (options.size());
                }
                if (format.language != null && !format.language.trim().isEmpty()
                        && !format.language.equalsIgnoreCase(label)) {
                    label += " (" + format.language + ")";
                }
                options.add(new TrackOption(group, i, false, false, label));
            }
        }

        if (options.size() <= (subtitles ? 2 : 1)) {
            boolean buffering = player.getPlaybackState() == androidx.media3.common.Player.STATE_BUFFERING;
            String message = buffering ? "O vídeo ainda está a carregar as faixas. Tenta novamente dentro de momentos."
                    : subtitles ? "Este vídeo não disponibiliza legendas."
                    : "Este vídeo não disponibiliza outras faixas de áudio.";
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
            return;
        }

        String[] labels = new String[options.size()];
        for (int i = 0; i < options.size(); i++) {
            TrackOption option = options.get(i);
            labels[i] = (isTrackOptionSelected(option, trackType) ? "✓  " : "") + option.label;
        }
        new android.app.AlertDialog.Builder(this)
                .setTitle(title)
                .setItems(labels, (dialog, which) -> applyTrackOption(options.get(which), trackType))
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private boolean isTrackOptionSelected(TrackOption option, int trackType) {
        if (option.automatic) {
            return false;
        }
        if (option.disabled) {
            return player.getTrackSelectionParameters().disabledTrackTypes.contains(trackType);
        }
        return option.group != null && option.group.isTrackSelected(option.trackIndex);
    }

    private void applyTrackOption(TrackOption option, int trackType) {
        androidx.media3.common.TrackSelectionParameters.Builder builder =
                player.getTrackSelectionParameters().buildUpon()
                        .clearOverridesOfType(trackType)
                        .setTrackTypeDisabled(trackType, option.disabled);
        if (!option.automatic && !option.disabled && option.group != null) {
            builder.addOverride(new TrackSelectionOverride(
                    option.group.getMediaTrackGroup(), option.trackIndex));
        }
        player.setTrackSelectionParameters(builder.build());
        Toast.makeText(this, option.disabled ? "Legendas desativadas" : "Faixa atualizada",
                Toast.LENGTH_SHORT).show();
    }

    private void toggleControls() {
        playbackUiHandler.removeCallbacks(hideControlsRunnable);
        controlsVisible = !controlsVisible;
        // Keeps the focus off the buttons, which would otherwise take it on their own.
        TvFocus.request(playerRoot);
        controlsOverlay.setVisibility(controlsVisible ? View.VISIBLE : View.GONE);
        scheduleControlsHide();
    }

    /** Starts the countdown again; it only runs while the controls are on screen. */
    private void scheduleControlsHide() {
        playbackUiHandler.removeCallbacks(hideControlsRunnable);
        if (controlsVisible && controlsOverlay != null) {
            playbackUiHandler.postDelayed(hideControlsRunnable, CONTROLS_HIDE_MS);
        }
    }

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (controlsVisible) scheduleControlsHide();
        return super.dispatchTouchEvent(event);
    }

    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        if (controlsVisible) scheduleControlsHide();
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

    private void showEpgDialog() {
        if (channelQueue.isEmpty() || currentChannelIndex < 0 || currentChannelIndex >= channelQueue.size()) {
            showMessage("Programação", "Nenhum canal selecionado.");
            return;
        }
        if (channelProgrammes.isEmpty()) {
            showMessage("Programação", "A programação ainda não foi carregada ou não está disponível para este canal.");
            return;
        }

        ListView listView = new ListView(this);
        listView.setDivider(null);
        listView.setDividerHeight(0);
        listView.setPadding(dp(8), dp(8), dp(8), dp(8));
        listView.setAdapter(new BaseAdapter() {
            @Override public int getCount() { return channelProgrammes.size(); }
            @Override public Object getItem(int position) { return channelProgrammes.get(position); }
            @Override public long getItemId(int position) { return position; }
            @Override public View getView(int position, View convertView, ViewGroup parent) {
                if (convertView == null) {
                    convertView = LayoutInflater.from(PlayerActivity.this)
                            .inflate(android.R.layout.two_line_list_item, parent, false);
                }
                IptvEpgLoader.Programme programme = channelProgrammes.get(position);
                TextView text1 = convertView.findViewById(android.R.id.text1);
                TextView text2 = convertView.findViewById(android.R.id.text2);
                text1.setText(programme.title);
                text1.setTextColor(Color.WHITE);
                text1.setTextSize(16 * uiScale);
                text1.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
                String timeRange = formatProgrammeTime(programme);
                String desc = programme.description != null && !programme.description.trim().isEmpty()
                        ? "  ·  " + programme.description : "";
                text2.setText(timeRange + desc);
                text2.setTextColor(0xCCFFFFFF);
                text2.setTextSize(13 * uiScale);
                long now = System.currentTimeMillis();
                boolean isCurrent = programme.startMillis <= now && (programme.endMillis <= 0 || programme.endMillis > now);
                convertView.setBackgroundColor(isCurrent ? 0x44FF0000 : 0x00000000);
                return convertView;
            }
        });
        listView.setOnItemClickListener((parent, view, position, id) -> {
            IptvEpgLoader.Programme programme = channelProgrammes.get(position);
            new android.app.AlertDialog.Builder(PlayerActivity.this)
                    .setTitle(programme.title)
                    .setMessage(formatProgrammeTime(programme) + "\n\n" +
                            (programme.description != null && !programme.description.trim().isEmpty()
                                    ? programme.description : "Sem descrição disponível."))
                    .setPositiveButton("Fechar", null)
                    .show();
        });

        new android.app.AlertDialog.Builder(this)
                .setTitle("Programação — " + channelQueue.get(currentChannelIndex).channel.name)
                .setView(listView)
                .setPositiveButton("Fechar", null)
                .show();
    }

    private void showMessage(String title, String message) {
        new android.app.AlertDialog.Builder(this).setTitle(title).setMessage(message)
                .setPositiveButton("OK", (dialog, which) -> dialog.dismiss()).show();
    }

    private TextView label(String value, int sizeSp, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(AppLanguage.text(this, value));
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
    public void finish() {
        if (!handedBack && getIntent().getBooleanExtra(EXTRA_FROM_PREVIEW, false)) {
            if (!channelQueue.isEmpty() && LivePlayer.canHandOver(player)) {
                handedBack = true;
                player.removeListener(playerListener);
                LivePlayer.handOver(player, channelQueue.get(currentChannelIndex).channel);
            }
            super.finish();
            overridePendingTransition(0, 0);
            return;
        }
        super.finish();
    }

    @Override
    protected void onStop() {
        super.onStop();
        playbackUiHandler.removeCallbacks(playbackUiUpdater);
        playbackUiHandler.removeCallbacks(hideControlsRunnable);
        cancelSkip();
        if (pendingRetryError != null) showPlaybackError(pendingRetryError);
        cancelRetry();
        if (player != null && !handedBack) player.pause();
    }

    @Override
    protected void onDestroy() {
        playbackUiHandler.removeCallbacks(playbackUiUpdater);
        playbackUiHandler.removeCallbacks(hideControlsRunnable);
        if (player != null) {
            playerView.setPlayer(null);
            if (!handedBack) player.release();
            player = null;
        }
        super.onDestroy();
    }

    @Override
    protected void onStart() {
        super.onStart();
        playbackUiHandler.removeCallbacks(playbackUiUpdater);
        playbackUiHandler.post(playbackUiUpdater);
    }
}
