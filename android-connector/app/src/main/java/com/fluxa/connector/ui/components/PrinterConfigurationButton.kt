package com.fluxa.connector.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.PrinterProtocol

@Composable
fun PrinterConfigurationButton(printer: PrinterDeviceItem, onSave: (PrinterProtocol, Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var protocol by remember(printer.protocol) { mutableStateOf(printer.protocol) }
    var width by remember(printer.rasterWidthDots) { mutableIntStateOf(printer.rasterWidthDots) }
    OutlinedButton(onClick = { open = true }, modifier = Modifier.fillMaxWidth()) {
        Text(if (printer.isDefault) "Selected • Configure driver" else "Configure & select printer")
    }
    if (open) AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(printer.name) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("Select only a language supported by this printer. Connection type alone does not identify its driver. Saving selects this printer for unassigned jobs.")
                Spacer(Modifier.height(8.dp))
                PrinterProtocol.entries.filter {
                    it != PrinterProtocol.IPP || printer.connectionType in listOf(PrinterConnectionType.IPP, PrinterConnectionType.NETWORK_IP)
                }.forEach { option ->
                    Row {
                        RadioButton(selected = protocol == option, onClick = { protocol = option })
                        TextButton(onClick = { protocol = option }) { Text(option.label) }
                    }
                }
                if (protocol == PrinterProtocol.ESC_POS) {
                    Text("Confirm the printer's raster width:")
                    listOf(384, 576).forEach { dots ->
                        Row {
                            RadioButton(selected = width == dots, onClick = { width = dots })
                            TextButton(onClick = { width = dots }) { Text("$dots dots") }
                        }
                    }
                }
                if (protocol == PrinterProtocol.PRINT_SERVICE) {
                    Text("Routes jobs through Android's System Print Dialog using installed Play Store printer plugins (e.g., HP Print Service Plugin, Epson Print Enabler, ESC POS USB Print Service).")
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSave(protocol, width); open = false }) { Text("Save & select") } },
        dismissButton = { TextButton(onClick = { open = false }) { Text("Cancel") } }
    )
}
