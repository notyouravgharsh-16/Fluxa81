package com.fluxa.connector.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.fluxa.connector.ui.theme.CardShape
import com.fluxa.connector.ui.theme.GlassBorder
import com.fluxa.connector.ui.theme.SurfaceGlass

@Composable
fun FluxaGlassCard(
    modifier: Modifier = Modifier,
    shape: Shape = CardShape,
    borderWidth: Dp = 1.dp,
    borderColor: Color = GlassBorder,
    backgroundColor: Color = SurfaceGlass,
    elevation: Dp = 0.dp,
    content: @Composable BoxScope.() -> Unit
) {
    Box(
        modifier = modifier
            .shadow(elevation, shape, clip = false)
            .clip(shape)
            .background(backgroundColor)
            .border(borderWidth, borderColor, shape)
    ) {
        content()
    }
}

@Composable
fun FluxaGlassHighlightCard(
    modifier: Modifier = Modifier,
    shape: Shape = CardShape,
    borderBrush: Brush = Brush.linearGradient(
        colors = listOf(
            Color(0x4D06B6D4), // 30% cyan highlight
            Color(0x1A8B5CF6)  // 10% violet
        )
    ),
    backgroundColor: Color = Color(0xCC0E1424),
    content: @Composable BoxScope.() -> Unit
) {
    Box(
        modifier = modifier
            .clip(shape)
            .background(backgroundColor)
            .border(1.dp, borderBrush, shape)
    ) {
        content()
    }
}
