package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.LogEntryItem
import com.fluxa.connector.domain.model.LogLevel
import com.fluxa.connector.domain.model.SystemTelemetry
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*

@Composable
fun DiagnosticsScreen(
    telemetry: SystemTelemetry,
    logs: List<LogEntryItem>,
    onRunSelfTest: () -> Unit,
    onClearLogs: () -> Unit,
    modifier: Modifier = Modifier
) {
    var selectedFilterIndex by remember { mutableStateOf(0) }
    val filterTabs = listOf("All", "Cloud", "Spooler", "Warn/Err")

    val filteredLogs = remember(logs, selectedFilterIndex) {
        when (selectedFilterIndex) {
            1 -> logs.filter { it.level == LogLevel.CLOUD }
            2 -> logs.filter { it.level == LogLevel.SPOOLER }
            3 -> logs.filter { it.level == LogLevel.WARN || it.level == LogLevel.ERROR }
            else -> logs
        }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ObsidianBg)
            .padding(horizontal = 20.dp, vertical = 16.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "Diagnostics & Logs",
                    style = FluxaTypography.titleLarge.copy(
                        fontWeight = FontWeight.Bold,
                        color = TextPrimary,
                        fontSize = 20.sp
                    )
                )
                Text(
                    text = "System Telemetry & Live Trace",
                    style = FluxaTypography.bodySmall.copy(
                        color = TextMuted,
                        fontSize = 12.sp
                    )
                )
            }

            FluxaSecondaryButton(
                text = "Self-Test",
                icon = Icons.Default.BugReport,
                onClick = onRunSelfTest
            )
        }

        Spacer(modifier = Modifier.height(16.dp))

        // System Telemetry Glass Panel
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0xB30E1424)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                horizontalArrangement = Arrangement.SpaceAround
            ) {
                TelemetryItem(label = "Memory", value = "${telemetry.ramUsedMb}/${telemetry.ramTotalMb}MB")
                TelemetryItem(label = "Network", value = telemetry.networkType)
                TelemetryItem(label = "Battery", value = "${telemetry.batteryPercent}%${if (telemetry.isCharging) " ⚡" else ""}")
                TelemetryItem(label = "Spool", value = "${telemetry.spoolUsageBytes / 1024}KB")
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        FluxaSegmentedControl(
            items = filterTabs,
            selectedIndex = selectedFilterIndex,
            onItemSelected = { selectedFilterIndex = it },
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(12.dp))

        // Terminal Log Container
        FluxaGlassCard(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
            shape = CardShape,
            backgroundColor = Color(0xF206080D)
        ) {
            if (filteredLogs.isEmpty()) {
                FluxaEmptyState(
                    icon = Icons.Default.Terminal,
                    title = "No Trace Events",
                    description = "No diagnostic events logged under this filter.",
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    contentPadding = PaddingValues(bottom = 60.dp)
                ) {
                    items(filteredLogs, key = { it.id }) { log ->
                        LogLineItem(log = log)
                    }
                }
            }
        }
    }
}

@Composable
private fun TelemetryItem(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            value,
            style = FluxaTypography.labelMedium.copy(
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 12.sp
            )
        )
    }
}

@Composable
private fun LogLineItem(log: LogEntryItem) {
    val levelColor = when (log.level) {
        LogLevel.ERROR -> StatusError
        LogLevel.WARN -> StatusWarning
        LogLevel.CLOUD -> FluxaCyan
        LogLevel.SPOOLER -> FluxaViolet
        LogLevel.INFO -> TextSecondary
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(6.dp))
            .background(Color(0x0DFFFFFF))
            .padding(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = log.timestamp,
                    style = FluxaTypography.labelSmall.copy(
                        fontFamily = FontFamily.Monospace,
                        color = TextMuted,
                        fontSize = 10.sp
                    )
                )
                Text(
                    text = "[${log.component}]",
                    style = FluxaTypography.labelSmall.copy(
                        fontFamily = FontFamily.Monospace,
                        color = levelColor,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 10.sp
                    )
                )
            }

            Text(
                text = log.level.name,
                style = FluxaTypography.labelSmall.copy(
                    color = levelColor,
                    fontWeight = FontWeight.Bold,
                    fontSize = 9.sp
                )
            )
        }

        Spacer(modifier = Modifier.height(3.dp))

        Text(
            text = log.message,
            style = FluxaTypography.bodySmall.copy(
                fontFamily = FontFamily.Monospace,
                color = TextPrimary,
                fontSize = 11.sp
            )
        )
    }
}
