package com.fluxa.connector.data.spool

import com.fluxa.connector.domain.spool.SpoolStorage
import java.io.File
import java.io.IOException

class LocalSpoolStorage(
    private val baseDirectory: File
) : SpoolStorage {

    private val spoolDir: File = File(baseDirectory, "spool").apply {
        if (!exists()) {
            mkdirs()
        }
    }

    override fun getSpoolDirectory(): File = spoolDir

    override fun createTempFile(jobId: String): File {
        val sanitizedId = sanitizeJobId(jobId)
        val tempFile = File(spoolDir, "FLUXA_JOB_${sanitizedId}.tmp")
        if (tempFile.exists()) {
            tempFile.delete()
        }
        tempFile.createNewFile()
        return tempFile
    }

    override fun finalizeSpoolFile(jobId: String, tempFile: File, extension: String): File {
        val sanitizedId = sanitizeJobId(jobId)
        val ext = if (extension.startsWith(".")) extension.substring(1) else extension
        val targetFile = File(spoolDir, "FLUXA_JOB_${sanitizedId}.${ext.lowercase()}")

        if (targetFile.exists()) {
            targetFile.delete()
        }

        val success = tempFile.renameTo(targetFile)
        if (!success) {
            // Fallback to copy & delete if atomic rename fails across filesystem boundaries
            tempFile.copyTo(targetFile, overwrite = true)
            tempFile.delete()
        }

        if (!targetFile.exists() || targetFile.length() == 0L) {
            throw IOException("Failed to finalize spool file for job: $jobId")
        }

        return targetFile
    }

    override fun getSpoolFile(jobId: String): File? {
        val sanitizedId = sanitizeJobId(jobId)
        val files = spoolDir.listFiles { _, name ->
            name.startsWith("FLUXA_JOB_${sanitizedId}.") && !name.endsWith(".tmp")
        }
        return files?.firstOrNull { it.exists() && it.length() > 0 }
    }

    override fun deleteSpoolFile(jobId: String): Boolean {
        val sanitizedId = sanitizeJobId(jobId)
        val files = spoolDir.listFiles { _, name ->
            name.startsWith("FLUXA_JOB_${sanitizedId}.")
        }
        var deleted = false
        files?.forEach { f ->
            if (f.exists()) {
                deleted = f.delete() || deleted
            }
        }
        return deleted
    }

    override fun clearAllSpool(): Long {
        var bytesFreed = 0L
        val files = spoolDir.listFiles() ?: return 0L
        for (f in files) {
            val len = f.length()
            if (f.delete()) {
                bytesFreed += len
            }
        }
        return bytesFreed
    }

    override fun getTotalSpoolUsage(): Long {
        val files = spoolDir.listFiles() ?: return 0L
        return files.sumOf { it.length() }
    }

    override fun spoolFileExists(jobId: String): Boolean {
        return getSpoolFile(jobId) != null
    }

    private fun sanitizeJobId(jobId: String): String {
        return jobId.replace(Regex("[^a-zA-Z0-9_-]"), "_")
    }
}
