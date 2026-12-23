package com.alphagenesis.mobile.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlphaReleaseUpdateParserTest {
  @Test
  fun comparesSemanticVersionsCorrectly() {
    assertTrue(AlphaReleaseUpdateParser.isNewerVersion("v0.1.8", "0.1.7"))
    assertTrue(AlphaReleaseUpdateParser.isNewerVersion("0.2.0", "0.1.9"))
    assertFalse(AlphaReleaseUpdateParser.isNewerVersion("v0.1.8", "0.1.8"))
    assertFalse(AlphaReleaseUpdateParser.isNewerVersion("0.1.7", "0.1.8"))
  }

  @Test
  fun selectsMobileApkAssetFromGithubReleaseJson() {
    val sampleJson =
      """
      {
        "tag_name": "v0.1.9",
        "draft": false,
        "prerelease": false,
        "body": "Mejoras de voz y escudo móvil",
        "assets": [
          {
            "name": "Alpha-Setup-0.1.9.exe",
            "size": 214000000,
            "browser_download_url": "https://github.com/alphaddiction/alphagenesis/releases/download/v0.1.9/Alpha-Setup-0.1.9.exe"
          },
          {
            "name": "Alpha-Mobile-0.1.9.apk",
            "size": 22500000,
            "browser_download_url": "https://github.com/alphaddiction/alphagenesis/releases/download/v0.1.9/Alpha-Mobile-0.1.9.apk"
          }
        ]
      }
      """.trimIndent()

    val parsed = AlphaReleaseUpdateParser.parseLatestRelease(sampleJson, "0.1.8").getOrThrow()
    assertTrue(parsed is UpdateCheckOutcome.Available)
    val info = (parsed as UpdateCheckOutcome.Available).info
    assertEquals("0.1.9", info.versionName)
    assertEquals("Alpha-Mobile-0.1.9.apk", info.assetName)
    assertEquals(22500000L, info.sizeBytes)
  }

  @Test
  fun returnsUpToDateWhenVersionMatches() {
    val sampleJson =
      """
      {
        "tag_name": "v0.1.8",
        "draft": false,
        "prerelease": false,
        "assets": []
      }
      """.trimIndent()

    val parsed = AlphaReleaseUpdateParser.parseLatestRelease(sampleJson, "0.1.8").getOrThrow()
    assertTrue(parsed is UpdateCheckOutcome.UpToDate)
  }
}
