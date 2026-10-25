package com.fluxa.connector.data.printer.escpos

import java.io.ByteArrayOutputStream

/**
 * Clean, production-grade ESC/POS protocol encoder for thermal receipt and POS printers.
 * Implements standard Epson/Star ESC/POS command sequences.
 */
object EscPosEncoder {

    // ESC @ - Initialize Printer
    val CMD_INIT: ByteArray = byteArrayOf(0x1B, 0x40)

    // LF - Line Feed
    val CMD_LF: ByteArray = byteArrayOf(0x0A)

    /**
     * Initializes the printer hardware and clears print buffer.
     */
    fun initialize(): ByteArray = CMD_INIT.clone()

    /**
     * Feeds [lines] lines of paper.
     */
    fun feedLines(lines: Int = 3): ByteArray {
        val count = lines.coerceIn(1, 255)
        return byteArrayOf(0x1B, 0x64, count.toByte())
    }

    /**
     * Cuts paper (full or partial cut).
     * Standard ESC/POS: GS V 66 0 (Feed and cut)
     */
    fun cutPaper(partial: Boolean = false): ByteArray {
        return byteArrayOf(0x1D, 0x56, if (partial) 0x42 else 0x41, 0x00)
    }

    /**
     * Encodes 1-bit packed monochrome pixel bytes into ESC/POS GS v 0 raster bit-image command.
     *
     * Format:
     * GS v 0 m xL xH yL yH d1...dk
     * m = 0 (Normal mode)
     * xL, xH = Number of bytes in horizontal direction (width / 8)
     * yL, yH = Number of dots in vertical direction (height)
     *
     * @param width Width in dots (must be multiple of 8, e.g., 384 for 58mm or 576 for 80mm).
     * @param height Height in dots.
     * @param packedBitmap 1-bit per pixel packed bytes (1 = black dot, 0 = white dot).
     */
    fun encodeRasterBitmap(width: Int, height: Int, packedBitmap: ByteArray): ByteArray {
        if (width <= 0 || height <= 0 || packedBitmap.isEmpty()) {
            return byteArrayOf()
        }

        val bytesPerRow = (width + 7) / 8
        val expectedBytes = bytesPerRow * height
        val safeData = if (packedBitmap.size < expectedBytes) {
            packedBitmap.copyOf(expectedBytes)
        } else {
            packedBitmap
        }

        val xL = (bytesPerRow and 0xFF).toByte()
        val xH = ((bytesPerRow shr 8) and 0xFF).toByte()
        val yL = (height and 0xFF).toByte()
        val yH = ((height shr 8) and 0xFF).toByte()

        val output = ByteArrayOutputStream(expectedBytes + 16)
        // GS v 0 0
        output.write(byteArrayOf(0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH))
        output.write(safeData, 0, expectedBytes)

        return output.toByteArray()
    }

    /**
     * Converts a 2D Boolean array (true = black dot, false = white dot) into 1-bit packed bytes.
     */
    fun packMonochromePixels(width: Int, height: Int, pixels: (x: Int, y: Int) -> Boolean): ByteArray {
        val bytesPerRow = (width + 7) / 8
        val packed = ByteArray(bytesPerRow * height)

        for (y in 0 until height) {
            for (x in 0 until width) {
                if (pixels(x, y)) {
                    val byteIndex = y * bytesPerRow + (x / 8)
                    val bitOffset = 7 - (x % 8)
                    packed[byteIndex] = (packed[byteIndex].toInt() or (1 shl bitOffset)).toByte()
                }
            }
        }

        return packed
    }

    /**
     * Complete ESC/POS print job generator for a thermal page:
     * Initialize -> Raster Bit Image -> Feed Paper -> Cut Paper
     */
    fun buildThermalPrintJob(
        width: Int,
        height: Int,
        packedBitmap: ByteArray,
        cut: Boolean = true
    ): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(initialize())
        out.write(encodeRasterBitmap(width, height, packedBitmap))
        out.write(feedLines(4))
        if (cut) {
            out.write(cutPaper())
        }
        return out.toByteArray()
    }
}
