package com.alphagenesis.mobile.network

import com.alphagenesis.mobile.core.ChatMessage
import com.alphagenesis.mobile.core.MessageRole
import com.alphagenesis.mobile.core.PendingAttachment
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AlphaGatewayClientTest {
  private lateinit var server: HttpServer
  private lateinit var baseUrl: String
  private var lastPath: String = ""
  private var lastQuery: String = ""
  private var lastDeviceHeader: String? = null
  private var lastPlatformHeader: String? = null
  private var lastAuthHeader: String? = null

  @Before
  fun setUp() {
    server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    server.start()
    baseUrl = "http://127.0.0.1:${server.address.port}"
  }

  @After
  fun tearDown() {
    server.stop(0)
  }

  @Test
  fun blocksPlaintextNonLocalHttpGatewayUrls() = runTest {
    val client = AlphaGatewayClient()
    val result = client.verifyToken("http://evil-remote.example.com", "ALPHA-TEST-01", "andr_1")
    assertTrue(result.isFailure)
    val err = result.exceptionOrNull() as GatewayException
    assertEquals("INSECURE_URL", err.errorCode)
  }

  @Test
  fun redeemVerifyStreamAndPdfChatWorkWithAndroidHeaders() = runTest {
    server.createContext("/v1/activation/redeem") { exchange ->
      lastPath = exchange.requestURI.path
      lastDeviceHeader = exchange.requestHeaders.getFirst("X-Alpha-Device-Id")
      lastPlatformHeader = exchange.requestHeaders.getFirst("X-Alpha-Platform")
      lastAuthHeader = exchange.requestHeaders.getFirst("Authorization")
      val body =
        """{"ok":true,"valid":true,"plan":"pro","planName":"Alpha Pulse","role":"user","unlimited":false,"dailyLimit":250,"remainingToday":250,"maxDevices":2,"devicesUsed":2}"""
          .toByteArray()
      exchange.sendResponseHeaders(200, body.size.toLong())
      exchange.responseBody.use { it.write(body) }
    }

    server.createContext("/v1/gemini/gemini-2.5-flash:streamGenerateContent") { exchange ->
      lastPath = exchange.requestURI.path
      lastQuery = exchange.requestURI.query.orEmpty()
      lastDeviceHeader = exchange.requestHeaders.getFirst("X-Alpha-Device-Id")
      exchange.responseHeaders.add("X-Alpha-Remaining-Today", "248")
      val sse =
        """
        data: {"candidates":[{"content":{"parts":[{"text":"Sí, Alberto. "}]}}]}

        data: {"candidates":[{"content":{"parts":[{"text":"Todo en orden."}]}}]}

        data: [DONE]

        """.trimIndent().toByteArray()
      exchange.sendResponseHeaders(200, sse.size.toLong())
      exchange.responseBody.use { it.write(sse) }
    }

    server.createContext("/v1/verify") { exchange ->
      val body =
        """{"error":"Dispositivo no autorizado","code":"DEVICE_NOT_AUTHORIZED"}""".toByteArray()
      exchange.sendResponseHeaders(403, body.size.toLong())
      exchange.responseBody.use { it.write(body) }
    }

    server.createContext("/v1/token/self-revoke") { exchange ->
      val body =
        """{"ok":true,"revoked":true,"tokenType":"individual-kv"}""".toByteArray()
      exchange.sendResponseHeaders(200, body.size.toLong())
      exchange.responseBody.use { it.write(body) }
    }

    val client = AlphaGatewayClient()
    val redeemed =
      client.redeemActivation(
        gatewayUrl = baseUrl,
        token = "ALPHA-1234-ABCD",
        username = "Alberto",
        email = "a@test.com",
        deviceId = "andr_pixel9",
        deviceName = "Pixel 9",
      )
    assertTrue(redeemed.isSuccess)
    assertEquals("/v1/activation/redeem", lastPath)
    assertEquals("andr_pixel9", lastDeviceHeader)
    assertEquals("android", lastPlatformHeader)
    assertEquals("Bearer ALPHA-1234-ABCD", lastAuthHeader)
    assertEquals(2, redeemed.getOrThrow().maxDevices)

    val partialUpdates = mutableListOf<String>()
    val streamed =
      client.streamChat(
        gatewayUrl = baseUrl,
        token = "ALPHA-1234-ABCD",
        deviceId = "andr_pixel9",
        model = "gemini-2.5-flash",
        systemPrompt = "Test",
        history = listOf(ChatMessage("1", MessageRole.USER, "Hola", "10:00")),
        userText = "Resume PDF",
        attachment = PendingAttachment("doc.pdf", "application/pdf", "JVBERi0x"),
        onPartialText = { partialUpdates += it },
      )
    assertTrue(streamed.isSuccess)
    assertEquals("alt=sse", lastQuery)
    assertEquals("Sí, Alberto. Todo en orden.", streamed.getOrThrow().text)
    assertEquals(248, streamed.getOrThrow().remainingToday)
    assertEquals(2, partialUpdates.size)

    val revokedVerify = client.verifyToken(baseUrl, "ALPHA-1234-ABCD", "andr_pixel9")
    assertTrue(revokedVerify.isFailure)
    val err = revokedVerify.exceptionOrNull() as GatewayException
    assertTrue(err.locksSession)
    assertEquals(403, err.statusCode)

    val selfRevoke = client.selfRevoke(baseUrl, "ALPHA-1234-ABCD", "andr_pixel9", deviceOnly = false)
    assertTrue(selfRevoke.isSuccess)
    assertTrue(selfRevoke.getOrThrow().revoked)
  }
}
