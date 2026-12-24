package com.alphagenesis.mobile.core

enum class AffectiveSignal {
  TIREDNESS,
  SADNESS,
  ANGER,
  FRUSTRATION,
  CONFUSION,
  ENTHUSIASM,
  MENTAL_OVERLOAD,
}

enum class AdaptationSuppressionReason {
  DISABLED,
  NEUTRAL,
  NEGATED,
  QUOTED_OR_THIRD_PARTY,
  IRONY_OR_JOKING,
  DEFINITIONAL_QUESTION,
  AMBIGUOUS,
  USER_CORRECTED,
  EXPLICIT_OVERRIDE,
}

enum class ResponseLengthDirective {
  ULTRASHORT,
  SHORT,
  BALANCED,
  DETAILED,
  USER_OVERRIDE,
}

enum class DetailLevelDirective {
  ESSENTIAL,
  STEP_BY_STEP,
  NORMAL,
  FULL,
  USER_OVERRIDE,
}

enum class ProactivityLevel {
  MINIMAL,
  HELPFUL_TAKEOVER,
  LOW,
  NORMAL,
  HIGH,
}

/**
 * Contrato de señales acústicas de voz (Fase 2).
 * Se procesan únicamente en RAM cuando el usuario activa su consentimiento específico.
 */
data class VoiceProsodySignals(
  val speakingRateWordsPerSec: Float? = null,
  val pauseRatio: Float? = null,
  val rmsEnergyMean: Float? = null,
  val rmsEnergyVariance: Float? = null,
  val pitchMeanHz: Float? = null,
  val pitchVarianceHz: Float? = null,
  val utteranceDurationMs: Long? = null,
  val estimatedSnrDb: Float? = null,
  val speakerQualityOk: Boolean = true,
  val capturedAtMs: Long? = null,
)

data class ExplicitConversationContext(
  val recentToolErrors: Int = 0,
  val recentRetries: Int = 0,
  val nowMs: Long = System.currentTimeMillis(),
)

data class AffectiveTurnInput(
  val text: String,
  val recentUserMessages: List<String> = emptyList(),
  val explicitContext: ExplicitConversationContext = ExplicitConversationContext(),
  /** Reservado para Fase 2: aceptado en interfaz pero sin procesar en Fase 1. */
  val voiceSignals: VoiceProsodySignals? = null,
)

data class ConversationAdaptation(
  val active: Boolean,
  val candidateSignal: AffectiveSignal?,
  val confidence: Float,
  val toneDirective: String,
  val lengthDirective: ResponseLengthDirective,
  val detailLevel: DetailLevelDirective,
  val maxQuestions: Int,
  val proactivityLevel: ProactivityLevel,
  val ttsRateMultiplier: Float,
  val respectUserExplicitInstruction: Boolean,
  val voiceChannelUsed: Boolean = false,
  val suppressionReason: AdaptationSuppressionReason? = null,
  val promptBlock: String = "",
)

data class AffectiveSessionWindow(
  val signal: AffectiveSignal,
  val confidence: Float,
  val updatedAtMs: Long,
  val turnsRemaining: Int,
)

data class VocalBaselineWindow(
  val avgWps: Float,
  val avgPauseRatio: Float,
  val avgRmsMean: Float,
  val avgPitchVar: Float,
  val sampleCount: Int,
  val updatedAtMs: Long,
)

private data class SignalSpec(
  val signal: AffectiveSignal,
  val strongPatterns: List<Regex>,
  val moderatePatterns: List<Regex>,
  val toneDirective: String,
  val lengthDirective: ResponseLengthDirective,
  val detailLevel: DetailLevelDirective,
  val maxQuestions: Int,
  val proactivityLevel: ProactivityLevel,
  val ttsRateMultiplier: Float,
)

data class QuotedStripResult(
  val cleaned: String,
  val hadQuotedOrThirdParty: Boolean,
)

object AffectiveSafetyPatterns {
  private val persistentLabelRegexes =
    listOf(
      Regex(
        """\b(?:diagn[oó]stic[oa]\s+de|trastorno\s+de|padece\s+(?:depresi[oó]n|ansiedad|burnout)|salud\s+mental\s+del\s+usuario)\b""",
        RegexOption.IGNORE_CASE,
      ),
      Regex(
        """\b(?:etiqueta\s+emocional|estado\s+emocional|perfil\s+emocional|humor\s+del\s+usuario|affective_?state|emotion_?label)\b""",
        RegexOption.IGNORE_CASE,
      ),
      Regex(
        """\b(?:el\s+usuario\s+(?:est[aá]|estuvo|parece(?:\s+estar)?|se\s+siente|anda|es)(?:\s+(?:muy|bastante|algo|s[uú]per|un\s+poco|realmente))?|usuario\s*:)\s*(?:triste|deprimid[oa]|ansios[oa]|enfadad[oa]|furios[oa]|cabread[oa]|frustrad[oa]|cansad[oa]|agotad[oa]|saturad[oa]|agobiad[oa]|confundid[oa]|confus[oa]|entusiasmad[oa]|quemad[oa])\b""",
        RegexOption.IGNORE_CASE,
      ),
      Regex("""\b(?:depresi[oó]n|ansiedad\s+cl[ií]nica|burnout)\b""", RegexOption.IGNORE_CASE),
    )

  fun isEmotionalLabelOrDiagnosis(text: String?): Boolean {
    val clean = text.orEmpty().trim()
    if (clean.isEmpty()) return false
    return persistentLabelRegexes.any { it.containsMatchIn(clean) }
  }
}

class AffectiveSessionTracker {
  private val windows = mutableMapOf<String, AffectiveSessionWindow>()
  private val vocalBaselines = mutableMapOf<String, VocalBaselineWindow>()

  companion object {
    const val VOICE_PROSODY_PHASE2_ENABLED = true
    private const val SESSION_TTL_MS = 12 * 60 * 1000L
    private const val SESSION_MAX_TURNS = 3
    private const val CONFIDENCE_THRESHOLD = 0.62f
    private const val AMBIGUITY_GAP_THRESHOLD = 0.14f
    private const val MIN_VOICE_DURATION_MS = 1300L
    private const val MIN_VOICE_SNR_DB = 5.0f

    private val NEUTRAL =
      ConversationAdaptation(
        active = false,
        candidateSignal = null,
        confidence = 0f,
        toneDirective = "natural",
        lengthDirective = ResponseLengthDirective.BALANCED,
        detailLevel = DetailLevelDirective.NORMAL,
        maxQuestions = 2,
        proactivityLevel = ProactivityLevel.NORMAL,
        ttsRateMultiplier = 1.0f,
        respectUserExplicitInstruction = false,
        voiceChannelUsed = false,
        suppressionReason = AdaptationSuppressionReason.NEUTRAL,
        promptBlock = "",
      )

    private val SIGNAL_SPECS =
      listOf(
        SignalSpec(
          signal = AffectiveSignal.TIREDNESS,
          strongPatterns =
            listOf(
              Regex(
                """\bestoy\s+(?:muy\s+|s[uú]per\s+|bastante\s+)?(?:agotad[oa]|cansad[oa]|reventad[oa]|fundid[oa]|rendid[oa]|hech[oa]\s+polvo|muert[oa](?:\s+de\s+sue[nñ]o)?)\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:no\s+puedo\s+m[aá]s|no\s+me\s+da\s+la\s+cabeza(?:\s+m[aá]s)?|me\s+quedo\s+sin\s+energ[ií]a|llevo\s+demasiadas?\s+horas(?:\s+sin\s+parar)?|necesito\s+descansar)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:qu[eé]\s+(?:cansancio|agotamiento|sue[nñ]o\s+tengo)|ando\s+(?:algo\s+|muy\s+)?(?:cansad[oa]|espes[oa]|agotad[oa])|tengo\s+el\s+cuerpo\s+cortado)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Cercano, suave y sin exigir esfuerzo cognitivo",
          lengthDirective = ResponseLengthDirective.ULTRASHORT,
          detailLevel = DetailLevelDirective.ESSENTIAL,
          maxQuestions = 1,
          proactivityLevel = ProactivityLevel.HELPFUL_TAKEOVER,
          ttsRateMultiplier = 0.92f,
        ),
        SignalSpec(
          signal = AffectiveSignal.SADNESS,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:estoy|me\s+siento)\s+(?:muy\s+|bastante\s+|un\s+poco\s+)?(?:triste|hundid[oa]|desanimad[oa]|de\s+baj[oó]n|apagad[oa]|sol[oa]|hech[oa]\s+polvo\s+an[ií]micamente)\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:qu[eé]\s+tristeza|tengo\s+ganas\s+de\s+llorar|me\s+ha\s+dado\s+un\s+baj[oó]n|llevo\s+un\s+d[ií]a\s+(?:dur[ií]simo|horrible|muy\s+triste))\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:estoy\s+de\s+baj[oó]n|me\s+da\s+mucha\s+pena|hoy\s+no\s+es\s+mi\s+mejor\s+d[ií]a|estoy\s+sin\s+[aá]nimo)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Cálido, sereno y respetuoso, sin dramatizar ni dar sermones",
          lengthDirective = ResponseLengthDirective.SHORT,
          detailLevel = DetailLevelDirective.ESSENTIAL,
          maxQuestions = 1,
          proactivityLevel = ProactivityLevel.LOW,
          ttsRateMultiplier = 0.92f,
        ),
        SignalSpec(
          signal = AffectiveSignal.ANGER,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:estoy|me\s+tiene)\s+(?:muy\s+|s[uú]per\s+)?(?:enfadad[oa]|furios[oa]|cabread[oa]|indignad[oa]|hart[oa]|quemad[oa])\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:qu[eé]\s+rabia\s+me\s+da|me\s+saca\s+de\s+quicio|me\s+pone\s+de\s+(?:los\s+nervios|mala\s+leche)|estoy\s+que\s+trino)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:estoy\s+(?:molest[oa]|enojad[oa])|qu[eé]\s+fastidio|menuda\s+faena)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Templado, respetuoso y resolutivo, sin ponerse a la defensiva",
          lengthDirective = ResponseLengthDirective.SHORT,
          detailLevel = DetailLevelDirective.ESSENTIAL,
          maxQuestions = 0,
          proactivityLevel = ProactivityLevel.MINIMAL,
          ttsRateMultiplier = 0.95f,
        ),
        SignalSpec(
          signal = AffectiveSignal.FRUSTRATION,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:estoy|me\s+siento|me\s+tiene)\s+(?:muy\s+|bastante\s+|un\s+poco\s+)?frustrad[oa]\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:qu[eé]\s+frustraci[oó]n|me\s+estoy\s+desesperando(?:\s+con\s+esto)?|no\s+hay\s+manera\s+de\s+que\s+(?:salga|funcione)|he\s+probado\s+de\s+todo\s+y\s+nada|llevo\s+horas\s+atascad[oa]|otra\s+vez\s+(?:el\s+mismo\s+(?:fallo|error)|igual))\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:sigue\s+sin\s+(?:ir|funcionar)|vuelve\s+a\s+fallar|no\s+sale\s+ni\s+a\s+la\s+de\s+tres|estoy\s+atascad[oa]\s+con\s+esto)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Calmado, práctico y orientado a desbloquear",
          lengthDirective = ResponseLengthDirective.SHORT,
          detailLevel = DetailLevelDirective.STEP_BY_STEP,
          maxQuestions = 1,
          proactivityLevel = ProactivityLevel.LOW,
          ttsRateMultiplier = 0.95f,
        ),
        SignalSpec(
          signal = AffectiveSignal.CONFUSION,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:estoy\s+(?:hech[oa]\s+un\s+l[ií]o|muy\s+confundid[oa]|confundid[oa]|muy\s+perdid[oa]|perdid[oa]\s+del\s+todo)|no\s+entiendo\s+nada|no\s+me\s+entero(?:\s+de\s+nada)?|no\s+lo\s+pillo|no\s+me\s+aclaro|no\s+s[eé]\s+por\s+d[oó]nde\s+empezar)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:qu[eé]\s+l[ií]o\s+tengo|estoy\s+(?:algo\s+|un\s+poco\s+)?(?:perdid[oa]|confus[oa])|me\s+he\s+perdido\s+en\s+esto|no\s+me\s+queda\s+claro)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Paciente, claro y estructurado, sin sonar condescendiente",
          lengthDirective = ResponseLengthDirective.SHORT,
          detailLevel = DetailLevelDirective.STEP_BY_STEP,
          maxQuestions = 1,
          proactivityLevel = ProactivityLevel.NORMAL,
          ttsRateMultiplier = 0.94f,
        ),
        SignalSpec(
          signal = AffectiveSignal.MENTAL_OVERLOAD,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:estoy|me\s+siento)\s+(?:muy\s+|totalmente\s+)?(?:saturad[oa]|desbordad[oa]|sobrecargad[oa]|agobiad[oa]|colapsad[oa])\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:tengo\s+la\s+cabeza\s+(?:a\s+mil|saturada|bloqueada)|no\s+doy\s+abasto|demasiada\s+informaci[oó]n|tengo\s+mil\s+(?:cosas|frentes)\s+(?:en\s+la\s+cabeza|abiert[oa]s)|me\s+va\s+a\s+explotar\s+la\s+cabeza)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:qu[eé]\s+(?:agobio|saturaci[oó]n)|llevo\s+demasiado\s+encima|vamos\s+de\s+una\s+en\s+una\s+que\s+me\s+saturo)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Sereno y ordenador, bajando la carga mental",
          lengthDirective = ResponseLengthDirective.ULTRASHORT,
          detailLevel = DetailLevelDirective.ESSENTIAL,
          maxQuestions = 1,
          proactivityLevel = ProactivityLevel.HELPFUL_TAKEOVER,
          ttsRateMultiplier = 0.91f,
        ),
        SignalSpec(
          signal = AffectiveSignal.ENTHUSIASM,
          strongPatterns =
            listOf(
              Regex(
                """\b(?:qu[eé]\s+ilusi[oó]n|estoy\s+(?:s[uú]per\s+|muy\s+)?(?:emocionad[oa]|entusiasmad[oa]|motivad[ií]sim[oa]|ilusionad[oa])|me\s+encanta\s+(?:la\s+idea|c[oó]mo\s+qued[oó])|qu[eé]\s+ganas\s+tengo\s+de)\b""",
                RegexOption.IGNORE_CASE,
              ),
              Regex(
                """\b(?:ha\s+salido\s+(?:brutal|espectacular|de\s+lujo)|me\s+has\s+alegrado\s+el\s+d[ií]a)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          moderatePatterns =
            listOf(
              Regex(
                """\b(?:qu[eé]\s+alegr[ií]a|vamos\s+con\s+todo|por\s+fin\s+lo\s+tenemos)\b""",
                RegexOption.IGNORE_CASE,
              ),
            ),
          toneDirective = "Ágil, cómplice y positivo sin empalagar",
          lengthDirective = ResponseLengthDirective.BALANCED,
          detailLevel = DetailLevelDirective.FULL,
          maxQuestions = 2,
          proactivityLevel = ProactivityLevel.HIGH,
          ttsRateMultiplier = 1.06f,
        ),
      )

    private val USER_META_CORRECTION_REGEX =
      Regex(
        """\b(?:no\s+me\s+pasa\s+nada|estoy\s+bien,?\s+(?:no\s+te\s+preocupes|tranquil[oa]|en\s+serio)|malinterpretaste|has\s+entendido\s+mal|no\s+interpretes|solo\s+voy\s+con\s+prisa|es\s+mi\s+forma\s+de\s+hablar|no\s+hables\s+tan\s+corto|no\s+adaptes\s+(?:el\s+)?tono|modo\s+normal|no\s+estoy\s+as[ií])\b""",
        RegexOption.IGNORE_CASE,
      )

    private val USER_NEGATED_STATE_REGEX =
      Regex(
        """\b(?:no|tampoco|para\s+nada|en\s+absoluto)\s+(?:estoy|me\s+siento|ando)\s+(?:as[ií]|enfadad[oa]|molest[oa]|cabread[oa]|furios[oa]|frustrad[oa]|cansad[oa]|agotad[oa]|triste|desanimad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|confundid[oa]|confus[oa]|nervios[oa])\b""",
        RegexOption.IGNORE_CASE,
      )

    private val EXPLICIT_LENGTH_DETAILED_REGEX =
      Regex(
        """\b(?:dame\s+(?:todo\s+el\s+)?detalle|expl[ií]ca(?:me)?lo?\s+(?:bien|todo|a\s+fondo|paso\s+a\s+paso|con\s+detalle|detallado)|respuesta\s+larga|no\s+(?:seas|vayas\s+tan)\s+(?:breve|cort[oa])|sin\s+resumir|desarr[oó]llalo|profundiza)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val EXPLICIT_LENGTH_SHORT_REGEX =
      Regex(
        """\b(?:s[eé]\s+breve|m[aá]s\s+(?:corto|breve)|en\s+(?:pocas\s+palabras|una\s+l[ií]nea|dos\s+l[ií]neas)|solo\s+el\s+resumen|al\s+grano|res[uú]me(?:me)?lo?)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val DEFINITIONAL_OR_META_REGEX =
      Regex(
        """\b(?:qu[eé]\s+(?:es|significa|quiere\s+decir)\s+(?:la\s+|el\s+)?(?:frustraci[oó]n|saturaci[oó]n\s+mental|tristeza|cansancio|enfado|confusi[oó]n|entusiasmo|ansiedad)|c[oó]mo\s+se\s+(?:define|llama|detecta)|pon\s+un\s+ejemplo\s+de)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val IRONY_OR_JOKING_REGEX =
      Regex(
        """(?:\b(?:ja+j+a+|je+j+e+|ji+j+i+|xd+|lol|es\s+broma|de\s+broma|es\s+co[nñ]a|en\s+co[nñ]a|sarcasmo|ir[oó]nicamente|modo\s+ir[oó]nico|qu[eé]\s+drama\s+jaja)\b|(?:😂|🤣|😜|😝|🙃))""",
        RegexOption.IGNORE_CASE,
      )

    private val ENTHUSIASM_SARCASM_REGEX =
      Regex(
        """\b(?:sarcasmo|ir[oó]nico|es\s+broma|de\s+broma|es\s+co[nñ]a|s[ií]\s+claro)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val NEGATED_AFFECT_CLAUSE_REGEX =
      Regex(
        """\b(?:no|ni|tampoco|nunca|jam[aá]s|para\s+nada|en\s+absoluto|sin)\s+(?:(?:me\s+)?(?:siento|estoy|estaba|ando|vengo|parezco|est[eé]|sentirme|estar)\s+)?(?:muy\s+|tan\s+|nada\s+|un\s+poco\s+|algo\s+|s[uú]per\s+|bastante\s+)?(?:cansad[oa]|agotad[oa]|fundid[oa]|reventad[oa]|triste|hundid[oa]|deprimid[oa]|desanimad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|molest[oa]|indignad[oa]|frustrad[oa]|desesperad[oa]|confundid[oa]|confus[oa]|perdid[oa]|liad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|entusiasmad[oa]|emocionad[oa]|motivad[oa])(?:\s+(?:ni|o|y)\s+(?:muy\s+|tan\s+|un\s+poco\s+)?(?:cansad[oa]|agotad[oa]|fundid[oa]|reventad[oa]|triste|hundid[oa]|deprimid[oa]|desanimad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|molest[oa]|indignad[oa]|frustrad[oa]|desesperad[oa]|confundid[oa]|confus[oa]|perdid[oa]|liad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|entusiasmad[oa]|emocionad[oa]|motivad[oa]))*\b""",
        RegexOption.IGNORE_CASE,
      )

    private val HYPOTHETICAL_CLAUSE_REGEX =
      Regex(
        """^\s*(?:si\s+(?:alguien|una\s+persona|un\s+cliente|yo|t[uú])\s+|imagina\s+que\s+|sup[oó]n\s+que\s+|en\s+caso\s+de\s+que\s+)""",
        RegexOption.IGNORE_CASE,
      )

    private val THIRD_PARTY_SUBJECT_REGEX =
      Regex(
        """\b(?:(?:el\s+(?:cliente|usuario|proveedor|jefe|equipo|texto|correo|mensaje|pdf|documento|informe)|la\s+(?:clienta|gente|persona|jefa|carta)|mi\s+(?:jefe|jefa|cliente|socio|amigo|amiga|pareja|compa[nñ]ero|hermano|hermana|madre|padre)|un\s+(?:cliente|amigo|compa[nñ]ero)|(?:ellos|ellas))\s+(?:(?:me|nos|le)\s+)?(?:dijo|dec[ií]a|dice|escribe|escribi[oó]|coment[oó]|pone|pon[ií]a|est[aá]n?|estaba|se\s+siente|parece|anda)\b|en\s+el\s+(?:correo|pdf|mensaje|documento|chat)\s+(?:pone|dice|viene)\b)""",
        RegexOption.IGNORE_CASE,
      )

    private val PROBLEM_CONTEXT_REGEX =
      Regex(
        """\b(?:falla|fallo|error|no\s+va|no\s+funciona|no\s+sale|atascad[oa]|otra\s+vez|sigue\s+sin)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val POSITIVE_AFFECT_STEM_REGEX =
      Regex(
        """\b(?:emocionad[oa]|entusiasmad[oa]|ilusionad[oa]|qu[eé]\s+ilusi[oó]n|qu[eé]\s+alegr[ií]a|motivad[ií]sim[oa]|me\s+encanta)\b""",
        RegexOption.IGNORE_CASE,
      )

    private val NEGATIVE_AFFECT_STEM_REGEX =
      Regex(
        """\b(?:agotad[oa]|cansad[oa]|reventad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|triste|hundid[oa]|desanimad[oa]|frustrad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|hech[oa]\s+un\s+l[ií]o|confundid[oa]|perdid[oa])\b""",
        RegexOption.IGNORE_CASE,
      )

    private val QUOTE_REGEXES =
      listOf(
        Regex(""""[^"\n]{3,}""""),
        Regex("""“[^”\n]{3,}”"""),
        Regex("""«[^»\n]{3,}»"""),
        Regex("""'[^'\n]{5,}'"""),
      )

    private val CLAUSE_SPLIT_REGEX = Regex("""(?<=[.?!;\n])\s+|\s+(?:pero|y\s+luego)\s+""", RegexOption.IGNORE_CASE)
  }

  fun clearSession(sessionKey: String = "mobile") {
    val clean = sessionKey.ifBlank { "mobile" }
    windows.remove(clean)
    vocalBaselines.remove(clean)
  }

  fun clearAllSessions() {
    windows.clear()
    vocalBaselines.clear()
  }

  fun getSessionSnapshotForTests(sessionKey: String = "mobile"): AffectiveSessionWindow? =
    windows[sessionKey.ifBlank { "mobile" }]

  fun getVocalBaselineForTests(sessionKey: String = "mobile"): VocalBaselineWindow? =
    vocalBaselines[sessionKey.ifBlank { "mobile" }]

  private fun evaluateAcousticSignals(
    key: String,
    voice: VoiceProsodySignals?,
    cleanText: String,
    nowMs: Long,
  ): Triple<AffectiveSignal?, Float, Boolean> {
    if (voice == null) return Triple(null, 0f, false)
    val dur = voice.utteranceDurationMs ?: 0L
    val snr = voice.estimatedSnrDb ?: 12f
    if (dur < MIN_VOICE_DURATION_MS || snr < MIN_VOICE_SNR_DB || !voice.speakerQualityOk) {
      return Triple(null, 0f, false)
    }

    val wps = voice.speakingRateWordsPerSec
    val pause = voice.pauseRatio ?: 0f
    val rms = voice.rmsEnergyMean
    val pitchVar = voice.pitchVarianceHz

    val prevBase = vocalBaselines[key]
    if (prevBase == null || (nowMs - prevBase.updatedAtMs) > SESSION_TTL_MS) {
      if (wps != null && rms != null && rms > 0f) {
        vocalBaselines[key] =
          VocalBaselineWindow(
            avgWps = wps,
            avgPauseRatio = pause,
            avgRmsMean = rms,
            avgPitchVar = pitchVar ?: 18f,
            sampleCount = 1,
            updatedAtMs = nowMs,
          )
      }
      return Triple(null, 0f, false)
    }

    val paceRatio = if (wps != null && prevBase.avgWps > 0f) wps / prevBase.avgWps else 1f
    val rmsRatio = if (rms != null && prevBase.avgRmsMean > 0f) rms / prevBase.avgRmsMean else 1f
    val pitchVarRatio =
      if (pitchVar != null && prevBase.avgPitchVar > 0f) pitchVar / prevBase.avgPitchVar else 1f
    val pauseIncrease = pause - prevBase.avgPauseRatio

    val hasProblemWording =
      Regex("""\b(?:falla|fallo|error|otra\s+vez|no\s+va|no\s+funciona|problema|atascad[oa])\b""", RegexOption.IGNORE_CASE)
        .containsMatchIn(cleanText)
    val hasPositiveWording =
      Regex("""\b(?:vamos|listo|perfecto|me\s+encanta|genial|empezar|buena\s+idea|lanzar)\b""", RegexOption.IGNORE_CASE)
        .containsMatchIn(cleanText)

    if (paceRatio <= 0.8f && pause >= maxOf(0.28f, prevBase.avgPauseRatio + 0.1f) && (rmsRatio <= 0.82f || pitchVarRatio <= 0.78f)) {
      val target = if (pause >= 0.42f) AffectiveSignal.MENTAL_OVERLOAD else AffectiveSignal.TIREDNESS
      return Triple(target, 0.68f, true)
    }

    if (paceRatio <= 0.84f && pauseIncrease >= 0.12f && cleanText.contains("?")) {
      return Triple(AffectiveSignal.CONFUSION, 0.65f, true)
    }

    if (paceRatio >= 1.2f && rmsRatio >= 1.18f && pitchVarRatio >= 1.18f) {
      if (hasProblemWording) return Triple(AffectiveSignal.FRUSTRATION, 0.7f, true)
      if (hasPositiveWording) return Triple(AffectiveSignal.ENTHUSIASM, 0.67f, true)
    }

    val alpha = 0.28f
    vocalBaselines[key] =
      VocalBaselineWindow(
        avgWps = if (wps != null) prevBase.avgWps * (1f - alpha) + wps * alpha else prevBase.avgWps,
        avgPauseRatio = prevBase.avgPauseRatio * (1f - alpha) + pause * alpha,
        avgRmsMean = if (rms != null) prevBase.avgRmsMean * (1f - alpha) + rms * alpha else prevBase.avgRmsMean,
        avgPitchVar =
          if (pitchVar != null) prevBase.avgPitchVar * (1f - alpha) + pitchVar * alpha else prevBase.avgPitchVar,
        sampleCount = prevBase.sampleCount + 1,
        updatedAtMs = nowMs,
      )
    return Triple(null, 0f, false)
  }

  fun evaluateTurn(
    sessionKey: String = "mobile",
    input: AffectiveTurnInput,
    enabled: Boolean,
    enableVoiceProsody: Boolean = false,
  ): ConversationAdaptation {
    val key = sessionKey.ifBlank { "mobile" }
    if (!enabled) {
      windows.remove(key)
      vocalBaselines.remove(key)
      return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.DISABLED)
    }

    val nowMs = input.explicitContext.nowMs
    val rawText = input.text.replace("\r\n", "\n").trim()
    if (rawText.isEmpty()) return NEUTRAL

    val allowVoiceProsody = VOICE_PROSODY_PHASE2_ENABLED && enableVoiceProsody
    var voiceChannelUsed = false

    val wantsDetailedExplicit = EXPLICIT_LENGTH_DETAILED_REGEX.containsMatchIn(rawText)
    val wantsShortExplicit = !wantsDetailedExplicit && EXPLICIT_LENGTH_SHORT_REGEX.containsMatchIn(rawText)
    val hasMetaCorrection = USER_META_CORRECTION_REGEX.containsMatchIn(rawText)
    val hasPriorHypothesis = windows.containsKey(key)
    val isNegatedCorrectionOnActiveSession =
      hasPriorHypothesis && USER_NEGATED_STATE_REGEX.containsMatchIn(rawText)

    if (hasMetaCorrection || isNegatedCorrectionOnActiveSession) {
      windows.remove(key)
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return buildOverrideOnly(detailed = wantsDetailedExplicit)
      }
      return NEUTRAL.copy(
        respectUserExplicitInstruction = true,
        suppressionReason = AdaptationSuppressionReason.USER_CORRECTED,
      )
    }

    if (DEFINITIONAL_OR_META_REGEX.containsMatchIn(rawText)) {
      return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.DEFINITIONAL_QUESTION)
    }

    val stripped = stripQuotedAndThirdPartyText(rawText)
    if (stripped.cleaned.isEmpty()) {
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return buildOverrideOnly(detailed = wantsDetailedExplicit)
      }
      return NEUTRAL.copy(
        suppressionReason =
          if (stripped.hadQuotedOrThirdParty) AdaptationSuppressionReason.QUOTED_OR_THIRD_PARTY
          else AdaptationSuppressionReason.NEUTRAL,
      )
    }

    var hadNegatedAffect = false
    val textWithoutNegations =
      NEGATED_AFFECT_CLAUSE_REGEX.replace(stripped.cleaned) {
        hadNegatedAffect = true
        " "
      }.replace(Regex("""\s+"""), " ").trim()

    val hasIronyOrJoke = IRONY_OR_JOKING_REGEX.containsMatchIn(stripped.cleaned)

    if (
      POSITIVE_AFFECT_STEM_REGEX.containsMatchIn(textWithoutNegations) &&
      NEGATIVE_AFFECT_STEM_REGEX.containsMatchIn(textWithoutNegations)
    ) {
      windows.remove(key)
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return buildOverrideOnly(detailed = wantsDetailedExplicit)
      }
      return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.AMBIGUOUS)
    }

    val scores = linkedMapOf<AffectiveSignal, Float>()
    for (spec in SIGNAL_SPECS) {
      if (hasIronyOrJoke && spec.signal != AffectiveSignal.ENTHUSIASM) continue
      if (
        hasIronyOrJoke &&
          spec.signal == AffectiveSignal.ENTHUSIASM &&
          ENTHUSIASM_SARCASM_REGEX.containsMatchIn(stripped.cleaned)
      ) {
        continue
      }

      var score = 0f
      if (spec.strongPatterns.any { it.containsMatchIn(textWithoutNegations) }) {
        score = maxOf(score, 0.85f)
      }
      if (spec.moderatePatterns.any { it.containsMatchIn(textWithoutNegations) }) {
        score = maxOf(score, 0.66f)
      }

      if (
        spec.signal == AffectiveSignal.FRUSTRATION &&
          (input.explicitContext.recentToolErrors >= 2 || input.explicitContext.recentRetries >= 2) &&
          PROBLEM_CONTEXT_REGEX.containsMatchIn(textWithoutNegations)
      ) {
        score = minOf(0.95f, maxOf(score, 0.42f) + 0.34f)
      }

      if (score > 0f) {
        scores[spec.signal] = score
      }
    }

    if (allowVoiceProsody && !hadNegatedAffect && !hasIronyOrJoke && !stripped.hadQuotedOrThirdParty) {
      val (vSignal, vConf, vUsed) =
        evaluateAcousticSignals(key, input.voiceSignals, textWithoutNegations, nowMs)
      if (vUsed && vSignal != null) {
        voiceChannelUsed = true
        val prev = scores[vSignal] ?: 0f
        scores[vSignal] = maxOf(prev, vConf)
      }
    }

    if (scores.isEmpty()) {
      if (hadNegatedAffect || hasIronyOrJoke || stripped.hadQuotedOrThirdParty) {
        if (wantsDetailedExplicit || wantsShortExplicit) {
          return buildOverrideOnly(detailed = wantsDetailedExplicit)
        }
        val reason =
          when {
            hasIronyOrJoke -> AdaptationSuppressionReason.IRONY_OR_JOKING
            hadNegatedAffect -> AdaptationSuppressionReason.NEGATED
            else -> AdaptationSuppressionReason.QUOTED_OR_THIRD_PARTY
          }
        return NEUTRAL.copy(suppressionReason = reason, voiceChannelUsed = voiceChannelUsed)
      }

      val prev = windows[key]
      if (prev != null && (nowMs - prev.updatedAtMs) <= SESSION_TTL_MS && prev.turnsRemaining > 0) {
        val decayed = kotlin.math.round((prev.confidence * 0.78f) * 100f) / 100f
        if (decayed >= CONFIDENCE_THRESHOLD) {
          windows[key] =
            prev.copy(
              confidence = decayed,
              updatedAtMs = nowMs,
              turnsRemaining = prev.turnsRemaining - 1,
            )
          return finalizeAdaptation(prev.signal, decayed, wantsDetailedExplicit, wantsShortExplicit, voiceChannelUsed)
        }
      }
      windows.remove(key)

      if (wantsDetailedExplicit || wantsShortExplicit) {
        return buildOverrideOnly(detailed = wantsDetailedExplicit)
      }
      return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.AMBIGUOUS, voiceChannelUsed = voiceChannelUsed)
    }

    val sorted = scores.entries.sortedByDescending { it.value }
    val top = sorted[0]
    if (sorted.size > 1) {
      val second = sorted[1]
      val conflictingValence =
        (top.key == AffectiveSignal.ENTHUSIASM && second.key != AffectiveSignal.ENTHUSIASM) ||
          (top.key != AffectiveSignal.ENTHUSIASM && second.key == AffectiveSignal.ENTHUSIASM)
      if ((top.value - second.value) < AMBIGUITY_GAP_THRESHOLD && (conflictingValence || top.value < 0.8f)) {
        windows.remove(key)
        if (wantsDetailedExplicit || wantsShortExplicit) {
          return buildOverrideOnly(detailed = wantsDetailedExplicit)
        }
        return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.AMBIGUOUS)
      }
    }

    if (top.value < CONFIDENCE_THRESHOLD) {
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return buildOverrideOnly(detailed = wantsDetailedExplicit)
      }
      return NEUTRAL.copy(suppressionReason = AdaptationSuppressionReason.AMBIGUOUS)
    }

    windows[key] =
      AffectiveSessionWindow(
        signal = top.key,
        confidence = top.value,
        updatedAtMs = nowMs,
        turnsRemaining = SESSION_MAX_TURNS,
      )
    return finalizeAdaptation(top.key, top.value, wantsDetailedExplicit, wantsShortExplicit, voiceChannelUsed)
  }

  private fun stripQuotedAndThirdPartyText(rawText: String): QuotedStripResult {
    var hadQuoted = false
    val keptLines = mutableListOf<String>()
    for (line in rawText.split('\n')) {
      if (line.trimStart().startsWith(">")) {
        hadQuoted = true
      } else {
        keptLines.add(line)
      }
    }
    var text = keptLines.joinToString("\n")
    for (re in QUOTE_REGEXES) {
      if (re.containsMatchIn(text)) {
        hadQuoted = true
        text = re.replace(text, " ")
      }
    }

    val personalClauses = mutableListOf<String>()
    for (clause in text.split(CLAUSE_SPLIT_REGEX)) {
      val trimmed = clause.trim()
      if (trimmed.isEmpty()) continue
      if (THIRD_PARTY_SUBJECT_REGEX.containsMatchIn(trimmed) || HYPOTHETICAL_CLAUSE_REGEX.containsMatchIn(trimmed)) {
        hadQuoted = true
        continue
      }
      personalClauses.add(trimmed)
    }
    return QuotedStripResult(
      cleaned = personalClauses.joinToString(" ").replace(Regex("""\s+"""), " ").trim(),
      hadQuotedOrThirdParty = hadQuoted,
    )
  }

  private fun buildOverrideOnly(detailed: Boolean): ConversationAdaptation {
    val block =
      buildString {
        appendLine("- Preferencia explícita del usuario en este turno:")
        if (detailed) {
          append("  * Desarrolla la explicación con detalle completo y pasos claros tal como pidió el usuario.")
        } else {
          append("  * Mantén la respuesta muy breve y directa tal como pidió el usuario.")
        }
      }
    return ConversationAdaptation(
      active = true,
      candidateSignal = null,
      confidence = 1f,
      toneDirective = "Directo y respetuoso con la petición del usuario",
      lengthDirective = ResponseLengthDirective.USER_OVERRIDE,
      detailLevel = DetailLevelDirective.USER_OVERRIDE,
      maxQuestions = if (detailed) 2 else 1,
      proactivityLevel = ProactivityLevel.NORMAL,
      ttsRateMultiplier = 1.0f,
      respectUserExplicitInstruction = true,
      voiceChannelUsed = false,
      suppressionReason = AdaptationSuppressionReason.EXPLICIT_OVERRIDE,
      promptBlock = block,
    )
  }

  private fun finalizeAdaptation(
    signal: AffectiveSignal,
    confidence: Float,
    wantsDetailedExplicit: Boolean,
    wantsShortExplicit: Boolean,
    voiceChannelUsed: Boolean,
  ): ConversationAdaptation {
    val spec = SIGNAL_SPECS.firstOrNull { it.signal == signal } ?: return NEUTRAL
    val hasExplicitLen = wantsDetailedExplicit || wantsShortExplicit
    val lengthDir = if (hasExplicitLen) ResponseLengthDirective.USER_OVERRIDE else spec.lengthDirective
    val detailDir = if (hasExplicitLen) DetailLevelDirective.USER_OVERRIDE else spec.detailLevel

    val lengthRuleText =
      when (lengthDir) {
        ResponseLengthDirective.USER_OVERRIDE ->
          "Respeta estrictamente la extensión solicitada explícitamente por el usuario."
        ResponseLengthDirective.ULTRASHORT -> "Muy breve (1 a 3 líneas claras, sin relleno)."
        ResponseLengthDirective.SHORT -> "Concisa y al grano, en pocos puntos claros."
        ResponseLengthDirective.DETAILED -> "Completa y ordenada."
        ResponseLengthDirective.BALANCED -> "Proporcional a la consulta."
      }
    val detailRuleText =
      when (detailDir) {
        DetailLevelDirective.USER_OVERRIDE -> "Nivel de detalle fijado por el usuario."
        DetailLevelDirective.ESSENTIAL -> "Solo información esencial accionable."
        DetailLevelDirective.STEP_BY_STEP -> "Un paso práctico claro por bloque."
        DetailLevelDirective.NORMAL, DetailLevelDirective.FULL -> "Detalle completo si aporta valor."
      }
    val initiativeText =
      when (spec.proactivityLevel) {
        ProactivityLevel.HELPFUL_TAKEOVER ->
          "Baja frecuencia de sugerencias extra; ofrece encargarte de los pasos mecánicos si ayuda."
        ProactivityLevel.MINIMAL -> "No añadas sugerencias no pedidas."
        ProactivityLevel.LOW -> "Sugerencias mínimas, centradas únicamente en resolver lo actual."
        ProactivityLevel.HIGH -> "Puedes proponer 1 o 2 siguientes pasos útiles."
        ProactivityLevel.NORMAL -> "Iniciativa equilibrada."
      }

    val block =
      buildString {
        appendLine("- Calibración conversacional discreta (estado tentativo de sesión; NO lo verbalices como etiqueta ni hagas diagnósticos):")
        appendLine("  * Tono: ${spec.toneDirective}.")
        appendLine("  * Extensión: $lengthRuleText")
        appendLine("  * Detalle: $detailRuleText")
        appendLine("  * Preguntas máximas en este turno: ${spec.maxQuestions}.")
        appendLine("  * Iniciativa y sugerencias: $initiativeText")
        append("  * Prioridad absoluta: si el usuario pide más detalle, menos texto o te corrige, obedece al usuario al instante y descarta cualquier suposición previa.")
      }

    return ConversationAdaptation(
      active = true,
      candidateSignal = signal,
      confidence = confidence,
      toneDirective = spec.toneDirective,
      lengthDirective = lengthDir,
      detailLevel = detailDir,
      maxQuestions = spec.maxQuestions,
      proactivityLevel = spec.proactivityLevel,
      ttsRateMultiplier = spec.ttsRateMultiplier,
      respectUserExplicitInstruction = hasExplicitLen,
      voiceChannelUsed = voiceChannelUsed,
      suppressionReason = null,
      promptBlock = block,
    )
  }
}
