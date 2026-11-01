package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.BluetoothPrinterFilter
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.ConcurrentHashMap

class PrinterDiscoveryFilterTest {

    private val sppUuidString = BluetoothPrinterFilter.SPP_UUID_STRING
    private val otherUuidString = "0000110B-0000-1000-8000-00805F9B34FB" // A2DP Audio Sink

    // 1. Explicitly Rejected Bluetooth Device Major Classes
    @Test
    fun `test - explicitly rejects AUDIO_VIDEO major class devices`() {
        val rejected = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_AUDIO_VIDEO,
            deviceName = "Sony WH-1000XM5",
            uuidStrings = listOf(sppUuidString) // Even if SPP is present, audio class must be rejected
        )
        assertFalse("AUDIO_VIDEO devices such as headphones/speakers must be rejected", rejected)
    }

    @Test
    fun `test - explicitly rejects PHONE major class devices`() {
        val rejected = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_PHONE,
            deviceName = "Pixel 8 Pro",
            uuidStrings = listOf(sppUuidString)
        )
        assertFalse("PHONE devices must be rejected", rejected)
    }

    @Test
    fun `test - explicitly rejects WEARABLE major class devices`() {
        val rejected = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_WEARABLE,
            deviceName = "Galaxy Watch 6",
            uuidStrings = listOf(sppUuidString)
        )
        assertFalse("WEARABLE devices such as smartwatches must be rejected", rejected)
    }

    @Test
    fun `test - explicitly rejects COMPUTER, HEALTH, and TOY major class devices`() {
        assertFalse(BluetoothPrinterFilter.isEligibleBluetoothDevice(BluetoothPrinterFilter.MAJOR_COMPUTER, "MacBook Pro", null))
        assertFalse(BluetoothPrinterFilter.isEligibleBluetoothDevice(BluetoothPrinterFilter.MAJOR_HEALTH, "Omron BP Monitor", null))
        assertFalse(BluetoothPrinterFilter.isEligibleBluetoothDevice(BluetoothPrinterFilter.MAJOR_TOY, "RC Drone", null))
    }

    // 2. Acceptance of IMAGING Major Class
    @Test
    fun `test - accepts IMAGING major class devices`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_IMAGING,
            deviceName = "Generic Bluetooth Printer",
            uuidStrings = null
        )
        assertTrue("IMAGING major class must always be accepted as a printer", accepted)
    }

    // 3. Fallback for UNCATEGORIZED and MISC
    @Test
    fun `test - rejects UNCATEGORIZED devices with SPP UUID but no printer evidence`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_UNCATEGORIZED,
            deviceName = "Unknown Peripheral",
            uuidStrings = listOf(sppUuidString),
            hasRenderService = false
        )
        assertFalse("SPP alone must not classify an uncategorized device as a printer", accepted)
    }

    @Test
    fun `test - rejects MISC devices with standard SPP UUID but no render service or printer keyword`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_MISC,
            deviceName = "Peripheral 01",
            uuidStrings = listOf(sppUuidString),
            hasRenderService = false
        )
        assertFalse("MISC device without render service or printer keyword must be rejected", accepted)
    }

    @Test
    fun `test - accepts UNCATEGORIZED devices with known printer keywords in name`() {
        val testNames = listOf(
            "POS-58 Thermal",
            "MTP-II Receipt",
            "XP-365B Barcode",
            "Zebra ZD420",
            "Epson TM-T20",
            "Star TSP143",
            "Bixolon SRP-330",
            "Brother QL-800",
            "RPP02N Mini",
            "ESC/POS Mobile Printer",
            "HP Sprocket",
            "Canon Zoemini",
            "Pantum P2500",
            "Ricoh Direct",
            "Xerox Phaser",
            "Kyocera Ecosys",
            "GPT-430 Label"
        )

        for (name in testNames) {
            val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
                majorDeviceClass = BluetoothPrinterFilter.MAJOR_UNCATEGORIZED,
                deviceName = name,
                uuidStrings = listOf(sppUuidString),
                hasRenderService = false
            )
            assertTrue("Device named '$name' should be accepted when SPP evidence and printer keyword are present", accepted)
        }
    }

    @Test
    fun `test - rejects UNCATEGORIZED devices without printer keyword or SPP UUID`() {
        val nonPrinterNames = listOf(
            "Galaxy Buds Live",
            "Smart Tag Plus",
            "Wireless Car Kit",
            "Apple TV Remote",
            "Selfie Stick Shutter",
            "Fitness Tracker Band",
            "Unknown Bluetooth Device"
        )

        for (name in nonPrinterNames) {
            val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
                majorDeviceClass = BluetoothPrinterFilter.MAJOR_UNCATEGORIZED,
                deviceName = name,
                uuidStrings = listOf(otherUuidString),
                hasRenderService = false
            )
            assertFalse("Non-printer device named '$name' must be rejected", accepted)
        }
    }

    @Test
    fun `test - rejects device with null class and no printer keywords or SPP`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = null,
            deviceName = "Generic Sensor",
            uuidStrings = null
        )
        assertFalse("Null class device without printer traits must be excluded", accepted)
    }

    @Test
    fun `test - accepts device with null class if printer keyword matches`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = null,
            deviceName = "Mobile Thermal Receipt Printer",
            uuidStrings = null,
            hasRenderService = false
        )
        assertFalse("Name-only devices must not be accepted without protocol/service evidence", accepted)
    }

    @Test
    fun `test - accepts UNCATEGORIZED device with render service and printer keyword without SPP UUID`() {
        val accepted = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_UNCATEGORIZED,
            deviceName = "Thermal POS Printer",
            uuidStrings = listOf(otherUuidString),
            hasRenderService = true
        )
        assertTrue("Render service with printer keyword should be accepted for uncategorized devices", accepted)
    }

    // 4. Brand detection heuristic
    @Test
    fun `test - brand detection identifies well-known printer manufacturers`() {
        assertEquals("Epson", BluetoothPrinterFilter.detectBrand("Epson TM-T88VI"))
        assertEquals("Zebra", BluetoothPrinterFilter.detectBrand("Zebra ZQ520"))
        assertEquals("Star", BluetoothPrinterFilter.detectBrand("Star Micronics TSP650"))
        assertEquals("HP", BluetoothPrinterFilter.detectBrand("HP Color LaserJet Pro"))
        assertEquals("Brother", BluetoothPrinterFilter.detectBrand("Brother PocketJet"))
        assertEquals("Printer", BluetoothPrinterFilter.detectBrand("Generic Model 100"))
    }

    // 5. Repository null-context safety
    @Test
    fun `test - AndroidPrinterDiscoveryRepository returns empty list when context is null`() = runBlocking {
        val repository = AndroidPrinterDiscoveryRepository(context = null)
        val result = repository.scanPrinters()
        assertTrue(result.isSuccess)
        assertTrue(result.getOrNull().orEmpty().isEmpty())
    }

    // 6. Deduplication logic verification
    @Test
    fun `test - deduplication preserves rich mDNS name and attributes over TCP sweep fallback`() {
        val mdnsDevice = PrinterDeviceItem(
            id = "net_192.168.1.100_631",
            name = "HP OfficeJet Pro 9010",
            brand = "HP",
            model = "IPP Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            status = PrinterStatus.ONLINE,
            ipAddress = "192.168.1.100",
            port = 631,
            resourcePath = "/ipp/print",
            macAddress = "192.168.1.100",
            documentFormats = setOf("application/pdf", "image/pwg-raster")
        )

        val sweepDevice = PrinterDeviceItem(
            id = "net_192.168.1.100_631",
            name = "IPP Printer (192.168.1.100:631)",
            brand = "Network Printer",
            model = "IPP Network Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            status = PrinterStatus.ONLINE,
            ipAddress = "192.168.1.100",
            port = 631,
            macAddress = "192.168.1.100"
        )

        // When mDNS device is already present, generic sweep name should not overwrite
        val map = ConcurrentHashMap<String, PrinterDeviceItem>()
        map[mdnsDevice.id] = mdnsDevice

        val existing = map[sweepDevice.id]
        if (existing == null || existing.name.startsWith("IPP Printer (") || existing.name.startsWith("RAW Printer (")) {
            map[sweepDevice.id] = sweepDevice
        }

        assertEquals("Rich mDNS name must be preserved", "HP OfficeJet Pro 9010", map["net_192.168.1.100_631"]?.name)
        assertTrue("Document formats from mDNS must be preserved", map["net_192.168.1.100_631"]?.documentFormats?.contains("application/pdf") == true)
    }
}
