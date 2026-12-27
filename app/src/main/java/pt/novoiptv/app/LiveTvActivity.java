package pt.novoiptv.app;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class LiveTvActivity extends BaseActivity {
    private static final int BG = Color.rgb(15, 17, 34);
    private static final int ROW = Color.rgb(48, 49, 56);
    private static final int SELECTED = Color.rgb(190, 31, 38);
    private static final int ACCENT = Color.rgb(244, 171, 63);
    private static final int WHITE = Color.WHITE;
    private static final int CHANNEL_PAGE_SIZE = 120;
    private float uiScale = 1f;
    private String selectedCategory = "Todas";
    private IptvPlaylistLoader.Channel selectedChannel;
    private final List<IptvPlaylistLoader.Channel> channels = new ArrayList<>();
    private boolean loadingChannels;
    private String channelLoadError = "";
    private String activePlaylistName = "";
    private IptvPlaylistLoader.Result activePlaylist;
    private final List<IptvEpgLoader.Programme> epgProgrammes = new ArrayList<>();
    private boolean loadingEpg;
    private String epgError = "";
    private EditText categorySearch;
    private EditText channelSearch;
    private LinearLayout categoryRows;
    private LinearLayout channelRows;
    private ScrollView channelScroll;
    private final List<IptvPlaylistLoader.Channel> filteredChannels = new ArrayList<>();
    private int renderedChannelCount;
    private boolean appendingChannelRows;
    private TextView loadMoreChannels;
    private LinearLayout rightPanel;
    private ExoPlayer previewPlayer;
    private PlayerView previewPlayerView;
    private androidx.media3.common.Player.Listener previewListener;
    private boolean openingPlayer;
    private TextView previewStatus;
    private TextView previewProgramme;
    private TextView favoriteButton;
    private boolean showingGuide;
    private View epgButton;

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
        IptvPlaylistLoader.Result cached = IptvPlaylistLoader.peekActive(this);
        if (cached != null) {
            activePlaylist = cached;
            activePlaylistName = cached.playlistName;
            channels.addAll(cached.channels);
            selectedChannel = channels.isEmpty() ? null : channels.get(0);
        }
        handleBack();
        buildScreen();
        startFocus(selectedChannel == null ? rightPanel : channelRows);
        if (selectedChannel != null) loadEpg();
        if (cached == null) {
            loadActivePlaylist();
        } else {
            IptvPlaylistLoader.preloadActive(this, (result, error) -> {
                if (result == null || result == activePlaylist) return;
                activePlaylist = result;
                activePlaylistName = result.playlistName;
                channels.clear();
                channels.addAll(result.channels);
                selectedChannel = channels.isEmpty() ? null : channels.get(0);
                epgProgrammes.clear();
                epgError = "";
                loadingEpg = false;
                renderCategories(categorySearch.getText().toString());
                renderChannels(channelSearch.getText().toString());
                renderPreview();
                loadEpg();
            });
        }
    }

    private void buildScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(6), dp(6), dp(6), dp(6));
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = label("‹", 32, WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(Color.rgb(47, 49, 62), dp(24)));
        back.setOnClickListener(v -> finish());
        header.addView(back, new LinearLayout.LayoutParams(dp(38), dp(38)));
        TextView title = label("TV ao vivo", 19, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        titleParams.leftMargin = dp(12);
        header.addView(title, titleParams);
        TextView live = label("●", 12, Color.rgb(40, 215, 160), true);
        live.setGravity(Gravity.CENTER);
        header.addView(live, new LinearLayout.LayoutParams(dp(30), dp(38)));
        page.addView(header, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44)));

        View divider = new View(this);
        divider.setBackgroundColor(Color.rgb(83, 85, 99));
        page.addView(divider, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(1)));

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams bodyParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        bodyParams.topMargin = dp(4);
        page.addView(body, bodyParams);

        LinearLayout categoryColumn = new LinearLayout(this);
        categoryColumn.setOrientation(LinearLayout.VERTICAL);
        body.addView(categoryColumn, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1.02f));
        categorySearch = searchField("Pesquisar categoria");
        categoryColumn.addView(categorySearch, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));
        categoryRows = new LinearLayout(this);
        categoryRows.setOrientation(LinearLayout.VERTICAL);
        ScrollView categoryScroll = new ScrollView(this);
        categoryScroll.setFillViewport(false);
        categoryScroll.addView(categoryRows);
        LinearLayout.LayoutParams categoryScrollParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        categoryScrollParams.topMargin = dp(5);
        categoryColumn.addView(categoryScroll, categoryScrollParams);

        LinearLayout channelColumn = new LinearLayout(this);
        channelColumn.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams channelColumnParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1.02f);
        channelColumnParams.leftMargin = dp(4);
        body.addView(channelColumn, channelColumnParams);
        channelSearch = searchField("Pesquisar canais");
        channelColumn.addView(channelSearch, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));
        channelRows = new LinearLayout(this);
        channelRows.setOrientation(LinearLayout.VERTICAL);
        channelScroll = new ScrollView(this);
        channelScroll.setFillViewport(false);
        channelScroll.addView(channelRows);
        LinearLayout.LayoutParams channelScrollParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        channelScrollParams.topMargin = dp(5);
        channelColumn.addView(channelScroll, channelScrollParams);
        channelScroll.setOnScrollChangeListener((View view, int x, int y, int oldX, int oldY) -> {
            if (y + channelScroll.getHeight() >= channelRows.getHeight() - dp(80)) {
                appendChannelPage();
            }
        });

        rightPanel = new LinearLayout(this);
        rightPanel.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams rightParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 2.04f);
        rightParams.leftMargin = dp(4);
        body.addView(rightPanel, rightParams);

        categorySearch.addTextChangedListener(searchWatcher(true));
        channelSearch.addTextChangedListener(searchWatcher(false));
        renderCategories("");
        renderChannels("");
        renderPreview();
        setContentView(page);
    }

    private void renderCategories(String query) {
        if (categoryRows != null) TvFocus.keep(categoryRows, () -> drawCategories(query));
    }

    private void drawCategories(String query) {
        categoryRows.removeAllViews();
        Map<String, Integer> counts = new LinkedHashMap<>();
        counts.put("Todas", channels.size());
        for (IptvPlaylistLoader.Channel channel : channels) {
            counts.put(channel.category, counts.containsKey(channel.category)
                    ? counts.get(channel.category) + 1 : 1);
        }
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            String name = entry.getKey();
            if (!name.toLowerCase(java.util.Locale.ROOT)
                    .contains(query.toLowerCase(java.util.Locale.ROOT))) continue;
            TextView row = label(name + "   " + entry.getValue(), 12, WHITE, true);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(9), 0, dp(8), 0);
            row.setSingleLine(true);
            row.setBackground(rounded(name.equals(selectedCategory) ? SELECTED : ROW, dp(5)));
            row.setOnClickListener(v -> {
                selectedCategory = name;
                renderCategories(categorySearch.getText().toString());
                renderChannels(channelSearch.getText().toString());
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(28));
            params.bottomMargin = dp(3);
            categoryRows.addView(row, params);
        }
    }

    private void renderChannels(String query) {
        if (channelRows != null) TvFocus.keep(channelRows, () -> drawChannels(query));
    }

    private void drawChannels(String query) {
        channelRows.removeAllViews();
        filteredChannels.clear();
        renderedChannelCount = 0;
        loadMoreChannels = null;
        for (IptvPlaylistLoader.Channel channel : channels) {
            String name = channel.name;
            if (!"Todas".equals(selectedCategory) && !channel.category.equals(selectedCategory)) continue;
            if (!name.toLowerCase(java.util.Locale.ROOT)
                    .contains(query.toLowerCase(java.util.Locale.ROOT))) continue;
            filteredChannels.add(channel);
        }
        if (filteredChannels.isEmpty()) {
            String text = loadingChannels ? "A carregar canais…"
                    : !channelLoadError.isEmpty() ? channelLoadError
                    : channels.isEmpty() ? "Sem canais. Adiciona ou ativa uma lista IPTV."
                    : "Não foram encontrados canais.";
            TextView empty = label(text, 13,
                    Color.rgb(195, 197, 205), false);
            empty.setGravity(Gravity.CENTER_VERTICAL);
            empty.setPadding(dp(8), dp(6), dp(8), dp(6));
            channelRows.addView(empty, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(72)));
            return;
        }
        appendChannelPage();
        if (channelScroll != null) channelScroll.scrollTo(0, 0);
    }

    private void appendChannelPage() {
        if (appendingChannelRows || channelRows == null
                || renderedChannelCount >= filteredChannels.size()) return;
        appendingChannelRows = true;
        if (loadMoreChannels != null) {
            channelRows.removeView(loadMoreChannels);
            loadMoreChannels = null;
        }
        int end = Math.min(renderedChannelCount + CHANNEL_PAGE_SIZE, filteredChannels.size());
        while (renderedChannelCount < end) {
            IptvPlaylistLoader.Channel channel = filteredChannels.get(renderedChannelCount++);
            TextView row = label("▮  " + channel.name, 12, WHITE, true);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), 0, dp(6), 0);
            row.setSingleLine(true);
            row.setEllipsize(android.text.TextUtils.TruncateAt.END);
            row.setTag(channel);
            row.setBackground(rounded(channel == selectedChannel ? SELECTED : ROW, dp(5)));
            row.setOnClickListener(v -> {
                if (tv && channel == selectedChannel && !showingGuide) {
                    openPlayer();
                    return;
                }
                selectedChannel = channel;
                showingGuide = false;
                epgProgrammes.clear();
                epgError = "";
                loadingEpg = false;
                UserMediaStore.addHistory(this, UserMediaStore.channelItem(channel));
                updateSelectedChannelRow();
                renderPreview();
                loadEpg();
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(28));
            params.bottomMargin = dp(3);
            channelRows.addView(row, params);
        }
        if (renderedChannelCount < filteredChannels.size()) {
            loadMoreChannels = label("A carregar mais canais…  " + renderedChannelCount
                    + " / " + filteredChannels.size(), 10, Color.rgb(195, 197, 205), false);
            loadMoreChannels.setGravity(Gravity.CENTER);
            channelRows.addView(loadMoreChannels, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(32)));
        }
        appendingChannelRows = false;
    }

    private void updateSelectedChannelRow() {
        for (int i = 0; i < channelRows.getChildCount(); i++) {
            View child = channelRows.getChildAt(i);
            Object tag = child.getTag();
            if (tag instanceof IptvPlaylistLoader.Channel) {
                child.setBackground(rounded(tag == selectedChannel ? SELECTED : ROW, dp(5)));
            }
        }
    }

    private void renderPreview() {
        TvFocus.keep(rightPanel, this::drawPreview);
    }

    private void drawPreview() {
        releasePreviewPlayer();
        epgButton = null;
        rightPanel.removeAllViews();
        if (showingGuide) {
            renderGuide();
            return;
        }
        if (selectedChannel == null) {
            String emptyMessage = loadingChannels ? "A carregar canais da lista…"
                    : !channelLoadError.isEmpty() ? channelLoadError
                    : "Ainda não há canais nesta lista.\nAdiciona uma lista IPTV para começar.";
            TextView empty = label(emptyMessage,
                    16, Color.WHITE, true);
            empty.setGravity(Gravity.CENTER);
            empty.setBackgroundColor(Color.rgb(25, 27, 35));
            rightPanel.addView(empty, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
            TextView add = actionButton("＋  Adicionar lista", () ->
                    startActivity(new Intent(this, PlaylistActivity.class)));
            LinearLayout.LayoutParams addParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(36));
            addParams.topMargin = dp(7);
            rightPanel.addView(add, addParams);
            return;
        }
        FrameLayout previewFrame = new FrameLayout(this);
        previewFrame.setBackgroundColor(Color.BLACK);
        LinearLayout.LayoutParams previewParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 0.58f);
        rightPanel.addView(previewFrame, previewParams);

        PlayerView inlinePlayerView = new PlayerView(this);
        previewPlayerView = inlinePlayerView;
        inlinePlayerView.setUseController(false);
        inlinePlayerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        inlinePlayerView.setFocusable(false);
        previewFrame.addView(inlinePlayerView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        View fullscreenTapTarget = new View(this);
        fullscreenTapTarget.setClickable(true);
        fullscreenTapTarget.setContentDescription("Abrir o canal em ecrã inteiro");
        fullscreenTapTarget.setOnClickListener(v -> openPlayer());
        previewFrame.addView(fullscreenTapTarget, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        previewStatus = label("A carregar pré-visualização…", 13, Color.WHITE, true);
        previewStatus.setGravity(Gravity.CENTER);
        previewStatus.setBackgroundColor(0x66000000);
        previewStatus.setOnClickListener(v -> openPlayer());
        previewStatus.setFocusable(false);
        FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER);
        previewFrame.addView(previewStatus, statusParams);

        if (selectedChannel.streamUrl == null || selectedChannel.streamUrl.trim().isEmpty()) {
            previewStatus.setText("Este canal não tem um endereço de transmissão.");
        } else {
            ExoPlayer returned = LivePlayer.take(selectedChannel);
            previewPlayer = returned != null ? returned : LivePlayer.create(this);
            inlinePlayerView.setPlayer(previewPlayer);
            previewListener = new androidx.media3.common.Player.Listener() {
                @Override public void onRenderedFirstFrame() {
                    if (previewStatus != null) previewStatus.setVisibility(View.GONE);
                }

                @Override public void onPlayerError(PlaybackException error) {
                    if (previewStatus != null) {
                        String reason = PlayerActivity.serverErrorMessage(error);
                        previewStatus.setText(AppLanguage.text(LiveTvActivity.this, reason != null
                                ? reason : "Não foi possível reproduzir este canal."));
                        previewStatus.setVisibility(View.VISIBLE);
                    }
                }
            };
            previewPlayer.addListener(previewListener);
            if (returned == null) {
                Map<String, String> headers = new LinkedHashMap<>(selectedChannel.headers);
                DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                        .setAllowCrossProtocolRedirects(true);
                if (!headers.isEmpty()) httpFactory.setDefaultRequestProperties(headers);
                previewPlayer.setMediaSource(new DefaultMediaSourceFactory(this)
                        .setDataSourceFactory(httpFactory)
                        .createMediaSource(MediaItem.fromUri(
                                LiveStreamFormat.apply(this, selectedChannel.streamUrl))));
                previewPlayer.prepare();
            } else if (returned.getPlaybackState() == androidx.media3.common.Player.STATE_READY) {
                previewStatus.setVisibility(View.GONE);
            }
            previewPlayer.play();
        }

        LinearLayout details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        details.setPadding(dp(7), dp(6), dp(6), dp(2));
        rightPanel.addView(details, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 0.42f));
        TextView channelTitle = label("▶  " + selectedChannel.name, 16, ACCENT, true);
        details.addView(channelTitle);
        previewProgramme = label(previewProgrammeText(), 13,
                Color.rgb(235, 235, 238), false);
        previewProgramme.setMaxLines(3);
        previewProgramme.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams programmeParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        programmeParams.topMargin = dp(5);
        details.addView(previewProgramme, programmeParams);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setGravity(Gravity.CENTER_VERTICAL);
        details.addView(buttons, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(32)));
        epgButton = actionButton("EPG", () -> {
            showingGuide = true;
            if (epgProgrammes.isEmpty() && !loadingEpg) loadEpg();
            else renderPreview();
        });
        buttons.addView(epgButton, weightedButton());
        JSONObject savedChannel = UserMediaStore.channelItem(selectedChannel);
        boolean isFavorite = UserMediaStore.isFavorite(this, savedChannel);
        favoriteButton = actionButton(isFavorite ? "♥  Favoritos" : "♡  Favoritos", () -> {
            boolean added = UserMediaStore.toggleFavorite(this, savedChannel);
            favoriteButton.setText(added ? "♥  Nos favoritos" : "♡  Favoritos");
        });
        buttons.addView(favoriteButton, weightedButton());
        buttons.addView(actionButton("⛶  Ecrã inteiro", this::openPlayer), weightedButton());
    }

    private void renderGuide() {
        TextView channel = label(selectedChannel == null ? "Guia de programação" : selectedChannel.name,
                16, WHITE, true);
        channel.setPadding(dp(10), dp(8), dp(10), dp(5));
        rightPanel.addView(channel);
        TextView dates = label(loadingEpg ? "A carregar programação…"
                        : epgError.isEmpty() ? "Programação do canal" : epgError,
                12, ACCENT, true);
        dates.setPadding(dp(10), dp(4), dp(10), dp(8));
        rightPanel.addView(dates);

        LinearLayout programmeRows = new LinearLayout(this);
        programmeRows.setOrientation(LinearLayout.VERTICAL);
        ScrollView programmeScroll = new ScrollView(this);
        programmeScroll.setFillViewport(false);
        programmeScroll.addView(programmeRows);
        LinearLayout.LayoutParams programmeScrollParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        programmeScrollParams.bottomMargin = dp(5);
        rightPanel.addView(programmeScroll, programmeScrollParams);

        if (epgProgrammes.isEmpty() && !loadingEpg) {
            TextView empty = label(epgError.isEmpty()
                            ? "Ainda não há informação EPG para este canal. Toca em atualizar para tentar novamente."
                            : epgError,
                    13, Color.rgb(220, 221, 228), false);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(dp(16), dp(10), dp(16), dp(10));
            programmeRows.addView(empty, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(90)));
        }
        for (IptvEpgLoader.Programme programme : epgProgrammes) {
            LinearLayout item = new LinearLayout(this);
            item.setOrientation(LinearLayout.VERTICAL);
            item.setPadding(dp(8), dp(6), dp(8), dp(6));
            item.setBackground(rounded(ROW, dp(5)));
            // The remote scrolls the guide by moving from one programme to the next.
            item.setFocusable(true);
            item.addView(label(programme.title, 12, WHITE, true));
            item.addView(label(formatProgrammeTime(programme), 10,
                    Color.rgb(74, 213, 78), true));
            if (!programme.description.isEmpty()) {
                TextView description = label(programme.description, 10,
                        Color.rgb(205, 206, 214), false);
                description.setMaxLines(2);
                description.setEllipsize(android.text.TextUtils.TruncateAt.END);
                LinearLayout.LayoutParams descriptionParams = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                descriptionParams.topMargin = dp(2);
                item.addView(description, descriptionParams);
            }
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            params.leftMargin = dp(7);
            params.rightMargin = dp(7);
            params.bottomMargin = dp(4);
            programmeRows.addView(item, params);
        }
        TextView back = actionButton("‹  Voltar ao canal", this::goBack);
        LinearLayout.LayoutParams backParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(30));
        backParams.leftMargin = dp(7);
        rightPanel.addView(back, backParams);
        TextView refresh = actionButton("↻  Atualizar EPG", () -> loadEpg());
        LinearLayout.LayoutParams refreshParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(30));
        refreshParams.leftMargin = dp(7);
        rightPanel.addView(refresh, refreshParams);
    }

    @Override
    protected boolean goBack() {
        if (!showingGuide) return false;
        showingGuide = false;
        renderPreview();
        TvFocus.request(epgButton);
        return true;
    }

    private void loadEpg() {
        if (selectedChannel == null || loadingEpg) return;
        IptvPlaylistLoader.Channel requestedChannel = selectedChannel;
        IptvPlaylistLoader.Result requestedPlaylist = activePlaylist;
        loadingEpg = true;
        epgError = "";
        updatePreviewProgramme();
        if (showingGuide) renderPreview();
        IptvEpgLoader.load(requestedPlaylist, requestedChannel, (programmes, error) -> {
            if (selectedChannel != requestedChannel) return;
            loadingEpg = false;
            epgProgrammes.clear();
            if (programmes != null) epgProgrammes.addAll(programmes);
            epgError = error == null ? "" : error;
            if (showingGuide) renderPreview();
            else updatePreviewProgramme();
        });
    }

    private String previewProgrammeText() {
        if (loadingEpg) return "A carregar programação…";
        if (!epgProgrammes.isEmpty()) {
            long now = System.currentTimeMillis();
            IptvEpgLoader.Programme current = epgProgrammes.get(0);
            String state = current.startMillis > now ? "A SEGUIR" : "NO AR";
            StringBuilder summary = new StringBuilder(state).append("  ·  ")
                    .append(formatProgrammeTime(current)).append("  ·  ").append(current.title);
            if (epgProgrammes.size() > 1 && current.startMillis <= now) {
                IptvEpgLoader.Programme next = epgProgrammes.get(1);
                summary.append("\nA seguir: ").append(formatProgrammeTime(next))
                        .append("  ·  ").append(next.title);
            }
            return summary.toString();
        }
        return epgError.isEmpty() ? "Ainda não há informação EPG para este canal." : epgError;
    }

    private void updatePreviewProgramme() {
        if (previewProgramme != null) previewProgramme.setText(previewProgrammeText());
    }

    private String formatProgrammeTime(IptvEpgLoader.Programme programme) {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("HH:mm",
                new java.util.Locale("pt", "PT"));
        String start = programme.startMillis > 0 ? format.format(new java.util.Date(programme.startMillis)) : "--:--";
        String end = programme.endMillis > 0 ? format.format(new java.util.Date(programme.endMillis)) : "--:--";
        return start + " – " + end;
    }

    private EditText searchField(String hint) {
        EditText field = new EditText(this);
        field.setSingleLine(true);
        TvFocus.leaveWithArrows(field);
        field.setTextSize(12 * uiScale);
        field.setHint(hint + "     ⌕");
        field.setHintTextColor(Color.rgb(175, 177, 186));
        field.setTextColor(WHITE);
        field.setPadding(dp(10), 0, dp(8), 0);
        field.setBackground(rounded(Color.rgb(58, 60, 72), dp(20)));
        return field;
    }

    private TextView actionButton(String title, Runnable action) {
        TextView button = label(title, 11, WHITE, true);
        button.setGravity(Gravity.CENTER);
        button.setPadding(dp(5), 0, dp(5), 0);
        button.setSingleLine(true);
        button.setBackground(rounded(BG, dp(18), Color.rgb(210, 212, 220), dp(1)));
        button.setOnClickListener(v -> action.run());
        return button;
    }

    private LinearLayout.LayoutParams weightedButton() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1);
        params.rightMargin = dp(4);
        return params;
    }

    private TextWatcher searchWatcher(boolean categories) {
        return new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (categories) renderCategories(s.toString());
                else renderChannels(s.toString());
            }
            @Override public void afterTextChanged(Editable s) { }
        };
    }

    private void openPlayer() {
        if (selectedChannel == null || openingPlayer) return;
        openingPlayer = true;
        PlayerActivity.setChannelQueue(channels, channels.indexOf(selectedChannel),
                activePlaylist, epgProgrammes);
        Intent intent = new Intent(this, PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_CHANNEL_NAME, selectedChannel.name);
        intent.putExtra(PlayerActivity.EXTRA_STREAM_URL, selectedChannel.streamUrl);
        JSONObject headers = new JSONObject();
        try {
            for (Map.Entry<String, String> entry : selectedChannel.headers.entrySet()) {
                headers.put(entry.getKey(), entry.getValue());
            }
        } catch (Exception ignored) { }
        intent.putExtra(PlayerActivity.EXTRA_STREAM_HEADERS, headers.toString());
        intent.putExtra(PlayerActivity.EXTRA_FROM_PREVIEW, true);
        if (LivePlayer.canHandOver(previewPlayer)) {
            // The preview keeps showing the video until the full-screen view takes over the player.
            previewPlayer.removeListener(previewListener);
            LivePlayer.handOver(previewPlayer, selectedChannel);
            previewPlayer = null;
        }
        startActivity(intent);
        overridePendingTransition(0, 0);
    }

    private void releasePreviewPlayer() {
        if (previewPlayerView != null) {
            previewPlayerView.setPlayer(null);
            previewPlayerView = null;
        }
        if (previewPlayer != null) {
            previewPlayer.release();
            previewPlayer = null;
        }
        previewStatus = null;
        previewProgramme = null;
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (previewPlayer != null) {
            previewPlayer.play();
        } else if (!showingGuide && selectedChannel != null && rightPanel != null) {
            renderPreview();
        }
        LivePlayer.discard();
    }

    @Override
    protected void onResume() {
        super.onResume();
        openingPlayer = false;
    }

    @Override
    protected void onStop() {
        releasePreviewPlayer();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        releasePreviewPlayer();
        super.onDestroy();
    }

    private void loadActivePlaylist() {
        loadingChannels = true;
        channelLoadError = "";
        renderChannels(channelSearch.getText().toString());
        renderPreview();
        Runnable load = () -> IptvPlaylistLoader.loadActive(this, (result, error) -> {
            loadingChannels = false;
            channels.clear();
            if (result != null) {
                activePlaylist = result;
                activePlaylistName = result.playlistName;
                channels.addAll(result.channels);
                selectedChannel = channels.isEmpty() ? null : channels.get(0);
                if (selectedChannel != null) {
                    UserMediaStore.addHistory(this, UserMediaStore.channelItem(selectedChannel));
                }
            } else {
                activePlaylist = null;
                selectedChannel = null;
            }
            channelLoadError = error == null ? "" : error;
            renderCategories(categorySearch.getText().toString());
            renderChannels(channelSearch.getText().toString());
            renderPreview();
            startFocus(selectedChannel == null ? rightPanel : channelRows);
            if (selectedChannel != null) loadEpg();
        });
        load.run();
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
