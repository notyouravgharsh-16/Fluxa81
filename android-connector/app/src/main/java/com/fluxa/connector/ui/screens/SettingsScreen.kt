package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.ConnectorInfo
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*

@Composable
fun SettingsScreen(
    connectorInfo: ConnectorInfo,
    onClearSpoolCache: () -> Unit,
    onUnpairWorkspace: () -> Unit,
    useSystemPrintService: Boolean = false,
    onToggleSystemPrintService: (Boolean) -> Unit = {},
    modifier: Modifier = Modifier
) {
    var backgroundServiceEnabled by remember { mutableStateOf(true) }
    var showUnpairDialog by remember { mutableStateOf(false) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(ObsidianBg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        Text(
            text = "Terminal Settings",
            style = FluxaTypography.titleLarge.copy(
                fontWeight = FontWeight.Bold,
                color = TextPrimary,
                fontSize = 20.sp
            )
        )

        // Terminal Identity Card
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0xB30E1424)
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "CONNECTOR IDENTITY",
                    style = FluxaTypography.labelSmall.copy(
                        color = TextCyan,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                )

                SettingRow(label = "Workspace", value = connectorInfo.organizationName)
                SettingRow(label = "Connector UUID", value = connectorInfo.connectorId, isMonospace = true)
                SettingRow(label = "App Version", value = connectorInfo.version)
                SettingRow(label = "Cloud Backend", value = connectorInfo.backendUrl)
            }
        }

        // Service & Power Management
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0xB30E1424)
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text(
                    text = "BACKGROUND SERVICE DAEMON",
                    style = FluxaTypography.labelSmall.copy(
                        color = TextCyan,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "24/7 Foreground Service",
                            style = FluxaTypography.titleSmall.copy(
                                fontWeight = FontWeight.SemiBold,
                                color = TextPrimary,
                                fontSize = 14.sp
                            )
                        )
                        Text(
                            text = "Maintains persistent socket and cloud heartbeat even when the screen is locked.",
                            style = FluxaTypography.bodySmall.copy(
                                color = TextMuted,
                                fontSize = 12.sp
                            )
                        )
                    }

                    Switch(
                        checked = backgroundServiceEnabled,
                        onCheckedChange = { backgroundServiceEnabled = it },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = TextPrimary,
                            checkedTrackColor = FluxaCyan,
                            uncheckedTrackColor = Color(0xFF1E293B)
                        )
                    )
                }
            }
        }

        // Driver Fallback: Android Print Framework (Play Store Plugins)
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0xB30E1424)
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text(
                    text = "PRINTER DRIVER MODE",
                    style = FluxaTypography.labelSmall.copy(
                        color = TextCyan,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                        Text(
                            text = "Android Print Service Fallback",
                            style = FluxaTypography.titleSmall.copy(
                                fontWeight = FontWeight.SemiBold,
                                color = TextPrimary,
                                fontSize = 14.sp
                            )
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = "Route print jobs through Android's System Print Dialog using Play Store driver plugins (HP Print Service, Epson Print Enabler, ESC POS USB Print Service, Mopria) instead of raw USB endpoints.",
                            style = FluxaTypography.bodySmall.copy(
                                color = TextMuted,
                                fontSize = 12.sp
                            )
                        )
                    }

                    Switch(
                        checked = useSystemPrintService,
                        onCheckedChange = onToggleSystemPrintService,
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = TextPrimary,
                            checkedTrackColor = FluxaCyan,
                            uncheckedTrackColor = Color(0xFF1E293B)
                        )
                    )
                }

                if (useSystemPrintService) {
                    Text(
                        text = "Tip: Enable your installed plugin under Android Settings → Connected devices → Printing. Keep FLUXA open to confirm incoming system print dialogs.",
                        style = FluxaTypography.bodySmall.copy(
                            color = TextCyan,
                            fontSize = 11.sp
                        )
                    )
                }
            }
        }

        // Storage & Cache
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0xB30E1424)
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "STORAGE & CACHE",
                    style = FluxaTypography.labelSmall.copy(
                        color = TextCyan,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    )
                )

                Text(
                    text = "Purge local temporary PDF spool files from private storage cache.",
                    style = FluxaTypography.bodySmall.copy(color = TextSecondary, fontSize = 12.sp)
                )

                FluxaSecondaryButton(
                    text = "Purge Spool Cache",
                    icon = Icons.Default.DeleteSweep,
                    onClick = onClearSpoolCache,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        // Danger Zone: Unpair
        FluxaGlassCard(
            modifier = Modifier.fillMaxWidth(),
            shape = CardShape,
            backgroundColor = Color(0x33F43F5E),
            borderColor = Color(0x33F43F5E)
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "DISCONNECT TERMINAL",
                    style = FluxaTypography.labelSmall.copy(
                        color = StatusError,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.sp
                    )
                )

                Text(
                    text = "Unpairing will delete stored workspace credentials from the Android Keystore.",
                    style = FluxaTypography.bodySmall.copy(color = TextSecondary, fontSize = 12.sp)
                )

                FluxaPrimaryButton(
                    text = "Unpair Workspace",
                    icon = Icons.Default.LinkOff,
                    onClick = { showUnpairDialog = true },
                    gradient = androidx.compose.ui.graphics.Brush.linearGradient(
                        listOf(StatusError, Color(0xFFBE123C))
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        Spacer(modifier = Modifier.height(70.dp))
    }

    if (showUnpairDialog) {
        AlertDialog(
            onDismissRequest = { showUnpairDialog = false },
            title = {
                Text("Confirm Unpairing", style = FluxaTypography.titleMedium.copy(fontWeight = FontWeight.Bold))
            },
            text = {
                Text(
                    "Are you sure you want to unpair this terminal from '${connectorInfo.organizationName}'? You will need a new Workspace Token to reconnect.",
                    style = FluxaTypography.bodyMedium
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showUnpairDialog = false
                    onUnpairWorkspace()
                }) {
                    Text("Unpair", color = StatusError, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showUnpairDialog = false }) {
                    Text("Cancel", color = TextSecondary)
                }
            },
            containerColor = Color(0xFF131A29),
            titleContentColor = TextPrimary,
            textContentColor = TextSecondary,
            shape = RoundedCornerShape(20.dp)
        )
    }
}

@Composable
private fun SettingRow(label: String, value: String, isMonospace: Boolean = false) {
    Column {
        Text(label, style = FluxaTypography.bodySmall.copy(color = TextMuted, fontSize = 10.sp))
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = value,
            style = FluxaTypography.labelMedium.copy(
                color = TextPrimary,
                fontFamily = if (isMonospace) FontFamily.Monospace else FontFamily.SansSerif,
                fontWeight = FontWeight.Medium,
                fontSize = 12.sp
            )
        )
    }
}
