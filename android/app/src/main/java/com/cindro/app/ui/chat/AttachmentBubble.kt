package com.cindro.app.ui.chat

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.cindro.app.JarvisApp
import com.cindro.app.protocol.Params
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val MAX_SCREENSHOT_BYTES = 6 * 1024 * 1024
private const val MAX_SCREENSHOT_DIMENSION = 4096
private const val MAX_SCREENSHOT_PIXELS = 8_388_608

@Composable
internal fun AttachmentBubble(item: ChatItem.Attachment) {
    val app = LocalContext.current.applicationContext as JarvisApp
    var attempt by remember(item.id) { mutableIntStateOf(0) }
    var media by remember(item.id) { mutableStateOf<Pair<String, ImageBitmap>?>(null) }
    var failed by remember(item.id) { mutableStateOf(false) }
    var open by remember(item.id) { mutableStateOf(false) }
    LaunchedEffect(item.id, item.sessionId, attempt) {
        failed = false
        try {
            val result = app.repository.rpc("attachment.get", Params.of("file_id" to item.fileId, "session_id" to item.sessionId))
            val value = result.get("b64")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
            require(result.get("mime")?.asString == "image/png" && !value.isNullOrEmpty())
            media = value to withContext(Dispatchers.Default) { decodeScreenshot(value) }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    Surface(
        Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(item.title, style = MaterialTheme.typography.titleSmall)
            val image = media
            when {
                image != null -> {
                    Image(
                        image.second, item.title,
                        Modifier.fillMaxWidth().heightIn(max = 330.dp).clip(RoundedCornerShape(10.dp))
                            .clickable(onClickLabel = "Open screenshot") { open = true },
                        contentScale = ContentScale.Fit,
                    )
                    if (open) ImageViewerDialog(b64 = image.first, onDismiss = { open = false })
                }
                failed -> {
                    Text("This screenshot could not be loaded.", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { attempt++ }) { Text("Retry") }
                }
                else -> {
                    Text("Loading screenshot…", style = MaterialTheme.typography.bodySmall)
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                }
            }
        }
    }
}

private fun decodeScreenshot(encoded: String): ImageBitmap {
    require(encoded.length <= (MAX_SCREENSHOT_BYTES / 3 + 1) * 4)
    val raw = Base64.decode(encoded, Base64.DEFAULT)
    require(raw.size <= MAX_SCREENSHOT_BYTES)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
    require(bounds.outMimeType == "image/png" &&
        bounds.outWidth in 1..MAX_SCREENSHOT_DIMENSION && bounds.outHeight in 1..MAX_SCREENSHOT_DIMENSION &&
        bounds.outWidth * bounds.outHeight <= MAX_SCREENSHOT_PIXELS)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1600) sample *= 2
    return requireNotNull(BitmapFactory.decodeByteArray(
        raw, 0, raw.size, BitmapFactory.Options().apply { inSampleSize = sample },
    )).asImageBitmap()
}
