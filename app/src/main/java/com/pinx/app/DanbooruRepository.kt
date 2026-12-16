package com.pinx.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.net.URL

object DanbooruRepository {
    suspend fun search(query: String, page: Int = 1): List<Pin> = withContext(Dispatchers.IO) {
        val safeTerms = query.trim()
            .lowercase()
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() && !it.startsWith("rating:") && !it.startsWith("-rating:") }
            .joinToString(" ")
        val tags = (listOf(safeTerms, "rating:g", "order:score").filter { it.isNotBlank() }).joinToString(" ")
        val encodedTags = URLEncoder.encode(tags, "UTF-8")
        val endpoint = URL("https://danbooru.donmai.us/posts.json?tags=$encodedTags&limit=30&page=$page")
        val connection = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = 20000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "PINX-Android/0.3 (image discovery client)")
        }
        try {
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream.bufferedReader().use { it.readText() }
            if (status !in 200..299) throw IllegalStateException("Image provider returned HTTP $status")
            val array = JSONArray(body)
            buildList {
                for (i in 0 until array.length()) {
                    val item = array.optJSONObject(i) ?: continue
                    if (item.optString("rating") != "g") continue
                    val image = sequenceOf("large_file_url", "file_url", "preview_file_url")
                        .map { item.optString(it) }
                        .firstOrNull { it.startsWith("https://") }
                        ?: continue
                    val ext = item.optString("file_ext").lowercase()
                    if (ext !in setOf("jpg", "jpeg", "png", "gif", "webp")) continue
                    val id = item.optInt("id", -1)
                    if (id <= 0) continue
                    val rawTags = item.optString("tag_string")
                    val title = rawTags.split(" ").take(4)
                        .joinToString(" ") { it.replace('_', ' ') }
                        .ifBlank { "Image #$id" }
                    val width = item.optInt("image_width", 1).coerceAtLeast(1)
                    val heightPx = item.optInt("image_height", 1).coerceAtLeast(1)
                    val cardHeight = (190f * heightPx / width).toInt().coerceIn(150, 360)
                    add(Pin(id, title, "Danbooru • #$id", image, cardHeight, rawTags.split(" ").filter { it.isNotBlank() }))
                }
            }
        } finally {
            connection.disconnect()
        }
    }
}
