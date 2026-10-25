package com.fluxa.connector.pipeline

import com.fluxa.connector.data.download.*
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class DownloadIntegrityTest {
    @Test fun `empty HTTP success is not a printable download`() = runBlocking {
        val server = MockWebServer()
        server.start()
        val file = Files.createTempFile("empty", ".tmp").toFile()
        try {
            server.enqueue(MockResponse().setHeader("Content-Type", "application/pdf").setBody(""))
            val result = FileDownloader(OkHttpClient()).download(server.url("/file").toString(), file)
            assertTrue("Empty response must fail before rendering: $result", result is DownloadResult.Failure)
            assertFalse(file.exists())
        } finally { server.shutdown(); file.delete() }
    }
}
