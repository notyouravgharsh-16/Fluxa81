package com.fluxa.connector.data.spool

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import java.io.File

/**
 * Persists per-job local spool manifests and dispatch attempts across process restarts
 * so multi-file downloads resume safely and post-submission jobs never auto-duplicate.
 */
class LocalJobStateStore(
    prefsProvider: (() -> SharedPreferences)? = null,
    journalFile: File? = null
) {
    constructor(context: Context) : this(
        prefsProvider = { context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) },
        journalFile = File(context.filesDir, JOURNAL_FILE_NAME)
    )

    constructor(directory: File) : this(
        prefsProvider = null,
        journalFile = File(directory, JOURNAL_FILE_NAME)
    )

    enum class DispatchPhase {
        NONE,
        SUBMITTING,
        SUBMITTED_UNCONFIRMED,
        PRINTING,
        COMPLETED,
        FAILED,
        UNCERTAIN
    }

    data class PersistedFileEntry(
        val fileId: String,
        val fileIndex: Int,
        val fileName: String,
        val mimeType: String,
        val fileSize: Long,
        val expectedSha256: String?,
        val calculatedSha256: String,
        val localSpoolPath: String
    )

    data class PersistedJobRecord(
        val jobId: String,
        val printAttemptId: String? = null,
        val spoolerJobId: String? = null,
        val targetPrinterId: String? = null,
        val targetPrinterIdentity: String? = null,
        val dispatchPhase: DispatchPhase = DispatchPhase.NONE,
        val verifiedFiles: List<PersistedFileEntry> = emptyList(),
        val submittedFileCount: Int = 0,
        val totalFileCount: Int = 0,
        val errorCode: String? = null,
        val errorMessage: String? = null,
        val updatedAtMs: Long = System.currentTimeMillis()
    )

    private val gson = Gson()
    private val prefs: SharedPreferences? = prefsProvider?.invoke()
    private val fileTarget: File? = journalFile
    private val lock = Any()

    fun get(jobId: String): PersistedJobRecord? = synchronized(lock) {
        val raw = prefs?.getString(keyFor(jobId), null) ?: readFromDiskMap()[jobId]?.let { gson.toJson(it) }
        return if (raw.isNullOrBlank()) null else try {
            gson.fromJson(raw, PersistedJobRecord::class.java)
        } catch (_: Exception) {
            null
        }
    }

    fun getAll(): List<PersistedJobRecord> = synchronized(lock) {
        if (prefs != null) {
            prefs.all.entries
                .filter { it.key.startsWith(KEY_PREFIX) }
                .mapNotNull { (_, value) ->
                    val raw = value as? String ?: return@mapNotNull null
                    try {
                        gson.fromJson(raw, PersistedJobRecord::class.java)
                    } catch (_: Exception) {
                        null
                    }
                }
        } else {
            readFromDiskMap().values.toList()
        }
    }

    fun saveVerifiedFiles(jobId: String, entries: List<PersistedFileEntry>): PersistedJobRecord = synchronized(lock) {
        val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
        val updated = existing.copy(
            verifiedFiles = entries.sortedBy { it.fileIndex },
            totalFileCount = entries.size,
            updatedAtMs = System.currentTimeMillis()
        )
        persist(updated)
        updated
    }

    fun markSubmitting(
        jobId: String,
        printAttemptId: String,
        targetPrinterId: String?,
        targetPrinterIdentity: String?,
        totalFileCount: Int
    ): PersistedJobRecord = synchronized(lock) {
        val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
        val updated = existing.copy(
            printAttemptId = printAttemptId,
            targetPrinterId = targetPrinterId,
            targetPrinterIdentity = targetPrinterIdentity,
            dispatchPhase = DispatchPhase.SUBMITTING,
            totalFileCount = totalFileCount,
            updatedAtMs = System.currentTimeMillis()
        )
        persist(updated)
        updated
    }

    fun markSubmitted(
        jobId: String,
        submittedFileCount: Int,
        totalFileCount: Int,
        spoolerJobId: String? = null,
        phase: DispatchPhase = DispatchPhase.SUBMITTED_UNCONFIRMED
    ): PersistedJobRecord = synchronized(lock) {
        val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
        val updated = existing.copy(
            spoolerJobId = spoolerJobId ?: existing.spoolerJobId,
            dispatchPhase = phase,
            submittedFileCount = submittedFileCount,
            totalFileCount = totalFileCount,
            errorCode = null,
            errorMessage = null,
            updatedAtMs = System.currentTimeMillis()
        )
        persist(updated)
        updated
    }

    fun markPrinting(jobId: String, spoolerJobId: String? = null): PersistedJobRecord = synchronized(lock) {
        val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
        val updated = existing.copy(
            spoolerJobId = spoolerJobId ?: existing.spoolerJobId,
            dispatchPhase = DispatchPhase.PRINTING,
            errorCode = null,
            errorMessage = null,
            updatedAtMs = System.currentTimeMillis()
        )
        persist(updated)
        updated
    }

    fun markCompleted(jobId: String, spoolerJobId: String? = null): PersistedJobRecord = synchronized(lock) {
        val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
        val updated = existing.copy(
            spoolerJobId = spoolerJobId ?: existing.spoolerJobId,
            dispatchPhase = DispatchPhase.COMPLETED,
            errorCode = null,
            errorMessage = null,
            updatedAtMs = System.currentTimeMillis()
        )
        persist(updated)
        updated
    }

    fun shouldPreventAutoReprint(jobId: String): Boolean = synchronized(lock) {
        val phase = get(jobId)?.dispatchPhase ?: return false
        phase == DispatchPhase.SUBMITTING ||
            phase == DispatchPhase.SUBMITTED_UNCONFIRMED ||
            phase == DispatchPhase.PRINTING ||
            phase == DispatchPhase.COMPLETED ||
            phase == DispatchPhase.UNCERTAIN
    }

    fun markFailed(jobId: String, errorCode: String, errorMessage: String, uncertain: Boolean = false): PersistedJobRecord =
        synchronized(lock) {
            val existing = get(jobId) ?: PersistedJobRecord(jobId = jobId)
            val updated = existing.copy(
                dispatchPhase = if (uncertain) DispatchPhase.UNCERTAIN else DispatchPhase.FAILED,
                errorCode = errorCode,
                errorMessage = errorMessage,
                updatedAtMs = System.currentTimeMillis()
            )
            persist(updated)
            updated
        }

    fun remove(jobId: String) = synchronized(lock) {
        prefs?.edit()?.remove(keyFor(jobId))?.commit()
        fileTarget?.let { target ->
            val current = readFromDiskMap().toMutableMap()
            if (current.remove(jobId) != null) {
                writeDiskMap(target, current)
            }
        }
    }

    fun clearAll() = synchronized(lock) {
        prefs?.let { p ->
            val editor = p.edit()
            p.all.keys.filter { it.startsWith(KEY_PREFIX) }.forEach { editor.remove(it) }
            editor.commit()
        }
        fileTarget?.delete()
    }

    private fun persist(record: PersistedJobRecord) {
        val encoded = gson.toJson(record)
        prefs?.edit()?.putString(keyFor(record.jobId), encoded)?.commit()
        fileTarget?.let { target ->
            val current = readFromDiskMap().toMutableMap()
            current[record.jobId] = record
            writeDiskMap(target, current)
        }
    }

    private fun readFromDiskMap(): Map<String, PersistedJobRecord> {
        val target = fileTarget ?: return emptyMap()
        if (!target.exists() || target.length() == 0L) return emptyMap()
        return try {
            val wrapper = gson.fromJson(target.readText(), JournalSnapshot::class.java)
            wrapper?.jobs.orEmpty()
        } catch (e: Exception) {
            com.fluxa.connector.util.DiagnosticLogger.log(
                level = com.fluxa.connector.util.DiagnosticLogger.Level.ERROR,
                component = "LocalJobStateStore",
                event = "JOURNAL_READ_FAILED",
                details = "Failed to parse ${target.name}: ${e.javaClass.simpleName}: ${e.message}"
            )
            emptyMap()
        }
    }

    private fun writeDiskMap(target: File, map: Map<String, PersistedJobRecord>) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(gson.toJson(JournalSnapshot(map)))
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    private fun keyFor(jobId: String) = "$KEY_PREFIX$jobId"

    private data class JournalSnapshot(
        val jobs: Map<String, PersistedJobRecord> = emptyMap()
    )

    companion object {
        private const val PREFS_NAME = "fluxa_job_journal"
        private const val KEY_PREFIX = "job_"
        private const val JOURNAL_FILE_NAME = "fluxa_job_journal.json"
    }
}
