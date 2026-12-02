package com.cindro.app.ui.face

import android.graphics.Color as AndroidColor
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal data class ColorChoice(val name: String, val value: String)

private val palettes = linkedMapOf(
    "Daybreak" to listOf(
        ColorChoice("Pearl", "#f4f4f5"), ColorChoice("Sky", "#8ab4f8"), ColorChoice("Iris", "#c7a3ff"),
        ColorChoice("Rose", "#fb7185"), ColorChoice("Honey", "#fbbf24"), ColorChoice("Mint", "#74d7ad"),
    ),
    "Garden" to listOf(
        ColorChoice("Fern", "#75b280"), ColorChoice("Teal", "#2dd4bf"), ColorChoice("Sage", "#a3b68a"),
        ColorChoice("Peach", "#f4a382"), ColorChoice("Orchid", "#cf83bc"), ColorChoice("Lemon", "#f5df85"),
    ),
    "After hours" to listOf(
        ColorChoice("Silver", "#aab5c8"), ColorChoice("Denim", "#6486de"), ColorChoice("Lilac", "#a88bed"),
        ColorChoice("Plum", "#dd77ad"), ColorChoice("Copper", "#c0763a"), ColorChoice("Jade", "#48bda9"),
    ),
)
private val rgbPattern = Regex("^#[0-9a-fA-F]{6}$")

internal fun parseSwatch(value: String, fallback: Color = Color.White): Color =
    value.takeIf(rgbPattern::matches)?.let { Color(AndroidColor.parseColor(it)) } ?: fallback

internal fun Color.rgbHex(): String = "#" + (toArgb() and 0x00ffffff).toString(16).padStart(6, '0')

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BotAppearancePicker(
    body: String,
    color: String,
    personality: String,
    onChange: (String, String) -> Unit,
    modifier: Modifier = Modifier,
    name: String? = null,
    personalityEnabled: Boolean = true,
) {
    val context = LocalContext.current
    val spec = remember(context) { FaceSpecLoader.spec(context) }
    var expression by remember { mutableStateOf(FaceStates.IDLE) }
    val bodyId = spec.resolveBody(body)
    val personalityId = spec.resolvePersonality(personality)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(
            Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
        ) {
            Row(
                Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BotFace(body = bodyId, color = color, personality = personalityId, state = expression, size = 94.dp, name = name)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(name?.takeIf(String::isNotBlank) ?: "Live preview", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Try an expression",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(FaceStates.IDLE, FaceStates.THINKING, FaceStates.HAPPY).forEach { state ->
                            FilterChip(
                                selected = expression == state,
                                onClick = { expression = state },
                                label = { Text(spec.label(state)) },
                            )
                        }
                    }
                }
            }
        }

        Text("Shape", style = MaterialTheme.typography.titleSmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            spec.bodies.keys.forEach { candidate ->
                val label = candidate.replaceFirstChar(Char::titlecase)
                val shape = RoundedCornerShape(12.dp)
                Column(
                    Modifier.clip(shape)
                        .background(if (bodyId == candidate) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface)
                        .border(1.dp, if (bodyId == candidate) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, shape)
                        .selectable(bodyId == candidate, role = Role.RadioButton) { onChange("body", candidate) }
                        .padding(horizontal = 8.dp, vertical = 5.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    BotFace(body = candidate, color = color, size = 38.dp, still = true)
                    Text(label, style = MaterialTheme.typography.labelSmall)
                }
            }
        }

        ColorChoices("Color", color, { onChange("colour", it) })
        if (personalityEnabled) {
            Text("Personality", style = MaterialTheme.typography.titleSmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                spec.personalities.forEach { (id, style) ->
                    FilterChip(
                        selected = personalityId == id,
                        onClick = { onChange("personality", id) },
                        label = { Text(style.label) },
                    )
                }
            }
            if (personality.isNotBlank() && personality !in spec.personalities) {
                Text(
                    personality,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ColorChoices(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    allowDefault: Boolean = false,
) {
    var palette by remember { mutableStateOf(palettes.keys.first()) }
    var custom by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.titleSmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            palettes.keys.forEach { name ->
                FilterChip(selected = palette == name, onClick = { palette = name }, label = { Text(name) })
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            palettes.getValue(palette).forEach { choice ->
                val selected = value.equals(choice.value, ignoreCase = true)
                Box(
                    Modifier.size(48.dp).clip(CircleShape)
                        .selectable(selected, role = Role.RadioButton) { onChange(choice.value) }
                        .semantics { contentDescription = choice.name },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier.size(36.dp).background(parseSwatch(choice.value), CircleShape)
                            .border(if (selected) 3.dp else 1.dp, MaterialTheme.colorScheme.onSurface, CircleShape),
                    )
                    if (selected) Text("✓", color = Color.Black, fontSize = 15.sp)
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { custom = true }) { Text("Pick a custom color") }
            if (allowDefault) TextButton(onClick = { onChange("") }) { Text("Use default") }
        }
    }
    if (custom) ColorPickerDialog(value, onDismiss = { custom = false }, onApply = {
        onChange(it)
        custom = false
    })
}

@Composable
private fun ColorPickerDialog(value: String, onDismiss: () -> Unit, onApply: (String) -> Unit) {
    val initial = remember(value) { FloatArray(3).also { AndroidColor.colorToHSV(parseSwatch(value).toArgb(), it) } }
    var hue by remember(value) { mutableStateOf(initial[0]) }
    var saturation by remember(value) { mutableStateOf(initial[1]) }
    var brightness by remember(value) { mutableStateOf(initial[2]) }
    var advanced by remember { mutableStateOf(false) }
    var hex by remember(value) { mutableStateOf(value) }
    val tint = Color.hsv(hue, saturation, brightness)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Custom color") },
        text = {
            Column(Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface(Modifier.fillMaxWidth().height(28.dp), shape = RoundedCornerShape(8.dp), color = tint) {}
                ColorPlane(hue, saturation, brightness) { sat, bright ->
                    saturation = sat
                    brightness = bright
                    hex = Color.hsv(hue, sat, bright).rgbHex()
                }
                Text("Hue", style = MaterialTheme.typography.labelMedium)
                Slider(
                    value = hue, onValueChange = {
                        hue = it
                        hex = Color.hsv(it, saturation, brightness).rgbHex()
                    }, valueRange = 0f..359.99f,
                )
                Text("Saturation", style = MaterialTheme.typography.labelMedium)
                Slider(value = saturation, onValueChange = {
                    saturation = it
                    hex = Color.hsv(hue, it, brightness).rgbHex()
                })
                Text("Brightness", style = MaterialTheme.typography.labelMedium)
                Slider(value = brightness, onValueChange = {
                    brightness = it
                    hex = Color.hsv(hue, saturation, it).rgbHex()
                })
                TextButton(onClick = { advanced = !advanced }) { Text(if (advanced) "Hide advanced" else "Advanced") }
                if (advanced) OutlinedTextField(
                    value = hex,
                    onValueChange = {
                        hex = it.take(7)
                        if (rgbPattern.matches(hex)) {
                            val hsv = FloatArray(3)
                            AndroidColor.colorToHSV(parseSwatch(hex).toArgb(), hsv)
                            hue = hsv[0]
                            saturation = hsv[1]
                            brightness = hsv[2]
                        }
                    },
                    label = { Text("Hex color") }, singleLine = true, isError = !rgbPattern.matches(hex),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onApply(tint.rgbHex()) }, enabled = !advanced || rgbPattern.matches(hex)) { Text("Use color") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun ColorPlane(hue: Float, saturation: Float, brightness: Float, onChange: (Float, Float) -> Unit) {
    val update by rememberUpdatedState(onChange)
    Canvas(
        Modifier.fillMaxWidth().height(112.dp).clip(RoundedCornerShape(8.dp)).pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown()
                var point = down
                while (point.pressed) {
                    val x = (point.position.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f)
                    val y = (point.position.y / size.height.coerceAtLeast(1)).coerceIn(0f, 1f)
                    update(x, 1f - y)
                    point.consume()
                    point = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                }
            }
        },
    ) {
        drawRect(Brush.horizontalGradient(listOf(Color.White, Color.hsv(hue, 1f, 1f))))
        drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)))
        val center = Offset(size.width * saturation, size.height * (1f - brightness))
        drawCircle(Color.Black, 7.dp.toPx(), center, style = Stroke(3.dp.toPx()))
        drawCircle(Color.White, 7.dp.toPx(), center, style = Stroke(1.5.dp.toPx()))
    }
}
