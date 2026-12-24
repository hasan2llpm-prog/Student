package com.student.core.data

/** Own pending order metadata only, never card information or public proof URL. */
data class PendingRechargeProof(
    val id: String,
    val diamonds: Int,
    val amountIqd: Int,
    val proofAttached: Boolean
)
