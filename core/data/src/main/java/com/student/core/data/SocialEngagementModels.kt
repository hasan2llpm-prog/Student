package com.student.core.data

/** Exactly the four privacy-scoped engagement lists supported by the draft server RPCs. */
enum class SocialEngagementTarget(
    internal val rpcName:String,
    internal val idArgument:String,
    internal val dateField:String,
    internal val numericId:Boolean=false
) {
    POST_LIKERS("student_post_likers_v1","p_post_id","liked_at"),
    REEL_LIKERS("student_reel_likers_v1","p_reel_id","liked_at",true),
    POST_COMMENT_REACTORS("student_post_comment_reactors_v1","p_comment_id","reacted_at"),
    REEL_COMMENT_REACTORS("student_reel_comment_reactors_v1","p_comment_id","reacted_at")
}

data class SocialEngagementPerson(
    val userId:String,
    val username:String?,
    val fullName:String?,
    val avatarUrl:String?,
    val reaction:String?,
    val occurredAt:String
)
