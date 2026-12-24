package com.student.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.student.core.data.StudentProfile
import com.student.core.data.StudentFeature

@Composable
fun MenuScreen(
    profile: StudentProfile?,
    onProfile: () -> Unit,
    onMessages: () -> Unit,
    onEducation: () -> Unit,
    onStudentAi: () -> Unit,
    onFileReader: () -> Unit,
    onGamesHub: () -> Unit,
    onLeisureHub: () -> Unit,
    onYoutubeLearning: () -> Unit,
    onLearnEnglish: () -> Unit,
    onTeacherPortal: () -> Unit,
    onSuggestions: () -> Unit,
    onCommunity: () -> Unit,
    onActivity: () -> Unit,
    onStore: () -> Unit,
    onWallet: () -> Unit,
    onSaved: () -> Unit,
    onNotifications: () -> Unit,
    onAdmin: () -> Unit,
    onSettings: () -> Unit,
    onLogout: () -> Unit
) {
    val manager = LocalStudentFeatureManager.current
    fun visible(feature: StudentFeature) = manager?.isVisible(feature) != false
    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp)
    ) {
        item {
            Card(
                modifier = Modifier.fillMaxWidth().clickable(onClick = onProfile),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant)
            ) {
                Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    StudentAvatar(profile?.fullName ?: "Student", profile?.avatarUrl, profile?.profileFrameUrl, 58.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        StudentName(profile?.fullName ?: "مستخدم", profile?.isVerified == true, profile?.verificationColor, style = MaterialTheme.typography.titleLarge)
                        Text("@${profile?.username ?: "student"}", color = StudentMuted, fontSize = 12.sp)
                        if (!profile?.customBadgeLabel.isNullOrBlank()) {
                            Spacer(Modifier.height(4.dp)); CustomProfileBadge(profile?.customBadgeLabel, profile?.customBadgeColor)
                        }
                        Text("الملف الشخصي", color = StudentBlue, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    Icon(Icons.Rounded.ChevronRight, null, tint = StudentMuted)
                }
            }
        }
        if (visible(StudentFeature.EDUCATION)) item { MenuEntry(Icons.Rounded.School, manager?.label(StudentFeature.EDUCATION, "التعليم") ?: "التعليم", onEducation, manager?.detail(StudentFeature.EDUCATION).orEmpty()) }
        if (visible(StudentFeature.FILE_READER)) {
            item { MenuEntry(Icons.Rounded.MenuBook, manager?.label(StudentFeature.FILE_READER, "قارئ الملفات") ?: "قارئ الملفات", onFileReader, manager?.detail(StudentFeature.FILE_READER).orEmpty()) }
        }
        if (visible(StudentFeature.GAME_HUB)) item { MenuEntry(Icons.Rounded.SportsEsports, manager?.label(StudentFeature.GAME_HUB, "ساحة التحديات") ?: "ساحة التحديات", onGamesHub, manager?.detail(StudentFeature.GAME_HUB).orEmpty()) }
        if (visible(StudentFeature.LEISURE_HUB)) item { MenuEntry(Icons.Rounded.Extension, manager?.label(StudentFeature.LEISURE_HUB, "التسلية التعليمية") ?: "التسلية التعليمية", onLeisureHub, manager?.detail(StudentFeature.LEISURE_HUB).orEmpty()) }
        item { MenuEntry(Icons.Rounded.PlayCircle, "التعلم من فيديو YouTube", onYoutubeLearning) }
        item { MenuEntry(Icons.Rounded.Badge, "نظام المدرس", onTeacherPortal) }
        if (visible(StudentFeature.STORE)) item { MenuEntry(Icons.Rounded.Storefront, manager?.label(StudentFeature.STORE, "المتجر") ?: "المتجر", onStore, manager?.detail(StudentFeature.STORE).orEmpty()) }
        if (visible(StudentFeature.DIAMONDS)) item { MenuEntry(Icons.Rounded.Diamond, manager?.label(StudentFeature.DIAMONDS, "محفظة الألماس") ?: "محفظة الألماس", onWallet, manager?.detail(StudentFeature.DIAMONDS).orEmpty()) }
        item { MenuEntry(Icons.Rounded.Bookmark, "المحفوظات", onSaved) }
        item { MenuEntry(Icons.Rounded.Notifications, "الإشعارات", onNotifications) }
        if (visible(StudentFeature.POSTS)) item { MenuEntry(Icons.Rounded.Groups, manager?.label(StudentFeature.POSTS, "المجتمع") ?: "المجتمع", onCommunity, manager?.detail(StudentFeature.POSTS).orEmpty()) }
        item { MenuEntry(Icons.Rounded.Bolt, "مركز النشاط", onActivity) }
        item { MenuEntry(Icons.Rounded.GroupAdd, "اقتراحات المتابعة", onSuggestions) }
        if (profile?.role.equals("admin", true)) item { MenuEntry(Icons.Rounded.AdminPanelSettings, "لوحة الأدمن", onAdmin) }
        item { MenuEntry(Icons.Rounded.Settings, "الإعدادات", onSettings) }
        item {
            OutlinedButton(
                onClick = onLogout,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(15.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFC62828)),
                border = BorderStroke(1.dp, Color(0xFFF0B9BE))
            ) { Icon(Icons.Rounded.Logout, null); Spacer(Modifier.width(6.dp)); Text("تسجيل الخروج", fontWeight = FontWeight.Bold) }
        }
    }
}

@Composable
private fun MenuEntry(icon: ImageVector, title: String, onClick: () -> Unit, detail: String = "") {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant)
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 62.dp).padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically
        ) {
            Surface(shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                Icon(icon, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.padding(8.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium, color = StudentText)
                if (detail.isNotBlank()) Text(detail, color = StudentMuted, style = MaterialTheme.typography.bodySmall, maxLines = 2)
            }
            Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
