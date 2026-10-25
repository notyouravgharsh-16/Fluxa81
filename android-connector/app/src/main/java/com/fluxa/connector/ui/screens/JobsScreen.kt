package com.fluxa.connector.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Description
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrintJobItem
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.theme.*

@Composable
fun JobsScreen(
    jobs: List<PrintJobItem>,
    modifier: Modifier = Modifier,
    isPrinterOnline: Boolean = false,
    onCancelJob: (String) -> Unit = {},
    onRetryJob: (String) -> Unit = {},
    onPrintJob: (String) -> Unit = {}
) {
    var selectedFilterIndex by remember { mutableStateOf(0) }
    var previewJobId by remember { mutableStateOf<String?>(null) }
    val filterTabs = listOf("All", "Active", "Spool", "Done", "Failed")

    val filteredJobs = remember(jobs, selectedFilterIndex) {
        when (selectedFilterIndex) {
            1 -> jobs.filter {
                it.state == JobState.DOWNLOADING || it.state == JobState.VERIFYING ||
                it.state == JobState.CLAIMING || it.state == JobState.CLAIMED ||
                it.state == JobState.QUEUED || it.state == JobState.RECEIVED ||
                it.state == JobState.PRINTING
            }
            2 -> jobs.filter { it.state == JobState.PROCESSING || it.state == JobState.READY || it.state == JobState.WAITING_FOR_PRINTER }
            3 -> jobs.filter { it.state == JobState.COMPLETED }
            4 -> jobs.filter { it.state == JobState.FAILED || it.state == JobState.CANCELLED }
            else -> jobs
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
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column {
                Text(
                    text = "Print Queue & Spool",
                    style = FluxaTypography.titleLarge.copy(
                        fontWeight = FontWeight.Bold,
                        color = TextPrimary,
                        fontSize = 20.sp
                    )
                )
                Text(
                    text = "${jobs.size} Total Jobs Tracked",
                    style = FluxaTypography.bodySmall.copy(
                        color = TextMuted,
                        fontSize = 12.sp
                    )
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        FluxaSegmentedControl(
            items = filterTabs,
            selectedIndex = selectedFilterIndex,
            onItemSelected = { selectedFilterIndex = it },
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(modifier = Modifier.height(16.dp))

        if (filteredJobs.isEmpty()) {
            FluxaEmptyState(
                icon = Icons.Default.Description,
                title = "No Jobs in Queue",
                description = "There are currently no print jobs matching the '${filterTabs[selectedFilterIndex]}' filter.",
                modifier = Modifier.fillMaxSize()
            )
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                contentPadding = PaddingValues(bottom = 80.dp)
            ) {
                items(filteredJobs, key = { it.id }) { job ->
                    FluxaJobItem(
                        job = job,
                        isPrinterOnline = isPrinterOnline,
                        onCancelClick = { onCancelJob(job.id) },
                        onRetryClick = { onRetryJob(job.id) },
                        onPreviewClick = { previewJobId = job.id },
                        onPrintClick = { onPrintJob(job.id) }
                    )
                }
            }
        }

        // Apple-style Full-screen File Preview Modal
        jobs.firstOrNull { it.id == previewJobId }?.let { currentJob ->
            FluxaFilePreviewDialog(
                job = currentJob,
                onDismiss = { previewJobId = null },
                onPrintClick = if (currentJob.state in listOf(JobState.READY, JobState.WAITING_FOR_PRINTER)) ({
                    onPrintJob(currentJob.id)
                    previewJobId = null
                }) else null,
                isPrinterOnline = isPrinterOnline
            )
        }
    }
}
