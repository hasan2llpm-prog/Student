package com.student.app

import com.student.core.data.StudentProfile
import com.student.core.data.StudentProfileIdentity
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StudentProfileIdentityTest {
    private val incomplete = StudentProfile(
        id = "legacy", fullName = "مستخدم", username = "student", email = "",
        bio = "", avatarUrl = null, role = "student", accountStatus = "public",
        profileFrameUrl = null
    )

    private val complete = incomplete.copy(
        fullName = "طالب عراقي", username = "iraq_student", avatarUrl = "https://example.invalid/avatar.jpg",
        governorate = StudentProfileIdentity.governorates.first(), gender = "male", requestedRole = "student",
        identityLockedUntil = "2027-01-24T00:00:00Z", requiresIdentityV2 = true
    )

    @Test fun existingIncompleteProfileRemainsUsable() {
        assertTrue(incomplete.hasRequiredIdentity)
    }

    @Test fun flaggedNewAccountCannotSkipRequiredFields() {
        assertFalse(incomplete.copy(requiresIdentityV2 = true).hasRequiredIdentity)
        assertFalse(complete.copy(gender = "").hasRequiredIdentity)
        assertFalse(complete.copy(avatarUrl = null).hasRequiredIdentity)
        assertFalse(complete.copy(username = "student").hasRequiredIdentity)
        assertFalse(complete.copy(identityLockedUntil = null).hasRequiredIdentity)
        assertFalse(complete.copy(governorate = "invalid").hasRequiredIdentity)
    }

    @Test fun serverFlaggedProfilePassesOnlyWithCompleteIdentity() {
        assertTrue(complete.hasRequiredIdentity)
    }
}
