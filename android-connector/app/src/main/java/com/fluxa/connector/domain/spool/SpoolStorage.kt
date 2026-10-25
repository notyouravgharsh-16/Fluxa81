package com.fluxa.connector.domain.spool

import java.io.File

/**
 * Spool Storage interface managing isolated disk storage for downloaded print documents.
 */
interface SpoolStorage {
    fun getSpoolDirectory(): File
    fun createTempFile(jobId: String): File
    fun finalizeSpoolFile(jobId: String, tempFile: File, extension: String = "pdf"): File
    fun getSpoolFile(jobId: String): File?
    fun deleteSpoolFile(jobId: String): Boolean
    fun clearAllSpool(): Long
    fun getTotalSpoolUsage(): Long
    fun spoolFileExists(jobId: String): Boolean
}
