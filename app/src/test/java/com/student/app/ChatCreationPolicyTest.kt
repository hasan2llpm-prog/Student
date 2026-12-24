package com.student.app

import com.student.core.data.canCreateSocialChat
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatCreationPolicyTest {
    @Test fun freeCreationAllowsUnverifiedWithDiamondsHidden() {
        assertTrue(canCreateSocialChat(0, verified=false, admin=false, diamondsAvailable=false))
    }
    @Test fun paidCreationRequiresEligibleAccountAndEnabledWallet() {
        assertFalse(canCreateSocialChat(50, verified=false, admin=false, diamondsAvailable=true))
        assertFalse(canCreateSocialChat(50, verified=true, admin=false, diamondsAvailable=false))
        assertTrue(canCreateSocialChat(50, verified=true, admin=false, diamondsAvailable=true))
    }
    @Test fun missingOrInvalidServerQuoteCannotBeSubmitted() {
        assertFalse(canCreateSocialChat(null, verified=true, admin=true, diamondsAvailable=true))
        assertFalse(canCreateSocialChat(-1, verified=true, admin=true, diamondsAvailable=true))
    }
    @Test fun adminZeroQuoteRemainsAvailable() {
        assertTrue(canCreateSocialChat(0, verified=false, admin=true, diamondsAvailable=false))
    }
}
