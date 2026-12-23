package com.fluxa.connector.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrintJobItem
import com.fluxa.connector.ui.theme.*
import java.util.Locale
import java.io.File
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.Image
import androidx.compose.ui.layout.ContentScale

@Composable
fun FluxaJobItem(
    job: PrintJobItem,
    modifier: Modifier = Modifier,
    onCancelClick: () -> Unit = {},
    onRetryClick: () -> Unit = {},
    onPreviewClick: () -> Unit = {},
    onPrintClick: () -> Unit = {},
    isPrinterOnline: Boolean = false
) {
    FluxaGlassCard(
        modifier = modifier.fillMaxWidth(),
        shape = CardShape,
        backgroundColor = Color(0xB30E1424)
    ) {
        Column(
            modifier = Modifier
                .padding(16.dp)
                .fillMaxWidth()
        ) {
            // Header Row: Icon, Title & Status Badge
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(
                                when (job.state) {
                                    JobState.DOWNLOADING, JobState.VERIFYING -> Color(0x1A06B6D4)
                                    JobState.PROCESSING, JobState.READY -> Color(0x1A8B5CF6)
                                    JobState.WAITING_FOR_PRINTER -> Color(0x1AF59E0B)
                                    JobState.COMPLETED -> Color(0x1A10B981)
                                    JobState.FAILED -> Color(0x1AF43F5E)
                                    else -> Color(0x1A64748B)
                                }
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = when (job.state) {
                                JobState.DOWNLOADING -> Icons.Default.CloudDownload
                                JobState.VERIFYING -> Icons.Default.Security
                                JobState.PROCESSING, JobState.READY -> Icons.Default.Print
                                JobState.WAITING_FOR_PRINTER -> Icons.Default.AccessTime
                                JobState.COMPLETED -> Icons.Default.CheckCircle
                                JobState.FAILED -> Icons.Default.ErrorOutline
                                else -> Icons.Default.Description
                            },
                            contentDescription = null,
                            tint = when (job.state) {
                                JobState.DOWNLOADING, JobState.VERIFYING -> FluxaCyan
                                JobState.PROCESSING, JobState.READY -> FluxaViolet
                                JobState.WAITING_FOR_PRINTER -> StatusWarning
                                JobState.COMPLETED -> StatusOnline
                                JobState.FAILED -> StatusError
                                else -> TextSecondary
                            },
                            modifier = Modifier.size(20.dp)
                        )
                    }

                    Column {
                        Text(
                            text = job.title,
                            style = FluxaTypography.titleSmall.copy(
                                fontWeight = FontWeight.SemiBold,
                                color = TextPrimary,
                                fontSize = 14.sp
                            ),
                            maxLines = 1
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = "Job #${job.id.takeLast(6)} • ${job.printerName ?: "Default Printer"}",
                            style = FluxaTypography.bodySmall.copy(
                                color = TextMuted,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        )
                    }
                }

                FluxaJobStatusBadge(
                    state = job.state,
                    isPrinterOnline = isPrinterOnline,
                    isFileAvailable = job.isFileAvailable,
                    isOutcomeUncertain = job.isPhysicalOutcomeUncertain
                )
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Metadata Badges Row: Pages, Copies, Color, Duplex, Size (+ multi-file count)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (job.files.size > 1) {
                    JobMetaTag("${job.files.size} files", Icons.Default.Description)
                }
                JobMetaTag("${job.pages}p", Icons.Default.Layers)
                JobMetaTag("${job.copies}x", Icons.Default.ContentCopy)
                JobMetaTag(if (job.color) "Color" else "B&W", Icons.Default.Palette)
                JobMetaTag(if (job.duplex) "2-Sided" else "1-Sided", Icons.Default.Flip)
                JobMetaTag(job.fileSizeFormatted, Icons.Default.Storage)
            }

            // Download Progress Bar (When DOWNLOADING or PROCESSING)
            if (job.state == JobState.DOWNLOADING || job.state == JobState.VERIFYING) {
                Spacer(modifier = Modifier.height(12.dp))
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = if (job.state == JobState.VERIFYING) "Verifying SHA-256 Checksum..." else "Downloading Binary...",
                            style = FluxaTypography.bodySmall.copy(
                                color = FluxaCyan,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Medium
                            )
                        )
                        val percentInt = (job.downloadProgress * 100).toInt()
                        val sizeDetail = if (job.totalBytes > 0) {
                            val downloadedKb = job.downloadedBytes / 1024
                            val totalKb = job.totalBytes / 1024
                            "$percentInt% ($downloadedKb / $totalKb KB)"
                        } else {
                            "$percentInt%"
                        }
                        Text(
                            text = sizeDetail,
                            style = FluxaTypography.bodySmall.copy(
                                color = TextSecondary,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace
                            )
                        )
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    LinearProgressIndicator(
                        progress = { job.downloadProgress },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(4.dp)
                            .clip(RoundedCornerShape(2.dp)),
                        color = FluxaCyan,
                        trackColor = Color(0x261E293B)
                    )
                }
            }

            // Print Preview for Images
            if (!job.localSpoolPath.isNullOrBlank() && job.mimeType.startsWith("image/")) {
                val file = File(job.localSpoolPath)
                if (file.exists()) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = "PRINT PREVIEW",
                        style = FluxaTypography.labelSmall.copy(
                            color = TextSecondary,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 11.sp
                        )
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Box(Modifier.fillMaxWidth().height(200.dp)) {
                        DocumentPreviewContent(file)
                    }
                }
            }

            // Error Pill (When FAILED)
            if (job.state == JobState.FAILED && !job.errorMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(10.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color(0x1AF43F5E))
                        .border(1.dp, Color(0x33F43F5E), RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = "Error [${job.errorCode ?: "UNKNOWN"}]: ${job.errorMessage}",
                        style = FluxaTypography.bodySmall.copy(
                            color = StatusError,
                            fontSize = 11.sp
                        )
                    )
                }
            }

            // Action Buttons
            val showPreview = job.isFileAvailable || !job.localSpoolPath.isNullOrBlank()
            val hasActions = showPreview || job.state == JobState.FAILED || job.state == JobState.QUEUED || job.state == JobState.RECEIVED || job.state == JobState.READY || job.state == JobState.WAITING_FOR_PRINTER

            if (hasActions) {
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    // Left: Apple-Style Lightweight Preview Action
                    if (showPreview) {
                        Button(
                            onClick = onPreviewClick,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color(0x1F06B6D4),
                                contentColor = FluxaCyan
                            ),
                            shape = RoundedCornerShape(10.dp),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                            modifier = Modifier.height(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Visibility,
                                contentDescription = "Preview",
                                modifier = Modifier.size(15.dp),
                                tint = FluxaCyan
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "Preview",
                                color = FluxaCyan,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    } else {
                        Spacer(modifier = Modifier.weight(1f))
                    }

                    // Right: Print / Retry / Cancel Actions
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (job.state == JobState.READY || job.state == JobState.WAITING_FOR_PRINTER) {
                            if (isPrinterOnline) {
                                Button(
                                    onClick = onPrintClick,
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = StatusOnline,
                                        contentColor = Color.Black
                                    ),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                                    modifier = Modifier.height(34.dp)
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Print,
                                        contentDescription = "Print",
                                        modifier = Modifier.size(15.dp),
                                        tint = Color.Black
                                    )
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = "Print",
                                        color = Color.Black,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            } else {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(Color(0x1AF59E0B))
                                        .border(1.dp, Color(0x33F59E0B), RoundedCornerShape(10.dp))
                                        .padding(horizontal = 10.dp, vertical = 6.dp)
                                ) {
                                    Text(
                                        text = "Waiting for Printer",
                                        color = StatusWarning,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Medium
                                    )
                                }
                            }
                        }

                        if (job.state == JobState.FAILED) {
                            TextButton(
                                onClick = onRetryClick,
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) {
                                Icon(Icons.Default.Refresh, contentDescription = null, tint = FluxaCyan, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("Retry", color = FluxaCyan, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }

                        if (job.state == JobState.QUEUED || job.state == JobState.FAILED) {
                            TextButton(
                                onClick = onCancelClick,
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                            ) {
                                Text("Cancel", color = TextMuted, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun JobMetaTag(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(Color(0x0DFFFFFF))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = TextMuted,
            modifier = Modifier.size(12.dp)
        )
        Text(
            text = label,
            style = FluxaTypography.labelSmall.copy(
                color = TextSecondary,
                fontSize = 10.sp,
                fontWeight = FontWeight.Medium
            )
        )
    }
}
