package com.alphagenesis.mobile.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Calculate
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckBoxOutlineBlank
import androidx.compose.material.icons.rounded.TableChart
import androidx.compose.material.icons.rounded.ViewKanban
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alphagenesis.mobile.core.MobileLiveWidgetSpec
import com.alphagenesis.mobile.core.MobileWidgetParser
import com.alphagenesis.mobile.ui.theme.AlphaCyan
import com.alphagenesis.mobile.ui.theme.AlphaEmerald
import com.alphagenesis.mobile.ui.theme.AlphaGold
import com.alphagenesis.mobile.ui.theme.AlphaIndigo
import com.alphagenesis.mobile.ui.theme.AlphaPurpleSoft
import com.alphagenesis.mobile.ui.theme.ObsidianBorder
import com.alphagenesis.mobile.ui.theme.ObsidianCard
import com.alphagenesis.mobile.ui.theme.ObsidianElevated
import com.alphagenesis.mobile.ui.theme.ObsidianSurface
import com.alphagenesis.mobile.ui.theme.TextMuted
import com.alphagenesis.mobile.ui.theme.TextPrimary
import com.alphagenesis.mobile.ui.theme.TextSecondary
import java.util.Locale

@Composable
fun MobileLiveCanvasCard(spec: MobileLiveWidgetSpec) {
  val icon =
    when (spec.type) {
      "calculator" -> Icons.Rounded.Calculate
      "comparison_table" -> Icons.Rounded.TableChart
      "kanban" -> Icons.Rounded.ViewKanban
      else -> Icons.Rounded.Check
    }

  Column(
    modifier =
      Modifier.fillMaxWidth()
        .padding(top = 8.dp)
        .clip(RoundedCornerShape(14.dp))
        .background(ObsidianSurface)
        .border(1.dp, AlphaCyan.copy(alpha = 0.42f), RoundedCornerShape(14.dp))
        .padding(12.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Icon(icon, contentDescription = null, tint = AlphaCyan, modifier = Modifier.size(16.dp))
      Text(
        text = spec.title,
        color = TextPrimary,
        fontWeight = FontWeight.Bold,
        fontSize = 13.sp,
        modifier = Modifier.weight(1f),
      )
      Text(
        text = "LIENZO",
        color = AlphaCyan,
        fontFamily = FontFamily.Monospace,
        fontSize = 9.5.sp,
        fontWeight = FontWeight.Bold,
      )
    }

    when (spec.type) {
      "calculator" -> {
        val values = remember(spec) {
          mutableStateMapOf<String, Double>().apply {
            spec.inputs.forEach { put(it.id, it.value) }
          }
        }
        spec.inputs.forEach { inp ->
          val cur = values[inp.id] ?: inp.value
          Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Text(inp.label, color = TextSecondary, fontSize = 11.5.sp)
              Text(
                text = "${String.format(Locale.forLanguageTag("es-ES"), "%.0f", cur)} ${inp.unit}",
                color = AlphaCyan,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                fontSize = 11.5.sp,
              )
            }
            Slider(
              value = cur.toFloat(),
              onValueChange = { next -> values[inp.id] = next.toDouble() },
              valueRange = inp.min.toFloat()..inp.max.coerceAtLeast(inp.min + 1.0).toFloat(),
              colors =
                SliderDefaults.colors(
                  thumbColor = AlphaCyan,
                  activeTrackColor = AlphaIndigo,
                ),
            )
          }
        }
        if (spec.formulaExpr.isNotBlank()) {
          val total = MobileWidgetParser.evaluateSafeArithmetic(spec.formulaExpr, values)
          if (total != null) {
            Row(
              modifier =
                Modifier.fillMaxWidth()
                  .clip(RoundedCornerShape(10.dp))
                  .background(ObsidianElevated)
                  .border(1.dp, ObsidianBorder, RoundedCornerShape(10.dp))
                  .padding(horizontal = 10.dp, vertical = 8.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(spec.formulaLabel, color = TextSecondary, fontSize = 12.sp)
              Text(
                text = "${String.format(Locale.forLanguageTag("es-ES"), "%,.2f", total)} ${spec.formulaUnit}",
                color = TextPrimary,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp,
              )
            }
          }
        }
      }

      "checklist" -> {
        var checkedMap by remember(spec) {
          mutableStateOf(spec.items.mapIndexed { idx, it -> idx to it.done }.toMap())
        }
        spec.items.forEachIndexed { idx, item ->
          val isDone = checkedMap[idx] == true
          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(9.dp))
                .background(if (isDone) AlphaEmerald.copy(alpha = 0.12f) else ObsidianCard)
                .border(
                  1.dp,
                  if (isDone) AlphaEmerald.copy(alpha = 0.4f) else ObsidianBorder,
                  RoundedCornerShape(9.dp),
                )
                .clickable { checkedMap = checkedMap + (idx to !isDone) }
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Icon(
              imageVector = if (isDone) Icons.Rounded.Check else Icons.Rounded.CheckBoxOutlineBlank,
              contentDescription = null,
              tint = if (isDone) AlphaEmerald else TextMuted,
              modifier = Modifier.size(16.dp),
            )
            Text(
              text = item.text,
              color = if (isDone) AlphaEmerald else TextPrimary,
              textDecoration = if (isDone) TextDecoration.LineThrough else null,
              fontSize = 12.sp,
            )
          }
        }
      }

      "comparison_table" -> {
        if (spec.columns.isNotEmpty()) {
          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .background(ObsidianElevated)
                .padding(horizontal = 8.dp, vertical = 6.dp),
          ) {
            spec.columns.forEach { col ->
              Text(
                text = col,
                color = AlphaCyan,
                fontWeight = FontWeight.Bold,
                fontSize = 11.sp,
                modifier = Modifier.weight(1f),
              )
            }
          }
        }
        spec.rows.forEach { row ->
          Row(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .background(ObsidianCard)
                .padding(horizontal = 8.dp, vertical = 6.dp),
          ) {
            row.forEach { cell ->
              Text(
                text = cell,
                color = TextPrimary,
                fontSize = 11.5.sp,
                modifier = Modifier.weight(1f),
              )
            }
          }
        }
      }

      "kanban" -> {
        spec.columnsKanban.forEach { (colName, cards) ->
          Column(
            modifier =
              Modifier.fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(ObsidianCard)
                .border(1.dp, ObsidianBorder, RoundedCornerShape(10.dp))
                .padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Text(
              text = "$colName (${cards.size})",
              color = AlphaGold,
              fontFamily = FontFamily.Monospace,
              fontWeight = FontWeight.Bold,
              fontSize = 10.5.sp,
            )
            cards.forEach { c ->
              Box(
                modifier =
                  Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(7.dp))
                    .background(ObsidianElevated)
                    .padding(horizontal = 8.dp, vertical = 5.dp),
              ) {
                Text(c, color = TextPrimary, fontSize = 11.5.sp)
              }
            }
          }
        }
      }
    }
  }
}
