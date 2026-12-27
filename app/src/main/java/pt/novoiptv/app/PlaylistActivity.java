package pt.novoiptv.app;

import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.UUID;

public class PlaylistActivity extends BaseActivity {
    private static final int BG = Color.rgb(15, 17, 34);
    private static final int PANEL = Color.rgb(41, 43, 57);
    private static final int ACCENT = Color.rgb(244, 171, 63);
    private static final String PREFS = "tugaiptv_playlists";
    private static final String ITEMS = "items";
    private static final String ACTIVE = "active_id";

    private float scale = 1f;
    private LinearLayout playlistRows;
    private String selectedType = "m3u";
    private EditText nameInput;
    private EditText urlInput;
    private EditText serverInput;
    private EditText usernameInput;
    private EditText passwordInput;
    private String editingPlaylistId;
    private boolean editingPlaylistFromSite;
    private View playlistScreen;
    private FrameLayout loadingScreen;
    private TextView loadingMessage;
    private TextView loadingPercent;
    private ProgressBar loadingProgress;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private int loadingProgressValue;
    private Button refreshButton;
    private boolean syncingPortal;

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
        scale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        buildScreen();
        if (!prefs().getString(ACTIVE, "").isEmpty()) preloadActivePlaylist(false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (playlistScreen != null && loadingScreen == null && !syncingPortal
                && !TugaServiceClient.baseUrl(this).isEmpty()) {
            refreshPortalPlaylists(false);
        }
    }

    private void buildScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(24), dp(14), dp(24), dp(14));
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView back = label("‹", 30, Color.WHITE, true);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(PANEL, dp(24)));
        back.setOnClickListener(v -> finish());
        header.addView(back, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView title = label("Listas de reprodução", 21, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        titleParams.leftMargin = dp(12);
        header.addView(title, titleParams);
        refreshButton = button("↻  Atualizar");
        refreshButton.setOnClickListener(v -> refreshPortalPlaylists(true));
        header.addView(refreshButton, new LinearLayout.LayoutParams(dp(130), dp(42)));
        Button add = button("＋  Adicionar lista");
        LinearLayout.LayoutParams addParams = new LinearLayout.LayoutParams(dp(175), dp(42));
        addParams.leftMargin = dp(8);
        add.setOnClickListener(v -> choosePlaylistType());
        header.addView(add, addParams);
        page.addView(header);

        TextView intro = label("Adiciona a tua lista ou toca Atualizar para importar uma lista guardada no portal. As listas existentes mantêm-se quando atualizas a app.",
                14, Color.rgb(210, 212, 221), false);
        LinearLayout.LayoutParams introParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        introParams.topMargin = dp(8);
        introParams.bottomMargin = dp(10);
        page.addView(intro, introParams);

        playlistRows = new LinearLayout(this);
        playlistRows.setOrientation(LinearLayout.VERTICAL);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(false);
        scroll.addView(playlistRows);
        page.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        playlistScreen = page;
        setContentView(page);
        renderPlaylists();
        startFocus(readPlaylists().length() == 0 ? add : playlistRows);
    }

    private void refreshPortalPlaylists(boolean notify) {
        if (syncingPortal || TugaServiceClient.baseUrl(this).isEmpty()) return;
        syncingPortal = true;
        String oldActive = prefs().getString(ACTIVE, "");
        boolean refreshFocused = refreshButton != null && refreshButton.isFocused();
        if (refreshButton != null) {
            refreshButton.setEnabled(false);
            refreshButton.setText("A sincronizar…");
        }
        TugaServiceClient.sync(this, (success, message) -> {
            syncingPortal = false;
            if (refreshButton != null) {
                refreshButton.setEnabled(true);
                refreshButton.setText("↻  Atualizar");
                if (refreshFocused) TvFocus.request(refreshButton);
            }
            if (isFinishing()) return;
            renderPlaylists();
            if (success && !oldActive.equals(prefs().getString(ACTIVE, ""))) {
                preloadActivePlaylist(true);
            }
            if (notify) Toast.makeText(this, success
                    ? "Listas do portal atualizadas." : message, Toast.LENGTH_SHORT).show();
        });
    }

    private void renderPlaylists() {
        TvFocus.keep(playlistRows, this::drawPlaylists);
    }

    private void drawPlaylists() {
        playlistRows.removeAllViews();
        java.util.List<Runnable> expiryLabels = new java.util.ArrayList<>();
        JSONArray playlists = readPlaylists();
        String activeId = prefs().getString(ACTIVE, "");
        if (playlists.length() == 0) {
            TextView empty = label("Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.",
                    17, Color.WHITE, false);
            empty.setGravity(Gravity.CENTER);
            empty.setBackground(rounded(PANEL, dp(12)));
            playlistRows.addView(empty, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(110)));
            return;
        }
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject item = playlists.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            String name = item.optString("name", "Lista IPTV");
            String type = item.optString("type", "m3u");
            boolean fromSite = "site".equals(item.optString("source"));
            boolean isActive = id.equals(activeId);

            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(14), dp(8), dp(10), dp(8));
            row.setBackground(rounded(isActive ? Color.rgb(48, 57, 65) : PANEL, dp(10)));
            LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(64));
            rowParams.bottomMargin = dp(7);
            playlistRows.addView(row, rowParams);

            TextView icon = label("♫", 22, ACCENT, true);
            icon.setGravity(Gravity.CENTER);
            row.addView(icon, new LinearLayout.LayoutParams(dp(38), dp(42)));
            LinearLayout text = new LinearLayout(this);
            text.setOrientation(LinearLayout.VERTICAL);
            text.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.MATCH_PARENT, 1);
            textParams.leftMargin = dp(10);
            row.addView(text, textParams);
            text.addView(label(name, 16, Color.WHITE, true));
            LinearLayout details = new LinearLayout(this);
            details.addView(label(("xtream".equals(type) ? "Xtream Codes" : "URL M3U")
                    + (isActive ? "  •  Ativa" : ""), 12, ACCENT, false));
            TextView expiry = label("", 12, Color.WHITE, false);
            expiry.setSingleLine(true);
            expiry.setEllipsize(android.text.TextUtils.TruncateAt.END);
            details.addView(expiry);
            text.addView(details);
            Runnable showExpiry = () -> {
                String validity = PlaylistExpiry.describe(this, item);
                expiry.setText(validity.isEmpty() ? "" : "  •  " + validity);
                expiry.setTextColor(PlaylistExpiry.color(this, item, Color.rgb(218, 219, 225)));
            };
            showExpiry.run();
            expiryLabels.add(showExpiry);

            Button activate = button(isActive ? "Ativa" : "Usar");
            activate.setOnClickListener(v -> {
                if (fromSite) {
                    TugaServiceClient.activatePlaylist(this, id, (success, message) -> {
                        renderPlaylists();
                        Toast.makeText(this, success ? "Lista ativa: " + name : message,
                                Toast.LENGTH_SHORT).show();
                        if (success) preloadActivePlaylist(true);
                    });
                } else {
                    prefs().edit().putString(ACTIVE, id).apply();
                    renderPlaylists();
                    Toast.makeText(this, "Lista ativa: " + name, Toast.LENGTH_SHORT).show();
                    preloadActivePlaylist(true);
                }
            });
            row.addView(activate, new LinearLayout.LayoutParams(dp(92), dp(40)));
            TextView edit = label("✎", 21, Color.WHITE, true);
            edit.setGravity(Gravity.CENTER);
            edit.setContentDescription("Editar " + name);
            edit.setFocusable(true);
            edit.setOnClickListener(v -> showPlaylistDialog(item, fromSite));
            row.addView(edit, new LinearLayout.LayoutParams(dp(42), dp(42)));
            TextView remove = label("×", 25, Color.rgb(240, 110, 110), true);
            remove.setGravity(Gravity.CENTER);
            remove.setOnClickListener(v -> confirmRemove(id, name, fromSite));
            row.addView(remove, new LinearLayout.LayoutParams(dp(42), dp(42)));
        }
        PlaylistExpiry.refresh(this, false, () -> {
            for (Runnable showExpiry : expiryLabels) showExpiry.run();
        });
    }

    private void choosePlaylistType() {
        new AlertDialog.Builder(this)
                .setTitle("Que tipo de lista queres adicionar?")
                .setItems(new String[]{"URL M3U", "Xtream Codes API"}, (dialog, which) -> {
                    selectedType = which == 0 ? "m3u" : "xtream";
                    showPlaylistDialog(null, false);
                })
                .show();
    }

    private void showPlaylistDialog(JSONObject existing, boolean fromSite) {
        editingPlaylistId = existing == null ? null : existing.optString("id", null);
        editingPlaylistFromSite = existing != null && fromSite;
        if (existing != null) selectedType = existing.optString("type", "m3u");
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(8), dp(4), dp(8), dp(4));

        LinearLayout tabs = new LinearLayout(this);
        Button m3uTab = button("URL M3U");
        Button xtreamTab = button("Xtream Codes API");
        tabs.addView(m3uTab, new LinearLayout.LayoutParams(0, dp(42), 1));
        LinearLayout.LayoutParams xtreamTabParams = new LinearLayout.LayoutParams(0, dp(42), 1);
        xtreamTabParams.leftMargin = dp(8);
        tabs.addView(xtreamTab, xtreamTabParams);
        content.addView(tabs);

        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        ScrollView formScroll = new ScrollView(this);
        formScroll.setFillViewport(false);
        formScroll.addView(form);
        LinearLayout.LayoutParams formParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        formParams.topMargin = dp(12);
        content.addView(formScroll, formParams);

        Runnable renderForm = () -> {
            form.removeAllViews();
            nameInput = addField(form, "Nome da lista", "Ex.: A minha lista",
                    InputType.TYPE_CLASS_TEXT);
            if ("m3u".equals(selectedType)) {
                urlInput = addField(form, "URL M3U", "https://servidor/lista.m3u",
                        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                serverInput = usernameInput = passwordInput = null;
                if (existing != null && "m3u".equals(existing.optString("type", "m3u"))) {
                    urlInput.setText(existing.optString("url", ""));
                }
            } else {
                serverInput = addField(form, "Endereço do servidor", "https://servidor:porta",
                        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                usernameInput = addField(form, "Utilizador", "Utilizador Xtream",
                        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
                passwordInput = addField(form, "Palavra-passe", "Palavra-passe Xtream",
                        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                passwordInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                urlInput = null;
                if (existing != null && "xtream".equals(existing.optString("type"))) {
                    serverInput.setText(existing.optString("server", ""));
                    usernameInput.setText(existing.optString("username", ""));
                    passwordInput.setText(existing.optString("password", ""));
                }
            }
            if (existing != null) nameInput.setText(existing.optString("name", ""));
            TextView note = label(fromSite
                    ? "As alterações serão sincronizadas com o serviço TugaIPTV."
                    : "Os dados são guardados localmente neste dispositivo.", 12,
                    Color.rgb(190, 192, 202), false);
            LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            noteParams.topMargin = dp(4);
            form.addView(note, noteParams);
            Button save = button(existing == null ? "Adicionar lista" : "Guardar alterações");
            LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, dp(44));
            saveParams.topMargin = dp(12);
            form.addView(save, saveParams);
            save.setOnClickListener(v -> savePlaylist());
        };

        m3uTab.setOnClickListener(v -> {
            selectedType = "m3u";
            renderForm.run();
        });
        xtreamTab.setOnClickListener(v -> {
            selectedType = "xtream";
            renderForm.run();
        });
        renderForm.run();

        addDialog = new AlertDialog.Builder(this)
                .setTitle(existing == null ? "Adicionar lista de reprodução" : "Editar lista de reprodução")
                .setView(content)
                .setNegativeButton("Fechar", (d, which) -> d.dismiss())
                .create();
        addDialog.show();
        if (addDialog.getWindow() != null) {
            TvFocus.attach(addDialog.getWindow().getDecorView());
            if (tv) nameInput.post(() -> TvFocus.request(nameInput));
            addDialog.getWindow().setLayout((int) (getResources().getDisplayMetrics().widthPixels * 0.86),
                    (int) (getResources().getDisplayMetrics().heightPixels * 0.84));
        }
    }

    private EditText addField(LinearLayout parent, String title, String hint, int inputType) {
        TextView caption = label(title, 13, Color.WHITE, true);
        LinearLayout.LayoutParams captionParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        captionParams.topMargin = dp(5);
        parent.addView(caption, captionParams);
        EditText input = new EditText(this);
        input.setSingleLine(true);
        TvFocus.leaveWithArrows(input);
        input.setTextSize(15 * scale);
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(Color.rgb(160, 162, 173));
        input.setHint(hint);
        input.setInputType(inputType);
        input.setPadding(dp(12), 0, dp(12), 0);
        input.setBackground(rounded(Color.rgb(33, 34, 45), dp(6),
                Color.rgb(105, 107, 120), dp(1)));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(42));
        inputParams.topMargin = dp(4);
        inputParams.bottomMargin = dp(5);
        parent.addView(input, inputParams);
        return input;
    }

    private void savePlaylist() {
        String name = nameInput.getText().toString().trim();
        if (name.isEmpty()) {
            nameInput.setError("Escreve um nome para a lista");
            return;
        }
        JSONObject playlist = new JSONObject();
        try {
            playlist.put("name", name);
            playlist.put("type", selectedType);
            if ("m3u".equals(selectedType)) {
                String url = urlInput.getText().toString().trim();
                if (!(url.startsWith("http://") || url.startsWith("https://"))) {
                    urlInput.setError("Introduz um endereço HTTP ou HTTPS válido");
                    return;
                }
                playlist.put("url", url);
            } else {
                String server = serverInput.getText().toString().trim().replaceAll("/+$", "");
                String username = usernameInput.getText().toString().trim();
                String password = passwordInput.getText().toString();
                if (!(server.startsWith("http://") || server.startsWith("https://"))) {
                    serverInput.setError("O servidor deve começar por http:// ou https://");
                    return;
                }
                if (username.isEmpty()) {
                    usernameInput.setError("Introduz o utilizador");
                    return;
                }
                if (password.isEmpty()) {
                    passwordInput.setError("Introduz a palavra-passe");
                    return;
                }
                playlist.put("server", server);
                playlist.put("username", username);
                playlist.put("password", password);
            }

            if (editingPlaylistId != null && editingPlaylistFromSite) {
                String id = editingPlaylistId;
                TugaServiceClient.updatePlaylist(this, id, playlist, (success, message) -> {
                    if (!success) {
                        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
                        return;
                    }
                    boolean active = id.equals(prefs().getString(ACTIVE, ""));
                    finishPlaylistDialog();
                    renderPlaylists();
                    Toast.makeText(this, "Lista atualizada.", Toast.LENGTH_SHORT).show();
                    if (active) preloadActivePlaylist(true);
                });
                return;
            }

            if (editingPlaylistId != null) {
                JSONArray current = readPlaylists();
                JSONArray updated = new JSONArray();
                boolean found = false;
                for (int i = 0; i < current.length(); i++) {
                    JSONObject item = current.optJSONObject(i);
                    if (item == null) continue;
                    if (editingPlaylistId.equals(item.optString("id"))) {
                        playlist.put("id", editingPlaylistId);
                        String source = item.optString("source", "");
                        if (!source.isEmpty()) playlist.put("source", source);
                        updated.put(playlist);
                        found = true;
                    } else {
                        updated.put(item);
                    }
                }
                if (!found) {
                    Toast.makeText(this, "A lista já não existe neste dispositivo.", Toast.LENGTH_SHORT).show();
                    finishPlaylistDialog();
                    renderPlaylists();
                    return;
                }
                prefs().edit().putString(ITEMS, updated.toString()).apply();
                boolean active = editingPlaylistId.equals(prefs().getString(ACTIVE, ""));
                finishPlaylistDialog();
                renderPlaylists();
                Toast.makeText(this, "Lista atualizada.", Toast.LENGTH_SHORT).show();
                if (active) preloadActivePlaylist(true);
                return;
            }

            playlist.put("id", UUID.randomUUID().toString());
            JSONArray playlists = readPlaylists();
            playlists.put(playlist);
            prefs().edit().putString(ITEMS, playlists.toString())
                    .putString(ACTIVE, playlist.getString("id")).apply();
            Toast.makeText(this, "Lista guardada; a carregar canais, filmes e séries…",
                    Toast.LENGTH_SHORT).show();
            renderPlaylists();
            finishPlaylistDialog();
            preloadActivePlaylist(true);
        } catch (JSONException e) {
            Toast.makeText(this, "Não foi possível guardar a lista", Toast.LENGTH_SHORT).show();
        }
    }

    private AlertDialog addDialog;

    private void finishAddDialog() {
        if (addDialog != null) addDialog.dismiss();
    }

    private void finishPlaylistDialog() {
        finishAddDialog();
        editingPlaylistId = null;
        editingPlaylistFromSite = false;
    }

    private void confirmRemove(String id, String name, boolean fromSite) {
        new AlertDialog.Builder(this)
                .setTitle("Remover lista")
                .setMessage("Queres remover ‘" + name + "’ deste dispositivo?")
                .setNegativeButton("Cancelar", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Remover", (dialog, which) -> {
                    if (fromSite) {
                        TugaServiceClient.deletePlaylist(this, id, (success, message) -> {
                            renderPlaylists();
                            if (!success) Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
                        });
                    } else {
                        removePlaylist(id);
                    }
                })
                .show();
    }

    private void removePlaylist(String id) {
        JSONArray current = readPlaylists();
        JSONArray remaining = new JSONArray();
        for (int i = 0; i < current.length(); i++) {
            JSONObject item = current.optJSONObject(i);
            if (item != null && !id.equals(item.optString("id"))) remaining.put(item);
        }
        SharedPreferences.Editor editor = prefs().edit().putString(ITEMS, remaining.toString());
        if (id.equals(prefs().getString(ACTIVE, ""))) {
            JSONObject next = remaining.optJSONObject(0);
            editor.putString(ACTIVE, next != null ? next.optString("id") : "");
        }
        editor.apply();
        renderPlaylists();
    }

    private void preloadActivePlaylist(boolean reportResult) {
        if (reportResult) showLoadingScreen();
        updateLoadingScreen(5, "A carregar canais de TV ao vivo…");
        IptvPlaylistLoader.preloadActive(this, (result, error) -> {
            updateLoadingScreen(25, "A carregar filmes…");
            IptvVideoLoader.preloadAll(this, this::updateCatalogProgress,
                    (movies, moviesError, series, seriesError) -> {
                        if (isFinishing()) return;
                        int channelCount = result == null ? 0 : result.channels.size();
                        String summary = "Carregados " + channelCount + " canais, "
                                + (movies == null ? 0 : movies.size()) + " filmes e "
                                + (series == null ? 0 : series.size()) + " séries.";
                        String failure = error;
                        if (failure == null || failure.isEmpty()) {
                            failure = moviesError != null ? moviesError : seriesError;
                        }
                        boolean m3uWithoutCatalog = failure != null
                                && failure.contains("não disponibiliza o catálogo Xtream");
                        String message = m3uWithoutCatalog
                                ? "Carregados " + channelCount + " canais. Esta lista não fornece "
                                + "um catálogo Xtream de filmes e séries."
                                : failure == null || failure.isEmpty() ? summary
                                : "Carregamento parcial. " + summary + " " + failure;
                        updateLoadingScreen(100, message);
                        if (reportResult) {
                            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
                            uiHandler.postDelayed(this::hideLoadingScreen, 1_200);
                        }
                    });
        });
    }

    private void updateCatalogProgress(String kind, int completed, int total) {
        int percent;
        String title;
        if ("Série".equals(kind)) {
            title = "A carregar séries…";
            percent = total <= 0 ? 95 : 60 + Math.round(35f * completed / total);
        } else {
            title = "A carregar filmes…";
            percent = total <= 0 ? 60 : 25 + Math.round(35f * completed / total);
        }
        updateLoadingScreen(percent, title);
    }

    private void showLoadingScreen() {
        loadingProgressValue = 0;
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(15, 17, 34));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(dp(24), dp(24), dp(24), dp(24));
        FrameLayout.LayoutParams contentParams = new FrameLayout.LayoutParams(
                dp(390), FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(content, contentParams);

        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.tuga_iptv_mark);
        content.addView(mark, new LinearLayout.LayoutParams(dp(82), dp(82)));
        TextView brand = label("Tuga IPTV", 23, Color.WHITE, true);
        brand.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        brandParams.topMargin = dp(8);
        content.addView(brand, brandParams);

        FrameLayout spinnerHolder = new FrameLayout(this);
        LinearLayout.LayoutParams spinnerParams = new LinearLayout.LayoutParams(dp(74), dp(74));
        spinnerParams.topMargin = dp(26);
        content.addView(spinnerHolder, spinnerParams);
        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        spinnerHolder.addView(spinner, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        loadingPercent = label("0%", 15, Color.WHITE, true);
        loadingPercent.setGravity(Gravity.CENTER);
        spinnerHolder.addView(loadingPercent, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        loadingMessage = label("A preparar a lista…", 14, Color.rgb(215, 217, 226), false);
        loadingMessage.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = dp(20);
        content.addView(loadingMessage, messageParams);

        loadingProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loadingProgress.setMax(100);
        loadingProgress.setProgressTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        loadingProgress.setProgressBackgroundTintList(
                android.content.res.ColorStateList.valueOf(Color.rgb(54, 57, 72)));
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(7));
        barParams.topMargin = dp(15);
        content.addView(loadingProgress, barParams);

        TextView note = label("Na primeira carga, o catálogo completo pode demorar alguns minutos.",
                11, Color.rgb(155, 158, 171), false);
        note.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams noteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        noteParams.topMargin = dp(12);
        content.addView(note, noteParams);

        loadingScreen = root;
        setContentView(root);
    }

    private void updateLoadingScreen(int progress, String message) {
        if (loadingScreen == null || isFinishing()) return;
        loadingProgressValue = Math.max(loadingProgressValue, Math.max(0, Math.min(100, progress)));
        if (loadingProgress != null) loadingProgress.setProgress(loadingProgressValue);
        if (loadingPercent != null) loadingPercent.setText(loadingProgressValue + "%");
        if (loadingMessage != null) loadingMessage.setText(message);
    }

    private void hideLoadingScreen() {
        if (isFinishing() || playlistScreen == null) return;
        setContentView(playlistScreen);
        TvFocus.request(playlistRows);
        loadingScreen = null;
        loadingMessage = null;
        loadingPercent = null;
        loadingProgress = null;
    }

    private JSONArray readPlaylists() {
        try {
            return new JSONArray(prefs().getString(ITEMS, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private Button button(String text) {
        Button button = new Button(this);
        button.setText(AppLanguage.text(this, text));
        button.setTextColor(Color.WHITE);
        button.setTextSize(13 * scale);
        button.setPadding(dp(8), 0, dp(8), 0);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setBackground(rounded(Color.rgb(44, 58, 84), dp(22), Color.rgb(128, 133, 153), dp(1)));
        button.setFocusable(true);
        return button;
    }

    private TextView label(String value, int sizeSp, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(AppLanguage.text(this, value));
        text.setTextColor(color);
        text.setTextSize(sizeSp * scale);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    private GradientDrawable rounded(int color, int radiusDp) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radiusDp));
        return shape;
    }

    private GradientDrawable rounded(int color, int radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable shape = rounded(color, radiusDp);
        shape.setStroke(dp(strokeDp), strokeColor);
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * scale * getResources().getDisplayMetrics().density);
    }
}
