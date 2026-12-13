package pt.novoiptv.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.HorizontalScrollView;
import android.widget.TextView;

import org.json.JSONObject;
import org.json.JSONArray;

import java.util.Locale;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class VideoDetailActivity extends Activity {
    public static final String EXTRA_KIND = "video_kind";
    public static final String EXTRA_TITLE = "video_title";
    public static final String EXTRA_RATING = "video_rating";
    public static final String EXTRA_GENRE = "video_genre";
    public static final String EXTRA_ID = "video_id";
    public static final String EXTRA_STREAM_URL = "video_stream_url";
    public static final String EXTRA_POSTER = "video_poster";
    public static final String EXTRA_DESCRIPTION = "video_description";
    private static final int ACCENT = Color.rgb(249, 183, 63);
    private static final int WHITE = Color.WHITE;

    private float uiScale = 1f;
    private String kind = "Filmes";
    private String title = "";
    private String genre = "";
    private float rating = 0f;
    private String mediaId = "";
    private String streamUrl = "";
    private String posterUrl = "";
    private String description = "";
    private String selectedEpisodeUrl = "";
    private TextView playButton;
    private LinearLayout episodeRows;
    private final List<String> seriesSeasons = new ArrayList<>();
    private boolean favorite;
    private TextView favoriteButton;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        uiScale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        title = getIntent().getStringExtra(EXTRA_TITLE) == null ? title
                : getIntent().getStringExtra(EXTRA_TITLE);
        kind = getIntent().getStringExtra(EXTRA_KIND) == null ? kind
                : getIntent().getStringExtra(EXTRA_KIND);
        genre = getIntent().getStringExtra(EXTRA_GENRE) == null ? genre
                : getIntent().getStringExtra(EXTRA_GENRE);
        rating = getIntent().getFloatExtra(EXTRA_RATING, 0f);
        mediaId = getIntent().getStringExtra(EXTRA_ID) == null ? "" : getIntent().getStringExtra(EXTRA_ID);
        streamUrl = getIntent().getStringExtra(EXTRA_STREAM_URL) == null ? "" : getIntent().getStringExtra(EXTRA_STREAM_URL);
        posterUrl = getIntent().getStringExtra(EXTRA_POSTER) == null ? "" : getIntent().getStringExtra(EXTRA_POSTER);
        description = getIntent().getStringExtra(EXTRA_DESCRIPTION) == null ? "" : getIntent().getStringExtra(EXTRA_DESCRIPTION);
        if (title.trim().isEmpty()) {
            buildEmptyScreen();
            return;
        }
        JSONObject media = UserMediaStore.videoItem(kind, title, genre);
        favorite = UserMediaStore.isFavorite(this, media);
        UserMediaStore.addHistory(this, media);
        buildScreen();
        if ("Série".equals(kind) && !mediaId.isEmpty()) loadSeriesEpisodes();
    }

    private void buildEmptyScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        page.setPadding(dp(24), dp(12), dp(24), dp(12));
        page.setBackgroundColor(Color.rgb(15, 17, 34));
        TextView back = label("‹  Voltar", 17, WHITE, true);
        back.setOnClickListener(v -> finish());
        page.addView(back);
        TextView empty = label("Ainda não há detalhes de conteúdo carregados.", 17,
                Color.rgb(210, 212, 221), false);
        LinearLayout.LayoutParams emptyParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        emptyParams.topMargin = dp(18);
        page.addView(empty, emptyParams);
        setContentView(page);
    }

    private void buildScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(16), dp(8), dp(16), dp(8));
        page.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xff10292e, 0xff19152b, 0xff0f1122}));

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = label("‹", 29, WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(0x553f4254, dp(22)));
        back.setOnClickListener(v -> finish());
        top.addView(back, new LinearLayout.LayoutParams(dp(36), dp(36)));
        TextView section = label("  " + ("Série".equals(kind) ? "Série" : "Filme"), 17,
                Color.rgb(220, 221, 229), true);
        top.addView(section);
        page.addView(top, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(38)));

        LinearLayout hero = new LinearLayout(this);
        hero.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams heroParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        page.addView(hero, heroParams);

        FrameLayout poster = new FrameLayout(this);
        GradientDrawable posterBackground = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[]{0xff174951, 0xff283a53, 0xff171326});
        posterBackground.setCornerRadius(dp(5));
        poster.setBackground(posterBackground);
        TextView posterText = label(title.toUpperCase(Locale.ROOT), 18, WHITE, true);
        posterText.setGravity(Gravity.CENTER);
        posterText.setPadding(dp(6), dp(8), dp(6), dp(8));
        poster.addView(posterText, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        hero.addView(poster, new LinearLayout.LayoutParams(dp(142), dp(190)));

        LinearLayout details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        details.setGravity(Gravity.CENTER_VERTICAL);
        details.setPadding(dp(12), dp(2), dp(5), dp(2));
        hero.addView(details, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1));

        LinearLayout titleLine = new LinearLayout(this);
        titleLine.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading = label(title, 22, ACCENT, true);
        titleLine.addView(heading, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        if (rating > 0) {
            titleLine.addView(label("★  " + String.format(Locale.ROOT, "%.1f", rating),
                    14, ACCENT, true));
        }
        details.addView(titleLine);

        TextView metadata = label(genre,
                12, Color.rgb(218, 219, 225), true);
        LinearLayout.LayoutParams metadataParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        metadataParams.topMargin = dp(7);
        details.addView(metadata, metadataParams);

        TextView synopsis = label(description.isEmpty()
                ? "Detalhes deste conteúdo indisponíveis." : description, 14, WHITE, true);
        synopsis.setMaxLines(4);
        synopsis.setLineSpacing(dp(2), 1f);
        LinearLayout.LayoutParams synopsisParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        synopsisParams.topMargin = dp(8);
        details.addView(synopsis, synopsisParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER_VERTICAL);
        details.addView(actions, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(38)));
        playButton = action("▶  Reproduzir");
        playButton.setOnClickListener(v -> {
            String url = "Série".equals(kind) ? selectedEpisodeUrl : streamUrl;
            if (url.isEmpty()) {
                showMessage("Reprodução", "Seleciona um episódio ou confirma se a lista fornece o endereço de vídeo.");
            } else openPlayer(url);
        });
        actions.addView(playButton, new LinearLayout.LayoutParams(dp(112), dp(36)));
        TextView trailer = action("▷  Trailer");
        trailer.setOnClickListener(v -> showMessage("Trailer",
                "O trailer ficará disponível quando existir um endereço associado a este título."));
        LinearLayout.LayoutParams trailerParams = new LinearLayout.LayoutParams(dp(100), dp(36));
        trailerParams.leftMargin = dp(8);
        actions.addView(trailer, trailerParams);
        favoriteButton = action(favorite ? "♥  Nos favoritos" : "♡  Favoritos");
        favoriteButton.setOnClickListener(v -> {
            favorite = UserMediaStore.toggleFavorite(this,
                    UserMediaStore.videoItem(kind, title, genre));
            favoriteButton.setText(favorite ? "♥  Nos favoritos" : "♡  Favoritos");
        });
        LinearLayout.LayoutParams favoriteParams = new LinearLayout.LayoutParams(dp(132), dp(36));
        favoriteParams.leftMargin = dp(8);
        actions.addView(favoriteButton, favoriteParams);

        if ("Série".equals(kind)) {
            episodeRows = new LinearLayout(this);
            episodeRows.setGravity(Gravity.CENTER_VERTICAL);
            TextView waiting = label("A carregar episódios…", 12, Color.rgb(210, 212, 221), false);
            episodeRows.addView(waiting);
            HorizontalScrollView episodeScroll = new HorizontalScrollView(this);
            episodeScroll.setHorizontalScrollBarEnabled(false);
            episodeScroll.addView(episodeRows);
            LinearLayout.LayoutParams episodeParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(54));
            episodeParams.topMargin = dp(4);
            page.addView(episodeScroll, episodeParams);
        }

        setContentView(page);
    }

    private TextView action(String text) {
        TextView button = label(text, 11, ACCENT, true);
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setBackground(rounded(Color.TRANSPARENT, dp(20), Color.rgb(230, 230, 235), dp(1)));
        return button;
    }

    private void openPlayer(String url) {
        Intent intent = new Intent(this, PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_CHANNEL_NAME, title);
        intent.putExtra(PlayerActivity.EXTRA_STREAM_URL, url);
        startActivity(intent);
    }

    private void loadSeriesEpisodes() {
        IptvVideoLoader.loadSeriesInfo(this, mediaId, (info, error) -> {
            episodeRows.removeAllViews();
            if (error != null || info == null) {
                episodeRows.addView(label(error == null ? "Não foi possível carregar episódios." : error,
                        11, Color.rgb(210, 212, 221), false));
                return;
            }
            JSONObject episodeMap = info.optJSONObject("episodes");
            if (episodeMap == null) {
                episodeRows.addView(label("Esta série não tem episódios disponíveis.", 11,
                        Color.rgb(210, 212, 221), false));
                return;
            }
            List<String> seasons = new ArrayList<>();
            java.util.Iterator<String> keys = episodeMap.keys();
            while (keys.hasNext()) seasons.add(keys.next());
            Collections.sort(seasons, (a, b) -> {
                try { return Integer.compare(Integer.parseInt(a), Integer.parseInt(b)); }
                catch (NumberFormatException ignored) { return a.compareTo(b); }
            });
            for (String season : seasons) {
                JSONArray episodes = episodeMap.optJSONArray(season);
                if (episodes == null) continue;
                for (int i = 0; i < episodes.length(); i++) {
                    JSONObject episode = episodes.optJSONObject(i);
                    if (episode == null) continue;
                    String episodeId = episode.optString("id", "");
                    if (episodeId.isEmpty()) continue;
                    String extension = episode.optString("container_extension", "mp4");
                    String episodeNumber = episode.optString("episode_num", String.valueOf(i + 1));
                    String episodeTitle = episode.optString("title", "Episódio " + episodeNumber);
                    String label = "T" + season + " · E" + episodeNumber + "  " + episodeTitle;
                    TextView chip = action(label);
                    LinearLayout.LayoutParams chipParams = new LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.WRAP_CONTENT, dp(38));
                    chipParams.rightMargin = dp(7);
                    episodeRows.addView(chip, chipParams);
                    String url;
                    try { url = IptvVideoLoader.seriesStreamUrl(this, episodeId, extension); }
                    catch (Exception ignored) { url = ""; }
                    String episodeUrl = url;
                    chip.setOnClickListener(v -> {
                        selectedEpisodeUrl = episodeUrl;
                        playButton.setText("▶  Reproduzir " + episodeNumber);
                    });
                    if (selectedEpisodeUrl.isEmpty() && !url.isEmpty()) {
                        selectedEpisodeUrl = url;
                        playButton.setText("▶  Reproduzir " + episodeNumber);
                    }
                }
            }
            if (episodeRows.getChildCount() == 0) {
                episodeRows.addView(label("Esta série não tem episódios disponíveis.", 11,
                        Color.rgb(210, 212, 221), false));
            }
        });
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

    private GradientDrawable rounded(int color, int radiusDp) {
        return rounded(color, radiusDp, Color.TRANSPARENT, 0);
    }

    private GradientDrawable rounded(int color, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0) shape.setStroke(dp(strokeDp), strokeColor);
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * uiScale * getResources().getDisplayMetrics().density);
    }
}
