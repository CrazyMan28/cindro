package com.cindro.app.ui.design

import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathNode
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.util.concurrent.ConcurrentHashMap

/**
 * The prototype's line icons as Compose [ImageVector]s, built from the generated
 * [CindroIconPaths] (desktop/qml/Icons.js): a 24x24 viewport, stroke 1.7, round caps and
 * joins, no fill. The stroke is drawn black and recoloured by the `tint` of [CindroIcon]
 * (Icon applies a SrcIn tint). An unknown name falls back to "dot3", like desktop Icon.qml.
 *
 * Screens keep their Material icons for now; new design components use these.
 */
internal object CindroIcons {
    const val VIEWPORT = 24f
    const val STROKE = 1.7f

    private val cache = ConcurrentHashMap<String, ImageVector>()

    val names: Set<String> get() = CindroIconPaths.all.keys

    fun has(name: String): Boolean = name in CindroIconPaths.all

    /** The SVG path for [name], or the fallback icon's. */
    fun pathData(name: String): String =
        CindroIconPaths.all[name] ?: CindroIconPaths.all.getValue(CindroIconPaths.FALLBACK)

    /** Parsed path nodes for [name] (Compose's SVG path parser). */
    fun nodes(name: String): List<PathNode> = PathParser().parsePathString(pathData(name)).toNodes()

    /** The vector for [name]; built once per name and cached. */
    operator fun get(name: String): ImageVector {
        val key = if (has(name)) name else CindroIconPaths.FALLBACK
        return cache.getOrPut(key) { build(key) }
    }

    private fun build(name: String): ImageVector =
        ImageVector.Builder(
            name = "cindro.$name",
            defaultWidth = VIEWPORT.dp,
            defaultHeight = VIEWPORT.dp,
            viewportWidth = VIEWPORT,
            viewportHeight = VIEWPORT,
        ).addPath(
            pathData = nodes(name),
            fill = null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = STROKE,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ).build()
}

/** A Cindro line icon by name (see [CindroIconPaths] for the names). */
@Composable
internal fun CindroIcon(
    name: String,
    size: Dp = 18.dp,
    tint: Color = LocalContentColor.current,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    val vector = remember(name) { CindroIcons[name] }
    Icon(
        imageVector = vector,
        contentDescription = contentDescription,
        modifier = modifier.size(size),
        tint = tint,
    )
}
