@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.openstrudel

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.navigation3.runtime.NavKey
import app.openstrudel.ui.components.*
import app.openstrudel.ui.theme.LocalWaiPalette
import app.openstrudel.ui.theme.OnestFamily
import app.openstrudel.ui.theme.Wai
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable data object ProjectsRoute : NavKey

@Serializable data class ProjectDetailRoute(val home: String, val appId: String) : NavKey

@Composable
fun ProjectsScreen(
    model: HomeViewModel,
    state: AppState,
    back: () -> Unit,
    open: (NavKey) -> Unit,
) {
    val palette = LocalWaiPalette.current
    val uriHandler = LocalUriHandler.current
    var filter by remember { mutableStateOf("all") }

    LaunchedEffect(Unit) {
        model.refreshProjects()
        while (true) {
            delay(if (state.projects.any { it.project.isRunning }) 3000 else 10000)
            model.refreshProjects()
        }
    }

    val filtered = remember(state.projects, filter) {
        state.projects.filter {
            when (filter) {
                "waiting" -> it.project.needsAttention
                "running" -> it.project.isRunning
                else -> true
            }
        }
    }

    val pendingProposals = remember(state.projects) {
        state.projects.flatMap { item -> item.project.pendingProposals.map { Triple(item.homeId, item.project.name, it) } }
    }
    val awaitingShip = remember(state.projects) {
        state.projects.mapNotNull { item ->
            item.project.activeRun?.takeIf { it.isWaitingForShip }?.let { Triple(item.homeId, item.project.name, it) }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Проекты", style = MaterialTheme.typography.headlineSmall) },
                navigationIcon = { BackButton(back) },
                actions = {
                    IconButton(onClick = { model.refreshProjects() }) {
                        Icon(Icons.Rounded.Refresh, "Обновить проекты")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.canvas),
            )
        },
        containerColor = palette.canvas,
    ) { insets ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(insets).consumeWindowInsets(insets).testTag("projects-list"),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (pendingProposals.isNotEmpty() || awaitingShip.isNotEmpty()) {
                item("attention-header") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        WaiStatusSign(WaiSignKind.NeedsYou, size = 15.dp)
                        Text("Ждёт решения", style = MaterialTheme.typography.labelLarge, color = palette.ink)
                    }
                }
                items(pendingProposals, key = { "prop:${it.third.id}" }) { (homeId, appName, prop) ->
                    val busy = prop.id in state.busyProjectIds
                    WaiCard(fill = palette.schoolTint, stroke = palette.school.copy(alpha = 0.45f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            WaiStatusSign(WaiSignKind.NeedsYou, size = 14.dp)
                            Text("$appName · v${prop.version}", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                            Text(prop.provider.uppercase(), style = MaterialTheme.typography.labelSmall, color = palette.schoolInk)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(prop.goal, style = MaterialTheme.typography.bodyMedium, color = palette.ink)
                        Spacer(Modifier.height(4.dp))
                        Text("${prop.repo} · ${prop.targets.joinToString(", ")}", style = MaterialTheme.typography.bodySmall, color = palette.ink2)
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            WaiPrimaryButton("Одобрить и собрать", onClick = { model.decideProposal(homeId, prop.id, prop.version, "approve") }, enabled = !busy)
                            WaiSecondaryButton("Отменить", onClick = { model.decideProposal(homeId, prop.id, prop.version, "cancel") }, enabled = !busy)
                        }
                    }
                }
                items(awaitingShip, key = { "ship:${it.third.id}" }) { (homeId, appName, run) ->
                    val busy = run.id in state.busyProjectIds
                    WaiCard(fill = palette.schoolTint, stroke = palette.school.copy(alpha = 0.45f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            WaiStatusSign(WaiSignKind.NeedsYou, size = 14.dp)
                            Text("$appName готов к выкатке", style = MaterialTheme.typography.titleMedium)
                        }
                        run.diffSummary?.let {
                            Spacer(Modifier.height(6.dp))
                            Text(it, style = MaterialTheme.typography.bodyMedium, color = palette.ink)
                        }
                        Spacer(Modifier.height(8.dp))
                        WaiProgressBar(run.progressFraction, WaiProgressTone.Waiting)
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            WaiPrimaryButton("Выкатить в прод", onClick = { model.shipProjectRun(homeId, run.id) }, enabled = !busy)
                            run.previewUrl?.let { url -> WaiSecondaryButton("Preview", onClick = { uriHandler.openUri(url) }) }
                        }
                    }
                }
            }

            item("filters") {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(CircleShape)
                        .background(palette.paper)
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    listOf("all" to "Все", "waiting" to "Ждут", "running" to "В работе").forEach { (id, title) ->
                        val selected = filter == id
                        Box(
                            Modifier
                                .weight(1f)
                                .heightIn(min = 38.dp)
                                .clip(CircleShape)
                                .background(if (selected) palette.canvas else palette.paper)
                                .clickable { filter = id },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                title,
                                fontFamily = OnestFamily,
                                fontWeight = FontWeight.Medium,
                                color = if (selected) palette.ink else palette.ink2,
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                }
            }

            if (filtered.isEmpty()) {
                item("empty") {
                    WaiCard {
                        Text("Проекты пока не подключены", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(4.dp))
                        Text("Подключите GitHub App или проект на вашем OpenStrudel Home — он появится здесь автоматически.", style = MaterialTheme.typography.bodyMedium, color = palette.ink2)
                    }
                }
            } else {
                items(filtered, key = { it.id }) { item ->
                    val project = item.project
                    WaiCard(
                        modifier = Modifier.clickable { open(ProjectDetailRoute(item.homeId, project.id)) }.testTag("project-${project.id}")
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            val sign = when {
                                project.needsAttention -> WaiSignKind.NeedsYou
                                project.isRunning -> WaiSignKind.Working
                                project.recentRuns.firstOrNull()?.state == "failed" -> WaiSignKind.Failed
                                else -> WaiSignKind.Done
                            }
                            WaiStatusSign(sign, size = 14.dp)
                            Column(Modifier.weight(1f)) {
                                Text(project.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(project.repo, style = MaterialTheme.typography.bodySmall, color = palette.ink2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = palette.ink3)
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                            project.targets.take(4).forEach { target ->
                                Box(
                                    Modifier
                                        .clip(CircleShape)
                                        .background(palette.canvas)
                                        .padding(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(target.badgeLabel, style = MaterialTheme.typography.labelSmall, color = palette.ink)
                                }
                            }
                        }
                        project.activeRun?.let { run ->
                            Spacer(Modifier.height(10.dp))
                            Text("${run.localizedState} · ${run.provider.uppercase()}", style = MaterialTheme.typography.labelSmall, color = if (run.isWaitingForShip) palette.schoolInk else palette.blue)
                            Spacer(Modifier.height(6.dp))
                            WaiProgressBar(run.progressFraction, if (run.isWaitingForShip) WaiProgressTone.Waiting else WaiProgressTone.Working)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ProjectDetailScreen(
    model: HomeViewModel,
    state: AppState,
    route: ProjectDetailRoute,
    back: () -> Unit,
) {
    val palette = LocalWaiPalette.current
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val item = state.projects.firstOrNull { it.homeId == route.home && it.project.id == route.appId }
    val project = item?.project

    var goal by remember(route) { mutableStateOf("") }
    var selectedTargets by remember(route, project?.targets) {
        mutableStateOf(setOfNotNull(project?.targets?.firstOrNull()?.name))
    }
    var provider by remember(route, project?.allowedProviders) {
        mutableStateOf(project?.allowedProviders?.firstOrNull() ?: "codex")
    }
    var submitting by remember { mutableStateOf(false) }
    var rollbackTarget by remember { mutableStateOf<ProjectRun?>(null) }

    val recorder = remember(route) { VoiceCapture(context.applicationContext) }
    var recording by remember(route) { mutableStateOf(false) }
    var transcribing by remember(route) { mutableStateOf(false) }

    fun startVoice() {
        try {
            recorder.start()
            recording = true
        } catch (_: Exception) {
            model.notice("Не удалось начать запись. Проверьте микрофон.")
        }
    }

    fun stopVoice(discard: Boolean = false) {
        val file = recorder.stop(discard)
        recording = false
        if (file != null && !discard) {
            transcribing = true
            scope.launch {
                try {
                    val text = model.transcribeProjectVoice(route.home, file)
                    goal = if (goal.isBlank()) text else "$goal\n$text"
                } catch (e: Exception) {
                    model.notice(friendlyError(e))
                } finally {
                    transcribing = false
                }
            }
        }
    }

    val micPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startVoice() else model.notice("Разрешите микрофон в настройках Android.")
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(project?.name ?: route.appId, style = MaterialTheme.typography.titleLarge) },
                navigationIcon = { BackButton(back) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.canvas),
            )
        },
        containerColor = palette.canvas,
    ) { insets ->
        if (project == null) {
            Box(Modifier.fillMaxSize().padding(insets), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = palette.ink)
            }
            return@Scaffold
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(insets).consumeWindowInsets(insets),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item("header") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${project.repo} · ${project.defaultBranch}", style = MaterialTheme.typography.bodySmall, color = palette.ink2)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        project.devUrl?.let { url -> WaiSecondaryButton("Dev Preview", onClick = { uriHandler.openUri(url) }) }
                        project.prodUrl?.let { url -> WaiSecondaryButton("Production", onClick = { uriHandler.openUri(url) }) }
                    }
                }
            }

            item("composer") {
                WaiCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Что изменить?", style = MaterialTheme.typography.titleMedium)
                            Text(
                                if (recording) "Слушаем…" else if (transcribing) "Распознаём…" else "Голосом или текстом",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (recording) palette.red else palette.ink2,
                            )
                        }
                        FilledIconButton(
                            onClick = {
                                if (recording) stopVoice(false)
                                else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startVoice()
                                else micPerm.launch(Manifest.permission.RECORD_AUDIO)
                            },
                            shape = CircleShape,
                            colors = IconButtonDefaults.filledIconButtonColors(containerColor = palette.red, contentColor = palette.canvas),
                            modifier = Modifier.size(48.dp).testTag("project-voice"),
                        ) {
                            Icon(if (recording) Icons.Rounded.Stop else Icons.Rounded.Mic, "Голосовой ввод")
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = goal,
                        onValueChange = { goal = it },
                        placeholder = { Text("Опишите задачу для проекта") },
                        minLines = 2,
                        maxLines = 6,
                        shape = RoundedCornerShape(Wai.Radius.m),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedContainerColor = palette.canvas,
                            unfocusedContainerColor = palette.canvas,
                            unfocusedBorderColor = palette.ring,
                            focusedBorderColor = palette.ink,
                        ),
                        modifier = Modifier.fillMaxWidth().testTag("project-goal"),
                    )
                    if (project.targets.isNotEmpty()) {
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                            project.targets.forEach { target ->
                                val on = target.name in selectedTargets
                                Box(
                                    Modifier
                                        .clip(CircleShape)
                                        .background(if (on) palette.dark else palette.canvas)
                                        .clickable {
                                            selectedTargets = if (on && selectedTargets.size > 1) selectedTargets - target.name else selectedTargets + target.name
                                        }
                                        .padding(horizontal = 12.dp, vertical = 8.dp)
                                ) {
                                    Text("${target.name} · ${target.badgeLabel}", style = MaterialTheme.typography.labelSmall, color = if (on) palette.onDark else palette.ink)
                                }
                            }
                        }
                    }
                    if (project.allowedProviders.size > 1) {
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            project.allowedProviders.forEach { p ->
                                val on = provider == p
                                Box(
                                    Modifier
                                        .weight(1f)
                                        .clip(CircleShape)
                                        .background(if (on) palette.dark else palette.canvas)
                                        .clickable { provider = p }
                                        .padding(vertical = 8.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(if (p == "claude") "Claude Code" else "Codex", style = MaterialTheme.typography.labelMedium, color = if (on) palette.onDark else palette.ink)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    WaiPrimaryButton(
                        text = if (submitting) "Готовим план…" else "Предложить план",
                        enabled = !submitting && goal.isNotBlank(),
                        modifier = Modifier.fillMaxWidth().testTag("project-propose"),
                        onClick = {
                            submitting = true
                            scope.launch {
                                try {
                                    val targets = selectedTargets.ifEmpty { setOf(project.targets.firstOrNull()?.name ?: "pr") }.toList()
                                    model.proposeProject(route.home, project.id, goal.trim(), targets, provider)
                                    goal = ""
                                } finally {
                                    submitting = false
                                }
                            }
                        },
                    )
                }
            }

            items(project.pendingProposals, key = { "p:${it.id}" }) { prop ->
                val busy = prop.id in state.busyProjectIds
                WaiCard(fill = palette.schoolTint, stroke = palette.school.copy(alpha = 0.45f)) {
                    Text("План v${prop.version} · ${prop.provider.uppercase()}", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(4.dp))
                    Text(prop.goal, style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        WaiPrimaryButton("Одобрить и собрать", onClick = { model.decideProposal(route.home, prop.id, prop.version, "approve") }, enabled = !busy)
                        WaiSecondaryButton("Отменить", onClick = { model.decideProposal(route.home, prop.id, prop.version, "cancel") }, enabled = !busy)
                    }
                }
            }

            items(project.recentRuns, key = { "r:${it.id}" }) { run ->
                val busy = run.id in state.busyProjectIds
                val tone = when (run.state) {
                    "awaiting_ship" -> WaiProgressTone.Waiting
                    "completed" -> WaiProgressTone.Done
                    "failed" -> WaiProgressTone.Failed
                    "rolled_back" -> WaiProgressTone.Idle
                    else -> WaiProgressTone.Working
                }
                WaiCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        WaiStatusSign(
                            when (run.state) {
                                "awaiting_ship" -> WaiSignKind.NeedsYou
                                "completed" -> WaiSignKind.Done
                                "failed" -> WaiSignKind.Failed
                                else -> WaiSignKind.Working
                            },
                            size = 13.dp,
                        )
                        Text(run.localizedState, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                        Text(run.provider.uppercase(), style = MaterialTheme.typography.labelSmall, color = palette.ink2)
                    }
                    Spacer(Modifier.height(8.dp))
                    WaiProgressBar(run.progressFraction, tone)
                    if (run.detail.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(run.detail, style = MaterialTheme.typography.bodySmall, color = palette.ink2)
                    }
                    run.diffSummary?.let {
                        Spacer(Modifier.height(4.dp))
                        Text(it, style = MaterialTheme.typography.bodySmall, color = palette.ink3)
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        if (run.isWaitingForShip) {
                            WaiPrimaryButton("Выкатить в прод", onClick = { model.shipProjectRun(route.home, run.id) }, enabled = !busy)
                        }
                        run.previewUrl?.let { url -> WaiSecondaryButton("Preview", onClick = { uriHandler.openUri(url) }) }
                        run.prodUrl?.let { url -> WaiSecondaryButton("Prod", onClick = { uriHandler.openUri(url) }) }
                        run.pullUrl?.let { url -> WaiSecondaryButton("PR", onClick = { uriHandler.openUri(url) }) }
                        if (run.canRollback) {
                            WaiQuietButton("Откатить", onClick = { rollbackTarget = run }, enabled = !busy)
                        }
                    }
                }
            }
        }
    }

    rollbackTarget?.let { run ->
        AlertDialog(
            onDismissRequest = { rollbackTarget = null },
            title = { Text("Откатить выкатку?") },
            text = { Text("Предыдущая версия будет восстановлена в продакшене или откроется revert PR.") },
            confirmButton = {
                TextButton(onClick = {
                    rollbackTarget = null
                    model.rollbackProjectRun(route.home, run.id, "Owner requested rollback from Android")
                }) { Text("Откатить") }
            },
            dismissButton = { TextButton(onClick = { rollbackTarget = null }) { Text("Отмена") } },
        )
    }
}
