package com.alphagenesis.mobile.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.R
import com.alphagenesis.mobile.ui.theme.AlphaBlue
import com.alphagenesis.mobile.ui.theme.AlphaGold
import com.alphagenesis.mobile.ui.theme.AlphaIndigo
import com.alphagenesis.mobile.ui.theme.AlphaPurpleSoft
import com.alphagenesis.mobile.ui.theme.AlphaViolet
import com.alphagenesis.mobile.ui.theme.ObsidianVoid
import com.alphagenesis.mobile.ui.theme.TextPrimary
import com.alphagenesis.mobile.ui.theme.TextSecondary
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

private data class HologramParticle(
  val startAngle: Float,
  val radiusFraction: Float,
  val speedFactor: Float,
  val sizeDp: Float,
  val alpha: Float,
  val color: Color,
)

@Composable
fun AlphaOrbHologram(
  stageSize: Dp,
  modifier: Modifier = Modifier,
  showRipples: Boolean = true,
  isEnergized: Boolean = false,
) {
  val transition = rememberInfiniteTransition(label = "alphaOrb")
  val outerAngle by
    transition.animateFloat(
      initialValue = 360f,
      targetValue = 0f,
      animationSpec = infiniteRepeatable(tween(if (isEnergized) 9000 else 18000, easing = LinearEasing)),
      label = "outerRing",
    )
  val seedAngle by
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 360f,
      animationSpec = infiniteRepeatable(tween(if (isEnergized) 13000 else 28000, easing = LinearEasing)),
      label = "seedRing",
    )
  val innerAngle by
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 360f,
      animationSpec = infiniteRepeatable(tween(if (isEnergized) 5500 else 11000, easing = LinearEasing)),
      label = "innerRing",
    )
  val rippleProgress by
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable(tween(3400, easing = FastOutSlowInEasing)),
      label = "ripple1",
    )
  val auraPulse by
    transition.animateFloat(
      initialValue = 0.88f,
      targetValue = 1.08f,
      animationSpec = infiniteRepeatable(tween(2800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
      label = "auraPulse",
    )

  val logoDiameter = stageSize * 0.42f

  Box(
    modifier = modifier.size(stageSize),
    contentAlignment = Alignment.Center,
  ) {
    Canvas(modifier = Modifier.fillMaxSize()) {
      val center = Offset(size.width / 2f, size.height / 2f)
      val maxRadius = size.minDimension / 2f

      drawCircle(
        brush =
          Brush.radialGradient(
            colors =
              listOf(
                AlphaBlue.copy(alpha = if (isEnergized) 0.28f else 0.18f),
                AlphaViolet.copy(alpha = if (isEnergized) 0.22f else 0.14f),
                AlphaGold.copy(alpha = 0.05f),
                Color.Transparent,
              ),
            center = center,
            radius = maxRadius * auraPulse,
          ),
        radius = maxRadius * auraPulse,
        center = center,
      )

      if (showRipples) {
        val wave1Frac = rippleProgress
        val wave2Frac = (rippleProgress + 0.5f) % 1f
        val baseWaveR = maxRadius * 0.44f
        val spanWaveR = maxRadius * 0.50f

        drawCircle(
          color = AlphaViolet.copy(alpha = (1f - wave1Frac) * 0.42f),
          radius = baseWaveR + spanWaveR * wave1Frac,
          center = center,
          style = Stroke(width = 1.4.dp.toPx()),
        )
        drawCircle(
          color = AlphaBlue.copy(alpha = (1f - wave2Frac) * 0.34f),
          radius = baseWaveR + spanWaveR * wave2Frac,
          center = center,
          style = Stroke(width = 1.2.dp.toPx()),
        )
      }

      rotate(degrees = outerAngle, pivot = center) {
        val outerR = maxRadius * 0.89f
        drawCircle(
          color = AlphaBlue.copy(alpha = 0.34f),
          radius = outerR,
          center = center,
          style =
            Stroke(
              width = 1.1.dp.toPx(),
              pathEffect = PathEffect.dashPathEffect(floatArrayOf(18f, 10f, 5f, 10f), 0f),
            ),
        )
        drawCircle(color = AlphaBlue, radius = 2.8.dp.toPx(), center = Offset(center.x, center.y - outerR))
        drawCircle(color = AlphaGold, radius = 2.4.dp.toPx(), center = Offset(center.x, center.y + outerR))
      }

      val seedBrush =
        Brush.linearGradient(
          colors = listOf(AlphaBlue.copy(alpha = 0.65f), AlphaViolet.copy(alpha = 0.65f), AlphaGold.copy(alpha = 0.55f)),
        )
      rotate(degrees = seedAngle, pivot = center) {
        val petalR = maxRadius * 0.25f
        drawCircle(brush = seedBrush, radius = petalR, center = center, style = Stroke(width = 1.dp.toPx()))
        for (i in 0 until 6) {
          val rad = (i * 60.0) * PI / 180.0
          val cx = center.x + cos(rad).toFloat() * petalR
          val cy = center.y + sin(rad).toFloat() * petalR
          drawCircle(
            brush = seedBrush,
            radius = petalR,
            center = Offset(cx, cy),
            style = Stroke(width = 1.dp.toPx()),
          )
        }
        drawCircle(
          brush = seedBrush,
          radius = petalR * 2f,
          center = center,
          style = Stroke(width = 0.9.dp.toPx()),
        )
      }

      rotate(degrees = innerAngle, pivot = center) {
        val innerR = maxRadius * 0.66f
        drawCircle(
          color = AlphaViolet.copy(alpha = 0.45f),
          radius = innerR,
          center = center,
          style =
            Stroke(
              width = 1.2.dp.toPx(),
              pathEffect = PathEffect.dashPathEffect(floatArrayOf(34f, 14f, 8f, 14f), 0f),
            ),
        )
        drawCircle(color = AlphaPurpleSoft, radius = 2.8.dp.toPx(), center = Offset(center.x + innerR, center.y))
      }
    }

    Box(
      modifier =
        Modifier.size(logoDiameter)
          .clip(CircleShape)
          .background(
            Brush.sweepGradient(
              colors = listOf(AlphaBlue, AlphaViolet, AlphaGold, AlphaBlue),
            )
          )
          .padding(2.5.dp),
      contentAlignment = Alignment.Center,
    ) {
      Box(
        modifier =
          Modifier.fillMaxSize()
            .clip(CircleShape)
            .background(ObsidianVoid),
        contentAlignment = Alignment.Center,
      ) {
        Image(
          painter = painterResource(id = R.drawable.alpha_logo),
          contentDescription = "Emblema Alpha",
          contentScale = ContentScale.Crop,
          modifier = Modifier.fillMaxSize().clip(CircleShape),
        )
      }
    }
  }
}

@Composable
fun AlphaStartupSplash(
  progress: Float,
  statusLabel: String,
) {
  val animatedProgress by
    animateFloatAsState(
      targetValue = progress.coerceIn(0.08f, 1f),
      animationSpec = tween(durationMillis = 360),
      label = "splashProgress",
    )

  val particles =
    remember {
      val palette = listOf(AlphaBlue, AlphaViolet, AlphaGold)
      List(28) { idx ->
        HologramParticle(
          startAngle = ((idx * 360f) / 28f),
          radiusFraction = 0.36f + ((idx * 17) % 45) / 100f,
          speedFactor = if (idx % 2 == 0) 1f else -0.8f,
          sizeDp = 1.4f + (idx % 3) * 0.7f,
          alpha = 0.32f + ((idx * 13) % 55) / 100f,
          color = palette[idx % palette.size],
        )
      }
    }

  val transition = rememberInfiniteTransition(label = "particlesLoop")
  val orbitTick by
    transition.animateFloat(
      initialValue = 0f,
      targetValue = 360f,
      animationSpec = infiniteRepeatable(tween(24000, easing = LinearEasing)),
      label = "particleAngle",
    )

  BoxWithConstraints(
    modifier =
      Modifier.fillMaxSize()
        .background(ObsidianVoid)
        .systemBarsPadding()
        .padding(horizontal = 24.dp, vertical = 16.dp),
    contentAlignment = Alignment.Center,
  ) {
    val shortest = min(maxWidth.value, maxHeight.value)
    val orbSize = (shortest * 0.62f).coerceIn(180f, 300f).dp
    val trackWidth = (maxWidth.value * 0.68f).coerceIn(180f, 260f).dp

    Canvas(modifier = Modifier.fillMaxSize()) {
      val cx = size.width / 2f
      val cy = size.height / 2f - 28.dp.toPx()
      val span = size.minDimension * 0.45f
      for (p in particles) {
        val deg = p.startAngle + orbitTick * p.speedFactor
        val rad = deg * (PI / 180.0)
        val x = cx + cos(rad).toFloat() * span * p.radiusFraction
        val y = cy + sin(rad).toFloat() * span * p.radiusFraction * 0.92f
        drawCircle(
          color = p.color.copy(alpha = p.alpha),
          radius = p.sizeDp.dp.toPx(),
          center = Offset(x, y),
        )
      }
    }

    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      AlphaOrbHologram(stageSize = orbSize, showRipples = true, isEnergized = true)
      Spacer(modifier = Modifier.height(14.dp))
      Text(
        text = "ALPHA",
        color = TextPrimary,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 18.sp,
        letterSpacing = 8.sp,
      )
      Spacer(modifier = Modifier.height(10.dp))
      Box(
        modifier =
          Modifier.width(trackWidth)
            .height(3.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(Color.White.copy(alpha = 0.14f)),
      ) {
        Box(
          modifier =
            Modifier.fillMaxWidth(animatedProgress)
              .height(3.dp)
              .clip(RoundedCornerShape(999.dp))
              .background(Brush.horizontalGradient(listOf(AlphaBlue, AlphaViolet, AlphaGold))),
        )
      }
      Spacer(modifier = Modifier.height(10.dp))
      Text(
        text = statusLabel,
        color = TextSecondary,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center,
      )
    }
  }
}

@Composable
fun SmallAlphaAvatar(size: Dp = 32.dp) {
  Box(
    modifier =
      Modifier.size(size)
        .clip(CircleShape)
        .border(
          width = 1.5.dp,
          brush = Brush.linearGradient(listOf(AlphaBlue, AlphaViolet, AlphaIndigo)),
          shape = CircleShape,
        )
        .background(ObsidianVoid),
    contentAlignment = Alignment.Center,
  ) {
    Image(
      painter = painterResource(id = R.drawable.alpha_logo),
      contentDescription = "Alpha",
      contentScale = ContentScale.Crop,
      modifier = Modifier.fillMaxSize().clip(CircleShape),
    )
  }
}
