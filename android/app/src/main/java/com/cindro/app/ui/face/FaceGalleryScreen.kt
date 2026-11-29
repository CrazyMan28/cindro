package com.cindro.app.ui.face

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.theme.JarvisTheme

private fun hex(c: androidx.compose.ui.graphics.Color): String = "#%06x".format(c.toArgb() and 0xFFFFFF)

/**
 * Debug face gallery: every body × every state, every personality (tap a face for a
 * random reaction), the bot palette and the notification large-icon variant. Reached from
 * [com.cindro.app.ui.PreviewActivity] with `--es screen faces`.
 */
@Composable
fun FaceGalleryScreen(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val spec = remember { FaceSpecLoader.spec(context) }
    var reduced by remember { mutableStateOf(FaceSpecLoader.reducedMotion(context)) }
    val palette = DesignTokens.botPalette.map(::hex)

    LazyColumn(
        modifier.fillMaxSize().background(DesignTokens.bg),
        contentPadding = PaddingValues(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        item {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Bot faces", style = MaterialTheme.typography.headlineSmall, color = DesignTokens.fg)
                    Text(
                        "${spec.bodies.size} bodies · ${spec.states.size} states · ${spec.personalities.size} personalities",
                        style = MaterialTheme.typography.bodySmall, color = DesignTokens.mut,
                    )
                }
                Text("Reduced motion", style = MaterialTheme.typography.labelMedium, color = DesignTokens.mut)
                Spacer(Modifier.width(8.dp))
                Switch(
                    checked = reduced, onCheckedChange = { reduced = it },
                    colors = SwitchDefaults.colors(checkedTrackColor = DesignTokens.fg, checkedThumbColor = DesignTokens.bg),
                )
            }
        }
        // Desktop/Android parity: the same faces at 64 dp and 128 dp on #000, to compare
        // side by side with the desktop gallery (both sample design/face-fixtures.json).
        listOf(64, 128).forEach { px ->
            item { SectionLabel("Parity ${px}dp — executive, every state") }
            item {
                FaceRow(spec.states) { s ->
                    GalleryCell(spec.label(s), s, width = (px + 12).dp) {
                        BotFace(state = s, size = px.dp, reducedMotion = reduced)
                    }
                }
            }
        }
        item { SectionLabel("Personalities — tap a face") }
        item {
            FaceRow(spec.personalities.keys.toList()) { p ->
                GalleryCell(spec.personalities.getValue(p).label, p) {
                    BotFace(personality = p, size = 64.dp, reducedMotion = reduced)
                }
            }
        }
        spec.bodies.keys.forEachIndexed { i, b ->
            item { SectionLabel(b) }
            item {
                val color = palette[i % palette.size]
                FaceRow(spec.states) { s ->
                    GalleryCell(spec.label(s), s) {
                        BotFace(body = b, color = color, state = s, size = 56.dp, reducedMotion = reduced)
                    }
                }
            }
        }
        item { SectionLabel("Palette") }
        item {
            FaceRow(palette) { c ->
                GalleryCell(c, null) { BotFace(color = c, size = 48.dp, reducedMotion = reduced) }
            }
        }
        item { SectionLabel("Small / still (no tricks below ${spec.timers.minLiveSizePx.toInt()}dp)") }
        item {
            FaceRow(listOf(18, 22, 28, 40)) { px ->
                GalleryCell("${px}dp", null) { BotFace(state = "working", size = px.dp, reducedMotion = reduced) }
            }
        }
        item { SectionLabel("Notification large icon") }
        item {
            FaceRow(listOf("blocked", "happy", "surprised", "offline")) { s ->
                val bmp = remember(s) { FaceBitmap.notificationIcon(context, s).asImageBitmap() }
                GalleryCell(spec.label(s), null) {
                    Image(bmp, contentDescription = s, modifier = Modifier.size(48.dp))
                }
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text.uppercase(),
        modifier = Modifier.padding(horizontal = 16.dp),
        color = DesignTokens.faint,
        fontSize = 11.sp,
        letterSpacing = 0.8.sp,
        style = MaterialTheme.typography.labelMedium,
    )
}

@Composable
private fun <T> FaceRow(items: List<T>, cell: @Composable (T) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        items(items) { cell(it) }
    }
}

@Composable
private fun GalleryCell(label: String, sub: String?, width: Dp = 76.dp, face: @Composable () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(width)) {
        face()
        Spacer(Modifier.height(6.dp))
        Text(label, color = DesignTokens.fg, fontSize = 11.sp, maxLines = 1)
        if (sub != null && sub != label) Text(sub, color = DesignTokens.faint, fontSize = 10.sp, maxLines = 1)
    }
}

// ---- @Previews --------------------------------------------------------------

@Preview(name = "Face gallery", backgroundColor = 0xFF000000, showBackground = true, heightDp = 1400)
@Composable
private fun FaceGalleryPreview() {
    JarvisTheme { FaceGalleryScreen() }
}

@Composable
private fun StatesStrip(body: String, color: String, size: Dp = 48.dp) {
    val spec = FaceSpecLoader.spec(LocalContext.current)
    Row(Modifier.background(DesignTokens.bg).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        spec.states.forEach { BotFace(body = body, color = color, state = it, size = size, reducedMotion = true) }
    }
}

@Preview(name = "Executive — all states", widthDp = 640, backgroundColor = 0xFF000000, showBackground = true)
@Composable
private fun ExecutiveStatesPreview() = StatesStrip(ExecutiveFace.BODY, ExecutiveFace.COLOR)

@Preview(name = "Cloud, orange — all states", widthDp = 640, backgroundColor = 0xFF000000, showBackground = true)
@Composable
private fun CloudStatesPreview() = StatesStrip("cloud", "#ff9f1c")

@Preview(name = "Star, blue — all states", widthDp = 640, backgroundColor = 0xFF000000, showBackground = true)
@Composable
private fun StarStatesPreview() = StatesStrip("star", "#3b82f6")

@Preview(name = "Executive face 132dp", backgroundColor = 0xFF000000, showBackground = true)
@Composable
private fun ExecutiveLargePreview() {
    BotFace(size = 132.dp, state = "working")
}
