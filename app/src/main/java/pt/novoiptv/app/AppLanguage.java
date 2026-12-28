package pt.novoiptv.app;

import android.content.Context;

import java.util.HashMap;
import java.util.Map;

/** Small app-level language preference for the app's programmatically built UI. */
final class AppLanguage {
    private static final String PREFS = "tugaiptv_settings";
    private static final String LANGUAGE = "language";
    private static final Map<String, String> ENGLISH = new HashMap<>();

    static {
        add("Televisão ao vivo, filmes e séries", "Live TV, movies and series");
        add("A preparar o dispositivo", "Getting your device ready");
        add("Definições", "Settings"); add("Listas de reprodução", "Playlists");
        add("Conta e dispositivo", "Account and device"); add("Atualizar agora", "Update now");
        add("Formato de transmissão", "Stream format"); add("TV ao vivo", "Live TV");
        add("Versão da aplicação", "App version"); add("Ajuda e FAQ", "Help and FAQ");
        add("Idioma", "Language"); add("Idioma da aplicação", "App language");
        add("English", "English");
        add("Automático (recomendado)", "Automatic (recommended)");
        add("Escolhe como a aplicação pede o vídeo aos canais.\nAutomático mantém o endereço original da lista.",
                "Choose how the app requests channel video.\nAutomatic keeps the playlist's original address.");
        add("TugaIPTV", "TugaIPTV"); add("Sincronização", "Sync");
        add("Atualizações", "Updates"); add("Já tens a versão ", "You already have version ");
        add("Nova versão disponível", "New version available");
        add("A verificar atualizações…", "Checking for updates…");
        add("Transferir e instalar", "Download and install"); add("Cancelar", "Cancel");
        add("Sair", "Exit"); add("Desejas sair da aplicação?", "Do you want to exit the app?");
        add("Sim", "Yes"); add("Não", "No");
        add("Notificações", "Notifications"); add("Sem notificações.", "No notifications.");
        add("Portal", "Portal"); add("Atualizar", "Update");
        add("Limpar notificações", "Clear notifications"); add("Nova versão disponível", "New version available");
        add("Instalação completa", "Installation complete");
        add("A versão ", "Version "); add(" foi instalada com sucesso.", " was installed successfully.");
        add("Versão ", "Version "); add("Nova versão disponível: ", "New version available: ");
        add("Ver atualizações", "View updates"); add("Desejas sair da aplicação?", "Do you want to exit the app?");
        add("OK", "OK"); add("Ativação do dispositivo", "Device activation");
        add("Trial gratuito de 10 dias; depois, 4,99 € uma só vez. Copia o ID ou introduz um código de ativação.",
                "10-day free trial; then €4.99, one payment. Copy the ID or enter an activation code.");
        add("Ativar com código", "Activate with code"); add("Verificar licença", "Check license");
        add("Dispositivo ativado.", "Device activated.");
        add("Não foi possível reproduzir este vídeo.", "This video could not be played.");
        add("O servidor já não tem este programa gravado.", "The server no longer has this recording.");
        add("O servidor recusou a transmissão.", "The server refused the stream.");
        add("Esta lista é demasiado grande para a memória deste aparelho.",
                "This playlist is too large for this device's memory.");
        add("O servidor está ocupado. A tentar de novo…", "The server is busy. Trying again…");
        add("A tua lista pode estar a ser usada noutro aparelho ou ter expirado.\nFecha-a lá e tenta de novo daqui a uns minutos.",
                "Your playlist may be in use on another device or have expired.\nClose it there and try again in a few minutes.");
        add("Para ativar no portal: MAC ", "To activate on the portal: MAC "); add("Abrir portal", "Open portal");
        add("Adiciona a tua primeira lista", "Add your first playlist");
        add("Acede ao website de gestão e introduz os dados abaixo para associares a tua lista.",
                "Open the management website and enter the details below to link your playlist.");
        add("Endereço MAC", "MAC address"); add("Chave do dispositivo", "Device key");
        add("Continuar", "Continue"); add("Recarregar", "Reload");
        add("Abrir website de gestão", "Open management website");
        add("Configurar website", "Configure website");
        add("＋  Adicionar lista pela aplicação", "＋  Add playlist in the app");
        add("↻  Atualizar", "↻  Refresh"); add("＋  Adicionar lista", "＋  Add playlist");
        add("A sincronizar…", "Syncing…"); add("Listas do portal atualizadas.", "Portal playlists updated.");
        add("Usar", "Use"); add("Ativa", "Active"); add("URL M3U", "M3U URL");
        add("Xtream Codes", "Xtream Codes"); add("Que tipo de lista queres adicionar?", "What type of playlist do you want to add?");
        add("Ainda não tens listas. Toca em ‘Adicionar lista’ para começar.", "You don't have any playlists yet. Tap ‘Add playlist’ to get started.");
        add("Formato: ", "Format: "); add(". Aplica-se ao próximo canal.", ". Applies to the next channel.");
        add("Escolhe o idioma da aplicação. A alteração aplica-se aos ecrãs da app.",
                "Choose the app language. The change applies to the app screens.");
        add("Lista de reprodução atual: ", "Current playlist: ");
        add("Nenhuma lista selecionada", "No playlist selected");
        add("canais", "channels"); add("filmes", "movies"); add("séries", "series");
        add("Canais e programação", "Channels and guide");
        add("Catálogo e pesquisa", "Catalogue and search");
        add("Temporadas e episódios", "Seasons and episodes");
        add("Adiciona a tua lista ou sincroniza com o portal", "Add your playlist or sync with the portal");
        add("Lista guardada neste dispositivo", "Playlist saved on this device");
        add("Licença ativa até ", "Licence active until "); add("Licença ativa", "Licence active");
        add("Filmes", "Movies"); add("Série", "Series"); add("Séries", "Series");
        add("Favoritos", "Favorites"); add("Catch Up", "Catch-up");
        add("Pesquisar", "Search"); add("Todos", "All"); add("Todas", "All");
        add("Voltar", "Back"); add("Fechar", "Close"); add("Guardar", "Save");
        add("Todo", "All"); add("Ordenar por nome  ⌄", "Sort by name  ⌄");
        add("Ordenar por número  ⌄", "Sort by number  ⌄");
        add("Carregar mais títulos  ·  ", "Load more titles  ·  ");
        add("Ainda não tens conteúdos nesta lista.", "There is no content in this playlist yet.");
        add("‹  Voltar", "‹  Back"); add("Ainda não há detalhes de conteúdo carregados.", "No content details are loaded yet.");
        add("Temporada", "Season"); add("Episódio", "Episode"); add("Especiais", "Specials");
        add("Especial", "Special"); add("Reproduzir", "Play");
        add("A carregar temporadas e episódios…", "Loading seasons and episodes…");
        add("Não foi possível carregar episódios.", "Could not load episodes.");
        add("Esta série não tem episódios disponíveis.", "This series has no episodes available.");
        add("Guia de programação", "TV guide"); add("A carregar mais canais…  ", "Loading more channels…  ");
        add("A carregar pré-visualização…", "Loading preview…");
        add("A carregar programação…", "Loading programme guide…");
        add("Atualizar EPG", "Refresh EPG"); add("EPG", "EPG");
        add("Pesquisar categoria", "Search categories"); add("Pesquisar canais", "Search channels");
        add("Pesquisar filmes", "Search movies"); add("Pesquisar série", "Search series");
        add("A lista está vazia.", "The playlist is empty.");
        add("Nenhum canal encontrado.", "No channels found.");
        add("Sem informação de programação", "No programme information");
        add("Qualidade indisponível", "Quality unavailable"); add("AO VIVO", "LIVE");
        add("A carregar…", "Loading…"); add("A reproduzir", "Playing");
        add("Continuar a ver", "Continue watching"); add("Recentemente vistos", "Recently viewed");
        add("Pesquisar filmes", "Search movies"); add("Pesquisar série", "Search series");
    }

    private AppLanguage() { }

    private static void add(String portuguese, String english) { ENGLISH.put(portuguese, english); }

    static boolean isEnglish(Context context) {
        return "en".equals(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(LANGUAGE, "pt"));
    }

    static void set(Context context, String language) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(LANGUAGE, "en".equals(language) ? "en" : "pt").apply();
    }

    static String text(Context context, String value) {
        if (!isEnglish(context) || value == null) return value;
        String exact = ENGLISH.get(value);
        if (exact != null) return exact;
        String prefix = "";
        for (String key : ENGLISH.keySet()) {
            if (key.length() > prefix.length() && value.startsWith(key)) prefix = key;
        }
        return prefix.isEmpty() ? value : ENGLISH.get(prefix) + value.substring(prefix.length());
    }
}
