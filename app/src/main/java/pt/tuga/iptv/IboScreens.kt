package pt.tuga.iptv



import android.app.Activity
import android.content.pm.ActivityInfo
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val IboBg = Color(0xFF080B14)
private val IboPanel = Color(0xFF141B2B)
private val IboAccent = Color(0xFF168BCE)
private val IboMuted = Color(0xFF9AA7BD)

@OptIn(ExperimentalMaterial3Api::class, UnstableApi::class)
@Composable
fun IboShell() {
    val context = LocalContext.current
    val activity = context as Activity
    val scope = rememberCoroutineScope()
    var page by remember { mutableStateOf("Início") }
    var selected by remember { mutableStateOf<Channel?>(null) }
    var previewChannel by remember { mutableStateOf<Channel?>(null) }
    val previewPlayer = remember(context) {
        val dataSourceFactory = DefaultHttpDataSource.Factory()
            .setUserAgent("TugaIPTV/0.3.2")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(dataSourceFactory))
            .build()
    }
    var playerError by remember { mutableStateOf<String?>(null) }
    val activeChannel = selected ?: previewChannel
    LaunchedEffect(activeChannel?.url) {
        playerError = null
        if (activeChannel != null) {
            runCatching {
                previewPlayer.setMediaItem(androidx.media3.common.MediaItem.fromUri(activeChannel.url))
                previewPlayer.prepare()
                previewPlayer.playWhenReady = true
            }.onFailure { playerError = "Não foi possível abrir o canal: " + (it.message ?: it.javaClass.simpleName) }
        } else {
            previewPlayer.stop()
            previewPlayer.clearMediaItems()
        }
    }
    DisposableEffect(previewPlayer) {
        val listener = object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
                playerError = "Falha na reprodução: " + error.errorCodeName + (error.message?.let { " — $it" } ?: "")
            }
        }
        previewPlayer.addListener(listener)
        onDispose { previewPlayer.removeListener(listener); previewPlayer.release() }
    }
    LaunchedEffect(page, selected) {
        activity.requestedOrientation = if (page == "TV" || selected != null) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        } else {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }
    DisposableEffect(activity) {
        onDispose { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
    }
    var channels by remember { mutableStateOf(listOf<Channel>()) }
    var source by remember { mutableStateOf("Nenhuma lista carregada") }
    var status by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var host by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var favorites by remember { mutableStateOf(setOf<String>()) }
    var recent by remember { mutableStateOf(listOf<String>()) }
    var userDataRestored by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val data = withContext(Dispatchers.IO) { ChannelStore.loadUserData(context) }
        if (data != null) {
            if (favorites.isEmpty()) favorites = data.first
            if (recent.isEmpty()) recent = data.second
        }
        userDataRestored = true
    }
    LaunchedEffect(favorites, recent, userDataRestored) {
        if (userDataRestored) {
            val favToSave = favorites
            val recentToSave = recent
            withContext(Dispatchers.IO) { ChannelStore.saveUserData(context, favToSave, recentToSave) }
        }
    }
    var restored by remember { mutableStateOf(false) }
    val lastSaved = remember { arrayOfNulls<List<Channel>>(1) }
    LaunchedEffect(Unit) {
        val saved = withContext(Dispatchers.IO) { ChannelStore.load(context) }
        if (saved != null && channels.isEmpty()) {
            lastSaved[0] = saved.second
            channels = saved.second
            source = saved.first
            status = "Lista restaurada: " + saved.second.size + " conteúdos."
        }
        restored = true
    }
    LaunchedEffect(channels, source, restored) {
        if (restored && channels.isNotEmpty() && channels !== lastSaved[0]) {
            val toSave = channels
            val label = source
            lastSaved[0] = toSave
            withContext(Dispatchers.IO) { ChannelStore.save(context, label, toSave) }
        }
    }
    BackHandler(enabled = selected != null || page != "Início") { if (selected != null) selected = null else { page = "Início"; previewChannel = null } }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) scope.launch {
            loading = true
            val result = withContext(Dispatchers.IO) { runCatching {
                val text = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() } ?: error("Não foi possível abrir o ficheiro")
                require(text.contains("#EXTM3U", true)) { "O ficheiro não tem um cabeçalho M3U válido" }
                M3uParser.parse(text)
            } }
            result.onSuccess { channels = it; source = "Lista M3U"; status = "Lista carregada: " + it.size + " conteúdos."; if (it.isNotEmpty()) page = "Início" }
                .onFailure { status = "Não foi possível importar: " + (it.message ?: "ficheiro inválido") }
            loading = false
        }
    }

    val configuration = androidx.compose.ui.platform.LocalConfiguration.current
    val wideTvLayout = page == "TV" && configuration.screenWidthDp >= 600 && configuration.screenWidthDp > configuration.screenHeightDp

    MaterialTheme(colorScheme = darkColorScheme(primary = IboAccent, secondary = Color(0xFF00D9FF), background = IboBg, surface = IboPanel, onBackground = Color.White, onSurface = Color.White)) {
        if (selected != null) PlayerScreen(channel = selected!!, onBack = { selected = null }, player = previewPlayer, startFullscreen = true, error = playerError)
        else if (page == "Definições") IboSettings(
            source, host, { host = it }, username, { username = it }, password, { password = it }, loading, status,
            onBack = { previewChannel = null; page = "Início" }, onImport = { picker.launch(arrayOf("application/vnd.apple.mpegurl", "application/x-mpegURL", "audio/x-mpegurl", "audio/mpegurl", "text/plain", "*/*")) },
            onLoadUrl = { url -> scope.launch {
                loading = true
                val result = withContext(Dispatchers.IO) { runCatching { M3uClient.loadUrl(url) } }
                result.onSuccess { channels = it; source = if (M3uClient.isXtreamPlaylistUrl(url)) "M3U / Xtream" else "Lista M3U"; status = "Lista carregada: " + it.size + " conteúdos."; if (it.isNotEmpty()) page = "Início" }
                    .onFailure { status = "Não foi possível carregar: " + (it.message ?: "verifica o URL") }
                loading = false
            } },
            onConnect = { scope.launch {
                loading = true
                val result = withContext(Dispatchers.IO) { runCatching { XtreamClient.loadLive(host, username, password) } }
                result.onSuccess { channels = it; source = "Xtream Codes"; status = "Ligação concluída: " + it.size + " canais."; if (it.isNotEmpty()) page = "Início" }
                    .onFailure { status = "Falha na ligação: " + (it.message ?: "verifica os dados") }
                loading = false
            } }
        ) else Scaffold(
            containerColor = IboBg,
            topBar = { TopAppBar(
                title = {
                    if (wideTvLayout) Text("TV ao vivo", color = Color(0xFFFFB64A), fontWeight = FontWeight.Bold)
                    else Column { Text("TUGA IPTV", color = Color.White, fontWeight = FontWeight.Black, letterSpacing = 2.sp); Text("TV  ·  FILMES  ·  SÉRIES", color = Color(0xFF00D9FF), fontSize = 9.sp, letterSpacing = 1.sp) }
                },
                navigationIcon = {
                    if (wideTvLayout) IconButton(onClick = { page = "Início"; previewChannel = null }) { Icon(Icons.Default.ArrowBack, "Voltar", tint = Color.White) }
                    else Icon(Icons.Default.LiveTv, null, tint = IboAccent, modifier = Modifier.padding(start = 16.dp).size(27.dp))
                },
                actions = {
                    if (wideTvLayout) {
                        listOf("TV" to Icons.Default.LiveTv, "Filmes" to Icons.Default.Movie, "Séries" to Icons.Default.VideoLibrary).forEach { (name, icon) ->
                            IconButton(onClick = { page = name; if (name != "TV") previewChannel = null }) { Icon(icon, name, tint = if (page == name) Color(0xFFFFB64A) else IboMuted) }
                        }
                    } else {
                        Text(source, color = IboMuted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        IconButton(onClick = { previewChannel = null; page = "Definições" }) { Icon(Icons.Default.Settings, "Definições", tint = Color.White) }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = IboBg)
            ) },
            bottomBar = {
                if (!wideTvLayout) NavigationBar(containerColor = IboPanel) {
                    listOf("Início" to Icons.Default.Home, "TV" to Icons.Default.LiveTv, "Filmes" to Icons.Default.Movie, "Séries" to Icons.Default.VideoLibrary, "Definições" to Icons.Default.Settings).forEach { (name, icon) ->
                        NavigationBarItem(selected = page == name, onClick = { page = name; if (name != "TV") previewChannel = null }, icon = { Icon(icon, name) }, label = { Text(name, maxLines = 1) }, colors = NavigationBarItemDefaults.colors(selectedIconColor = Color.White, selectedTextColor = Color.White, indicatorColor = IboAccent, unselectedIconColor = IboMuted, unselectedTextColor = IboMuted))
                    }
                }
            }
        ) { inset ->
            if (page == "Início") IboHome(channels, favorites, recent, status, { page = it; if (it != "TV") previewChannel = null }, { channel -> selected = channel; recent = (listOf(channel.url) + recent.filterNot { it == channel.url }).take(30) }, Modifier.padding(inset))
            else IboLibrary(page, channels, favorites, recent, playerError ?: status, { channel -> favorites = if (channel.url in favorites) favorites - channel.url else favorites + channel.url }, { channel -> if (page == "TV") previewChannel = channel else selected = channel; recent = (listOf(channel.url) + recent.filterNot { it == channel.url }).take(30) }, { page = "Definições"; previewChannel = null }, previewChannel, previewPlayer, { selected = it }, Modifier.padding(inset))
        }
    }
}

private fun isSeries(c: Channel) = c.group.contains("série", true) || c.group.contains("serie", true) || c.group.contains("series", true)
private fun isMovie(c: Channel) = c.group.contains("film", true) || c.group.contains("movie", true) || c.group.contains("vod", true) || c.group.contains("cinema", true)

@Composable
private fun IboHome(channels: List<Channel>, favorites: Set<String>, recent: List<String>, status: String, navigate: (String) -> Unit, choose: (Channel) -> Unit, modifier: Modifier = Modifier) {
    val live = channels.count { !isMovie(it) && !isSeries(it) }
    val movies = channels.count { isMovie(it) && !isSeries(it) }
    val series = channels.count { isSeries(it) }
    Column(modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column { Text("BEM-VINDO AO TEU ENTRETENIMENTO", color = Color.White, fontSize = 23.sp, fontWeight = FontWeight.Bold); Text("Escolhe uma secção para começares.", color = IboMuted, fontSize = 13.sp) }
        LazyVerticalGrid(columns = GridCells.Adaptive(155.dp), modifier = Modifier.fillMaxWidth().height(280.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(3) { i -> when(i) { 0 -> IboTile("TV EM DIRETO", "$live canais", Icons.Default.LiveTv, { navigate("TV") }); 1 -> IboTile("FILMES", "$movies títulos", Icons.Default.Movie, { navigate("Filmes") }); else -> IboTile("SÉRIES", "$series títulos", Icons.Default.VideoLibrary, { navigate("Séries") }) } }
        }
        LazyVerticalGrid(columns = GridCells.Adaptive(150.dp), modifier = Modifier.fillMaxWidth().height(158.dp), horizontalArrangement = Arrangement.spacedBy(9.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            items(3) { i -> when(i) { 0 -> IboQuick("Favoritos", favorites.size.toString(), Icons.Default.Favorite, { navigate("Favoritos") }); 1 -> IboQuick("Histórico", recent.size.toString(), Icons.Default.History, { navigate("Recentes") }); else -> IboQuick("Lista / servidor", "M3U · Xtream", Icons.Default.PlaylistAdd, { navigate("Definições") }) } }
        }
        if (status.isNotBlank()) Text(status, color = Color(0xFF00D9FF), fontSize = 12.sp)
        if (channels.isEmpty()) Card(Modifier.fillMaxWidth().weight(1f), shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = IboPanel)) {
            Row(Modifier.fillMaxSize().padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.PlaylistPlay, null, tint = IboAccent, modifier = Modifier.size(45.dp)); Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) { Text("A tua biblioteca está pronta para configurar", color = Color.White, fontWeight = FontWeight.Bold); Text("Adiciona uma lista tua ou liga uma conta Xtream.", color = IboMuted, fontSize = 12.sp) }
                Button(onClick = { navigate("Definições") }, colors = ButtonDefaults.buttonColors(containerColor = IboAccent)) { Text("Configurar") }
            }
        } else {
            Text("VISTO RECENTEMENTE", color = IboMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
            val items = recent.mapNotNull { url -> channels.firstOrNull { it.url == url } }.take(3)
            if (items.isEmpty()) Text("Os conteúdos reproduzidos aparecem aqui.", color = IboMuted, fontSize = 12.sp)
            else LazyRow(horizontalArrangement = Arrangement.spacedBy(9.dp)) { items(items.size) { i -> IboQuick(items[i].name, items[i].group, Icons.Default.PlayArrow, { choose(items[i]) }, Modifier.width(220.dp)) } }
        }
    }
}

@Composable
private fun IboTile(title: String, subtitle: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    Card(onClick = onClick, shape = RoundedCornerShape(18.dp), colors = CardDefaults.cardColors(containerColor = when (title) { "TV EM DIRETO" -> Color(0xFF123044); "FILMES" -> Color(0xFF3B2630); else -> Color(0xFF27244B) })) {
        Column(Modifier.fillMaxSize().padding(17.dp), verticalArrangement = Arrangement.SpaceBetween) {
            Icon(icon, null, tint = Color.White, modifier = Modifier.size(38.dp))
            Column { Text(title, color = Color.White, fontWeight = FontWeight.Black, fontSize = 13.sp); Text(subtitle, color = IboMuted, fontSize = 11.sp) }
        }
    }
}

@Composable
private fun IboQuick(title: String, subtitle: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Card(onClick = onClick, modifier = modifier.height(70.dp), shape = RoundedCornerShape(13.dp), colors = CardDefaults.cardColors(containerColor = IboPanel)) {
        Row(Modifier.fillMaxSize().padding(horizontal = 11.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = IboAccent, modifier = Modifier.size(23.dp)); Spacer(Modifier.width(9.dp))
            Column(Modifier.weight(1f)) { Text(title, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis); Text(subtitle, color = IboMuted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun IboLibrary(section: String, channels: List<Channel>, favorites: Set<String>, recent: List<String>, status: String, favorite: (Channel) -> Unit, choose: (Channel) -> Unit, configure: () -> Unit, previewChannel: Channel?, previewPlayer: ExoPlayer, openFullscreen: (Channel) -> Unit, modifier: Modifier = Modifier) {
    var search by remember(section) { mutableStateOf("") }
    var category by remember(section) { mutableStateOf("Todos") }
    var categorySearch by remember(section) { mutableStateOf("") }
    val base = when (section) {
        "TV" -> channels.filter { !isMovie(it) && !isSeries(it) }
        "Filmes" -> channels.filter { isMovie(it) && !isSeries(it) }
        "Séries" -> channels.filter { isSeries(it) }
        else -> channels
    }
    val grouped = when (category) {
        "Todos" -> base
        "Favoritos" -> base.filter { it.url in favorites }
        "Recentes" -> recent.mapNotNull { url -> base.firstOrNull { it.url == url } }
        else -> base.filter { it.group == category }
    }
    val visible = grouped.filter { it.name.contains(search, true) || it.group.contains(search, true) }
    val categories = (listOf("Todos", "Favoritos", "Recentes") + base.map { it.group }.distinct().filter { it.isNotBlank() }.sorted()).distinct()

    BoxWithConstraints(modifier.fillMaxSize()) {
        if (section == "TV" && maxWidth >= 600.dp) {
            IboTvWideLayout(
                modifier = Modifier.fillMaxSize(),
                categories = categories,
                allChannels = base,
                selectedCategory = category,
                onCategory = { category = it },
                categorySearch = categorySearch,
                onCategorySearch = { categorySearch = it },
                search = search,
                onSearch = { search = it },
                channels = visible,
                totalCount = base.size,
                favoriteCount = base.count { it.url in favorites },
                recentCount = recent.count { url -> base.any { it.url == url } },
                previewChannel = previewChannel,
                previewPlayer = previewPlayer,
                favorites = favorites,
                favorite = favorite,
                choose = choose,
                openFullscreen = openFullscreen,
                configure = configure,
                status = status
            )
        } else {
    Column(modifier.fillMaxSize().padding(horizontal = 17.dp, vertical = 12.dp)) {
        Text(section.uppercase(), color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.Black)
        Text(base.size.toString() + " conteúdos", color = IboMuted, fontSize = 11.sp)
        Spacer(Modifier.height(9.dp))
        OutlinedTextField(
            value = search, onValueChange = { search = it }, modifier = Modifier.fillMaxWidth(), singleLine = true,
            placeholder = { Text("Pesquisar canais e conteúdos") }, leadingIcon = { Icon(Icons.Default.Search, null) },
            colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = IboAccent, unfocusedBorderColor = Color(0xFF343945))
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), contentPadding = PaddingValues(vertical = 7.dp)) {
            items(categories.size) { i -> FilterChip(
                selected = category == categories[i], onClick = { category = categories[i] },
                label = { Text(categories[i], maxLines = 1) },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = IboAccent, selectedLabelColor = Color.White, labelColor = IboMuted)
            ) }
        }
        if (status.isNotBlank()) Text(status, color = Color(0xFF00D9FF), fontSize = 11.sp)
        if (section == "TV" && previewChannel != null) {
            Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("PRÉ-VISUALIZAÇÃO", color = Color(0xFF00D9FF), fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                        Text(previewChannel.name, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { openFullscreen(previewChannel) }, colors = IconButtonDefaults.iconButtonColors(containerColor = IboAccent, contentColor = Color.White)) {
                        Icon(Icons.Default.Fullscreen, "Abrir em ecrã inteiro")
                    }
                }
                Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(13.dp), colors = CardDefaults.cardColors(containerColor = Color.Black)) {
                    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).clickable { openFullscreen(previewChannel) }) {
                        AndroidView(
                            factory = { ctx -> PlayerView(ctx).apply { player = previewPlayer; useController = false; setOnClickListener { openFullscreen(previewChannel) } } },
                            update = { view -> view.player = previewPlayer; view.setOnClickListener { openFullscreen(previewChannel) } },
                            modifier = Modifier.fillMaxSize()
                        )
                        Icon(Icons.Default.Fullscreen, "Abrir em ecrã inteiro", modifier = Modifier.align(Alignment.BottomEnd).padding(10.dp).size(34.dp).background(Color(0xAA080B14), RoundedCornerShape(8.dp)).padding(5.dp), tint = Color.White)
                    }
                }
                Text("Toca na imagem para expandir", color = IboMuted, fontSize = 10.sp, modifier = Modifier.padding(top = 4.dp))
            }
        }
        when {
            channels.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Default.PlaylistAdd, null, tint = IboAccent, modifier = Modifier.size(48.dp))
                    Text("Adiciona uma lista para começar", color = Color.White)
                    Button(onClick = configure, colors = ButtonDefaults.buttonColors(containerColor = IboAccent)) { Text("Configurar lista") }
                }
            }
            visible.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(if (search.isNotBlank()) "Não foram encontrados resultados." else "Não há conteúdos nesta categoria.", color = IboMuted)
            }
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 5.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(visible.size) { index ->
                    val channel = visible[index]
                    Card(
                        onClick = { choose(channel) }, modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(13.dp), colors = CardDefaults.cardColors(containerColor = IboPanel)
                    ) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(42.dp).background(Color(0xFF202B40), RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                                Icon(if (isMovie(channel)) Icons.Default.Movie else Icons.Default.PlayArrow, null, tint = Color(0xFF00D9FF))
                            }
                            Spacer(Modifier.width(11.dp))
                            Column(Modifier.weight(1f)) {
                                Text(channel.name, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
                                Text(channel.group, color = IboMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            IconButton(onClick = { favorite(channel) }) {
                                Icon(if (channel.url in favorites) Icons.Default.Favorite else Icons.Default.FavoriteBorder,
                                    if (channel.url in favorites) "Remover dos favoritos" else "Adicionar aos favoritos",
                                    tint = if (channel.url in favorites) IboAccent else IboMuted)
                            }
                        }
                    }
                }
            }
        }
    }
        }
    }
}
@OptIn(UnstableApi::class)
@Composable
private fun IboTvWideLayout(
    modifier: Modifier,
    categories: List<String>,
    allChannels: List<Channel>,
    selectedCategory: String,
    onCategory: (String) -> Unit,
    categorySearch: String,
    onCategorySearch: (String) -> Unit,
    search: String,
    onSearch: (String) -> Unit,
    channels: List<Channel>,
    totalCount: Int,
    favoriteCount: Int,
    recentCount: Int,
    previewChannel: Channel?,
    previewPlayer: ExoPlayer,
    favorites: Set<String>,
    favorite: (Channel) -> Unit,
    choose: (Channel) -> Unit,
    openFullscreen: (Channel) -> Unit,
    configure: () -> Unit,
    status: String
) {
    Row(modifier.background(IboBg).padding(horizontal = 6.dp, vertical = 5.dp)) {
        Column(Modifier.weight(0.27f).fillMaxHeight().padding(end = 4.dp)) {
            OutlinedTextField(
                value = categorySearch, onValueChange = onCategorySearch,
                modifier = Modifier.fillMaxWidth().height(44.dp), singleLine = true,
                placeholder = { Text("Categoria de pesquisa", maxLines = 1, fontSize = 12.sp) },
                trailingIcon = { Icon(Icons.Default.Search, null) },
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = IboMuted, unfocusedBorderColor = Color(0xFF343945)),
                shape = RoundedCornerShape(8.dp)
            )
            Spacer(Modifier.height(6.dp))
            val shownCategories = categories.filter { item ->
                item.contains(categorySearch, ignoreCase = true) ||
                    when (item) {
                        "Todos" -> "Todo".contains(categorySearch, true)
                        "Favoritos" -> "Favorito".contains(categorySearch, true)
                        "Recentes" -> "Visualizado recentemente".contains(categorySearch, true)
                        else -> false
                    }
            }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                items(shownCategories.size) { index ->
                    val item = shownCategories[index]
                    val count = when (item) {
                        "Todos" -> totalCount
                        "Favoritos" -> favoriteCount
                        "Recentes" -> recentCount
                        else -> allChannels.count { it.group == item }
                    }
                    val label = when (item) {
                        "Todos" -> "Todo"
                        "Favoritos" -> "Favorito"
                        "Recentes" -> "Visualizado recentemente"
                        else -> item
                    }
                    Card(
                        onClick = { onCategory(item) },
                        shape = RoundedCornerShape(5.dp),
                        colors = CardDefaults.cardColors(containerColor = if (selectedCategory == item) Color(0xFFC41E25) else Color(0xFF30313A))
                    ) {
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 34.dp).padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(label, color = Color.White, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text(count.toString(), color = Color.White, fontSize = 10.sp)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.width(3.dp))
        Column(Modifier.weight(0.27f).fillMaxHeight().padding(horizontal = 4.dp)) {
            OutlinedTextField(
                value = search, onValueChange = onSearch,
                modifier = Modifier.fillMaxWidth().height(44.dp), singleLine = true,
                placeholder = { Text("Canais de pesquisa", maxLines = 1, fontSize = 12.sp) },
                trailingIcon = { Icon(Icons.Default.Search, null) },
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = IboMuted, unfocusedBorderColor = Color(0xFF343945)),
                shape = RoundedCornerShape(8.dp)
            )
            Spacer(Modifier.height(6.dp))
            if (status.isNotBlank()) Text(status, color = Color(0xFF00D9FF), fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (channels.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("Não há canais nesta categoria.", color = IboMuted, fontSize = 12.sp)
                        Button(onClick = configure, colors = ButtonDefaults.buttonColors(containerColor = IboAccent)) { Text("Configurar lista") }
                    }
                }
            } else LazyColumn(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                items(channels.size) { index ->
                    val channel = channels[index]
                    val active = channel.url == previewChannel?.url
                    Card(
                        onClick = { choose(channel) },
                        shape = RoundedCornerShape(5.dp),
                        colors = CardDefaults.cardColors(containerColor = if (active) Color(0xFFC41E25) else Color(0xFF30313A))
                    ) {
                        Row(Modifier.fillMaxWidth().heightIn(min = 36.dp).padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.LiveTv, null, tint = if (active) Color.White else Color(0xFFFFC645), modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(7.dp))
                            Text(channel.name, color = Color.White, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            if (active) Icon(Icons.Default.Podcasts, "A reproduzir", tint = Color.White, modifier = Modifier.size(17.dp))
                        }
                    }
                }
            }
        }
        Spacer(Modifier.width(3.dp))
        Column(Modifier.weight(0.46f).fillMaxHeight().padding(start = 4.dp)) {
            if (previewChannel == null) {
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black), contentAlignment = Alignment.Center) {
                    Text("Escolhe um canal para pré-visualizar", color = IboMuted, fontSize = 13.sp)
                }
                Spacer(Modifier.weight(1f))
            } else {
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black).clickable { openFullscreen(previewChannel) }) {
                    AndroidView(
                        factory = { ctx -> PlayerView(ctx).apply { player = previewPlayer; useController = false; setOnClickListener { openFullscreen(previewChannel) } } },
                        update = { view -> view.player = previewPlayer; view.setOnClickListener { openFullscreen(previewChannel) } },
                        modifier = Modifier.fillMaxSize()
                    )
                    IconButton(
                        onClick = { openFullscreen(previewChannel) },
                        modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp),
                        colors = IconButtonDefaults.iconButtonColors(containerColor = Color(0xAA171923), contentColor = Color.White)
                    ) { Icon(Icons.Default.Fullscreen, "Ecrã inteiro") }
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 5.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(42.dp).background(Color(0xFF272A35), RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) {
                        Icon(Icons.Default.LiveTv, null, tint = Color(0xFFFFC645), modifier = Modifier.size(25.dp))
                    }
                    Spacer(Modifier.width(9.dp))
                    Column(Modifier.weight(1f)) {
                        Text(previewChannel.name, color = Color(0xFFFFB64A), fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 15.sp)
                        Text(previewChannel.group, color = IboMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Spacer(Modifier.weight(1f))
                Row(Modifier.fillMaxWidth().padding(bottom = 5.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(
                        onClick = { favorite(previewChannel) },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF737887))
                    ) {
                        Icon(if (previewChannel.url in favorites) Icons.Default.Favorite else Icons.Default.FavoriteBorder, null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(if (previewChannel.url in favorites) "Favorito" else "Adicionar aos favoritos", maxLines = 1, fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = { openFullscreen(previewChannel) },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF737887))
                    ) {
                        Icon(Icons.Default.Fullscreen, null, modifier = Modifier.size(17.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Ecrã inteiro", maxLines = 1, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun IboSettings(source: String, host: String, onHost: (String)->Unit, user: String, onUser: (String)->Unit, pass: String, onPass: (String)->Unit, loading: Boolean, status: String, onBack: ()->Unit, onImport: ()->Unit, onLoadUrl: (String)->Unit, onConnect: ()->Unit) {
    var url by remember { mutableStateOf("") }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    Column(Modifier.fillMaxSize().background(IboBg).statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp)) {
        Row(verticalAlignment=Alignment.CenterVertically){IconButton(onClick=onBack,colors=IconButtonDefaults.iconButtonColors(containerColor=IboPanel,contentColor=Color.White)){Icon(Icons.Default.ArrowBack,"Voltar")};Column{Text("DEFINIÇÕES",color=Color.White,fontSize=21.sp,fontWeight=FontWeight.Black);Text(source,color=IboMuted,fontSize=11.sp)}}
        Spacer(Modifier.height(15.dp)); Text("LISTA M3U",color=Color(0xFF00D9FF),fontWeight=FontWeight.Bold,fontSize=11.sp)
        Card(Modifier.padding(top=7.dp),colors=CardDefaults.cardColors(containerColor=IboPanel),shape=RoundedCornerShape(16.dp)){Column(Modifier.fillMaxWidth().padding(15.dp)){
            Text("Importar ficheiro",color=Color.White,fontWeight=FontWeight.Bold);Text("Seleciona uma lista M3U ou M3U8 do dispositivo.",color=IboMuted,fontSize=11.sp);Spacer(Modifier.height(8.dp));OutlinedButton(onClick=onImport,enabled=!loading){Icon(Icons.Default.UploadFile,null);Spacer(Modifier.width(7.dp));Text("Escolher ficheiro")}
            Spacer(Modifier.height(8.dp));OutlinedTextField(url,{url=it},modifier=Modifier.fillMaxWidth(),singleLine=true,label={Text("Endereço URL")},placeholder={Text("https://exemplo.com/lista.m3u")},keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Uri),colors=OutlinedTextFieldDefaults.colors(focusedBorderColor=IboAccent,unfocusedBorderColor=Color(0xFF343945)))
            Spacer(Modifier.height(7.dp));Button(onClick={focus.clearFocus();onLoadUrl(url.trim())},enabled=!loading&&url.isNotBlank(),colors=ButtonDefaults.buttonColors(containerColor=IboAccent)){if(loading)CircularProgressIndicator(Modifier.size(18.dp),color=Color.White,strokeWidth=2.dp)else Icon(Icons.Default.CloudDownload,null);Spacer(Modifier.width(7.dp));Text("Carregar lista")}
        }}
        Spacer(Modifier.height(14.dp));Text("XTREAM CODES",color=Color(0xFF00D9FF),fontWeight=FontWeight.Bold,fontSize=11.sp)
        Card(Modifier.padding(top=7.dp),colors=CardDefaults.cardColors(containerColor=IboPanel),shape=RoundedCornerShape(16.dp)){Column(Modifier.fillMaxWidth().padding(15.dp)){
            OutlinedTextField(host,onHost,label={Text("Servidor")},placeholder={Text("https://servidor")},modifier=Modifier.fillMaxWidth(),singleLine=true);Spacer(Modifier.height(7.dp));OutlinedTextField(user,onUser,label={Text("Utilizador")},modifier=Modifier.fillMaxWidth(),singleLine=true);Spacer(Modifier.height(7.dp));OutlinedTextField(pass,onPass,label={Text("Palavra-passe")},modifier=Modifier.fillMaxWidth(),singleLine=true,visualTransformation=PasswordVisualTransformation(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password));Spacer(Modifier.height(10.dp));Button(onClick=onConnect,enabled=!loading,colors=ButtonDefaults.buttonColors(containerColor=IboAccent)){if(loading)CircularProgressIndicator(Modifier.size(18.dp),color=Color.White,strokeWidth=2.dp)else Icon(Icons.Default.Link,null);Spacer(Modifier.width(7.dp));Text("Ligar e carregar canais")}
        }}
        if(status.isNotBlank()) Text(status,color=Color(0xFF00D9FF),fontSize=11.sp,modifier=Modifier.padding(top=10.dp));Spacer(Modifier.height(12.dp));Text("Adiciona apenas listas e contas que tens autorização para usar.",color=IboMuted,fontSize=11.sp)
    }
}
