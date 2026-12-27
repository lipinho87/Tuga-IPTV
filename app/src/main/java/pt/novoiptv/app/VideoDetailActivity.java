package pt.novoiptv.app;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ArrayAdapter;
import android.widget.AdapterView;
import android.widget.Spinner;
import android.widget.TextView;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;
import org.json.JSONArray;

import java.util.Locale;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.net.HttpURLConnection;
import java.net.URL;

public class VideoDetailActivity extends BaseActivity {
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
    private static final ExecutorService POSTER_EXECUTOR = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static final class EpisodeOption {
        final String code;
        final String title;
        final String url;

        EpisodeOption(String code, String title, String url) {
            this.code = code;
            this.title = title;
            this.url = url;
        }

        @Override public String toString() { return code + "  ·  " + title; }
    }

    private static final class SeasonOption {
        final String key;
        final int number;
        final List<EpisodeOption> episodes = new ArrayList<>();

        SeasonOption(String key, int number) {
            this.key = key;
            this.number = number;
        }

        @Override public String toString() {
            return number == 0 ? "Especiais" : String.format(Locale.ROOT, "Temporada %02d", number);
        }
    }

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
    private String selectedEpisodeCode = "";
    private String selectedEpisodeTitle = "";
    private TextView playButton;
    private TextView metadataText;
    private TextView synopsisText;
    private TextView ratingText;
    private TextView posterFallback;
    private ImageView posterImage;
    private LinearLayout episodeRows;
    private Spinner seasonSpinner;
    private Spinner episodeSpinner;
    private TextView selectedEpisodeLabel;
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
        startFocus(playButton);
        if (!mediaId.isEmpty()) {
            if ("Série".equals(kind)) loadSeriesEpisodes();
            else loadMovieDetails();
        }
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
        posterImage = new ImageView(this);
        posterImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        posterImage.setTag(posterUrl);
        poster.addView(posterImage, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        posterFallback = label(title.toUpperCase(Locale.ROOT), 18, WHITE, true);
        posterFallback.setGravity(Gravity.CENTER);
        posterFallback.setPadding(dp(6), dp(8), dp(6), dp(8));
        posterFallback.setBackgroundColor(0x55000000);
        poster.addView(posterFallback, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (!posterUrl.isEmpty()) loadPosterImage(posterUrl);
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
        ratingText = label("", 14, ACCENT, true);
        ratingText.setVisibility(View.GONE);
        titleLine.addView(ratingText);
        updateRating();
        details.addView(titleLine);

        metadataText = label(genre, 12, Color.rgb(218, 219, 225), true);
        LinearLayout.LayoutParams metadataParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        metadataParams.topMargin = dp(7);
        details.addView(metadataText, metadataParams);

        synopsisText = label(description.isEmpty()
                ? "Detalhes deste conteúdo indisponíveis." : description, 14, WHITE, true);
        synopsisText.setMaxLines(5);
        synopsisText.setLineSpacing(dp(2), 1f);
        LinearLayout.LayoutParams synopsisParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        synopsisParams.topMargin = dp(8);
        details.addView(synopsisText, synopsisParams);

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
            episodeRows.setOrientation(LinearLayout.VERTICAL);
            episodeRows.setPadding(dp(2), dp(3), dp(2), 0);

            LinearLayout selectors = new LinearLayout(this);
            selectors.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout.LayoutParams selectorsParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
            episodeRows.addView(selectors, selectorsParams);

            LinearLayout seasonColumn = new LinearLayout(this);
            seasonColumn.setOrientation(LinearLayout.VERTICAL);
            seasonColumn.setPadding(0, 0, dp(6), 0);
            selectors.addView(seasonColumn, new LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.MATCH_PARENT, 1));
            TextView seasonCaption = label("TEMPORADA", 9, ACCENT, true);
            seasonColumn.addView(seasonCaption);
            seasonSpinner = new Spinner(this);
            seasonSpinner.setFocusable(true);
            seasonSpinner.setBackgroundTintList(android.content.res.ColorStateList.valueOf(
                    Color.rgb(120, 123, 140)));
            seasonSpinner.setPopupBackgroundDrawable(rounded(Color.rgb(38, 40, 53), dp(6)));
            seasonColumn.addView(seasonSpinner, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));

            LinearLayout episodeColumn = new LinearLayout(this);
            episodeColumn.setOrientation(LinearLayout.VERTICAL);
            episodeColumn.setPadding(dp(6), 0, 0, 0);
            selectors.addView(episodeColumn, new LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.MATCH_PARENT, 2));
            TextView episodeCaption = label("EPISÓDIO", 9, ACCENT, true);
            episodeColumn.addView(episodeCaption);
            episodeSpinner = new Spinner(this);
            episodeSpinner.setFocusable(true);
            episodeSpinner.setBackgroundTintList(android.content.res.ColorStateList.valueOf(
                    Color.rgb(120, 123, 140)));
            episodeSpinner.setPopupBackgroundDrawable(rounded(Color.rgb(38, 40, 53), dp(6)));
            episodeColumn.addView(episodeSpinner, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));

            selectedEpisodeLabel = label("A carregar temporadas e episódios…", 11,
                    Color.rgb(215, 217, 226), true);
            LinearLayout.LayoutParams selectedParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(22));
            selectedParams.topMargin = dp(3);
            episodeRows.addView(selectedEpisodeLabel, selectedParams);

            seasonSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                @Override public void onItemSelected(AdapterView<?> parent, View view,
                                                     int position, long id) {
                    SeasonOption season = (SeasonOption) parent.getItemAtPosition(position);
                    populateEpisodeSpinner(season);
                }
                @Override public void onNothingSelected(AdapterView<?> parent) { }
            });
            episodeSpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
                @Override public void onItemSelected(AdapterView<?> parent, View view,
                                                     int position, long id) {
                    EpisodeOption episode = (EpisodeOption) parent.getItemAtPosition(position);
                    selectEpisode(episode);
                }
                @Override public void onNothingSelected(AdapterView<?> parent) { }
            });

            LinearLayout.LayoutParams episodeParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(76));
            episodeParams.topMargin = dp(4);
            page.addView(episodeRows, episodeParams);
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
        intent.putExtra(PlayerActivity.EXTRA_MEDIA_KIND, "vod");
        if ("Série".equals(kind) && !selectedEpisodeCode.isEmpty()) {
            intent.putExtra(PlayerActivity.EXTRA_EPISODE_CODE, selectedEpisodeCode);
            intent.putExtra(PlayerActivity.EXTRA_EPISODE_TITLE, selectedEpisodeTitle);
        }
        startActivity(intent);
    }

    private void loadMovieDetails() {
        IptvVideoLoader.loadMovieInfo(this, mediaId, (info, error) -> {
            if (info != null) applyFullDetails(info);
        });
    }

    private void applyFullDetails(JSONObject response) {
        JSONObject info = response.optJSONObject("info");
        if (info == null) info = response;

        String fullGenre = firstInfoValue(info, response, "genre", "category");
        String releaseDate = firstInfoValue(info, response, "releasedate", "releaseDate",
                "release_date", "year");
        String duration = firstInfoValue(info, response, "duration", "runtime");
        String director = firstInfoValue(info, response, "director");
        String cast = firstInfoValue(info, response, "cast", "actors");
        String plot = firstInfoValue(info, response, "plot", "description", "overview");
        String fullPoster = firstInfoValue(info, response, "movie_image", "cover_big", "cover",
                "stream_icon", "poster");
        String fullRating = firstInfoValue(info, response, "rating", "rating_5based", "tmdb_rating");

        if (!fullGenre.isEmpty()) genre = fullGenre;
        List<String> metadata = new ArrayList<>();
        if (!genre.isEmpty()) metadata.add(genre);
        if (!releaseDate.isEmpty()) metadata.add(releaseDate);
        if (!duration.isEmpty()) metadata.add(duration);
        if (!director.isEmpty()) metadata.add("Realização: " + director);
        if (metadataText != null && !metadata.isEmpty()) metadataText.setText(join(metadata, "  ·  "));

        if (!plot.isEmpty()) description = plot;
        StringBuilder text = new StringBuilder(description.isEmpty()
                ? "Detalhes deste conteúdo indisponíveis." : description);
        if (!cast.isEmpty()) text.append("\n\nElenco: ").append(cast);
        if (synopsisText != null) synopsisText.setText(text.toString());

        if (!fullRating.isEmpty()) {
            try { rating = Float.parseFloat(fullRating); }
            catch (NumberFormatException ignored) { }
            updateRating();
        }
        if (!fullPoster.isEmpty() && !fullPoster.equals(posterUrl)) {
            posterUrl = fullPoster;
            if (posterImage != null) loadPosterImage(fullPoster);
        }
    }

    private String firstInfoValue(JSONObject info, JSONObject response, String... keys) {
        String value = firstString(info, keys);
        return value.isEmpty() ? firstString(response, keys) : value;
    }

    private String firstString(JSONObject object, String... keys) {
        for (String key : keys) {
            Object value = object.opt(key);
            if (value == null || value == JSONObject.NULL) continue;
            String text = String.valueOf(value).trim();
            if (!text.isEmpty() && !"null".equalsIgnoreCase(text) && !"0".equals(text)) return text;
        }
        return "";
    }

    private String join(List<String> values, String separator) {
        StringBuilder result = new StringBuilder();
        for (String value : values) {
            if (result.length() > 0) result.append(separator);
            result.append(value);
        }
        return result.toString();
    }

    private void updateRating() {
        if (ratingText == null) return;
        if (rating > 0) {
            ratingText.setText("★  " + String.format(Locale.ROOT, "%.1f", rating));
            ratingText.setVisibility(View.VISIBLE);
        }
    }

    private void loadPosterImage(String address) {
        if (posterImage == null || address == null || address.trim().isEmpty()) return;
        posterImage.setTag(address);
        POSTER_EXECUTOR.execute(() -> {
            android.graphics.Bitmap bitmap = null;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(address).openConnection();
                connection.setConnectTimeout(8_000);
                connection.setReadTimeout(8_000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
                android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
                options.inSampleSize = 2;
                try (java.io.InputStream input = connection.getInputStream()) {
                    bitmap = android.graphics.BitmapFactory.decodeStream(input, null, options);
                }
            } catch (Exception ignored) {
            } finally {
                if (connection != null) connection.disconnect();
            }
            android.graphics.Bitmap image = bitmap;
            if (image != null) MAIN.post(() -> {
                if (address.equals(posterImage.getTag())) {
                    posterImage.setImageBitmap(image);
                    posterFallback.setVisibility(View.GONE);
                }
            });
        });
    }

    private void loadSeriesEpisodes() {
        IptvVideoLoader.loadSeriesInfo(this, mediaId, (info, error) -> {
            if (info != null) applyFullDetails(info);
            if (error != null || info == null) {
                episodeRows.removeAllViews();
                episodeRows.addView(label(error == null ? "Não foi possível carregar episódios." : error,
                        11, Color.rgb(210, 212, 221), false));
                return;
            }
            JSONObject episodeMap = info.optJSONObject("episodes");
            if (episodeMap == null) {
                episodeRows.removeAllViews();
                episodeRows.addView(label("Esta série não tem episódios disponíveis.", 11,
                        Color.rgb(210, 212, 221), false));
                return;
            }
            List<String> seasonKeys = new ArrayList<>();
            java.util.Iterator<String> keys = episodeMap.keys();
            while (keys.hasNext()) seasonKeys.add(keys.next());
            Collections.sort(seasonKeys, (a, b) -> {
                try { return Integer.compare(Integer.parseInt(a), Integer.parseInt(b)); }
                catch (NumberFormatException ignored) { return a.compareTo(b); }
            });
            List<SeasonOption> seasonOptions = new ArrayList<>();
            for (String seasonKey : seasonKeys) {
                JSONArray episodes = episodeMap.optJSONArray(seasonKey);
                if (episodes == null) continue;
                int seasonNumber = numberFrom(seasonKey, 0);
                SeasonOption season = new SeasonOption(seasonKey, seasonNumber);
                for (int i = 0; i < episodes.length(); i++) {
                    JSONObject episode = episodes.optJSONObject(i);
                    if (episode == null) continue;
                    String episodeId = episode.optString("id", "");
                    if (episodeId.isEmpty()) continue;
                    String extension = episode.optString("container_extension", "mp4");
                    int episodeNumber = numberFrom(episode.optString("episode_num", ""), i + 1);
                    String episodeTitle = episode.optString("title", "Episódio " + episodeNumber);
                    String code = String.format(Locale.ROOT, "S%02dE%02d", seasonNumber, episodeNumber);
                    String url;
                    try { url = IptvVideoLoader.seriesStreamUrl(this, episodeId, extension); }
                    catch (Exception ignored) { url = ""; }
                    season.episodes.add(new EpisodeOption(code, episodeTitle, url));
                }
                if (!season.episodes.isEmpty()) seasonOptions.add(season);
            }
            if (seasonOptions.isEmpty()) {
                episodeRows.removeAllViews();
                episodeRows.addView(label("Esta série não tem episódios disponíveis.", 11,
                        Color.rgb(210, 212, 221), false));
                return;
            }

            ArrayAdapter<SeasonOption> seasonAdapter = new ArrayAdapter<>(this,
                    android.R.layout.simple_spinner_item, seasonOptions);
            seasonAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
            seasonSpinner.setAdapter(seasonAdapter);
            seasonSpinner.setSelection(0);
        });
    }

    private void populateEpisodeSpinner(SeasonOption season) {
        ArrayAdapter<EpisodeOption> episodeAdapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, season.episodes);
        episodeAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        episodeSpinner.setAdapter(episodeAdapter);
        episodeSpinner.setSelection(0);
    }

    private void selectEpisode(EpisodeOption episode) {
        if (episode == null) return;
        selectedEpisodeUrl = episode.url;
        selectedEpisodeCode = episode.code;
        selectedEpisodeTitle = episode.title;
        selectedEpisodeLabel.setText(episode.code + "  ·  " + episode.title);
        playButton.setText("▶  " + episode.code);
    }

    private int numberFrom(String value, int fallback) {
        if (value == null) return fallback;
        String digits = value.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return fallback;
        try { return Integer.parseInt(digits); }
        catch (NumberFormatException ignored) { return fallback; }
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
