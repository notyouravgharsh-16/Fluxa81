package com.fluxa.connector.ui.theme

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

// Obsidian & Slate Deep Dark Backgrounds
val ObsidianBg = Color(0xFF06080D)
val SurfaceDark = Color(0xFF0D121F)
val SurfaceVariantDark = Color(0xFF141C2E)
val SurfaceGlass = Color(0xB311192A) // 70% opacity for glassmorphism
val SurfaceCard = Color(0xFF131A29)

// Borders & Dividers
val GlassBorder = Color(0x26FFFFFF) // 15% white
val GlassBorderHighlight = Color(0x3306B6D4) // 20% cyan
val DividerDark = Color(0x1A94A3B8) // 10% slate

// FLUXA Brand Accents (Restrained, Apple-inspired)
val FluxaCyan = Color(0xFF06B6D4)
val FluxaCyanLight = Color(0xFF22D3EE)
val FluxaCyanDark = Color(0xFF0891B2)
val FluxaCyanGlow = Color(0x2606B6D4) // 15% glow

val FluxaViolet = Color(0xFF8B5CF6)
val FluxaVioletLight = Color(0xFFA78BFA)
val FluxaVioletDark = Color(0xFF7C3AED)
val FluxaVioletGlow = Color(0x268B5CF6)

// Semantic State Indicators
val StatusOnline = Color(0xFF10B981) // Emerald
val StatusOnlineGlow = Color(0x3310B981)
val StatusWarning = Color(0xFFF59E0B) // Amber
val StatusWarningGlow = Color(0x33F59E0B)
val StatusError = Color(0xFFF43F5E) // Rose
val StatusErrorGlow = Color(0x33F43F5E)
val StatusOffline = Color(0xFF64748B) // Slate

// Typography
val TextPrimary = Color(0xFFF8FAFC)
val TextSecondary = Color(0xFF94A3B8)
val TextMuted = Color(0xFF64748B)
val TextCyan = Color(0xFF38BDF8)

// Subtle Ambient Gradients
val PrimaryGradient = Brush.horizontalGradient(
    colors = listOf(FluxaCyan, FluxaViolet)
)

val GlassGradient = Brush.verticalGradient(
    colors = listOf(
        Color(0x331E293B),
        Color(0x1A0F172A)
    )
)

val BackgroundGlowGradient = Brush.radialGradient(
    colors = listOf(
        Color(0x1A06B6D4),
        Color(0x0006080D)
    )
)
