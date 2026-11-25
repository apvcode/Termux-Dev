package com.apvcode.devx.ui.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import com.apvcode.devx.R
import com.apvcode.devx.data.VoiceInput
import com.apvcode.devx.ui.components.PopupMenu
import com.apvcode.devx.ui.components.pressable
import com.apvcode.devx.ui.theme.DevxColors
import com.apvcode.devx.ui.theme.DevxType
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.sin
import android.os.SystemClock
import androidx.compose.ui.graphics.RectangleShape

/**
 * Listening, in the pill of the composer. The card keeps one height whatever is said or not said yet, so nothing around it moves.
 * There are no words on it while the voice is caught: the language, the time, a ribbon that answers the voice, a quiet cross and a
 * white tick. Words appear only when the recogniser starts to make them out; a recording sent to a service is shown by the dots.
 */
@Composable
internal fun VoiceBar(voice: VoiceInput, onDone: () -> Unit, onCancel: () -> Unit, onLanguage: (String) -> Unit, modifier: Modifier = Modifier) {
    val failed = voice.state == VoiceInput.State.Failed
    val writing = voice.state == VoiceInput.State.Transcribing
    val words = voice.confirmed.isNotBlank() || voice.pending.isNotBlank()
    Column(
        modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            LanguageChip(VoiceInput.currentTag(), voice.detected, onLanguage)
            Box(Modifier.weight(1f))
            // The time and a small light that breathes with the microphone: the only words here would be noise.
            if (!writing && !failed) VoiceClock(voice)
        }
        Box(Modifier.fillMaxWidth().height(112.dp), contentAlignment = Alignment.BottomStart) {
            when {
                failed -> VoiceTrouble(voice)
                writing -> WritingDots(Modifier.fillMaxWidth().height(112.dp))
                words -> VoiceWords(voice)
                else -> VoiceRibbon(voice, Modifier.fillMaxWidth().height(112.dp))
            }
        }
        Row(Modifier.fillMaxWidth().height(44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(40.dp).pressable(onClick = onCancel).clip(CircleShape).border(1.dp, DevxColors.TextPrimary.copy(alpha = 0.18f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Close, stringResource(if (writing) R.string.voice_cancel_short else R.string.voice_cancel), tint = DevxColors.TextSecondary, modifier = Modifier.size(20.dp)) }
            // Under the words, a thin line of the voice; otherwise the ribbon above already says it all.
            if (words && !failed) VoiceLine(voice, listening = true, modifier = Modifier.weight(1f).fillMaxHeight())
            else Box(Modifier.weight(1f))
            Box(
                Modifier
                    .size(40.dp)
                    .then(if (writing || failed) Modifier else Modifier.pressable(onClick = onDone))
                    .clip(CircleShape)
                    .background(DevxColors.Accent.copy(alpha = if (writing) 0.35f else 1f)),
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Check, stringResource(R.string.voice_done), tint = DevxColors.OnAccent, modifier = Modifier.size(21.dp)) }
        }
    }
}

/**
 * The voice being caught: a ribbon of bars that mirrors the loudness, older ones fading to the left and the newest in the accent
 * colour, a soft light behind them that grows with the voice. In a quiet room the ribbon still breathes slowly, so it never looks
 * frozen; when words are already coming in, it steps aside for them.
 */
@Composable
private fun VoiceRibbon(voice: VoiceInput, modifier: Modifier = Modifier) {
    val breath by rememberInfiniteTransition(label = "ribbon").animateFloat(
        0f, 1f, infiniteRepeatable(tween(2800, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "ribbon-breath",
    )
    val ink = DevxColors.TextPrimary
    val accent = DevxColors.Accent
    Canvas(modifier) {
        @Suppress("UNUSED_VARIABLE") val moved = voice.tick
        val centre = size.height / 2f
        val bar = 3.dp.toPx()
        val gap = 4.5.dp.toPx()
        val count = ((size.width + gap) / (bar + gap)).toInt().coerceIn(7, voice.levels.size)
        val newest = voice.levels[voice.levels.size - 1]
        // A soft light behind the newest bar: the room gets a little brighter when a word is said.
        drawCircle(
            brush = Brush.radialGradient(
                listOf(accent.copy(alpha = 0.10f + 0.26f * newest), Color.Transparent),
                center = Offset(size.width - bar * 1.5f, centre),
                radius = size.height * (0.62f + 0.30f * newest),
            ),
            radius = size.height * (0.62f + 0.30f * newest),
            center = Offset(size.width - bar * 1.5f, centre),
        )
        for (i in 0 until count) {
            val raw = voice.levels[voice.levels.size - count + i]
            // A slow wave runs through the ribbon when nothing is said; the voice lifts it when something is.
            val wave = 0.5f + 0.5f * sin(i / count.toFloat() * 5.1f - breath * (PI * 2f).toFloat())
            val level = maxOf(raw, 0.05f + 0.13f * wave).coerceIn(0f, 1f)
            val half = size.height * 0.5f * (0.10f + 0.86f * level)
            val fade = (i + 1f) / count
            val x = size.width - (count - i) * (bar + gap) + gap
            // The newest bars take the accent, the older ones the plain ink, fading to the left.
            val tint = if (i >= count - 2) accent else ink
            drawRoundRect(
                tint.copy(alpha = (0.10f + 0.80f * fade * fade).coerceIn(0f, 1f)),
                topLeft = Offset(x, centre - half),
                size = Size(bar, half * 2f),
                cornerRadius = CornerRadius(bar / 2f),
            )
        }
    }
}

/** Three dots that breathe, left to right: the recording has been sent and the words are being written down. */
@Composable
private fun WritingDots(modifier: Modifier = Modifier) {
    val move by rememberInfiniteTransition(label = "writing").animateFloat(
        0f, 1f, infiniteRepeatable(tween(1200, easing = FastOutSlowInEasing), RepeatMode.Restart), label = "writing-dots",
    )
    val ink = DevxColors.TextPrimary
    Canvas(modifier) {
        val radius = 4.dp.toPx()
        val gap = 18.dp.toPx()
        val middle = size.height / 2f
        val start = size.width / 2f - gap
        for (i in 0 until 3) {
            // A wave runs through the dots: each one brightens and lifts a little, then waits for the next.
            val phase = (move * 3f - i).coerceIn(0f, 1f)
            val lift = sin(phase * PI).toFloat()
            val alpha = 0.18f + 0.72f * lift
            drawCircle(
                ink.copy(alpha = alpha),
                radius,
                Offset(start + i * gap, middle - lift * radius * 0.9f),
            )
        }
    }
}

/** The time since the listening began, with a small light that breathes with the microphone. */
@Composable
private fun VoiceClock(voice: VoiceInput) {
    var seconds by remember { mutableLongStateOf(0L) }
    LaunchedEffect(voice.startedAt) {
        while (true) {
            seconds = ((SystemClock.elapsedRealtime() - voice.startedAt) / 1000).coerceAtLeast(0)
            delay(500)
        }
    }
    val beat by rememberInfiniteTransition(label = "clock").animateFloat(
        0.35f, 1f, infiniteRepeatable(tween(1100, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "clock-beat",
    )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.size(8.dp)) { drawCircle(DevxColors.Accent.copy(alpha = beat), radius = size.minDimension / 2f) }
        Text("%d:%02d".format(seconds / 60, seconds % 60), style = DevxType.Caption, color = DevxColors.TextDisabled)
    }
}

/**
 * The words. The box is always the same height (about four lines), the text is one piece and sits on the bottom edge: when a
 * new line begins the old ones glide up by one line instead of the whole card growing. What the recogniser is still unsure of is
 * paler until it settles. A message of any length stays calm.
 */
@Composable
private fun VoiceWords(voice: VoiceInput) {
    val settledColor = DevxColors.TextPrimary
    val looseColor = DevxColors.TextPrimary.copy(alpha = 0.5f)
    val text = remember(voice.confirmed, voice.pending, settledColor, looseColor) {
        buildAnnotatedString {
            val head = voice.confirmed.trim()
            val tail = voice.pending.trim()
            withStyle(SpanStyle(color = settledColor)) { append(head) }
            if (tail.isNotEmpty()) {
                if (head.isNotEmpty()) append(' ')
                withStyle(SpanStyle(color = looseColor)) { append(tail) }
            }
        }
    }
    // When the text gets taller by a line the lines are kept where they were for a moment and glide up.
    val glide = remember { Animatable(0f) }
    var height by remember { mutableIntStateOf(0) }
    var grew by remember { mutableIntStateOf(0) }
    Box(
        Modifier
            .fillMaxWidth()
            .fillMaxHeight()
            .clip(RectangleShape)
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithContent {
                drawContent()
                drawRect(
                    Brush.verticalGradient(0f to Color.Transparent, 0.22f to Color.Black, 1f to Color.Black),
                    blendMode = BlendMode.DstIn,
                )
            },
        contentAlignment = Alignment.BottomStart,
    ) {
        Text(
            text, style = DevxType.Reply,
            modifier = Modifier
                .fillMaxWidth()
                .wrapContentHeight(Alignment.Bottom, unbounded = true)
                .onSizeChanged { size ->
                    grew = (size.height - height).coerceAtLeast(0)
                    height = size.height
                }
                .graphicsLayer { translationY = glide.value },
        )
    }
    LaunchedEffect(height) {
        if (grew > 0 && height > grew) {
            glide.snapTo(grew.toFloat())
            glide.animateTo(0f, tween(200, easing = FastOutSlowInEasing))
        }
    }
}

/** What went wrong, with the provider's own reason under it: fixing it needs the words, not a beep. */
@Composable
private fun VoiceTrouble(voice: VoiceInput) {
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
    ) {
        Text(stringResource(voice.error ?: R.string.voice_err_generic), style = DevxType.Body, color = DevxColors.Warning)
        voice.failureText?.takeIf { it.isNotBlank() }?.let { reason ->
            Text(reason, style = DevxType.Caption, color = DevxColors.TextDisabled, maxLines = 3)
        }
    }
}

/** A single thin line of the voice, from the left to the right: the newest bar at the right edge, older ones to the left and paler. */
@Composable
private fun VoiceLine(voice: VoiceInput, listening: Boolean, modifier: Modifier = Modifier) {
    val color = DevxColors.TextPrimary
    Canvas(modifier) {
        @Suppress("UNUSED_VARIABLE") val moved = voice.tick
        val bar = 2.5.dp.toPx()
        val gap = 3.dp.toPx()
        val count = ((size.width + gap) / (bar + gap)).toInt().coerceIn(3, voice.levels.size)
        for (i in 0 until count) {
            val level = if (listening) voice.levels[voice.levels.size - count + i] else 0f
            val h = (bar + level * (size.height - bar)).coerceAtMost(size.height)
            val fade = (i + 1f) / count
            val x = size.width - (count - i) * (bar + gap) + gap
            drawRoundRect(
                color.copy(alpha = 0.12f + 0.78f * fade * fade),
                topLeft = Offset(x, (size.height - h) / 2f),
                size = Size(bar, h),
                cornerRadius = CornerRadius(bar / 2f),
            )
        }
    }
}

/** The language that is listened for, as "RU ⌄"; a tap offers the others. */
@Composable
private fun LanguageChip(tag: String, detected: String, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.pressable { open = true }.clip(CircleShape).background(DevxColors.Outline).padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // In auto mode the chip also says which language the recogniser found, when it says.
            Text(
                VoiceInput.shortName(tag) + if (tag == VoiceInput.AUTO && detected.isNotBlank()) " · " + VoiceInput.shortName(detected) else "",
                style = DevxType.Caption, color = DevxColors.TextPrimary,
            )
            Icon(Icons.Outlined.KeyboardArrowDown, stringResource(R.string.voice_language), tint = DevxColors.TextSecondary, modifier = Modifier.size(18.dp))
        }
        PopupMenu(expanded = open, onDismiss = { open = false }, offset = DpOffset(0.dp, 4.dp)) {
            DropdownMenuItem(
                text = { Text(stringResource(R.string.voice_lang_auto), style = DevxType.Body, color = if (tag == VoiceInput.AUTO) DevxColors.TextPrimary else DevxColors.TextSecondary) },
                trailingIcon = if (tag == VoiceInput.AUTO) { { Icon(Icons.Outlined.Check, null, tint = DevxColors.TextPrimary, modifier = Modifier.size(20.dp)) } } else null,
                onClick = { open = false; onPick(VoiceInput.AUTO) },
            )
            VoiceInput.LANGUAGES.forEach { (code, name) ->
                val chosen = tag != VoiceInput.AUTO && code.substringBefore('-') == tag.substringBefore('-')
                DropdownMenuItem(
                    text = { Text(name, style = DevxType.Body, color = if (chosen) DevxColors.TextPrimary else DevxColors.TextSecondary) },
                    trailingIcon = if (chosen) { { Icon(Icons.Outlined.Check, null, tint = DevxColors.TextPrimary, modifier = Modifier.size(20.dp)) } } else null,
                    onClick = { open = false; onPick(code) },
                )
            }
        }
    }
}

