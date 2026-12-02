package com.cindro.app.ui.theme

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Keeps protocol values behind a labeled, touch-friendly picker. */
@Composable
internal fun ChoiceField(
    label: String,
    choices: List<Pair<String, String>>,
    value: String,
    enabled: Boolean = true,
    searchable: Boolean = choices.size > 8,
    description: (String) -> String? = { null },
    placeholder: String? = null,
    onSelect: (String) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val selected = choices.firstOrNull { it.first == value }
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(
            onClick = { open = true },
            enabled = enabled && choices.isNotEmpty(),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    selected?.second ?: if (choices.isEmpty()) "No choices available" else placeholder ?: "Choose ${label.lowercase()}",
                    modifier = Modifier.weight(1f),
                )
                Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null)
            }
        }
        selected?.first?.let(description)?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    if (open) {
        var search by remember { mutableStateOf("") }
        val filtered = remember(choices, search) { choices.filter { (_, title) -> title.contains(search.trim(), true) } }
        AlertDialog(
            onDismissRequest = { open = false },
            title = { Text(label) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (searchable) OutlinedTextField(
                        search, { search = it }, label = { Text("Search") }, singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    LazyColumn(Modifier.heightIn(max = 280.dp)) {
                        items(filtered) { (id, title) ->
                            TextButton(
                                onClick = { open = false; onSelect(id) },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                                    Text(title, style = MaterialTheme.typography.bodyLarge)
                                    description(id)?.let {
                                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                        if (filtered.isEmpty()) item { Text("No matches found", Modifier.padding(vertical = 8.dp)) }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { open = false }) { Text("Close") } },
        )
    }
}

internal fun effortTitle(value: String): String = when (value.lowercase()) {
    "", "default" -> "Provider default"
    "off", "none", "disabled" -> "No extra reasoning"
    "minimal", "low" -> "Quick response"
    "medium", "standard" -> "Balanced"
    "high", "extended" -> "Deep reasoning"
    "xhigh", "max", "maximum", "ultra" -> "Most thorough"
    "auto", "adaptive" -> "Adapt to the task"
    else -> value.replace('-', ' ').replace('_', ' ').replaceFirstChar(Char::titlecase)
}

internal fun effortDescription(value: String): String = when (effortTitle(value)) {
    "Quick response" -> "Best for simple requests and fast answers."
    "Balanced" -> "Spend extra time when the request calls for it."
    "Deep reasoning" -> "Take more time to work through complex questions."
    "Most thorough" -> "Use the model’s largest available reasoning budget."
    "No extra reasoning" -> "Answer without an extended reasoning step."
    "Adapt to the task" -> "Let the model decide how much reasoning to use."
    else -> "Use the model provider’s recommended setting."
}
