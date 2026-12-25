package com.student.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UpdateDownloadProgressTest {
    @Test fun knownSizeUsesActualDownloadedBytes() {
        assertEquals(0.25f, UpdateDownloadProgress(downloadedBytes = 25L, totalBytes = 100L).fraction!!, 0.0001f)
    }
    @Test fun unknownSizeNeverShowsInventedPercent() {
        assertNull(UpdateDownloadProgress(downloadedBytes = 25L, totalBytes = -1L).fraction)
        assertNull(UpdateDownloadProgress(downloadedBytes = 0L, totalBytes = 0L).fraction)
    }
    @Test fun percentageIsClamped() {
        assertEquals(1f, UpdateDownloadProgress(downloadedBytes = 110L, totalBytes = 100L).fraction!!, 0.0001f)
    }
}
