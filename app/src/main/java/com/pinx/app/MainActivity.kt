package com.pinx.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.items as staggeredItems
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.emptyPreferences
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.snapshotFlow
import java.io.IOException
import coil.compose.AsyncImage

private val Bg = Color(0xFF101010)
private val SurfaceDark = Color(0xFF1C1C1E)
private val Accent = Color(0xFFE60023)
private val Muted = Color(0xFF9B9B9B)

data class Pin(val id: Int, val title: String, val creator: String, val image: String, val height: Int, val tags: List<String>)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { PinXApp() }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PinXApp() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var activeQuery by remember { mutableStateOf("") }
    var selectedTab by remember { mutableStateOf("Home") }
    var selectedPin by remember { mutableStateOf<Pin?>(null) }
    var pins by remember { mutableStateOf<List<Pin>>(emptyList()) }
    var isLoading by remember { mutableStateOf(false) }
    var isLoadingMore by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var page by remember { mutableIntStateOf(1) }
    var hasMore by remember { mutableStateOf(true) }
    var refreshKey by remember { mutableIntStateOf(0) }
    val keyboard = LocalSoftwareKeyboardController.current
    val gridState = rememberLazyStaggeredGridState()
    val prefsFlow = remember(context) {
        context.pinxStore.data.catch { error ->
            if (error is IOException) emit(emptyPreferences()) else throw error
        }
    }
    val prefs by prefsFlow.collectAsState(initial = emptyPreferences())
    val savedIds = prefs.savedPinIds()
    val history = prefs.searchHistory()

    fun runSearch(term: String) {
        val clean = term.trim()
        if (clean.isNotBlank()) {
            query = clean
            activeQuery = clean
            selectedTab = "Home"
            scope.launch { saveSearch(context, clean) }
        }
    }

    fun toggleSaved(pin: Pin) {
        scope.launch { savePinState(context, pin.id, pin.id !in savedIds) }
    }

    LaunchedEffect(activeQuery, selectedTab, refreshKey) {
        if (selectedTab == "Home") {
            isLoading = true
            isLoadingMore = false
            errorMessage = null
            page = 1
            hasMore = true
            pins = emptyList()
            try {
                val results = DanbooruRepository.search(activeQuery, 1)
                pins = results
                hasMore = results.size >= 30
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not load images. Check your connection."
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(gridState, pins.size, hasMore, isLoading, isLoadingMore, selectedTab) {
        if (selectedTab != "Home") return@LaunchedEffect
        snapshotFlow { gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }
            .distinctUntilChanged()
            .collectLatest { lastVisible ->
                if (pins.isNotEmpty() && lastVisible >= pins.lastIndex - 4 && hasMore && !isLoading && !isLoadingMore) {
                    isLoadingMore = true
                    val nextPage = page + 1
                    try {
                        val more = DanbooruRepository.search(activeQuery, nextPage)
                        if (more.isEmpty()) hasMore = false
                        else {
                            pins = (pins + more).distinctBy { it.id }
                            page = nextPage
                            if (more.size < 30) hasMore = false
                        }
                    } catch (_: Exception) {
                        hasMore = false
                    } finally {
                        isLoadingMore = false
                    }
                }
            }
    }

    MaterialTheme(colorScheme = darkColorScheme(background = Bg, surface = SurfaceDark, primary = Accent, onBackground = Color.White, onSurface = Color.White)) {
        Scaffold(
            containerColor = Bg,
            topBar = {
                Column(Modifier.fillMaxWidth().background(Bg).padding(horizontal = 16.dp, vertical = 10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("PINX", color = Accent, fontSize = 27.sp, fontWeight = FontWeight.Black, letterSpacing = 1.sp)
                        Spacer(Modifier.width(12.dp))
                        Text(if (activeQuery.isBlank()) "Find your inspiration" else "Inspired by “$activeQuery”", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f), maxLines = 1)
                        IconButton(onClick = { selectedTab = "Profile" }) { Icon(Icons.Default.AccountCircle, contentDescription = "Profile", tint = Color.White) }
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = { Text("Search images and art...", color = Muted) },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = Muted) },
                        trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Default.Close, contentDescription = "Clear", tint = Muted) } },
                        singleLine = true,
                        shape = RoundedCornerShape(16.dp),
                        colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = SurfaceDark, unfocusedContainerColor = SurfaceDark, focusedBorderColor = Accent, unfocusedBorderColor = SurfaceDark, focusedTextColor = Color.White, unfocusedTextColor = Color.White),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { runSearch(query); keyboard?.hide() })
                    )
                    if (history.isNotEmpty() && query.isBlank()) {
                        Spacer(Modifier.height(7.dp))
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(7.dp), contentPadding = PaddingValues(end = 4.dp)) {
                            items(history.take(8)) { term ->
                                Surface(color = SurfaceDark, shape = RoundedCornerShape(30.dp), modifier = Modifier.clickable { runSearch(term) }) {
                                    Row(Modifier.padding(horizontal = 11.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Icon(Icons.Default.History, contentDescription = null, tint = Muted, modifier = Modifier.size(14.dp))
                                        Spacer(Modifier.width(5.dp))
                                        Text(term, color = Color.White, fontSize = 11.sp, maxLines = 1)
                                    }
                                }
                            }
                        }
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = Color(0xFF181818), contentColor = Color.White) {
                    listOf("Home" to Icons.Default.Home, "Explore" to Icons.Default.Explore, "Saved" to Icons.Default.Bookmark, "Profile" to Icons.Default.Person).forEach { (name, icon) ->
                        NavigationBarItem(selected = selectedTab == name, onClick = { selectedTab = name }, icon = { Icon(icon, contentDescription = name) }, label = { Text(name, fontSize = 10.sp) }, colors = NavigationBarItemDefaults.colors(selectedIconColor = Color.White, selectedTextColor = Color.White, indicatorColor = Accent, unselectedIconColor = Muted, unselectedTextColor = Muted))
                    }
                }
            }
        ) { padding ->
            when (selectedTab) {
                "Profile" -> ProfileScreen(savedIds.size, history.size, { scope.launch { clearSearchHistory(context) } })
                "Explore" -> ExploreScreen(::runSearch)
                "Saved" -> {
                    val savedPins = pins.filter { it.id in savedIds }
                    if (savedPins.isEmpty()) {
                        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                            Text("Saved pins will appear here after they have been loaded in this session.", color = Muted)
                        }
                    } else {
                        PinGrid(savedPins, savedIds, ::toggleSaved, { selectedPin = it }, Modifier.padding(padding))
                    }
                }
                else -> Column(Modifier.fillMaxSize().padding(padding)) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (activeQuery.isBlank()) "Fresh inspiration" else "Results for “$activeQuery”", color = Color.White, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        IconButton(onClick = { refreshKey++ }) { Icon(Icons.Default.Refresh, contentDescription = "Refresh feed", tint = Accent) }
                    }
                    when {
                        isLoading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Accent) }
                        errorMessage != null -> EmptyState(errorMessage!!, "Retry") { refreshKey++ }
                        pins.isEmpty() -> EmptyState("No safe images found. Try a different search term.", "Explore") { selectedTab = "Explore" }
                        else -> {
                            LazyVerticalStaggeredGrid(
                                state = gridState,
                                columns = StaggeredGridCells.Fixed(2),
                                modifier = Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 14.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalItemSpacing = 12.dp
                            ) {
                                staggeredItems(pins, key = { it.id }) { pin ->
                                    PinCard(pin, pin.id in savedIds, { toggleSaved(pin) }, { selectedPin = pin })
                                }
                                if (isLoadingMore) item { Box(Modifier.fillMaxWidth().padding(18.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = Accent, modifier = Modifier.size(22.dp)) } }
                            }
                        }
                    }
                }
            }
        }

        selectedPin?.let { pin ->
            AlertDialog(
                onDismissRequest = { selectedPin = null },
                containerColor = SurfaceDark,
                title = { Text(pin.title, color = Color.White) },
                text = {
                    Column {
                        AsyncImage(pin.image, contentDescription = pin.title, modifier = Modifier.fillMaxWidth().height(250.dp).clip(RoundedCornerShape(14.dp)), contentScale = ContentScale.Fit)
                        Spacer(Modifier.height(8.dp))
                        Text(pin.creator, color = Muted)
                        Text(pin.tags.take(12).joinToString(" • ") { it.replace('_', ' ') }, color = Muted, fontSize = 11.sp)
                    }
                },
                confirmButton = { TextButton(onClick = { toggleSaved(pin) }) { Text(if (pin.id in savedIds) "Remove saved" else "Save pin", color = Accent) } },
                dismissButton = { TextButton(onClick = { selectedPin = null }) { Text("Close", color = Color.White) } }
            )
        }
    }
}

@Composable
private fun PinGrid(pins: List<Pin>, savedIds: Set<Int>, onSave: (Pin) -> Unit, onOpen: (Pin) -> Unit, modifier: Modifier = Modifier) {
    LazyVerticalStaggeredGrid(columns = StaggeredGridCells.Fixed(2), modifier = modifier.fillMaxSize(), contentPadding = PaddingValues(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalItemSpacing = 12.dp) {
        staggeredItems(pins, key = { it.id }) { pin -> PinCard(pin, pin.id in savedIds, { onSave(pin) }, { onOpen(pin) }) }
    }
}

@Composable
private fun EmptyState(message: String, actionLabel: String, onAction: () -> Unit) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(message, color = Muted)
            Spacer(Modifier.height(12.dp))
            TextButton(onClick = onAction) { Text(actionLabel, color = Accent) }
        }
    }
}

@Composable
private fun PinCard(pin: Pin, saved: Boolean, onSave: () -> Unit, onOpen: () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(17.dp)).background(SurfaceDark).clickable(onClick = onOpen)) {
        Box {
            AsyncImage(model = pin.image, contentDescription = pin.title, modifier = Modifier.fillMaxWidth().height(pin.height.dp), contentScale = ContentScale.Crop)
            IconButton(onClick = onSave, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).size(34.dp).background(Color(0x99000000), RoundedCornerShape(50))) {
                Icon(if (saved) Icons.Default.Bookmark else Icons.Default.BookmarkBorder, contentDescription = "Save", tint = Color.White, modifier = Modifier.size(19.dp))
            }
        }
        Column(Modifier.padding(horizontal = 10.dp, vertical = 9.dp)) {
            Text(pin.title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, lineHeight = 17.sp, maxLines = 2)
            Text(pin.creator, color = Muted, fontSize = 11.sp)
        }
    }
}

@Composable
private fun ExploreScreen(onTopic: (String) -> Unit) {
    val topics = listOf("anime", "landscape", "city", "portrait", "scenery", "character design", "nature", "fashion", "cosplay", "illustration")
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Explore topics", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text("Choose a topic to search live images.", color = Muted, modifier = Modifier.padding(top = 5.dp, bottom = 18.dp))
        topics.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
                pair.forEach { topic ->
                    Surface(color = SurfaceDark, shape = RoundedCornerShape(14.dp), modifier = Modifier.weight(1f).height(76.dp).clickable { onTopic(topic) }) {
                        Box(Modifier.padding(14.dp), contentAlignment = Alignment.CenterStart) { Text(topic.replaceFirstChar { it.uppercase() }, color = Color.White, fontWeight = FontWeight.SemiBold) }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileScreen(savedCount: Int, searches: Int, onClearHistory: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(32.dp))
        Icon(Icons.Default.AccountCircle, contentDescription = null, tint = Muted, modifier = Modifier.size(82.dp))
        Spacer(Modifier.height(12.dp))
        Text("Your PINX profile", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text("Your inspiration, all in one place.", color = Muted, modifier = Modifier.padding(top = 6.dp))
        Spacer(Modifier.height(28.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            ProfileStat("Saved pins", savedCount.toString(), Modifier.weight(1f))
            ProfileStat("Searches", searches.toString(), Modifier.weight(1f))
        }
        Spacer(Modifier.height(14.dp))
        if (searches > 0) TextButton(onClick = onClearHistory) { Text("Clear search history", color = Accent) }
        Spacer(Modifier.height(12.dp))
        Text("PINX • Development build 0.3.0", color = Muted, fontSize = 12.sp)
    }
}

@Composable
private fun ProfileStat(label: String, value: String, modifier: Modifier = Modifier) {
    Surface(color = SurfaceDark, shape = RoundedCornerShape(16.dp), modifier = modifier) {
        Column(Modifier.padding(18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Text(label, color = Muted, fontSize = 12.sp)
        }
    }
}
