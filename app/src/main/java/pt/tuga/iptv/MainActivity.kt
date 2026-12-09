package pt.tuga.iptv

import android.net.Uri
import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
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
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

private val Bg = Color(0xFF080B14)
private val Panel = Color(0xFF141B2B)
private val Accent = Color(0xFFE53935)
private val Cyan = Color(0xFF00D9FF)
private val Muted = Color(0xFF9AA7BD)

data class Channel(val name: String, val url: String, val group: String = "Outros", val logo: String? = null)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { TugaApp() }
    }
}

private val http = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .build()

@Composable
fun TugaApp() {
    IboShell()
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
fun PlayerScreen(channel: Channel, onBack: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val activity = context as Activity

    var fullscreen by remember { mutableStateOf(false) }
    fun toggleFullscreen(enabled: Boolean) {
        fullscreen = enabled
        setPlayerFullscreen(activity, enabled)
    }
    BackHandler(enabled = fullscreen) {
        toggleFullscreen(false)
    }
    val player = remember(channel.url) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(channel.url))
            prepare()
            playWhenReady = true
        }
    }

    fun showTracks(trackType: Int, title: String) {
        TrackSelectionDialogBuilder(context, title, player, trackType)
            
            .build()
            .show()
    }

    DisposableEffect(player, activity) {
        onDispose {
            setPlayerFullscreen(activity, false)
            player.release()
        }
    }
    Column(Modifier.fillMaxSize().background(Color.Black)) {
        if (!fullscreen) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                    Icon(Icons.Default.ArrowBack, contentDescription = "Voltar", tint = Color.White)
                }
                Text(channel.name, modifier = Modifier.weight(1f), color = Color.White, fontWeight = FontWeight.Bold, maxLines = 1)
                IconButton(onClick = { showTracks(C.TRACK_TYPE_AUDIO, "Faixa de áudio") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                    Icon(Icons.Default.Audiotrack, contentDescription = "Mudar áudio", tint = Color.White)
                }
                IconButton(onClick = { showTracks(C.TRACK_TYPE_TEXT, "Legendas") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                    Icon(Icons.Default.Subtitles, contentDescription = "Mudar legendas", tint = Color.White)
                }
                IconButton(onClick = { toggleFullscreen(true) }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                    Icon(Icons.Default.Fullscreen, contentDescription = "Rodar para ecrã inteiro", tint = Color.White)
                }
            }
        }
        Box(Modifier.fillMaxWidth().weight(1f)) {
            AndroidView(
                factory = { ctx -> PlayerView(ctx).apply { this.player = player; useController = true } },
                update = { it.player = player },
                modifier = Modifier.fillMaxSize()
            )
            if (fullscreen) {
                Row(Modifier.align(Alignment.TopEnd).padding(12.dp)) {
                    IconButton(onClick = { showTracks(C.TRACK_TYPE_AUDIO, "Faixa de áudio") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                        Icon(Icons.Default.Audiotrack, contentDescription = "Mudar áudio", tint = Color.White)
                    }
                    IconButton(onClick = { showTracks(C.TRACK_TYPE_TEXT, "Legendas") }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                        Icon(Icons.Default.Subtitles, contentDescription = "Mudar legendas", tint = Color.White)
                    }
                    IconButton(onClick = { toggleFullscreen(false) }, colors = IconButtonDefaults.iconButtonColors(containerColor = Accent, contentColor = Color.White)) {
                        Icon(Icons.Default.FullscreenExit, contentDescription = "Sair do ecrã inteiro", tint = Color.White)
                    }
                }
            }
        }
    }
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
    suspend fun loadUrl(playlistUrl: String): List<Channel> {
        require(playlistUrl.isNotBlank()) { "introduz o endereço URL da lista" }
        val parsedUri = runCatching { Uri.parse(playlistUrl) }.getOrNull()
        require(parsedUri != null && (parsedUri.scheme == "http" || parsedUri.scheme == "https") && !parsedUri.host.isNullOrBlank()) {
            "o URL deve começar por http:// ou https://"
        }
        val request = Request.Builder().url(playlistUrl).header("User-Agent", "TugaIPTV/0.3.0").get().build()
        val body = http.newCall(request).execute().use { response ->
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
