package com.fluxa.connector.domain.printer

import java.io.File

class PrintPipelineException(val code: String, val stage: String, detail: String, cause: Throwable? = null) :
    Exception("$stage/$code: $detail", cause)

/** File names and cloud MIME labels are hints, never a decoder selection mechanism. */
enum class DocumentFormat(val mimeType: String) {
    PDF("application/pdf"), PNG("image/png"), JPEG("image/jpeg"), WEBP("image/webp"),
    GIF("image/gif"), BMP("image/bmp");

    companion object {
        fun detect(file: File): DocumentFormat {
            if (!file.isFile) throw PrintPipelineException("FILE_MISSING", "DOCUMENT", "Local spool file is missing; download it again.")
            if (file.length() == 0L) throw PrintPipelineException("FILE_EMPTY", "DOCUMENT", "Downloaded document contains zero bytes.")
            val bytes = try { file.inputStream().use { input ->
                val buffer = ByteArray(1024)
                var length = 0
                while (length < buffer.size) {
                    val count = input.read(buffer, length, buffer.size - length)
                    if (count < 0) break
                    length += count
                }
                buffer.copyOf(length)
            } } catch (e: Exception) {
                throw PrintPipelineException("FILE_READ_FAILED", "DOCUMENT", e.message ?: "Cannot read spool file", e)
            }
            fun starts(vararg signature: Int) = bytes.size >= signature.size &&
                signature.indices.all { (bytes[it].toInt() and 255) == signature[it] }
            val header = bytes.toString(Charsets.ISO_8859_1)
            // A PDF marker inside image metadata or an error message is not a PDF header.
            if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return PNG
            if (starts(255, 216, 255)) return JPEG
            if (header.startsWith("RIFF") && header.substring(8.coerceAtMost(header.length)).startsWith("WEBP")) return WEBP
            if (header.startsWith("GIF87a") || header.startsWith("GIF89a")) return GIF
            if (header.startsWith("BM")) return BMP
            val text = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF").trimStart().lowercase()
            if (text.startsWith("<!doctype html") || text.startsWith("<html") || text.startsWith("{") || text.startsWith("[")) {
                throw PrintPipelineException("DOWNLOAD_NOT_DOCUMENT", "DOCUMENT", "The download contains an HTML/JSON response, not a PDF or image. Check the file download endpoint and authorization.")
            }
            // Accommodate PDFs with leading bytes/BOM, after excluding other recognized formats.
            if (header.contains("%PDF-")) return PDF
            throw PrintPipelineException("DOCUMENT_FORMAT_UNSUPPORTED", "DOCUMENT", "Bytes are not a supported PDF, PNG, JPEG, WebP, GIF or BMP document; the extension/MIME label cannot be trusted.")
        }
    }
}
