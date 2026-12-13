package com.cindro.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.cindro.app.ui.design.CindroButton
import com.cindro.app.ui.design.CindroButtonVariant
import com.cindro.app.ui.design.DesignTokens
import com.cindro.app.ui.design.cindroColors
import com.cindro.app.ui.design.needGlow
import com.cindro.app.ui.design.toTextStyle

/**
 * The ask_user question card (a talker's or a job worker's): the question, one button per
 * option and a box for the user's own words. Tapping an option or sending text calls
 * [onAnswer] once; the daemon routes the answer back to whoever asked. It is a plain
 * question, never an approval: no fingerprint, and typed text is just an answer.
 */
@Composable
internal fun ChatQuestionCard(
    question: ChatQuestion,
    enabled: Boolean,
    onAnswer: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = cindroColors()
    val shape = RoundedCornerShape(DesignTokens.radiusModal.dp)
    var typed by remember(question.id) { mutableStateOf("") }
    var spent by remember(question.id) { mutableStateOf(false) }
    fun answer(text: String) {
        val a = text.trim()
        if (a.isEmpty() || spent || !enabled) return
        spent = true
        onAnswer(a)
    }
    Column(
        modifier
            .fillMaxWidth()
            .needGlow(radius = DesignTokens.radiusModal.dp)
            .background(c.s1, shape)
            .border(1.dp, c.amber.copy(alpha = DesignTokens.tintBorder), shape)
            .padding(16.dp)
            .semantics { contentDescription = "Question from Cindro" },
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        forJobLabel(question.title)?.let {
            Text(it, color = c.mut, style = DesignTokens.typeSmall.toTextStyle(), maxLines = 1,
                overflow = TextOverflow.Ellipsis)
        }
        Text(question.question, color = c.fg, style = DesignTokens.typeBody.toTextStyle())
        question.options.forEach { option ->
            CindroButton(option, onClick = { answer(option) }, small = true, enabled = enabled && !spent, fillWidth = true)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = typed,
                onValueChange = { typed = it.take(2000) },
                modifier = Modifier.weight(1f),
                placeholder = { Text(if (question.options.isEmpty()) "Your answer" else "Or type your own") },
                enabled = enabled && !spent,
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { answer(typed) }),
            )
            CindroButton(
                "Send", onClick = { answer(typed) }, variant = CindroButtonVariant.Pri, small = true,
                enabled = enabled && !spent && typed.isNotBlank(),
            )
        }
    }
}
