package com.student.feature.home

import android.net.Uri
import androidx.compose.runtime.*
import com.student.core.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Keeps the profile's paged data and request state separate from its Compose layout. */
internal class ProfileMediaState(
    private val api: SupabaseApi,
    private val session: StudentSession,
    private val userId: String
) {
    companion object { private const val PAGE_SIZE = 30 }

    var posts by mutableStateOf<List<PostItem>>(emptyList())
        private set
    var reels by mutableStateOf<List<ReelItem>>(emptyList())
        private set
    var loadingPosts by mutableStateOf(false)
        private set
    var loadingReels by mutableStateOf(false)
        private set
    var postsError by mutableStateOf<String?>(null)
        private set
    var reelsError by mutableStateOf<String?>(null)
        private set
    var morePosts by mutableStateOf(true)
        private set
    var moreReels by mutableStateOf(true)
        private set
    private var postOffset = 0
    private var reelOffset = 0

    suspend fun loadPosts() {
        if (loadingPosts || !morePosts) return
        loadingPosts = true
        postsError = null
        try {
            val result = withContext(Dispatchers.IO) {
                api.userPosts(session, userId, PAGE_SIZE, offset = postOffset)
            }
            result.onSuccess { page ->
                postOffset += page.size
                posts = (posts + page).distinctBy { it.id }
                morePosts = page.size == PAGE_SIZE
            }.onFailure { postsError = it.message ?: "تعذر تحميل المنشورات." }
        } finally { loadingPosts = false }
    }

    suspend fun loadReels() {
        if (loadingReels || !moreReels) return
        loadingReels = true
        reelsError = null
        try {
            val result = withContext(Dispatchers.IO) {
                api.reels(session, PAGE_SIZE, reelOffset, userId = userId)
            }
            result.onSuccess { page ->
                reelOffset += page.size
                reels = (reels + page).distinctBy { it.id }
                moreReels = page.size == PAGE_SIZE
            }.onFailure { reelsError = it.message ?: "تعذر تحميل الريلز." }
        } finally { loadingReels = false }
    }
}

/** Holds editable values, validation and the distinction between locked/basic and optional data. */
internal class ProfileEditorState(profile: StudentProfile) {
    var fullName by mutableStateOf(profile.fullName)
    var username by mutableStateOf(profile.username)
    var bio by mutableStateOf(profile.bio)
    var governorate by mutableStateOf(profile.governorate)
    var gender by mutableStateOf(profile.gender)
    var requestedRole by mutableStateOf(profile.requestedRole ?: if (profile.role.equals("teacher", true)) "teacher" else "student")
    var schoolName by mutableStateOf(profile.schoolName)
    var universityName by mutableStateOf(profile.universityName)
    var status by mutableStateOf(profile.accountStatus)
    var avatarUri by mutableStateOf<Uri?>(null)

    val cleanUsername: String get() = username.trim().removePrefix("@").lowercase()

    fun changedUsername(profile: StudentProfile): Boolean =
        cleanUsername != profile.username.trim().removePrefix("@").lowercase()

    fun basicChanged(profile: StudentProfile): Boolean =
        fullName.trim() != profile.fullName || changedUsername(profile) ||
            governorate.trim() != profile.governorate || gender != profile.gender ||
            requestedRole != (profile.requestedRole ?: if (profile.role.equals("teacher", true)) "teacher" else "student") ||
            avatarUri != null

    fun validationError(profile: StudentProfile, shortUsernameAllowed: Boolean): String? = when {
        fullName.trim().length !in 2..100 || fullName.trim().lowercase() in setOf("مستخدم","طالب","student") -> "الاسم الكامل مطلوب."
        !StudentProfileIdentity.validUsername(cleanUsername) -> "اسم المستخدم من 3 إلى 30 حرفًا إنجليزيًا أو رقمًا أو شرطة سفلية."
        changedUsername(profile) && cleanUsername.length == 3 && !shortUsernameAllowed -> "اسم المستخدم يجب أن يكون 4 أحرف على الأقل."
        governorate !in StudentProfileIdentity.governorates -> "اختر المحافظة من القائمة."
        gender !in setOf("male", "female") -> "اختر الجنس."
        requestedRole !in setOf("student", "teacher") -> "اختر نوع الحساب."
        avatarUri == null && profile.avatarUrl.isNullOrBlank() -> "اختر صورة شخصية لإكمال البيانات الأساسية."
        else -> null
    }
}
