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

    fun clear(context: Context) {
        runCatching { file(context).delete() }
    }
}
