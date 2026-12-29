import * as fs from 'fs';
import * as path from 'path';
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { PathOperation, resolveSafeWorkspacePath, timeMachineService } from '../../security-os';
import {
  normalizeExcelCellValue,
  parseCsvRows,
  resolveOfficeFilePath
} from './office-executor';

export interface IOfficePreviewCell {
  ref: string;
  colIndex: number;
  displayValue: string;
  formula?: string;
  rawValue: string | number | boolean | null;
  isNumeric: boolean;
  isFormula: boolean;
}

export interface IOfficePreviewRow {
  rowNumber: number;
  cells: IOfficePreviewCell[];
}

export interface IOfficeLivePreviewResult {
  kind: 'spreadsheet' | 'word' | 'pdf' | 'text';
  format: string;
  path: string;
  fileName: string;
  sizeBytes: number;
  updatedAtMs: number;
  // Spreadsheet fields
  sheetNames?: string[];
  activeSheet?: string;
  colLetters?: string[];
  rows?: IOfficePreviewRow[];
  totalRows?: number;
  truncated?: boolean;
  editableCells?: boolean;
  // Word fields
  sanitizedHtml?: string;
  plainText?: string;
  // PDF fields
  pdfPageCount?: number;
  pdfBase64?: string;
  // Text fallback
  textContent?: string;
}

export interface IOfficeExcelCellUpdate {
  cell: string;
  value: string | number | boolean | null;
  numFmt?: string;
}

const MAX_PREVIEW_FILE_BYTES = 25 * 1024 * 1024;
const MAX_PDF_BASE64_BYTES = 12 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 120;
const MAX_PREVIEW_COLS = 20;
const CELL_REF_RE = /^[A-Z]{1,3}[1-9]\d{0,5}$/i;

const ALLOWED_WORD_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'blockquote',
  'code',
  'pre',
  'span',
  'div'
]);

export function colIndexToLetters(colIndex: number): string {
  let n = Math.max(1, Math.floor(colIndex));
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseCellCoordinates(cellRef: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,3})([1-9]\d{0,5})$/i.exec(String(cellRef || '').trim());
  if (!m) return null;
  const letters = m[1].toUpperCase();
  const row = Number(m[2]);
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { col, row };
}

/**
 * Evaluador liviano de vista previa para fórmulas frecuentes (=SUM, =AVERAGE, =A1*B1)
 * cuando ExcelJS aún no tiene resultado cacheado tras una edición sin abrir Excel Desktop.
 */
function tryEvaluateFormulaPreview(ws: ExcelJS.Worksheet, rawFormula: string, depth = 0): number | null {
  if (depth > 4) return null;
  const expr = String(rawFormula || '').trim().replace(/^=/, '');
  if (!expr) return null;

  const resolveSingleCellNumeric = (ref: string): number | null => {
    const coords = parseCellCoordinates(ref);
    if (!coords) return null;
    const raw = ws.getRow(coords.row).getCell(coords.col).value;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (raw && typeof raw === 'object' && 'formula' in raw) {
      if (typeof raw.formula === 'string') {
        const fresh = tryEvaluateFormulaPreview(ws, raw.formula, depth + 1);
        if (fresh !== null) return fresh;
      }
      if (typeof raw.result === 'number' && Number.isFinite(raw.result)) return raw.result;
    }
    return null;
  };

  const sumAvgMatch = /^(SUM|AVERAGE|COUNT)\(\s*([A-Z]{1,3}[1-9]\d{0,5})\s*:\s*([A-Z]{1,3}[1-9]\d{0,5})\s*\)$/i.exec(
    expr
  );
  if (sumAvgMatch) {
    const fn = sumAvgMatch[1].toUpperCase();
    const start = parseCellCoordinates(sumAvgMatch[2]);
    const end = parseCellCoordinates(sumAvgMatch[3]);
    if (!start || !end) return null;
    const r0 = Math.min(start.row, end.row);
    const r1 = Math.max(start.row, end.row);
    const c0 = Math.min(start.col, end.col);
    const c1 = Math.max(start.col, end.col);
    if ((r1 - r0 + 1) * (c1 - c0 + 1) > 1000) return null;

    let sum = 0;
    let count = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const ref = `${colIndexToLetters(c)}${r}`;
        const val = resolveSingleCellNumeric(ref);
        if (val !== null) {
          sum += val;
          count += 1;
        }
      }
    }
    if (fn === 'COUNT') return count;
    if (fn === 'AVERAGE') return count > 0 ? sum / count : 0;
    return sum;
  }

  // Aritmética simple de celdas (ej: =C4*D4 o =B2+B3-B4)
  if (/^[A-Z0-9.+\-*/()\s]+$/i.test(expr)) {
    let substituted = expr.replace(/\b([A-Z]{1,3}[1-9]\d{0,5})\b/gi, (_, ref) => {
      const val = resolveSingleCellNumeric(ref);
      return val === null ? 'NaN' : String(val);
    });
    if (/^[0-9.+\-*/()\sNaN]+$/.test(substituted) && !substituted.includes('NaN')) {
      try {
        const evaluated = Function(`"use strict"; return (${substituted});`)();
        if (typeof evaluated === 'number' && Number.isFinite(evaluated)) {
          return evaluated;
        }
      } catch {}
    }
  }

  return null;
}

export function sanitizeWordPreviewHtml(rawHtml: string): string {
  const withoutDangerousBlocks = String(rawHtml || '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|link|meta)[^>]*\/?>/gi, '');

  return withoutDangerousBlocks.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, rawTag, rawAttrs) => {
    const tag = String(rawTag || '').toLowerCase();
    if (!ALLOWED_WORD_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;
    if (tag === 'br' || tag === 'hr') return `<${tag} />`;

    const safeAttrs: string[] = [];
    if (tag === 'td' || tag === 'th') {
      const colspan = /\bcolspan\s*=\s*["']?(\d{1,2})["']?/i.exec(rawAttrs || '');
      const rowspan = /\browspan\s*=\s*["']?(\d{1,2})["']?/i.exec(rawAttrs || '');
      if (colspan) safeAttrs.push(`colspan="${colspan[1]}"`);
      if (rowspan) safeAttrs.push(`rowspan="${rowspan[1]}"`);
    }
    return safeAttrs.length > 0 ? `<${tag} ${safeAttrs.join(' ')}>` : `<${tag}>`;
  });
}

function formatNumberWithFormat(num: number, numFmt?: string): string {
  if (!Number.isFinite(num)) return String(num);
  const fmt = String(numFmt || '');
  if (fmt.includes('%')) {
    return `${(num * 100).toFixed(1)}%`;
  }
  if (fmt.includes('€')) {
    return `${num.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  }
  if (fmt.includes('$')) {
    return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return Number.isInteger(num)
    ? num.toLocaleString('es-ES')
    : num.toLocaleString('es-ES', { maximumFractionDigits: 4 });
}

export async function renderOfficeLivePreview(params: {
  targetPath: string;
  workspacePath: string;
  authorizedRoots?: string[];
  authorizedReadFiles?: string[];
  sheetName?: string;
}): Promise<IOfficeLivePreviewResult> {
  const resolvedPath = resolveOfficeFilePath(params.workspacePath, params.targetPath, {
    operation: 'read',
    authorizedRoots: params.authorizedRoots,
    authorizedReadFiles: params.authorizedReadFiles
  });

  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`El archivo no existe: ${resolvedPath}`);
  }
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    throw new Error(`La ruta no apunta a un archivo válido: ${resolvedPath}`);
  }
  if (stat.size > MAX_PREVIEW_FILE_BYTES) {
    throw new Error('El archivo supera el límite de 25 MB para vista previa.');
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const fileName = path.basename(resolvedPath);
  const baseMeta = {
    format: ext.slice(1) || 'txt',
    path: resolvedPath,
    fileName,
    sizeBytes: stat.size,
    updatedAtMs: Math.round(stat.mtimeMs || Date.now())
  };

  if (ext === '.xlsx' || ext === '.xlsm') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(resolvedPath);
    const sheetNames = workbook.worksheets.map((ws) => ws.name);
    if (sheetNames.length === 0) {
      return {
        ...baseMeta,
        kind: 'spreadsheet',
        sheetNames: [],
        activeSheet: '',
        colLetters: [],
        rows: [],
        totalRows: 0,
        truncated: false,
        editableCells: true
      };
    }

    const reqSheet = String(params.sheetName || '').trim().toLowerCase();
    const ws =
      workbook.worksheets.find((s) => s.name.toLowerCase() === reqSheet) || workbook.worksheets[0];

    const totalRows = ws.rowCount || 0;
    const rowLimit = Math.min(totalRows, MAX_PREVIEW_ROWS);
    const colCount = Math.max(1, Math.min(ws.columnCount || 1, MAX_PREVIEW_COLS));
    const colLetters = Array.from({ length: colCount }, (_, i) => colIndexToLetters(i + 1));

    const rows: IOfficePreviewRow[] = [];
    for (let r = 1; r <= rowLimit; r++) {
      const rowObj = ws.getRow(r);
      const cells: IOfficePreviewCell[] = [];
      let rowHasValue = false;

      for (let c = 1; c <= colCount; c++) {
        const ref = `${colLetters[c - 1]}${r}`;
        const cell = rowObj.getCell(c);
        const val = cell.value;
        const numFmt = typeof cell.numFmt === 'string' ? cell.numFmt : '';

        let displayValue = '';
        let formula: string | undefined;
        let rawValue: string | number | boolean | null = null;
        let isNumeric = false;
        let isFormula = false;

        if (val && typeof val === 'object' && 'formula' in val && typeof val.formula === 'string') {
          isFormula = true;
          formula = `=${val.formula}`;
          const liveComputed = tryEvaluateFormulaPreview(ws, val.formula);
          const computed =
            liveComputed !== null
              ? liveComputed
              : typeof val.result === 'number' && Number.isFinite(val.result)
                ? val.result
                : null;
          if (typeof computed === 'number' && Number.isFinite(computed)) {
            isNumeric = true;
            rawValue = computed;
            displayValue = formatNumberWithFormat(computed, numFmt);
          } else if (val.result !== undefined && val.result !== null) {
            rawValue = String(val.result);
            displayValue = String(val.result);
          } else {
            displayValue = formula;
          }
          rowHasValue = true;
        } else if (val && typeof val === 'object' && 'richText' in val && Array.isArray(val.richText)) {
          const text = val.richText.map((p) => p.text || '').join('');
          rawValue = text;
          displayValue = text;
          if (text) rowHasValue = true;
        } else if (val instanceof Date) {
          const iso = val.toISOString().slice(0, 10);
          rawValue = iso;
          displayValue = iso;
          rowHasValue = true;
        } else if (typeof val === 'number') {
          isNumeric = true;
          rawValue = val;
          displayValue = formatNumberWithFormat(val, numFmt);
          rowHasValue = true;
        } else if (typeof val === 'boolean') {
          rawValue = val;
          displayValue = val ? 'VERDADERO' : 'FALSO';
          rowHasValue = true;
        } else if (val !== null && val !== undefined) {
          const s = String(val);
          rawValue = s;
          displayValue = s;
          if (s.trim()) rowHasValue = true;
        }

        cells.push({
          ref,
          colIndex: c,
          displayValue,
          ...(formula ? { formula } : {}),
          rawValue,
          isNumeric,
          isFormula
        });
      }

      if (rowHasValue || r <= Math.min(8, rowLimit)) {
        rows.push({ rowNumber: r, cells });
      }
    }

    return {
      ...baseMeta,
      kind: 'spreadsheet',
      sheetNames,
      activeSheet: ws.name,
      colLetters,
      rows,
      totalRows,
      truncated: totalRows > MAX_PREVIEW_ROWS,
      editableCells: ext === '.xlsx' || ext === '.xlsm'
    };
  }

  if (ext === '.csv') {
    const csvRows = parseCsvRows(fs.readFileSync(resolvedPath, 'utf8'));
    const rowLimit = Math.min(csvRows.length, MAX_PREVIEW_ROWS);
    let colCount = 1;
    for (let i = 0; i < rowLimit; i++) {
      colCount = Math.max(colCount, Math.min(csvRows[i]?.length || 1, MAX_PREVIEW_COLS));
    }
    const colLetters = Array.from({ length: colCount }, (_, i) => colIndexToLetters(i + 1));
    const rows: IOfficePreviewRow[] = csvRows.slice(0, rowLimit).map((arr, idx) => ({
      rowNumber: idx + 1,
      cells: colLetters.map((letter, cIdx) => {
        const val = arr[cIdx] ?? '';
        const num = Number(val);
        return {
          ref: `${letter}${idx + 1}`,
          colIndex: cIdx + 1,
          displayValue: String(val),
          rawValue: String(val),
          isNumeric: Boolean(val && Number.isFinite(num)),
          isFormula: false
        };
      })
    }));

    return {
      ...baseMeta,
      kind: 'spreadsheet',
      sheetNames: ['CSV'],
      activeSheet: 'CSV',
      colLetters,
      rows,
      totalRows: csvRows.length,
      truncated: csvRows.length > MAX_PREVIEW_ROWS,
      editableCells: false
    };
  }

  if (ext === '.docx') {
    const [htmlRes, txtRes] = await Promise.all([
      mammoth.convertToHtml({ path: resolvedPath }),
      mammoth.extractRawText({ path: resolvedPath })
    ]);
    return {
      ...baseMeta,
      kind: 'word',
      sanitizedHtml: sanitizeWordPreviewHtml(htmlRes.value || ''),
      plainText: (txtRes.value || '').trim().slice(0, 40000)
    };
  }

  if (ext === '.pdf') {
    const buf = fs.readFileSync(resolvedPath);
    let pageCount = 1;
    let plainText = '';
    const parser = new PDFParse({ data: buf });
    try {
      const parsed = await parser.getText();
      pageCount = parsed.total || 1;
      plainText = (parsed.text || '').trim().slice(0, 40000);
    } catch {
      plainText = '';
    } finally {
      await parser.destroy().catch(() => {});
    }

    return {
      ...baseMeta,
      kind: 'pdf',
      pdfPageCount: pageCount,
      plainText,
      ...(buf.length <= MAX_PDF_BASE64_BYTES ? { pdfBase64: buf.toString('base64') } : {})
    };
  }

  const textContent = fs.readFileSync(resolvedPath, 'utf8').slice(0, 40000);
  return {
    ...baseMeta,
    kind: 'text',
    textContent
  };
}

export async function updateOfficeExcelCells(params: {
  targetPath: string;
  workspacePath: string;
  authorizedRoots?: string[];
  authorizedReadFiles?: string[];
  sheetName?: string;
  updates: IOfficeExcelCellUpdate[];
}): Promise<{
  updated: boolean;
  path: string;
  sheetName: string;
  updatedCells: Array<{ cell: string; applied: string }>;
  updatedAtMs: number;
}> {
  const baseDir =
    params.workspacePath && fs.existsSync(params.workspacePath)
      ? path.resolve(params.workspacePath)
      : process.cwd();
  const checked = resolveSafeWorkspacePath({
    targetPath: String(params.targetPath || '').trim(),
    workspacePath: baseDir,
    authorizedRoots: params.authorizedRoots,
    authorizedReadFiles: params.authorizedReadFiles,
    operation: 'write' as PathOperation
  });

  const ext = path.extname(checked.canonicalPath).toLowerCase();
  if (ext !== '.xlsx' && ext !== '.xlsm') {
    throw new Error('La edición directa de celdas solo está soportada para archivos .xlsx / .xlsm.');
  }
  if (!fs.existsSync(checked.canonicalPath)) {
    throw new Error(`El archivo Excel no existe: ${checked.canonicalPath}`);
  }
  if (!Array.isArray(params.updates) || params.updates.length === 0) {
    throw new Error('Indica al menos una celda a actualizar.');
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(checked.canonicalPath);
  const reqSheet = String(params.sheetName || '').trim().toLowerCase();
  const ws =
    workbook.worksheets.find((s) => s.name.toLowerCase() === reqSheet) || workbook.worksheets[0];
  if (!ws) {
    throw new Error('El libro Excel no contiene hojas válidas.');
  }

  const updatedCells: Array<{ cell: string; applied: string }> = [];
  for (const item of params.updates.slice(0, 100)) {
    const cleanRef = String(item?.cell || '').trim().toUpperCase();
    if (!CELL_REF_RE.test(cleanRef)) {
      throw new Error(`Referencia de celda inválida: "${cleanRef}". Usa formato tipo "B5".`);
    }
    const coords = parseCellCoordinates(cleanRef);
    const cell = ws.getCell(cleanRef);
    const { cellValue, detectedNumFmt } = normalizeExcelCellValue(item.value, coords?.row);
    cell.value = cellValue;
    if (typeof item.numFmt === 'string' && item.numFmt.trim()) {
      cell.numFmt = item.numFmt.trim();
    } else if (detectedNumFmt) {
      cell.numFmt = detectedNumFmt;
    }
    updatedCells.push({
      cell: cleanRef,
      applied: item.value === null ? '' : String(item.value)
    });
  }

  // Recalcular resultados cacheados de fórmulas soportadas en la hoja modificada
  ws.eachRow((row) => {
    row.eachCell((cell) => {
      const v = cell.value;
      if (v && typeof v === 'object' && 'formula' in v && typeof v.formula === 'string') {
        const fresh = tryEvaluateFormulaPreview(ws, v.formula);
        if (fresh !== null) {
          cell.value = { formula: v.formula, result: fresh };
        }
      }
    });
  });

  // Guardar punto de restauración antes de modificar celdas Excel
  const snap = timeMachineService.captureSnapshot({
    targetPath: checked.canonicalPath,
    toolName: 'office_edit_excel_cells',
    summary: `Edición de ${params.updates.length} celda(s) en ${path.basename(checked.canonicalPath)}`
  });

  await workbook.xlsx.writeFile(checked.canonicalPath);
  const stat = fs.statSync(checked.canonicalPath);
  return {
    updated: true,
    path: checked.canonicalPath,
    sheetName: ws.name,
    updatedCells,
    updatedAtMs: Math.round(stat.mtimeMs || Date.now()),
    ...(snap ? { snapshotId: snap.snapshotId } : {})
  };
}
