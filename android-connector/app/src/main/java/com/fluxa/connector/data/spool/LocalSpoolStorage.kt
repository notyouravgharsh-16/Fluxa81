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

    override fun createTempFileForEntry(jobId: String, fileIndex: Int, fileId: String): File {
        val sanitizedJob = sanitizeJobId(jobId)
        val sanitizedFile = sanitizeJobId(fileId)
        val tempFile = File(spoolDir, "FLUXA_JOB_${sanitizedJob}_F${fileIndex}_${sanitizedFile}.tmp")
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
        return atomicMoveToSpool(jobId, tempFile, targetFile)
    }

    override fun finalizeSpoolFileForEntry(
        jobId: String,
        fileIndex: Int,
        fileId: String,
        tempFile: File,
        extension: String
    ): File {
        val sanitizedJob = sanitizeJobId(jobId)
        val sanitizedFile = sanitizeJobId(fileId)
        val ext = if (extension.startsWith(".")) extension.substring(1) else extension
        val targetFile = File(spoolDir, "FLUXA_JOB_${sanitizedJob}_F${fileIndex}_${sanitizedFile}.${ext.lowercase()}")
        return atomicMoveToSpool(jobId, tempFile, targetFile)
    }

    private fun atomicMoveToSpool(jobId: String, tempFile: File, targetFile: File): File {
        if (!tempFile.exists() || tempFile.length() == 0L) {
            tempFile.delete()
            throw IOException("Cannot finalize missing or empty temporary spool file for job: $jobId")
        }

        if (targetFile.exists()) {
            targetFile.delete()
        }

        val success = tempFile.renameTo(targetFile)
        if (!success) {
            // Stage sibling temp file in destination dir then atomically rename to avoid partial reads
            val siblingTmp = File(targetFile.parentFile, "${targetFile.name}.staging")
            tempFile.copyTo(siblingTmp, overwrite = true)
            tempFile.delete()
            if (!siblingTmp.renameTo(targetFile)) {
                siblingTmp.delete()
                throw IOException("Failed to rename staged spool file for job: $jobId")
            }
        }

        if (!targetFile.exists() || targetFile.length() == 0L) {
            throw IOException("Failed to finalize spool file for job: $jobId")
        }

        return targetFile
    }

    override fun getSpoolFile(jobId: String): File? {
        val sanitizedId = sanitizeJobId(jobId)
        val files = spoolDir.listFiles { _, name ->
            name.startsWith("FLUXA_JOB_${sanitizedId}.") && !name.endsWith(".tmp") && !name.endsWith(".staging")
        }
        return files?.firstOrNull { it.exists() && it.length() > 0 } ?: getSpoolFiles(jobId).firstOrNull()
    }

    override fun getSpoolFileForEntry(jobId: String, fileIndex: Int, fileId: String): File? {
        val sanitizedJob = sanitizeJobId(jobId)
        val sanitizedFile = sanitizeJobId(fileId)
        val prefix = "FLUXA_JOB_${sanitizedJob}_F${fileIndex}_${sanitizedFile}."
        val files = spoolDir.listFiles { _, name ->
            name.startsWith(prefix) && !name.endsWith(".tmp") && !name.endsWith(".staging")
        }
        return files?.firstOrNull { it.exists() && it.length() > 0 }
    }

    override fun getSpoolFiles(jobId: String): List<File> {
        val sanitizedJob = sanitizeJobId(jobId)
        val multiPrefix = "FLUXA_JOB_${sanitizedJob}_F"
        val multiFiles = spoolDir.listFiles { _, name ->
            name.startsWith(multiPrefix) && !name.endsWith(".tmp") && !name.endsWith(".staging")
        }.orEmpty()
            .filter { it.exists() && it.length() > 0 }
            .sortedBy { file ->
                val afterPrefix = file.name.removePrefix(multiPrefix)
                afterPrefix.substringBefore('_').toIntOrNull() ?: Int.MAX_VALUE
            }
        if (multiFiles.isNotEmpty()) return multiFiles

        val single = spoolDir.listFiles { _, name ->
            name.startsWith("FLUXA_JOB_${sanitizedJob}.") && !name.endsWith(".tmp") && !name.endsWith(".staging")
        }?.firstOrNull { it.exists() && it.length() > 0 }
        return listOfNotNull(single)
    }

    override fun deleteSpoolFile(jobId: String): Boolean {
        val sanitizedId = sanitizeJobId(jobId)
        val files = spoolDir.listFiles { _, name ->
            name.startsWith("FLUXA_JOB_${sanitizedId}.") || name.startsWith("FLUXA_JOB_${sanitizedId}_F")
        }
        var deleted = false
        files?.forEach { f ->
            if (f.exists()) {
                deleted = f.delete() || deleted
            }
        }
        return deleted
    }

    override fun purgeOrphanTempFiles(maxAgeMs: Long): Int {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        val orphans = spoolDir.listFiles { _, name ->
            name.endsWith(".tmp") || name.endsWith(".staging")
        }.orEmpty()
        var removed = 0
        for (file in orphans) {
            if (maxAgeMs <= 0L || file.lastModified() <= cutoff) {
                if (file.delete()) removed++
            }
        }
        return removed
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
