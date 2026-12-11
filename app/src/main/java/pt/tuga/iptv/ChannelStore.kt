package pt.tuga.iptv

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Guarda a última lista carregada num ficheiro privado da app.
 * Fica em noBackupFilesDir, por isso não vai para as cópias de segurança do Android.
 * Nas listas Xtream os URLs dos canais incluem utilizador e palavra-passe.
 */
object ChannelStore {
    private fun file(context: Context) = File(context.noBackupFilesDir, "channels.json")

    fun save(context: Context, source: String, channels: List<Channel>) {
        runCatching {
            val array = JSONArray()
            channels.forEach { c ->
                array.put(JSONObject().put("n", c.name).put("u", c.url).put("g", c.group).put("l", c.logo ?: ""))
            }
            val target = file(context)
            val tmp = File(target.parentFile, "channels.json.tmp")
            tmp.writeText(JSONObject().put("source", source).put("channels", array).toString())
            if (!tmp.renameTo(target)) {
                target.delete()
                tmp.renameTo(target)
            }
        }
    }

    fun load(context: Context): Pair<String, List<Channel>>? = runCatching {
        val f = file(context)
        if (!f.exists()) return@runCatching null
        val root = JSONObject(f.readText())
        val array = root.getJSONArray("channels")
        val list = ArrayList<Channel>(array.length())
        for (i in 0 until array.length()) {
            val o = array.getJSONObject(i)
            list.add(Channel(o.getString("n"), o.getString("u"), o.optString("g", "Outros"), o.optString("l").takeIf { it.isNotBlank() }))
        }
        if (list.isEmpty()) null else root.optString("source", "Lista guardada") to list
    }.getOrNull()

    private fun userFile(context: Context) = File(context.noBackupFilesDir, "userdata.json")

    /** Favoritos e histórico (identificados pelo URL do canal). Ficheiro separado para ser pequeno e rápido de gravar. */
    fun saveUserData(context: Context, favorites: Set<String>, recent: List<String>) {
        runCatching {
            val root = JSONObject()
                .put("favorites", JSONArray(favorites.toList()))
                .put("recent", JSONArray(recent))
            val target = userFile(context)
            val tmp = File(target.parentFile, "userdata.json.tmp")
            tmp.writeText(root.toString())
            if (!tmp.renameTo(target)) {
                target.delete()
                tmp.renameTo(target)
            }
        }
    }

    fun loadUserData(context: Context): Pair<Set<String>, List<String>>? = runCatching {
        val f = userFile(context)
        if (!f.exists()) return@runCatching null
        val root = JSONObject(f.readText())
        val fav = root.optJSONArray("favorites")
        val rec = root.optJSONArray("recent")
        val favorites = LinkedHashSet<String>()
        val recent = ArrayList<String>()
        if (fav != null) for (i in 0 until fav.length()) favorites.add(fav.getString(i))
        if (rec != null) for (i in 0 until rec.length()) recent.add(rec.getString(i))
        favorites to recent
    }.getOrNull()

    fun clear(context: Context) {
        runCatching { file(context).delete() }
    }
}
