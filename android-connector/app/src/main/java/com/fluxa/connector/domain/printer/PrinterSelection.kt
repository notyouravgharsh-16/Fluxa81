package com.fluxa.connector.domain.printer

import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterReadinessState
import com.fluxa.connector.domain.model.PrinterStatus

sealed class PrinterSelectionOutcome {
    data class Selected(val printer: PrinterDeviceItem) : PrinterSelectionOutcome()
    data class Unavailable(val errorCode: String, val reason: String) : PrinterSelectionOutcome()
}

/** Never reroute an explicitly selected offline/missing printer to another device. */
fun selectPrinter(selectedName: String?, printers: List<PrinterDeviceItem>): PrinterDeviceItem? {
    val selected = if (selectedName.isNullOrBlank() || selectedName == "Auto Assigned") {
        printers.firstOrNull { it.isDefault }
    } else printers.firstOrNull { it.name == selectedName }
    return selected?.takeIf { it.status == PrinterStatus.ONLINE }
}

/**
 * Capability- and hardware-identity-driven printer selection.
 * Matches explicit target identity (id, MAC, IP, or name) before considering default printer,
 * never rerouting an explicit assignment to a random alternative and refusing unconfigured/ambiguous selection.
 */
fun selectTargetPrinter(
    targetPrinterId: String? = null,
    targetMacAddress: String? = null,
    targetIpAddress: String? = null,
    preferredName: String? = null,
    printers: List<PrinterDeviceItem>
): PrinterSelectionOutcome {
    val hasExplicitName = !preferredName.isNullOrBlank() && preferredName != "Auto Assigned"
    val hasExplicitTarget = !targetPrinterId.isNullOrBlank() ||
        !targetMacAddress.isNullOrBlank() ||
        !targetIpAddress.isNullOrBlank() ||
        hasExplicitName

    if (hasExplicitTarget) {
        val matched = printers.firstOrNull { !targetPrinterId.isNullOrBlank() && it.id == targetPrinterId }
            ?: printers.firstOrNull { !targetMacAddress.isNullOrBlank() && it.macAddress.equals(targetMacAddress, ignoreCase = true) }
            ?: printers.firstOrNull {
                if (targetIpAddress.isNullOrBlank()) return@firstOrNull false
                val targetNorm = targetIpAddress.trim()
                val targetHost = targetNorm.substringBefore(':')
                val targetPort = targetNorm.substringAfter(':', "").toIntOrNull()
                if (targetPort != null) {
                    it.ipAddress.equals(targetHost, ignoreCase = true) && it.port == targetPort
                } else {
                    it.ipAddress.equals(targetNorm, ignoreCase = true)
                }
            }
            ?: printers.firstOrNull { hasExplicitName && it.name.equals(preferredName, ignoreCase = true) }
            ?: return PrinterSelectionOutcome.Unavailable(
                errorCode = "PRINTER_NOT_FOUND",
                reason = "Target printer (${preferredName ?: targetPrinterId ?: targetMacAddress ?: targetIpAddress}) is not currently discovered"
            )
        return validatePrinterCandidate(matched)
    }

    val explicitDefault = printers.firstOrNull { it.isDefault }
    if (explicitDefault != null) {
        return validatePrinterCandidate(explicitDefault)
    }

    val onlineCount = printers.count {
        it.status == PrinterStatus.ONLINE &&
            it.readinessState != PrinterReadinessState.UNSUPPORTED &&
            it.readinessState != PrinterReadinessState.DRIVER_REQUIRED
    }
    return if (onlineCount > 1) {
        PrinterSelectionOutcome.Unavailable(
            errorCode = "PRINTER_AMBIGUOUS",
            reason = "Multiple online printers detected ($onlineCount) and no default printer is configured"
        )
    } else {
        PrinterSelectionOutcome.Unavailable(
            errorCode = "NO_DEFAULT_PRINTER",
            reason = "No default printer configured for unassigned jobs"
        )
    }
}

private fun validatePrinterCandidate(printer: PrinterDeviceItem): PrinterSelectionOutcome {
    return when {
        printer.readinessState == PrinterReadinessState.UNSUPPORTED -> PrinterSelectionOutcome.Unavailable(
            errorCode = "PRINTER_UNSUPPORTED",
            reason = printer.readinessReason ?: "Device '${printer.name}' does not support a printable protocol"
        )
        printer.readinessState == PrinterReadinessState.DRIVER_REQUIRED -> PrinterSelectionOutcome.Unavailable(
            errorCode = "PRINTER_DRIVER_REQUIRED",
            reason = printer.readinessReason ?: "Printer '${printer.name}' requires protocol configuration in Devices"
        )
        printer.status == PrinterStatus.BUSY || printer.readinessState == PrinterReadinessState.BUSY -> PrinterSelectionOutcome.Unavailable(
            errorCode = "PRINTER_BUSY",
            reason = "Printer '${printer.name}' is currently busy"
        )
        printer.status != PrinterStatus.ONLINE -> PrinterSelectionOutcome.Unavailable(
            errorCode = "PRINTER_OFFLINE",
            reason = "Printer '${printer.name}' is ${printer.status.name}"
        )
        else -> PrinterSelectionOutcome.Selected(printer)
    }
}
