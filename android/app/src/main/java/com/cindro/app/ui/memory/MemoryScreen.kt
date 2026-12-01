package com.cindro.app.ui.memory

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import com.cindro.app.ui.theme.LocalAppearance
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.protocol.MemoryEntry
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MemoryScreen(viewModel: MemoryViewModel, onBack: () -> Unit) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val appearance = LocalAppearance.current
    var showAdd by remember { mutableStateOf(false) }

    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Memory") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = JarvisPalette.Background,
                    titleContentColor = JarvisPalette.TextPrimary,
                ),
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showAdd = true },
                containerColor = JarvisPalette.Accent,
                contentColor = JarvisPalette.OnAccent,
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("Remember") },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(
                Modifier.fillMaxWidth().padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = state.query,
                    onValueChange = viewModel::setQuery,
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Search memory…") },
                    singleLine = true,
                )
                IconButton(onClick = { viewModel.search() }) {
                    Icon(Icons.Filled.Search, contentDescription = "Search", tint = JarvisPalette.Accent)
                }
            }

            Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("memories" to "Memories", "timeline" to "Timeline").forEach { (key, title) ->
                    FilterChip(selected = state.tab == key, onClick = { viewModel.setTab(key) }, label = { Text(title) })
                }
            }
            if (state.loading && state.entries.isNotEmpty() && !appearance.reducedMotion) {
                LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
            }
            state.error?.let {
                Text(it, color = JarvisPalette.Error, modifier = Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodySmall)
            }

            if (state.tab == "timeline") {
                LazyColumn(
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(state.episodes) { ep ->
                        GlowCard(modifier = Modifier.fillMaxWidth()) {
                            Column {
                                Text(ep.get("kind")?.asString.orEmpty().uppercase(), style = MaterialTheme.typography.labelSmall,
                                    color = if (ep.get("kind")?.asString == "decision") JarvisPalette.Accent else JarvisPalette.TextSecondary)
                                Text(ep.get("title")?.asString.orEmpty(), color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyMedium)
                                ep.get("summary")?.asString?.takeIf { it.isNotBlank() }?.let {
                                    Text(it, color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall, maxLines = 3)
                                }
                            }
                        }
                    }
                }
                return@Column
            }
            Box(Modifier.fillMaxSize()) {
                if (state.loading && state.entries.isEmpty()) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        repeat(3) {
                            Box(Modifier.fillMaxWidth().height(62.dp).background(JarvisPalette.Surface, RoundedCornerShape(13.dp)))
                        }
                    }
                } else if (state.entries.isEmpty()) {
                    Text(
                        if (state.query.isBlank()) "No memories yet." else "No matching memories.",
                        color = JarvisPalette.TextSecondary,
                        modifier = Modifier.align(Alignment.Center),
                    )
                } else {
                    LazyColumn(
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(state.entries, key = { it.id }) { entry ->
                            MemoryRow(
                                entry = entry,
                                modifier = if (appearance.reducedMotion) Modifier else Modifier.animateItem(),
                                open = state.openId == entry.id,
                                revisions = state.revisions,
                                onRemove = { viewModel.remove(entry.id) },
                                onPin = { viewModel.pin(entry) },
                                onShare = { viewModel.share(entry) },
                                onHistory = { viewModel.toggleHistory(entry) },
                                onCorrect = { t -> viewModel.correct(entry, t) },
                            )
                        }
                    }
                }
            }
        }
    }

    if (showAdd) {
        AddMemoryDialog(
            onDismiss = { showAdd = false },
            onAdd = { content -> viewModel.add(content) { showAdd = false } },
        )
    }
}

@Composable
private fun MemoryRow(
    entry: MemoryEntry,
    modifier: Modifier = Modifier,
    open: Boolean,
    revisions: List<String>,
    onRemove: () -> Unit,
    onPin: () -> Unit,
    onShare: () -> Unit,
    onHistory: () -> Unit,
    onCorrect: (String) -> Unit,
) {
    var fix by remember(entry.id) { mutableStateOf("") }
    val duration = LocalAppearance.current.duration(180)
    GlowCard(modifier = modifier.fillMaxWidth()) {
        Column {
            Text(entry.badge(), style = MaterialTheme.typography.labelSmall,
                color = if (entry.pinned) JarvisPalette.Accent else JarvisPalette.TextSecondary)
            Text(entry.content, color = JarvisPalette.TextPrimary, style = MaterialTheme.typography.bodyLarge)
            Spacer(Modifier.height(4.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                entry.target?.let { Text(it.uppercase(), style = MaterialTheme.typography.labelLarge, color = JarvisPalette.TextSecondary) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = onPin) { Text(if (entry.pinned) "Unpin" else "Pin") }
                    if (entry.owner.isNotBlank()) TextButton(onClick = onShare) { Text(if (entry.shared) "Private" else "Share") }
                    TextButton(onClick = onHistory) { Text(if (open) "Close" else "History") }
                    IconButton(onClick = onRemove, modifier = Modifier.height(28.dp)) {
                        Icon(Icons.Filled.Delete, contentDescription = "Forget", tint = JarvisPalette.Error)
                    }
                }
            }
            AnimatedVisibility(
                open,
                enter = expandVertically(tween(duration)) + fadeIn(tween(duration)),
                exit = shrinkVertically(tween(duration)) + fadeOut(tween(duration)),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    revisions.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(value = fix, onValueChange = { fix = it }, modifier = Modifier.weight(1f),
                            label = { Text("Correct this memory") }, singleLine = true)
                        TextButton(onClick = { onCorrect(fix.trim()); fix = "" }, enabled = fix.isNotBlank()) { Text("Save") }
                    }
                }
            }
        }
    }
}

@Composable
private fun AddMemoryDialog(onDismiss: () -> Unit, onAdd: (String) -> Unit) {
    var content by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = JarvisPalette.Surface,
        title = { Text("Add memory", color = JarvisPalette.TextPrimary) },
        text = {
            OutlinedTextField(
                value = content,
                onValueChange = { content = it },
                label = { Text("Cindro should remember…") },
                modifier = Modifier.fillMaxWidth(),
                maxLines = 4,
            )
        },
        confirmButton = {
            TextButton(onClick = { onAdd(content) }, enabled = content.isNotBlank()) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
