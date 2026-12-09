package com.student.feature.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Diamond
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.ShoppingBag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.student.core.data.StoreProduct
import com.student.core.data.StudentSession
import com.student.core.data.SupabaseApi
import com.student.core.data.WalletSummary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun StoreHubScreen(
    api: SupabaseApi,
    session: StudentSession,
    initialProductType: String? = null,
    onInitialProductConsumed: () -> Unit = {},
    onProfileRefresh: () -> Unit = {}
) {
    var section by remember(session.userId) { mutableIntStateOf(0) }
    val labels = listOf("المنتجات", "المهام", "المحفظة", "شراء ألماس")
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Text("المتجر", Modifier.padding(start = 18.dp, end = 18.dp, top = 14.dp), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black)
        Text("اختر القسم الذي تريد استخدامه", Modifier.padding(horizontal = 18.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
        LazyVerticalGrid(
            columns = GridCells.Fixed(4),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            items(labels) { label ->
                val index = labels.indexOf(label)
                Card(
                    Modifier.fillMaxWidth().height(66.dp).clickable { section = index },
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.cardColors(containerColor = if (index == section) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
                ) { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, textAlign = androidx.compose.ui.text.style.TextAlign.Center) } }
            }
        }
        HorizontalDivider()
        Box(Modifier.weight(1f)) {
            when (section) {
                0 -> StoreScreen(api, session, initialProductType, onInitialProductConsumed, onProfileRefresh)
                1 -> StoreAdvancedSection(api, session, initialSubTab = 0, onWalletChanged = onProfileRefresh)
                2 -> StoreAdvancedSection(api, session, initialSubTab = 2, onWalletChanged = onProfileRefresh)
                else -> StoreAdvancedSection(api, session, initialSubTab = 1, onWalletChanged = onProfileRefresh)
            }
        }
    }
}

@Composable
fun StoreScreen(
    api: SupabaseApi,
    session: StudentSession,
    initialProductType: String? = null,
    onInitialProductConsumed: () -> Unit = {},
    onProfileRefresh: () -> Unit = {}
) {
    val scope = rememberCoroutineScope()
    var products by remember { mutableStateOf<List<StoreProduct>>(emptyList()) }
    var wallet by remember { mutableStateOf(WalletSummary()) }
    var selected by remember { mutableStateOf<StoreProduct?>(null) }
    var loading by remember { mutableStateOf(true) }
    var buying by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    fun refresh() {
        scope.launch {
            loading = true
            val result = withContext(Dispatchers.IO) {
                api.storeProducts(session) to api.walletSummary(session)
            }
            result.first.onSuccess { products = it }
            result.second.onSuccess { wallet = it }
                .onFailure { message = it.message ?: "تعذر تحميل رصيد المحفظة." }
            loading = false
        }
    }

    LaunchedEffect(session.userId) { refresh() }
    LaunchedEffect(initialProductType, products) {
        val type = initialProductType?.takeIf { it.isNotBlank() } ?: return@LaunchedEffect
        products.firstOrNull { it.productType.equals(type, true) }?.let { selected = it }
        if (products.isNotEmpty()) onInitialProductConsumed()
    }

    selected?.let { product ->
        AlertDialog(
            onDismissRequest = { if (!buying) selected = null },
            title = { Text(product.name, fontWeight = FontWeight.Black) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(product.description.ifBlank { "منتج من متجر Student." }, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (product.allowDiamonds) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.Diamond, null, tint = Color(0xFF2563EB), modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(5.dp))
                            Text("${product.priceDiamonds} ألماسة", fontWeight = FontWeight.Bold)
                        }
                    }
                    if (product.allowMoney) Text("${product.priceMoney.toLong()} ${product.currency}", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
                    message?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp) }
                }
            },
            confirmButton = {
                if (product.allowDiamonds) {
                    Button(
                        enabled = !buying && wallet.diamonds >= product.priceDiamonds,
                        onClick = {
                            scope.launch {
                                buying = true
                                message = null
                                val result = withContext(Dispatchers.IO) {
                                    runCatching {
                                        val orderId = api.createStoreOrder(session, product.id, "diamonds").getOrThrow()
                                        api.activateDiamondStoreEntitlement(session, orderId, product.id).getOrThrow()
                                    }
                                }
                                result.onSuccess {
                                    message = "تم الشراء بنجاح."
                                    selected = null
                                    refresh()
                                    onProfileRefresh()
                                }.onFailure { message = it.message ?: "تعذر إتمام الشراء." }
                                buying = false
                            }
                        }
                    ) { Text(if (buying) "جارٍ التنفيذ..." else "شراء بالألماس") }
                }
            },
            dismissButton = {
                OutlinedButton(onClick = { selected = null }, enabled = !buying) { Text("إغلاق") }
            }
        )
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text("المتجر", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black)
                Text("منتجات ومزايا حسابك", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp)
            }
            IconButton(onClick = { refresh() }, enabled = !loading) { Icon(Icons.Rounded.Refresh, "تحديث") }
        }

        Surface(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            shape = RoundedCornerShape(18.dp),
            color = Color(0xFF172554)
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("رصيد المحفظة", color = Color.White.copy(alpha = .75f), fontSize = 12.sp)
                    Text("${wallet.diamonds}", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Black)
                    Text("ألماسة متاحة", color = Color.White.copy(alpha = .75f), fontSize = 11.sp)
                }
                Icon(Icons.Rounded.Diamond, "الألماس", tint = Color(0xFFFFDF78), modifier = Modifier.size(40.dp))
            }
        }

        Text("المنتجات", Modifier.padding(start = 18.dp, top = 22.dp, bottom = 8.dp), fontWeight = FontWeight.Black, fontSize = 18.sp)

        if (loading && products.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        } else if (products.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("لا توجد منتجات متاحة حالياً.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                items(products, key = { it.id }) { product ->
                    Card(
                        Modifier.fillMaxWidth().clickable { selected = product },
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
                    ) {
                        Column(Modifier.fillMaxWidth().padding(9.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                            Box(Modifier.fillMaxWidth().height(122.dp).clip(RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                                if (!product.imageUrl.isNullOrBlank()) {
                                    AsyncImage(product.imageUrl, product.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                                } else {
                                    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceVariant) {
                                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.ShoppingBag, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(34.dp)) }
                                    }
                                }
                            }
                            Text(product.name, fontWeight = FontWeight.Bold, maxLines = 1, fontSize = 13.sp)
                            if (product.allowDiamonds) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Rounded.Diamond, null, tint = Color(0xFF2563EB), modifier = Modifier.size(14.dp))
                                    Spacer(Modifier.width(3.dp))
                                    Text("${product.priceDiamonds}", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            } else if (product.allowMoney) {
                                Text("${product.priceMoney.toLong()} ${product.currency}", color = MaterialTheme.colorScheme.primary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
    }
}
