package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.PrinterProtocol
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*

@Composable
fun PrintersScreen(
    printers: List<PrinterDeviceItem>,
    onTestPrint: (PrinterDeviceItem) -> Unit,
    onDiscoverPrinters: () -> Unit,
    onConfigurePrinter: (String, PrinterProtocol, Int) -> Unit = { _, _, _ -> },
    discoveryWarning: String? = null,
    onSaveManualPrinter: (
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        existingId: String?,
        onResult: (Result<PrinterDeviceItem>) -> Unit
    ) -> Unit = { _, _, _, _, _, _ -> },
    onRemoveManualPrinter: (String) -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var showManualDialog by remember { mutableStateOf(false) }
    var editingPrinter by remember { mutableStateOf<PrinterDeviceItem?>(null) }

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
        } else {
            if (androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.ACCESS_COARSE_LOCATION
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                missing.add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
            }
            if (androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.ACCESS_FINE_LOCATION
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                missing.add(android.Manifest.permission.ACCESS_FINE_LOCATION)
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
        Column(modifier = Modifier.fillMaxWidth()) {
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
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                FluxaSecondaryButton(
                    text = "Discover",
                    icon = Icons.Default.Search,
                    onClick = triggerDiscoveryWithPermissions,
                    modifier = Modifier.weight(1f)
                )
                FluxaSecondaryButton(
                    text = "Manual IP",
                    icon = Icons.Default.Add,
                    onClick = {
                        editingPrinter = null
                        showManualDialog = true
                    },
                    modifier = Modifier.weight(1f)
                )
            }
        }

        if (!discoveryWarning.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(12.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0x1AF59E0B))
                    .border(1.dp, Color(0x4DF59E0B), RoundedCornerShape(12.dp))
                    .padding(12.dp),
                verticalAlignment = Alignment.Top,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Warning,
                    contentDescription = null,
                    tint = StatusWarning,
                    modifier = Modifier.size(18.dp)
                )
                Text(
                    text = discoveryWarning,
                    style = FluxaTypography.bodySmall.copy(
                        color = StatusWarning,
                        fontSize = 12.sp
                    )
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        if (printers.isEmpty()) {
            FluxaEmptyState(
                icon = Icons.Default.Print,
                title = "No Printers Found",
                description = "No local network, USB, or Bluetooth printers discovered yet. Tap Discover to scan or add a printer with Manual IP.",
                modifier = Modifier.fillMaxSize(),
                actionButton = {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        FluxaPrimaryButton(
                            text = "Scan for Hardware",
                            icon = Icons.Default.Search,
                            onClick = triggerDiscoveryWithPermissions
                        )
                        FluxaSecondaryButton(
                            text = "Add Printer by IP",
                            icon = Icons.Default.Add,
                            onClick = {
                                editingPrinter = null
                                showManualDialog = true
                            }
                        )
                    }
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
                        onConfigure = { protocol, width -> onConfigurePrinter(printer.id, protocol, width) },
                        onEditManual = if (printer.isManual) {
                            {
                                editingPrinter = printer
                                showManualDialog = true
                            }
                        } else null,
                        onDeleteManual = if (printer.isManual) {
                            { onRemoveManualPrinter(printer.id) }
                        } else null
                    )
                }
            }
        }
    }

    if (showManualDialog) {
        ManualPrinterDialog(
            initialPrinter = editingPrinter,
            onDismiss = {
                showManualDialog = false
                editingPrinter = null
            },
            onSave = { host, protocol, port, displayName, onComplete ->
                onSaveManualPrinter(
                    host,
                    protocol,
                    port,
                    displayName,
                    editingPrinter?.id
                ) { result ->
                    onComplete(result)
                    if (result.isSuccess) {
                        showManualDialog = false
                        editingPrinter = null
                    }
                }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ManualPrinterDialog(
    initialPrinter: PrinterDeviceItem?,
    onDismiss: () -> Unit,
    onSave: (
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        onComplete: (Result<PrinterDeviceItem>) -> Unit
    ) -> Unit
) {
    val initialProto = if (initialPrinter?.protocol == PrinterProtocol.RAW_PDF) {
        PrinterProtocol.RAW_PDF
    } else {
        PrinterProtocol.IPP
    }
    var hostInput by remember { mutableStateOf(initialPrinter?.ipAddress ?: "") }
    var selectedProtocol by remember { mutableStateOf(initialProto) }
    var portInput by remember {
        mutableStateOf(
            (initialPrinter?.port ?: if (initialProto == PrinterProtocol.IPP) 631 else 9100).toString()
        )
    }
    var nameInput by remember { mutableStateOf(initialPrinter?.name ?: "") }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var isProbing by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = { if (!isProbing) onDismiss() },
        containerColor = Color(0xFF0E1424),
        titleContentColor = TextPrimary,
        textContentColor = TextSecondary,
        title = {
            Text(
                text = if (initialPrinter == null) "Add Printer by IP" else "Edit Manual Printer",
                style = FluxaTypography.titleMedium.copy(fontWeight = FontWeight.Bold, color = TextPrimary)
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = hostInput,
                    onValueChange = {
                        hostInput = it
                        errorMessage = null
                    },
                    label = { Text("IP Address / Host") },
                    placeholder = { Text("192.168.1.50", color = TextMuted) },
                    singleLine = true,
                    enabled = !isProbing,
                    textStyle = FluxaTypography.bodyMedium.copy(color = TextPrimary, fontFamily = FontFamily.Monospace),
                    modifier = Modifier.fillMaxWidth()
                )

                Text(
                    text = "Protocol",
                    style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontWeight = FontWeight.SemiBold)
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    FilterChip(
                        selected = selectedProtocol == PrinterProtocol.IPP,
                        onClick = {
                            if (!isProbing) {
                                selectedProtocol = PrinterProtocol.IPP
                                if (portInput.isBlank() || portInput == "9100") portInput = "631"
                            }
                        },
                        label = { Text("IPP / Port 631", fontSize = 11.sp) },
                        modifier = Modifier.weight(1f)
                    )
                    FilterChip(
                        selected = selectedProtocol == PrinterProtocol.RAW_PDF,
                        onClick = {
                            if (!isProbing) {
                                selectedProtocol = PrinterProtocol.RAW_PDF
                                if (portInput.isBlank() || portInput == "631") portInput = "9100"
                            }
                        },
                        label = { Text("RAW TCP / 9100", fontSize = 11.sp) },
                        modifier = Modifier.weight(1f)
                    )
                }

                OutlinedTextField(
                    value = portInput,
                    onValueChange = {
                        portInput = it.filter { ch -> ch.isDigit() }
                        errorMessage = null
                    },
                    label = { Text("Port") },
                    placeholder = { Text(if (selectedProtocol == PrinterProtocol.IPP) "631" else "9100", color = TextMuted) },
                    singleLine = true,
                    enabled = !isProbing,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    textStyle = FluxaTypography.bodyMedium.copy(color = TextPrimary, fontFamily = FontFamily.Monospace),
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedTextField(
                    value = nameInput,
                    onValueChange = { nameInput = it },
                    label = { Text("Display Name (optional)") },
                    placeholder = { Text("Defaults to probed name or IP", color = TextMuted) },
                    singleLine = true,
                    enabled = !isProbing,
                    textStyle = FluxaTypography.bodyMedium.copy(color = TextPrimary),
                    modifier = Modifier.fillMaxWidth()
                )

                if (isProbing) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp,
                            color = FluxaCyan
                        )
                        Text(
                            text = if (selectedProtocol == PrinterProtocol.IPP) "Probing TCP socket & IPP attributes..." else "Probing TCP socket...",
                            style = FluxaTypography.bodySmall.copy(color = TextCyan, fontSize = 11.sp)
                        )
                    }
                }

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage!!,
                        style = FluxaTypography.bodySmall.copy(color = StatusError, fontSize = 11.sp)
                    )
                }
            }
        },
        confirmButton = {
            Button(
                enabled = !isProbing,
                onClick = {
                    val trimmedHost = hostInput.trim()
                    val parsedPort = portInput.trim().toIntOrNull()
                    if (trimmedHost.isEmpty()) {
                        errorMessage = "IP address or hostname is required."
                        return@Button
                    }
                    if (parsedPort == null || parsedPort !in 1..65535) {
                        errorMessage = "Enter a valid port (1-65535)."
                        return@Button
                    }
                    errorMessage = null
                    isProbing = true
                    onSave(
                        trimmedHost,
                        selectedProtocol,
                        parsedPort,
                        nameInput.trim().takeIf { it.isNotEmpty() }
                    ) { result ->
                        isProbing = false
                        result.onFailure { err ->
                            errorMessage = err.message ?: "Failed to save printer."
                        }
                    }
                }
            ) {
                Text(if (initialPrinter == null) "Probe & Save" else "Update")
            }
        },
        dismissButton = {
            TextButton(enabled = !isProbing, onClick = onDismiss) {
                Text("Cancel", color = TextSecondary)
            }
        }
    )
}

@Composable
private fun PrinterCard(
    printer: PrinterDeviceItem,
    onTestPrint: () -> Unit,
    onConfigure: (PrinterProtocol, Int) -> Unit,
    onEditManual: (() -> Unit)? = null,
    onDeleteManual: (() -> Unit)? = null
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
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                text = printer.name,
                                style = FluxaTypography.titleSmall.copy(
                                    fontWeight = FontWeight.Bold,
                                    color = TextPrimary,
                                    fontSize = 15.sp
                                )
                            )
                            if (printer.isManual) {
                                Text(
                                    text = "MANUAL",
                                    style = FluxaTypography.labelSmall.copy(
                                        color = FluxaCyan,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Bold
                                    ),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(Color(0x2606B6D4))
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                )
                            }
                        }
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
                        Text("IP / Port", style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
                        Text(
                            text = if (printer.port != null) "${printer.ipAddress}:${printer.port}" else printer.ipAddress,
                            style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                        )
                    }
                }

                Column {
                    Text("MAC / Endpoint", style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
                    Text(
                        text = printer.macAddress,
                        style = FluxaTypography.labelSmall.copy(color = TextSecondary, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    )
                }
            }

            if (!printer.readinessReason.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = printer.readinessReason,
                    style = FluxaTypography.bodySmall.copy(color = StatusWarning, fontSize = 11.sp)
                )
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

            if (onEditManual != null || onDeleteManual != null) {
                Spacer(modifier = Modifier.height(6.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                ) {
                    if (onEditManual != null) {
                        TextButton(onClick = onEditManual) {
                            Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(16.dp), tint = FluxaCyan)
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Edit", color = FluxaCyan, fontSize = 12.sp)
                        }
                    }
                    if (onDeleteManual != null) {
                        TextButton(onClick = onDeleteManual) {
                            Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(16.dp), tint = StatusError)
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Delete", color = StatusError, fontSize = 12.sp)
                        }
                    }
                }
            }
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
