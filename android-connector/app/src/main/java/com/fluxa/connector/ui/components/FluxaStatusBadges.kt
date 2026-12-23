package com.fluxa.connector.ui.components

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.ConnectionStatus
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.ui.theme.*

@Composable
fun FluxaLiveIndicator(
    color: Color = StatusOnline,
    modifier: Modifier = Modifier,
    isPulsing: Boolean = true
) {
    val infiniteTransition = rememberInfiniteTransition(label = "pulseTransition")
    val alpha by if (isPulsing) {
        infiniteTransition.animateFloat(
            initialValue = 0.3f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(1000, easing = FastOutSlowInEasing),
                repeatMode = RepeatMode.Reverse
            ),
            label = "pulseAlpha"
        )
    } else {
        rememberInfiniteTransition(label = "static").animateFloat(
            initialValue = 1f, targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1000)), label = "static"
        )
    }

    Box(
        modifier = modifier.size(10.dp),
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .size(10.dp)
                .clip(CircleShape)
                .background(color.copy(alpha = alpha * 0.4f))
        )
        Box(
            modifier = Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(color)
        )
    }
}

@Composable
fun FluxaConnectionBadge(
    status: ConnectionStatus,
    modifier: Modifier = Modifier
) {
    val (bgColor, textColor, dotColor, label) = when (status) {
        ConnectionStatus.CONNECTED -> Quadruple(
            Color(0x1A10B981), StatusOnline, StatusOnline, "ONLINE"
        )
        ConnectionStatus.CONNECTING -> Quadruple(
            Color(0x1A06B6D4), FluxaCyan, FluxaCyan, "CONNECTING"
        )
        ConnectionStatus.RECONNECTING -> Quadruple(
            Color(0x1AF59E0B), StatusWarning, StatusWarning, "RETRYING"
        )
        ConnectionStatus.ERROR -> Quadruple(
            Color(0x1AF43F5E), StatusError, StatusError, "ERROR"
        )
        ConnectionStatus.UNPAIRED -> Quadruple(
            Color(0x1A64748B), TextMuted, TextMuted, "UNPAIRED"
        )
    }

    Row(
        modifier = modifier
            .clip(PillShape)
            .background(bgColor)
            .border(1.dp, dotColor.copy(alpha = 0.3f), PillShape)
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        FluxaLiveIndicator(
            color = dotColor,
            isPulsing = status == ConnectionStatus.CONNECTED || status == ConnectionStatus.CONNECTING
        )
        Text(
            text = label,
            style = FluxaTypography.labelSmall.copy(
                color = textColor,
                fontWeight = FontWeight.SemiBold,
                fontSize = 10.sp
            )
        )
    }
}

@Composable
fun FluxaJobStatusBadge(
    state: JobState,
    modifier: Modifier = Modifier,
    isPrinterOnline: Boolean = false,
    isFileAvailable: Boolean = false,
    isOutcomeUncertain: Boolean = false
) {
    val (bgColor, textColor, label) = when (state) {
        JobState.RECEIVED -> Triple(Color(0x1A94A3B8), TextSecondary, "RECEIVED")
        JobState.QUEUED -> Triple(Color(0x1A94A3B8), TextSecondary, "QUEUED")
        JobState.CLAIMING -> Triple(Color(0x2606B6D4), FluxaCyan, "CLAIMING")
        JobState.CLAIMED -> Triple(Color(0x2638BDF8), TextCyan, "CLAIMED")
        JobState.DOWNLOADING -> Triple(Color(0x2606B6D4), FluxaCyan, "DOWNLOADING")
        JobState.VERIFYING -> Triple(Color(0x268B5CF6), FluxaViolet, "VERIFYING")
        JobState.PROCESSING -> when {
            isOutcomeUncertain -> Triple(Color(0x26F59E0B), StatusWarning, "SUBMITTED (UNCONFIRMED)")
            isFileAvailable -> Triple(Color(0x268B5CF6), FluxaViolet, "FILE AVAILABLE")
            else -> Triple(Color(0x268B5CF6), FluxaViolet, "PROCESSING")
        }
        JobState.WAITING_FOR_PRINTER -> Triple(Color(0x26F59E0B), StatusWarning, "WAITING FOR PRINTER")
        JobState.READY -> if (isPrinterOnline) {
            Triple(Color(0x1A10B981), StatusOnline, "PRINTER READY")
        } else {
            Triple(Color(0x26F59E0B), StatusWarning, "WAITING FOR PRINTER")
        }
        JobState.PRINTING -> Triple(Color(0x26F59E0B), StatusWarning, "PRINTING")
        JobState.COMPLETED -> Triple(Color(0x1A10B981), StatusOnline, "COMPLETED")
        JobState.FAILED -> Triple(Color(0x1AF43F5E), StatusError, "FAILED")
        JobState.CANCELLED -> Triple(Color(0x1A64748B), TextMuted, "CANCELLED")
    }

    Box(
        modifier = modifier
            .clip(BadgeShape)
            .background(bgColor)
            .border(1.dp, textColor.copy(alpha = 0.25f), BadgeShape)
            .padding(horizontal = 8.dp, vertical = 3.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            style = FluxaTypography.labelSmall.copy(
                color = textColor,
                fontWeight = FontWeight.SemiBold,
                fontSize = 9.sp
            )
        )
    }
}

@Composable
fun FluxaPrinterStatusBadge(
    status: PrinterStatus,
    modifier: Modifier = Modifier
) {
    val (bgColor, textColor, label) = when (status) {
        PrinterStatus.ONLINE -> Triple(Color(0x1A10B981), StatusOnline, "ONLINE")
        PrinterStatus.BUSY -> Triple(Color(0x2606B6D4), FluxaCyan, "BUSY")
        PrinterStatus.MAINTENANCE -> Triple(Color(0x26F59E0B), StatusWarning, "MAINTENANCE")
        PrinterStatus.PAUSED -> Triple(Color(0x26F59E0B), StatusWarning, "PAUSED")
        PrinterStatus.OFFLINE -> Triple(Color(0x1A64748B), StatusOffline, "OFFLINE")
        PrinterStatus.ERROR -> Triple(Color(0x1AF43F5E), StatusError, "ERROR")
    }

    Row(
        modifier = modifier
            .clip(PillShape)
            .background(bgColor)
            .border(1.dp, textColor.copy(alpha = 0.3f), PillShape)
            .padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        FluxaLiveIndicator(color = textColor, isPulsing = status == PrinterStatus.ONLINE || status == PrinterStatus.BUSY)
        Text(
            text = label,
            style = FluxaTypography.labelSmall.copy(
                color = textColor,
                fontWeight = FontWeight.SemiBold,
                fontSize = 9.sp
            )
        )
    }
}

private data class Quadruple<A, B, C, D>(val first: A, val second: B, val third: C, val fourth: D)
