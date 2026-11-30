package com.cindro.app.ui.setup

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.fragment.app.FragmentActivity
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.util.Biometric
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun OnboardingConnections(repo: JarvisRepository, activity: FragmentActivity, enabled: Boolean) {
    val context = LocalContext.current
    val browser = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var connections by remember { mutableStateOf(emptyList<JsonObject>()) }
    var services by remember { mutableStateOf(setOf("calendar")) }
    var message by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var appConfigOpen by remember { mutableStateOf(false) }
    var appId by remember { mutableStateOf("") }
    var installations by remember { mutableStateOf("") }
    var repos by remember { mutableStateOf("") }
    var privateKeyUri by remember { mutableStateOf<Uri?>(null) }
    val keyPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { privateKeyUri = it }

    suspend fun refresh() {
        connections = repo.rpc("connector.list").getAsJsonArray("connections")
            ?.filter { it.isJsonObject }?.map { it.asJsonObject }.orEmpty()
    }
    fun configure(block: suspend () -> Unit) {
        scope.launch {
            message = ""
            busy = true
            try {
                block()
                refresh()
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { message = e.message ?: "Connection setup failed." }
            finally { busy = false }
        }
    }
    LaunchedEffect(Unit) {
        try { refresh() }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { message = e.message.orEmpty() }
    }

    Column {
        for (connection in connections) {
            val status = listOf("provider", "status").mapNotNull { connection.get(it)?.takeIf { e -> e.isJsonPrimitive }?.asString }
            val scopes = connection.getAsJsonArray("scopes")?.map { it.asString }.orEmpty()
            Text((status + scopes).joinToString(" · "), color = DesignTokens.mut)
        }
        for ((id, title) in listOf("calendar" to "Google Calendar", "gmail" to "Gmail", "drive" to "Google Drive")) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = id in services, onCheckedChange = { checked ->
                    services = if (checked) services + id else services - id
                }, enabled = enabled && !busy)
                Text(title, color = DesignTokens.fg)
            }
        }
        Button(enabled = enabled && !busy && services.isNotEmpty(), onClick = {
            configure {
                if (Biometric.authenticate(activity, "Connect Google", "Open Google’s service-specific consent screen")) {
                    connectGoogle(repo, services) { browser.openUri(it) }
                    message = "Google connected."
                }
            }
        }) { Text("Connect Google") }

        TextButton(onClick = { appConfigOpen = !appConfigOpen }) { Text("Cindro GitHub App") }
        if (appConfigOpen) {
            TextButton(onClick = { browser.openUri("https://github.com/settings/apps/new") }) { Text("Create a GitHub App") }
            OutlinedTextField(appId, { appId = it }, label = { Text("App ID") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(installations, { installations = it }, label = { Text("Installation IDs, comma separated") },
                singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(repos, { repos = it }, label = { Text("Repositories, owner/name") },
                singleLine = true, modifier = Modifier.fillMaxWidth())
            TextButton(onClick = { keyPicker.launch(arrayOf("application/x-pem-file", "application/octet-stream", "text/plain")) }) {
                Text(if (privateKeyUri == null) "Choose the PEM private key" else "Private key selected")
            }
            val ids = installations.split(',').map(String::trim).filter(String::isNotEmpty)
            val key = privateKeyUri
            Button(enabled = enabled && !busy && key != null && appId.trim().toLongOrNull() != null &&
                ids.isNotEmpty() && ids.all { it.toLongOrNull() != null }, onClick = {
                configure {
                    if (key != null && Biometric.authenticate(activity, "Connect GitHub", "Save the App credentials on cindro-core")) {
                        val pem = withContext(Dispatchers.IO) {
                            context.contentResolver.openInputStream(key)?.use { input ->
                                input.readBounded(64 * 1024).toString(Charsets.UTF_8)
                            } ?: error("The private key file could not be read.")
                        }
                        repo.rpc("connector.github.app.set", JsonObject().apply {
                            addProperty("app_id", appId.trim())
                            addProperty("private_key", pem)
                            add("installation_ids", JsonArray().apply { ids.forEach { add(it) } })
                            add("watch_repos", JsonArray().apply {
                                repos.split(',').map(String::trim).filter(String::isNotEmpty).forEach { add(it) }
                            })
                        })
                        privateKeyUri = null
                        message = "GitHub App saved."
                    }
                }
            }) { Text("Save GitHub App") }
        }
        if (message.isNotEmpty()) Text(message, color = DesignTokens.mut)
    }
}

private fun InputStream.readBounded(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(4096)
    while (true) {
        val count = read(buffer)
        if (count < 0) return out.toByteArray()
        require(out.size() + count <= limit) { "The private key file is too large." }
        out.write(buffer, 0, count)
    }
}

// The browser returns only a one-time code to the phone. cindro-core owns PKCE,
// verifies the state and handles token exchange and credential persistence.
private suspend fun connectGoogle(repo: JarvisRepository, services: Set<String>, open: (String) -> Unit) {
    ServerSocket().use { server ->
        withContext(Dispatchers.IO) {
            server.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
            server.soTimeout = 1000
        }
        val begin = repo.rpc("connector.google.oauth.begin", JsonObject().apply {
            add("services", JsonArray().apply { services.forEach { add(it) } })
            addProperty("redirect_uri", "http://127.0.0.1:${server.localPort}/cindro/google")
        })
        val state = begin.get("state")?.asString ?: error("Google consent state is unavailable.")
        val authUrl = begin.get("auth_url")?.asString ?: error("Google sign-in is unavailable.")
        val consent = Uri.parse(authUrl)
        require(consent.scheme == "https" && consent.host == "accounts.google.com") { "Google sign-in URL is invalid." }
        open(authUrl)
        val code = withContext(Dispatchers.IO) { receiveGoogleCode(server, state) }
        repo.rpc("connector.google.oauth.finish", JsonObject().apply {
            addProperty("state", state)
            addProperty("code", code)
        })
    }
}

private suspend fun receiveGoogleCode(server: ServerSocket, state: String): String {
    val expires = android.os.SystemClock.elapsedRealtime() + 5 * 60_000
    while (android.os.SystemClock.elapsedRealtime() < expires) {
        kotlin.coroutines.coroutineContext.ensureActive()
        val socket = try { server.accept() } catch (_: SocketTimeoutException) { continue }
        try {
            socket.use {
                it.soTimeout = 1000
                val input = it.getInputStream().buffered()
                val bytes = java.io.ByteArrayOutputStream()
                while (bytes.size() < 8192) {
                    val byte = input.read()
                    if (byte < 0 || byte == '\n'.code) break
                    bytes.write(byte)
                }
                val line = bytes.toString(Charsets.US_ASCII.name()).trimEnd()
                val parts = line.split(' ')
                val target = parts.getOrNull(1)
                val callback = target?.takeIf { it.startsWith("/cindro/google?") }
                    ?.let { Uri.parse("http://127.0.0.1$it") }
                val verified = parts.firstOrNull() == "GET" && callback?.getQueryParameter("state") == state
                val response = if (verified) "Cindro received the sign-in response. Return to the app."
                    else "This request did not match the active sign-in."
                val status = if (verified) "200 OK" else "400 Bad Request"
                it.getOutputStream().write(("HTTP/1.1 $status\r\nContent-Type: text/plain\r\nConnection: close\r\n" +
                    "Content-Length: ${response.length}\r\n\r\n$response").toByteArray(Charsets.US_ASCII))
                if (verified)
                    return callback?.getQueryParameter("code").orEmpty().ifEmpty { error("Google consent was declined.") }
            }
        } catch (_: SocketTimeoutException) {
            // A local connection that doesn't send a request cannot block consent.
        }
    }
    error("Google consent expired. Start sign-in again.")
}
