package pt.novoiptv.app;

import android.content.Context;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Tracks;
import androidx.media3.exoplayer.ExoPlaybackException;

/** Tells the viewer why a video does not play, as far as the player knows. */
final class PlaybackProblem {
    private PlaybackProblem() { }

    static String describe(Context context, PlaybackException error) {
        boolean english = AppLanguage.isEnglish(context);
        int code = error.errorCode;
        Format format = error instanceof ExoPlaybackException
                ? ((ExoPlaybackException) error).rendererFormat : null;
        String message;
        if (code >= 4000 && code < 5000 && format != null) message = unsupported(format, english);
        else if (code >= 5000 && code < 6000) message = english
                ? "This device could not play this video's sound."
                : "Este aparelho não conseguiu tocar o som deste vídeo.";
        else if (code >= 3000 && code < 4000) message = english
                ? "The server did not send a video this app can read."
                : "O servidor não enviou um vídeo que a app consiga ler.";
        else if (code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
                || code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT) message = english
                ? "Could not connect to the video's server. Check your Internet connection or try again later."
                : "Não foi possível ligar ao servidor do vídeo. Confirma a Internet ou tenta mais tarde.";
        else message = english ? "This video could not be played." : "Não foi possível reproduzir este vídeo.";
        return message + " (" + code + ")";
    }

    /**
     * The player silently leaves out a picture or sound the device does not support, without
     * reporting an error. Returns the format left out, or null if this type is fine or absent.
     */
    static Format leftOut(Tracks tracks, @C.TrackType int type) {
        Format missing = null;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (group.isTrackSupported(i, true)) return null;
                if (missing == null) missing = group.getTrackFormat(i);
            }
        }
        return missing;
    }

    static String unsupported(Context context, Format format) {
        return unsupported(format, AppLanguage.isEnglish(context));
    }

    private static String unsupported(Format format, boolean english) {
        String name = formatName(format);
        if (MimeTypes.isAudio(format.sampleMimeType)) return english
                ? "No sound: this device does not support this video's audio (" + name + ")."
                : "Sem som: este aparelho não suporta o áudio deste vídeo (" + name + ").";
        String size = format.width > 0 ? format.width + "×" + format.height : "";
        if (isBeyond4K(format.width, format.height)) return english
                ? "This video is 8K (" + size + ") and this device cannot open it.\n"
                + "Look for the 4K or Full HD version."
                : "Este vídeo é 8K (" + size + ") e este aparelho não o consegue abrir.\n"
                + "Procura a versão 4K ou Full HD.";
        String details = size.isEmpty() ? name : name + " " + size;
        return english ? "This device cannot open this video's picture (" + details + ").\n"
                + "Look for another version of this video."
                : "Este aparelho não consegue abrir a imagem deste vídeo (" + details + ").\n"
                + "Procura outra versão deste vídeo.";
    }

    static boolean isBeyond4K(int width, int height) {
        return width > 4400 || height > 2400;
    }

    private static String formatName(Format format) {
        String mime = String.valueOf(format.sampleMimeType);
        switch (mime) {
            case MimeTypes.VIDEO_H264: return "H.264";
            case MimeTypes.VIDEO_H265: return "HEVC";
            case MimeTypes.VIDEO_AV1: return "AV1";
            case MimeTypes.VIDEO_VP9: return "VP9";
            case MimeTypes.VIDEO_DOLBY_VISION: return "Dolby Vision";
            case MimeTypes.AUDIO_AC3: return "AC-3";
            case MimeTypes.AUDIO_E_AC3:
            case MimeTypes.AUDIO_E_AC3_JOC: return "E-AC-3";
            case MimeTypes.AUDIO_TRUEHD: return "TrueHD";
            case MimeTypes.AUDIO_DTS:
            case MimeTypes.AUDIO_DTS_HD:
            case MimeTypes.AUDIO_DTS_EXPRESS: return "DTS";
            default: return mime.substring(mime.indexOf('/') + 1);
        }
    }
}
