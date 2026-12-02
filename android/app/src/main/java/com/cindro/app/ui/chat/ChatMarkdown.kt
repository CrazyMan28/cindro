package com.cindro.app.ui.chat

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.compose.AsyncImagePainter
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableHead
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text as MarkdownText
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.Parser

private val chatMarkdownParser = Parser.builder().extensions(listOf(TablesExtension.create())).build()
private const val MARKDOWN_LIMIT = 12_000
private const val MAX_NESTING = 16

internal fun safeMarkdownUrl(value: String): String? {
    if (value.length > 2_048 || value.any { it.isISOControl() }) return null
    val uri = Uri.parse(value)
    return value.takeIf { (uri.scheme == "https" || uri.scheme == "http") && !uri.host.isNullOrBlank() && uri.userInfo == null }
}

@Composable
internal fun ChatMarkdown(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    color: Color = MaterialTheme.colorScheme.onSurface,
) {
    val document = remember(text) { chatMarkdownParser.parse(text.take(MARKDOWN_LIMIT)) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        document.children().forEach { Block(it, style, color) }
    }
}

@Composable
private fun Block(node: Node, style: TextStyle, color: Color, depth: Int = 0) {
    if (depth >= MAX_NESTING) return
    val palette = MaterialTheme.colorScheme
    val codeSurface = palette.surfaceContainerHighest
    val links = palette.tertiary
    val nested: @Composable (Node) -> Unit = { Block(it, style, color, depth + 1) }
    when (node) {
        is Paragraph -> {
            val parts = node.children().toList()
            var start = 0
            for (index in parts.indices) {
                val image = parts[index] as? Image ?: continue
                if (index > start) Text(inline(parts.subList(start, index), links, codeSurface), style = style, color = color)
                MarkdownImage(image)
                start = index + 1
            }
            if (start < parts.size) Text(inline(parts.subList(start, parts.size), links, codeSurface), style = style, color = color)
        }
        is Heading -> Text(
            inline(node.children().toList(), links, codeSurface),
            style = style.copy(fontSize = when (node.level) { 1 -> 24.sp; 2 -> 20.sp; else -> 17.sp },
                fontWeight = FontWeight.SemiBold),
            color = color,
        )
        is BlockQuote -> Column(
            Modifier.fillMaxWidth().background(palette.surfaceContainerHigh, RoundedCornerShape(8.dp))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) { node.children().forEach { nested(it) } }
        is BulletList, is OrderedList -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val first = (node as? OrderedList)?.markerStartNumber ?: 1
            node.children().forEachIndexed { index, item ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(if (node is BulletList) "•" else "${first + index}.", style = style, color = color)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        item.children().forEach { nested(it) }
                    }
                }
            }
        }
        is FencedCodeBlock -> CodeBlock(node.literal, node.info)
        is IndentedCodeBlock -> CodeBlock(node.literal, "")
        is TableBlock -> MarkdownTable(node, style)
        is HtmlBlock -> Text(node.literal.trimEnd(), style = style, color = color)
        is ThematicBreak -> androidx.compose.material3.HorizontalDivider()
        else -> node.children().forEach { nested(it) }
    }
}

@Composable
private fun CodeBlock(content: String, language: String) {
    val palette = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().background(palette.surfaceContainerHighest, RoundedCornerShape(8.dp)).padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (language.isNotBlank()) Text(language.take(40), style = MaterialTheme.typography.labelSmall, color = palette.onSurfaceVariant)
        Text(
            content.trimEnd(), Modifier.horizontalScroll(rememberScrollState()),
            fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.bodySmall,
            color = palette.onSurface,
        )
    }
}

@Composable
private fun MarkdownTable(node: TableBlock, style: TextStyle) {
    val palette = MaterialTheme.colorScheme
    val rows = node.children().flatMap { group -> group.children().map { row -> (group is TableHead) to row } }
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        rows.forEach { (header, row) ->
            Row {
                row.children().forEach { cell ->
                    Box(
                        Modifier.widthIn(min = 96.dp, max = 144.dp)
                            .background(if (header) palette.surfaceContainerHighest else palette.surfaceContainer)
                            .border(0.5.dp, palette.outlineVariant)
                            .padding(8.dp),
                    ) {
                        Text(
                            inline(cell.children().toList(), palette.tertiary, palette.surfaceContainerHighest),
                            modifier = Modifier.fillMaxWidth(),
                            style = style,
                            fontWeight = if (header) FontWeight.SemiBold else null,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MarkdownImage(image: Image) {
    val url = safeMarkdownUrl(image.destination)?.takeIf { it.startsWith("https://") }
    val label = inline(image.children().toList(), Color.Unspecified, Color.Unspecified, allowLinks = false)
        .text.ifBlank { "Image" }
    var load by remember(url) { mutableStateOf(false) }
    var failed by remember(url) { mutableStateOf(false) }
    var loading by remember(url) { mutableStateOf(false) }
    // Remote media loads only when requested. A message opening does not contact a third party.
    if (url == null) {
        Text(label, style = MaterialTheme.typography.bodySmall)
    } else if (!load || failed) {
        TextButton(onClick = { failed = false; load = true }) {
            Text(if (failed) "Retry image · $label" else "Load image · $label")
        }
    } else {
        if (loading) Text("Loading image…", style = MaterialTheme.typography.bodySmall)
        AsyncImage(
            model = url, contentDescription = label, contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxWidth().heightIn(max = 280.dp),
            onState = { state ->
                failed = state is AsyncImagePainter.State.Error
                loading = state is AsyncImagePainter.State.Loading
            },
        )
    }
}

private fun Node.children(): Sequence<Node> = generateSequence(firstChild) { it.next }

private fun inline(nodes: List<Node>, linkColor: Color, codeBackground: Color, allowLinks: Boolean = true): AnnotatedString =
    buildAnnotatedString { nodes.forEach { appendInline(it, linkColor, codeBackground, allowLinks, 0) } }

private fun AnnotatedString.Builder.appendInline(
    node: Node,
    linkColor: Color,
    codeBackground: Color,
    allowLinks: Boolean,
    depth: Int,
) {
    if (depth >= MAX_NESTING) return
    fun children(links: Boolean = allowLinks) = node.children().forEach {
        appendInline(it, linkColor, codeBackground, links, depth + 1)
    }
    when (node) {
        is MarkdownText -> append(node.literal)
        is Code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = codeBackground)) { append(node.literal) }
        is Emphasis -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { children() }
        is StrongEmphasis -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { children() }
        is Link -> {
            val url = safeMarkdownUrl(node.destination)
            if (allowLinks && url != null) {
                val styles = TextLinkStyles(style = SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline))
                withLink(LinkAnnotation.Url(url, styles)) { children(false) }
            } else children(false)
        }
        is HtmlInline -> append(node.literal)
        is SoftLineBreak -> append(' ')
        is HardLineBreak -> append('\n')
        else -> children()
    }
}
