package pt.novoiptv.app;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.DateFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class SavedMediaActivity extends BaseActivity {
    static final String EXTRA_TAB = "saved_media_tab";
    static final String TAB_FAVORITES = "favorites";
    static final String TAB_HISTORY = "history";
    private static final int BG = Color.rgb(15, 17, 34);
    private static final int ROW = Color.rgb(48, 49, 56);
    private static final int ACCENT = Color.rgb(244, 171, 63);
    private boolean showingFavorites = true;
    private LinearLayout rows;
    private TextView favoritesTab;
    private TextView historyTab;
    private float scale = 1f;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        scale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        showingFavorites = !TAB_HISTORY.equals(getIntent().getStringExtra(EXTRA_TAB));
        buildScreen();
    }

    private void buildScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(10), dp(8), dp(10), dp(8));
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = label("‹", 30, Color.WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setOnClickListener(v -> finish());
        header.addView(back, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView title = label("A minha coleção", 20, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        titleParams.leftMargin = dp(8);
        header.addView(title, titleParams);
        page.addView(header);

        LinearLayout tabs = new LinearLayout(this);
        tabs.setGravity(Gravity.CENTER_VERTICAL);
        favoritesTab = tab("♥  Favoritos", true);
        historyTab = tab("◷  Histórico", false);
        tabs.addView(favoritesTab, new LinearLayout.LayoutParams(dp(170), dp(38)));
        LinearLayout.LayoutParams historyParams = new LinearLayout.LayoutParams(dp(170), dp(38));
        historyParams.leftMargin = dp(8);
        tabs.addView(historyTab, historyParams);
        page.addView(tabs, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(42)));

        rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(rows);
        page.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        updateTabs();
        renderRows();
        setContentView(page);
        startFocus(rows.getChildCount() > 0 && rows.getChildAt(0).isClickable() ? rows : favoritesTab);
    }

    private TextView tab(String title, boolean favorites) {
        TextView view = label(title, 13, Color.WHITE, true);
        view.setGravity(Gravity.CENTER);
        view.setOnClickListener(v -> {
            showingFavorites = favorites;
            updateTabs();
            renderRows();
        });
        return view;
    }

    private void updateTabs() {
        favoritesTab.setBackground(rounded(showingFavorites ? Color.rgb(190, 31, 38) : ROW, 20));
        historyTab.setBackground(rounded(!showingFavorites ? Color.rgb(190, 31, 38) : ROW, 20));
    }

    private void renderRows() {
        TvFocus.keep(rows, this::drawRows);
    }

    private void drawRows() {
        rows.removeAllViews();
        JSONArray items = showingFavorites ? UserMediaStore.favorites(this)
                : UserMediaStore.history(this);
        if (items.length() == 0) {
            TextView empty = label(showingFavorites
                    ? "Ainda não tens favoritos. Adiciona canais no ecrã TV ao vivo."
                    : "O histórico aparece aqui quando abrires canais ou conteúdos.",
                    15, Color.rgb(210, 212, 221), false);
            empty.setGravity(Gravity.CENTER);
            rows.addView(empty, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(110)));
            return;
        }
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            rows.addView(row(item), new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(58)));
        }
    }

    private View row(JSONObject item) {
        LinearLayout line = new LinearLayout(this);
        line.setGravity(Gravity.CENTER_VERTICAL);
        line.setPadding(dp(10), dp(4), dp(8), dp(4));
        line.setBackground(rounded(ROW, 7));
        LinearLayout text = new LinearLayout(this);
        text.setOrientation(LinearLayout.VERTICAL);
        TextView name = label(item.optString("title", "Conteúdo"), 14, Color.WHITE, true);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        text.addView(name);
        String metadata = item.optString("kind", "") + "  ·  " + item.optString("category", "");
        long date = item.optLong(showingFavorites ? "savedAt" : "seenAt", 0);
        if (date > 0) metadata += "  ·  " + DateFormat.getDateTimeInstance(
                DateFormat.SHORT, DateFormat.SHORT).format(new java.util.Date(date));
        text.addView(label(metadata, 10, Color.rgb(196, 198, 208), false));
        line.addView(text, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1));
        if (showingFavorites) {
            TextView remove = label("♥", 20, ACCENT, true);
            remove.setGravity(Gravity.CENTER);
            remove.setOnClickListener(v -> {
                UserMediaStore.toggleFavorite(this, item);
                renderRows();
            });
            line.addView(remove, new LinearLayout.LayoutParams(dp(42), dp(42)));
            // The button is inside the row, where the remote would not find it by position.
            line.setId(View.generateViewId());
            remove.setId(View.generateViewId());
            line.setNextFocusRightId(remove.getId());
            remove.setNextFocusLeftId(line.getId());
        }
        line.setOnClickListener(v -> openItem(item));
        return line;
    }

    private void openItem(JSONObject item) {
        if (UserMediaStore.KIND_TV.equals(item.optString("kind"))
                && !item.optString("url").isEmpty()) {
            openChannel(item);
        } else {
            Intent intent = new Intent(this, VideoDetailActivity.class);
            intent.putExtra(VideoDetailActivity.EXTRA_KIND, item.optString("kind", "Filmes"));
            intent.putExtra(VideoDetailActivity.EXTRA_TITLE, item.optString("title", ""));
            intent.putExtra(VideoDetailActivity.EXTRA_GENRE, item.optString("category", ""));
            startActivity(intent);
        }
    }

    private void openChannel(JSONObject selected) {
        JSONArray saved = showingFavorites ? UserMediaStore.favorites(this)
                : UserMediaStore.history(this);
        List<IptvPlaylistLoader.Channel> queue = new ArrayList<>();
        int selectedIndex = 0;
        for (int i = 0; i < saved.length(); i++) {
            JSONObject item = saved.optJSONObject(i);
            if (item == null || !UserMediaStore.KIND_TV.equals(item.optString("kind"))
                    || item.optString("url").isEmpty()) continue;
            Map<String, String> headers = new HashMap<>();
            JSONObject jsonHeaders = item.optJSONObject("headers");
            if (jsonHeaders != null) {
                java.util.Iterator<String> keys = jsonHeaders.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    headers.put(key, jsonHeaders.optString(key));
                }
            }
            IptvPlaylistLoader.Channel channel = new IptvPlaylistLoader.Channel(
                    item.optString("title", "Canal"), item.optString("category", "Outros"),
                    item.optString("url"), item.optString("logo"), item.optString("epgId"),
                    "", headers, false, 0, "ts");
            if (item.optString("id").equals(selected.optString("id"))) selectedIndex = queue.size();
            queue.add(channel);
        }
        if (queue.isEmpty()) return;
        PlayerActivity.setChannelQueue(queue, selectedIndex);
        IptvPlaylistLoader.Channel channel = queue.get(selectedIndex);
        Intent intent = new Intent(this, PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_CHANNEL_NAME, channel.name);
        intent.putExtra(PlayerActivity.EXTRA_STREAM_URL, channel.streamUrl);
        startActivity(intent);
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(AppLanguage.text(this, value));
        view.setTextColor(color);
        view.setTextSize(size * scale);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * scale * getResources().getDisplayMetrics().density);
    }
}
