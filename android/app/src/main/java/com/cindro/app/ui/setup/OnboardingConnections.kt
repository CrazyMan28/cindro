package com.cindro.app.ui.setup

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material3.Button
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
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.ChoiceCheckbox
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

private val googleServices = mapOf("calendar" to "Google Calendar", "gmail" to "Gmail", "drive" to "Google Drive")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ConnectAccountsScreen(repo: JarvisRepository, activity: FragmentActivity, onBack: () -> Unit) {
    Scaffold(
        containerColor = JarvisPalette.Background,
        topBar = {
            TopAppBar(
                title = { Text("Connect accounts") },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = JarvisPalette.Background),
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp)) {
            OnboardingConnections(repo, activity, enabled = true)
        }
    }
}

@Composable
internal fun OnboardingConnections(
    repo: JarvisRepository,
    activity: FragmentActivity,
    enabled: Boolean,
    card: JsonObject? = null,
) {
    val context = LocalContext.current
    val browser = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val requested = card?.get("service")?.asString.orEmpty()
    val botId = card?.get("bot_id")?.asString.orEmpty()
    val purpose = card?.get("purpose")?.asString.orEmpty()
    var botName by remember(botId) { mutableStateOf("") }
    var connections by remember { mutableStateOf(emptyList<JsonObject>()) }
    var grants by remember { mutableStateOf(JsonObject()) }
    var botNames by remember { mutableStateOf(emptyMap<String, String>()) }
    var accessOpen by remember { mutableStateOf(false) }
    var services by remember(requested) { mutableStateOf(setOf(requested.takeIf { it in googleServices } ?: "calendar")) }
    var googleConfigured by remember { mutableStateOf<Boolean?>(null) }
    var googleAdvanced by remember { mutableStateOf(false) }
    var oauthId by remember { mutableStateOf("") }
    var oauthSecret by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var appConfigOpen by remember { mutableStateOf(false) }
    var appId by remember { mutableStateOf("") }
    var installations by remember { mutableStateOf("") }
    var repos by remember { mutableStateOf("") }
    var privateKeyUri by remember { mutableStateOf<Uri?>(null) }
    val keyPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { privateKeyUri = it }

    suspend fun refresh() {
        val response = repo.rpc("connector.list")
        connections = response.getAsJsonArray("connections")?.filter { it.isJsonObject }?.map { it.asJsonObject }.orEmpty()
        googleConfigured = response.get("google_oauth_configured")?.takeIf { it.isJsonPrimitive }?.asBoolean
        grants = response.get("grants")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
        if (botId.isNotBlank() || grants.size() > 0) {
            botNames = repo.listBots(false).associate { it.id to it.name }
            botName = botNames[botId].orEmpty()
        }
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

    val google = connections.firstOrNull { it.get("provider")?.asString == "google" }
    val github = connections.firstOrNull { it.get("provider")?.asString == "github" }
    val connectedServices = google?.takeIf { it.get("status")?.asString == "connected" }
        ?.getAsJsonArray("scopes")?.mapNotNull { it.takeIf { scope -> scope.isJsonPrimitive }?.asString }.orEmpty()
    val contextualServices = if (requested in googleServices) googleServices.filterKeys { it == requested } else googleServices
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      if (botName.isNotBlank()) Text("Requested for $botName", style = MaterialTheme.typography.labelLarge)
      if (purpose.isNotBlank()) Text(purpose, style = MaterialTheme.typography.bodyMedium, color = JarvisPalette.TextSecondary)
      if (requested.isEmpty() || requested in googleServices) ConnectionPanel("Google", "G", Color(0xff4285f4), google) {
        Text("Choose the services Cindro can use. Google will show you what to approve.", style = MaterialTheme.typography.bodySmall)
        for ((id, title) in contextualServices) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                ChoiceCheckbox(title, checked = id in services, enabled = enabled && !busy && requested.isEmpty()) { checked ->
                    services = if (checked) services + id else services - id
                }
                Column(Modifier.weight(1f)) {
                    Text(title, color = JarvisPalette.TextPrimary)
                    Text(if (id == "calendar") "View events and make approved changes" else "Read only",
                        color = JarvisPalette.TextSecondary, style = MaterialTheme.typography.bodySmall)
                }
                if (id in connectedServices) Text("Connected", color = JarvisPalette.Success, style = MaterialTheme.typography.labelSmall)
            }
        }
        if (googleConfigured == false) {
            TextButton(onClick = { googleAdvanced = !googleAdvanced }) {
                Text(if (googleAdvanced) "Hide Google app setup" else "Set up Google sign-in")
            }
            if (googleAdvanced) {
                Text("Enter the credentials for your Google desktop app to enable consent.", style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(oauthId, { oauthId = it }, label = { Text("Google app client ID") },
                    singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(oauthSecret, { oauthSecret = it }, label = { Text("Google app client secret") },
                    singleLine = true, modifier = Modifier.fillMaxWidth(), visualTransformation = PasswordVisualTransformation())
            }
        }
        Button(enabled = enabled && !busy && services.isNotEmpty() &&
            (googleConfigured != false || (oauthId.isNotBlank() && googleAdvanced)), onClick = {
            configure {
                if (Biometric.authenticate(activity, "Connect Google", "Open Google’s service consent screen")) {
                    val appId = oauthId.trim().takeIf { googleConfigured == false && googleAdvanced }.orEmpty()
                    val secret = oauthSecret.trim().takeIf { appId.isNotEmpty() }.orEmpty()
                    oauthId = ""
                    oauthSecret = ""
                    connectGoogle(repo, services + connectedServices, appId, secret) { browser.openUri(it) }
                    message = "Google connected."
                    googleAdvanced = false
                }
            }
        }) { Text(if (connectedServices.isEmpty()) "Continue to Google" else "Review Google access") }
        if (requested.isEmpty() && google?.get("status")?.asString == "connected") {
            TextButton(enabled = enabled && !busy, onClick = {
                configure {
                    if (Biometric.authenticate(activity, "Disconnect Google", "Confirm that Cindro should lose access to this account")) {
                        repo.rpc("connector.revoke", JsonObject().apply { addProperty("id", "google") })
                        message = "Google disconnected."
                    }
                }
            }) { Text("Disconnect Google") }
        }
      }
      if (requested == "canvas") ConnectionPanel("Canvas", "C", Color(0xffa53336),
          connections.firstOrNull { it.get("provider")?.asString == "canvas" }) {
          Text("Use the connector settings on your computer to connect a Canvas account.", style = MaterialTheme.typography.bodyMedium)
      }
      if (requested.isEmpty() || requested == "github") ConnectionPanel("GitHub", "GH", Color(0xff7b71c0), github) {
        Text("Choose the repositories available to your bots through a GitHub App.", style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { appConfigOpen = !appConfigOpen }) {
            Text(if (appConfigOpen) "Hide GitHub App settings" else "Set up GitHub App")
        }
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
        if (requested.isEmpty() && github?.get("status")?.asString == "connected") {
            TextButton(enabled = enabled && !busy, onClick = {
                configure {
                    if (Biometric.authenticate(activity, "Disconnect GitHub", "Confirm that Cindro should lose access to this account")) {
                        repo.rpc("connector.revoke", JsonObject().apply { addProperty("id", "github") })
                        message = "GitHub disconnected."
                    }
                }
            }) { Text("Disconnect GitHub") }
        }
      }
      if (requested.isEmpty()) {
          TextButton(onClick = { accessOpen = !accessOpen }) {
              Text(if (accessOpen) "Hide bot account access" else "Manage bot account access")
          }
          if (accessOpen) {
              if (grants.size() == 0) Text("No bots have account access.", style = MaterialTheme.typography.bodySmall)
              grants.entrySet().sortedBy { botNames[it.key] }.forEach { (id, access) ->
                  val title = if (id == "*") "All bots" else botNames[id] ?: "Unavailable bot"
                  Text(title, style = MaterialTheme.typography.titleSmall)
                  access.takeIf { it.isJsonArray }?.asJsonArray?.forEach { value ->
                      val capability = value.takeIf { it.isJsonPrimitive }?.asString ?: return@forEach
                      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                          Text(connectorAccessTitle(capability), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                          TextButton(enabled = enabled && !busy, onClick = {
                              configure {
                                  if (Biometric.authenticate(activity, "Remove account access", "Confirm this access change for $title.")) {
                                      repo.rpc("connector.ungrant", JsonObject().apply {
                                          addProperty("bot", id)
                                          addProperty("scope", capability)
                                      })
                                      message = "Access removed."
                                  }
                              }
                          }) { Text("Remove access") }
                      }
                  }
              }
          }
      }
      if (busy) Text("Waiting for account confirmation…", color = JarvisPalette.TextSecondary)
      if (message.isNotEmpty()) Text(message, color = JarvisPalette.TextSecondary)
    }
}

@Composable
private fun ConnectionPanel(
    title: String,
    monogram: String,
    brand: Color,
    connection: JsonObject?,
    content: @Composable () -> Unit,
) {
    val account = connection?.get("account")?.asString.orEmpty()
    val state = connection?.get("status")?.asString
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Surface(shape = RoundedCornerShape(10.dp), color = brand.copy(alpha = 0.2f)) {
                    Box(Modifier.size(42.dp), contentAlignment = Alignment.Center) {
                        Text(monogram, color = MaterialTheme.colorScheme.onSurface, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium)
                    if (account.isNotBlank() && state == "connected") Text(account, style = MaterialTheme.typography.bodySmall)
                }
                Text(when (state) {
                    "connected" -> "Connected"
                    "error" -> "Needs attention"
                    else -> "Disconnected"
                }, color = if (state == "connected") JarvisPalette.Success else JarvisPalette.TextSecondary,
                    style = MaterialTheme.typography.labelSmall)
            }
            content()
        }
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
private suspend fun connectGoogle(
    repo: JarvisRepository, services: Set<String>, clientId: String, clientSecret: String, open: (String) -> Unit,
) {
    ServerSocket().use { server ->
        withContext(Dispatchers.IO) {
            server.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
            server.soTimeout = 1000
        }
        val begin = repo.rpc("connector.google.oauth.begin", JsonObject().apply {
            add("services", JsonArray().apply { services.forEach { add(it) } })
            if (clientId.isNotEmpty()) {
                addProperty("client_id", clientId)
                addProperty("client_secret", clientSecret)
            }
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
