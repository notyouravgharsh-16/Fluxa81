package com.fluxa.connector.printer

import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import okhttp3.mockwebserver.MockResponse

fun ippCapabilitiesResponse(vararg formats: String): MockResponse {
    val bytes = ByteArrayOutputStream()
    DataOutputStream(bytes).use { out ->
        out.writeShort(0x0200); out.writeShort(0); out.writeInt(1); out.writeByte(4)
        formats.forEachIndexed { index, format ->
            out.writeByte(0x49)
            val name = if (index == 0) "document-format-supported".toByteArray() else byteArrayOf()
            out.writeShort(name.size); out.write(name)
            val value = format.toByteArray(); out.writeShort(value.size); out.write(value)
        }
        out.writeByte(3)
    }
    return MockResponse().setHeader("Content-Type", "application/ipp").setBody(okio.Buffer().write(bytes.toByteArray()))
}
