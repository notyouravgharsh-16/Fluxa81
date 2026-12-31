package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.pwg.PwgRasterEncoder
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.DocumentFormat
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterDriver
import com.fluxa.connector.domain.printer.PrinterProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

class PwgRasterEncoderTest {

    @Test
    fun `PrinterDriver selects image_pwg-raster when IPP printer does not advertise PDF`() {
        val printer = PrinterDeviceItem(
            id = "ipp_consumer",
            name = "HP Smart Tank",
            brand = "HP",
            model = "Smart Tank",
            connectionType = PrinterConnectionType.NETWORK_IP,
            status = PrinterStatus.ONLINE,
            ipAddress = "192.168.1.50",
            port = 631,
            macAddress = "192.168.1.50:631",
            protocol = PrinterProtocol.IPP
        )
        val caps = PrinterCapabilities(
            protocol = PrinterProtocol.IPP,
            documentFormats = setOf("image/pwg-raster", "image/urf", "application/pclm"),
            colorSupported = true,
            duplexSupported = false
        )
        val plan = PrinterDriver.plan(printer, caps, DocumentFormat.PDF, PrintConfig(color = true))
        assertEquals(PrinterProtocol.IPP, plan.protocol)
        assertEquals("image/pwg-raster", plan.outputMimeType)
        assertTrue(plan.convert)
    }

    @Test
    fun `PwgRasterEncoder produces valid RaS2 stream with 1796-byte big-endian page header`() {
        val out = ByteArrayOutputStream()
        out.write(PwgRasterEncoder.SYNC_WORD)
        val pixels = intArrayOf(
            0xFFFFFFFF.toInt(), 0xFFFFFFFF.toInt(), 0xFF000000.toInt(), 0xFFFF0000.toInt(),
            0xFFFFFFFF.toInt(), 0xFFFFFFFF.toInt(), 0xFF000000.toInt(), 0xFFFF0000.toInt()
        )
        PwgRasterEncoder.writePageFromPixels(
            out = out,
            argbPixels = pixels,
            widthPx = 4,
            heightPx = 2,
            dpi = 200,
            pageWidthPts = 595,
            pageHeightPts = 842,
            totalPages = 1,
            useColor = true,
            duplex = false
        )

        val bytes = out.toByteArray()
        assertEquals("RaS2", String(bytes, 0, 4, Charsets.US_ASCII))
        assertTrue(bytes.size > 4 + PwgRasterEncoder.HEADER_SIZE_BYTES)

        val hdr = ByteBuffer.wrap(bytes, 4, PwgRasterEncoder.HEADER_SIZE_BYTES).slice().order(ByteOrder.BIG_ENDIAN)
        assertEquals(200, hdr.getInt(276)) // HWResolution X
        assertEquals(200, hdr.getInt(280)) // HWResolution Y
        assertEquals(4, hdr.getInt(372))   // cupsWidth
        assertEquals(2, hdr.getInt(376))   // cupsHeight
        assertEquals(24, hdr.getInt(388))  // cupsBitsPerPixel
        assertEquals(12, hdr.getInt(392))  // cupsBytesPerLine
        assertEquals(19, hdr.getInt(400))  // sRGB colorspace
        assertEquals(3, hdr.getInt(420))   // cupsNumColors
        assertEquals(1, hdr.getInt(452))   // TotalPageCount

        // Both identical rows compress into a single line-repeat packet (repeatCount - 1 = 1)
        val firstLineRepeat = bytes[4 + PwgRasterEncoder.HEADER_SIZE_BYTES].toInt() and 0xFF
        assertEquals(1, firstLineRepeat)
    }
}
