package pt.tuga.iptv

import android.net.Uri
import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.compose.BackHandler
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.io.File
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

private val Bg = Color(0xFF080B14)
private val Panel = Color(0xFF141B2B)
private val Accent = Color(0xFF168BCE)
private val Cyan = Color(0xFF00D9FF)
private val Muted = Color(0xFF9AA7BD)

data class Channel(val name: String, val url: String, val group: String = "Outros", val logo: String? = null)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val crashFile = File(filesDir, "last_crash.txt")
        val previousHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { crashFile.writeText(Log.getStackTraceString(error)) }
            previousHandler?.uncaughtException(thread, error)
        }
        val lastCrash = runCatching { if (crashFile.exists()) crashFile.readText() else null }.getOrNull()
        setContent { TugaApp(lastCrash = lastCrash, onDismissCrash = { runCatching { crashFile.delete() } }) }
    }
}

private val http = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .build()

@Composable
fun TugaApp(lastCrash: String? = null, onDismissCrash: () -> Unit = {}) {
    var crashText by remember { mutableStateOf(lastCrash) }
    IboShell()
    if (crashText != null) {
        AlertDialog(
            onDismissRequest = { crashText = null; onDismissCrash() },
            confirmButton = { TextButton(onClick = { crashText = null; onDismissCrash() }) { Text("Fechar") } },
            title = { Text("A app fechou da última vez") },
            text = {
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    Text(crashText.orEmpty(), fontSize = 10.sp)
                }
            }
        )
    }
}

@Composable
fun SettingsScreen(
    source: String, host: String, onHost: (String) -> Unit,
    user: String, onUser: (String) -> Unit,
    pass: String, onPass: (String) -> Unit,
    onImport: () -> Unit, onLoadM3uUrl: (String) -> Unit,
    onConnect: () -> Unit, onBack: () -> Unit,
    loading: Boolean, status: String
) {
    var m3uUrl by remember { mutableStateOf("") }
    val focusManager = LocalFocusManager.current
    Column(
        Modifier.fillMaxSize().background(Bg)
            .statusBarsPadding().navigationBarsPadding()
            .verticalScroll(rememberScrollState()).padding(20.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) { Icon(Icons.Default.ArrowBack, contentDescription = "Voltar", tint = Color.White) }
            Text("Configurar conteúdos", fontSize = 21.sp, fontWeight = FontWeight.Bold)
        }
        Text(source, color = Muted, fontSize = 12.sp)
        Spacer(Modifier.height(20.dp))
        Text("LISTA M3U", color = Cyan, fontWeight = FontWeight.Bold)
        Text("Adiciona a tua lista através de um ficheiro ou de um endereço URL.", color = Muted, fontSize = 12.sp)
        Spacer(Modifier.height(12.dp))
        Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.FolderOpen, null, tint = Cyan)
                    Spacer(Modifier.width(8.dp))
                    Text("IMPORTAR FICHEIRO", color = Color.White, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(6.dp))
                Text("Seleciona uma lista M3U ou M3U8 guardada no telemóvel.", color = Muted, fontSize = 12.sp)
                Spacer(Modifier.height(10.dp))
                OutlinedButton(onClick = onImport, enabled = !loading, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Default.UploadFile, null); Spacer(Modifier.width(8.dp)); Text("Escolher ficheiro M3U / M3U8")
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.fillMaxWidth().padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Link, null, tint = Cyan)
                    Spacer(Modifier.width(8.dp))
                    Text("CARREGAR ATRAVÉS DE URL", color = Color.White, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(6.dp))
                Text("Cola aqui o endereço direto da tua lista M3U.", color = Muted, fontSize = 12.sp)
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = m3uUrl, onValueChange = { m3uUrl = it },
                    modifier = Modifier.fillMaxWidth(), singleLine = true,
                    label = { Text("URL da lista M3U") },
                    placeholder = { Text("https://exemplo.com/lista.m3u") },
                    leadingIcon = { Icon(Icons.Default.Public, null) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Cyan, unfocusedBorderColor = Color(0xFF34415A)
                    )
                )
                Spacer(Modifier.height(10.dp))
                Button(
                    onClick = { focusManager.clearFocus(); onLoadM3uUrl(m3uUrl.trim()) },
                    enabled = !loading && m3uUrl.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = Accent)
                ) {
                    if (loading) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                    else Icon(Icons.Default.CloudDownload, null)
                    Spacer(Modifier.width(8.dp)); Text("Carregar lista pelo URL")
                }
            }
        }
        Spacer(Modifier.height(24.dp))
        Text("LIGAÇÃO XTREAM CODES", color = Cyan, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(host, onHost, label = { Text("Servidor (ex.: https://servidor)") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(user, onUser, label = { Text("Utilizador") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            pass, onPass, label = { Text("Palavra-passe") }, modifier = Modifier.fillMaxWidth(), singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password)
        )
        Spacer(Modifier.height(12.dp))
        Button(onClick = onConnect, enabled = !loading, modifier = Modifier.fillMaxWidth(), colors = ButtonDefaults.buttonColors(containerColor = Accent)) {
            if (loading) CircularProgressIndicator(Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
            else Icon(Icons.Default.Link, null)
            Spacer(Modifier.width(8.dp)); Text("Ligar e carregar canais")
        }
        if (status.isNotBlank()) Text(status, color = Muted, fontSize = 12.sp, modifier = Modifier.padding(top = 12.dp))
        Spacer(Modifier.height(18.dp))
        Text("A aplicação não fornece canais nem credenciais. Usa apenas serviços a que tens autorização.", color = Muted, fontSize = 12.sp)
    }
}

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(channel: Channel, onBack: () -> Unit, player: ExoPlayer, startFullscreen: Boolean = false, error: String? = null) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val activity = context as Activity

    var fullscreen by remember(startFullscreen) { mutableStateOf(startFullscreen) }
    var dragging by remember { mutableStateOf(false) }
    var progress by remember(channel.url) { mutableFloatStateOf(0f) }
    var durationMs by remember(channel.url) { mutableLongStateOf(0L) }
    var playing by remember(channel.url) { mutableStateOf(true) }

    fun toggleFullscreen(enabled: Boolean) {
        fullscreen = enabled
        setPlayerFullscreen(activity, enabled)
    }
    BackHandler(enabled = fullscreen) { toggleFullscreen(false); if (startFullscreen) onBack() }

    LaunchedEffect(startFullscreen) { if (startFullscreen) toggleFullscreen(true) }

    DisposableEffect(activity) { onDispose { setPlayerFullscreen(activity, false) } }

    LaunchedEffect(player) {
        while (true) {
            durationMs = player.duration.takeIf { it > 0L } ?: 0L
            if (!dragging && durationMs > 0L) {
                progress = (player.currentPosition.toFloat() / durationMs).coerceIn(0f, 1f)
            }
            playing = player.isPlaying
            kotlinx.coroutines.delay(500)
        }
    }

    fun showTracks(trackType: Int, title: String) {
        runCatching { TrackSelectionDialogBuilder(context, title, player, trackType).build().show() }
    }

    Column(Modifier.fillMaxSize().background(Color(0xFF080B14))) {
        if (!fullscreen) {
            Row(Modifier.fillMaxWidth().background(Color(0xFF080B14)).padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xFF141B2B), contentColor = Color.White)) { Icon(Icons.Default.ArrowBack, "Voltar") }
                Column(Modifier.weight(1f).padding(start = 4.dp)) {
                    Text(channel.name, color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(channel.group, color = Color(0xFF9AA7BD), fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(onClick = { showTracks(C.TRACK_TYPE_AUDIO, "Faixa de áudio") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xFF141B2B), contentColor = Color.White)) { Icon(Icons.Default.Audiotrack, "Mudar áudio") }
                IconButton(onClick = { showTracks(C.TRACK_TYPE_TEXT, "Legendas") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xFF141B2B), contentColor = Color.White)) { Icon(Icons.Default.Subtitles, "Mudar legendas") }
                IconButton(onClick = { toggleFullscreen(true) }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xFF168BCE), contentColor = Color.White)) { Icon(Icons.Default.Fullscreen, "Ecrã inteiro") }
            }
        }

        Box(Modifier.fillMaxWidth().weight(1f).background(Color.Black)) {
            AndroidView(
                factory = { ctx -> PlayerView(ctx).apply { this.player = player; useController = false } },
                update = { it.player = player },
                modifier = Modifier.fillMaxSize()
            )

            if (error != null) {
                Text(error, color = Color.White, fontSize = 14.sp, modifier = Modifier.align(Alignment.Center).padding(24.dp))
            }

            if (fullscreen) {
                Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().background(Color(0xB3080B14)).padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { toggleFullscreen(false); if (startFullscreen) onBack() }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0x66141B2B), contentColor = Color.White)) { Icon(Icons.Default.FullscreenExit, "Sair do ecrã inteiro") }
                    Column(Modifier.weight(1f).padding(start = 4.dp)) {
                        Text(channel.name, color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(channel.group, color = Color(0xFF9AA7BD), fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { showTracks(C.TRACK_TYPE_AUDIO, "Faixa de áudio") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0x66141B2B), contentColor = Color.White)) { Icon(Icons.Default.Audiotrack, "Mudar áudio") }
                    IconButton(onClick = { showTracks(C.TRACK_TYPE_TEXT, "Legendas") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0x66141B2B), contentColor = Color.White)) { Icon(Icons.Default.Subtitles, "Mudar legendas") }
                }
            }

            Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0xE6080B14)).padding(horizontal = 14.dp, vertical = 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (durationMs > 0L) formatPlayerTime((progress * durationMs).toLong()) else "DIRETO", color = Color.White, fontSize = 11.sp)
                    Slider(
                        value = progress,
                        onValueChange = { progress = it; dragging = true },
                        onValueChangeFinished = { if (durationMs > 0L) player.seekTo((progress * durationMs).toLong()); dragging = false },
                        enabled = durationMs > 0L,
                        modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                        colors = SliderDefaults.colors(thumbColor = Color(0xFF00D9FF), activeTrackColor = Color(0xFF168BCE), inactiveTrackColor = Color(0xFF526077), disabledThumbColor = Color(0xFF526077), disabledActiveTrackColor = Color(0xFF168BCE), disabledInactiveTrackColor = Color(0xFF526077))
                    )
                    Text(if (durationMs > 0L) formatPlayerTime(durationMs) else "LIVE", color = Color(0xFF9AA7BD), fontSize = 11.sp)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { if (durationMs > 0L) player.seekTo((player.currentPosition - 10_000L).coerceAtLeast(0L)) }, enabled = durationMs > 0L) { Icon(Icons.Default.Replay10, "Retroceder 10 segundos", tint = if (durationMs > 0L) Color.White else Color(0xFF526077)) }
                    IconButton(onClick = { if (playing) player.pause() else player.play() }, colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xFF168BCE), contentColor = Color.White), modifier = Modifier.size(48.dp)) { Icon(if (playing) Icons.Default.Pause else Icons.Default.PlayArrow, if (playing) "Pausar" else "Reproduzir", modifier = Modifier.size(28.dp)) }
                    IconButton(onClick = { if (durationMs > 0L) player.seekTo((player.currentPosition + 10_000L).coerceAtMost(durationMs)) }, enabled = durationMs > 0L) { Icon(Icons.Default.Forward10, "Avançar 10 segundos", tint = if (durationMs > 0L) Color.White else Color(0xFF526077)) }
                    Spacer(Modifier.weight(1f))
                    if (!fullscreen) {
                        Text("ÁUDIO", color = Color(0xFF9AA7BD), fontSize = 10.sp, modifier = Modifier.padding(end = 4.dp))
                        Text("LEGENDAS", color = Color(0xFF9AA7BD), fontSize = 10.sp)
                    }
                }
            }
        }
        if (!fullscreen) {
            Row(Modifier.fillMaxWidth().background(Color(0xFF141B2B)).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.PlayArrow, null, tint = Color(0xFF00D9FF), modifier = Modifier.size(23.dp))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text("A REPRODUZIR", color = Color(0xFF00D9FF), fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                    Text(channel.name, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

private fun formatPlayerTime(milliseconds: Long): String {
    val totalSeconds = (milliseconds / 1000L).coerceAtLeast(0L)
    val hours = totalSeconds / 3600L
    val minutes = (totalSeconds % 3600L) / 60L
    val seconds = totalSeconds % 60L
    return if (hours > 0L) "%d:%02d:%02d".format(hours, minutes, seconds) else "%02d:%02d".format(minutes, seconds)
}
@Suppress("DEPRECATION")
private fun setPlayerFullscreen(activity: Activity, enabled: Boolean) {
    activity.requestedOrientation = if (enabled) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bars = WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars()
        activity.window.insetsController?.let { controller ->
            if (enabled) {
                controller.hide(bars)
                controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            } else controller.show(bars)
        }
    } else {
        activity.window.decorView.systemUiVisibility = if (enabled) {
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        } else View.SYSTEM_UI_FLAG_VISIBLE
    }
}

object M3uClient {
    fun isXtreamPlaylistUrl(playlistUrl: String): Boolean {
        val uri = runCatching { Uri.parse(playlistUrl) }.getOrNull() ?: return false
        return uri.lastPathSegment.equals("get.php", ignoreCase = true) &&
            !uri.getQueryParameter("username").isNullOrBlank() &&
            !uri.getQueryParameter("password").isNullOrBlank()
    }

    suspend fun loadUrl(playlistUrl: String): List<Channel> {
        require(playlistUrl.isNotBlank()) { "introduz o endereço URL da lista" }
        val parsedUri = runCatching { Uri.parse(playlistUrl) }.getOrNull()
        require(parsedUri != null && (parsedUri.scheme == "http" || parsedUri.scheme == "https") && !parsedUri.host.isNullOrBlank()) {
            "o URL deve começar por http:// ou https://"
        }
        val request = Request.Builder().url(playlistUrl).header("User-Agent", "TugaIPTV/0.3.0").get().build()
        val m3uResponse = http.newCall(request).execute()
        if (m3uResponse.code == 884 && isXtreamPlaylistUrl(playlistUrl)) {
            m3uResponse.close()
            val username = parsedUri.getQueryParameter("username").orEmpty()
            val password = parsedUri.getQueryParameter("password").orEmpty()
            val host = "${parsedUri.scheme}://${parsedUri.encodedAuthority}"
            return XtreamClient.loadLive(host, username, password)
        }
        val body = m3uResponse.use { response ->
            if (!response.isSuccessful) error("o servidor respondeu com o código ${response.code}")
            response.body?.string() ?: error("o servidor devolveu uma resposta vazia")
        }
        require(body.contains("#EXTM3U", ignoreCase = true)) { "o endereço não parece conter uma lista M3U válida" }
        return M3uParser.parse(body)
    }
}

object XtreamClient {
    suspend fun loadLive(host: String, username: String, password: String): List<Channel> {
        require(host.isNotBlank() && username.isNotBlank() && password.isNotBlank()) { "preenche servidor, utilizador e palavra-passe" }
        val base = host.trim().trimEnd('/')
        val query = "username=${enc(username)}&password=${enc(password)}"
        val url = "$base/player_api.php?$query&action=get_live_streams"
        val request = Request.Builder().url(url).get().build()
        val body = http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("servidor respondeu ${response.code}")
            response.body?.string() ?: error("resposta vazia")
        }
        val array = JSONArray(body)
        return buildList {
            for (i in 0 until array.length()) {
                val item = array.getJSONObject(i)
                val id = item.optString("stream_id")
                val name = item.optString("name", "Canal $id")
                val category = item.optString("category_name", "TV")
                val ext = item.optString("container_extension").ifBlank { "ts" }
                val stream = "$base/live/${enc(username)}/${enc(password)}/$id.$ext"
                add(Channel(name, stream, category, item.optString("stream_icon").takeIf { it.startsWith("http") }))
            }
        }
    }
    private fun enc(value: String) = URLEncoder.encode(value, "UTF-8")
}

object M3uParser {
    fun parse(text: String): List<Channel> {
        val result = mutableListOf<Channel>()
        var name = ""
        var group = "Outros"
        var logo: String? = null
        text.lineSequence().forEach { raw ->
            val line = raw.trim()
            if (line.startsWith("#EXTINF", true)) {
                name = line.substringAfter(",", "Canal").trim().ifBlank { "Canal" }
                group = Regex("""group-title="([^"]*)"""").find(line)?.groupValues?.get(1) ?: "Outros"
                logo = Regex("""tvg-logo="([^"]*)"""").find(line)?.groupValues?.get(1)
            } else if (line.isNotEmpty() && !line.startsWith("#") && name.isNotBlank()) {
                result += Channel(name, line, group, logo)
                name = ""
                group = "Outros"
                logo = null
            }
        }
        return result
    }
}
