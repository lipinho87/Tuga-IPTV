package pt.novoiptv.app;

import android.content.Context;
import android.net.Uri;

import androidx.media3.common.MediaItem;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.rtsp.RtspMediaSource;

import java.util.Map;

final class IptvStreamSourceFactory {
    private IptvStreamSourceFactory() { }

    static MediaSource create(Context context, String streamUrl, Map<String, String> headers) {
        Uri uri = Uri.parse(streamUrl);
        MediaItem item = MediaItem.fromUri(uri);
        if ("rtsp".equalsIgnoreCase(uri.getScheme())) {
            return new RtspMediaSource.Factory().createMediaSource(item);
        }

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent("TugaIPTV/1.0 Android")
                .setConnectTimeoutMs(15_000)
                .setReadTimeoutMs(30_000)
                .setAllowCrossProtocolRedirects(true);
        if (headers != null && !headers.isEmpty()) {
            httpFactory.setDefaultRequestProperties(headers);
        }
        return new DefaultMediaSourceFactory(context)
                .setDataSourceFactory(httpFactory)
                .createMediaSource(item);
    }
}
