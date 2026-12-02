package com.cindro.app.ui.files

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import com.cindro.app.files.MobileWorkspace
import com.cindro.app.files.WORKSPACE_FILE_LIMIT
import com.cindro.app.files.WORKSPACE_UPLOAD_LIMIT
import com.cindro.app.files.WorkspaceEntry
import com.cindro.app.net.JarvisRepository
import com.cindro.app.net.JarvisRpcException
import com.cindro.app.ui.theme.JarvisPalette
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URLConnection
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun WorkspaceBrowser(repo: JarvisRepository) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var roots by remember { mutableStateOf(emptyList<MobileWorkspace>()) }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var directory by rememberSaveable { mutableStateOf("") }
    var uploadRoot by rememberSaveable { mutableStateOf<String?>(null) }
    var uploadDirectory by rememberSaveable { mutableStateOf("") }
    var download by rememberSaveable { mutableStateOf<String?>(null) }
    var entries by remember { mutableStateOf(emptyList<WorkspaceEntry>()) }
    var next by remember { mutableStateOf("") }
    var revision by remember { mutableStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    val root = roots.firstOrNull { it.id == selected }

    suspend fun work(failureMessage: String, operation: suspend () -> Unit) {
        busy = true
        message = ""
        try {
            operation()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            message = workspaceFailure(error, failureMessage)
        } finally {
            busy = false
        }
    }

    val savePicker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val staged = download
        download = null
        if (staged != null) {
            scope.launch {
                work("Couldn’t save this download. Choose another location and try again.") {
                    withContext(Dispatchers.IO) {
                        val file = File(staged)
                        try {
                            if (uri != null) {
                                try {
                                    val output = context.contentResolver.openOutputStream(uri)
                                        ?: error("Could not open the selected location.")
                                    output.use { dst -> file.inputStream().use { it.copyTo(dst) } }
                                } catch (failure: Exception) {
                                    runCatching { DocumentsContract.deleteDocument(context.contentResolver, uri) }
                                    throw failure
                                }
                            }
                        } finally {
                            file.delete()
                            file.parentFile?.delete()
                        }
                    }
                    if (uri != null) message = "Download saved."
                }
            }
        }
    }
    val uploadPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val destination = uploadRoot
        val folder = uploadDirectory
        uploadRoot = null
        if (uri != null && destination != null) {
            scope.launch {
                work("Couldn’t upload this file. Try choosing it again.") {
                    withContext(Dispatchers.IO) {
                        val resolver = context.contentResolver
                        val name = documentName(resolver, uri)
                        repo.uploadWorkspaceFile(destination, folder, name, readPickedFile(resolver, uri))
                    }
                    revision++
                    message = "File uploaded."
                }
            }
        }
    }

    LaunchedEffect(repo, revision) {
        loading = true
        try {
            roots = repo.workspaceRoots()
            if (selected != null && roots.none { it.id == selected }) {
                selected = null
                directory = ""
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            roots = emptyList()
            message = workspaceFailure(error, "Couldn’t load workspace folders. Try refreshing.")
        } finally {
            loading = false
        }
    }
    LaunchedEffect(selected, directory, revision) {
        val id = selected ?: return@LaunchedEffect
        entries = emptyList()
        next = ""
        work("Couldn’t open this folder. Try refreshing.") {
            val page = repo.workspaceEntries(id, directory)
            entries = page.entries
            next = page.next
        }
    }

    fun open(entry: WorkspaceEntry, preview: Boolean) {
        val id = selected ?: return
        val path = if (directory.isEmpty()) entry.name else "$directory/${entry.name}"
        scope.launch {
            work(if (preview) "Couldn’t preview this file." else "Couldn’t download this file. Try again.") {
                val staged = withContext(Dispatchers.IO) {
                    val bytes = repo.workspaceBytes(id, path)
                    val cache = File(context.cacheDir, "workspace-previews").apply { mkdirs() }
                    val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
                    cache.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.deleteRecursively() }
                    val item = File(cache, UUID.randomUUID().toString()).apply { mkdir() }
                    File(item, entry.name).apply { writeBytes(bytes) }
                }
                if (preview) {
                    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", staged)
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, URLConnection.guessContentTypeFromName(entry.name) ?: "application/octet-stream")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    context.startActivity(Intent.createChooser(intent, entry.name))
                } else {
                    download = staged.absolutePath
                    savePicker.launch(entry.name)
                }
            }
        }
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (root != null) {
                TextButton(enabled = !busy, onClick = {
                    message = ""
                    if (directory.isEmpty()) selected = null else directory = directory.substringBeforeLast('/', "")
                }) { Text(if (directory.isEmpty()) "Folders" else "Up") }
            }
            Text(root?.name ?: "Workspace folders", color = JarvisPalette.TextPrimary, modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.titleSmall, maxLines = 2)
            TextButton(enabled = !busy && !loading, onClick = { revision++ }) { Text("Refresh") }
            if (root?.canUpload == true) {
                Button(enabled = !busy && !loading, onClick = {
                    uploadRoot = root.id
                    uploadDirectory = directory
                    uploadPicker.launch(arrayOf("*/*"))
                }) { Text("Upload") }
            }
        }
        if (root != null && directory.isNotEmpty()) {
            Text(directory, color = JarvisPalette.TextFaint, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall)
        }
        if (message.isNotEmpty()) {
            Text(message, color = JarvisPalette.TextSecondary, modifier = Modifier.padding(8.dp))
        }
        if (loading || busy) Text("Loading…", color = JarvisPalette.TextFaint, modifier = Modifier.padding(8.dp))
        if (root == null) {
            LazyColumn(contentPadding = PaddingValues(vertical = 8.dp)) {
                if (!loading && roots.isEmpty() && message.isEmpty())
                    item { Text("No approved workspace folders.", color = JarvisPalette.TextFaint, modifier = Modifier.padding(8.dp)) }
                items(roots, key = { it.id }) { item ->
                    Row(Modifier.fillMaxWidth().clickable(enabled = !loading) {
                        message = ""
                        directory = ""
                        selected = item.id
                    }.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(item.name, color = JarvisPalette.TextPrimary, modifier = Modifier.weight(1f))
                        Text(if (item.canUpload) "Open ›" else "Read only ›", color = JarvisPalette.TextFaint, fontSize = 12.sp)
                    }
                    HorizontalDivider(color = JarvisPalette.Outline)
                }
            }
        } else {
            LazyColumn(contentPadding = PaddingValues(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (!busy && entries.isEmpty() && message.isEmpty())
                    item { Text("This folder is empty.", color = JarvisPalette.TextFaint, modifier = Modifier.padding(8.dp)) }
                items(entries, key = { it.name }) { entry ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(entry.name, color = JarvisPalette.TextPrimary, maxLines = 2, modifier = Modifier.weight(1f))
                        if (entry.directory) {
                            TextButton(enabled = !busy, onClick = {
                                directory = if (directory.isEmpty()) entry.name else "$directory/${entry.name}"
                            }) { Text("Open ›") }
                        } else if (entry.size <= WORKSPACE_FILE_LIMIT) {
                            TextButton(enabled = !busy, onClick = { open(entry, preview = true) }) { Text("Preview") }
                            TextButton(enabled = !busy, onClick = { open(entry, preview = false) }) { Text("Download") }
                        } else {
                            Text("Over 16 MiB", color = JarvisPalette.TextFaint, fontSize = 12.sp)
                        }
                    }
                    HorizontalDivider(color = JarvisPalette.Outline)
                }
                if (next.isNotEmpty()) {
                    item {
                        TextButton(enabled = !busy, onClick = {
                            scope.launch {
                                work("Couldn’t load more files. Try again.") {
                                    val page = repo.workspaceEntries(root.id, directory, next)
                                    entries = (entries + page.entries).distinctBy { it.name }
                                    next = page.next
                                }
                            }
                        }) { Text("Load more") }
                    }
                }
            }
        }
    }
}

private class UploadTooLarge : Exception()

private fun workspaceFailure(error: Exception, fallback: String): String {
    if (error is UploadTooLarge) return "Choose a file up to 11 MiB to upload."
    return when ((error as? JarvisRpcException)?.code) {
        "forbidden" -> "Your phone doesn’t have access to perform this action."
        "no_workspace", "not_found" -> "This file or folder is no longer available. Try refreshing."
        "too_large" -> "This file is too large for this action."
        "conflict" -> "A file with that name already exists. Choose a different file."
        else -> fallback
    }
}

private fun documentName(resolver: ContentResolver, uri: Uri): String =
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }?.takeIf { it.isNotBlank() } ?: error("Could not read the selected file name.")

private fun readPickedFile(resolver: ContentResolver, uri: Uri): ByteArray {
    val source = resolver.openInputStream(uri) ?: error("Could not open the selected file.")
    return source.use { input ->
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            if (output.size() + count > WORKSPACE_UPLOAD_LIMIT) throw UploadTooLarge()
            output.write(buffer, 0, count)
        }
        output.toByteArray()
    }
}
