package com.fluxa.connector.printer

import android.content.Context
import android.hardware.usb.*
import com.fluxa.connector.data.printer.transport.UsbOtgPrinterTransport
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.printer.*
import io.mockk.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class UsbRoutingTest {
    @Test fun `USB selects printer interface not earlier scanner endpoint and checks claim result`() = runBlocking {
        val context = mockk<Context>()
        val manager = mockk<UsbManager>()
        val device = mockk<UsbDevice>()
        val connection = mockk<UsbDeviceConnection>(relaxed = true)
        val scanner = mockk<UsbInterface>()
        val printerInterface = mockk<UsbInterface>()
        val out = mockk<UsbEndpoint>()
        every { context.getSystemService(Context.USB_SERVICE) } returns manager
        every { manager.deviceList } returns hashMapOf("usb" to device)
        every { device.deviceName } returns "/dev/bus/usb/001/001"
        every { manager.hasPermission(device) } returns true
        every { manager.openDevice(device) } returns connection
        every { device.interfaceCount } returns 2
        every { device.getInterface(0) } returns scanner
        every { device.getInterface(1) } returns printerInterface
        every { scanner.interfaceClass } returns UsbConstants.USB_CLASS_STILL_IMAGE
        every { printerInterface.interfaceClass } returns UsbConstants.USB_CLASS_PRINTER
        every { printerInterface.endpointCount } returns 1
        every { printerInterface.getEndpoint(0) } returns out
        every { out.direction } returns UsbConstants.USB_DIR_OUT
        every { out.type } returns UsbConstants.USB_ENDPOINT_XFER_BULK
        every { connection.claimInterface(printerInterface, true) } returns false
        val file = Files.createTempFile("usb", ".pdf").toFile()
        file.writeText("%PDF-1.7\nfixture")
        val printer = PrinterDeviceItem("usb", "MFP", "Test", "Test", PrinterConnectionType.USB_OTG,
            PrinterStatus.ONLINE, macAddress = "/dev/bus/usb/001/001")
        try {
            val result = UsbOtgPrinterTransport(context).print("job", file, printer, PrintConfig())
            assertTrue(result is PrintResult.Failure)
            assertTrue((result as PrintResult.Failure).message.contains("Could not claim"))
            verify(exactly = 1) { connection.claimInterface(printerInterface, true) }
            verify(exactly = 0) { scanner.getEndpoint(any()) }
            verify { connection.close() }
        } finally { file.delete() }
    }

    @Test fun `missing Android USB context cannot report online`() = runBlocking {
        val printer = PrinterDeviceItem("usb", "Test", "Test", "Test", PrinterConnectionType.USB_OTG,
            PrinterStatus.ONLINE, macAddress = "missing")
        assertEquals(PrinterStatus.OFFLINE, UsbOtgPrinterTransport().checkStatus(printer))
    }
}
