package com.student.feature.home

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Chat
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Email
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material.icons.rounded.SupportAgent
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.student.core.data.NativeRemoteConfig
import java.net.URI
import java.util.Locale

private data class ContactLink(val title: String, val uri: String, val icon: ImageVector, val email: Boolean = false)
private data class LegalDocument(val title: String, val body: String?, val url: String?) {
    val published: Boolean get() = body != null || url != null
}

/**
 * User-facing support details are supplied by Student's official native_ui.settings
 * configuration. Only configured and validated contacts/documents appear; never
 * invent a support recipient or display fabricated policy/terms.
 */
private fun contactLinks(config: NativeRemoteConfig): List<ContactLink> = buildList {
    httpsLink(config.string("settings.support_whatsapp_url"), setOf("wa.me", "api.whatsapp.com"))
        ?.takeIf { link ->
            val parsed = URI(link)
            val phone = if (parsed.host.equals("wa.me", true)) {
                parsed.path.removePrefix("/")
            } else {
                parsed.rawQuery.orEmpty().split('&').firstOrNull { it.startsWith("phone=") }
                    ?.substringAfter("=")
            }
            phone != null && phone.matches(Regex("[1-9][0-9]{7,14}")) &&
                phone.toSet().size > 1 && !phone.matches(Regex("[1-9]0{7,14}")) && !phone.matches(Regex("9640{7,12}"))
        }
        ?.let { add(ContactLink("واتساب", it, Icons.Rounded.Chat)) }

    httpsLink(config.string("settings.support_telegram_url"), setOf("t.me", "telegram.me"))
        ?.takeIf { link ->
            val path = URI(link).path.trim('/')
            path.matches(Regex("[A-Za-z0-9_]{5,32}")) ||
                path.matches(Regex("\\+[A-Za-z0-9_-]{8,}"))
        }
        ?.let { add(ContactLink("تلغرام", it, Icons.Rounded.Chat)) }

    val email = config.string("settings.support_email").trim()
    if (email.length <= 254 && email.matches(Regex("[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}"))) {
        add(ContactLink("البريد الإلكتروني", "mailto:$email", Icons.Rounded.Email, email = true))
    }
}

/** Do not permit custom schemes, user-info spoofing, or non-HTTPS web links. */
private fun httpsLink(raw: String, allowedHosts: Set<String>? = null): String? = runCatching {
    val link = raw.trim()
    val parsed = URI(link)
    val host = parsed.host?.lowercase(Locale.ROOT)
    link.takeIf {
        parsed.scheme.equals("https", true) && !host.isNullOrBlank() &&
            parsed.rawUserInfo == null && (parsed.port == -1 || parsed.port == 443) &&
            (allowedHosts == null || host in allowedHosts)
    }
}.getOrNull()

private fun legalDocument(config: NativeRemoteConfig, title: String, key: String) = LegalDocument(
    title,
    config.string("settings.${key}_text").trim().takeIf { it.isNotBlank() },
    httpsLink(config.string("settings.${key}_url"))
)

private fun openConfiguredLink(context: Context, uri: String, isEmail: Boolean = false): Boolean =
    runCatching {
        // ACTION_SENDTO opens the user's mail composer without sending a message.
        val action = if (isEmail) Intent.ACTION_SENDTO else Intent.ACTION_VIEW
        context.startActivity(Intent(action, Uri.parse(uri)))
    }.isSuccess

@Suppress("DEPRECATION")
@Composable
internal fun SettingsInfoSection(
    canOpenInternalSupport: Boolean,
    onOpenSupport: (() -> Unit)?,
    onError: (String) -> Unit
) {
    val context = LocalContext.current
    val config = LocalNativeRemoteConfig.current
    val links = remember(config) { contactLinks(config) }
    val documents = remember(config) {
        listOf(
            legalDocument(config, "سياسة الخصوصية", "privacy_policy"),
            legalDocument(config, "شروط الاستخدام", "terms_of_use")
        )
    }
    // Read installed package metadata: the beta's version suffix is preserved.
    val installedVersionName = remember(context) {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull()
    }
    val appIcon = remember(context) {
        runCatching {
            // About shows the complete supplied brand artwork, without a launcher mask.
            val brand = context.resources.getIdentifier("student_brand_logo", "drawable", context.packageName)
            (if (brand != 0) context.getDrawable(brand) else null)
                ?: context.applicationInfo.loadIcon(context.packageManager)
        }.getOrNull()
    }
    val appLabel = remember(context) {
        context.applicationInfo.loadLabel(context.packageManager).toString()
    }
    var selectedDocument by remember { mutableStateOf<LegalDocument?>(null) }

    HorizontalDivider()
    Text("تواصل معنا", style = MaterialTheme.typography.titleMedium)
    StudentOutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            links.forEach { link ->
                OutlinedButton(
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        if (!openConfiguredLink(context, link.uri, link.email)) {
                            onError("تعذر فتح رابط التواصل على هذا الجهاز.")
                        }
                    }
                ) {
                    Icon(link.icon, contentDescription = null, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(link.title, modifier = Modifier.weight(1f))
                    Icon(Icons.Rounded.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                }
            }
            if (links.isEmpty()) {
                Text(
                    "لم تعلن إدارة Student قنوات تواصل خارجية معتمدة بعد.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            // Keep the application's existing ticket eligibility rules intact.
            if (canOpenInternalSupport && onOpenSupport != null) {
                Button(onClick = onOpenSupport, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Rounded.SupportAgent, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("الدعم داخل التطبيق")
                }
            } else {
                Text(
                    "طلبات الدعم داخل التطبيق متاحة للحسابات الموثقة.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    Text("معلومات عن التطبيق", style = MaterialTheme.typography.titleMedium)
    StudentOutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                appIcon?.let {
                    AsyncImage(
                        model = it,
                        contentDescription = "شعار التطبيق",
                        modifier = Modifier.size(64.dp),
                        contentScale = ContentScale.Fit
                    )
                }
                Column(Modifier.weight(1f)) {
                    Text(appLabel, style = MaterialTheme.typography.titleMedium)
                    installedVersionName?.let { Text("الإصدار: $it", style = MaterialTheme.typography.bodySmall) }
                }
            }
            Text("منصة تعليمية وتواصل للطلاب والمدرسين لمتابعة المحتوى الدراسي، وتبادل المعرفة والرسائل.")
            HorizontalDivider()
            documents.forEach { document ->
                if (document.published) {
                    TextButton(
                        onClick = { selectedDocument = document },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Rounded.Description, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(document.title, modifier = Modifier.weight(1f))
                    }
                } else {
                    Text(
                        "${document.title}: لم تُنشر الوثيقة رسميًا بعد.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }

    selectedDocument?.let { document ->
        AlertDialog(
            onDismissRequest = { selectedDocument = null },
            title = { Text(document.title) },
            text = {
                Column(
                    Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    document.body?.let { Text(it) }
                    document.url?.let { link ->
                        OutlinedButton(
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                if (!openConfiguredLink(context, link)) {
                                    onError("تعذر فتح الوثيقة على هذا الجهاز.")
                                    selectedDocument = null
                                }
                            }
                        ) {
                            Icon(Icons.Rounded.OpenInNew, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("فتح الوثيقة الرسمية")
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { selectedDocument = null }) { Text("إغلاق") } }
        )
    }
}
