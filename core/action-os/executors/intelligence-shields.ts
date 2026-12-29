import * as fs from 'fs';
import * as path from 'path';
import { academyStore } from '../../knowledge/academy-store';
import { findUserDocumentsSafe } from '../../security-os/document-finder';
import { resolveSafeWorkspacePath } from '../../security-os/path-guard';
import { agendaReminderService } from '../timers/agenda-reminder-service';

const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29,
  BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29,
  ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20,
  LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19,
  MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SE: 24, SI: 19, SK: 24, SM: 27, TN: 24, TR: 26, UA: 29,
  VA: 22, VG: 24, XK: 20
};

export interface IIbanCheckResult {
  raw: string;
  normalized: string;
  countryCode: string;
  validFormat: boolean;
  validMod97: boolean;
  expectedLength?: number;
  actualLength: number;
  reason: string;
}

export function verifyIbanMod97(rawIban: string): IIbanCheckResult {
  const normalized = String(rawIban || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const countryCode = normalized.slice(0, 2);
  const expectedLength = IBAN_LENGTHS[countryCode];

  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(normalized)) {
    return {
      raw: rawIban,
      normalized,
      countryCode,
      validFormat: false,
      validMod97: false,
      expectedLength,
      actualLength: normalized.length,
      reason: 'Formato IBAN sintácticamente inválido.'
    };
  }

  if (expectedLength && normalized.length !== expectedLength) {
    return {
      raw: rawIban,
      normalized,
      countryCode,
      validFormat: false,
      validMod97: false,
      expectedLength,
      actualLength: normalized.length,
      reason: `Longitud incorrecta para ${countryCode}: esperados ${expectedLength} caracteres, recibidos ${normalized.length}.`
    };
  }

  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let numericStr = '';
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      numericStr += rearranged[i];
    } else if (ch >= 65 && ch <= 90) {
      numericStr += String(ch - 55);
    }
  }

  // Cálculo MOD-97 en bloques enteros seguros (sin desbordar Number.MAX_SAFE_INTEGER)
  let remainder = 0;
  for (let offset = 0; offset < numericStr.length; offset += 7) {
    const block = String(remainder) + numericStr.slice(offset, offset + 7);
    remainder = Number(block) % 97;
  }

  const validMod97 = remainder === 1;
  return {
    raw: rawIban,
    normalized,
    countryCode,
    validFormat: true,
    validMod97,
    expectedLength,
    actualLength: normalized.length,
    reason: validMod97
      ? `IBAN ${countryCode} matemáticamente válido (MOD-97 = 1).`
      : `ALERTA: Dígitos de control IBAN inválidos (MOD-97 = ${remainder} ≠ 1). Posible errata o manipulación.`
  };
}

function readSmallSafeWorkspaceDocs(
  workspacePath: string,
  authorizedRoots?: string[],
  limitFiles = 12
): Array<{ filePath: string; fileName: string; text: string }> {
  const results: Array<{ filePath: string; fileName: string; text: string }> = [];
  const textExts = new Set(['.txt', '.md', '.csv', '.json', '.tsv', '.html']);

  const addIfReadable = (fullPath: string) => {
    if (results.length >= limitFiles) return;
    try {
      const checked = resolveSafeWorkspacePath({
        targetPath: fullPath,
        workspacePath,
        authorizedRoots,
        operation: 'read'
      });
      if (!checked.exists || !textExts.has(path.extname(checked.canonicalPath).toLowerCase())) {
        return;
      }
      const stat = fs.statSync(checked.canonicalPath);
      if (!stat.isFile() || stat.size > 512 * 1024) return;
      results.push({
        filePath: checked.canonicalPath,
        fileName: path.basename(checked.canonicalPath),
        text: fs.readFileSync(checked.canonicalPath, 'utf8')
      });
    } catch {}
  };

  try {
    const entries = fs.readdirSync(workspacePath, { withFileTypes: true });
    for (const ent of entries) {
      if (results.length >= limitFiles) break;
      const full = path.join(workspacePath, ent.name);
      if (ent.isFile()) {
        addIfReadable(full);
      } else if (ent.isDirectory() && !ent.name.startsWith('.') && ent.name !== 'node_modules') {
        try {
          const nested = fs.readdirSync(full, { withFileTypes: true });
          for (const child of nested) {
            if (child.isFile()) addIfReadable(path.join(full, child.name));
          }
        } catch {}
      }
    }
  } catch {}

  if (results.length < limitFiles) {
    try {
      const extra = findUserDocumentsSafe({
        query: 'factura presupuesto iban contrato',
        workspacePath,
        authorizedRoots,
        maxResults: 6
      });
      for (const f of extra) {
        if (!results.some((r) => r.filePath.toLowerCase() === f.canonicalPath.toLowerCase())) {
          addIfReadable(f.canonicalPath);
        }
      }
    } catch {}
  }

  return results;
}

export function scanPhishingAndIban(params: {
  text: string;
  senderEmail?: string;
  claimedName?: string;
  workspacePath: string;
  authorizedRoots?: string[];
}): {
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskScore: number;
  ibansChecked: IIbanCheckResult[];
  historicalIbanMismatches: Array<{
    incomingIban: string;
    historicalIban: string;
    sourceFile: string;
  }>;
  phishingSignals: string[];
  recommendation: string;
} {
  const raw = String(params.text || '');
  const sender = String(params.senderEmail || '').trim().toLowerCase();
  const claimed = String(params.claimedName || '').trim().toLowerCase();
  const phishingSignals: string[] = [];
  let score = 0;

  // 1. Extraer IBANs del mensaje o factura
  const ibanMatches = Array.from(
    new Set(
      (raw.match(/\b[A-Z]{2}\s?\d{2}(?:[\s-]?[A-Z0-9]){10,28}\b/gi) || []).map((s) =>
        s.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
      )
    )
  ).slice(0, 8);
  const ibansChecked = ibanMatches.map((i) => verifyIbanMod97(i));

  for (const check of ibansChecked) {
    if (!check.validMod97) {
      score += 45;
      phishingSignals.push(`IBAN inválido (${check.normalized}): ${check.reason}`);
    }
  }

  // 2. Comparar IBAN entrante con facturas/archivos históricos del workspace
  const historicalIbanMismatches: Array<{
    incomingIban: string;
    historicalIban: string;
    sourceFile: string;
  }> = [];

  if (ibansChecked.length > 0 && params.workspacePath) {
    const docs = readSmallSafeWorkspaceDocs(params.workspacePath, params.authorizedRoots, 14);
    for (const doc of docs) {
      const histIbans = (doc.text.match(/\b[A-Z]{2}\s?\d{2}(?:[\s-]?[A-Z0-9]){10,28}\b/gi) || []).map(
        (s) => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
      );
      if (histIbans.length === 0) continue;
      const docMatchesClaimed =
        !claimed || doc.text.toLowerCase().includes(claimed) || doc.fileName.toLowerCase().includes(claimed);
      if (!docMatchesClaimed) continue;
      for (const inc of ibansChecked) {
        const diffHist = histIbans.find((h) => h !== inc.normalized && h.slice(0, 2) === inc.countryCode);
        if (diffHist) {
          score += 45;
          historicalIbanMismatches.push({
            incomingIban: inc.normalized,
            historicalIban: diffHist,
            sourceFile: doc.fileName
          });
          phishingSignals.push(
            `Cambio de IBAN detectado frente a historial (${doc.fileName}): antes ${diffHist.slice(0, 8)}… vs nuevo ${inc.normalized.slice(0, 8)}…`
          );
        }
      }
    }
  }

  // 3. Señales clásicas de BEC / cambio de cuenta / phishing
  if (
    /\b(cambio\s+de\s+cuenta|nuevo\s+iban|nueva\s+cuenta\s+bancaria|transferencia\s+urgente|pague?\s+hoy\s+mismo|suspendida?\s+tu\s+cuenta|verificar\s+identidad)\b/i.test(
      raw
    )
  ) {
    score += 25;
    phishingSignals.push('Lenguaje de urgencia o cambio repentino de cuenta bancaria (patrón BEC/fraude).');
  }

  const urls = raw.match(/https?:\/\/[^\s)>"']+/gi) || [];
  for (const u of urls.slice(0, 6)) {
    try {
      const parsed = new URL(u);
      const host = parsed.hostname.toLowerCase();
      if (host.includes('xn--')) {
        score += 35;
        phishingSignals.push(`Dominio punycode sospechoso: ${host}`);
      }
      if (parsed.protocol === 'http:' && /(login|bank|banco|pago|pay|auth|factur|aeat|hacienda)/i.test(u)) {
        score += 25;
        phishingSignals.push(`Enlace sin cifrar HTTP para operación sensible: ${host}`);
      }
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
        score += 35;
        phishingSignals.push(`URL apunta a una IP directa en lugar de un dominio corporativo: ${host}`);
      }
    } catch {}
  }

  if (sender && claimed) {
    const senderDomain = sender.split('@')[1] || '';
    const freeDomains = new Set(['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'proton.me']);
    if (freeDomains.has(senderDomain) && ibansChecked.length > 0) {
      score += 15;
      phishingSignals.push(`Remitente usa correo gratuito (${senderDomain}) reclamando un pago o factura.`);
    }
  }

  score = Math.min(100, score);
  const riskLevel: 'low' | 'medium' | 'high' | 'critical' =
    score >= 70 ? 'critical' : score >= 45 ? 'high' : score >= 20 ? 'medium' : 'low';

  const recommendation =
    riskLevel === 'critical' || riskLevel === 'high'
      ? 'NO PAGUES ni pulses enlaces todavía. Confirma por teléfono usando un número conocido del proveedor antes de transferir.'
      : riskLevel === 'medium'
        ? 'Revisa manualmente el remitente y el IBAN antes de operar.'
        : 'Sin anomalías graves detectadas en IBAN ni enlaces analizados.';

  return {
    riskLevel,
    riskScore: score,
    ibansChecked,
    historicalIbanMismatches,
    phishingSignals,
    recommendation
  };
}

function extractMoneyNumbers(text: string): number[] {
  const matches =
    text.match(
      /(?:\b\d{1,3}(?:[.\s]\d{3})+(?:,\d{1,2})?|\b\d+(?:[.,]\d{1,2})?)(?=\s*(?:€|eur|euros|\$|usd))/gi
    ) || [];
  return matches
    .map((m) =>
      Number(
        m
          .replace(/\s+/g, '')
          .replace(/\.(?=\d{3}(?:[,\s]|$))/g, '')
          .replace(',', '.')
      )
    )
    .filter((n) => Number.isFinite(n) && n > 0);
}

const RISKY_CLAUSE_REGEX =
  /\b(renovaci[oó]n\s+autom[aá]tica|penalizaci[oó]n|indemnizaci[oó]n|exclusividad|pr[oó]rroga\s+t[aá]cita|permanencia|revisi[oó]n\s+ipc|sin\s+derecho\s+a\s+devoluci[oó]n|arbitraje)\b/i;

export function auditContractDiff(params: {
  textA: string;
  textB: string;
  labelA?: string;
  labelB?: string;
}): {
  labelA: string;
  labelB: string;
  amountsA: number[];
  amountsB: number[];
  percentagesA: string[];
  percentagesB: string[];
  datesA: string[];
  datesB: string[];
  addedLines: string[];
  removedLines: string[];
  riskyAddedClauses: string[];
  silentChangesSummary: string[];
} {
  const labelA = params.labelA?.trim() || 'Versión A (Anterior / Borrador)';
  const labelB = params.labelB?.trim() || 'Versión B (Nueva / Recibida)';
  const linesA = String(params.textA || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const linesB = String(params.textB || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const setA = new Set(linesA);
  const setB = new Set(linesB);

  const addedLines = linesB.filter((l) => !setA.has(l)).slice(0, 40);
  const removedLines = linesA.filter((l) => !setB.has(l)).slice(0, 40);

  const amountsA = extractMoneyNumbers(params.textA || '');
  const amountsB = extractMoneyNumbers(params.textB || '');
  const percentagesA = (String(params.textA || '').match(/\b\d+(?:[.,]\d+)?\s*%/g) || []).slice(0, 20);
  const percentagesB = (String(params.textB || '').match(/\b\d+(?:[.,]\d+)?\s*%/g) || []).slice(0, 20);
  const dateRegex = /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/g;
  const datesA = Array.from(new Set(String(params.textA || '').match(dateRegex) || []));
  const datesB = Array.from(new Set(String(params.textB || '').match(dateRegex) || []));
  const riskyAddedClauses = addedLines.filter((l) => RISKY_CLAUSE_REGEX.test(l));

  const silentChangesSummary: string[] = [];
  if (JSON.stringify(amountsA) !== JSON.stringify(amountsB)) {
    silentChangesSummary.push(`Importes modificados: antes [${amountsA.join(', ')}] -> ahora [${amountsB.join(', ')}].`);
  }
  if (JSON.stringify(percentagesA) !== JSON.stringify(percentagesB)) {
    silentChangesSummary.push(`Porcentajes modificados: antes [${percentagesA.join(', ')}] -> ahora [${percentagesB.join(', ')}].`);
  }
  if (JSON.stringify(datesA) !== JSON.stringify(datesB)) {
    silentChangesSummary.push(`Fechas cambiadas: antes [${datesA.join(', ')}] -> ahora [${datesB.join(', ')}].`);
  }
  if (riskyAddedClauses.length > 0) {
    silentChangesSummary.push(`Detectadas ${riskyAddedClauses.length} cláusula(s) nueva(s) de riesgo (permanencia/penalización/renovación).`);
  }
  if (silentChangesSummary.length === 0 && addedLines.length === 0 && removedLines.length === 0) {
    silentChangesSummary.push('Ambas versiones son idénticas.');
  }

  return {
    labelA,
    labelB,
    amountsA,
    amountsB,
    percentagesA,
    percentagesB,
    datesA,
    datesB,
    addedLines,
    removedLines,
    riskyAddedClauses,
    silentChangesSummary
  };
}

export function crossCheckContradictions(params: {
  topic: string;
  workspacePath: string;
  authorizedRoots?: string[];
  extraNotes?: string;
}): {
  topic: string;
  sourcesScanned: number;
  contradictions: Array<{
    kind: 'price_mismatch' | 'iban_mismatch' | 'academy_conflict' | 'schedule_note';
    detail: string;
    sources: string[];
  }>;
  academyRulesChecked: number;
  remindersChecked: number;
} {
  const topicLower = String(params.topic || '').toLowerCase();
  const docs = readSmallSafeWorkspaceDocs(params.workspacePath, params.authorizedRoots, 14);
  if (params.extraNotes?.trim()) {
    docs.unshift({ filePath: 'notas_turno', fileName: 'Notas del turno', text: params.extraNotes });
  }

  const relevantDocs = docs.filter(
    (d) => !topicLower || d.fileName.toLowerCase().includes(topicLower) || d.text.toLowerCase().includes(topicLower)
  );
  const scanDocs = relevantDocs.length > 0 ? relevantDocs : docs;

  const contradictions: Array<{
    kind: 'price_mismatch' | 'iban_mismatch' | 'academy_conflict' | 'schedule_note';
    detail: string;
    sources: string[];
  }> = [];

  const seenAmountsByDoc: Array<{ doc: string; amounts: number[] }> = [];
  const seenIbans = new Map<string, string[]>();

  for (const d of scanDocs) {
    const nums = extractMoneyNumbers(d.text);
    if (nums.length > 0) seenAmountsByDoc.push({ doc: d.fileName, amounts: nums });

    const ibans = (d.text.match(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,28}\b/gi) || []).map((i) => i.toUpperCase());
    for (const ib of ibans) {
      const list = seenIbans.get(ib) || [];
      if (!list.includes(d.fileName)) list.push(d.fileName);
      seenIbans.set(ib, list);
    }
  }

  if (seenIbans.size > 1) {
    contradictions.push({
      kind: 'iban_mismatch',
      detail: `Se han encontrado ${seenIbans.size} IBAN distintos en documentos sobre "${params.topic || 'el proyecto'}".`,
      sources: Array.from(seenIbans.entries()).map(([ib, files]) => `${ib.slice(0, 8)}… (${files.join(', ')})`)
    });
  }

  if (seenAmountsByDoc.length >= 2) {
    const distinctTotals = new Map<number, string[]>();
    for (const entry of seenAmountsByDoc) {
      const maxNum = Math.max(...entry.amounts);
      const arr = distinctTotals.get(maxNum) || [];
      arr.push(entry.doc);
      distinctTotals.set(maxNum, arr);
    }
    if (distinctTotals.size > 1) {
      contradictions.push({
        kind: 'price_mismatch',
        detail: `Diferencia entre importes máximos detectados (${Array.from(distinctTotals.keys()).join(' € vs ')} €).`,
        sources: Array.from(distinctTotals.values()).flat()
      });
    }
  }

  const approvedRules = academyStore.listRules({ status: 'approved' });
  const reminders = agendaReminderService.listReminders(false);

  return {
    topic: params.topic,
    sourcesScanned: scanDocs.length,
    contradictions,
    academyRulesChecked: approvedRules.length,
    remindersChecked: reminders.length
  };
}

export function buildCouncilOfThreePerspectives(params: {
  dilemma: string;
  budgetOrAmountEuros?: number;
  monthlyImpactEuros?: number;
}): {
  dilemma: string;
  perspectives: Array<{
    role: string;
    focus: string;
    checklist: string[];
  }>;
  financialMetrics: Record<string, number | string>;
} {
  const budget = Number(params.budgetOrAmountEuros || 0);
  const monthlyImpact = Number(params.monthlyImpactEuros || 0);
  const paybackMonths =
    budget > 0 && monthlyImpact > 0 ? Number((budget / monthlyImpact).toFixed(1)) : 'N/A (faltan cifras)';

  return {
    dilemma: String(params.dilemma || '').trim(),
    perspectives: [
      {
        role: 'CFO / Financiero',
        focus: 'Liquidez, payback, coste de oportunidad y margen neto.',
        checklist: [
          budget > 0 ? `Desembolso inicial evaluado: ${budget.toFixed(2)} €.` : 'Definir coste total TCO antes de firmar.',
          `Plazo estimado de retorno (Payback): ${paybackMonths} meses.`,
          'Mantener colchón mínimo de tesorería tras la operación.'
        ]
      },
      {
        role: 'Abogado / Auditor de Riesgos',
        focus: 'Cláusulas de salida, responsabilidad, SLA, permanencia y privacidad.',
        checklist: [
          'Exigir cláusula de cancelación sin penalización desproporcionada.',
          'Verificar cumplimiento LOPD/RGPD si intervienen datos de clientes.',
          'Documentar entregables y fechas límite por escrito.'
        ]
      },
      {
        role: 'Estratega Comercial / Producto',
        focus: 'Diferenciación, captación de clientes, tracción y velocidad de ejecución.',
        checklist: [
          'Validar si desbloquea ingresos recurrentes o ahorro de horas semanales.',
          'Diseñar prueba piloto acotada de 14-30 días antes del compromiso anual.',
          'Definir métrica de éxito clara en el primer mes.'
        ]
      }
    ],
    financialMetrics: {
      budgetOrAmountEuros: budget,
      monthlyImpactEuros: monthlyImpact,
      estimatedPaybackMonths: paybackMonths
    }
  };
}

export function parseLegalFinePrint(rawText: string): {
  organismo: string;
  tipoActo: string;
  expediente: string;
  importeEuros: number | null;
  plazoDiasHabiles: number | null;
  fechaLimiteDetectada: string | null;
  resumenLlano: string;
  borradorAlegacion: string;
} {
  const txt = String(rawText || '');
  const organismo =
    /\b(aeat|agencia\s+tributaria|hacienda)\b/i.test(txt)
      ? 'Agencia Tributaria (AEAT / Hacienda)'
      : /\b(dgt|tr[aá]fico)\b/i.test(txt)
        ? 'Dirección General de Tráfico (DGT)'
        : /\b(seguridad\s+social|tgss)\b/i.test(txt)
          ? 'Tesorería General de la Seguridad Social'
          : /\b(ayuntamiento|recaudaci[oó]n\s+municipal)\b/i.test(txt)
            ? 'Ayuntamiento / Administración Local'
            : /\b(juzgado|tribunal)\b/i.test(txt)
              ? 'Órgano Judicial'
              : 'Administración / Entidad Emisora';

  const tipoActo =
    /\bapremio\b/i.test(txt)
      ? 'Providencia de Apremio (urgente)'
      : /\bsanci[oó]n|multa\b/i.test(txt)
        ? 'Propuesta de Sanción / Multa'
        : /\brequerimiento\b/i.test(txt)
          ? 'Requerimiento de documentación o pago'
          : 'Notificación formal / Contrato';

  const expMatch = txt.match(/\b(?:expediente|ref(?:erencia)?|csv|procedimiento)\s*[:#º°-]?\s*([A-Z0-9/-]{5,28})/i);
  const expediente = expMatch?.[1] || 'Pendiente de verificar';

  const amounts = extractMoneyNumbers(txt);
  const importeEuros = amounts.length > 0 ? Math.max(...amounts) : null;

  const plazoMatch = txt.match(/\b(\d{1,3})\s+d[ií]as\s*(h[aá]biles|naturales)?\b/i);
  const plazoDiasHabiles = plazoMatch ? Number(plazoMatch[1]) : null;

  const dateMatch = txt.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/);
  const fechaLimiteDetectada = dateMatch ? dateMatch[0] : null;

  const resumenLlano = [
    `Emisor: ${organismo} (${tipoActo}).`,
    importeEuros !== null ? `Importe mencionado: ${importeEuros.toFixed(2)} €.` : 'No figura importe económico directo.',
    plazoDiasHabiles !== null
      ? `Plazo legal detectado: ${plazoDiasHabiles} días${fechaLimiteDetectada ? ` (referencia fecha ${fechaLimiteDetectada})` : ''}.`
      : fechaLimiteDetectada
        ? `Fecha clave detectada: ${fechaLimiteDetectada}.`
        : 'Sin plazo numérico explícito.'
  ].join(' ');

  const borradorAlegacion = [
    `A LA ATENCIÓN DE: ${organismo}`,
    `ASUNTO: Escrito de alegaciones / solicitud de aclaración — Ref. ${expediente}`,
    ``,
    `Exposición:`,
    `1. Que con fecha ${fechaLimiteDetectada || '[FECHA DE RECEPCIÓN]'} se recibió notificación relativa a ${tipoActo} (Ref. ${expediente}).`,
    `2. Que dentro del plazo legal conferido${plazoDiasHabiles ? ` (${plazoDiasHabiles} días)` : ''}, se formulan alegaciones solicitando la revisión del expediente${importeEuros !== null ? ` y la suspensión/revisión del importe (${importeEuros.toFixed(2)} €)` : ''} por los motivos y justificantes adjuntos.`,
    ``,
    `Solicita: Admitir este escrito, revisar la resolución y archivar o rectificar el expediente.`,
    `[Nombre, NIF y firma]`
  ].join('\n');

  return {
    organismo,
    tipoActo,
    expediente,
    importeEuros,
    plazoDiasHabiles,
    fechaLimiteDetectada,
    resumenLlano,
    borradorAlegacion
  };
}
