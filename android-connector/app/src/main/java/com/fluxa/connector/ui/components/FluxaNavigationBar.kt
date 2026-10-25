package com.fluxa.connector.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.ui.theme.*

enum class NavigationTab(val title: String, val icon: ImageVector) {
    DASHBOARD("Dashboard", Icons.Default.Dashboard),
    JOBS("Jobs", Icons.Default.FormatListNumbered),
    DEVICES("Devices", Icons.Default.Print),
    ACTIVITY("Activity", Icons.Default.Timeline),
    SETTINGS("Settings", Icons.Default.Settings)
}

/**
 * Premium Apple-style floating bottom dock for Android Connector.
 *
 * Characteristics:
 * - Floating translucent pill surface positioned cleanly above the bottom edge.
 * - Respects system window insets (gesture nav / safe areas) without obscuring content.
 * - Specular top lighting border & diffuse floating drop shadow.
 * - Subtle illuminated capsule active-state indication with smooth spring physics.
 * - Featherweight GPU-accelerated tactile scale feedback via graphicsLayer (zero jank / 60+ fps).
 * - Minimum 48dp touch targets for comfortable, accurate taps.
 */
@Composable
fun FluxaNavigationBar(
    currentTab: NavigationTab,
    onTabSelected: (NavigationTab) -> Unit,
    modifier: Modifier = Modifier
) {
    // Outer floating container ensuring safe insets and floating margin
    Box(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        // Floating pill dock surface
        Box(
            modifier = Modifier
                .widthIn(max = 480.dp)
                .fillMaxWidth()
                .height(64.dp)
                .shadow(
                    elevation = 16.dp,
                    shape = CircleShape,
                    spotColor = Color(0x99000000),
                    ambientColor = Color(0x4D000000)
                )
                .clip(CircleShape)
                .background(Color(0xE60E1424))
                .border(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            Color(0x33FFFFFF), // Specular light highlight on top edge
                            Color(0x14FFFFFF),
                            Color(0x0806B6D4)  // Very subtle tint at the base
                        )
                    ),
                    shape = CircleShape
                )
        ) {
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                NavigationTab.values().forEach { tab ->
                    val isSelected = tab == currentTab
                    val interactionSource = remember { MutableInteractionSource() }
                    val isPressed by interactionSource.collectIsPressedAsState()

                    // Subtle spring-based micro-interactions
                    val scale by animateFloatAsState(
                        targetValue = when {
                            isPressed -> 0.94f
                            isSelected -> 1.02f
                            else -> 1.0f
                        },
                        animationSpec = spring(
                            dampingRatio = Spring.DampingRatioMediumBouncy,
                            stiffness = Spring.StiffnessMedium
                        ),
                        label = "tabScale_${tab.name}"
                    )

                    // Active capsule background color (subtle translucent cyan highlight)
                    val activeBgColor by animateColorAsState(
                        targetValue = if (isSelected) Color(0x1F22D3EE) else Color.Transparent,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "activeBg_${tab.name}"
                    )

                    // Active border highlight
                    val activeBorderColor by animateColorAsState(
                        targetValue = if (isSelected) Color(0x3322D3EE) else Color.Transparent,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "activeBorder_${tab.name}"
                    )

                    // Icon tint
                    val iconTint by animateColorAsState(
                        targetValue = if (isSelected) FluxaCyanLight else TextMuted,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "iconTint_${tab.name}"
                    )

                    // Text label tint
                    val textTint by animateColorAsState(
                        targetValue = if (isSelected) TextPrimary else TextMuted,
                        animationSpec = spring(stiffness = Spring.StiffnessMediumLow),
                        label = "textTint_${tab.name}"
                    )

                    // Individual interactive navigation item
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .graphicsLayer {
                                scaleX = scale
                                scaleY = scale
                            }
                            .clip(CircleShape)
                            .background(activeBgColor)
                            .border(1.dp, activeBorderColor, CircleShape)
                            .clickable(
                                interactionSource = interactionSource,
                                indication = null,
                                onClick = { onTabSelected(tab) }
                            )
                            .semantics {
                                role = Role.Tab
                                selected = isSelected
                                contentDescription = "${tab.title} tab"
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Icon(
                                imageVector = tab.icon,
                                contentDescription = null,
                                tint = iconTint,
                                modifier = Modifier.size(20.dp)
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = tab.title,
                                style = FluxaTypography.labelSmall.copy(
                                    color = textTint,
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                                    fontSize = 10.sp
                                ),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }
    }
}
