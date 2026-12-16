package com.pinx.app

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.catch
import java.io.IOException

private val Context.pinxStore by preferencesDataStore(name = "pinx_settings")
private val SAVED_PIN_IDS = stringSetPreferencesKey("saved_pin_ids")
private val SEARCH_HISTORY = stringPreferencesKey("search_history")

suspend fun savePinState(context: Context, pinId: Int, save: Boolean) {
    context.pinxStore.edit { prefs ->
        val ids = prefs[SAVED_PIN_IDS].orEmpty().toMutableSet()
        if (save) ids.add(pinId.toString()) else ids.remove(pinId.toString())
        prefs[SAVED_PIN_IDS] = ids
    }
}

suspend fun saveSearch(context: Context, term: String) {
    val clean = term.trim().replace("\n", " ")
    if (clean.isBlank()) return
    context.pinxStore.edit { prefs ->
        val previous = prefs[SEARCH_HISTORY].orEmpty().lines().filter { it.isNotBlank() }
        prefs[SEARCH_HISTORY] = (listOf(clean) + previous.filterNot { it.equals(clean, true) }).take(20).joinToString("\n")
    }
}

suspend fun clearSearchHistory(context: Context) {
    context.pinxStore.edit { it.remove(SEARCH_HISTORY) }
}

fun Preferences.savedPinIds(): Set<Int> = this[SAVED_PIN_IDS].orEmpty().mapNotNull { it.toIntOrNull() }.toSet()
fun Preferences.searchHistory(): List<String> = this[SEARCH_HISTORY].orEmpty().lines().filter { it.isNotBlank() }

