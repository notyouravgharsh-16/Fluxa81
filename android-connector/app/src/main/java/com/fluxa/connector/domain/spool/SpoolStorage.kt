package com.fluxa.connector.domain.spool

import java.io.File

/**
 * Spool Storage interface managing isolated disk storage for downloaded print documents.
 */
interface SpoolStorage {
    fun getSpoolDirectory(): File
    fun createTempFile(jobId: String): File
    fun createTempFileForEntry(jobId: String, fileIndex: Int, fileId: String): File =
        createTempFile("${jobId}_F${fileIndex}_${fileId}")
    fun finalizeSpoolFile(jobId: String, tempFile: File, extension: String = "pdf"): File
    fun finalizeSpoolFileForEntry(
        jobId: String,
        fileIndex: Int,
        fileId: String,
        tempFile: File,
        extension: String = "pdf"
    ): File = finalizeSpoolFile("${jobId}_F${fileIndex}_${fileId}", tempFile, extension)
    fun getSpoolFile(jobId: String): File?
    fun getSpoolFileForEntry(jobId: String, fileIndex: Int, fileId: String): File? =
        getSpoolFile("${jobId}_F${fileIndex}_${fileId}")
    fun getSpoolFiles(jobId: String): List<File> = listOfNotNull(getSpoolFile(jobId))
    fun deleteSpoolFile(jobId: String): Boolean
    fun purgeOrphanTempFiles(maxAgeMs: Long = 10 * 60 * 1000L): Int = 0
    fun clearAllSpool(): Long
    fun getTotalSpoolUsage(): Long
    fun spoolFileExists(jobId: String): Boolean
}
