package com.cindro.app.ui.pairing

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.cindro.app.R
import com.cindro.app.data.PairingStore
import com.cindro.app.ui.theme.JarvisPalette
import com.cindro.app.ui.theme.JarvisTheme

@Composable
fun PairScreen(viewModel: PairingViewModel, onPaired: () -> Unit) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val paired by viewModel.paired.collectAsStateWithLifecycle()
    var scanning by remember { mutableStateOf(false) }

    androidx.compose.runtime.LaunchedEffect(paired) { if (paired) onPaired() }

    if (scanning) {
        QrScanSheet(
            onResult = { value ->
                scanning = false
                viewModel.onQrScanned(value)
            },
            onPermissionDenied = { scanning = false },
            onCancel = { scanning = false },
        )
        return
    }

    PairScreenContent(
        state = state,
        onHostPortChange = viewModel::onHostPortChanged,
        onCodeChange = viewModel::onCodeChanged,
        onNameChange = viewModel::onDeviceNameChanged,
        onScanQr = { scanning = true },
        onConnect = viewModel::connect,
    )
}

@Composable
@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class)
private fun PairScreenContent(
    state: PairUiState,
    onHostPortChange: (String) -> Unit,
    onCodeChange: (String) -> Unit,
    onNameChange: (String) -> Unit,
    onScanQr: () -> Unit,
    onConnect: () -> Unit,
) {
    var manual by rememberSaveable { mutableStateOf(false) }
    var editName by rememberSaveable { mutableStateOf(false) }
    val connecting = state.status == PairStatus.CONNECTING
    Box(
        Modifier.fillMaxSize().safeDrawingPadding().imePadding().semantics { testTagsAsResourceId = true },
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 460.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            ReticleBadge(Icons.Filled.QrCodeScanner)
            Text(
                text = stringResource(R.string.pair_title),
                style = MaterialTheme.typography.headlineMedium,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
            )
            Text(
                text = stringResource(R.string.pair_subtitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            Button(
                onClick = onScanQr, enabled = !connecting, modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Filled.QrCodeScanner, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.pair_scan_qr))
            }
            TextButton(onClick = { manual = !manual }, enabled = !connecting) {
                Text(stringResource(if (manual) R.string.pair_hide_manual else R.string.pair_show_manual))
            }
            AnimatedVisibility(manual) {
                Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(stringResource(R.string.pair_manual_hint), style = MaterialTheme.typography.bodySmall)
                        OutlinedTextField(
                            value = state.hostPort, onValueChange = onHostPortChange, singleLine = true,
                            label = { Text(stringResource(R.string.pair_host_label)) },
                            isError = state.status == PairStatus.ERROR,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                            enabled = !connecting, modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = state.code, onValueChange = onCodeChange, singleLine = true,
                            label = { Text(stringResource(R.string.pair_code_label)) },
                            isError = state.status == PairStatus.ERROR,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            enabled = !connecting, modifier = Modifier.fillMaxWidth().testTag("pairing-code"),
                        )
                        TextButton(onClick = { editName = !editName }, enabled = !connecting) {
                            Text(stringResource(if (editName) R.string.pair_hide_name else R.string.pair_show_name))
                        }
                        if (editName) OutlinedTextField(
                            value = state.deviceName, onValueChange = onNameChange, singleLine = true,
                            label = { Text(stringResource(R.string.pair_name_label)) },
                            enabled = !connecting, modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedButton(
                            onClick = onConnect, enabled = state.canConnect, modifier = Modifier.fillMaxWidth(),
                        ) { Text(stringResource(R.string.pair_connect)) }
                    }
                }
            }
            AnimatedVisibility(visible = connecting || state.message != null) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (connecting) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    Text(
                        text = state.message ?: stringResource(R.string.pair_connecting),
                        style = MaterialTheme.typography.bodySmall,
                        color = when (state.status) {
                            PairStatus.ERROR -> MaterialTheme.colorScheme.error
                            PairStatus.PAIRED -> JarvisPalette.Success
                            else -> MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

@Composable
private fun ReticleBadge(icon: ImageVector = Icons.Filled.Link) {
    Surface(
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = Modifier.size(72.dp),
    ) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(34.dp),
            )
        }
    }
}

/** Full-bleed camera scanner overlay with a reticle frame and cancel control. */
@Composable
private fun QrScanSheet(
    onResult: (String) -> Unit,
    onPermissionDenied: () -> Unit,
    onCancel: () -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        QrScanner(
            modifier = Modifier.fillMaxSize(),
            onResult = onResult,
            onPermissionDenied = onPermissionDenied,
        )
        // Reticle frame
        Box(
            modifier = Modifier
                .align(Alignment.Center)
                .size(240.dp)
                .clip(RoundedCornerShape(20.dp)),
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = "Point at the Cindro pairing QR",
                color = JarvisPalette.TextPrimary,
                style = MaterialTheme.typography.titleMedium,
            )
            Spacer(Modifier.height(16.dp))
            OutlinedButton(onClick = onCancel) {
                Text(stringResource(R.string.pair_cancel))
            }
        }
    }
}

@Preview(showBackground = true, backgroundColor = 0xFF0A0E14)
@Composable
private fun PairScreenPreview() {
    JarvisTheme {
        Surface(color = JarvisPalette.Background) {
            PairScreenContent(
                state = PairUiState(
                    hostPort = PairingStore.DEFAULT_HOST_PORT,
                    code = "428913",
                    deviceName = "Pixel 9",
                ),
                onHostPortChange = {},
                onCodeChange = {},
                onNameChange = {},
                onScanQr = {},
                onConnect = {},
            )
        }
    }
}
