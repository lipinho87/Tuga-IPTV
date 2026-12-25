package pt.novoiptv.app;

import android.net.Uri;

import androidx.media3.common.C;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * Hides the length of a stream, so that the player reads it from start to end like a live channel.
 * Otherwise it first jumps to the end to find the duration: IPTV servers that allow a single
 * connection refuse that, and others answer by sending the whole recording.
 */
final class SequentialDataSource implements DataSource {
    private final DataSource source;

    SequentialDataSource(DataSource source) { this.source = source; }

    @Override public long open(DataSpec dataSpec) throws IOException {
        source.open(dataSpec);
        return C.LENGTH_UNSET;
    }

    @Override public int read(byte[] buffer, int offset, int length) throws IOException {
        return source.read(buffer, offset, length);
    }

    @Override public void addTransferListener(TransferListener listener) {
        source.addTransferListener(listener);
    }

    @Override public Uri getUri() { return source.getUri(); }

    @Override public Map<String, List<String>> getResponseHeaders() {
        return source.getResponseHeaders();
    }

    @Override public void close() throws IOException { source.close(); }
}
