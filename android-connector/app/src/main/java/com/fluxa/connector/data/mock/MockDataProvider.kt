package com.fluxa.connector.data.mock

import com.fluxa.connector.domain.model.*

object MockDataProvider {

    fun getSampleConnectorInfo(): ConnectorInfo {
        return ConnectorInfo(
            connectorId = "d3b07384-d113-48b9-bb20-b472e389e2c4",
            organizationId = "org_fluxa_central_hub_01",
            organizationName = "Central Apex Print Shop",
            version = "1.0.0-PROD",
            backendUrl = "https://fluxa16.vercel.app",
            hostname = "POS-Terminal-Counter-A",
            ipAddress = "192.168.1.142",
            lastSyncTimestamp = System.currentTimeMillis() - 2000,
            uptimeSeconds = 48290
        )
    }

    fun getSamplePrinters(): List<PrinterDeviceItem> {
        return listOf(
            PrinterDeviceItem(
                id = "prn_01",
                name = "Front Counter - Epson TM-T88VI",
                brand = "Epson",
                model = "TM-T88VI Receipt",
                macAddress = "00:26:AB:44:91:E2",
                ipAddress = "192.168.1.201",
                connectionType = PrinterConnectionType.NETWORK_IP,
                status = PrinterStatus.ONLINE,
                healthPercent = 98,
                paperLevelPercent = 88,
                inkLevelPercent = null, // Thermal
                isDefault = true,
            ),
            PrinterDeviceItem(
                id = "prn_02",
                name = "Office Station - HP LaserJet M404dn",
                brand = "HP",
                model = "LaserJet Pro M404dn",
                macAddress = "E4:E7:49:12:88:AC",
                ipAddress = "192.168.1.205",
                connectionType = PrinterConnectionType.IPP,
                status = PrinterStatus.ONLINE,
                healthPercent = 92,
                paperLevelPercent = 65,
                inkLevelPercent = 74,
                isDefault = false,
            ),
            PrinterDeviceItem(
                id = "prn_03",
                name = "Shipping Bay - Zebra ZD421",
                brand = "Zebra",
                model = "ZD421 Direct Thermal",
                macAddress = "44:00:49:BC:23:55",
                ipAddress = null,
                connectionType = PrinterConnectionType.USB_OTG,
                status = PrinterStatus.ONLINE,
                healthPercent = 100,
                paperLevelPercent = 95,
                inkLevelPercent = null,
                isDefault = false,
            ),
            PrinterDeviceItem(
                id = "prn_04",
                name = "Mobile Cart - Star TSP143III",
                brand = "Star Micronics",
                model = "TSP143III Wireless",
                macAddress = "F8:77:B8:10:99:4A",
                ipAddress = null,
                connectionType = PrinterConnectionType.BLUETOOTH_SPP,
                status = PrinterStatus.MAINTENANCE,
                healthPercent = 75,
                paperLevelPercent = 12,
                inkLevelPercent = null,
                isDefault = false,
            )
        )
    }

    fun getSampleJobs(): List<PrintJobItem> {
        return listOf(
            PrintJobItem(
                id = "FLX-JOB-9821",
                title = "Customer_Invoice_INV-2026-881.pdf",
                state = JobStatus.PRINTING,
                copies = 2,
                pages = 3,
                color = true,
                duplex = true,
                mimeType = "application/pdf",
                fileSizeFormatted = "2.4 MB",
                createdAtFormatted = "1m ago",
                printerName = "Front Counter - Epson TM-T88VI",
                downloadProgress = 0.65f
            ),
            PrintJobItem(
                id = "FLX-JOB-9822",
                title = "Architectural_Blueprint_Rev4.pdf",
                state = JobStatus.PROCESSING,
                copies = 1,
                pages = 12,
                color = true,
                duplex = false,
                mimeType = "application/pdf",
                fileSizeFormatted = "18.8 MB",
                createdAtFormatted = "3m ago",
                printerName = "Office Station - HP LaserJet M404dn",
                downloadProgress = 0.20f
            ),
            PrintJobItem(
                id = "FLX-JOB-9823",
                title = "Waybill_Shipping_Label_USPS.pdf",
                state = JobStatus.QUEUED,
                copies = 1,
                pages = 1,
                color = false,
                duplex = false,
                mimeType = "application/pdf",
                fileSizeFormatted = "140 KB",
                createdAtFormatted = "4m ago",
                printerName = "Shipping Bay - Zebra ZD421",
                downloadProgress = 0f
            ),
            PrintJobItem(
                id = "FLX-JOB-9820",
                title = "Legal_Affidavit_Contract_Signed.pdf",
                state = JobStatus.COMPLETED,
                copies = 1,
                pages = 8,
                color = false,
                duplex = true,
                mimeType = "application/pdf",
                fileSizeFormatted = "4.1 MB",
                createdAtFormatted = "14m ago",
                printerName = "Office Station - HP LaserJet M404dn",
                downloadProgress = 1f
            ),
            PrintJobItem(
                id = "FLX-JOB-9818",
                title = "Damaged_Header_Corrupt.png",
                state = JobStatus.FAILED,
                copies = 1,
                pages = 1,
                color = true,
                duplex = false,
                mimeType = "image/png",
                fileSizeFormatted = "890 KB",
                createdAtFormatted = "28m ago",
                printerName = "Front Counter - Epson TM-T88VI",
                downloadProgress = 0f,
                errorMessage = "SHA-256 Checksum Mismatch"
            )
        )
    }

    fun getSampleLogs(): List<LogEntryItem> {
        return listOf(
            LogEntryItem(
                id = "log_101",
                timestamp = "11:46:02.190",
                level = LogLevel.CLOUD,
                component = "HeartbeatSync",
                message = "Composite telemetry dispatched. 4 printers online, 1 pending job received."
            ),
            LogEntryItem(
                id = "log_102",
                timestamp = "11:46:03.450",
                level = LogLevel.INFO,
                component = "JobLease",
                message = "Job FLX-JOB-9821 atomically claimed. Lease expires in 600s."
            ),
            LogEntryItem(
                id = "log_103",
                timestamp = "11:46:04.110",
                level = LogLevel.CLOUD,
                component = "Downloader",
                message = "Streaming file key: 'blobs/9821.pdf' (2.4 MB). SHA-256 verified."
            ),
            LogEntryItem(
                id = "log_104",
                timestamp = "11:46:05.800",
                level = LogLevel.SPOOLER,
                component = "AndroidSpooler",
                message = "Dispatched 3 pages to Epson TM-T88VI via RAW Port 9100 socket."
            ),
            LogEntryItem(
                id = "log_105",
                timestamp = "11:46:12.300",
                level = LogLevel.WARN,
                component = "DeviceTelemetry",
                message = "Star TSP143III reported low paper roll (< 15% remaining)."
            )
        )
    }
}
