package com.cindro.app.ui.computer

import org.junit.Assert.*
import org.junit.Test

class DesktopCoordinatesTest {
    @Test fun letterboxBarsCannotClickDesktop() {
        assertNull(desktopCoordinates(1000f, 1000f, 1600f, 800f, 500f, 100f))
        assertNull(desktopCoordinates(1000f, 1000f, 1600f, 800f, 500f, 900f))
        val topLeft = desktopCoordinates(1000f, 1000f, 1600f, 800f, 0f, 250f)!!
        assertEquals(0f, topLeft.first, 0.0001f)
        assertEquals(0f, topLeft.second, 0.0001f)
        val center = desktopCoordinates(1000f, 1000f, 1600f, 800f, 500f, 500f)!!
        assertEquals(0.5f, center.first, 0.0001f)
        assertEquals(0.5f, center.second, 0.0001f)
    }
    @Test fun portraitImageMapsHorizontalBarsAndRejectsMissingDimensions() {
        assertNull(desktopCoordinates(1000f, 500f, 500f, 1000f, 100f, 250f))
        assertNull(desktopCoordinates(1000f, 500f, 0f, 0f, 500f, 250f))
        val bottomRight = desktopCoordinates(1000f, 500f, 500f, 1000f, 625f, 500f)!!
        assertEquals(1f, bottomRight.first, 0.0001f)
        assertEquals(1f, bottomRight.second, 0.0001f)
    }
}
