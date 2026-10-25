package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*

@Composable
fun PrintersScreen(
    printers: List<PrinterDeviceItem>,
    onTestPrint: (PrinterDeviceItem) -> Unit,
    onDiscoverPrinters: () -> Unit,
    onConfigurePrinter: (String, com.fluxa.connector.domain.printer.PrinterProtocol, Int) -> Unit = { _, _, _ -> },
    modifier: Modifier = Modifier
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val permissionLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()
    ) {
        onDiscoverPrinters()
    }
    val triggerDiscoveryWithPermissions: () -> Unit = {
        val missing = mutableListOf<String>()
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            if (androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.BLUETOOTH_CONNECT
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                missing.add(android.Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.BLUETOOTH_SCAN
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                missing.add(android.Manifest.permission.BLUETOOTH_SCAN)
            }
        }
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            if (androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.NEARBY_WIFI_DEVICES
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                missing.add(android.Manifest.permission.NEARBY_WIFI_DEVICES)
            }
        }
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing.toTypedArray())
        } else {
            onDiscoverPrinters()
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
                    text = "Hardware & Devices",
                    style = FluxaTypography.titleLarge.copy(
                        fontWeight = FontWeight.Bold,
                        color = TextPrimary,
                        fontSize = 20.sp
                    )
                )
                Text(
                    text = "${printers.size} Registered Print Devices",
                    style = FluxaTypography.bodySmall.copy(
                        color = TextMuted,
                        fontSize = 12.sp
                    )
                )
            }

            FluxaSecondaryButton(
                text = "Discover",
                icon = Icons.Default.Search,
                onClick = triggerDiscoveryWithPermissions
            )
        }

        Spacer(modifier = Modifier.height(16.dp))

        if (printers.isEmpty()) {
            FluxaEmptyState(
                icon = Icons.Default.Print,
                title = "No Printers Found",
                description = "No local network, USB, or Bluetooth printers discovered yet. Tap Discover to scan.",
                modifier = Modifier.fillMaxSize(),
                actionButton = {
                    FluxaPrimaryButton(
                        text = "Scan for Hardware",
                        icon = Icons.Default.Search,
                        onClick = triggerDiscoveryWithPermissions
                    )
                }
            )
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(bottom = 80.dp)
            ) {
                items(printers, key = { it.id }) { printer ->
                    PrinterCard(
                        printer = printer,
                        onTestPrint = { onTestPrint(printer) },
                        onConfigure = { protocol, width -> onConfigurePrinter(printer.id, protocol, width) }
                    )
                }
            }
        }
    }
}

@Composable
private fun PrinterCard(
    printer: PrinterDeviceItem,
    onTestPrint: () -> Unit,
    onConfigure: (com.fluxa.connector.domain.printer.PrinterProtocol, Int) -> Unit
) {
    FluxaGlassCard(
        modifier = Modifier.fillMaxWidth(),
        shape = CardShape,
        backgroundColor = Color(0xB30E1424)
    ) {
        Column(
            modifier = Modifier
                .padding(18.dp)
                .fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color(0x1A06B6D4)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = when (printer.connectionType) {
                                PrinterConnectionType.BLUETOOTH_SPP -> Icons.Default.Bluetooth
                                PrinterConnectionType.USB_OTG -> Icons.Default.Usb
                                else -> Icons.Default.Print
                            },
                            contentDescription = null,
                            tint = FluxaCyan,
                            modifier = Modifier.size(20.dp)
                        )
                    }

                    Column {
                        Text(
                            text = printer.name,
                            style = FluxaTypography.titleSmall.copy(
                                fontWeight = FontWeight.Bold,
                                color = TextPrimary,
                                fontSize = 15.sp
                            )
                        )
                        Text(
                            text = "${printer.brand} • ${printer.model}",
                            style = FluxaTypography.bodySmall.copy(
                                color = TextMuted,
                                fontSize = 12.sp
                            )
                        )
                    }
                }

                FluxaPrinterStatusBadge(status = printer.status)
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Hardware details row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column {
                    Text("Connection", style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
                    Text(
                        text = printer.connectionType.name.replace("_", " "),
                        style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    )
                }

                if (printer.ipAddress != null) {
                    Column {
                        Text("IP Address", style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
                        Text(
                            text = printer.ipAddress,
                            style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                        )
                    }
                }

                Column {
                    Text("MAC Address", style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
                    Text(
                        text = printer.macAddress,
                        style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    )
                }
            }

            // Paper & Ink Gauges
            if (printer.paperLevelPercent != null || printer.inkLevelPercent != null) {
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    printer.paperLevelPercent?.let { paper ->
                        LevelGauge(
                            label = "Paper Level",
                            percent = paper,
                            color = if (paper < 20) StatusWarning else StatusOnline,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    printer.inkLevelPercent?.let { ink ->
                        LevelGauge(
                            label = "Ink / Toner",
                            percent = ink,
                            color = if (ink < 20) StatusWarning else FluxaCyan,
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            Text("Driver: ${printer.protocol.label}", style = FluxaTypography.bodySmall, color = TextSecondary)
            PrinterConfigurationButton(printer, onConfigure)
            Spacer(modifier = Modifier.height(8.dp))
            FluxaSecondaryButton(
                text = "Send Test Page",
                icon = Icons.Default.PlayArrow,
                onClick = onTestPrint,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun LevelGauge(
    label: String,
    percent: Int,
    color: Color,
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(label, style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
            Text("$percent%", style = FluxaTypography.labelSmall.copy(color = color, fontSize = 10.sp, fontWeight = FontWeight.Bold))
        }
        Spacer(modifier = Modifier.height(4.dp))
        LinearProgressIndicator(
            progress = { percent / 100f },
            modifier = Modifier
                .fillMaxWidth()
                .height(4.dp)
                .clip(RoundedCornerShape(2.dp)),
            color = color,
            trackColor = Color(0x261E293B)
        )
    }
}
