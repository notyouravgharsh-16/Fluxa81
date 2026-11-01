package com.fluxa.connector.data

import com.fluxa.connector.data.repository.NetworkConnectorRepository
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrinterProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkHeartbeatMappingTest {

    @Test
    fun `maps bluetooth printer metadata into heartbeat payload`() {
        val printer = PrinterDeviceItem(
            id = "bt_00:11:22:33:44:55",
            name = "Epson TM-T20",
            brand = "Epson",
            model = "TM-T20",
            connectionType = PrinterConnectionType.BLUETOOTH_SPP,
            status = PrinterStatus.ONLINE,
            macAddress = "00:11:22:33:44:55",
            protocol = PrinterProtocol.ESC_POS,
            bluetoothClassMajor = 0x0600,
            bluetoothHasRenderService = true,
            bluetoothServiceUuids = setOf("00001101-0000-1000-8000-00805F9B34FB")
        )

        val dto = NetworkConnectorRepository.toPrinterHeartbeatDto(printer)
        assertEquals("BLUETOOTH", dto.connectionType)
        assertEquals("bt_00:11:22:33:44:55", dto.discoveryId)
        assertEquals("ESC_POS", dto.capabilities?.protocol)
        assertEquals(0x0600, dto.capabilities?.bluetoothClassMajor)
        assertTrue(dto.capabilities?.bluetoothHasRenderService == true)
        assertTrue(dto.capabilities?.serviceUuids?.contains("00001101-0000-1000-8000-00805F9B34FB") == true)
    }

    @Test
    fun `maps network printer metadata into heartbeat payload`() {
        val printer = PrinterDeviceItem(
            id = "net_192.168.1.20_631",
            name = "HP OfficeJet Pro",
            brand = "HP",
            model = "IPP Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            status = PrinterStatus.ONLINE,
            macAddress = "192.168.1.20",
            ipAddress = "192.168.1.20",
            port = 631,
            protocol = PrinterProtocol.IPP,
            documentFormats = setOf("application/pdf"),
            secure = true
        )

        val dto = NetworkConnectorRepository.toPrinterHeartbeatDto(printer)
        assertEquals("NETWORK_IP", dto.connectionType)
        assertEquals("192.168.1.20", dto.ipAddress)
        assertEquals(631, dto.capabilities?.port)
        assertEquals("IPP", dto.capabilities?.protocol)
        assertTrue(dto.capabilities?.documentFormats?.contains("application/pdf") == true)
    }
}
