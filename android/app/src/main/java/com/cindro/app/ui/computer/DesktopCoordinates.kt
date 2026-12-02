package com.cindro.app.ui.computer

/** Map a touch through the letterbox into source-normalized desktop coordinates. */
internal fun desktopCoordinates(
    viewWidth: Float, viewHeight: Float, imageWidth: Float, imageHeight: Float,
    x: Float, y: Float,
): Pair<Float, Float>? {
    if (viewWidth <= 0f || viewHeight <= 0f || imageWidth <= 0f || imageHeight <= 0f) return null
    val scale = minOf(viewWidth / imageWidth, viewHeight / imageHeight)
    val width = imageWidth * scale
    val height = imageHeight * scale
    val left = (viewWidth - width) / 2f
    val top = (viewHeight - height) / 2f
    if (x < left || x > left + width || y < top || y > top + height) return null
    return ((x - left) / width) to ((y - top) / height)
}
