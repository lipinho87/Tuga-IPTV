package pt.novoiptv.app;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.util.LruCache;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.HorizontalScrollView;
import android.widget.TextView;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;
import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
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
    private static final int HIGHLIGHT = Color.rgb(244, 171, 63);
    private static final int CARD_WIDTH = 172;
    private static final int CARD_GAP = 12;
    private static final ExecutorService POSTER_EXECUTOR = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static final int SEASON_SELECTED = Color.rgb(190, 31, 38);
    private static final int SOFT = Color.rgb(197, 200, 214);
    /** Most providers name episodes "Series - S01E02 - Title". */
    private static final java.util.regex.Pattern EPISODE_PREFIX = java.util.regex.Pattern.compile(
            "^.*?\\bS\\d{1,3}\\s*E\\d{1,4}\\b[\\s\\-–:.·|]*", java.util.regex.Pattern.CASE_INSENSITIVE);

    private static final class EpisodeOption {
        final String code;
        final int number;
        /** Empty when the provider only sends the episode number. */
        final String title;
        final String url;
        final String imageUrl;
        final int minutes;

        EpisodeOption(String code, int number, String title, String url, String imageUrl, int minutes) {
            this.code = code;
            this.number = number;
            this.title = title;
            this.url = url;
            this.imageUrl = imageUrl;
            this.minutes = minutes;
        }
    }

    private static final class SeasonOption {
        final int number;
        final List<EpisodeOption> episodes = new ArrayList<>();
        TextView button;

        SeasonOption(int number) {
            this.number = number;
        }
    }

    private static final class EpisodeCard {
        final EpisodeOption episode;
        LinearLayout view;
        FrameLayout thumbnail;
        ImageView image;
        TextView name;
        boolean requested;
        /** Read by the image threads, to skip cards that were scrolled away. */
        volatile boolean near;

        EpisodeCard(EpisodeOption episode) {
            this.episode = episode;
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
    private float seriesScale = 1f;
    private Typeface seriesFont;
    private Typeface seriesBoldFont;
    private LinearLayout seasonRow;
    private LinearLayout episodeRow;
    private HorizontalScrollView episodeScroll;
    private SeasonOption selectedSeason;
    private final List<EpisodeCard> episodeCards = new ArrayList<>();
    private ExecutorService episodeImageLoader;
    private final LruCache<String, Bitmap> episodeImages = new LruCache<String, Bitmap>(12 * 1024) {
        @Override protected int sizeOf(String address, Bitmap image) {
            return image.getByteCount() / 1024;
        }
    };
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
        if (isSeries()) buildSeriesScreen();
        else buildScreen();
        if (!mediaId.isEmpty()) {
            if (isSeries()) loadSeriesEpisodes();
            else loadMovieDetails();
        }
    }

    @Override
    protected void onDestroy() {
        if (episodeImageLoader != null) episodeImageLoader.shutdownNow();
        super.onDestroy();
    }

    private boolean isSeries() { return "Série".equals(kind); }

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
        TextView section = label("  Filme", 17,
                Color.rgb(220, 221, 229), true);
        top.addView(section);
        page.addView(top, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(38)));

        LinearLayout hero = new LinearLayout(this);
        hero.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams heroParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        page.addView(hero, heroParams);

        FrameLayout poster = createPoster(dp(5), 18 * uiScale, Typeface.DEFAULT_BOLD);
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
        playButton.setOnClickListener(v -> play(streamUrl));
        actions.addView(playButton, new LinearLayout.LayoutParams(dp(112), dp(36)));
        TextView trailer = action("▷  Trailer");
        trailer.setOnClickListener(v -> showTrailerMessage());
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

        setContentView(page);
    }

    private FrameLayout createPoster(int radius, float fallbackSizeSp, Typeface font) {
        FrameLayout poster = new FrameLayout(this);
        GradientDrawable background = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xff174951, 0xff283a53, 0xff171326});
        background.setCornerRadius(radius);
        poster.setBackground(background);
        posterImage = new ImageView(this);
        posterImage.setScaleType(ImageView.ScaleType.CENTER_CROP);
        poster.addView(posterImage, new FrameLayout.LayoutParams(-1, -1));
        posterFallback = new TextView(this);
        posterFallback.setText(title.toUpperCase(Locale.ROOT));
        posterFallback.setTextColor(WHITE);
        posterFallback.setTextSize(fallbackSizeSp);
        posterFallback.setTypeface(font);
        posterFallback.setGravity(Gravity.CENTER);
        posterFallback.setPadding(dp(6), dp(8), dp(6), dp(8));
        posterFallback.setBackgroundColor(0x55000000);
        poster.addView(posterFallback, new FrameLayout.LayoutParams(-1, -1));
        if (!posterUrl.isEmpty()) loadPosterImage(posterUrl);
        return poster;
    }

    /** Series on top, seasons as buttons and the episodes of one season as cards that move sideways. */
    private void buildSeriesScreen() {
        // The design fills a screen 392 dp high; larger screens get everything larger.
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        seriesScale = Math.max(0.7f, Math.min(1.6f, heightDp / 392f));
        seriesFont = Typeface.createFromAsset(getAssets(), "fonts/plus-jakarta-sans-500.ttf");
        seriesBoldFont = Typeface.createFromAsset(getAssets(), "fonts/plus-jakarta-sans-800.ttf");
        episodeImageLoader = Executors.newFixedThreadPool(2);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(0, sdp(16), 0, sdp(8));
        page.setBackground(new GlowDrawable(Color.rgb(15, 17, 34), Color.rgb(15, 17, 34), 0)
                .glow(0f, 0f, 0.54f, 0.6f, Color.rgb(38, 44, 92))
                .glow(1f, 1f, 0.42f, 0.5f, Color.rgb(20, 48, 68)));

        LinearLayout hero = new LinearLayout(this);
        hero.setPadding(sdp(22), 0, sdp(22), 0);
        page.addView(hero, new LinearLayout.LayoutParams(-1, 0, 1));

        TextView back = seriesLabel("‹", 29, WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setIncludeFontPadding(false);
        back.setPadding(0, 0, sdp(2), sdp(4));
        back.setContentDescription(AppLanguage.text(this, "Voltar"));
        onSeriesAction(back, this::finish, Color.rgb(47, 49, 62), 20);
        hero.addView(back, new LinearLayout.LayoutParams(sdp(40), sdp(40)));

        FrameLayout poster = createPoster(sdp(10), 14 * seriesScale, seriesBoldFont);
        poster.setClipToOutline(true);
        LinearLayout.LayoutParams posterParams = new LinearLayout.LayoutParams(sdp(118), -1);
        posterParams.leftMargin = sdp(18);
        hero.addView(poster, posterParams);

        LinearLayout details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams detailsParams = new LinearLayout.LayoutParams(0, -1, 1);
        detailsParams.leftMargin = sdp(18);
        hero.addView(details, detailsParams);

        TextView heading = seriesLabel("", 23, WHITE, true);
        heading.setText(title);
        singleLine(heading);
        details.addView(heading, new LinearLayout.LayoutParams(-1, -2));
        metadataText = seriesLabel("", 12, SOFT, false);
        singleLine(metadataText);
        LinearLayout.LayoutParams metadataParams = new LinearLayout.LayoutParams(-1, -2);
        metadataParams.topMargin = sdp(3);
        details.addView(metadataText, metadataParams);
        showSeriesMetadata("");

        synopsisText = seriesLabel("Detalhes deste conteúdo indisponíveis.", 12.5f,
                Color.rgb(226, 228, 238), false);
        if (!description.isEmpty()) synopsisText.setText(description);
        synopsisText.setMaxLines(3);
        synopsisText.setEllipsize(TextUtils.TruncateAt.END);
        synopsisText.setMaxWidth(sdp(580));
        LinearLayout.LayoutParams synopsisParams = new LinearLayout.LayoutParams(-2, 0, 1);
        synopsisParams.topMargin = sdp(5);
        details.addView(synopsisText, synopsisParams);

        LinearLayout actions = new LinearLayout(this);
        details.addView(actions, new LinearLayout.LayoutParams(-1, sdp(42)));
        playButton = seriesButton(actions, playLabel(""), Color.rgb(26, 18, 4), HIGHLIGHT,
                () -> play(selectedEpisodeUrl));
        favoriteButton = seriesButton(actions, favoriteLabel(), WHITE, Color.rgb(47, 49, 62), () -> {
            favorite = UserMediaStore.toggleFavorite(this,
                    UserMediaStore.videoItem(kind, title, genre));
            favoriteButton.setText(favoriteLabel());
        });
        seriesButton(actions, "Trailer", WHITE, Color.rgb(47, 49, 62), this::showTrailerMessage);

        HorizontalScrollView seasonScroll = sideScroller();
        seasonRow = new LinearLayout(this);
        seasonRow.setGravity(Gravity.CENTER_VERTICAL);
        seasonRow.setPadding(sdp(22), 0, sdp(22), 0);
        seasonScroll.addView(seasonRow, new FrameLayout.LayoutParams(-2, -1));
        LinearLayout.LayoutParams seasonParams = new LinearLayout.LayoutParams(-1, sdp(36));
        seasonParams.topMargin = sdp(12);
        page.addView(seasonScroll, seasonParams);

        episodeScroll = sideScroller();
        episodeRow = new LinearLayout(this);
        episodeRow.setPadding(sdp(22), 0, sdp(22 - CARD_GAP), 0);
        episodeScroll.addView(episodeRow, new FrameLayout.LayoutParams(-2, -1));
        episodeScroll.setOnScrollChangeListener((v, x, y, oldX, oldY) -> loadNearbyImages());
        episodeScroll.addOnLayoutChangeListener((v, left, top, right, bottom,
                oldLeft, oldTop, oldRight, oldBottom) -> loadNearbyImages());
        LinearLayout.LayoutParams episodeParams = new LinearLayout.LayoutParams(-1, sdp(128));
        episodeParams.topMargin = sdp(12);
        page.addView(episodeScroll, episodeParams);

        showSeriesStatus("A carregar temporadas e episódios…");
        setContentView(page);
    }

    private HorizontalScrollView sideScroller() {
        HorizontalScrollView scroller = new HorizontalScrollView(this);
        scroller.setHorizontalScrollBarEnabled(false);
        scroller.setFocusable(false);
        return scroller;
    }

    private TextView seriesButton(LinearLayout row, String text, int textColor, int color, Runnable action) {
        TextView button = seriesLabel("", 13, textColor, true);
        button.setText(AppLanguage.text(this, text));
        button.setGravity(Gravity.CENTER);
        button.setSingleLine(true);
        button.setPadding(sdp(17), 0, sdp(17), 0);
        onSeriesAction(button, action, color, 21);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -1);
        if (row.getChildCount() > 0) params.leftMargin = sdp(8);
        row.addView(button, params);
        return button;
    }

    /** Round button with an outline when a TV remote moves to it. */
    private void onSeriesAction(View view, Runnable action, int color, int radius) {
        view.setFocusable(true);
        view.setOnClickListener(v -> action.run());
        GradientDrawable background = new GradientDrawable();
        background.setColor(color);
        background.setCornerRadius(sdp(radius));
        view.setBackground(background);
        view.setOnFocusChangeListener((v, focused) ->
                background.setStroke(focused ? sdp(2) : 0, color == HIGHLIGHT ? WHITE : HIGHLIGHT));
    }

    private String playLabel(String episode) {
        String label = "▶\uFE0E  " + AppLanguage.text(this, "Reproduzir");
        return episode.isEmpty() ? label : label + " " + episode;
    }

    private String favoriteLabel() {
        return (favorite ? "♥\uFE0E  " : "♡  ") + AppLanguage.text(this, "Favoritos");
    }

    /** "T1 E3", or "Especial 3" for the episodes outside the seasons. */
    private String shortCode(EpisodeOption episode) {
        if (selectedSeason.number == 0) return AppLanguage.text(this, "Especial") + " " + episode.number;
        return AppLanguage.text(this, "Temporada").charAt(0) + "" + selectedSeason.number
                + " E" + episode.number;
    }

    private void showSeriesStatus(String text) {
        seasonRow.removeAllViews();
        episodeRow.removeAllViews();
        episodeCards.clear();
        seasonRow.addView(seriesLabel(text, 13, SOFT, false));
    }

    private void showSeriesMetadata(String releaseDate) {
        SpannableStringBuilder text = new SpannableStringBuilder();
        if (rating > 0) {
            text.append("★ ").append(String.format(Locale.ROOT, "%.1f", rating));
            text.setSpan(new ForegroundColorSpan(HIGHLIGHT), 0, text.length(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        String year = releaseDate.matches("\\d{4}-.*") ? releaseDate.substring(0, 4) : releaseDate;
        for (String part : new String[]{genre, year}) {
            if (part.isEmpty()) continue;
            if (text.length() > 0) text.append("  ·  ");
            text.append(part);
        }
        metadataText.setText(text);
    }

    private void showSeasons(List<SeasonOption> seasons) {
        seasonRow.removeAllViews();
        for (SeasonOption season : seasons) {
            season.button = seriesButton(seasonRow, season.number == 0 ? "Especiais"
                    : AppLanguage.text(this, "Temporada") + " " + season.number, SOFT,
                    Color.rgb(37, 40, 62), () -> selectSeason(season));
        }
        selectSeason(seasons.get(0));
    }

    private void selectSeason(SeasonOption season) {
        if (season == selectedSeason) return;
        if (selectedSeason != null) paintSeason(selectedSeason, false);
        selectedSeason = season;
        paintSeason(season, true);
        for (EpisodeCard card : episodeCards) card.near = false;
        episodeCards.clear();
        episodeRow.removeAllViews();
        for (EpisodeOption episode : season.episodes) addEpisodeCard(episode);
        episodeScroll.scrollTo(0, 0);
        selectEpisode(season.episodes.get(0));
        loadNearbyImages();
    }

    private void paintSeason(SeasonOption season, boolean selected) {
        ((GradientDrawable) season.button.getBackground())
                .setColor(selected ? SEASON_SELECTED : Color.rgb(37, 40, 62));
        season.button.setTextColor(selected ? WHITE : SOFT);
        season.button.setSelected(selected);
    }

    private void addEpisodeCard(EpisodeOption episode) {
        EpisodeCard card = new EpisodeCard(episode);
        card.view = new LinearLayout(this);
        card.view.setOrientation(LinearLayout.VERTICAL);
        card.view.setFocusable(true);
        card.view.setOnFocusChangeListener((v, focused) -> { if (focused) selectEpisode(episode); });
        card.view.setOnClickListener(v -> {
            selectEpisode(episode);
            play(episode.url);
        });

        card.thumbnail = new FrameLayout(this);
        GradientDrawable background = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{Color.rgb(48, 54, 95), Color.rgb(26, 47, 66)});
        background.setCornerRadius(sdp(8));
        card.thumbnail.setBackground(background);
        card.thumbnail.setClipToOutline(true);
        TextView number = seriesLabel(String.valueOf(episode.number), 30, Color.rgb(223, 227, 245), true);
        card.thumbnail.addView(number, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        card.image = new ImageView(this);
        card.image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        card.thumbnail.addView(card.image, new FrameLayout.LayoutParams(-1, -1));
        if (episode.minutes > 0) {
            TextView duration = seriesLabel(episode.minutes + " min", 11, WHITE, true);
            duration.setIncludeFontPadding(false);
            duration.setPadding(sdp(6), sdp(2), sdp(6), sdp(2));
            GradientDrawable tag = new GradientDrawable();
            tag.setColor(0xBB000000);
            tag.setCornerRadius(sdp(4));
            duration.setBackground(tag);
            FrameLayout.LayoutParams durationParams = new FrameLayout.LayoutParams(-2, -2,
                    Gravity.BOTTOM | Gravity.END);
            durationParams.setMargins(0, 0, sdp(6), sdp(6));
            card.thumbnail.addView(duration, durationParams);
        }
        card.view.addView(card.thumbnail, new LinearLayout.LayoutParams(-1, sdp(97)));

        card.name = seriesLabel("", 13, WHITE, true);
        card.name.setText(episode.title.isEmpty()
                ? AppLanguage.text(this, "Episódio") + " " + episode.number
                : episode.number + ". " + episode.title);
        singleLine(card.name);
        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(-1, -2);
        nameParams.topMargin = sdp(6);
        card.view.addView(card.name, nameParams);

        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(sdp(CARD_WIDTH), -1);
        params.rightMargin = sdp(CARD_GAP);
        episodeRow.addView(card.view, params);
        episodeCards.add(card);
    }

    /** Loads the images on screen and one screen to each side, and frees the others. */
    private void loadNearbyImages() {
        if (isDestroyed()) return;
        int screen = getResources().getDisplayMetrics().widthPixels;
        int step = sdp(CARD_WIDTH) + sdp(CARD_GAP);
        int from = episodeScroll.getScrollX() - screen;
        int to = episodeScroll.getScrollX() + 2 * screen;
        for (int i = 0; i < episodeCards.size(); i++) {
            EpisodeCard card = episodeCards.get(i);
            if (card.episode.imageUrl.isEmpty()) continue;
            card.near = (i + 1) * step > from && i * step < to;
            if (!card.near) {
                card.image.setImageDrawable(null);
                card.requested = false;
            } else if (!card.requested) {
                card.requested = true;
                loadEpisodeImage(card);
            }
        }
    }

    private void loadEpisodeImage(EpisodeCard card) {
        String address = card.episode.imageUrl;
        Bitmap cached = episodeImages.get(address);
        if (cached != null) {
            card.image.setImageBitmap(cached);
            return;
        }
        int width = sdp(CARD_WIDTH);
        episodeImageLoader.execute(() -> {
            if (!card.near) return;
            Bitmap image = downloadImage(address, width);
            if (image != null) MAIN.post(() -> {
                episodeImages.put(address, image);
                if (card.near) card.image.setImageBitmap(image);
            });
        });
    }

    private void play(String url) {
        if (url.isEmpty()) {
            showMessage("Reprodução", "Seleciona um episódio ou confirma se a lista fornece o endereço de vídeo.");
        } else openPlayer(url);
    }

    private void showTrailerMessage() {
        showMessage("Trailer",
                "O trailer ficará disponível quando existir um endereço associado a este título.");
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
        if (isSeries() && !selectedEpisodeCode.isEmpty()) {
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
        if (!isSeries() && !metadata.isEmpty()) metadataText.setText(join(metadata, "  ·  "));

        if (!plot.isEmpty()) description = plot;
        StringBuilder text = new StringBuilder(description.isEmpty()
                ? "Detalhes deste conteúdo indisponíveis." : description);
        if (!cast.isEmpty()) text.append(isSeries() ? "\n" : "\n\n").append("Elenco: ").append(cast);
        if (synopsisText != null) synopsisText.setText(text.toString());

        if (!fullRating.isEmpty()) {
            try { rating = Float.parseFloat(fullRating); }
            catch (NumberFormatException ignored) { }
            updateRating();
        }
        if (isSeries()) showSeriesMetadata(releaseDate);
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
        int width = isSeries() ? sdp(118) : dp(142);
        POSTER_EXECUTOR.execute(() -> {
            Bitmap image = downloadImage(address, width);
            if (image != null) MAIN.post(() -> {
                if (address.equals(posterImage.getTag())) {
                    posterImage.setImageBitmap(image);
                    posterFallback.setVisibility(View.GONE);
                }
            });
        });
    }

    /** Reduced while decoding, to the smallest size that still fills the given width. */
    private static Bitmap downloadImage(String address, int width) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(8_000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
            ByteArrayOutputStream content = new ByteArrayOutputStream();
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[16 * 1024];
                for (int read; (read = input.read(buffer)) > 0; ) content.write(buffer, 0, read);
            }
            byte[] data = content.toByteArray();
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, options);
            options.inJustDecodeBounds = false;
            options.inSampleSize = 1;
            while (options.outWidth / (options.inSampleSize * 2) >= width) options.inSampleSize *= 2;
            return BitmapFactory.decodeByteArray(data, 0, data.length, options);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void loadSeriesEpisodes() {
        IptvVideoLoader.loadSeriesInfo(this, mediaId, (info, error) -> {
            if (isDestroyed()) return;
            if (info != null) applyFullDetails(info);
            if (error != null || info == null) {
                showSeriesStatus(error == null ? "Não foi possível carregar episódios." : error);
                return;
            }
            JSONObject episodeMap = info.optJSONObject("episodes");
            if (episodeMap == null) {
                showSeriesStatus("Esta série não tem episódios disponíveis.");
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
                SeasonOption season = new SeasonOption(seasonNumber);
                for (int i = 0; i < episodes.length(); i++) {
                    JSONObject episode = episodes.optJSONObject(i);
                    if (episode == null) continue;
                    String episodeId = episode.optString("id", "");
                    if (episodeId.isEmpty()) continue;
                    String extension = episode.optString("container_extension", "mp4");
                    int episodeNumber = numberFrom(episode.optString("episode_num", ""), i + 1);
                    String episodeTitle = episodeTitle(episode.optString("title", ""), episodeNumber);
                    JSONObject details = episode.optJSONObject("info");
                    if (details == null) details = new JSONObject();
                    String code = String.format(Locale.ROOT, "S%02dE%02d", seasonNumber, episodeNumber);
                    String url;
                    try { url = IptvVideoLoader.seriesStreamUrl(this, episodeId, extension); }
                    catch (Exception ignored) { url = ""; }
                    season.episodes.add(new EpisodeOption(code, episodeNumber, episodeTitle, url,
                            firstString(details, "movie_image", "cover_big"), minutesOf(details)));
                }
                if (!season.episodes.isEmpty()) seasonOptions.add(season);
            }
            if (seasonOptions.isEmpty()) {
                showSeriesStatus("Esta série não tem episódios disponíveis.");
                return;
            }

            // Specials are season 0, but nobody starts a series there.
            if (seasonOptions.get(0).number == 0) seasonOptions.add(seasonOptions.remove(0));
            showSeasons(seasonOptions);
        });
    }

    /** Title without the series name and code, or empty when nothing else is left. */
    private static String episodeTitle(String value, int number) {
        String text = EPISODE_PREFIX.matcher(value.trim()).replaceFirst("").trim();
        return text.equalsIgnoreCase("null") || text.equals(String.valueOf(number))
                || text.matches("(?i)epis[oó]d(io|e)\\s*0*" + number) ? "" : text;
    }

    private int minutesOf(JSONObject details) {
        int seconds = details.optInt("duration_secs", 0);
        if (seconds <= 0) {
            String[] parts = details.optString("duration", "").trim().split(":");
            if (parts.length == 3) {
                seconds = numberFrom(parts[0], 0) * 3600 + numberFrom(parts[1], 0) * 60
                        + numberFrom(parts[2], 0);
            }
        }
        return seconds <= 0 ? 0 : Math.max(1, Math.round(seconds / 60f));
    }

    private void selectEpisode(EpisodeOption episode) {
        selectedEpisodeUrl = episode.url;
        selectedEpisodeCode = episode.code;
        selectedEpisodeTitle = episode.title.isEmpty()
                ? AppLanguage.text(this, "Episódio") + " " + episode.number : episode.title;
        playButton.setText(playLabel(shortCode(episode)));
        for (EpisodeCard card : episodeCards) {
            boolean selected = card.episode == episode;
            card.view.setSelected(selected);
            card.name.setTextColor(selected ? HIGHLIGHT : WHITE);
            GradientDrawable border = null;
            if (selected) {
                border = new GradientDrawable();
                border.setCornerRadius(sdp(8));
                border.setStroke(sdp(3), HIGHLIGHT);
            }
            card.thumbnail.setForeground(border);
        }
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

    private TextView seriesLabel(String value, float size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(AppLanguage.text(this, value));
        text.setTextColor(color);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, size * seriesScale);
        text.setTypeface(bold ? seriesBoldFont : seriesFont);
        return text;
    }

    private static void singleLine(TextView text) {
        text.setSingleLine(true);
        text.setEllipsize(TextUtils.TruncateAt.END);
    }

    private int sdp(int value) {
        return Math.round(value * seriesScale * getResources().getDisplayMetrics().density);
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
