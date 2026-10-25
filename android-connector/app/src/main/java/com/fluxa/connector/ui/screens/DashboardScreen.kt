package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*
import java.text.SimpleDateFormat
import java.util.*

@Composable
fun DashboardScreen(
    connectorInfo: ConnectorInfo,
    connectionStatus: ConnectionStatus,
    activeJob: PrintJobItem?,
    pendingJobsCount: Int,
    printers: List<PrinterDeviceItem>,
    telemetry: SystemTelemetry,
    onNavigateToJobs: () -> Unit,
    onNavigateToPrinters: () -> Unit,
    onTriggerTestPrint: () -> Unit,
    onSyncNow: () -> Unit,
    modifier: Modifier = Modifier
) {
    val sdf = SimpleDateFormat("HH:mm:ss", Locale.US)
    val lastSyncStr = if (connectorInfo.lastSyncTimestamp > 0) {
        sdf.format(Date(connectorInfo.lastSyncTimestamp))
    } else {
        "Never"
    }

    val spoolUsageFormatted = if (telemetry.spoolUsageBytes >= 1024 * 1024) {
        String.format(Locale.US, "%.1f MB", telemetry.spoolUsageBytes / (1024.0 * 1024.0))
    } else {
        "${telemetry.spoolUsageBytes / 1024} KB"
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ObsidianBg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        // Hero Terminal Status Glass Card
        FluxaGlassHighlightCard(
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier
                    .padding(20.dp)
                    .fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(
                            text = "TERMINAL STATUS",
                            style = FluxaTypography.labelSmall.copy(
                                color = TextCyan,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 11.sp
                            )
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = connectorInfo.hostname,
                            style = FluxaTypography.titleLarge.copy(
                                color = TextPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 20.sp
                            )
                        )
                    }

                    FluxaConnectionBadge(status = connectionStatus)
                }

                Spacer(modifier = Modifier.height(16.dp))

                // Stats row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    HeroMiniMetric(label = "IP Address", value = connectorInfo.ipAddress)
                    HeroMiniMetric(label = "Last Sync", value = lastSyncStr)
                    HeroMiniMetric(label = "Spool Cache", value = spoolUsageFormatted)
                }
            }
        }

        // Active In-Flight Download / Spool Job (if any)
        if (activeJob != null) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "ACTIVE IN-FLIGHT DOWNLOAD",
                    style = FluxaTypography.labelSmall.copy(
                        color = TextSecondary,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                )
                FluxaJobItem(
                    job = activeJob,
                    isPrinterOnline = printers.any { it.status == PrinterStatus.ONLINE }
                )
            }
        }

        // Stage 1 & Stage 2 Delivery Status Banner (When jobs exist or files staged)
        val onlinePrinterCount = printers.count { it.status == PrinterStatus.ONLINE }
        val hasStagedJobs = pendingJobsCount > 0 || (activeJob != null && activeJob.isFileAvailable)

        if (hasStagedJobs && onlinePrinterCount == 0) {
            FluxaGlassCard(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                backgroundColor = Color(0x1F06B6D4),
                borderColor = Color(0x3306B6D4)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(Color(0x2606B6D4)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.Visibility,
                            contentDescription = null,
                            tint = FluxaCyan,
                            modifier = Modifier.size(20.dp)
                        )
                    }

                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Cloud Delivery Succeeded • File Ready",
                            style = FluxaTypography.titleSmall.copy(
                                color = TextPrimary,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 13.sp
                            )
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = "Pending Jobs: $pendingJobsCount • File: Available • Preview: Available • Printer: Offline",
                            style = FluxaTypography.bodySmall.copy(
                                color = FluxaCyan,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        )
                    }
                }
            }
        }

        // 4-Metric Grid (Real Telemetry & Pipeline Overview)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                text = "OPERATIONAL OVERVIEW",
                style = FluxaTypography.labelSmall.copy(
                    color = TextSecondary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 11.sp
                )
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FluxaMetricCard(
                    title = "Pending Jobs",
                    value = pendingJobsCount.toString(),
                    icon = Icons.Default.CloudQueue,
                    iconTint = if (pendingJobsCount > 0) FluxaCyan else TextMuted,
                    subtitle = if (pendingJobsCount > 0) "Awaiting claim" else "Queue clear",
                    modifier = Modifier.weight(1f)
                )

                val readyCount = printers.count { it.status == PrinterStatus.ONLINE }
                FluxaMetricCard(
                    title = "Printers Online",
                    value = "$readyCount / ${printers.size}",
                    icon = Icons.Default.Print,
                    iconTint = StatusOnline,
                    iconBgColor = Color(0x1A10B981),
                    subtitle = "Hardware ready",
                    modifier = Modifier.weight(1f)
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FluxaMetricCard(
                    title = "Local Spool",
                    value = spoolUsageFormatted,
                    icon = Icons.Default.Storage,
                    iconTint = FluxaViolet,
                    iconBgColor = Color(0x1A8B5CF6),
                    subtitle = "Private cacheDir",
                    modifier = Modifier.weight(1f)
                )

                FluxaMetricCard(
                    title = "Cloud Network",
                    value = telemetry.networkType,
                    icon = Icons.Default.Wifi,
                    iconTint = TextCyan,
                    iconBgColor = Color(0x1A38BDF8),
                    subtitle = telemetry.signalDbm?.let { "$it dBm" } ?: "Unknown",
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // Quick Actions Row
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = "QUICK ACTIONS",
                style = FluxaTypography.labelSmall.copy(
                    color = TextSecondary,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 11.sp
                )
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                FluxaSecondaryButton(
                    text = "Test Spool",
                    icon = Icons.Default.Print,
                    onClick = onTriggerTestPrint,
                    modifier = Modifier.weight(1f)
                )

                FluxaSecondaryButton(
                    text = "Sync Cloud",
                    icon = Icons.Default.Sync,
                    onClick = onSyncNow,
                    modifier = Modifier.weight(1f)
                )
            }
        }

        Spacer(modifier = Modifier.height(60.dp))
    }
}

@Composable
private fun HeroMiniMetric(label: String, value: String) {
    Column {
        Text(
            text = label,
            style = FluxaTypography.bodySmall.copy(
                color = TextMuted,
                fontSize = 11.sp
            )
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = value,
            style = FluxaTypography.labelMedium.copy(
                color = TextPrimary,
                fontWeight = FontWeight.SemiBold,
                fontSize = 13.sp
            )
        )
    }
}
