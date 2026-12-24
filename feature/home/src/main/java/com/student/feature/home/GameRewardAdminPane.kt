package com.student.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.student.core.data.GameRewardRule
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Admin-only configuration, not a wallet screen. The underlying RPC also verifies
 * administrator authority. Saving a rule never toggles the global/mode feature flags,
 * reserves a game round or debits/credits Diamonds.
 */
@Composable
fun GameRewardAdminPane(api: SupabaseApi, session: StudentSession) {
    val scope = rememberCoroutineScope()
    var rules by remember(session.userId) { mutableStateOf<List<GameRewardRule>>(emptyList()) }
    var loading by remember(session.userId) { mutableStateOf(true) }
    var error by remember(session.userId) { mutableStateOf<String?>(null) }

    suspend fun refreshRules() {
        loading = true
        error = null
        withContext(Dispatchers.IO) { api.adminGameRewardRules(session) }
            .onSuccess { rules = it }
            .onFailure { error = gameRewardAdminError(it.message) }
        loading = false
    }

    LaunchedEffect(session.userId) { refreshRules() }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("قواعد مكافآت الألعاب", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant,
            contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                "الجولات الحرة تبقى مجانية. حفظ القواعد لا يشغّل بوابة الألماس ولا يخصم أو يضيف رصيدًا. تتطلب المكافآت مستقبلًا بوابة الألماس العامة وبوابة الألعاب وقاعدة خادم مفعّلة.",
                modifier = Modifier.padding(14.dp),
                style = MaterialTheme.typography.bodyMedium
            )
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { failure ->
            Surface(
                modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.errorContainer,
                contentColor = MaterialTheme.colorScheme.onErrorContainer
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(failure, style = MaterialTheme.typography.bodyMedium)
                    TextButton(onClick = { scope.launch { refreshRules() } }, enabled = !loading) {
                        Text("تحديث القواعد")
                    }
                }
            }
        }
        val order = listOf("guess_game", "word_duel", "context_run", "listen_spell")
        rules.sortedBy { order.indexOf(it.modeKey).takeIf { i -> i >= 0 } ?: Int.MAX_VALUE }.forEach { rule ->
            key(rule.modeKey) {
                GameRewardRuleCard(rule = rule, onSave = { edited ->
                    withContext(Dispatchers.IO) { api.adminSaveGameRewardRule(session, edited) }
                }, onSaved = { updated ->
                    rules = rules.map { if (it.modeKey == updated.modeKey) updated else it }
                }, onRefresh = { scope.launch { refreshRules() } })
            }
        }
        if (!loading && error == null && rules.isEmpty()) {
            Text("لا توجد قواعد معاينة من الخادم حاليًا.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun GameRewardRuleCard(
    rule: GameRewardRule,
    onSave: suspend (GameRewardRule) -> Result<GameRewardRule>,
    onSaved: (GameRewardRule) -> Unit,
    onRefresh: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var enabled by remember(rule.updatedAt) { mutableStateOf(rule.enabled && rule.serverCapable) }
    var threshold by remember(rule.updatedAt) { mutableStateOf(rule.rewardThreshold.toString()) }
    var standard by remember(rule.updatedAt) { mutableStateOf(rule.standardReward.toString()) }
    var perfect by remember(rule.updatedAt) { mutableStateOf(rule.perfectReward.toString()) }
    var fifty by remember(rule.updatedAt) { mutableStateOf(rule.fiftyFiftyCost.toString()) }
    var translation by remember(rule.updatedAt) { mutableStateOf(rule.translationCost.toString()) }
    var saving by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    val thresholdValue = threshold.toIntOrNull()
    val standardValue = standard.toIntOrNull()
    val perfectValue = perfect.toIntOrNull()
    val fiftyValue = if (rule.serverCapable) fifty.toIntOrNull() else 0
    val translationValue = if (rule.serverCapable) translation.toIntOrNull() else 0
    val valid = thresholdValue != null && thresholdValue in 1..10 &&
        standardValue != null && standardValue in 0..2 &&
        perfectValue != null && perfectValue in standardValue..2 &&
        fiftyValue != null && fiftyValue in 0..2 && translationValue != null && translationValue in 0..1
    val edited = if (valid) rule.copy(
        enabled = enabled && rule.serverCapable,
        rewardThreshold = thresholdValue!!,
        standardReward = standardValue!!,
        perfectReward = perfectValue!!,
        fiftyFiftyCost = fiftyValue!!,
        translationCost = translationValue!!
    ) else null
    val changed = edited != null && edited != rule

    fun save() {
        val snapshot = edited ?: return
        if (!changed || saving) return
        scope.launch {
            saving = true
            failed = false
            message = null
            onSave(snapshot).onSuccess {
                onSaved(it)
                message = "تم حفظ القاعدة. لم يتغير أي رصيد."
            }.onFailure {
                failed = true
                message = gameRewardAdminError(it.message)
            }
            saving = false
        }
    }

    Card(
        modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp)
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(gameRewardModeName(rule.modeKey), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            if (!rule.serverCapable) {
                Surface(
                    shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.tertiaryContainer,
                    contentColor = MaterialTheme.colorScheme.onTertiaryContainer
                ) {
                    Text("مخطط فقط: نتائج اللعب ليست قابلة للتحقق من الخادم بعد، لذلك لا يمكن تفعيل المكافآت أو الخصم.", Modifier.padding(10.dp), style = MaterialTheme.typography.bodySmall)
                }
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("تفعيل قاعدة المكافأة لاحقًا", fontWeight = FontWeight.SemiBold)
                        Text("بوابات الألماس والألعاب مستقلة عن هذه القاعدة.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Switch(checked = enabled, onCheckedChange = { enabled = it }, enabled = !saving)
                }
            }
            RewardNumberField(threshold, { threshold = it }, "الحد الأدنى للإجابات الصحيحة (1–10)", !saving, 2)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f)) {
                    RewardNumberField(standard, { standard = it }, "مكافأة التأهل (0–2)", !saving, 1)
                }
                Column(Modifier.weight(1f)) {
                    RewardNumberField(perfect, { perfect = it }, "مكافأة 10/10 (0–2)", !saving, 1)
                }
            }
            if (rule.serverCapable) {
                Text("تكلفة المساعدات (ألماسات)", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f)) { RewardNumberField(fifty, { fifty = it }, "50/50 (0–2)", !saving, 1) }
                    Column(Modifier.weight(1f)) { RewardNumberField(translation, { translation = it }, "الترجمة (0–1)", !saving, 1) }
                }
                Text("جولة واحدة مؤهلة يوميًا، بحد أقصى ألماستين كمكافأة. المبالغ المثبتة لا تتغير خلال الجولة.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (!valid) Text("راجع الحدود: مكافأة 10/10 لا تقل عن مكافأة التأهل.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            message?.let { Text(it, color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                if (failed) TextButton(onClick = onRefresh, enabled = !saving) { Text("تحديث") }
                Button(
                    enabled = valid && changed && !saving,
                    onClick = { if (enabled && rule.serverCapable) confirm = true else save() },
                    shape = RoundedCornerShape(16.dp), modifier = Modifier.heightIn(min = 48.dp)
                ) { Text(if (saving) "جارٍ الحفظ..." else "حفظ القاعدة") }
            }
        }
    }

    if (confirm) {
        AlertDialog(
            shape = RoundedCornerShape(16.dp),
            onDismissRequest = { if (!saving) confirm = false },
            title = { Text("حفظ قاعدة المكافأة؟") },
            text = { Text("تنطبق هذه المبالغ على الجولات المستقبلية المؤهلة فقط إذا فُتحت بوابات الألماس والألعاب من الإدارة. لا توجد مراهنة ولا تغيير في الأرصدة عند الحفظ.") },
            confirmButton = { Button(onClick = { confirm = false; save() }, enabled = !saving) { Text("تأكيد الحفظ") } },
            dismissButton = { TextButton(onClick = { confirm = false }, enabled = !saving) { Text("إلغاء") } }
        )
    }
}

@Composable
private fun RewardNumberField(value: String, onChange: (String) -> Unit, label: String, enabled: Boolean, digits: Int) {
    OutlinedTextField(
        value = value,
        onValueChange = { raw -> onChange(raw.filter { it.isDigit() }.take(digits)) },
        label = { Text(label, maxLines = 2) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        enabled = enabled,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth()
    )
}

private fun gameRewardModeName(key: String): String = when (key) {
    "guess_game" -> "خمن الكلمة"
    "word_duel" -> "تحدي الكلمات"
    "context_run" -> "تحدي السياق السريع"
    "listen_spell" -> "استمع واكتب"
    else -> key
}

private fun gameRewardAdminError(raw: String?): String {
    val message = raw.orEmpty().lowercase()
    return when {
        "could not find the function" in message || "does not exist" in message -> "لم تُنشر قواعد مكافآت الألعاب على خادم Beta بعد. تبقى الألعاب مجانية."
        "game_rule_changed_refresh_required" in message -> "حُدّثت القاعدة من جلسة أخرى. حدّث القائمة قبل الحفظ."
        "game_server_verification_not_available" in message -> "لم يُجهّز التحقق من نتائج هذه اللعبة على الخادم بعد."
        "forbidden" in message -> "لا تملك صلاحية تعديل قواعد المكافآت."
        "invalid_game_reward_rule" in message -> "القيم خارج الحدود المسموح بها."
        else -> "تعذر الوصول إلى قواعد المكافآت. حاول تحديث القائمة."
    }
}
