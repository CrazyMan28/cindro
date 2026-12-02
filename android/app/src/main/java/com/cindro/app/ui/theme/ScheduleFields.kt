package com.cindro.app.ui.theme

import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

@Composable
internal fun TimeField(label: String, value: String, onSelect: (String) -> Unit) {
    val context = LocalContext.current
    val local = remember(value) { runCatching { LocalTime.parse(value) }.getOrDefault(LocalTime.of(8, 0)) }
    val display = if (value.isBlank()) "Choose time" else formatScheduleTime(local)
    TextButton(onClick = {
        TimePickerDialog(context, { _, hour, minute ->
            onSelect(String.format(Locale.ROOT, "%02d:%02d", hour, minute))
        }, local.hour, local.minute, DateFormat.is24HourFormat(context)).show()
    }) { Text("$label · $display") }
}

@Composable
internal fun TimeZoneField(value: String, onSelect: (String) -> Unit) {
    val zones = remember {
        (ZoneId.getAvailableZoneIds() + "UTC")
            .filterNot { it.startsWith("SystemV/") }
            .sorted()
            .map { it to it.replace('_', ' ').replace("/", " / ") }
    }
    ChoiceField("Time zone", zones, value, searchable = true, onSelect = onSelect)
}

internal fun formatScheduleTime(time: LocalTime): String =
    DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(Locale.getDefault()).format(time)
