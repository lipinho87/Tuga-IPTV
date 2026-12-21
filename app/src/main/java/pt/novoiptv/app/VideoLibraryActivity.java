package pt.novoiptv.app;

import android.app.Activity;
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
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;

import java.net.HttpURLConnection;
import java.net.URL;
import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class VideoLibraryActivity extends Activity {
    public static final String EXTRA_KIND = "video_kind";
    private static final int BG = Color.rgb(15, 17, 34);
    private static final int ROW = Color.rgb(48, 49, 56);
    private static final int SELECTED = Color.rgb(190, 31, 38);
    private static final int WHITE = Color.WHITE;
    private static final int ACCENT = Color.rgb(244, 171, 63);
    private static final ExecutorService POSTER_EXECUTOR = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Set<String> POSTERS_LOADING = ConcurrentHashMap.newKeySet();
    private static final LruCache<String, android.graphics.Bitmap> POSTER_MEMORY_CACHE =
            new LruCache<String, android.graphics.Bitmap>(Math.max(4, (int) (Runtime.getRuntime().maxMemory() / 1024 / 16))) {
                @Override protected int sizeOf(String key, android.graphics.Bitmap bitmap) {
                    return Math.max(1, bitmap.getByteCount() / 1024);
                }
            };

    private float uiScale = 1f;
    private String kind = "Filmes";
    private String selectedCategory = "Todo";
    private boolean sortAlphabetically;
    private EditText categorySearch;
    private EditText titleSearch;
    private LinearLayout categoryRows;
    private LinearLayout gridRows;
    private TextView selectedCategoryTitle;
    private String[] categories;
    private final List<IptvVideoLoader.Category> remoteCategories = new ArrayList<>();
    private final Map<String, String> categoryIds = new HashMap<>();
    private final List<IptvVideoLoader.Media> remoteItems = new ArrayList<>();
    private String selectedCategoryId = "__all__";
    private boolean loadingCatalog;
    private int categoriesLoadId;
    private int catalogLoadId;
    private String catalogError = "";
    private int remoteDisplayLimit = 100;

    @Override protected void onResume() {
        super.onResume();
        if (categoryRows != null) {
            renderCategories(categorySearch.getText().toString());
            renderGrid(titleSearch.getText().toString());
        }
    }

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
        String extra = getIntent().getStringExtra(EXTRA_KIND);
        if (extra != null && !extra.trim().isEmpty()) kind = extra;
        categories = "Série".equals(kind)
                ? new String[]{"Visualizado recentemente", "Todo", "Favorito", "Drama", "Comédia",
                    "Ação", "Suspense", "Crime", "Documentário", "Ficção científica"}
                : new String[]{"Retomar para assistir", "Todo", "Favorito", "Ação", "Suspense",
                    "Drama", "Comédia", "Animação", "Terror", "Ficção científica"};
        buildScreen();
        loadRemoteCategories();
    }

    private void buildScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(6), dp(6), dp(6), dp(5));
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = label("‹", 32, WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(Color.rgb(47, 49, 62), dp(24)));
        back.setOnClickListener(v -> finish());
        header.addView(back, new LinearLayout.LayoutParams(dp(38), dp(38)));
        TextView heading = label(kind, 19, ACCENT, true);
        LinearLayout.LayoutParams headingParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        headingParams.leftMargin = dp(8);
        header.addView(heading, headingParams);

        titleSearch = searchField("Pesquisar " + kind.toLowerCase(Locale.ROOT));
        LinearLayout.LayoutParams searchParams = new LinearLayout.LayoutParams(dp(250), dp(34));
        searchParams.rightMargin = dp(10);
        header.addView(titleSearch, searchParams);
        String[] icons = {"▣", "▤", "▧"};
        for (String icon : icons) {
            TextView mode = label(icon, 17, WHITE, true);
            mode.setGravity(Gravity.CENTER);
            mode.setBackground(rounded(Color.rgb(48, 50, 64), dp(19)));
            LinearLayout.LayoutParams modeParams = new LinearLayout.LayoutParams(dp(34), dp(34));
            modeParams.leftMargin = dp(5);
            header.addView(mode, modeParams);
        }
        TextView status = label("●", 11, Color.rgb(40, 215, 160), true);
        status.setGravity(Gravity.CENTER);
        header.addView(status, new LinearLayout.LayoutParams(dp(24), dp(34)));
        page.addView(header, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(42)));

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

        LinearLayout sidebar = new LinearLayout(this);
        sidebar.setOrientation(LinearLayout.VERTICAL);
        body.addView(sidebar, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1.02f));
        categorySearch = searchField("Pesquisar categoria");
        sidebar.addView(categorySearch, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));
        categoryRows = new LinearLayout(this);
        categoryRows.setOrientation(LinearLayout.VERTICAL);
        ScrollView categoryScroll = new ScrollView(this);
        categoryScroll.addView(categoryRows);
        LinearLayout.LayoutParams categoryScrollParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        categoryScrollParams.topMargin = dp(5);
        sidebar.addView(categoryScroll, categoryScrollParams);

        LinearLayout results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams resultsParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 3.08f);
        resultsParams.leftMargin = dp(5);
        body.addView(results, resultsParams);

        LinearLayout controls = new LinearLayout(this);
        controls.setGravity(Gravity.CENTER_VERTICAL);
        TextView sort = label(sortAlphabetically ? "Ordenar por nome  ⌄" : "Ordenar por número  ⌄",
                12, WHITE, true);
        sort.setGravity(Gravity.CENTER);
        sort.setPadding(dp(12), 0, dp(12), 0);
        sort.setBackground(rounded(Color.rgb(58, 60, 72), dp(20)));
        sort.setOnClickListener(v -> {
            sortAlphabetically = !sortAlphabetically;
            sort.setText(sortAlphabetically ? "Ordenar por nome  ⌄" : "Ordenar por número  ⌄");
            renderGrid(titleSearch.getText().toString());
        });
        controls.addView(sort, new LinearLayout.LayoutParams(dp(155), dp(31)));
        TextView layoutMode = label("☷", 18, WHITE, true);
        layoutMode.setGravity(Gravity.CENTER);
        layoutMode.setOnClickListener(v -> showMessage("Vista de catálogo",
                "A grelha de cartazes adapta-se ao espaço disponível no telefone."));
        LinearLayout.LayoutParams modeParams = new LinearLayout.LayoutParams(dp(32), dp(32));
        modeParams.leftMargin = dp(6);
        controls.addView(layoutMode, modeParams);
        selectedCategoryTitle = label("Todo", 13, WHITE, true);
        selectedCategoryTitle.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        controls.addView(selectedCategoryTitle, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1));
        results.addView(controls, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(34)));

        gridRows = new LinearLayout(this);
        gridRows.setOrientation(LinearLayout.VERTICAL);
        ScrollView gridScroll = new ScrollView(this);
        gridScroll.addView(gridRows);
        LinearLayout.LayoutParams gridScrollParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        gridScrollParams.topMargin = dp(4);
        results.addView(gridScroll, gridScrollParams);

        categorySearch.addTextChangedListener(watcher(true));
        titleSearch.addTextChangedListener(watcher(false));
        renderCategories("");
        renderGrid("");
        setContentView(page);
    }

    private void renderCategories(String query) {
        if (categoryRows == null) return;
        categoryRows.removeAllViews();
        for (String category : categories) {
            if (!category.toLowerCase(Locale.ROOT).contains(query.toLowerCase(Locale.ROOT))) continue;
            String count = category.equals("Todo") ? String.valueOf(remoteItems.size())
                    : category.equals("Favorito") ? String.valueOf(storedCount(UserMediaStore.favorites(this)))
                    : category.startsWith("Retomar") || category.startsWith("Visualizado")
                    ? String.valueOf(storedCount(UserMediaStore.history(this)))
                    : categoryIds.containsKey(category)
                    ? String.valueOf(countRemoteCategory(categoryIds.get(category))) : "";
            TextView row = label(category + (count.isEmpty() ? "" : "   " + count), 11, WHITE, true);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), 0, dp(5), 0);
            row.setSingleLine(true);
            row.setEllipsize(android.text.TextUtils.TruncateAt.END);
            row.setBackground(rounded(category.equals(selectedCategory) ? SELECTED : ROW, dp(5)));
            row.setOnClickListener(v -> {
                selectedCategory = category;
                selectedCategoryTitle.setText(category);
                renderCategories(categorySearch.getText().toString());
                if (category.equals("Favorito")) {
                    renderGrid(titleSearch.getText().toString());
                } else if (category.startsWith("Retomar") || category.startsWith("Visualizado")) {
                    renderGrid(titleSearch.getText().toString());
                } else {
                    selectedCategoryId = "Todo".equals(category)
                            ? "__all__" : categoryIds.getOrDefault(category, "__all__");
                    remoteDisplayLimit = 100;
                    renderGrid(titleSearch.getText().toString());
                }
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(28));
            params.bottomMargin = dp(3);
            categoryRows.addView(row, params);
        }
    }

    private void renderGrid(String query) {
        if (gridRows == null) return;
        gridRows.removeAllViews();
        if (selectedCategory.equals("Favorito")) {
            renderStoredItems(UserMediaStore.favorites(this), query);
            return;
        }
        if (selectedCategory.startsWith("Retomar") || selectedCategory.startsWith("Visualizado")) {
            renderStoredItems(UserMediaStore.history(this), query);
            return;
        }
        List<IptvVideoLoader.Media> matches = new ArrayList<>();
        for (IptvVideoLoader.Media item : remoteItems) {
            if (!"__all__".equals(selectedCategoryId)
                    && !selectedCategoryId.equals(item.categoryId)) continue;
            if (item.title.toLowerCase(Locale.ROOT).contains(query.toLowerCase(Locale.ROOT))) matches.add(item);
        }
        if (sortAlphabetically) matches.sort((a, b) -> a.title.compareToIgnoreCase(b.title));
        if (matches.isEmpty()) {
            String text = loadingCatalog ? "A carregar o catálogo…"
                    : !catalogError.isEmpty() ? catalogError
                    : "Não há títulos nesta categoria da lista ativa.";
            TextView empty = label(text, 13, Color.rgb(195, 197, 205), false);
            empty.setPadding(dp(12), dp(14), dp(12), 0);
            gridRows.addView(empty);
            return;
        }
        int limit = Math.min(remoteDisplayLimit, matches.size());
        for (int start = 0; start < limit; start += 5) {
            LinearLayout line = new LinearLayout(this);
            LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lineParams.bottomMargin = dp(8);
            gridRows.addView(line, lineParams);
            int end = Math.min(start + 5, limit);
            for (int i = start; i < end; i++) {
                IptvVideoLoader.Media item = matches.get(i);
                line.addView(posterCard(item), new LinearLayout.LayoutParams(0,
                        LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            }
            for (int i = end - start; i < 5; i++) {
                line.addView(new View(this), new LinearLayout.LayoutParams(0, dp(1), 1));
            }
        }
        if (limit < matches.size()) {
            TextView more = label("Carregar mais títulos  ·  " + limit + " / " + matches.size(),
                    12, ACCENT, true);
            more.setGravity(Gravity.CENTER);
            more.setOnClickListener(v -> {
                remoteDisplayLimit += 100;
                renderGrid(titleSearch.getText().toString());
            });
            gridRows.addView(more, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(36)));
        }
    }

    private void loadRemoteCategories() {
        int requestId = ++categoriesLoadId;
        loadingCatalog = true;
        catalogError = "";
        renderGrid("");
        IptvVideoLoader.loadCategories(this, kind, (result, error) -> {
            if (requestId != categoriesLoadId || result == null && error == null) return;
            remoteCategories.clear();
            categoryIds.clear();
            if (result != null) remoteCategories.addAll(result);
            List<String> names = new ArrayList<>();
            names.add("Série".equals(kind) ? "Visualizado recentemente" : "Retomar para assistir");
            names.add("Todo");
            names.add("Favorito");
            for (IptvVideoLoader.Category category : remoteCategories) {
                if (names.contains(category.name)) continue;
                names.add(category.name);
                categoryIds.put(category.name, category.id);
            }
            categories = names.toArray(new String[0]);
            if (error != null) {
                loadingCatalog = false;
                catalogError = error;
                renderCategories(categorySearch.getText().toString());
                renderGrid(titleSearch.getText().toString());
                return;
            }
            if (!remoteCategories.isEmpty()) {
                boolean chooseInitialCategory = "__all__".equals(selectedCategoryId);
                if (chooseInitialCategory) {
                    selectedCategory = "Todo";
                }
                selectedCategoryTitle.setText(selectedCategory);
                renderCategories(categorySearch.getText().toString());
                if (chooseInitialCategory) loadRemoteItems();
            } else {
                selectedCategory = "Todo";
                selectedCategoryId = "__all__";
                selectedCategoryTitle.setText(selectedCategory);
                renderCategories(categorySearch.getText().toString());
                loadRemoteItems();
            }
        });
    }

    private void loadRemoteItems() {
        int requestId = ++catalogLoadId;
        loadingCatalog = true;
        catalogError = "";
        remoteItems.clear();
        remoteDisplayLimit = 100;
        renderGrid(titleSearch.getText().toString());
        IptvVideoLoader.loadItems(this, kind, "__all__", (result, error) -> {
            if (requestId != catalogLoadId) return;
            loadingCatalog = false;
            remoteItems.clear();
            if (result != null) remoteItems.addAll(result);
            catalogError = error == null ? "" : error;
            renderCategories(categorySearch.getText().toString());
            renderGrid(titleSearch.getText().toString());
        });
    }

    private int countRemoteCategory(String categoryId) {
        int count = 0;
        for (IptvVideoLoader.Media item : remoteItems) {
            if (categoryId.equals(item.categoryId)) count++;
        }
        return count;
    }

    private int storedCount(JSONArray items) {
        int count = 0;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && kind.equals(item.optString("kind"))) count++;
        }
        return count;
    }

    private void renderStoredItems(JSONArray items, String query) {
        List<JSONObject> matches = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || !kind.equals(item.optString("kind"))) continue;
            if (!item.optString("title").toLowerCase(Locale.ROOT)
                    .contains(query.toLowerCase(Locale.ROOT))) continue;
            matches.add(item);
        }
        if (matches.isEmpty()) {
            TextView empty = label("Ainda não tens conteúdos nesta lista.", 13,
                    Color.rgb(195, 197, 205), false);
            empty.setPadding(dp(12), dp(14), dp(12), 0);
            gridRows.addView(empty);
            return;
        }
        for (int start = 0; start < matches.size(); start += 5) {
            LinearLayout line = new LinearLayout(this);
            LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lineParams.bottomMargin = dp(8);
            gridRows.addView(line, lineParams);
            int end = Math.min(start + 5, matches.size());
            for (int i = start; i < end; i++) {
                JSONObject item = matches.get(i);
                LinearLayout card = new LinearLayout(this);
                card.setOrientation(LinearLayout.VERTICAL);
                card.setGravity(Gravity.CENTER);
                card.setPadding(dp(7), dp(8), dp(7), dp(6));
                card.setBackground(rounded(Color.rgb(31, 35, 54), dp(5)));
                TextView title = label(item.optString("title"), 12, WHITE, true);
                title.setGravity(Gravity.CENTER);
                title.setMaxLines(3);
                title.setEllipsize(android.text.TextUtils.TruncateAt.END);
                card.addView(title, new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
                TextView genre = label(item.optString("category", ""), 10, ACCENT, false);
                genre.setGravity(Gravity.CENTER);
                card.addView(genre);
                card.setOnClickListener(v -> openStoredDetails(item));
                LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(0, dp(170), 1);
                cardParams.leftMargin = dp(3);
                cardParams.rightMargin = dp(3);
                line.addView(card, cardParams);
            }
            for (int i = end - start; i < 5; i++) {
                line.addView(new View(this), new LinearLayout.LayoutParams(0, dp(1), 1));
            }
        }
    }

    private void openDetails(JSONObject item) {
        Intent intent = new Intent(this, VideoDetailActivity.class);
        intent.putExtra(VideoDetailActivity.EXTRA_KIND, kind);
        intent.putExtra(VideoDetailActivity.EXTRA_TITLE, item.optString("title"));
        intent.putExtra(VideoDetailActivity.EXTRA_GENRE, item.optString("category", ""));
        intent.putExtra(VideoDetailActivity.EXTRA_ID, item.optString("id", ""));
        intent.putExtra(VideoDetailActivity.EXTRA_STREAM_URL, item.optString("streamUrl", ""));
        intent.putExtra(VideoDetailActivity.EXTRA_POSTER, item.optString("poster", ""));
        intent.putExtra(VideoDetailActivity.EXTRA_DESCRIPTION, item.optString("plot", ""));
        startActivity(intent);
    }

    private void openStoredDetails(JSONObject item) {
        String title = item.optString("title", "");
        for (IptvVideoLoader.Media media : remoteItems) {
            if (media.title.equalsIgnoreCase(title)) {
                openDetails(media);
                return;
            }
        }
        openDetails(item);
    }

    private View posterCard(int index) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(3), dp(3), dp(3), dp(2));
        FrameLayout poster = new FrameLayout(this);
        GradientDrawable art = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xff24283a, 0xff171a2a});
        art.setCornerRadius(dp(5));
        poster.setBackground(art);
        TextView artTitle = label(sourceTitles()[index].toUpperCase(Locale.ROOT), 12, WHITE, true);
        artTitle.setGravity(Gravity.CENTER);
        artTitle.setPadding(dp(4), dp(4), dp(4), dp(4));
        FrameLayout.LayoutParams artTextParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        poster.addView(artTitle, artTextParams);
        card.addView(poster, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(138)));
        TextView title = label(sourceTitles()[index], 11, WHITE, true);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(22));
        titleParams.topMargin = dp(2);
        card.addView(title, titleParams);
        card.setOnClickListener(v -> openDetails(index));
        return card;
    }

    private View posterCard(IptvVideoLoader.Media media) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(3), dp(3), dp(3), dp(2));
        FrameLayout poster = new FrameLayout(this);
        GradientDrawable art = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{0xff24283a, 0xff171a2a});
        art.setCornerRadius(dp(5));
        poster.setBackground(art);
        ImageView image = new ImageView(this);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setTag(media.poster);
        poster.addView(image, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        TextView artTitle = label(media.title.toUpperCase(Locale.ROOT), 12, WHITE, true);
        artTitle.setGravity(Gravity.CENTER);
        artTitle.setPadding(dp(4), dp(4), dp(4), dp(4));
        artTitle.setBackgroundColor(0x55000000);
        poster.addView(artTitle, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (media.rating > 0) {
            TextView rating = label("★ " + String.format(Locale.ROOT, "%.1f", media.rating),
                    10, Color.WHITE, true);
            rating.setPadding(dp(4), dp(2), dp(4), dp(2));
            rating.setBackground(rounded(Color.rgb(54, 118, 218), dp(5)));
            FrameLayout.LayoutParams ratingParams = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.TOP | Gravity.LEFT);
            poster.addView(rating, ratingParams);
        }
        card.addView(poster, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(138)));
        TextView title = label(media.title, 11, WHITE, true);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(22));
        titleParams.topMargin = dp(2);
        card.addView(title, titleParams);
        card.setOnClickListener(v -> openDetails(media));
        if (media.poster != null && !media.poster.isEmpty()) loadPosterImage(image, artTitle, media.poster);
        return card;
    }

    private void loadPosterImage(ImageView target, TextView fallbackTitle, String address) {
        android.graphics.Bitmap cached = POSTER_MEMORY_CACHE.get(address);
        if (cached != null) {
            target.setImageBitmap(cached);
            fallbackTitle.setVisibility(View.GONE);
            return;
        }
        if (!POSTERS_LOADING.add(address)) return;
        POSTER_EXECUTOR.execute(() -> {
            android.graphics.Bitmap bitmap = null;
            try {
                File diskCache = posterCacheFile(address);
                if (diskCache.isFile()) {
                    bitmap = decodePoster(diskCache);
                }
                if (bitmap == null) {
                    HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
                    connection.setConnectTimeout(8_000);
                    connection.setReadTimeout(8_000);
                    connection.setInstanceFollowRedirects(true);
                    connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
                    try (java.io.InputStream input = connection.getInputStream()) {
                        android.graphics.BitmapFactory.Options options = new BitmapFactory.Options();
                        options.inSampleSize = 2;
                        bitmap = BitmapFactory.decodeStream(input, null, options);
                    } finally { connection.disconnect(); }
                    if (bitmap != null) {
                        File temporary = new File(diskCache.getParentFile(), diskCache.getName() + ".tmp");
                        try (FileOutputStream output = new FileOutputStream(temporary)) {
                            bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, output);
                        }
                        if (!temporary.renameTo(diskCache)) temporary.delete();
                    }
                }
                if (bitmap != null) {
                    POSTER_MEMORY_CACHE.put(address, bitmap);
                    android.graphics.Bitmap image = bitmap;
                    MAIN.post(() -> {
                    if (address.equals(target.getTag())) {
                        target.setImageBitmap(image);
                        fallbackTitle.setVisibility(View.GONE);
                    }
                    });
                }
            } catch (Exception ignored) {
            } finally {
                POSTERS_LOADING.remove(address);
            }
        });
    }

    private android.graphics.Bitmap decodePoster(File file) {
        android.graphics.BitmapFactory.Options options = new android.graphics.BitmapFactory.Options();
        options.inSampleSize = 2;
        return BitmapFactory.decodeFile(file.getAbsolutePath(), options);
    }

    private File posterCacheFile(String address) throws Exception {
        File directory = new File(getCacheDir(), "iptv_posters");
        if (!directory.exists()) directory.mkdirs();
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(address.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        StringBuilder name = new StringBuilder(digest.length * 2);
        for (byte value : digest) name.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        return new File(directory, name + ".jpg");
    }

    private void openDetails(int index) {
        Intent intent = new Intent(this, VideoDetailActivity.class);
        intent.putExtra(VideoDetailActivity.EXTRA_KIND, kind);
        intent.putExtra(VideoDetailActivity.EXTRA_TITLE, sourceTitles()[index]);
        intent.putExtra(VideoDetailActivity.EXTRA_RATING, 0f);
        intent.putExtra(VideoDetailActivity.EXTRA_GENRE, sourceGenres()[index]);
        startActivity(intent);
    }

    private void openDetails(IptvVideoLoader.Media media) {
        Intent intent = new Intent(this, VideoDetailActivity.class);
        intent.putExtra(VideoDetailActivity.EXTRA_KIND, kind);
        intent.putExtra(VideoDetailActivity.EXTRA_TITLE, media.title);
        intent.putExtra(VideoDetailActivity.EXTRA_RATING, media.rating);
        intent.putExtra(VideoDetailActivity.EXTRA_GENRE, media.category);
        intent.putExtra(VideoDetailActivity.EXTRA_ID, media.id);
        intent.putExtra(VideoDetailActivity.EXTRA_STREAM_URL, media.streamUrl);
        intent.putExtra(VideoDetailActivity.EXTRA_POSTER, media.poster);
        intent.putExtra(VideoDetailActivity.EXTRA_DESCRIPTION, media.plot);
        startActivity(intent);
    }

    private String[] sourceTitles() { return new String[0]; }
    private String[] sourceGenres() { return new String[0]; }

    private int countGenre(String genre) {
        int count = 0;
        for (String value : sourceGenres()) if (value.equalsIgnoreCase(genre)) count++;
        return count;
    }

    private EditText searchField(String hint) {
        EditText field = new EditText(this);
        field.setSingleLine(true);
        field.setTextSize(12 * uiScale);
        field.setHint(hint + "     ⌕");
        field.setHintTextColor(Color.rgb(175, 177, 186));
        field.setTextColor(WHITE);
        field.setPadding(dp(10), 0, dp(8), 0);
        field.setBackground(rounded(Color.rgb(58, 60, 72), dp(20)));
        return field;
    }

    private TextWatcher watcher(boolean categoriesOnly) {
        return new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                if (categoriesOnly) renderCategories(s.toString());
                else renderGrid(s.toString());
            }
            @Override public void afterTextChanged(Editable s) { }
        };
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
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radiusDp));
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * uiScale * getResources().getDisplayMetrics().density);
    }
}
