package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Security
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.ui.components.FluxaGlassCard
import com.fluxa.connector.ui.components.FluxaPrimaryButton
import com.fluxa.connector.ui.components.FluxaSecondaryButton
import com.fluxa.connector.ui.theme.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PairingScreen(
    onPairSuccess: (token: String, backendUrl: String) -> Unit,
    onDemoLogin: () -> Unit,
    modifier: Modifier = Modifier,
    isLoading: Boolean = false,
    errorMessage: String? = null
) {
    var tokenInput by remember { mutableStateOf("") }
    val backendUrlInputDefault = "https://fluxa16.vercel.app"
    var backendUrlInput by remember { mutableStateOf(backendUrlInputDefault) }
    var showAdvanced by remember { mutableStateOf(false) }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(ObsidianBg)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 40.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(20.dp))

            // Glowing FLUXA Logo Icon
            Box(
                modifier = Modifier
                    .size(80.dp)
                    .clip(CircleShape)
                    .background(
                        Brush.radialGradient(
                            colors = listOf(Color(0x3306B6D4), Color(0x0A8B5CF6))
                        )
                    )
                    .border(1.5.dp, GlassBorderHighlight, CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.Print,
                    contentDescription = "FLUXA Logo",
                    tint = FluxaCyan,
                    modifier = Modifier.size(38.dp)
                )
            }

            Spacer(modifier = Modifier.height(24.dp))

            Text(
                text = "FLUXA Connector",
                style = FluxaTypography.displayMedium.copy(
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    color = TextPrimary
                ),
                textAlign = TextAlign.Center
            )

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = "Connect this Android terminal to your FLUXA workspace to begin processing cloud print jobs.",
                style = FluxaTypography.bodyMedium.copy(
                    color = TextSecondary,
                    fontSize = 14.sp
                ),
                textAlign = TextAlign.Center
            )

            Spacer(modifier = Modifier.height(32.dp))

            // Pairing Input Card
            FluxaGlassCard(
                modifier = Modifier.fillMaxWidth(),
                shape = LargeCardShape,
                backgroundColor = Color(0xCC0E1424)
            ) {
                Column(
                    modifier = Modifier
                        .padding(20.dp)
                        .fillMaxWidth()
                ) {
                    Text(
                        text = "WORKSPACE TOKEN",
                        style = FluxaTypography.labelSmall.copy(
                            color = TextCyan,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 11.sp
                        )
                    )

                    Spacer(modifier = Modifier.height(8.dp))

                    OutlinedTextField(
                        value = tokenInput,
                        onValueChange = { tokenInput = it },
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = {
                            Text(
                                "FLX-TOK-XXXX-PRN",
                                color = TextMuted,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 13.sp
                            )
                        },
                        leadingIcon = {
                            Icon(Icons.Default.Key, contentDescription = null, tint = TextMuted, modifier = Modifier.size(18.dp))
                        },
                        textStyle = FluxaTypography.bodyMedium.copy(
                            color = TextPrimary,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Medium
                        ),
                        singleLine = true,
                        shape = InputShape,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = FluxaCyan,
                            unfocusedBorderColor = GlassBorder,
                            focusedContainerColor = Color(0x3306080D),
                            unfocusedContainerColor = Color(0x3306080D)
                        )
                    )

                    Spacer(modifier = Modifier.height(16.dp))

                    if (showAdvanced) {
                        Text(
                            text = "CLOUD ENDPOINT",
                            style = FluxaTypography.labelSmall.copy(
                                color = TextSecondary,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 11.sp
                            )
                        )

                        Spacer(modifier = Modifier.height(8.dp))

                        OutlinedTextField(
                            value = backendUrlInput,
                            onValueChange = { backendUrlInput = it },
                            modifier = Modifier.fillMaxWidth(),
                            placeholder = { Text("https://fluxa16.vercel.app", color = TextMuted) },
                            leadingIcon = {
                                Icon(Icons.Default.Link, contentDescription = null, tint = TextMuted, modifier = Modifier.size(18.dp))
                            },
                            textStyle = FluxaTypography.bodyMedium.copy(color = TextPrimary),
                            singleLine = true,
                            shape = InputShape,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = FluxaCyan,
                                unfocusedBorderColor = GlassBorder,
                                focusedContainerColor = Color(0x3306080D),
                                unfocusedContainerColor = Color(0x3306080D)
                            )
                        )

                        Spacer(modifier = Modifier.height(16.dp))
                    }

                    TextButton(
                        onClick = { showAdvanced = !showAdvanced },
                        modifier = Modifier.align(Alignment.End),
                        contentPadding = PaddingValues(0.dp)
                    ) {
                        Text(
                            text = if (showAdvanced) "Hide Advanced Settings" else "Advanced Settings",
                            style = FluxaTypography.labelSmall.copy(color = TextMuted, fontSize = 11.sp)
                        )
                    }

                    if (errorMessage != null) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = errorMessage,
                            style = FluxaTypography.bodySmall.copy(color = StatusError, fontWeight = FontWeight.Medium)
                        )
                    }

                    Spacer(modifier = Modifier.height(18.dp))

                    FluxaPrimaryButton(
                        text = "Pair Terminal",
                        onClick = {
                            if (tokenInput.isNotBlank()) {
                                onPairSuccess(tokenInput.trim(), backendUrlInput.trim())
                            }
                        },
                        enabled = tokenInput.isNotBlank(),
                        isLoading = isLoading,
                        modifier = Modifier.fillMaxWidth()
                    )

                    Spacer(modifier = Modifier.height(10.dp))

                    FluxaSecondaryButton(
                        text = "Explore Demo Workspace",
                        onClick = onDemoLogin,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }

            Spacer(modifier = Modifier.height(24.dp))

            // Security Badge Note
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
                modifier = Modifier
                    .clip(PillShape)
                    .background(Color(0x0DFFFFFF))
                    .padding(horizontal = 14.dp, vertical = 6.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Security,
                    contentDescription = null,
                    tint = StatusOnline,
                    modifier = Modifier.size(14.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                    text = "Hardware-backed Android Keystore Encryption",
                    style = FluxaTypography.bodySmall.copy(
                        color = TextSecondary,
                        fontSize = 11.sp
                    )
                )
            }
        }
    }
}
