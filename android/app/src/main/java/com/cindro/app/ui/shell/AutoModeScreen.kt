package com.cindro.app.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.cindro.app.net.JarvisRepository
import com.cindro.app.ui.settings.SecurityPermissions
import com.cindro.app.ui.settings.SecuritySettingsController
import com.cindro.app.ui.theme.JarvisPalette

/** Compatibility route; the former read-only Auto page is now the unified security area. */
@Composable
fun AutoModeScreen(repo: JarvisRepository, onBack: () -> Unit, onNavigate: (String) -> Unit = {}) {
    val activity = LocalContext.current as? FragmentActivity
    val scope = rememberCoroutineScope()
    val controller = remember(repo) { SecuritySettingsController(repo, scope) }
    val generation by repo.policyGeneration.collectAsState()
    val connection by repo.connectionState.collectAsState()
    LaunchedEffect(generation, connection) { controller.refresh() }
    Column(Modifier.fillMaxSize().background(JarvisPalette.Background)) {
        PhoneHead("Security & Permissions")
        TextButton(onClick = onBack) { Text("Back") }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (activity != null) SecurityPermissions(controller, activity, onNavigate)
            else Text("Open Security & Permissions in the authenticated Cindro app.")
        }
    }
}
