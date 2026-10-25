package com.fluxa.connector.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Shapes
import androidx.compose.ui.unit.dp

val FluxaShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(24.dp),
    extraLarge = RoundedCornerShape(32.dp)
)

// Specific Component Shapes (Apple Squircle Aesthetics)
val BadgeShape = RoundedCornerShape(8.dp)
val PillShape = RoundedCornerShape(50.dp)
val CardShape = RoundedCornerShape(20.dp)
val LargeCardShape = RoundedCornerShape(24.dp)
val ModalSheetShape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)
val ButtonShape = RoundedCornerShape(14.dp)
val InputShape = RoundedCornerShape(14.dp)
