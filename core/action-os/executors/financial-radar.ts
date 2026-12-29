import * as fs from 'fs';
import * as path from 'path';
import { resolveSafeWorkspacePath } from '../../security-os/path-guard';
import { findUserDocumentsSafe } from '../../security-os/document-finder';

const SPANISH_MONTHS: ReadonlyArray<{ num: number; keys: string[]; label: string }> = [
  { num: 1, keys: ['01', 'enero', 'ene', 'jan'], label: 'Enero' },
  { num: 2, keys: ['02', 'febrero', 'feb'], label: 'Febrero' },
  { num: 3, keys: ['03', 'marzo', 'mar'], label: 'Marzo' },
  { num: 4, keys: ['04', 'abril', 'abr', 'apr'], label: 'Abril' },
  { num: 5, keys: ['05', 'mayo', 'may'], label: 'Mayo' },
  { num: 6, keys: ['06', 'junio', 'jun'], label: 'Junio' },
  { num: 7, keys: ['07', 'julio', 'jul'], label: 'Julio' },
  { num: 8, keys: ['08', 'agosto', 'ago', 'aug'], label: 'Agosto' },
  { num: 9, keys: ['09', 'septiembre', 'sep', 'sept'], label: 'Septiembre' },
  { num: 10, keys: ['10', 'octubre', 'oct'], label: 'Octubre' },
  { num: 11, keys: ['11', 'noviembre', 'nov'], label: 'Noviembre' },
  { num: 12, keys: ['12', 'diciembre', 'dic', 'dec'], label: 'Diciembre' }
];

const NOISE_TOKENS = new Set([
  'factura', 'facturas', 'ticket', 'recibo', 'pdf', 'xlsx', 'csv', 'docx',
  '2024', '2025', '2026', '2027', 'de', 'la', 'el', 'del', 'mes', 'pago', 'gasto'
]);

function extractMonthFromFileName(name: string): string | null {
  const lower = name.toLowerCase();
  const ym = lower.match(/(20\d{2})[_-](0[1-9]|1[0-2])\b/);
  if (ym) return `${ym[1]}-${ym[2]}`;
  for (const m of SPANISH_MONTHS) {
    if (m.keys.slice(1).some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lower))) {
      const yearMatch = lower.match(/\b(20\d{2})\b/);
      const yr = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
      return `${yr}-${String(m.num).padStart(2, '0')}`;
    }
  }
  return null;
}

function extractEntityFromFileName(fileName: string): string | null {
  const stem = path.basename(fileName, path.extname(fileName))
    .replace(/20\d{2}[_-](?:0[1-9]|1[0-2])/g, ' ')
    .replace(/\b20\d{2}\b/g, ' ');
  const tokens = stem
    .toLowerCase()
    .split(/[^a-záéíóúñü0-9]+/i)
    .filter((t) => t.length >= 3 && !NOISE_TOKENS.has(t) && !SPANISH_MONTHS.some((m) => m.keys.includes(t)));
  if (tokens.length === 0) return null;
  return tokens.slice(0, 2).join(' ');
}

function collectSafeFilesRecursively(
  dirPath: string,
  workspacePath: string,
  authorizedRoots?: string[],
  maxDepth = 2
): string[] {
  const out: string[] = [];
  if (maxDepth < 0) return out;
  try {
    const checked = resolveSafeWorkspacePath({
      targetPath: dirPath,
      workspacePath,
      authorizedRoots,
      operation: 'list'
    });
    const entries = fs.readdirSync(checked.canonicalPath, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const full = path.join(checked.canonicalPath, ent.name);
      if (ent.isFile()) {
        out.push(full);
      } else if (ent.isDirectory() && maxDepth > 0) {
        out.push(...collectSafeFilesRecursively(full, workspacePath, authorizedRoots, maxDepth - 1));
      }
    }
  } catch {}
  return out;
}

export function radarMonthlyGaps(params: {
  workspacePath: string;
  authorizedRoots?: string[];
  targetMonth?: string;
}): {
  targetMonth: string;
  filesAnalyzed: number;
  recurringEntitiesDetected: Array<{ entity: string; seenMonths: string[] }>;
  missingInTargetMonth: Array<{ entity: string; lastSeenMonths: string[] }>;
} {
  const now = new Date();
  const targetMonth =
    params.targetMonth?.trim() ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const files = collectSafeFilesRecursively(params.workspacePath, params.workspacePath, params.authorizedRoots, 2);
  try {
    const extra = findUserDocumentsSafe({
      query: 'factura recibo alquiler',
      workspacePath: params.workspacePath,
      authorizedRoots: params.authorizedRoots,
      maxResults: 20
    });
    for (const e of extra) {
      if (!files.includes(e.canonicalPath)) files.push(e.canonicalPath);
    }
  } catch {}

  const entityMonths = new Map<string, Set<string>>();
  for (const f of files) {
    const base = path.basename(f);
    const month = extractMonthFromFileName(base);
    const entity = extractEntityFromFileName(base);
    if (!month || !entity) continue;
    const set = entityMonths.get(entity) || new Set<string>();
    set.add(month);
    entityMonths.set(entity, set);
  }

  const recurringEntitiesDetected: Array<{ entity: string; seenMonths: string[] }> = [];
  const missingInTargetMonth: Array<{ entity: string; lastSeenMonths: string[] }> = [];

  for (const [entity, monthsSet] of entityMonths.entries()) {
    const months = Array.from(monthsSet).sort();
    if (months.length >= 2 || (months.length === 1 && months[0] < targetMonth)) {
      recurringEntitiesDetected.push({ entity, seenMonths: months });
      if (!monthsSet.has(targetMonth)) {
        missingInTargetMonth.push({ entity, lastSeenMonths: months });
      }
    }
  }

  return {
    targetMonth,
    filesAnalyzed: files.length,
    recurringEntitiesDetected,
    missingInTargetMonth
  };
}

export interface IExpenseEntryInput {
  date?: string;
  merchant: string;
  amount: number;
}

export function radarSubscriptionsAndAnomalies(params: {
  entries?: IExpenseEntryInput[];
  rawText?: string;
}): {
  totalEntries: number;
  recurringSubscriptions: Array<{
    merchant: string;
    occurrences: number;
    latestAmount: number;
    previousAmount?: number;
    priceChangePct?: number;
  }>;
  priceHikes: Array<{
    merchant: string;
    previousAmount: number;
    newAmount: number;
    increasePct: number;
  }>;
  possibleDuplicates: Array<{
    merchant: string;
    amount: number;
    dates: string[];
  }>;
} {
  const entries: IExpenseEntryInput[] = Array.isArray(params.entries) ? [...params.entries] : [];

  if (params.rawText && entries.length === 0) {
    const lines = String(params.rawText).split(/\r?\n/).filter((l) => l.trim());
    for (const line of lines) {
      const amtMatch = line.match(/(-?\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|\$)?\s*$/i);
      if (!amtMatch) continue;
      const amount = Math.abs(Number(amtMatch[1].replace(',', '.')));
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const dateMatch = line.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
      const merchant = line
        .replace(amtMatch[0], '')
        .replace(dateMatch?.[0] || '', '')
        .replace(/[;|,]+/g, ' ')
        .trim();
      if (merchant) {
        entries.push({ date: dateMatch?.[0], merchant, amount });
      }
    }
  }

  const byMerchant = new Map<string, IExpenseEntryInput[]>();
  for (const e of entries) {
    const key = String(e.merchant || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key) continue;
    const list = byMerchant.get(key) || [];
    list.push(e);
    byMerchant.set(key, list);
  }

  const recurringSubscriptions: Array<{
    merchant: string;
    occurrences: number;
    latestAmount: number;
    previousAmount?: number;
    priceChangePct?: number;
  }> = [];
  const priceHikes: Array<{
    merchant: string;
    previousAmount: number;
    newAmount: number;
    increasePct: number;
  }> = [];
  const possibleDuplicates: Array<{
    merchant: string;
    amount: number;
    dates: string[];
  }> = [];

  for (const [merchant, list] of byMerchant.entries()) {
    const sorted = [...list].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    if (sorted.length >= 2) {
      const latestItem = sorted[sorted.length - 1];
      const latest = latestItem.amount;
      const priorDiffCycle =
        [...sorted]
          .slice(0, -1)
          .reverse()
          .find((item) => item.date !== latestItem.date || item.amount !== latest) ||
        sorted[sorted.length - 2];
      const prev = priorDiffCycle.amount;
      const pct = prev > 0 ? Number((((latest - prev) / prev) * 100).toFixed(1)) : 0;
      recurringSubscriptions.push({
        merchant: sorted[0].merchant,
        occurrences: sorted.length,
        latestAmount: latest,
        previousAmount: prev,
        priceChangePct: pct
      });
      if (pct >= 3) {
        priceHikes.push({
          merchant: sorted[0].merchant,
          previousAmount: prev,
          newAmount: latest,
          increasePct: pct
        });
      }
    }

    // Duplicados por importe exacto cercano o repetido mismo día
    const byAmt = new Map<number, string[]>();
    for (const item of sorted) {
      const keyAmt = Math.round(item.amount * 100) / 100;
      const arr = byAmt.get(keyAmt) || [];
      arr.push(item.date || 'sin-fecha');
      byAmt.set(keyAmt, arr);
    }
    for (const [amt, dates] of byAmt.entries()) {
      if (dates.length >= 2) {
        for (let i = 1; i < dates.length; i++) {
          const d1 = new Date(dates[i - 1]).getTime();
          const d2 = new Date(dates[i]).getTime();
          const withinTwoDays =
            !Number.isNaN(d1) && !Number.isNaN(d2) && Math.abs(d2 - d1) <= 48 * 3600 * 1000;
          if (withinTwoDays || dates[i] === dates[i - 1]) {
            possibleDuplicates.push({
              merchant: sorted[0].merchant,
              amount: amt,
              dates: [dates[i - 1], dates[i]]
            });
          }
        }
      }
    }
  }

  return {
    totalEntries: entries.length,
    recurringSubscriptions,
    priceHikes,
    possibleDuplicates
  };
}
