package com.fluxa.connector.domain.printer

import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus

/** Never reroute an explicitly selected offline/missing printer to another device. */
fun selectPrinter(selectedName: String?, printers: List<PrinterDeviceItem>): PrinterDeviceItem? {
    val selected = if (selectedName.isNullOrBlank() || selectedName == "Auto Assigned") {
        printers.firstOrNull { it.isDefault }
    } else printers.firstOrNull { it.name == selectedName }
    return selected?.takeIf { it.status == PrinterStatus.ONLINE }
}
