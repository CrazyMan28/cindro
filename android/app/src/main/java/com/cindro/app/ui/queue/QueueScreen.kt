package com.cindro.app.ui.queue

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.AlertDialog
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
import com.cindro.app.protocol.QueuedTask
import com.cindro.app.ui.theme.GlowCard
import com.cindro.app.ui.theme.JarvisPalette

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QueueScreen(viewModel: QueueViewModel, onBack: () -> Unit) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var draft by remember { mutableStateOf("") }

    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Tasks") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    IconButton(onClick = viewModel::refresh) {
                        Icon(Icons.Filled.Refresh, contentDescription = "Refresh")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = JarvisPalette.Background,
                    titleContentColor = JarvisPalette.TextPrimary,
                ),
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(
                Modifier.fillMaxWidth().padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Describe a task — say “on my laptop” to place it") },
                    maxLines = 3,
                )
                Spacer(Modifier.height(0.dp))
                TextButton(
                    onClick = { viewModel.queue(draft, null); draft = "" },
                    enabled = !state.queueing && draft.isNotBlank(),
                ) {
                    if (state.queueing) {
                        CircularProgressIndicator(Modifier.height(18.dp), strokeWidth = 2.dp, color = JarvisPalette.Accent)
                    } else {
                        Text("Add")
                    }
                }
            }

            state.error?.let {
                Text(
                    it, color = JarvisPalette.Error,
                    modifier = Modifier.padding(horizontal = 16.dp),
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            Box(Modifier.fillMaxSize()) {
                when {
                    state.loading && state.tasks.isEmpty() ->
                        CircularProgressIndicator(Modifier.align(Alignment.Center), color = JarvisPalette.Accent)

                    state.tasks.isEmpty() ->
                        Text(
                            "No tasks.",
                            color = JarvisPalette.TextSecondary,
                            modifier = Modifier.align(Alignment.Center),
                        )

                    else -> LazyColumn(
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(state.tasks, key = { it.id }) { TaskRow(it, viewModel) }
                    }
                }
            }
        }
    }
}

private fun stateLabel(st: String): String = when (st) {
    "pending", "queued" -> "Ready"
    "running" -> "Running"
    "waiting" -> "Waiting for a device"
    "held" -> "On hold"
    "blocked" -> "Blocked"
    "error" -> "Failed"
    "done" -> "Done"
    "cancelled" -> "Cancelled"
    "stopping_hold" -> "Stopping for hold"
    "stopping_cancel" -> "Stopping for cancellation"
    "stop_unconfirmed_hold" -> "Hold unconfirmed · check work"
    "stop_unconfirmed_cancel" -> "Stop unconfirmed · check work"
    "execution_unconfirmed" -> "Outcome unconfirmed · check work"
    else -> st
}

private fun typeLabel(t: String): String = when (t) {
    "user" -> "YOU ASKED"
    "side_effect" -> "SIDE EFFECT"
    else -> "BOT'S OWN"
}

@Composable
private fun TaskRow(task: QueuedTask, vm: QueueViewModel) {
    val st = task.status.ifEmpty { task.state ?: "queued" }
    var reviewing by remember(task.id) { mutableStateOf(false) }
    var revising by remember(task.id) { mutableStateOf(false) }
    var revisionText by remember(task.id) { mutableStateOf("") }
    var revisionVersion by remember(task.id) { mutableStateOf(0) }
    if (revising) {
        AlertDialog(
            onDismissRequest = { revising = false },
            title = { Text("Add a task requirement") },
            text = { OutlinedTextField(value = revisionText, onValueChange = { if (it.length <= 4000) revisionText = it },
                label = { Text("What should the task also do?") }) },
            confirmButton = { TextButton(enabled = revisionText.isNotBlank(), onClick = {
                revising = false; vm.revise(task.id, revisionVersion, revisionText)
            }) { Text("Add") } },
            dismissButton = { TextButton(onClick = { revising = false }) { Text("Cancel") } },
        )
    }
    if (reviewing) {
        AlertDialog(
            onDismissRequest = { reviewing = false },
            title = { Text("Review interrupted work") },
            text = { Text("Confirm that you checked the external work has stopped and reviewed any effects. Pending or uncertain actions must be settled first.") },
            confirmButton = { TextButton(onClick = { reviewing = false; vm.reconcile(task.id) }) { Text("I checked") } },
            dismissButton = { TextButton(onClick = { reviewing = false }) { Text("Cancel") } },
        )
    }
    GlowCard(modifier = Modifier.fillMaxWidth()) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    task.title.ifEmpty { task.text },
                    color = JarvisPalette.TextPrimary,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.weight(1f),
                    maxLines = 2,
                )
                Text(
                    typeLabel(task.type),
                    style = MaterialTheme.typography.labelSmall,
                    color = if (task.type == "side_effect") JarvisPalette.Warning else JarvisPalette.TextSecondary,
                )
            }
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Icons.Filled.Schedule, contentDescription = null, tint = JarvisPalette.TextSecondary, modifier = Modifier.height(14.dp))
                Text(stateLabel(st), style = MaterialTheme.typography.labelLarge, color = JarvisPalette.TextSecondary)
            }
            // E06.11: where it runs, and why — on every task.
            val where = task.whereLabel.ifEmpty { if (task.location.isEmpty()) "cindro-core" else task.location }
            Text(
                "Runs on: $where" + (if (task.reason.isNotEmpty()) " · ${task.reason}" else "") +
                    (if (task.attempt > 1) " · attempt ${task.attempt}" else ""),
                style = MaterialTheme.typography.bodySmall,
                color = JarvisPalette.TextSecondary,
            )
            val revisionStatus = when (task.revisionDelivery) {
                "pending" -> "Correction sent; waiting for confirmation."
                "queued_boundary" -> "Correction saved but not sent. Further tool calls are paused; stop and review the work before resuming."
                "accepted" -> "Correction received; waiting for earlier work to settle."
                "unconfirmed" -> "Correction could not be safely applied; stop and review the work."
                "applied" -> "Correction applied."
                "reviewed" -> "Correction saved for the next resume."
                else -> ""
            }
            if (revisionStatus.isNotEmpty()) Text(revisionStatus, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary)
            if (task.revisionAuthorRevoked) Text("A correction or its author could not be verified; this task cannot resume.",
                style = MaterialTheme.typography.bodySmall, color = JarvisPalette.Warning)
            if (task.result.isNotEmpty()) {
                Text(task.result, style = MaterialTheme.typography.bodySmall, color = JarvisPalette.TextSecondary, maxLines = 3)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val unresolved = task.revisionDelivery in setOf("pending", "accepted", "unconfirmed", "queued_boundary")
                if (!task.revisionAuthorRevoked && ((st == "pending" && task.sessionId.isEmpty()) || (st == "running" && task.type == "user" && !unresolved))) TextButton(onClick = {
                    revisionText = ""; revisionVersion = task.contextRevision; revising = true
                }) { Text("Add requirement") }
                if (st.startsWith("stop_unconfirmed_") || st == "execution_unconfirmed" ||
                    (st in setOf("held", "cancelled") && (unresolved || (task.revisionAuthorRevoked && task.revisionDelivery.isNotEmpty())))) TextButton(onClick = { reviewing = true }) { Text("Review") }
                if (st in setOf("pending", "queued", "running", "waiting")) TextButton(onClick = { vm.action("hold", task.id) }) { Text("Hold") }
                if (st == "held") TextButton(onClick = { vm.action("resume", task.id) }) { Text("Resume") }
                if (st in setOf("error", "cancelled", "blocked")) TextButton(onClick = { vm.action("retry", task.id) }) { Text("Retry") }
                if (st in setOf("pending", "queued", "held", "waiting", "error", "blocked")) {
                    val toServer = task.affinity != "server"
                    TextButton(onClick = { vm.reassign(task.id, if (toServer) "server" else "") }) {
                        Text(if (toServer) "Run on server" else "Run anywhere")
                    }
                }
                if (task.isOpen && !st.startsWith("stopping_") && !st.startsWith("stop_unconfirmed_") && st != "execution_unconfirmed") TextButton(onClick = { vm.action("cancel", task.id) }) { Text("Cancel", color = JarvisPalette.Error) }
            }
        }
    }
}
