package pt.novoiptv.app;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.io.File;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends BaseActivity {
    private static final String STATE_HOME_VISIBLE = "main_home_visible";
    private static final String NOTIFICATION_PREFS = "tugaiptv_notifications";
    private static final String NOTIFICATION_ITEMS = "items";
    private static final String PENDING_UPDATE_VERSION = "pending_update_version";
    private static final int INSTALL_REQUEST_CODE = 8142;
    private static final int BG = Color.rgb(17, 18, 22);
    private static final int PANEL = Color.rgb(57, 58, 64);
    private static final int MUTED = Color.rgb(185, 186, 192);
    private static final int ACCENT = Color.rgb(40, 215, 160);
    private static final int HOME_BG = Color.rgb(15, 17, 34);
    private static final int HOME_CARD = Color.rgb(20, 21, 44);
    private static final int HOME_BORDER = Color.argb(20, 255, 255, 255);
    private static final int HOME_FOCUS = Color.rgb(244, 171, 63);
    private TextView codeValue;
    private TextView trialInfo;
    private boolean licenseTrial;
    private long licenseExpiresAt;
    private File pendingInstallApk;
    private boolean checkingUpdates;
    private float uiScale = 1f;
    private boolean homeVisible;
    /** Where the Back button leads from the page on screen; null leaves the app. */
    private Runnable backAction;
    private LinearLayout homePage;
    private TextView homeLicense;
    private TextView homePlaylist;
    private TextView homePlaylistInfo;
    private TextView homeTime;
    private TextView homeDate;
    private final TextView[] homeDetails = new TextView[3];
    private final Runnable homeUpdater = this::updateHome;
    private final Handler splashHandler = new Handler(Looper.getMainLooper());
    private final Runnable showPairingAfterSplash = this::checkDeviceLicense;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleBack();
        TugaServiceClient.ensureTrialStart(this);
        // The licence check sends both, to find the subscription paid on the portal.
        appMacAddress();
        deviceKey();
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        float heightDp = getResources().getDisplayMetrics().heightPixels
                / getResources().getDisplayMetrics().density;
        uiScale = Math.max(0.65f, Math.min(1f, heightDp / 480f));
        showSplashScreen();
        splashHandler.postDelayed(() -> {
            showPairingAfterSplash.run();
            checkForUpdates(false);
        }, 3000);
    }

    @Override
    protected boolean goBack() {
        if (backAction == null) return false;
        backAction.run();
        return true;
    }

    private LinearLayout brandLockup(int textSize, int iconSize) {
        LinearLayout brand = new LinearLayout(this);
        brand.setOrientation(LinearLayout.HORIZONTAL);
        brand.setGravity(Gravity.CENTER);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.tuga_iptv_mark);
        mark.setContentDescription("Logótipo TugaIPTV");
        mark.setScaleType(ImageView.ScaleType.FIT_CENTER);
        brand.addView(mark, new LinearLayout.LayoutParams(dp(iconSize), dp(iconSize)));

        TextView name = new TextView(this);
        SpannableString coloredName = new SpannableString("TugaIPTV");
        coloredName.setSpan(new ForegroundColorSpan(Color.rgb(255, 75, 85)), 0, 4,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        coloredName.setSpan(new ForegroundColorSpan(Color.rgb(52, 229, 173)), 4, 8,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        name.setText(coloredName);
        name.setTextSize(textSize * uiScale);
        name.setTypeface(Typeface.create("sans-serif-black", Typeface.NORMAL));
        name.setLetterSpacing(0.06f);
        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        nameParams.leftMargin = dp(8);
        brand.addView(name, nameParams);
        return brand;
    }

    private void showSplashScreen() {
        LinearLayout splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setBackgroundColor(BG);

        splash.addView(brandLockup(44, 112), new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(124)));

        android.widget.ProgressBar progress = new android.widget.ProgressBar(this);
        progress.setIndeterminate(true);
        progress.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(dp(32), dp(32));
        progressParams.topMargin = dp(26);
        splash.addView(progress, progressParams);

        backAction = null;
        setContentView(splash);
    }

    @Override
    protected void onDestroy() {
        splashHandler.removeCallbacks(showPairingAfterSplash);
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        outState.putBoolean(STATE_HOME_VISIBLE, homeVisible);
        super.onSaveInstanceState(outState);
    }

    private void showPairingScreen() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(44), dp(14), dp(44), dp(14));
        page.setBackgroundColor(BG);

        FrameLayout header = new FrameLayout(this);
        header.addView(brandLockup(18, 42), new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, dp(52), Gravity.CENTER));
        TextView online = label("●", 16, ACCENT, true);
        online.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        FrameLayout.LayoutParams onlineParams = new FrameLayout.LayoutParams(dp(42), dp(52),
                Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        header.addView(online, onlineParams);
        page.addView(header, new LinearLayout.LayoutParams(-1, dp(52)));

        trialInfo = label("A consultar o período de teste…", 16, Color.WHITE, true);
        trialInfo.setPadding(dp(16), dp(12), dp(16), dp(12));
        trialInfo.setBackground(rounded(Color.rgb(75, 54, 27), dp(12)));
        LinearLayout.LayoutParams trialParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        trialParams.topMargin = dp(12);
        trialParams.bottomMargin = dp(4);
        page.addView(trialInfo, trialParams);

        LinearLayout columns = new LinearLayout(this);
        columns.setOrientation(LinearLayout.HORIZONTAL);
        columns.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams columnsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1);
        columnsParams.topMargin = dp(10);
        page.addView(columns, columnsParams);

        LinearLayout left = new LinearLayout(this);
        left.setOrientation(LinearLayout.VERTICAL);
        left.setGravity(Gravity.CENTER_VERTICAL);
        columns.addView(left, new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1.65f));

        TextView title = label("Adiciona a tua primeira lista", 27, Color.WHITE, true);
        left.addView(title);
        TextView instructions = label(
                "Acede ao website de gestão e introduz os dados abaixo para associares a tua lista.",
                17, Color.rgb(235, 235, 238), true);
        instructions.setLineSpacing(dp(2), 1f);
        LinearLayout.LayoutParams instructionParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        instructionParams.topMargin = dp(6);
        instructionParams.bottomMargin = dp(12);
        left.addView(instructions, instructionParams);

        LinearLayout deviceRow = credentialRow("▣", "Endereço MAC", appMacAddress());
        addCopyButton(deviceRow, appMacAddress(), "MAC");
        left.addView(deviceRow);
        LinearLayout.LayoutParams rowParams = (LinearLayout.LayoutParams) deviceRow.getLayoutParams();
        rowParams.bottomMargin = dp(8);
        deviceRow.setLayoutParams(rowParams);

        codeValue = label(deviceKey(), 16, Color.WHITE, true);
        LinearLayout codeRow = credentialRow("▣", "Chave do dispositivo", "");
        LinearLayout codeText = (LinearLayout) codeRow.getChildAt(1);
        codeText.addView(codeValue);
        addCopyButton(codeRow, deviceKey(), "código");
        left.addView(codeRow);
        TextView macInfo = label("O Android não disponibiliza o MAC físico; este é um identificador próprio da app.",
                11, Color.rgb(190, 192, 202), false);
        LinearLayout.LayoutParams macInfoParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        macInfoParams.topMargin = dp(7);
        left.addView(macInfo, macInfoParams);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams buttonsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        buttonsParams.topMargin = dp(12);
        left.addView(buttons, buttonsParams);
        Button continueButton = outlineButton("Continuar");
        Button refreshButton = outlineButton("Recarregar");
        Button cancelButton = outlineButton("Cancelar");
        addButton(buttons, continueButton);
        addButton(buttons, refreshButton);
        addButton(buttons, cancelButton);
        continueButton.setOnClickListener(v -> {
            showHomeScreen();
            syncForHome();
        });
        cancelButton.setOnClickListener(v -> finish());

        LinearLayout right = new LinearLayout(this);
        right.setOrientation(LinearLayout.VERTICAL);
        right.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams rightParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 0.9f);
        rightParams.leftMargin = dp(26);
        columns.addView(right, rightParams);

        String configuredUrl = TugaServiceClient.baseUrl(this);
        TextView website = label(configuredUrl.isEmpty()
                ? "⌁  Configurar website" : "⌁  Abrir website de gestão", 17, ACCENT, true);
        website.setGravity(Gravity.CENTER);
        website.setPadding(dp(16), 0, dp(16), 0);
        website.setBackground(rounded(Color.rgb(48, 49, 55), dp(24)));
        website.setOnClickListener(v -> {
            String url = TugaServiceClient.baseUrl(this);
            if (url.isEmpty()) {
                showServiceUrlDialog(website);
            } else if (tv) {
                showPortalAddress(url);
            } else {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (Exception error) { showServiceUrlDialog(website); }
            }
        });
        website.setOnLongClickListener(v -> {
            showServiceUrlDialog(website);
            return true;
        });
        refreshButton.setOnClickListener(v -> {
            if (TugaServiceClient.baseUrl(this).isEmpty()) {
                showServiceUrlDialog(website);
                return;
            }
            TugaServiceClient.sync(this, (success, message) -> {
                if (success) Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
                else new AlertDialog.Builder(this).setTitle("Sincronização")
                        .setMessage(message)
                        .setPositiveButton("OK", (d, w) -> d.dismiss()).show();
            });
        });
        LinearLayout.LayoutParams websiteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44));
        websiteParams.bottomMargin = dp(16);
        right.addView(website, websiteParams);

        Button localPlaylistButton = outlineButton("＋  Adicionar lista pela aplicação");
        LinearLayout.LayoutParams localPlaylistParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(44));
        localPlaylistParams.bottomMargin = dp(12);
        right.addView(localPlaylistButton, localPlaylistParams);
        localPlaylistButton.setOnClickListener(v -> openPlaylists());

        TextView qrPlaceholder = label(tv && !configuredUrl.isEmpty()
                        ? AppLanguage.text(this, "Abre no telemóvel ou no computador:") + "\n\n"
                        + configuredUrl.replaceFirst("^https?://", "")
                        : "O código QR será apresentado\nquando o website estiver disponível.",
                14, Color.rgb(205, 207, 216), true);
        qrPlaceholder.setGravity(Gravity.CENTER);
        qrPlaceholder.setPadding(dp(18), dp(14), dp(18), dp(14));
        qrPlaceholder.setBackground(rounded(PANEL, dp(18)));
        right.addView(qrPlaceholder, new LinearLayout.LayoutParams(dp(250), dp(150)));

        backAction = this::showHomeScreen;
        setContentView(page);
        continueButton.requestFocus();
        refreshTrialStatus();
    }

    private void checkDeviceLicense() {
        showSplashScreen();
        DeviceLicenseClient.check(this, (status, expiresAt, trial, offline, error) -> {
            if (isFinishing()) return;
            if ("active".equals(status)) {
                licenseTrial = trial;
                licenseExpiresAt = expiresAt;
                homeVisible = true;
                showHomeScreen();
                syncForHome();
                if (offline) Toast.makeText(this,
                        "A usar a última licença validada offline.", Toast.LENGTH_LONG).show();
            } else {
                showActivationScreen(error == null ? "" : error);
            }
        });
    }

    private void showActivationScreen(String initialMessage) {
        homeVisible = false;
        String deviceId = SecureDeviceIdentity.getDeviceId(this);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setPadding(dp(42), dp(20), dp(42), dp(20));
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.tuga_iptv_mark);
        mark.setContentDescription("Logótipo TugaIPTV");
        header.addView(mark, new LinearLayout.LayoutParams(dp(42), dp(42)));
        TextView brand = label("TugaIPTV", 20, Color.WHITE, true);
        brand.setLetterSpacing(0.08f);
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(46));
        brandParams.leftMargin = dp(10);
        header.addView(brand, brandParams);
        page.addView(header);

        TextView title = label("Ativação do dispositivo", 25, Color.WHITE, true);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        titleParams.topMargin = dp(18);
        page.addView(title, titleParams);
        TextView explanation = label("Trial gratuito de 10 dias; depois, 4,99 €/mês. Copia o ID ou introduz um código de ativação.",
                15, Color.rgb(215, 216, 223), false);
        explanation.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams explanationParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        explanationParams.topMargin = dp(8);
        page.addView(explanation, explanationParams);

        LinearLayout idRow = credentialRow("▣", "ID do dispositivo (UUID)", SecureDeviceIdentity.formattedId(deviceId));
        addCopyButton(idRow, deviceId, "ID do dispositivo");
        LinearLayout.LayoutParams idParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(64));
        idParams.topMargin = dp(18);
        page.addView(idRow, idParams);

        TextView idNote = label("ID completo: " + deviceId, 11, Color.rgb(190, 192, 202), false);
        idNote.setGravity(Gravity.CENTER);
        idNote.setTextIsSelectable(true);
        LinearLayout.LayoutParams idNoteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        idNoteParams.topMargin = dp(5);
        page.addView(idNote, idNoteParams);

        TextView portalNote = label("Para assinar no portal: MAC " + appMacAddress() + " · Chave " + deviceKey(),
                14, Color.rgb(245, 176, 75), true);
        portalNote.setGravity(Gravity.CENTER);
        portalNote.setTextIsSelectable(true);
        LinearLayout.LayoutParams portalNoteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        portalNoteParams.topMargin = dp(6);
        page.addView(portalNote, portalNoteParams);

        EditText codeInput = new EditText(this);
        codeInput.setSingleLine(true);
        TvFocus.leaveWithArrows(codeInput);
        codeInput.setTextColor(Color.WHITE);
        codeInput.setHintTextColor(Color.rgb(160, 162, 173));
        codeInput.setHint("Código de ativação");
        codeInput.setTextSize(17);
        codeInput.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
        codeInput.setPadding(dp(14), 0, dp(14), 0);
        codeInput.setBackground(rounded(Color.rgb(43, 45, 59), dp(10), Color.rgb(75, 77, 91), dp(1)));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
        inputParams.topMargin = dp(16);
        page.addView(codeInput, inputParams);

        TextView status = label(initialMessage, 13,
                initialMessage.isEmpty() ? Color.rgb(200, 202, 211) : Color.rgb(255, 139, 139), false);
        status.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(38));
        statusParams.topMargin = dp(5);
        page.addView(status, statusParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setGravity(Gravity.CENTER);
        Button activate = outlineButton("Ativar com código");
        Button retry = outlineButton("Verificar licença");
        actions.addView(activate, new LinearLayout.LayoutParams(dp(220), dp(48)));
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(dp(190), dp(48));
        retryParams.leftMargin = dp(12);
        actions.addView(retry, retryParams);
        Button portal = outlineButton("Abrir portal");
        LinearLayout.LayoutParams portalParams = new LinearLayout.LayoutParams(dp(160), dp(48));
        portalParams.leftMargin = dp(12);
        actions.addView(portal, portalParams);
        portal.setOnClickListener(v -> {
            String url = TugaServiceClient.baseUrl(this);
            if (tv) {
                showPortalAddress(url);
                return;
            }
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (Exception error) { status.setText("Abre no telemóvel ou computador: " + url); }
        });
        LinearLayout.LayoutParams actionsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
        page.addView(actions, actionsParams);
        activate.setOnClickListener(v -> {
            String code = codeInput.getText().toString().trim();
            if (code.isEmpty()) {
                status.setText("Introduz o código de ativação.");
                return;
            }
            activate.setEnabled(false);
            status.setText("A validar o código…");
            DeviceLicenseClient.activate(this, code, (result, expiration, trial, offline, error) -> {
                activate.setEnabled(true);
                if ("active".equals(result)) {
                    licenseTrial = trial;
                    licenseExpiresAt = expiration;
                    Toast.makeText(this, "Dispositivo ativado.", Toast.LENGTH_SHORT).show();
                    homeVisible = true;
                    showHomeScreen();
                    syncForHome();
                } else {
                    status.setText(error == null ? "Não foi possível ativar o dispositivo." : error);
                }
            });
        });
        retry.setOnClickListener(v -> checkDeviceLicense());
        backAction = null;
        setContentView(page);
        activate.requestFocus();
        // Registers the MAC on the portal, so that it can be used there to subscribe, and then
        // lets the server align the portal's trial with this device's.
        TugaServiceClient.accessStatus(this, (access, error) -> {
            if (access != null) DeviceLicenseClient.check(this, (result, expiration, trial, offline, checkError) -> { });
        });
    }

    @Override
    protected void onPause() {
        splashHandler.removeCallbacks(homeUpdater);
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateHome();
        if (homePage != null && homePage.getParent() != null) refreshExpiry();
        if (trialInfo != null) refreshTrialStatus();
        confirmCompletedUpdate();
        if (pendingInstallApk != null) {
            File apk = pendingInstallApk;
            pendingInstallApk = null;
            if (android.os.Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls()) {
                launchApkInstaller(apk);
            } else {
                showUpdateError("Permite instalações do TugaIPTV nas definições para continuar.");
            }
        }
    }

    private void refreshTrialStatus() {
        if (trialInfo == null) return;
        trialInfo.setText("A consultar o período de teste…");
        TugaServiceClient.accessStatus(this, (access, error) -> {
            if (trialInfo == null) return;
            if (access == null) {
                trialInfo.setText(TugaServiceClient.baseUrl(this).isEmpty()
                        ? "Trial gratuito de 10 dias; depois, 4,99 €/mês. Liga o website para consultar o estado."
                        : "Trial gratuito de 10 dias; depois, 4,99 €/mês. Estado indisponível.");
                return;
            }
            String status = access.optString("status", "");
            if ("subscribed".equals(status)) {
                trialInfo.setText("Subscrição ativa · 4,99 €/mês");
            } else if ("trial".equals(status)) {
                int days = Math.max(0, access.optInt("days_remaining", 0));
                trialInfo.setText(days == 1
                        ? "Trial gratuito: falta 1 dia · depois, 4,99 €/mês"
                        : "Trial gratuito: faltam " + days + " dias · depois, 4,99 €/mês");
            } else if ("expired".equals(status)) {
                trialInfo.setText("Trial terminado. Continua por 4,99 €/mês no website.");
            } else {
                trialInfo.setText("Trial gratuito de 10 dias; depois, 4,99 €/mês.");
            }
        });
    }

    private LinearLayout credentialRow(String icon, String title, String value) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(14), dp(8), dp(18), dp(8));
        row.setBackground(rounded(PANEL, dp(11)));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(64));
        row.setLayoutParams(params);

        TextView iconView = label(icon, 22, Color.rgb(199, 61, 68), true);
        iconView.setGravity(Gravity.CENTER);
        iconView.setBackground(rounded(Color.WHITE, dp(28)));
        row.addView(iconView, new LinearLayout.LayoutParams(dp(44), dp(44)));

        LinearLayout text = new LinearLayout(this);
        text.setOrientation(LinearLayout.VERTICAL);
        text.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1);
        textParams.leftMargin = dp(15);
        row.addView(text, textParams);
        text.addView(label(title, 14, Color.rgb(245, 176, 75), true));
        if (!value.isEmpty()) text.addView(label(value, 16, Color.WHITE, true));
        return row;
    }

    private void addCopyButton(LinearLayout row, String value, String itemName) {
        TextView copyButton = label("⧉  Copiar", 12, Color.WHITE, true);
        copyButton.setGravity(Gravity.CENTER);
        copyButton.setPadding(dp(10), 0, dp(10), 0);
        copyButton.setBackground(rounded(Color.rgb(73, 74, 82), dp(10)));
        copyButton.setFocusable(true);
        copyButton.setClickable(true);
        copyButton.setContentDescription("Copiar " + itemName);
        LinearLayout.LayoutParams copyParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(40));
        copyParams.leftMargin = dp(10);
        row.addView(copyButton, copyParams);
        copyButton.setOnClickListener(v -> {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText(itemName, value));
                Toast.makeText(this, itemName + " copiado", Toast.LENGTH_SHORT).show();
            }
        });
        copyButton.setOnFocusChangeListener((v, focused) -> copyButton.setBackground(
                rounded(focused ? Color.rgb(40, 53, 51) : Color.rgb(73, 74, 82),
                        dp(10), focused ? ACCENT : Color.TRANSPARENT, dp(focused ? 2 : 0))));
    }

    private void addButton(LinearLayout row, Button button) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.MATCH_PARENT, 1);
        params.rightMargin = dp(8);
        row.addView(button, params);
    }

    private Button outlineButton(String text) {
        Button button = new Button(this);
        button.setText(AppLanguage.text(this, text));
        button.setTextColor(Color.WHITE);
        button.setTextSize(13);
        button.setPadding(dp(12), 0, dp(12), 0);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setBackground(rounded(BG, dp(25), Color.rgb(220, 221, 225), dp(2)));
        button.setFocusable(true);
        button.setFocusableInTouchMode(true);
        button.setOnFocusChangeListener((v, focused) ->
                button.setBackground(rounded(focused ? Color.rgb(40, 53, 51) : BG,
                        dp(25), focused ? ACCENT : Color.rgb(220, 221, 225), dp(2))));
        return button;
    }

    private TextView label(String value, int sizeSp, int color, boolean bold) {
        value = AppLanguage.text(this, value);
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

    private String appMacAddress() {
        android.content.SharedPreferences prefs = getSharedPreferences("tugaiptv_device", MODE_PRIVATE);
        String mac = prefs.getString("mac", null);
        if (mac != null) return mac;

        byte[] address = new byte[6];
        byte[] stable = SecureDeviceIdentity.stableBytes(this, "mac");
        if (stable != null) System.arraycopy(stable, 0, address, 0, address.length);
        else new SecureRandom().nextBytes(address);
        // Locally administered unicast address; Android does not expose the hardware MAC.
        address[0] = (byte) ((address[0] & 0xFE) | 0x02);
        mac = String.format(Locale.ROOT, "%02X:%02X:%02X:%02X:%02X:%02X",
                address[0] & 0xFF, address[1] & 0xFF, address[2] & 0xFF,
                address[3] & 0xFF, address[4] & 0xFF, address[5] & 0xFF);
        prefs.edit().putString("mac", mac).apply();
        return mac;
    }

    private String deviceKey() {
        android.content.SharedPreferences prefs = getSharedPreferences("tugaiptv_device", MODE_PRIVATE);
        String key = prefs.getString("key", null);
        if (key != null) return key;
        // Must be as stable as the MAC: the portal rejects a known MAC with a different key.
        byte[] stable = SecureDeviceIdentity.stableBytes(this, "portal-key");
        int number = stable != null
                ? (int) ((java.nio.ByteBuffer.wrap(stable).getLong() >>> 1) % 900000)
                : new SecureRandom().nextInt(900000);
        key = String.format(Locale.ROOT, "%06d", 100000 + number);
        prefs.edit().putString("key", key).apply();
        return key;
    }

    /** TVs have no browser. */
    private void showPortalAddress(String url) {
        new AlertDialog.Builder(this)
                .setTitle(AppLanguage.text(this, "Portal"))
                .setMessage(AppLanguage.text(this, "Abre no telemóvel ou no computador:") + "\n\n" + url)
                .setPositiveButton("OK", (dialog, which) -> dialog.dismiss())
                .show();
    }

    private void showServiceUrlDialog(TextView websiteButton) {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setTextSize(15);
        input.setText(TugaServiceClient.baseUrl(this));
        input.setHint("https://o-teu-dominio.pt");
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setSelectAllOnFocus(true);
        input.setPadding(dp(12), dp(8), dp(12), dp(8));
        new AlertDialog.Builder(this)
                .setTitle("Endereço do serviço TugaIPTV")
                .setMessage("Introduz o endereço do website/serviço acessível pelo telemóvel.")
                .setView(input)
                .setNegativeButton("Cancelar", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Guardar", (dialog, which) -> {
                    String url = input.getText().toString().trim().replaceAll("/+$", "");
                    if (!url.startsWith("https://")) {
                        new AlertDialog.Builder(this).setMessage(
                                "Usa um endereço https:// para proteger a chave e os dados da lista.")
                                .setPositiveButton("OK", (d, w) -> d.dismiss()).show();
                        return;
                    }
                    TugaServiceClient.setBaseUrl(this, url);
                    websiteButton.setText("⌁  Abrir website de gestão");
                    TugaServiceClient.sync(this, (success, message) -> {
                        if (success) Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
                        else new AlertDialog.Builder(this).setTitle("Sincronização")
                                .setMessage(message)
                                .setPositiveButton("OK", (d, w) -> d.dismiss()).show();
                    });
                })
                .show();
    }

    /** Same design as showHome() in desktop/renderer.js, which the Windows and LG apps share. */
    private void showHomeScreen() {
        homeVisible = true;
        homePage = new LinearLayout(this);
        homePage.setOrientation(LinearLayout.VERTICAL);
        homePage.setPadding(dp(28), dp(16), dp(28), dp(14));
        homePage.setClipChildren(false);
        homePage.setClipToPadding(false);
        homePage.setBackground(new GlowDrawable(HOME_BG, HOME_BG, 0)
                .glow(0f, 0f, 0.54f, 0.48f, Color.rgb(29, 33, 69))
                .glow(1f, 1f, 0.42f, 0.42f, Color.rgb(20, 40, 58)));

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.addView(brandLockup(25, 44), new LinearLayout.LayoutParams(-2, dp(60)));
        header.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        addToolbarButton(header, "Notificações", this::showNotifications);
        addToolbarButton(header, "Portal", this::showPairingScreen);
        addToolbarButton(header, "Atualizar", () -> checkForUpdates(true));
        addToolbarButton(header, "Definições", this::showSettings);
        addToolbarButton(header, "Sair", this::confirmExit);
        TextView online = label("●", 12, ACCENT, true);
        online.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams onlineParams = new LinearLayout.LayoutParams(dp(18), -2);
        onlineParams.leftMargin = dp(7);
        header.addView(online, onlineParams);
        homePage.addView(header, new LinearLayout.LayoutParams(-1, dp(60)));

        homeLicense = label("", 13, Color.WHITE, true);
        homeLicense.setPadding(dp(13), dp(7), dp(13), dp(7));
        homeLicense.setBackground(licenseBackground());
        LinearLayout.LayoutParams licenseParams = new LinearLayout.LayoutParams(-1, -2);
        licenseParams.topMargin = dp(6);
        homePage.addView(homeLicense, licenseParams);

        LinearLayout grid = new LinearLayout(this);
        grid.setClipChildren(false);
        LinearLayout.LayoutParams gridParams = new LinearLayout.LayoutParams(-1, 0, 1);
        gridParams.topMargin = dp(12);
        gridParams.bottomMargin = dp(12);
        homePage.addView(grid, gridParams);

        View liveCard = homeCard(0, "TV ao vivo", R.drawable.ic_home_live, Color.rgb(255, 75, 85),
                () -> startActivity(new Intent(this, LiveTvActivity.class)));
        homeColumn(grid).addView(liveCard, new LinearLayout.LayoutParams(-1, 0, 1));

        LinearLayout movies = homeColumn(grid);
        movies.addView(homeCard(1, "Filmes", R.drawable.ic_home_movies,
                Color.rgb(139, 108, 255), () -> openLibrary("Filmes")),
                new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout moviesShortcuts = homeShortcuts(movies);
        addShortcut(moviesShortcuts, "Listas de reprodução", R.drawable.ic_home_playlists,
                this::openPlaylists);

        LinearLayout series = homeColumn(grid);
        series.addView(homeCard(2, "Séries", R.drawable.ic_home_series, ACCENT,
                () -> openLibrary("Série")), new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout seriesShortcuts = homeShortcuts(series);
        addShortcut(seriesShortcuts, "Catch Up", R.drawable.ic_home_catchup,
                () -> startActivity(new Intent(this, CatchUpActivity.class)));
        addShortcut(seriesShortcuts, "Favoritos", R.drawable.ic_home_favorites,
                () -> openSavedMedia(SavedMediaActivity.TAB_FAVORITES));

        LinearLayout footer = new LinearLayout(this);
        footer.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout playlist = new LinearLayout(this);
        playlist.setOrientation(LinearLayout.VERTICAL);
        homePlaylist = label("", 13, Color.WHITE, true);
        homePlaylist.setSingleLine(true);
        homePlaylist.setEllipsize(android.text.TextUtils.TruncateAt.END);
        playlist.addView(homePlaylist);
        homePlaylistInfo = label("", 12, Color.rgb(218, 219, 225), false);
        playlist.addView(homePlaylistInfo);
        footer.addView(playlist, new LinearLayout.LayoutParams(0, -2, 1));
        LinearLayout clock = new LinearLayout(this);
        clock.setOrientation(LinearLayout.VERTICAL);
        clock.setGravity(Gravity.RIGHT);
        homeTime = label("", 18, Color.WHITE, true);
        homeTime.setIncludeFontPadding(false);
        clock.addView(homeTime, new LinearLayout.LayoutParams(-2, -2));
        homeDate = label("", 12, Color.rgb(218, 219, 225), false);
        clock.addView(homeDate, new LinearLayout.LayoutParams(-2, -2));
        footer.addView(clock);
        homePage.addView(footer, new LinearLayout.LayoutParams(-1, dp(42)));

        backAction = tv ? this::confirmExit : null;
        setContentView(homePage);
        TvFocus.request(liveCard);
        updateHome();
        refreshExpiry();
    }

    private void refreshExpiry() {
        PlaylistExpiry.refresh(this, true, () -> { if (!isFinishing()) updateHome(); });
    }

    /** Refreshes the texts that change while the home screen stays open. */
    private void updateHome() {
        splashHandler.removeCallbacks(homeUpdater);
        if (homePage == null || homePage.getParent() == null) return;
        homeLicense.setText(AppLanguage.text(this, licenseStatusMessage()));
        String playlist = activePlaylistName();
        homePlaylist.setText(AppLanguage.text(this, "Lista de reprodução atual: " + playlist));
        JSONObject active = PlaylistExpiry.active(this);
        String expiry = active == null ? "" : PlaylistExpiry.describe(this, active);
        homePlaylistInfo.setText(!expiry.isEmpty() ? expiry
                : AppLanguage.text(this, playlist.equals("Nenhuma")
                ? "Adiciona a tua lista ou sincroniza com o portal"
                : "Lista guardada neste dispositivo"));
        int infoColor = Color.rgb(218, 219, 225);
        homePlaylistInfo.setTextColor(active == null ? infoColor
                : PlaylistExpiry.color(this, active, infoColor));
        String[] kinds = {IptvPlaylistLoader.COUNT_LIVE, "Filmes", "Série"};
        String[] units = {"canais", "filmes", "séries"};
        String[] subtitles = {"Canais e programação", "Catálogo e pesquisa", "Temporadas e episódios"};
        for (int i = 0; i < kinds.length; i++) {
            int count = IptvPlaylistLoader.activeCount(this, kinds[i]);
            homeDetails[i].setText(count > 0
                    ? String.format(Locale.ROOT, "%,d", count).replace(',', '\u00A0') + " "
                    + AppLanguage.text(this, units[i]) : AppLanguage.text(this, subtitles[i]));
        }
        Date now = new Date();
        homeTime.setText(android.text.format.DateFormat.getTimeFormat(this).format(now));
        homeDate.setText(new java.text.SimpleDateFormat("dd/MM/yyyy", Locale.ROOT).format(now));
        splashHandler.postDelayed(homeUpdater, 10_000);
    }

    private void addToolbarButton(LinearLayout header, String title, Runnable action) {
        TextView button = label(title, 11, Color.WHITE, true);
        button.setGravity(Gravity.CENTER);
        button.setPadding(dp(12), 0, dp(12), 0);
        button.setSingleLine(true);
        onHomeAction(button, action, focused -> button.setBackground(new GlowDrawable(
                focused ? Color.rgb(64, 67, 82) : Color.argb(204, 47, 49, 62),
                focused ? Color.rgb(64, 67, 82) : Color.argb(204, 47, 49, 62), dp(19))
                .border(focused ? HOME_FOCUS : HOME_BORDER, focused ? dp(2) : hairline())));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, dp(38));
        params.leftMargin = dp(7);
        header.addView(button, params);
    }

    private LinearLayout homeColumn(LinearLayout grid) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setClipChildren(false);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -1, 1);
        if (grid.getChildCount() > 0) params.leftMargin = dp(12);
        grid.addView(column, params);
        return column;
    }

    private LinearLayout homeShortcuts(LinearLayout column) {
        LinearLayout row = new LinearLayout(this);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(50));
        params.topMargin = dp(12);
        column.addView(row, params);
        return row;
    }

    private View homeCard(int index, String title, int icon, int tone, Runnable action) {
        boolean large = index == 0;
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);
        card.setClipChildren(false);
        card.setElevation(dp(6));
        GlowDrawable background = new GlowDrawable(Color.rgb(31, 33, 66), HOME_CARD, dp(16))
                .glow(0.5f, 0f, 0.6375f, 0.525f, (tone & 0x00FFFFFF) | (87 << 24));
        card.setBackground(background);
        onHomeAction(card, action, focused -> {
            background.border(focused ? tone : GlowDrawable.mix(tone, 0.28f, Color.rgb(40, 43, 60)),
                    focused ? dp(2) : hairline());
            card.setTranslationY(focused ? -dp(3) : 0);
        });

        ImageView image = new ImageView(this);
        int size = dp(large ? 108 : 84);
        int padding = Math.round(size * 0.23f);
        image.setImageResource(icon);
        image.setPadding(padding, padding, padding, padding);
        GradientDrawable tile = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[]{tone, GlowDrawable.mix(tone, 0.55f, HOME_CARD)});
        tile.setCornerRadius(dp(large ? 30 : 24));
        image.setBackground(tile);
        image.setElevation(dp(6));
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            image.setOutlineSpotShadowColor(tone);
            image.setOutlineAmbientShadowColor(tone);
        }
        card.addView(image, new LinearLayout.LayoutParams(size, size));
        TextView caption = label(title, large ? 24 : 20, Color.WHITE, true);
        LinearLayout.LayoutParams captionParams = new LinearLayout.LayoutParams(-2, -2);
        captionParams.topMargin = dp(12);
        card.addView(caption, captionParams);
        homeDetails[index] = label("", 12, Color.rgb(197, 200, 214), false);
        card.addView(homeDetails[index], new LinearLayout.LayoutParams(-2, -2));
        return card;
    }

    private void addShortcut(LinearLayout row, String title, int icon, Runnable action) {
        LinearLayout button = new LinearLayout(this);
        button.setGravity(Gravity.CENTER_VERTICAL);
        button.setPadding(dp(14), 0, dp(14), 0);
        onHomeAction(button, action, focused -> button.setBackground(new GlowDrawable(
                focused ? Color.rgb(68, 89, 130) : Color.rgb(58, 75, 110),
                focused ? Color.rgb(52, 68, 101) : Color.rgb(44, 58, 86), dp(12))
                .border(focused ? HOME_FOCUS : HOME_BORDER, focused ? dp(2) : hairline())));
        ImageView image = new ImageView(this);
        image.setImageResource(icon);
        button.addView(image, new LinearLayout.LayoutParams(dp(20), dp(20)));
        TextView caption = label(title, 13, Color.WHITE, true);
        caption.setSingleLine(true);
        caption.setEllipsize(android.text.TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams captionParams = new LinearLayout.LayoutParams(0, -2, 1);
        captionParams.leftMargin = dp(9);
        button.addView(caption, captionParams);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -1, 1);
        if (row.getChildCount() > 0) params.leftMargin = dp(12);
        row.addView(button, params);
    }

    private interface FocusStyle { void apply(boolean focused); }

    /** Highlights the view both under a finger and when a TV remote moves to it. */
    private void onHomeAction(View view, Runnable action, FocusStyle style) {
        view.setFocusable(true);
        view.setClickable(true);
        view.setOnClickListener(v -> action.run());
        view.setOnFocusChangeListener((v, focused) -> style.apply(focused));
        view.setOnTouchListener((v, event) -> {
            int type = event.getActionMasked();
            if (type == android.view.MotionEvent.ACTION_DOWN) style.apply(true);
            else if (type == android.view.MotionEvent.ACTION_UP
                    || type == android.view.MotionEvent.ACTION_CANCEL) style.apply(v.isFocused());
            return false;
        });
        style.apply(false);
    }

    private android.graphics.drawable.Drawable licenseBackground() {
        android.graphics.drawable.LayerDrawable layers = new android.graphics.drawable.LayerDrawable(
                new android.graphics.drawable.Drawable[]{
                        rounded(licenseTrial ? Color.rgb(244, 171, 63) : ACCENT, 10),
                        rounded(licenseTrial ? Color.rgb(75, 54, 27) : Color.rgb(23, 58, 48), 10)});
        layers.setLayerInset(0, 0, 0, dp(40), 0);
        layers.setLayerInset(1, dp(3), 0, 0, 0);
        return layers;
    }

    private float hairline() {
        return Math.max(1f, getResources().getDisplayMetrics().density * 0.75f);
    }

    private void openLibrary(String kind) {
        startActivity(new Intent(this, VideoLibraryActivity.class)
                .putExtra(VideoLibraryActivity.EXTRA_KIND, kind));
    }

    private void showSectionMessage(String section) {
        new AlertDialog.Builder(this)
                .setTitle(section)
                .setMessage("Esta área será ligada à lista quando criarmos o respetivo ecrã e a ligação ao website.")
                .setPositiveButton("OK", (dialog, which) -> dialog.dismiss())
                .show();
    }

    private void confirmExit() {
        new AlertDialog.Builder(this)
                .setTitle(AppLanguage.text(this, "Sair"))
                .setMessage(AppLanguage.text(this, "Desejas sair da aplicação?"))
                .setPositiveButton(AppLanguage.text(this, "Sim"), (dialog, which) -> finish())
                .setNegativeButton(AppLanguage.text(this, "Não"), (dialog, which) -> dialog.dismiss())
                .show();
    }

    private void showNotifications() {
        JSONArray loadedItems;
        try {
            loadedItems = new JSONArray(getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE)
                    .getString(NOTIFICATION_ITEMS, "[]"));
        } catch (JSONException ignored) {
            loadedItems = new JSONArray();
        }
        final JSONArray items = loadedItems;
        if (items.length() == 0) {
            new AlertDialog.Builder(this)
                    .setTitle(AppLanguage.text(this, "Notificações"))
                    .setMessage(AppLanguage.text(this, "Sem notificações."))
                    .setPositiveButton(AppLanguage.text(this, "OK"), (dialog, which) -> dialog.dismiss())
                    .show();
            return;
        }
        String[] entries = new String[items.length()];
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) {
                entries[i] = "";
                continue;
            }
            entries[i] = item.optString("title") + "\n" + item.optString("message");
        }
        new AlertDialog.Builder(this)
                .setTitle(AppLanguage.text(this, "Notificações"))
                .setItems(entries, (dialog, which) -> {
                    JSONObject item = items.optJSONObject(which);
                    if (item != null && item.optBoolean("has_update")) checkForUpdates(true);
                })
                .setNeutralButton(AppLanguage.text(this, "Limpar notificações"),
                        (dialog, which) -> getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE)
                                .edit().remove(NOTIFICATION_ITEMS).remove("last_notified_version").apply())
                .setNegativeButton(AppLanguage.text(this, "Fechar"), (dialog, which) -> dialog.dismiss())
                .show();
    }

    private void addNotification(String title, String message, boolean hasUpdate) {
        android.content.SharedPreferences prefs = getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE);
        if (hasUpdate) {
            String version = title.substring(title.lastIndexOf(' ') + 1);
            if (version.equals(prefs.getString("last_notified_version", ""))) return;
            prefs.edit().putString("last_notified_version", version).apply();
        }
        JSONArray current;
        try { current = new JSONArray(prefs.getString(NOTIFICATION_ITEMS, "[]")); }
        catch (JSONException ignored) { current = new JSONArray(); }
        JSONArray updated = new JSONArray();
        JSONObject entry = new JSONObject();
        try {
            entry.put("title", title);
            entry.put("message", message);
            entry.put("has_update", hasUpdate);
            entry.put("created_at", System.currentTimeMillis());
            updated.put(entry);
            for (int i = 0; i < current.length() && updated.length() < 30; i++) {
                JSONObject old = current.optJSONObject(i);
                if (old != null) updated.put(old);
            }
        } catch (JSONException ignored) { return; }
        prefs.edit().putString(NOTIFICATION_ITEMS, updated.toString()).apply();
    }

    private void confirmCompletedUpdate() {
        android.content.SharedPreferences prefs = getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE);
        String expected = prefs.getString(PENDING_UPDATE_VERSION, "");
        if (expected.isEmpty() || !expected.equals(BuildConfig.VERSION_NAME)) return;
        prefs.edit().remove(PENDING_UPDATE_VERSION).apply();
        addNotification(AppLanguage.text(this, "Instalação completa"),
                AppLanguage.text(this, "A versão ") + expected
                        + AppLanguage.text(this, " foi instalada com sucesso."), false);
        Toast.makeText(this, AppLanguage.text(this, "Instalação completa"), Toast.LENGTH_LONG).show();
    }

    private void showSettings() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(BG);

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(20), 0, dp(20), 0);
        TextView back = label("‹", 30, Color.WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(PANEL, dp(24)));
        back.setFocusable(true);
        back.setOnClickListener(v -> showHomeScreen());
        header.addView(back, new LinearLayout.LayoutParams(dp(42), dp(54)));
        TextView title = label("Definições", 22, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(54));
        titleParams.leftMargin = dp(8);
        header.addView(title, titleParams);
        page.addView(header, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(58)));
        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        LinearLayout grid = new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        grid.setPadding(dp(26), dp(8), dp(26), dp(22));
        String[][] items = {
                {"▤", "Listas de reprodução"}, {"⌂", "Conta e dispositivo"}, {"↻", "Atualizar agora"},
                {"⇄", "Formato de transmissão"}, {"文", "Idioma"}, {"▶", "TV ao vivo"},
                {"ⓘ", "Versão da aplicação"},
                {"?", "Ajuda e FAQ"}
        };
        for (int start = 0; start < items.length; start += 3) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            for (int column = 0; column < 3 && start + column < items.length; column++) {
                String[] item = items[start + column];
                TextView tile = label(item[0] + "   " + AppLanguage.text(this, item[1]),
                        15, Color.WHITE, false);
                tile.setGravity(Gravity.CENTER_VERTICAL);
                tile.setPadding(dp(14), 0, dp(8), 0);
                tile.setSingleLine(true);
                tile.setEllipsize(android.text.TextUtils.TruncateAt.END);
                tile.setBackground(rounded(PANEL, dp(8)));
                tile.setFocusable(true);
                tile.setClickable(true);
                tile.setOnFocusChangeListener((v, focused) -> tile.setBackground(rounded(
                        focused ? Color.rgb(64, 67, 82) : PANEL, dp(8))));
                tile.setOnClickListener(v -> {
                    switch (item[1]) {
                        case "Listas de reprodução": startActivity(new Intent(this, PlaylistActivity.class)); break;
                        case "Conta e dispositivo": showPairingScreen(); break;
                        case "Atualizar agora": checkForUpdates(true); break;
                        case "Formato de transmissão": showLiveStreamFormatPage(); break;
                        case "Idioma": showLanguagePage(); break;
                        case "TV ao vivo": startActivity(new Intent(this, LiveTvActivity.class)); break;
                        case "Versão da aplicação": showSettingsInfoPage("Versão da aplicação",
                                "TugaIPTV\nVersão " + getAppVersion()); break;
                        case "Ajuda e FAQ": showSettingsInfoPage("Ajuda e FAQ",
                                "Adiciona ou gere as tuas listas em Listas de reprodução.\n\n"
                                        + "Para instalar uma versão nova, escolhe Atualizar agora.\n\n"
                                        + "O endereço e o código do dispositivo estão em Conta e dispositivo."); break;
                    }
                });
                LinearLayout.LayoutParams tileParams = new LinearLayout.LayoutParams(0, dp(54), 1);
                tileParams.setMargins(dp(4), dp(4), dp(4), dp(4));
                row.addView(tile, tileParams);
            }
            grid.addView(row, new LinearLayout.LayoutParams(-1, dp(62)));
        }
        scroll.addView(grid);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        backAction = this::showHomeScreen;
        setContentView(page);
        TvFocus.request(grid);
    }

    private void showLiveStreamFormatPage() {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(26), dp(18), dp(26), dp(22));
        TextView description = label("Escolhe como a aplicação pede o vídeo aos canais.\n"
                + "Automático mantém o endereço original da lista.", 15,
                Color.rgb(210, 212, 221), false);
        description.setPadding(dp(4), dp(4), dp(4), dp(14));
        content.addView(description);
        String[] values = {LiveStreamFormat.AUTO, LiveStreamFormat.HLS, LiveStreamFormat.MPEG_TS};
        String[] names = {"Automático (recomendado)", "HLS", "MPEG-TS"};
        for (int i = 0; i < values.length; i++) {
            final String value = values[i];
            boolean selected = value.equals(LiveStreamFormat.selected(this));
            TextView option = label((selected ? "✓   " : "     ") + names[i], 17,
                    Color.WHITE, selected);
            option.setGravity(Gravity.CENTER_VERTICAL);
            option.setPadding(dp(16), 0, dp(12), 0);
            option.setBackground(rounded(selected ? Color.rgb(48, 57, 65) : PANEL, dp(12)));
            option.setFocusable(true);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(58));
            params.bottomMargin = dp(9);
            content.addView(option, params);
            option.setOnClickListener(v -> {
                LiveStreamFormat.setSelected(this, value);
                showLiveStreamFormatPage();
                Toast.makeText(this, "Formato: " + LiveStreamFormat.label(this)
                        + ". Aplica-se ao próximo canal.", Toast.LENGTH_LONG).show();
            });
        }
        showSettingsSubpage("Formato de transmissão", content);
    }

    private void showSettingsInfoPage(String title, String message) {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(26), dp(18), dp(26), dp(22));
        TextView card = label(message, 17, Color.WHITE, false);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setPadding(dp(18), dp(16), dp(18), dp(16));
        card.setBackground(rounded(PANEL, dp(12)));
        content.addView(card, new LinearLayout.LayoutParams(-1, -2));
        showSettingsSubpage(title, content);
    }

    private void showLanguagePage() {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(26), dp(18), dp(26), dp(22));
        TextView description = label("Escolhe o idioma da aplicação. A alteração aplica-se aos ecrãs da app.",
                15, Color.rgb(210, 212, 221), false);
        description.setPadding(dp(4), dp(4), dp(4), dp(14));
        content.addView(description);
        String current = AppLanguage.isEnglish(this) ? "en" : "pt";
        addLanguageOption(content, "pt", "Português", current);
        addLanguageOption(content, "en", "English", current);
        showSettingsSubpage("Idioma da aplicação", content);
    }

    private void addLanguageOption(LinearLayout content, String language, String name, String current) {
        boolean selected = language.equals(current);
        TextView option = label((selected ? "✓   " : "     ") + name, 17, Color.WHITE, selected);
        option.setGravity(Gravity.CENTER_VERTICAL);
        option.setPadding(dp(16), 0, dp(12), 0);
        option.setBackground(rounded(selected ? Color.rgb(48, 57, 65) : PANEL, dp(12)));
        option.setFocusable(true);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(58));
        params.bottomMargin = dp(9);
        content.addView(option, params);
        option.setOnClickListener(v -> {
            AppLanguage.set(this, language);
            showSettings();
            Toast.makeText(this, language.equals("en") ? "Language changed to English."
                    : "Idioma alterado para Português.", Toast.LENGTH_SHORT).show();
        });
    }

    private void showSettingsSubpage(String titleText, View content) {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(BG);
        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(20), 0, dp(20), 0);
        TextView back = label("‹", 30, Color.WHITE, false);
        back.setGravity(Gravity.CENTER);
        back.setBackground(rounded(PANEL, dp(24)));
        back.setFocusable(true);
        back.setOnClickListener(v -> showSettings());
        header.addView(back, new LinearLayout.LayoutParams(dp(42), dp(54)));
        TextView title = label(titleText, 22, ACCENT, true);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(-2, dp(54));
        titleParams.leftMargin = dp(10);
        header.addView(title, titleParams);
        page.addView(header, new LinearLayout.LayoutParams(-1, dp(58)));
        page.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        backAction = this::showSettings;
        setContentView(page);
        TvFocus.request(back);
        TvFocus.request(content);
    }

    private String getAppVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception ignored) {
            return "desconhecida";
        }
    }

    private void checkForUpdates(boolean manual) {
        if (checkingUpdates) return;
        checkingUpdates = true;
        android.app.ProgressDialog progress = null;
        if (manual) {
            progress = new android.app.ProgressDialog(this);
            progress.setMessage("A verificar atualizações…");
            progress.setCancelable(false);
            progress.show();
        }
        android.app.ProgressDialog shownProgress = progress;
        AppUpdateManager.check((update, error) -> {
            checkingUpdates = false;
            if (shownProgress != null && shownProgress.isShowing()) shownProgress.dismiss();
            if (error != null) {
                if (manual) showUpdateError(error);
                return;
            }
            if (update == null) {
                if (manual) new AlertDialog.Builder(this)
                        .setTitle("Atualizações")
                        .setMessage("Já tens a versão " + BuildConfig.VERSION_NAME + ".")
                        .setPositiveButton("OK", (dialog, which) -> dialog.dismiss())
                        .show();
                return;
            }
            String notes = update.notes.isEmpty() ? "Melhorias e correções." : update.notes;
            if (notes.length() > 1800) notes = notes.substring(0, 1800) + "…";
            String message = "Versão " + update.version + " disponível.\n\n"
                    + update.title + "\n\nAtualizações:\n" + notes;
            addNotification(AppLanguage.text(this, "Nova versão disponível: ") + update.version,
                    AppLanguage.text(this, "Versão ") + update.version + " disponível. "
                            + update.title, true);
            new AlertDialog.Builder(this)
                    .setTitle("Nova versão disponível")
                    .setMessage(message)
                    .setPositiveButton("Transferir e instalar", (dialog, which) -> downloadUpdate(update))
                    .setNegativeButton("Mais tarde", (dialog, which) -> dialog.dismiss())
                    .show();
        });
    }

    private void downloadUpdate(AppUpdateManager.Update update) {
        getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE).edit()
                .putString(PENDING_UPDATE_VERSION, update.version).apply();
        android.app.ProgressDialog progress = new android.app.ProgressDialog(this);
        progress.setMessage("A descarregar a versão " + update.version + "…");
        progress.setCancelable(false);
        progress.show();
        AppUpdateManager.download(this, update.downloadUrl, (apk, error) -> {
            if (progress.isShowing()) progress.dismiss();
            if (error != null || apk == null) {
                getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE).edit()
                        .remove(PENDING_UPDATE_VERSION).apply();
                showUpdateError(error == null ? "Não foi possível descarregar o APK." : error);
                return;
            }
            if (android.os.Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                pendingInstallApk = apk;
                try {
                    Intent settings = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    startActivity(settings);
                } catch (Exception exception) {
                    pendingInstallApk = null;
                    showUpdateError("Abre as definições do Android e permite instalar aplicações do TugaIPTV.");
                }
                return;
            }
            launchApkInstaller(apk);
        });
    }

    private void launchApkInstaller(File apk) {
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_INSTALL_PACKAGE);
            install.setData(uri);
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(install, INSTALL_REQUEST_CODE);
        } catch (Exception exception) {
            showUpdateError("Não foi possível abrir o instalador do Android.");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != INSTALL_REQUEST_CODE) return;
        String expected = getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE)
                .getString(PENDING_UPDATE_VERSION, "");
        if (!expected.isEmpty() && expected.equals(BuildConfig.VERSION_NAME)) {
            confirmCompletedUpdate();
        } else if (resultCode != RESULT_OK) {
            getSharedPreferences(NOTIFICATION_PREFS, MODE_PRIVATE).edit()
                    .remove(PENDING_UPDATE_VERSION).apply();
        }
    }

    private void showUpdateError(String message) {
        new AlertDialog.Builder(this)
                .setTitle("Atualizações")
                .setMessage(message)
                .setPositiveButton("OK", (dialog, which) -> dialog.dismiss())
                .show();
    }

    private void openPlaylists() {
        startActivity(new Intent(this, PlaylistActivity.class));
    }

    private void openSavedMedia(String tab) {
        Intent intent = new Intent(this, SavedMediaActivity.class);
        intent.putExtra(SavedMediaActivity.EXTRA_TAB, tab);
        startActivity(intent);
    }

    private void syncForHome() {
        String activeId = getSharedPreferences("tugaiptv_playlists", MODE_PRIVATE)
                .getString("active_id", "");
        if (activeId.isEmpty()) return;
        if (TugaServiceClient.baseUrl(this).isEmpty()) {
            IptvPlaylistLoader.preloadActive(this, (result, error) -> updateHome());
            return;
        }
        TugaServiceClient.sync(this, (success, message) -> {
            if (success) {
                IptvPlaylistLoader.preloadActive(this, (result, error) -> updateHome());
            } else if (message != null && message.toLowerCase(Locale.ROOT).contains("teste terminou")) {
                new AlertDialog.Builder(this)
                        .setTitle("Período de teste terminado")
                        .setMessage("Ativa a assinatura de 4,99 €/mês no portal para continuares a usar as listas.")
                        .setPositiveButton("Abrir portal", (dialog, which) -> {
                            if (tv) {
                                showPortalAddress(TugaServiceClient.baseUrl(this));
                                return;
                            }
                            try { startActivity(new Intent(Intent.ACTION_VIEW,
                                    Uri.parse(TugaServiceClient.baseUrl(this)))); }
                            catch (Exception ignored) { }
                        })
                        .setNegativeButton("Fechar aplicação", (dialog, which) -> finish())
                        .setCancelable(false)
                        .show();
            }
        });
    }

    private String licenseStatusMessage() {
        if (licenseTrial) {
            long remaining = licenseExpiresAt - System.currentTimeMillis();
            long days = Math.max(0, (remaining + 86_400_000L - 1) / 86_400_000L);
            if (AppLanguage.isEnglish(this)) {
                return "Free trial: " + days + (days == 1 ? " day" : " days")
                        + " left · then €4.99/month";
            }
            return days == 1
                    ? "Trial gratuito: falta 1 dia · depois, 4,99 €/mês"
                    : "Trial gratuito: faltam " + days + " dias · depois, 4,99 €/mês";
        }
        return licenseExpiresAt > 0
                ? "Licença ativa até " + new java.text.SimpleDateFormat("dd/MM/yyyy", Locale.ROOT)
                .format(new Date(licenseExpiresAt)) : "Licença ativa";
    }

    private String activePlaylistName() {
        android.content.SharedPreferences prefs = getSharedPreferences("tugaiptv_playlists", MODE_PRIVATE);
        String activeId = prefs.getString("active_id", "");
        try {
            JSONArray playlists = new JSONArray(prefs.getString("items", "[]"));
            for (int i = 0; i < playlists.length(); i++) {
                JSONObject item = playlists.optJSONObject(i);
                if (item != null && activeId.equals(item.optString("id"))) {
                    return item.optString("name", "Lista IPTV");
                }
            }
        } catch (JSONException ignored) {
            // An empty label is shown when local playlist data is missing or invalid.
        }
        return "Nenhuma";
    }

    private int dp(int value) {
        return Math.round(value * uiScale * getResources().getDisplayMetrics().density);
    }

}
