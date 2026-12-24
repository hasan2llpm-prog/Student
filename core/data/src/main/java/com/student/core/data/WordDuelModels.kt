package com.student.core.data

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/** Only the authenticated player's server-verified eligible mutual friends. */
data class WordDuelFriend(val id:String,val username:String,val fullName:String)

data class WordDuelQuestion(val position: Int, val prompt: String, val choices: List<String>)

data class WordDuelState(
    val id: String,
    val status: String,
    val inviterId: String,
    val inviteeId: String,
    val inviterName: String,
    val inviteeName: String,
    val inviterUsername: String,
    val inviteeUsername: String,
    val inviterScore: Int,
    val inviteeScore: Int,
    val myAnswered: Int,
    val serverNow: Instant,
    val startsAt: Instant?,
    val endsAt: Instant?,
    val inviteExpiresAt: Instant?,
    val question: WordDuelQuestion?,
    val lastCorrect: Boolean?
) {
    fun myScore(userId: String) = if (userId == inviterId) inviterScore else inviteeScore
    fun opponentScore(userId: String) = if (userId == inviterId) inviteeScore else inviterScore
    fun opponentName(userId: String) = if (userId == inviterId) inviteeName else inviterName
    fun opponentUsername(userId: String) = if (userId == inviterId) inviteeUsername else inviterUsername

    companion object {
        fun decode(o: JSONObject): WordDuelState {
            val q = o.optJSONObject("question")?.let { item ->
                val a = item.getJSONArray("choices")
                val choices = (0 until a.length()).map { a.getString(it) }
                require(choices.size == 4 && choices.distinct().size == 4)
                WordDuelQuestion(item.getInt("position"), item.getString("prompt"), choices)
            }
            return WordDuelState(
                o.getString("id"), o.getString("status"), o.getString("inviter_id"), o.getString("invitee_id"),
                o.optString("inviter_name"), o.optString("invitee_name"), o.optString("inviter_username"), o.optString("invitee_username"),
                o.optInt("inviter_score"), o.optInt("invitee_score"), o.optInt("my_answered"),
                featureInstant(o.getString("server_now")) ?: error("Invalid duel clock"),
                featureInstant(o.optString("starts_at")), featureInstant(o.optString("ends_at")),
                featureInstant(o.optString("invite_expires_at")), q,
                if (o.has("last_correct") && !o.isNull("last_correct")) o.optBoolean("last_correct") else null
            )
        }
        fun decode(raw: String) = decode(JSONObject(raw))
        fun decodeLobby(raw: String): List<WordDuelState> {
            val a = JSONArray(raw)
            return (0 until a.length()).map { decode(a.getJSONObject(it)) }
        }
    }
}
