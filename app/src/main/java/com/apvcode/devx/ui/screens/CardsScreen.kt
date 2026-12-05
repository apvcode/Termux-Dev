package com.apvcode.devx.ui.screens

import android.content.pm.PackageManager
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MicOff
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.apvcode.devx.R
import com.apvcode.devx.assist.VoiceWarm
import com.apvcode.devx.data.CardImages
import com.apvcode.devx.data.Flashcard
import com.apvcode.devx.data.VoiceDrill
import com.apvcode.devx.data.VoiceInput
import com.apvcode.devx.ui.chat.ChatViewModel
import com.apvcode.devx.ui.components.CircleIconButton
import com.apvcode.devx.ui.components.DevxDialog
import com.apvcode.devx.ui.components.DevxIcons
import com.apvcode.devx.ui.components.DevxTextField
import com.apvcode.devx.ui.components.PillButton
import com.apvcode.devx.ui.components.pressable
import com.apvcode.devx.ui.markdown.MarkdownText
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How one answer is named on its button, in the order of the buttons. */
private val Answers = listOf("again", "hard", "good", "easy")

private enum class CardMode { Due, Quiz, Cram, Deck }

/**
 * Flashcards of a study notebook with 4 local modes:
 * - Due: classic SM-2 spaced repetition (with optional voice drill)
 * - Quiz: 4-option multiple-choice quiz generated locally from other cards in the deck
 * - Cram: drill any/all cards without altering SM-2 intervals
 * - Deck: search, filter by topic, add, edit and delete cards
 */
@Composable
fun CardsScreen(vm: ChatViewModel, name: String, onClose: () -> Unit, onAsk: (String) -> Unit) {
    val info = vm.projectInfo[name]
    if (info == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val tint = Color(info.color).let { if (info.color == 0xFFE6E6E6L) Color(0xFF6C9BE8) else it }
    val haptic = LocalHapticFeedback.current
    var mode by remember { mutableStateOf(CardMode.Due) }

    // Due queue
    val dueQueue = remember { mutableStateListOf<String>().apply { addAll(info.plan.due().map { it.id }) } }
    val dueTotal = remember { dueQueue.size }
    var dueAnswered by remember { mutableIntStateOf(0) }
    val dueCounts = remember { IntArray(4) }
    var dueFlipped by remember { mutableStateOf(false) }
    val dueCard = dueQueue.firstOrNull()?.let { id -> info.plan.cards.firstOrNull { it.id == id } }

    // Cram state
    var cramTopic by remember { mutableStateOf<String?>(null) }
    val cramQueue = remember { mutableStateListOf<String>().apply { addAll(info.plan.cards.map { it.id }) } }
    var cramTotal by remember { mutableIntStateOf(cramQueue.size) }
    var cramDone by remember { mutableIntStateOf(0) }
    var cramFlipped by remember { mutableStateOf(false) }

    fun rebuildCram(topic: String?) {
        cramTopic = topic
        val list = info.plan.cards.filter { topic == null || it.topic.equals(topic, true) }.map { it.id }
        cramQueue.clear()
        cramQueue.addAll(list)
        cramTotal = list.size
        cramDone = 0
        cramFlipped = false
    }

    // Quiz state
    var quizSeed by remember { mutableIntStateOf(0) }
    val quizIds = remember(quizSeed, info.plan.cards.size) { info.plan.cards.shuffled().take(15).map { it.id } }
    var quizIdx by remember(quizSeed) { mutableIntStateOf(0) }
    var quizCorrect by remember(quizSeed) { mutableIntStateOf(0) }
    var quizChosen by remember(quizSeed, quizIdx) { mutableStateOf<String?>(null) }

    // Voice drill (for Due mode)
    val context = LocalContext.current
    val speaker = remember { VoiceWarm.speaker(context) }
    val input = remember { VoiceInput(context) }
    var voice by remember { mutableStateOf(false) }
    var phase by remember { mutableIntStateOf(0) }
    var said by remember { mutableStateOf("") }
    var suggested by remember { mutableStateOf<String?>(null) }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> if (granted) voice = true }
    DisposableEffect(Unit) { onDispose { input.cancel(); speaker.stop() } }
    fun toggleVoice() {
        if (voice) { voice = false; input.cancel(); speaker.stop(); phase = 0; return }
        if (ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) voice = true
        else micPermission.launch(android.Manifest.permission.RECORD_AUDIO)
    }

    fun answerDue(shown: Flashcard, i: Int, result: String) {
        dueCounts[i]++
        dueFlipped = false
        said = ""; suggested = null
        vm.reviewCard(name, shown.id, result)
        dueQueue.removeAt(0)
        if (result == "again") dueQueue.add(shown.id) else dueAnswered++
    }

    LaunchedEffect(voice, dueCard?.id, mode) {
        val shown = dueCard
        if (mode != CardMode.Due || !voice || shown == null) return@LaunchedEffect
        try {
            suspend fun finishSpeaking() { delay(250); var waited = 0; while (speaker.speaking && !speaker.unavailable && waited < 60_000) { delay(150); waited += 150 } }
            phase = 1
            speaker.read(shown.front)
            finishSpeaking()
            phase = 2
            val heard = listen(input, 15_000)
            said = heard
            suggested = VoiceDrill.suggest(heard, shown.back)
            dueFlipped = true
            phase = 3
            speaker.read(shown.back)
            finishSpeaking()
            phase = 4
            val verdict = VoiceDrill.command(listen(input, 8_000))
            val chosen = verdict ?: return@LaunchedEffect
            val i = Answers.indexOf(chosen)
            if (i >= 0) answerDue(shown, i, chosen)
        } finally {
            phase = 0
            input.cancel()
            speaker.stop()
        }
    }

    Column(Modifier.fillMaxSize().background(DevxColors.Bg).statusBarsPadding().navigationBarsPadding()) {
        // Header + Progress
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            CircleIconButton(Icons.Outlined.Close, stringResource(R.string.cd_close), onClose)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(name, style = DevxType.BodyStrong, color = DevxColors.TextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val (cur, tot) = when (mode) {
                    CardMode.Due -> dueAnswered.coerceAtMost(dueTotal) to dueTotal
                    CardMode.Cram -> cramDone.coerceAtMost(cramTotal) to cramTotal
                    CardMode.Quiz -> quizIdx.coerceAtMost(quizIds.size) to quizIds.size
                    CardMode.Deck -> info.plan.cards.size to info.plan.cards.size
                }
                val fraction by animateFloatAsState(if (tot == 0) 1f else cur.toFloat() / tot, spring(dampingRatio = 0.8f, stiffness = 200f), label = "round")
                Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(DevxColors.Outline)) {
                    Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().clip(CircleShape).background(tint))
                }
            }
            when (mode) {
                CardMode.Due -> if (dueTotal > 0) Text("${dueAnswered.coerceAtMost(dueTotal)} / $dueTotal", style = DevxType.Caption, color = DevxColors.TextSecondary)
                CardMode.Cram -> if (cramTotal > 0) Text("${cramDone.coerceAtMost(cramTotal)} / $cramTotal", style = DevxType.Caption, color = DevxColors.TextSecondary)
                CardMode.Quiz -> if (quizIds.isNotEmpty()) Text("${quizIdx.coerceAtMost(quizIds.size)} / ${quizIds.size}", style = DevxType.Caption, color = DevxColors.TextSecondary)
                CardMode.Deck -> Text("${info.plan.cards.size}", style = DevxType.Caption, color = DevxColors.TextSecondary)
            }
            if (mode == CardMode.Due && dueCard != null && input.available()) {
                CircleIconButton(if (voice) Icons.Outlined.Mic else Icons.Outlined.MicOff, stringResource(R.string.drill_voice), { toggleVoice() })
            }
        }

        // Mode switcher pills
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val modes = listOf(
                CardMode.Due to stringResource(R.string.cards_mode_due),
                CardMode.Quiz to stringResource(R.string.cards_mode_quiz),
                CardMode.Cram to stringResource(R.string.cards_mode_cram),
                CardMode.Deck to stringResource(R.string.cards_mode_deck),
            )
            modes.forEach { (m, label) ->
                val active = mode == m
                Text(
                    label,
                    style = DevxType.Caption.copy(fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal),
                    color = if (active) Color.Black else DevxColors.TextSecondary,
                    modifier = Modifier
                        .pressable(scaleTo = 0.95f) {
                            if (voice) { voice = false; input.cancel(); speaker.stop() }
                            mode = m
                            if (m == CardMode.Cram && cramQueue.isEmpty() && info.plan.cards.isNotEmpty()) rebuildCram(cramTopic)
                        }
                        .clip(CircleShape)
                        .background(if (active) tint else DevxColors.Card)
                        .border(1.dp, if (active) Color.Transparent else DevxColors.Outline, CircleShape)
                        .padding(horizontal = 14.dp, vertical = 7.dp),
                )
            }
        }

        Spacer(Modifier.height(6.dp))

        when (mode) {
            CardMode.Due -> {
                if (dueCard == null) {
                    Finished(info.plan.cards.size, dueTotal, dueCounts, info.plan.log.streak(), tint, onClose, onAsk, vm)
                } else {
                    AnimatedContent(
                        targetState = dueCard.id,
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        transitionSpec = {
                            (fadeIn(tween(260, delayMillis = 80)) + slideInHorizontally(spring(dampingRatio = 0.9f, stiffness = 380f)) { it / 3 }) togetherWith
                                (fadeOut(tween(140)) + slideOutHorizontally(tween(260, easing = FastOutSlowInEasing)) { -it / 3 })
                        },
                        label = "card-due",
                    ) { id ->
                        val shown = info.plan.cards.firstOrNull { it.id == id } ?: dueCard
                        Column(Modifier.fillMaxSize().padding(horizontal = 20.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                            Flip(shown, dueFlipped && shown.id == dueCard.id, tint) { dueFlipped = !dueFlipped }
                            if (voice) {
                                val line = when (phase) {
                                    1 -> stringResource(R.string.drill_asking)
                                    2 -> stringResource(R.string.drill_say_answer)
                                    3 -> if (said.isNotBlank()) stringResource(R.string.drill_you_said, said) else stringResource(R.string.drill_no_answer)
                                    4 -> stringResource(R.string.drill_say_verdict)
                                    else -> if (said.isNotBlank()) stringResource(R.string.drill_you_said, said) else ""
                                }
                                if (line.isNotEmpty()) Text(line, style = DevxType.Caption, color = if (phase == 2 || phase == 4) tint else DevxColors.TextSecondary, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                            }
                            if (dueFlipped) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Answers.forEachIndexed { i, result ->
                                        Rise(i, Modifier.weight(1f)) {
                                            AnswerButton(i, result, shown, suggested == result) {
                                                haptic.performHapticFeedback(if (i == 0) HapticFeedbackType.LongPress else HapticFeedbackType.Confirm)
                                                answerDue(shown, i, result)
                                            }
                                        }
                                    }
                                }
                            } else {
                                PillButton(stringResource(R.string.cards_show_answer), onClick = { dueFlipped = true }, container = tint, modifier = Modifier.fillMaxWidth())
                            }
                        }
                    }
                }
            }

            CardMode.Quiz -> {
                QuizModeContent(
                    name = name,
                    cards = info.plan.cards,
                    quizIds = quizIds,
                    quizIdx = quizIdx,
                    quizCorrect = quizCorrect,
                    quizChosen = quizChosen,
                    tint = tint,
                    vm = vm,
                    onChoose = { shown, choice ->
                        if (quizChosen == null) {
                            val ok = choice == shown.back
                            quizChosen = choice
                            if (ok) quizCorrect++
                            vm.reviewCard(name, shown.id, if (ok) "good" else "again")
                            haptic.performHapticFeedback(if (ok) HapticFeedbackType.Confirm else HapticFeedbackType.LongPress)
                        }
                    },
                    onNext = { quizIdx++ },
                    onRestart = { quizSeed++ },
                    onOpenDeck = { mode = CardMode.Deck },
                    onAsk = onAsk,
                )
            }

            CardMode.Cram -> {
                val topics = remember(info.plan.cards.size) {
                    info.plan.cards.map { it.topic.trim() }.filter { it.isNotEmpty() }.distinct()
                }
                if (topics.isNotEmpty()) {
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        TopicFilterChip(stringResource(R.string.cards_topic_all), cramTopic == null, tint) { rebuildCram(null) }
                        topics.forEach { t ->
                            TopicFilterChip(t, cramTopic.equals(t, true), tint) { rebuildCram(t) }
                        }
                    }
                }
                val cramCard = cramQueue.firstOrNull()?.let { id -> info.plan.cards.firstOrNull { it.id == id } }
                if (cramCard == null) {
                    Column(
                        Modifier.weight(1f).fillMaxWidth().padding(28.dp),
                        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(Modifier.size(76.dp).clip(CircleShape).background(tint.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                            Icon(DevxIcons.Check, null, tint = tint, modifier = Modifier.size(38.dp))
                        }
                        Text(
                            if (info.plan.cards.isEmpty()) stringResource(R.string.cards_none_yet) else stringResource(R.string.cards_cram_done),
                            style = DevxType.Title, color = DevxColors.TextPrimary, textAlign = TextAlign.Center,
                            modifier = Modifier.padding(top = 18.dp),
                        )
                        Spacer(Modifier.height(18.dp))
                        if (info.plan.cards.isNotEmpty()) {
                            PillButton(stringResource(R.string.cards_cram_again), onClick = { rebuildCram(cramTopic) }, container = tint, modifier = Modifier.fillMaxWidth())
                        } else {
                            PillButton(stringResource(R.string.cards_make), onClick = { onAsk(vm.cardsMakePrompt()) }, container = tint, modifier = Modifier.fillMaxWidth())
                        }
                    }
                } else {
                    Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Flip(cramCard, cramFlipped, tint) { cramFlipped = !cramFlipped }
                        if (cramFlipped) {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                PillButton(
                                    stringResource(R.string.cards_again),
                                    filled = false,
                                    modifier = Modifier.weight(1f),
                                    onClick = {
                                        cramFlipped = false
                                        cramQueue.removeAt(0)
                                        cramQueue.add(cramCard.id)
                                    },
                                )
                                PillButton(
                                    stringResource(R.string.cards_cram_know),
                                    container = tint,
                                    modifier = Modifier.weight(1f),
                                    onClick = {
                                        cramFlipped = false
                                        cramQueue.removeAt(0)
                                        cramDone++
                                    },
                                )
                            }
                        } else {
                            PillButton(stringResource(R.string.cards_show_answer), onClick = { cramFlipped = true }, container = tint, modifier = Modifier.fillMaxWidth())
                        }
                    }
                }
            }

            CardMode.Deck -> {
                DeckManagerContent(name = name, cards = info.plan.cards, tint = tint, vm = vm, onAsk = onAsk)
            }
        }
    }
}

@Composable
private fun TopicFilterChip(label: String, selected: Boolean, tint: Color, onClick: () -> Unit) {
    Text(
        label,
        style = DevxType.Caption,
        color = if (selected) tint else DevxColors.TextSecondary,
        modifier = Modifier
            .pressable(scaleTo = 0.95f, onClick = onClick)
            .clip(CircleShape)
            .background(if (selected) tint.copy(alpha = 0.16f) else DevxColors.Card)
            .border(1.dp, if (selected) tint.copy(alpha = 0.5f) else DevxColors.Outline, CircleShape)
            .padding(horizontal = 12.dp, vertical = 5.dp),
    )
}

@Composable
private fun ColumnScope.QuizModeContent(
    name: String,
    cards: List<Flashcard>,
    quizIds: List<String>,
    quizIdx: Int,
    quizCorrect: Int,
    quizChosen: String?,
    tint: Color,
    vm: ChatViewModel,
    onChoose: (Flashcard, String) -> Unit,
    onNext: () -> Unit,
    onRestart: () -> Unit,
    onOpenDeck: () -> Unit,
    onAsk: (String) -> Unit,
) {
    val distinctBacks = remember(cards.size) { cards.map { it.back.trim() }.filter { it.isNotEmpty() }.distinct() }
    if (distinctBacks.size < 2) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(R.string.cards_quiz_need_more), style = DevxType.Body, color = DevxColors.TextSecondary, textAlign = TextAlign.Center)
            Spacer(Modifier.height(16.dp))
            if (cards.isEmpty()) PillButton(stringResource(R.string.cards_make), onClick = { onAsk(vm.cardsMakePrompt()) }, container = tint, modifier = Modifier.fillMaxWidth())
            else PillButton(stringResource(R.string.cards_mode_deck), onClick = onOpenDeck, container = tint, modifier = Modifier.fillMaxWidth())
        }
        return
    }
    if (quizIdx >= quizIds.size) {
        val pct = if (quizIds.isEmpty()) 0 else (quizCorrect * 100) / quizIds.size
        Column(Modifier.weight(1f).fillMaxWidth().padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(84.dp).clip(CircleShape).background(tint.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                Text("$pct%", style = DevxType.Title, color = tint)
            }
            Text(stringResource(R.string.cards_quiz_score, quizCorrect, quizIds.size), style = DevxType.Title, color = DevxColors.TextPrimary, modifier = Modifier.padding(top = 18.dp))
            Spacer(Modifier.height(22.dp))
            PillButton(stringResource(R.string.cards_quiz_again), onClick = onRestart, container = tint, modifier = Modifier.fillMaxWidth())
        }
        return
    }
    val card = cards.firstOrNull { it.id == quizIds[quizIdx] }
    if (card == null) {
        LaunchedEffect(quizIdx) { onNext() }
        return
    }
    val options = remember(card.id, quizIdx, cards.size) {
        val sameTopic = cards.filter { it.id != card.id && it.topic.isNotBlank() && it.topic.equals(card.topic, true) && it.back != card.back }.map { it.back }.distinct().shuffled()
        val others = cards.filter { it.id != card.id && it.back != card.back }.map { it.back }.distinct().shuffled()
        val distractors = (sameTopic + others).distinct().take(3)
        (listOf(card.back) + distractors).shuffled()
    }
    Column(
        Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(DevxColors.Card).border(1.dp, tint.copy(alpha = 0.25f), RoundedCornerShape(24.dp)).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(stringResource(R.string.cards_question), style = DevxType.Caption, color = tint)
                if (card.topic.isNotBlank()) Text(card.topic, style = DevxType.Caption, color = DevxColors.TextSecondary)
            }
            if (card.image.isNotEmpty()) CardPicture(card.image, Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(16.dp)))
            MarkdownText(card.front, Modifier.fillMaxWidth())
        }
        options.forEach { opt ->
            val picked = quizChosen == opt
            val isRight = opt == card.back
            val answered = quizChosen != null
            val bg = when {
                !answered -> DevxColors.Card
                isRight -> Color(0xFF7BC47F).copy(alpha = 0.22f)
                picked -> Color(0xFFE8685C).copy(alpha = 0.22f)
                else -> DevxColors.Card.copy(alpha = 0.6f)
            }
            val border = when {
                !answered -> DevxColors.Outline
                isRight -> Color(0xFF7BC47F)
                picked -> Color(0xFFE8685C)
                else -> DevxColors.Outline.copy(alpha = 0.4f)
            }
            Box(
                Modifier.fillMaxWidth()
                    .pressable(enabled = !answered, scaleTo = 0.98f) { onChoose(card, opt) }
                    .clip(RoundedCornerShape(18.dp))
                    .background(bg)
                    .border(1.2.dp, border, RoundedCornerShape(18.dp))
                    .padding(14.dp),
            ) {
                MarkdownText(opt, Modifier.fillMaxWidth())
            }
        }
        if (quizChosen != null) {
            PillButton(stringResource(R.string.cards_quiz_next), onClick = onNext, container = tint, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun ColumnScope.DeckManagerContent(
    name: String,
    cards: List<Flashcard>,
    tint: Color,
    vm: ChatViewModel,
    onAsk: (String) -> Unit,
) {
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var topicFilter by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Flashcard?>(null) }
    val topics = remember(cards.size) { cards.map { it.topic.trim() }.filter { it.isNotEmpty() }.distinct() }
    val filtered = remember(cards.toList(), query, topicFilter) {
        val q = query.trim().lowercase()
        cards.filter { c ->
            (topicFilter == null || c.topic.equals(topicFilter, true)) &&
                (q.isEmpty() || c.front.lowercase().contains(q) || c.back.lowercase().contains(q) || c.topic.lowercase().contains(q))
        }
    }

    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.weight(1f).clip(CircleShape).background(DevxColors.Card).border(1.dp, DevxColors.Outline, CircleShape).padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Icons.Outlined.Search, null, tint = DevxColors.TextSecondary, modifier = Modifier.size(18.dp))
            BasicTextField(
                value = query, onValueChange = { query = it }, singleLine = true,
                textStyle = DevxType.Body.copy(color = DevxColors.TextPrimary, fontSize = 14.sp),
                cursorBrush = SolidColor(tint),
                modifier = Modifier.weight(1f),
                decorationBox = { inner -> Box { if (query.isEmpty()) Text(stringResource(R.string.cards_search_hint), style = DevxType.Body.copy(fontSize = 14.sp), color = DevxColors.TextDisabled); inner() } },
            )
        }
        Box(
            Modifier.size(40.dp).pressable(scaleTo = 0.9f) { adding = true }.clip(CircleShape).background(tint),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.Add, stringResource(R.string.card_new_title), tint = Color.Black, modifier = Modifier.size(20.dp))
        }
    }
    if (topics.isNotEmpty()) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TopicFilterChip(stringResource(R.string.cards_topic_all), topicFilter == null, tint) { topicFilter = null }
            topics.forEach { t -> TopicFilterChip(t, topicFilter.equals(t, true), tint) { topicFilter = t } }
        }
    }
    if (filtered.isEmpty()) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(if (cards.isEmpty()) R.string.cards_none_yet else R.string.search_nothing), style = DevxType.Body, color = DevxColors.TextSecondary, textAlign = TextAlign.Center)
            if (cards.isEmpty()) {
                Spacer(Modifier.height(14.dp))
                PillButton(stringResource(R.string.cards_make), onClick = { onAsk(vm.cardsMakePrompt()) }, container = tint, modifier = Modifier.fillMaxWidth())
            }
        }
    } else {
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(filtered, key = { it.id }) { card ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(DevxColors.Card).padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(card.front, style = DevxType.BodyStrong.copy(fontSize = 14.sp), color = DevxColors.TextPrimary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(card.back, style = DevxType.Caption, color = DevxColors.TextSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (card.topic.isNotBlank()) Text(card.topic, style = DevxType.Caption, color = tint)
                            if (card.lapses > 0) Text(stringResource(R.string.cards_lapses_count, card.lapses), style = DevxType.Caption, color = DevxColors.Danger)
                        }
                    }
                    Icon(Icons.Outlined.Edit, null, tint = DevxColors.TextSecondary, modifier = Modifier.size(20.dp).pressable(scaleTo = 0.9f) { editing = card }.padding(2.dp))
                    Icon(Icons.Outlined.DeleteOutline, null, tint = DevxColors.Danger, modifier = Modifier.size(20.dp).pressable(scaleTo = 0.9f) { vm.removeCard(name, card.id) }.padding(2.dp))
                }
            }
        }
    }
    if (adding) {
        CardEditorDialog(
            title = stringResource(R.string.card_new_title),
            initialFront = "",
            initialBack = "",
            initialTopic = topicFilter.orEmpty(),
            onDismiss = { adding = false },
            onSave = { f, b, t ->
                val ok = vm.addCard(name, f, b, topic = t)
                if (!ok) Toast.makeText(context, R.string.card_exists, Toast.LENGTH_SHORT).show()
                adding = false
            },
        )
    }
    editing?.let { card ->
        CardEditorDialog(
            title = stringResource(R.string.cards_edit_title),
            initialFront = card.front,
            initialBack = card.back,
            initialTopic = card.topic,
            onDismiss = { editing = null },
            onSave = { f, b, t ->
                vm.editCard(name, card.id, f, b, t)
                editing = null
            },
        )
    }
}

@Composable
private fun CardEditorDialog(
    title: String,
    initialFront: String,
    initialBack: String,
    initialTopic: String,
    onDismiss: () -> Unit,
    onSave: (front: String, back: String, topic: String) -> Unit,
) {
    var front by remember { mutableStateOf(initialFront) }
    var back by remember { mutableStateOf(initialBack) }
    var topic by remember { mutableStateOf(initialTopic) }
    DevxDialog(title, onDismiss) {
        Column(Modifier.padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            DevxTextField(stringResource(R.string.cards_question), front, { front = it }, singleLine = false, minLines = 2)
            DevxTextField(stringResource(R.string.cards_answer), back, { back = it }, singleLine = false, minLines = 3)
            DevxTextField(stringResource(R.string.cards_topic_label), topic, { topic = it.take(40) }, singleLine = true)
            PillButton(stringResource(R.string.dialog_save), enabled = front.isNotBlank() && back.isNotBlank(), onClick = { onSave(front, back, topic) })
            PillButton(stringResource(R.string.dialog_cancel), filled = false, onClick = onDismiss)
        }
    }
}

/** The card: the question on its front; a tap turns it over to the answer. Renders rich Markdown & LaTeX. */
@Composable
private fun ColumnScope.Flip(card: Flashcard, back: Boolean, tint: Color, onTap: () -> Unit) {
    val turn by animateFloatAsState(if (back) 180f else 0f, spring(dampingRatio = 0.78f, stiffness = 220f), label = "turn")
    val density = LocalDensity.current
    val showBack = turn > 90f
    Box(
        Modifier
            .weight(1f)
            .fillMaxWidth()
            .graphicsLayer {
                rotationY = turn
                cameraDistance = 14f * density.density
                val lift = 1f - 0.04f * kotlin.math.sin(Math.toRadians(turn.toDouble())).toFloat().let { kotlin.math.abs(it) }
                scaleX = lift; scaleY = lift
            }
            .clip(RoundedCornerShape(30.dp))
            .background(DevxColors.Card)
            .border(1.dp, tint.copy(alpha = if (showBack) 0.5f else 0.22f), RoundedCornerShape(30.dp))
            .pressable(scaleTo = 0.985f, haptic = false, onClick = onTap),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp)
                // The back is drawn turned, so that it reads the right way round after the half turn.
                .graphicsLayer { rotationY = if (showBack) 180f else 0f },
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(if (showBack) R.string.cards_answer else R.string.cards_question), style = DevxType.Caption,
                    color = if (showBack) tint else DevxColors.TextDisabled,
                )
                if (card.topic.isNotBlank()) Text(card.topic, style = DevxType.Caption, color = DevxColors.TextSecondary)
            }
            if (!showBack && card.image.isNotEmpty()) CardPicture(card.image, Modifier.fillMaxWidth().height(180.dp).padding(bottom = 14.dp).clip(RoundedCornerShape(20.dp)))
            MarkdownText(
                rawMarkdown = if (showBack) card.back else card.front,
                modifier = Modifier.fillMaxWidth(),
            )
            if (!showBack) Text(stringResource(R.string.cards_tap_flip), style = DevxType.Caption, color = DevxColors.TextDisabled, modifier = Modifier.padding(top = 22.dp))
        }
    }
}

/** One of the four answers, with when the card would come back. */
@Composable
private fun AnswerButton(index: Int, result: String, card: Flashcard, suggested: Boolean, onClick: () -> Unit) {
    val colors = listOf(Color(0xFFE8685C), Color(0xFFE8A05C), Color(0xFF7BC47F), Color(0xFF6C9BE8))
    val labels = listOf(R.string.cards_again, R.string.cards_hard, R.string.cards_good, R.string.cards_easy)
    val tint = colors[index]
    val days = card.preview(result)
    Column(
        Modifier.fillMaxWidth().pressable(scaleTo = 0.94f, haptic = false, onClick = onClick).clip(RoundedCornerShape(20.dp)).background(tint.copy(alpha = if (suggested) 0.32f else 0.16f)).border(if (suggested) 2.dp else 1.dp, tint.copy(alpha = if (suggested) 0.9f else 0.35f), RoundedCornerShape(20.dp)).padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(stringResource(labels[index]), style = DevxType.BodyStrong.copy(fontSize = 14.sp), color = DevxColors.TextPrimary, maxLines = 1)
        Text(if (days == 0) stringResource(R.string.cards_in_minutes) else stringResource(R.string.cards_in_days, days), style = DevxType.Caption, color = tint, maxLines = 1)
    }
}

/** Each thing comes up a little after the one before it. */
@Composable
private fun Rise(index: Int, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val a = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(index * 40L); a.animateTo(1f, spring(dampingRatio = 0.8f, stiffness = 320f)) }
    Box(modifier.graphicsLayer { alpha = a.value.coerceIn(0f, 1f); translationY = (1f - a.value) * 14.dp.toPx() }) { content() }
}

/** The round is over (or there was nothing due): what was done, the streak, and the ways on. */
@Composable
private fun ColumnScope.Finished(
    cards: Int, total: Int, counts: IntArray, streak: Int, tint: Color, onClose: () -> Unit, onAsk: (String) -> Unit, vm: ChatViewModel,
) {
    val pop = remember { Animatable(0f) }
    LaunchedEffect(Unit) { pop.animateTo(1f, spring(dampingRatio = 0.6f, stiffness = 200f)) }
    Column(
        Modifier.weight(1f).fillMaxWidth().padding(horizontal = 28.dp).graphicsLayer { alpha = pop.value.coerceIn(0f, 1f); scaleX = 0.8f + 0.2f * pop.value; scaleY = 0.8f + 0.2f * pop.value },
        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(84.dp).clip(CircleShape).background(tint.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
            Icon(DevxIcons.Check, null, tint = tint, modifier = Modifier.size(42.dp))
        }
        Text(stringResource(if (total > 0) R.string.cards_done_title else R.string.cards_empty), style = DevxType.Title, color = DevxColors.TextPrimary, modifier = Modifier.padding(top = 20.dp), textAlign = TextAlign.Center)
        Text(
            if (total > 0) pluralStringResource(R.plurals.cards_done_count, total, total) else if (cards == 0) stringResource(R.string.cards_none_yet) else stringResource(R.string.cards_empty_hint),
            style = DevxType.Body, color = DevxColors.TextSecondary, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp),
        )
        if (total > 0) Row(Modifier.padding(top = 22.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val colors = listOf(Color(0xFFE8685C), Color(0xFFE8A05C), Color(0xFF7BC47F), Color(0xFF6C9BE8))
            counts.forEachIndexed { i, n -> if (n > 0) Row(Modifier.clip(CircleShape).background(colors[i].copy(alpha = 0.16f)).padding(horizontal = 12.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(n.toString(), style = DevxType.BodyStrong, color = colors[i])
            } }
        }
        if (streak > 0) Text(pluralStringResource(R.plurals.nb_streak, streak, streak), style = DevxType.BodyStrong, color = tint, modifier = Modifier.padding(top = 18.dp))
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (cards == 0) PillButton(stringResource(R.string.cards_make), onClick = { onAsk(vm.cardsMakePrompt()) }, container = tint, modifier = Modifier.fillMaxWidth())
        PillButton(stringResource(R.string.cards_close), onClick = onClose, filled = false, modifier = Modifier.fillMaxWidth())
    }
}

/** Listens for one sentence (a few seconds of silence, or [timeoutMs], gives an empty text); stops listening if the caller is cancelled. */
private suspend fun listen(input: VoiceInput, timeoutMs: Long): String {
    val heard = kotlinx.coroutines.withTimeoutOrNull(timeoutMs) {
        kotlinx.coroutines.suspendCancellableCoroutine<String> { cont ->
            input.start(VoiceInput.currentTag(), onSentence = { if (cont.isActive) cont.resume(it) {} }, idleMs = timeoutMs - 500)
            cont.invokeOnCancellation { input.cancel() }
        }
    }
    input.cancel()
    return heard.orEmpty()
}

/** A card made by hand: the question is typed, the answer is what was picked in the chat (it can be changed). */
@Composable
fun NewCardDialog(notebook: String, answer: String, vm: ChatViewModel, onDismiss: () -> Unit) {
    var front by remember { mutableStateOf("") }
    var back by remember { mutableStateOf(answer) }
    var picture by remember { mutableStateOf("") }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) scope.launch { picture = withContext(Dispatchers.IO) { CardImages.saveFromUri(context, uri) }.orEmpty() }
    }
    val ready = front.isNotBlank() && back.isNotBlank()
    DevxDialog(stringResource(R.string.card_new_title), onDismiss) {
        Column(Modifier.padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            DevxTextField(stringResource(R.string.cards_question), front, { front = it }, singleLine = false, minLines = 2)
            DevxTextField(stringResource(R.string.cards_answer), back, { back = it }, singleLine = false, minLines = 3)
            if (picture.isNotEmpty()) {
                CardPicture(picture, Modifier.fillMaxWidth().height(140.dp).clip(RoundedCornerShape(18.dp)))
                PillButton(stringResource(R.string.card_remove_picture), filled = false, onClick = { picture = "" })
            } else PillButton(stringResource(R.string.card_add_picture), filled = false, onClick = { pick.launch("image/*") })
            PillButton(stringResource(R.string.dialog_save), enabled = ready, onClick = {
                val ok = vm.addCard(notebook, front, back, picture)
                Toast.makeText(context, if (ok) R.string.card_added else R.string.card_exists, Toast.LENGTH_SHORT).show()
                onDismiss()
            })
            PillButton(stringResource(R.string.dialog_cancel), filled = false, onClick = onDismiss)
        }
    }
}

/** The picture of a card, decoded off the main thread and shown whole (fitted, not cropped). */
@Composable
fun CardPicture(name: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val bitmap by androidx.compose.runtime.produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, name) {
        value = withContext(Dispatchers.IO) { CardImages.load(context, name)?.asImageBitmap() }
    }
    Box(modifier.background(DevxColors.CardInner), contentAlignment = Alignment.Center) {
        bitmap?.let { androidx.compose.foundation.Image(it, null, contentScale = androidx.compose.ui.layout.ContentScale.Fit, modifier = Modifier.fillMaxSize()) }
    }
}
