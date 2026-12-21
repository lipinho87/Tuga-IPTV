package pt.novoiptv.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

public class CatchUpActivity extends Activity {
    private static final int BG = Color.rgb(15, 17, 34);
    private static final int PANEL = Color.rgb(28, 30, 42);
    private static final int ROW = Color.rgb(48, 49, 56);
    private static final int ACCENT = Color.rgb(244, 171, 63);
    private static final int SELECTED = Color.rgb(190, 31, 38);
    private static final String ALL_CATEGORIES = "Todos";

    private float scale = 1f;
    private LinearLayout categoryRows;
    private LinearLayout channelRows;
    private LinearLayout programRows;
    private TextView channelHeading;
    private TextView programHeading;
    private TextView status;
    private IptvPlaylistLoader.Result playlist;
    private final ArrayList<IptvPlaylistLoader.Channel> archivedChannels = new ArrayList<>();
    private final Map<String, Integer> categoryCounts = new HashMap<>();
    private final ArrayList<String> categories = new ArrayList<>();
    private String selectedCategory = ALL_CATEGORIES;
    private IptvPlaylistLoader.Channel selectedChannel;
    private String providerTimeZone = "UTC";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        scale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        buildScreen();
        loadChannels();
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
        TextView title = label("Catch Up", 21, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        titleParams.leftMargin = dp(8);
        header.addView(title, titleParams);
        status = label("A carregar canais com programas anteriores…", 12,
                Color.rgb(214, 216, 225), false);
        header.addView(status);
        page.addView(header, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44)));

        LinearLayout columns = new LinearLayout(this);
        columns.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams columnsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        columnsParams.topMargin = dp(8);
        page.addView(columns, columnsParams);

        categoryRows = addColumn(columns, "Categorias", dp(250), 0);
        channelRows = addColumn(columns, "Canais", dp(330), dp(8));
        programRows = addColumn(columns, "Programas anteriores", 0, dp(8), 1f);
        channelHeading = (TextView) channelRows.getTag();
        programHeading = (TextView) programRows.getTag();

        setContentView(page);
    }

    private LinearLayout addColumn(LinearLayout parent, String title, int width, int leftMargin) {
        return addColumn(parent, title, width, leftMargin, 0f);
    }

    private LinearLayout addColumn(LinearLayout parent, String title, int width,
                                   int leftMargin, float weight) {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackground(rounded(PANEL, dp(8)));
        panel.setPadding(dp(8), dp(8), dp(8), dp(5));
        LinearLayout.LayoutParams panelParams = weight > 0
                ? new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, weight)
                : new LinearLayout.LayoutParams(width, LinearLayout.LayoutParams.MATCH_PARENT);
        panelParams.leftMargin = leftMargin;
        parent.addView(panel, panelParams);

        TextView heading = label(title, 14, Color.WHITE, true);
        heading.setPadding(dp(4), 0, dp(4), dp(7));
        panel.addView(heading);
        LinearLayout rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(rows);
        panel.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        rows.setTag(heading);
        return rows;
    }

    private void loadChannels() {
        IptvPlaylistLoader.loadActive(this, (result, error) -> {
            if (isFinishing()) return;
            if (result == null) {
                setStatus(error == null ? "Não foi possível carregar a lista ativa." : error);
                addMessage(categoryRows, "Sem categorias");
                addMessage(channelRows, "Sem canais");
                return;
            }
            playlist = result;
            if (!"xtream".equalsIgnoreCase(result.type)) {
                setStatus("Esta lista não fornece a informação Catch Up do servidor Xtream.");
                addMessage(categoryRows, "Lista M3U");
                addMessage(channelRows, "Sem dados Catch Up");
                return;
            }

            for (IptvPlaylistLoader.Channel channel : result.channels) {
                if (!channel.hasCatchup) continue;
                archivedChannels.add(channel);
                String category = categoryOf(channel);
                Integer previous = categoryCounts.get(category);
                categoryCounts.put(category, previous == null ? 1 : previous + 1);
            }
            Collections.sort(archivedChannels, Comparator.comparing(
                    channel -> channel.name.toLowerCase(Locale.ROOT)));
            categories.addAll(categoryCounts.keySet());
            Collections.sort(categories, String.CASE_INSENSITIVE_ORDER);
            categories.add(0, ALL_CATEGORIES);
            setStatus(archivedChannels.size() + " canais com Catch Up em "
                    + categoryCounts.size() + " categorias");
            renderCategories();
            renderChannels();
            showProgramPrompt("Seleciona um canal para ver os programas que já deram.");
        });
    }

    private void renderCategories() {
        categoryRows.removeAllViews();
        for (String category : categories) {
            int count = ALL_CATEGORIES.equals(category)
                    ? archivedChannels.size() : categoryCounts.get(category);
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), dp(3), dp(8), dp(3));
            row.setBackground(rounded(category.equals(selectedCategory) ? SELECTED : ROW, dp(6)));
            TextView name = label(category, 12, Color.WHITE, category.equals(selectedCategory));
            name.setSingleLine(true);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            row.addView(name, new LinearLayout.LayoutParams(0, dp(34), 1));
            TextView amount = label(String.valueOf(count), 11,
                    Color.rgb(224, 225, 232), false);
            row.addView(amount);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(36));
            params.bottomMargin = dp(4);
            categoryRows.addView(row, params);
            row.setFocusable(true);
            row.setOnClickListener(v -> {
                selectedCategory = category;
                selectedChannel = null;
                renderCategories();
                renderChannels();
                showProgramPrompt("Seleciona um canal para ver os programas que já deram.");
            });
        }
    }

    private void renderChannels() {
        channelRows.removeAllViews();
        String title = ALL_CATEGORIES.equals(selectedCategory)
                ? "Canais (" + archivedChannels.size() + ")"
                : selectedCategory + " (" + categoryCounts.get(selectedCategory) + ")";
        channelHeading.setText(title);
        int count = 0;
        for (IptvPlaylistLoader.Channel channel : archivedChannels) {
            if (!ALL_CATEGORIES.equals(selectedCategory)
                    && !selectedCategory.equals(categoryOf(channel))) continue;
            count++;
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), dp(3), dp(8), dp(3));
            row.setBackground(rounded(channel == selectedChannel ? SELECTED : ROW, dp(6)));
            TextView name = label(channel.name, 12, Color.WHITE, true);
            name.setSingleLine(true);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            row.addView(name);
            row.addView(label("Programas guardados: " + channel.catchupDays + " dias",
                    9, Color.rgb(214, 216, 225), false));
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
            params.bottomMargin = dp(4);
            channelRows.addView(row, params);
            row.setFocusable(true);
            row.setOnClickListener(v -> selectChannel(channel));
        }
        if (count == 0) addMessage(channelRows, "Não há canais nesta categoria.");
    }

    private void selectChannel(IptvPlaylistLoader.Channel channel) {
        selectedChannel = channel;
        renderChannels();
        programRows.removeAllViews();
        programHeading.setText(channel.name + " — programas anteriores");
        addMessage(programRows, "A carregar a programação…");
        IptvCatchUpLoader.loadPrograms(playlist, channel, (programs, timeZone, error) -> {
            if (isFinishing() || selectedChannel != channel) return;
            providerTimeZone = timeZone == null || timeZone.isEmpty() ? "UTC" : timeZone;
            renderPrograms(channel, programs, error);
        });
    }

    private void renderPrograms(IptvPlaylistLoader.Channel channel,
                                List<IptvCatchUpLoader.Program> programs, String error) {
        programRows.removeAllViews();
        programHeading.setText(channel.name + " — programas anteriores");
        if (programs == null || programs.isEmpty()) {
            addMessage(programRows, error == null ? "Não há programas disponíveis." : error);
            return;
        }
        for (IptvCatchUpLoader.Program program : programs) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setPadding(dp(10), dp(6), dp(10), dp(5));
            row.setBackground(rounded(ROW, dp(6)));
            TextView title = label(program.title, 13, Color.WHITE, true);
            title.setMaxLines(2);
            title.setEllipsize(android.text.TextUtils.TruncateAt.END);
            row.addView(title);
            row.addView(label(formatProgramTime(program.startSeconds, program.stopSeconds),
                    10, ACCENT, false));
            if (!program.description.isEmpty()) {
                TextView description = label(program.description, 10,
                        Color.rgb(205, 207, 216), false);
                description.setMaxLines(2);
                description.setEllipsize(android.text.TextUtils.TruncateAt.END);
                row.addView(description);
            }
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            params.bottomMargin = dp(5);
            programRows.addView(row, params);
            row.setFocusable(true);
            row.setOnClickListener(v -> playProgram(channel, program));
        }
    }

    private void playProgram(IptvPlaylistLoader.Channel channel,
                             IptvCatchUpLoader.Program program) {
        long durationMinutes = Math.max(1,
                (long) Math.ceil((program.stopSeconds - program.startSeconds) / 60.0));
        SimpleDateFormat startFormat = new SimpleDateFormat("yyyy-MM-dd:HH-mm", Locale.US);
        TimeZone zone = TimeZone.getTimeZone(providerTimeZone);
        startFormat.setTimeZone(zone);
        String start = startFormat.format(new Date(program.startSeconds * 1000L));
        String server = playlist.server.replaceAll("/+$", "");
        String streamUrl = server + "/timeshift/" + Uri.encode(playlist.username) + "/"
                + Uri.encode(playlist.password) + "/" + durationMinutes + "/" + start + "/"
                + Uri.encode(channel.streamId) + "." + Uri.encode(channel.containerExtension);
        Intent intent = new Intent(this, PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_CHANNEL_NAME, channel.name);
        intent.putExtra(PlayerActivity.EXTRA_STREAM_URL, streamUrl);
        intent.putExtra(PlayerActivity.EXTRA_EPISODE_TITLE,
                program.title + "  ·  " + formatProgramTime(program.startSeconds, program.stopSeconds));
        startActivity(intent);
    }

    private String formatProgramTime(long startSeconds, long stopSeconds) {
        SimpleDateFormat format = new SimpleDateFormat("dd/MM HH:mm", Locale.getDefault());
        String start = format.format(new Date(startSeconds * 1000L));
        SimpleDateFormat endFormat = new SimpleDateFormat("HH:mm", Locale.getDefault());
        String end = endFormat.format(new Date(stopSeconds * 1000L));
        return start + " - " + end;
    }

    private String categoryOf(IptvPlaylistLoader.Channel channel) {
        return channel.category == null || channel.category.trim().isEmpty()
                ? "Outros" : channel.category.trim();
    }

    private void showProgramPrompt(String message) {
        programRows.removeAllViews();
        programHeading.setText("Programas anteriores");
        addMessage(programRows, message);
    }

    private void setStatus(String message) {
        if (status != null) status.setText(message);
    }

    private void addMessage(LinearLayout rows, String message) {
        TextView empty = label(message, 12, Color.rgb(210, 212, 221), false);
        empty.setGravity(Gravity.CENTER);
        empty.setPadding(dp(12), dp(14), dp(12), dp(14));
        rows.addView(empty, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    }

    private TextView label(String value, int sizeSp, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(AppLanguage.text(this, value));
        text.setTextColor(color);
        text.setTextSize(sizeSp * scale);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    private GradientDrawable rounded(int color, int radiusPx) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(radiusPx);
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * scale * getResources().getDisplayMetrics().density);
    }
}
