package pt.novoiptv.app;

import android.content.Context;

import androidx.media3.common.Player;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;

/**
 * Passes a playing channel between the live preview and the full-screen player, so that switching
 * does not open a new connection and buffer again. Main thread only.
 */
final class LivePlayer {
    private static ExoPlayer pending;
    private static IptvPlaylistLoader.Channel pendingChannel;

    private LivePlayer() { }

    static ExoPlayer create(Context context) {
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMsForStreaming(10_000, 30_000, 500, 1_000)
                .setPrioritizeTimeOverSizeThresholdsForStreaming(true)
                .build();
        return new ExoPlayer.Builder(context).setLoadControl(loadControl).build();
    }

    /** False if the player has failed or ended, in which case the next screen should start afresh. */
    static boolean canHandOver(ExoPlayer player) {
        return player != null && (player.getPlaybackState() == Player.STATE_READY
                || player.getPlaybackState() == Player.STATE_BUFFERING);
    }

    /** The next screen owns the player from here on; the caller must not release it. */
    static void handOver(ExoPlayer player, IptvPlaylistLoader.Channel channel) {
        discard();
        pending = player;
        pendingChannel = channel;
    }

    /** The player handed over for this channel, or null. A player for another channel is released. */
    static ExoPlayer take(IptvPlaylistLoader.Channel channel) {
        if (pending == null || pendingChannel != channel) {
            discard();
            return null;
        }
        ExoPlayer player = pending;
        pending = null;
        pendingChannel = null;
        return player;
    }

    static void discard() {
        if (pending != null) pending.release();
        pending = null;
        pendingChannel = null;
    }
}
