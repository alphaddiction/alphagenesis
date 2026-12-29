import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import ExcelJS from 'exceljs';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx';
import PDFDocument from 'pdfkit';
import mammoth from 'mammoth';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { PDFParse } from 'pdf-parse';
import { IAction, IActionExecutor } from '../contracts/types';
import { resolveOfficeLogoAsset } from './office-logo';
import { PdfDesignInspector } from './pdf-clone-analyzer';
import { PdfVisualDiffEngine } from './pdf-visual-diff';
import { OfficeHtmlPdfRenderer, renderHtmlTemplateWithData } from './pdf-html-renderer';
import { PathOperation, resolveSafeWorkspacePath, combineProjectFolderAndTargetPath, timeMachineService } from '../../security-os';

export interface IOfficeCompanyInfo {
  name?: string;
  cif?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  includeLogo?: boolean;
  logoPath?: string;
}

export interface IOfficeExcelRowObject {
  cells: Array<string | number | boolean | null | { formula: string; numFmt?: string }>;
}

export type OfficeExcelRowInput =
  | Array<string | number | boolean | null | { formula: string; numFmt?: string }>
  | IOfficeExcelRowObject;

export interface IOfficeExcelSheetInput {
  name: string;
  title?: string;
  companyInfo?: IOfficeCompanyInfo;
  headers?: string[];
  rows?: OfficeExcelRowInput[];
  startRow?: number;
  cellUpdates?: Record<string, string | number | boolean | null | { formula: string; numFmt?: string }>;
  cellUpdatesList?: Array<{ cell: string; value: string | number | boolean | null; numFmt?: string }>;
  currencyColumns?: number[];
  currencyFormat?: string;
  summaryRow?: boolean | string;
  summaryRowLabel?: string;
}

export interface IOfficeDocumentSection {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: {
    headers: string[];
    rows: Array<
      | Array<string | number | boolean | null>
      | { cells: Array<string | number | boolean | null> }
    >;
  };
}

const MAX_READ_FILE_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 45000;

export interface IResolveOfficePathOptions {
  operation?: PathOperation;
  authorizedRoots?: string[];
  authorizedReadFiles?: string[];
}

export function resolveOfficeFilePath(
  workspaceRoot: string,
  targetPath: string,
  options?: IResolveOfficePathOptions
): string {
  const cleanTarget = String(targetPath || '').trim();
  if (!cleanTarget) {
    throw new Error('Debes especificar una ruta de archivo válida.');
  }

  const baseDir =
    workspaceRoot && fs.existsSync(workspaceRoot)
      ? path.resolve(workspaceRoot)
      : process.cwd();

  const resolved = resolveSafeWorkspacePath({
    targetPath: cleanTarget,
    workspacePath: baseDir,
    authorizedRoots: options?.authorizedRoots,
    authorizedReadFiles: options?.authorizedReadFiles,
    operation: options?.operation || 'read'
  });

  return resolved.canonicalPath;
}

export function normalizeExcelFormula(rawFormula: string, targetRow?: number): string {
  let expr = rawFormula.trim().replace(/^=/, '');
  if (typeof targetRow === 'number' && targetRow > 0) {
    expr = expr.replace(/\{ROW\}/gi, String(targetRow));
  }

  // Traducir funciones comunes de Excel español -> inglés OOXML requerido por .xlsx
  expr = expr
    .replace(/\bSUMAR\.SI\s*\(/gi, 'SUMIF(')
    .replace(/\bCONTAR\.SI\s*\(/gi, 'COUNTIF(')
    .replace(/\bSI\.ERROR\s*\(/gi, 'IFERROR(')
    .replace(/\bSUMA\s*\(/gi, 'SUM(')
    .replace(/\bPROMEDIO\s*\(/gi, 'AVERAGE(')
    .replace(/\bCONTARA\s*\(/gi, 'COUNTA(')
    .replace(/\bCONTAR\s*\(/gi, 'COUNT(')
    .replace(/\bREDONDEAR\s*\(/gi, 'ROUND(')
    .replace(/\bBUSCARV\s*\(/gi, 'VLOOKUP(')
    .replace(/\bHOY\s*\(/gi, 'TODAY(')
    .replace(/\bSI\s*\(/gi, 'IF(')
    .replace(/\bY\s*\(/gi, 'AND(')
    .replace(/\bO\s*\(/gi, 'OR(');

  // Sustituir separadores de argumentos ';' fuera de cadenas "..." por ',' requerido en OOXML
  let result = '';
  let inString = false;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '"') {
      inString = !inString;
      result += ch;
    } else if (ch === ';' && !inString) {
      result += ',';
    } else {
      result += ch;
    }
  }
  return result;
}

export function parseNumericCellString(
  raw: string
): { value: number; detectedNumFmt?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('=')) return null;

  // Preservar códigos con ceros a la izquierda (p. ej. "00123", "08001") o teléfonos con espacios
  const hasPercent = /%$/.test(trimmed);
  const hasEuro = /€|\bEUR\b/i.test(trimmed);
  const hasDollar = /\$|\bUSD\b/i.test(trimmed);

  let cleaned = trimmed
    .replace(/[%€$]/g, '')
    .replace(/\b(?:EUR|USD)\b/gi, '')
    .trim();

  // Si contiene espacios internos entre dígitos (ej. teléfono "600 123 456"), no es número operable
  if (/\s/.test(cleaned)) return null;
  if (!cleaned) return null;

  // Validar solo signos, dígitos, puntos y comas
  if (!/^-?[\d.,]+$/.test(cleaned)) return null;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // El último separador indica decimal ("1.250,50" vs "1,250.50")
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned) && (cleaned.match(/\./g) || []).length >= 2) {
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  // Preservar identificadores como "00123" sin decimal
  if (/^-?0\d+$/.test(cleaned)) return null;

  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;

  if (hasPercent) {
    return { value: num / 100, detectedNumFmt: '0.0%' };
  }
  if (hasEuro) {
    return { value: num, detectedNumFmt: '#,##0.00 "€"' };
  }
  if (hasDollar) {
    return { value: num, detectedNumFmt: '"$"#,##0.00' };
  }
  return { value: num };
}

export function normalizeExcelCellValue(
  val: string | number | boolean | null | { formula: string; numFmt?: string } | undefined,
  targetRow?: number
): { cellValue: ExcelJS.CellValue; detectedNumFmt?: string } {
  if (val === undefined || val === null) return { cellValue: null };
  if (typeof val === 'object' && 'formula' in val && typeof val.formula === 'string') {
    return {
      cellValue: { formula: normalizeExcelFormula(val.formula, targetRow) },
      detectedNumFmt: typeof val.numFmt === 'string' ? val.numFmt : undefined
    };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('=') && trimmed.length > 1) {
      return { cellValue: { formula: normalizeExcelFormula(trimmed, targetRow) } };
    }
    const parsed = parseNumericCellString(trimmed);
    if (parsed) {
      return { cellValue: parsed.value, detectedNumFmt: parsed.detectedNumFmt };
    }
  }
  return { cellValue: val };
}

function normalizeExcelRowList(
  rawRows?: OfficeExcelRowInput[]
): Array<Array<string | number | boolean | null | { formula: string; numFmt?: string }>> {
  if (!Array.isArray(rawRows)) return [];
  const normalized: Array<Array<string | number | boolean | null | { formula: string; numFmt?: string }>> = [];
  let suspiciousCommaRows = 0;

  for (const rowItem of rawRows) {
    let cells: Array<string | number | boolean | null | { formula: string; numFmt?: string }> | null = null;
    if (Array.isArray(rowItem)) {
      cells = rowItem;
    } else if (rowItem && typeof rowItem === 'object' && Array.isArray(rowItem.cells)) {
      cells = rowItem.cells;
    }
    if (!cells) continue;

    // Detectar corrupción JSON típica de arreglos 2D en modelos ("],[" o filas llenas de ",")
    for (const c of cells) {
      if (typeof c === 'string' && (c.includes('],[') || c.includes('","'))) {
        throw new Error(
          'Formato de filas inválido en Excel (se detectó cadena JSON partida "],["). Reintenta enviando cada fila como objeto { cells: [...] } con celdas limpias.'
        );
      }
    }

    const nonEmptyStrings = cells.filter((c) => typeof c === 'string' && c.trim().length > 0) as string[];
    if (nonEmptyStrings.length > 0 && nonEmptyStrings.every((s) => /^[\s,\[\]"]+$/.test(s))) {
      suspiciousCommaRows += 1;
    }

    normalized.push(cells);
  }

  if (normalized.length > 0 && suspiciousCommaRows >= Math.ceil(normalized.length / 2)) {
    throw new Error(
      'Las filas recibidas para Excel contienen solo comas o separadores vacíos. Reintenta enviando datos reales en cada objeto { cells: [...] }.'
    );
  }

  return normalized;
}

function normalizeGenericTableRows(
  rawRows?: Array<
    | Array<string | number | boolean | null>
    | { cells: Array<string | number | boolean | null> }
  >
): Array<Array<string | number | boolean | null>> {
  if (!Array.isArray(rawRows)) return [];
  return rawRows
    .map((r) => (Array.isArray(r) ? r : r && typeof r === 'object' && Array.isArray(r.cells) ? r.cells : null))
    .filter((r): r is Array<string | number | boolean | null> => Array.isArray(r));
}

function sanitizeSheetName(raw: string, index: number): string {
  const clean = String(raw || `Hoja ${index + 1}`)
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return clean || `Hoja ${index + 1}`;
}

export function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] || '';
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const delimiter = semicolons > commas ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function columnIndexToLetter(colIndex1Based: number): string {
  let num = colIndex1Based;
  let letters = '';
  while (num > 0) {
    const mod = (num - 1) % 26;
    letters = String.fromCharCode(65 + mod) + letters;
    num = Math.floor((num - mod) / 26);
  }
  return letters || 'A';
}

function extractDocxPlaceholders(filePath: string): string[] {
  try {
    const content = fs.readFileSync(filePath);
    const zip = new PizZip(content);
    const xmlFiles = ['word/document.xml', 'word/header1.xml', 'word/footer1.xml'];
    const found = new Set<string>();

    for (const entryName of xmlFiles) {
      const file = zip.file(entryName);
      if (!file) continue;
      const textOnly = file.asText().replace(/<[^>]+>/g, '');
      const matches = textOnly.match(/\{\{?[^{}\s]+\}?\}/g) || [];
      for (const m of matches) {
        found.add(m);
      }
    }
    return Array.from(found);
  } catch {
    return [];
  }
}

export class OfficeExecutor implements IActionExecutor {
  public executorId = 'office';

  public async execute(action: IAction): Promise<unknown> {
    const params = (action.parameters || {}) as Record<string, unknown>;
    const operation = String(params.operation || '');
    const workspaceRoot = action.workspaceId || process.cwd();

    switch (operation) {
      case 'read_document':
        return this.readDocument(workspaceRoot, params);
      case 'inspect_pdf_design':
        return this.inspectPdfDesign(workspaceRoot, params);
      case 'preview_pdf_draft':
        return this.previewPdfDraft(workspaceRoot, params);
      case 'list_pdf_templates':
        return this.listPdfTemplates(workspaceRoot, params);
      case 'create_excel':
        return this.createExcel(workspaceRoot, params);
      case 'create_word':
        return this.createWord(workspaceRoot, params);
      case 'create_pdf':
        return this.createPdf(workspaceRoot, params);
      case 'append_expense_row':
        return this.appendExpenseRow(workspaceRoot, params);
      case 'create_photo_dossier_pdf':
        return this.createPhotoDossierPdf(workspaceRoot, params);
      case 'edit_excel_cells': {
        const { updateOfficeExcelCells } = require('./office-preview-service');
        const rawUpdates = Array.isArray(params.updates) ? params.updates : [];
        return updateOfficeExcelCells({
          targetPath: String(params.path || params.outputPath || ''),
          workspacePath: workspaceRoot,
          authorizedRoots: this.extractAuthorizedRoots(params),
          authorizedReadFiles: this.extractAuthorizedReadFiles(params),
          sheetName: typeof params.sheetName === 'string' ? params.sheetName : undefined,
          updates: rawUpdates
        });
      }
      default:
        throw new Error(`[OfficeExecutor] Operación ofimática no soportada: "${operation}"`);
    }
  }

  private extractStringArrayParam(params: Record<string, unknown>, key: string): string[] | undefined {
    const raw = params[key];
    if (!Array.isArray(raw)) return undefined;
    const filtered = raw.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
    return filtered.length > 0 ? filtered : undefined;
  }

  private extractAuthorizedRoots(params: Record<string, unknown>): string[] | undefined {
    return this.extractStringArrayParam(params, 'authorizedRoots');
  }

  private extractAuthorizedReadFiles(params: Record<string, unknown>): string[] | undefined {
    return this.extractStringArrayParam(params, 'authorizedReadFiles');
  }

  private captureBeforeWrite(outPath: string, toolName: string, summary: string): string | undefined {
    try {
      const snap = timeMachineService.captureSnapshot({
        targetPath: outPath,
        toolName,
        summary
      });
      return snap?.snapshotId;
    } catch {
      return undefined;
    }
  }

  private async appendExpenseRow(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const targetPath = combineProjectFolderAndTargetPath(
      String(params.outputPath || 'Gastos_Alpha.xlsx'),
      typeof params.projectFolder === 'string' ? params.projectFolder : undefined,
      '.xlsx'
    );
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const outPath = resolveOfficeFilePath(workspaceRoot, targetPath, {
      operation: 'write',
      authorizedRoots
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const workbook = new ExcelJS.Workbook();
    const existed = fs.existsSync(outPath);
    if (existed) {
      await workbook.xlsx.readFile(outPath);
    } else {
      workbook.creator = 'Alpha Genesis OS';
      workbook.created = new Date();
    }

    const reqSheet = String(params.sheetName || 'Gastos').trim();
    let ws = workbook.worksheets.find((s) => s.name.toLowerCase() === reqSheet.toLowerCase());
    if (!ws) {
      ws = workbook.addWorksheet(sanitizeSheetName(reqSheet, 0));
      const hdrRow = ws.getRow(1);
      ['Fecha', 'Proveedor', 'Concepto', 'Categoría', 'Base (€)', 'IVA (%)', 'Total (€)'].forEach((h, i) => {
        const cell = hdrRow.getCell(i + 1);
        cell.value = h;
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      });
      hdrRow.height = 22;
    }

    // Buscar si la última fila es una fila de TOTAL y reemplazarla o insertar encima
    let insertRowNum = Math.max(2, ws.rowCount + 1);
    if (ws.rowCount >= 2) {
      const lastCellA = String(ws.getRow(ws.rowCount).getCell(1).value || '').trim().toUpperCase();
      if (lastCellA === 'TOTAL' || lastCellA === 'TOTAL GENERAL') {
        insertRowNum = ws.rowCount;
      }
    }

    const dateStr = String(params.date || new Date().toISOString().slice(0, 10)).trim();
    const vendor = String(params.vendor || params.supplier || 'Proveedor').trim();
    const concept = String(params.concept || params.description || 'Ticket / Factura').trim();
    const category = String(params.category || 'Operaciones').trim();

    let baseAmount = Number(params.baseAmount ?? params.amount ?? 0);
    const ivaPct = Number(params.ivaPercent ?? params.taxPercent ?? 21);
    if (
      params.totalAmount !== undefined &&
      params.baseAmount === undefined &&
      Number.isFinite(Number(params.totalAmount))
    ) {
      const tot = Number(params.totalAmount);
      baseAmount = Number((tot / (1 + ivaPct / 100)).toFixed(2));
    }

    const row = ws.getRow(insertRowNum);
    row.getCell(1).value = dateStr;
    row.getCell(2).value = vendor;
    row.getCell(3).value = concept;
    row.getCell(4).value = category;
    row.getCell(5).value = Number.isFinite(baseAmount) ? baseAmount : 0;
    row.getCell(5).numFmt = '#,##0.00 "€"';
    row.getCell(6).value = Number.isFinite(ivaPct) ? ivaPct / 100 : 0.21;
    row.getCell(6).numFmt = '0%';
    row.getCell(7).value = {
      formula: `E${insertRowNum}*(1+F${insertRowNum})`,
      result: Number((baseAmount * (1 + ivaPct / 100)).toFixed(2))
    };
    row.getCell(7).numFmt = '#,##0.00 "€"';

    // Recalcular / poner fila TOTAL debajo
    const totalRowNum = insertRowNum + 1;
    const totalRow = ws.getRow(totalRowNum);
    totalRow.getCell(1).value = 'TOTAL';
    totalRow.getCell(1).font = { bold: true };
    totalRow.getCell(5).value = { formula: `SUM(E2:E${insertRowNum})` };
    totalRow.getCell(5).numFmt = '#,##0.00 "€"';
    totalRow.getCell(5).font = { bold: true };
    totalRow.getCell(7).value = { formula: `SUM(G2:G${insertRowNum})` };
    totalRow.getCell(7).numFmt = '#,##0.00 "€"';
    totalRow.getCell(7).font = { bold: true };

    [14, 24, 32, 18, 14, 10, 16].forEach((w, idx) => {
      ws!.getColumn(idx + 1).width = Math.max(ws!.getColumn(idx + 1).width || 0, w);
    });

    const snapshotId = this.captureBeforeWrite(
      outPath,
      'office_append_expense_row',
      `Añadir gasto "${vendor}" (${concept}) en ${path.basename(outPath)}`
    );

    await workbook.xlsx.writeFile(outPath);
    const stat = fs.statSync(outPath);
    return {
      created: !existed,
      appended: true,
      format: 'xlsx',
      path: outPath,
      sheetName: ws.name,
      insertedRow: insertRowNum,
      baseAmount,
      ivaPercent: ivaPct,
      totalCalculated: Number((baseAmount * (1 + ivaPct / 100)).toFixed(2)),
      sizeBytes: stat.size,
      ...(snapshotId ? { snapshotId } : {})
    };
  }

  private async createPhotoDossierPdf(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const targetPath = combineProjectFolderAndTargetPath(
      String(params.outputPath || `Parte_Fotos_${Date.now()}.pdf`),
      typeof params.projectFolder === 'string' ? params.projectFolder : undefined,
      '.pdf'
    );
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const outPath = resolveOfficeFilePath(workspaceRoot, targetPath, {
      operation: 'write',
      authorizedRoots
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const title = String(params.title || 'Parte Técnico y Dossier Fotográfico').trim();
    const subtitle = String(params.subtitle || `Generado por Alpha · ${new Date().toLocaleDateString('es-ES')}`).trim();
    const summaryText = String(params.summary || params.notes || '').trim();
    const clientOrSite = String(params.clientOrSite || '').trim();
    const rawImages = this.extractStringArrayParam(params, 'imagePaths') || [];
    const captions = this.extractStringArrayParam(params, 'captions') || [];

    const validImagePaths: string[] = [];
    for (const imgRaw of rawImages.slice(0, 20)) {
      const resolvedImg = resolveOfficeFilePath(workspaceRoot, imgRaw, {
        operation: 'read',
        authorizedRoots,
        authorizedReadFiles
      });
      if (fs.existsSync(resolvedImg) && fs.statSync(resolvedImg).isFile()) {
        validImagePaths.push(resolvedImg);
      }
    }

    const snapshotId = this.captureBeforeWrite(
      outPath,
      'office_create_photo_dossier_pdf',
      `Crear dossier PDF "${title}" (${validImagePaths.length} fotos)`
    );

    await new Promise<void>((resolve, reject) => {
      const pdf = new PDFDocument({
        size: 'A4',
        margin: 48,
        bufferPages: true,
        info: { Title: title, Author: 'Alpha Genesis OS' }
      });
      const stream = fs.createWriteStream(outPath);
      stream.on('finish', resolve);
      stream.on('error', reject);
      pdf.on('error', reject);
      pdf.pipe(stream);

      // Cabecera limpia corporativa
      pdf.rect(0, 0, pdf.page.width, 92).fill('#0F172A');
      pdf.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text(title, 48, 26, {
        width: pdf.page.width - 96
      });
      pdf.fillColor('#94A3B8').font('Helvetica').fontSize(10).text(subtitle, 48, 56, {
        width: pdf.page.width - 96
      });
      pdf.y = 112;

      if (clientOrSite) {
        pdf.fillColor('#1E293B').font('Helvetica-Bold').fontSize(11).text(`Cliente / Ubicación: `, { continued: true });
        pdf.font('Helvetica').text(clientOrSite);
        pdf.moveDown(0.5);
      }

      if (summaryText) {
        pdf.fillColor('#1E293B').font('Helvetica-Bold').fontSize(12).text('Resumen / Observaciones de campo');
        pdf.moveDown(0.3);
        pdf.fillColor('#334155').font('Helvetica').fontSize(10.5).text(summaryText, {
          lineGap: 3
        });
        pdf.moveDown(0.8);
      }

      if (validImagePaths.length > 0) {
        pdf.fillColor('#1E293B').font('Helvetica-Bold').fontSize(12).text(`Evidencias fotográficas (${validImagePaths.length})`);
        pdf.moveDown(0.5);

        validImagePaths.forEach((imgPath, idx) => {
          if (pdf.y > pdf.page.height - 300) {
            pdf.addPage();
          }
          const boxTop = pdf.y;
          const imgCaption = captions[idx] || `Foto ${idx + 1} · ${path.basename(imgPath)}`;
          pdf.fillColor('#475569').font('Helvetica-Bold').fontSize(9.5).text(imgCaption, 48, boxTop);
          pdf.moveDown(0.3);
          try {
            pdf.image(imgPath, 48, pdf.y, {
              fit: [pdf.page.width - 96, 220],
              align: 'center'
            });
            pdf.y += 228;
          } catch {
            pdf.fillColor('#B91C1C').font('Helvetica').fontSize(9).text(`[No se pudo incrustar la imagen: ${path.basename(imgPath)}]`);
            pdf.moveDown(0.5);
          }
          pdf.moveDown(0.4);
        });
      }

      const range = pdf.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        pdf.switchToPage(i);
        pdf
          .fillColor('#64748B')
          .font('Helvetica')
          .fontSize(8.5)
          .text(`Dossier Alpha Genesis · Página ${i + 1} de ${range.count}`, 48, pdf.page.height - 36, {
            width: pdf.page.width - 96,
            align: 'center'
          });
      }

      pdf.end();
    });

    const stat = fs.statSync(outPath);
    return {
      created: true,
      format: 'pdf',
      path: outPath,
      sizeBytes: stat.size,
      photosEmbedded: validImagePaths.length,
      ...(snapshotId ? { snapshotId } : {})
    };
  }

  private async inspectPdfDesign(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const resolvedPath = resolveOfficeFilePath(workspaceRoot, String(params.path || ''), {
      operation: 'read',
      authorizedRoots,
      authorizedReadFiles
    });
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`El archivo PDF no existe: ${resolvedPath}`);
    }
    if (path.extname(resolvedPath).toLowerCase() !== '.pdf') {
      throw new Error(`Solo se pueden inspeccionar archivos .pdf (${path.basename(resolvedPath)}).`);
    }
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size > MAX_READ_FILE_BYTES) {
      throw new Error(`Archivo PDF inválido o superior a 25 MB.`);
    }

    const rawPages = Array.isArray(params.pages)
      ? params.pages.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 1)
      : params.pages === 'all'
        ? ('all' as const)
        : undefined;

    return PdfDesignInspector.inspectPdfDesign({
      pdfPath: resolvedPath,
      workspaceRoot,
      authorizedRoots,
      page: params.page !== undefined ? Number(params.page) : 1,
      ...(rawPages ? { pages: rawPages } : {}),
      saveAssets: params.saveAssets !== false
    });
  }

  private async previewPdfDraft(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const rawSourcePdf = typeof params.sourcePdfPath === 'string' ? params.sourcePdfPath.trim() : '';
    let resolvedSourcePdfPath: string | undefined;

    if (rawSourcePdf) {
      resolvedSourcePdfPath = resolveOfficeFilePath(workspaceRoot, rawSourcePdf, {
        operation: 'read',
        authorizedRoots,
        authorizedReadFiles
      });
      if (!fs.existsSync(resolvedSourcePdfPath)) {
        throw new Error(`El PDF original de comparación no existe: ${resolvedSourcePdfPath}`);
      }
      if (path.extname(resolvedSourcePdfPath).toLowerCase() !== '.pdf') {
        throw new Error('sourcePdfPath debe apuntar a un archivo .pdf.');
      }
    }

    const templatePathRaw = typeof params.templatePath === 'string' ? params.templatePath.trim() : '';
    const resolvedTemplatePath = templatePathRaw
      ? resolveOfficeFilePath(workspaceRoot, templatePathRaw, {
          operation: 'read',
          authorizedRoots,
          authorizedReadFiles
        })
      : undefined;

    const rawPageWidthPt = Number(params.pageWidthPt || 0);
    const rawPageHeightPt = Number(params.pageHeightPt || 0);

    return PdfVisualDiffEngine.previewDraftAndCompare({
      workspaceRoot,
      authorizedRoots,
      authorizedReadFiles,
      html: typeof params.html === 'string' ? params.html : undefined,
      templateName: typeof params.templateName === 'string' ? params.templateName : undefined,
      templatePath: resolvedTemplatePath,
      templateVariables: this.normalizeTemplateVariables(params),
      lineItems: this.normalizeTemplateLineItems(params),
      assetPaths: this.extractStringArrayParam(params, 'assetPaths') || [],
      sourcePdfPath: resolvedSourcePdfPath,
      page: params.page !== undefined ? Number(params.page) : 1,
      pageSize:
        params.pageSize === 'Letter'
          ? 'Letter'
          : params.pageSize === 'Custom'
            ? 'Custom'
            : undefined,
      ...(Number.isFinite(rawPageWidthPt) && rawPageWidthPt > 72 ? { pageWidthPt: rawPageWidthPt } : {}),
      ...(Number.isFinite(rawPageHeightPt) && rawPageHeightPt > 72 ? { pageHeightPt: rawPageHeightPt } : {}),
      landscape: params.landscape !== undefined ? Boolean(params.landscape) : undefined
    });
  }

  private async listPdfTemplates(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const templates = OfficeHtmlPdfRenderer.listTemplates(workspaceRoot, authorizedRoots);
    return {
      count: templates.length,
      templates
    };
  }

  private normalizeTemplateVariables(params: Record<string, unknown>): Record<string, string | number | boolean | null> {
    const out: Record<string, string | number | boolean | null> = {};
    if (params.templateData && typeof params.templateData === 'object') {
      for (const [k, v] of Object.entries(params.templateData as Record<string, unknown>)) {
        if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          out[k] = v;
        } else if (v !== undefined) {
          out[k] = String(v);
        }
      }
    }
    if (Array.isArray(params.templateVariables)) {
      for (const item of params.templateVariables as Array<{ key?: string; value?: unknown }>) {
        if (item && typeof item.key === 'string' && item.key.trim()) {
          const val = item.value;
          out[item.key.trim()] =
            val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
              ? val
              : val !== undefined
                ? String(val)
                : '';
        }
      }
    }
    return out;
  }

  private normalizeTemplateLineItems(
    params: Record<string, unknown>
  ): Array<Record<string, string | number | boolean | null>> {
    const raw = params.lineItems;
    if (!Array.isArray(raw)) return [];
    const normalized: Array<Record<string, string | number | boolean | null>> = [];

    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      if (Array.isArray(obj.fields)) {
        const row: Record<string, string | number | boolean | null> = {};
        for (const pair of obj.fields as Array<{ key?: string; value?: unknown }>) {
          if (pair && typeof pair.key === 'string' && pair.key.trim()) {
            const val = pair.value;
            row[pair.key.trim()] =
              val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
                ? val
                : val !== undefined
                  ? String(val)
                  : '';
          }
        }
        normalized.push(row);
      } else {
        const row: Record<string, string | number | boolean | null> = {};
        for (const [k, val] of Object.entries(obj)) {
          row[k] =
            val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
              ? val
              : val !== undefined
                ? String(val)
                : '';
        }
        normalized.push(row);
      }
    }
    return normalized;
  }

  private async readDocument(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const resolvedPath = resolveOfficeFilePath(workspaceRoot, String(params.path || ''), {
      operation: 'read',
      authorizedRoots,
      authorizedReadFiles
    });
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`El archivo no existe: ${resolvedPath}`);
    }

    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile()) {
      throw new Error(`La ruta no es un archivo válido: ${resolvedPath}`);
    }
    if (stat.size > MAX_READ_FILE_BYTES) {
      throw new Error(`El archivo supera el límite de 25 MB (${Math.round(stat.size / (1024 * 1024))} MB).`);
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const maxRows = Math.min(400, Math.max(10, Number(params.maxRows || 150) || 150));

    if (ext === '.xlsx' || ext === '.xlsm') {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(resolvedPath);
      const targetSheetName = typeof params.sheetName === 'string' ? params.sheetName.trim() : '';

      const sheets = workbook.worksheets
        .filter((ws) => !targetSheetName || ws.name.toLowerCase() === targetSheetName.toLowerCase())
        .map((ws) => {
          const rows: Array<{ rowNumber: number; values: Array<unknown> }> = [];
          const limit = Math.min(ws.rowCount || 0, maxRows);
          for (let r = 1; r <= limit; r++) {
            const rowObj = ws.getRow(r);
            const vals: unknown[] = [];
            let hasContent = false;
            const colMax = Math.min(ws.columnCount || 0, 30);
            for (let c = 1; c <= colMax; c++) {
              const cell = rowObj.getCell(c);
              const rawVal = cell.value;
              if (rawVal !== null && rawVal !== undefined && rawVal !== '') {
                hasContent = true;
              }
              if (rawVal && typeof rawVal === 'object' && 'formula' in rawVal) {
                vals.push({
                  formula: `=${rawVal.formula}`,
                  result: 'result' in rawVal ? rawVal.result ?? null : null
                });
              } else if (rawVal && typeof rawVal === 'object' && 'richText' in rawVal && Array.isArray(rawVal.richText)) {
                vals.push(rawVal.richText.map((part) => part.text).join(''));
              } else {
                vals.push(rawVal ?? null);
              }
            }
            if (hasContent) {
              rows.push({ rowNumber: r, values: vals });
            }
          }

          return {
            name: ws.name,
            totalRows: ws.rowCount,
            totalColumns: ws.columnCount,
            truncated: (ws.rowCount || 0) > maxRows,
            rows
          };
        });

      return {
        format: ext.slice(1),
        path: resolvedPath,
        sizeBytes: stat.size,
        sheetCount: sheets.length,
        sheets
      };
    }

    if (ext === '.csv') {
      const rawText = fs.readFileSync(resolvedPath, 'utf8');
      const allRows = parseCsvRows(rawText);
      return {
        format: 'csv',
        path: resolvedPath,
        sizeBytes: stat.size,
        totalRows: allRows.length,
        truncated: allRows.length > maxRows,
        rows: allRows.slice(0, maxRows)
      };
    }

    if (ext === '.docx') {
      const extracted = await mammoth.extractRawText({ path: resolvedPath });
      const text = (extracted.value || '').trim();
      const placeholders = extractDocxPlaceholders(resolvedPath);
      return {
        format: 'docx',
        path: resolvedPath,
        sizeBytes: stat.size,
        placeholders,
        totalChars: text.length,
        truncated: text.length > MAX_EXTRACTED_CHARS,
        text: text.slice(0, MAX_EXTRACTED_CHARS)
      };
    }

    if (ext === '.pdf') {
      const buf = fs.readFileSync(resolvedPath);
      const parser = new PDFParse({ data: buf });
      try {
        const result = await parser.getText();
        const text = (result.text || '').trim();
        return {
          format: 'pdf',
          path: resolvedPath,
          sizeBytes: stat.size,
          totalPages: result.total || 0,
          totalChars: text.length,
          truncated: text.length > MAX_EXTRACTED_CHARS,
          text: text.slice(0, MAX_EXTRACTED_CHARS)
        };
      } finally {
        await parser.destroy().catch(() => {});
      }
    }

    if (ext === '.txt' || ext === '.md' || ext === '.json') {
      const text = fs.readFileSync(resolvedPath, 'utf8');
      return {
        format: ext.slice(1),
        path: resolvedPath,
        sizeBytes: stat.size,
        totalChars: text.length,
        truncated: text.length > MAX_EXTRACTED_CHARS,
        text: text.slice(0, MAX_EXTRACTED_CHARS)
      };
    }

    throw new Error(`Formato no soportado por OfficeExecutor: "${ext}". Usa .xlsx, .csv, .docx o .pdf.`);
  }

  private async createExcel(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const targetPath = combineProjectFolderAndTargetPath(
      String(params.outputPath || ''),
      typeof params.projectFolder === 'string' ? params.projectFolder : undefined,
      '.xlsx'
    );
    if (!targetPath) {
      throw new Error('Falta outputPath para generar el libro Excel.');
    }

    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const outPath = resolveOfficeFilePath(workspaceRoot, targetPath, {
      operation: 'write',
      authorizedRoots
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const templatePathRaw = typeof params.templatePath === 'string' ? params.templatePath.trim() : '';
    const workbook = new ExcelJS.Workbook();
    let usedTemplate = false;

    if (templatePathRaw) {
      const resolvedTemplate = resolveOfficeFilePath(workspaceRoot, templatePathRaw, {
        operation: 'read',
        authorizedRoots,
        authorizedReadFiles
      });
      if (!fs.existsSync(resolvedTemplate)) {
        throw new Error(`La plantilla Excel no existe: ${resolvedTemplate}`);
      }
      await workbook.xlsx.readFile(resolvedTemplate);
      usedTemplate = true;
    } else {
      workbook.creator = 'Alpha Genesis OS';
      workbook.created = new Date();
    }

    const sheetInputs = Array.isArray(params.sheets)
      ? (params.sheets as IOfficeExcelSheetInput[])
      : [];

    if (sheetInputs.length === 0) {
      throw new Error('Debes indicar al menos una hoja en "sheets" para crear o rellenar el Excel.');
    }

    const summaryWritten: Array<{
      name: string;
      headerRow: number | null;
      dataStartRow: number;
      dataEndRow: number;
      rowsWritten: number;
      formulaCount: number;
      logoEmbedded: boolean;
      companyHeaderAdded: boolean;
    }> = [];

    const rootCompanyInfo =
      params.companyInfo && typeof params.companyInfo === 'object'
        ? (params.companyInfo as IOfficeCompanyInfo)
        : undefined;

    for (let idx = 0; idx < sheetInputs.length; idx++) {
      const spec = sheetInputs[idx];
      const safeName = sanitizeSheetName(spec.name, idx);
      const companyInfo = spec.companyInfo || rootCompanyInfo;
      const hasCompanyBanner = Boolean(
        companyInfo &&
          (companyInfo.name ||
            companyInfo.cif ||
            companyInfo.address ||
            companyInfo.phone ||
            companyInfo.email ||
            companyInfo.website ||
            companyInfo.includeLogo ||
            companyInfo.logoPath)
      );

      let worksheet =
        usedTemplate
          ? workbook.getWorksheet(spec.name) || workbook.getWorksheet(safeName) || (idx === 0 ? workbook.worksheets[0] : undefined)
          : undefined;

      if (!worksheet) {
        worksheet = workbook.addWorksheet(safeName);
      } else if (
        usedTemplate &&
        hasCompanyBanner &&
        !spec.startRow &&
        Array.isArray(spec.headers) &&
        Array.isArray(spec.rows)
      ) {
        // Limpiar filas anteriores cuando se reconstruye la plantilla completa con cabecera corporativa nueva
        if (worksheet.rowCount > 0) {
          worksheet.spliceRows(1, worksheet.rowCount);
        }
      }

      let currentRow = Math.max(1, Number(spec.startRow || 1) || 1);
      let formulaCount = 0;
      let logoEmbedded = false;
      let companyHeaderAdded = false;
      let headerRowNumber: number | null = null;
      const currencyCols = new Set<number>(Array.isArray(spec.currencyColumns) ? spec.currencyColumns : []);
      const numFmt = spec.currencyFormat || '#,##0.00 "€"';
      const totalSpanCols = Math.max(4, spec.headers?.length || normalizeExcelRowList(spec.rows)?.[0]?.length || 4);

      // Bloque corporativo + logotipo PNG nativo (arriba de la hoja sin pisar headers ni filas)
      if (hasCompanyBanner && companyInfo && !spec.startRow) {
        const shouldIncludeLogo = companyInfo.includeLogo !== false || Boolean(companyInfo.logoPath);
        if (shouldIncludeLogo) {
          const customLogo = companyInfo.logoPath
            ? resolveOfficeFilePath(workspaceRoot, companyInfo.logoPath, {
                operation: 'read',
                authorizedRoots,
                authorizedReadFiles
              })
            : undefined;
          const logoAsset = resolveOfficeLogoAsset(customLogo);
          const imageId = workbook.addImage({
            buffer: logoAsset.buffer as unknown as Parameters<ExcelJS.Workbook['addImage']>[0]['buffer'],
            extension: logoAsset.extension
          });
          worksheet.addImage(imageId, {
            tl: { col: 0.15, row: currentRow - 1 + 0.1 },
            ext: { width: 58, height: 58 }
          });
          logoEmbedded = true;
        }

        const startTextCol = logoEmbedded ? 2 : 1;
        const contactParts = [
          companyInfo.cif ? `CIF: ${companyInfo.cif}` : '',
          companyInfo.phone ? `Tel: ${companyInfo.phone}` : '',
          companyInfo.email || '',
          companyInfo.website || ''
        ].filter(Boolean);

        const rowCompanyName = worksheet.getRow(currentRow);
        rowCompanyName.height = 24;
        for (let c = 1; c <= totalSpanCols; c++) {
          rowCompanyName.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        }
        rowCompanyName.getCell(startTextCol).value = companyInfo.name || 'Empresa';
        rowCompanyName.getCell(startTextCol).font = {
          name: 'Calibri',
          size: 13,
          bold: true,
          color: { argb: 'FFFFFFFF' }
        };
        rowCompanyName.getCell(startTextCol).alignment = { vertical: 'middle', horizontal: 'left' };
        if (totalSpanCols > startTextCol) {
          worksheet.mergeCells(currentRow, startTextCol, currentRow, totalSpanCols);
        }
        currentRow += 1;

        const rowDetails = worksheet.getRow(currentRow);
        rowDetails.height = 20;
        for (let c = 1; c <= totalSpanCols; c++) {
          rowDetails.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        }
        rowDetails.getCell(startTextCol).value = [companyInfo.address || '', ...contactParts].filter(Boolean).join('  ·  ');
        rowDetails.getCell(startTextCol).font = {
          name: 'Calibri',
          size: 9.5,
          color: { argb: 'FFCBD5E1' }
        };
        rowDetails.getCell(startTextCol).alignment = { vertical: 'middle', horizontal: 'left' };
        if (totalSpanCols > startTextCol) {
          worksheet.mergeCells(currentRow, startTextCol, currentRow, totalSpanCols);
        }
        currentRow += 1;

        // Fila separadora para respirar debajo del logotipo
        const spacerRow = worksheet.getRow(currentRow);
        spacerRow.height = 16;
        currentRow += 1;
        companyHeaderAdded = true;
      }

      if (spec.title && !spec.startRow) {
        const firstRowLen = normalizeExcelRowList(spec.rows)?.[0]?.length || 0;
        const colSpan = Math.max(2, spec.headers?.length || firstRowLen || 4);
        const titleRow = worksheet.getRow(currentRow);
        titleRow.getCell(1).value = spec.title;
        titleRow.getCell(1).font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
        titleRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        titleRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        titleRow.height = 26;
        if (colSpan > 1) {
          worksheet.mergeCells(currentRow, 1, currentRow, colSpan);
        }
        currentRow += 1;
      }

      if (Array.isArray(spec.headers) && spec.headers.length > 0) {
        headerRowNumber = currentRow;
        const headerRow = worksheet.getRow(currentRow);
        spec.headers.forEach((hdr, cIdx) => {
          const cell = headerRow.getCell(cIdx + 1);
          cell.value = hdr;
          cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = {
            top: { style: 'thin', color: { argb: 'FF475569' } },
            bottom: { style: 'medium', color: { argb: 'FF6366F1' } },
            left: { style: 'thin', color: { argb: 'FF475569' } },
            right: { style: 'thin', color: { argb: 'FF475569' } }
          };
        });
        headerRow.height = 22;
        if (!usedTemplate) {
          worksheet.views = [{ state: 'frozen', ySplit: currentRow }];
        }
        currentRow += 1;
      }

      const dataStartRow = currentRow;
      const rowsInput = normalizeExcelRowList(spec.rows);
      const numericColsDetected = new Set<number>();

      for (let rIdx = 0; rIdx < rowsInput.length; rIdx++) {
        const rowValues = rowsInput[rIdx];
        if (!Array.isArray(rowValues)) continue;
        const excelRow = worksheet.getRow(currentRow);

        for (let cIdx = 0; cIdx < rowValues.length; cIdx++) {
          const rawCell = rowValues[cIdx];
          const { cellValue: normalized, detectedNumFmt } = normalizeExcelCellValue(rawCell, currentRow);
          const cell = excelRow.getCell(cIdx + 1);
          cell.value = normalized;

          if (normalized && typeof normalized === 'object' && 'formula' in normalized) {
            formulaCount += 1;
            numericColsDetected.add(cIdx + 1);
          }
          if (typeof normalized === 'number') {
            numericColsDetected.add(cIdx + 1);
          }

          const explicitFmt =
            rawCell && typeof rawCell === 'object' && 'numFmt' in rawCell && typeof rawCell.numFmt === 'string'
              ? rawCell.numFmt
              : null;

          if (explicitFmt) {
            cell.numFmt = explicitFmt;
          } else if (detectedNumFmt) {
            cell.numFmt = detectedNumFmt;
          } else if (currencyCols.has(cIdx + 1) || currencyCols.has(cIdx)) {
            cell.numFmt = numFmt;
          }

          if (!usedTemplate || companyHeaderAdded) {
            if (rIdx % 2 === 1) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            }
            cell.border = {
              top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
              bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
              left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
              right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
            };
          }
        }
        currentRow += 1;
      }

      const dataEndRow = currentRow - 1;

      const summaryEnabled = Boolean(spec.summaryRow || spec.summaryRowLabel);
      if (summaryEnabled && rowsInput.length > 0) {
        const totalRow = worksheet.getRow(currentRow);
        const totalLabel =
          typeof spec.summaryRowLabel === 'string' && spec.summaryRowLabel.trim()
            ? spec.summaryRowLabel.trim()
            : typeof spec.summaryRow === 'string' && spec.summaryRow.trim()
              ? spec.summaryRow.trim()
              : 'TOTAL';
        const maxCols = Math.max(
          spec.headers?.length || 0,
          ...rowsInput.map((r) => (Array.isArray(r) ? r.length : 0))
        );

        totalRow.getCell(1).value = totalLabel;
        for (let col1 = 1; col1 <= maxCols; col1++) {
          const cell = totalRow.getCell(col1);
          cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
          cell.border = {
            top: { style: 'medium', color: { argb: 'FF4F46E5' } },
            bottom: { style: 'double', color: { argb: 'FF4F46E5' } }
          };

          if (col1 > 1 && (numericColsDetected.has(col1) || currencyCols.has(col1) || currencyCols.has(col1 - 1))) {
            const colLetter = columnIndexToLetter(col1);
            cell.value = { formula: `SUM(${colLetter}${dataStartRow}:${colLetter}${dataEndRow})` };
            formulaCount += 1;
            if (currencyCols.has(col1) || currencyCols.has(col1 - 1)) {
              cell.numFmt = numFmt;
            }
          }
        }
        totalRow.height = 22;
        currentRow += 1;
      }

      if (spec.cellUpdates && typeof spec.cellUpdates === 'object') {
        for (const [cellRef, rawVal] of Object.entries(spec.cellUpdates)) {
          const cell = worksheet.getCell(cellRef.trim().toUpperCase());
          const rowMatch = /\d+$/.exec(cellRef.trim());
          const cellRowNum = rowMatch ? Number(rowMatch[0]) : undefined;
          const { cellValue: normalized, detectedNumFmt } = normalizeExcelCellValue(rawVal, cellRowNum);
          cell.value = normalized;
          if (normalized && typeof normalized === 'object' && 'formula' in normalized) {
            formulaCount += 1;
          }
          if (rawVal && typeof rawVal === 'object' && 'numFmt' in rawVal && typeof rawVal.numFmt === 'string') {
            cell.numFmt = rawVal.numFmt;
          } else if (detectedNumFmt) {
            cell.numFmt = detectedNumFmt;
          }
        }
      }

      if (Array.isArray(spec.cellUpdatesList)) {
        for (const entry of spec.cellUpdatesList) {
          if (!entry || !entry.cell) continue;
          const cell = worksheet.getCell(String(entry.cell).trim().toUpperCase());
          const rowMatch = /\d+$/.exec(String(entry.cell).trim());
          const cellRowNum = rowMatch ? Number(rowMatch[0]) : undefined;
          const { cellValue: normalized, detectedNumFmt } = normalizeExcelCellValue(entry.value, cellRowNum);
          cell.value = normalized;
          if (normalized && typeof normalized === 'object' && 'formula' in normalized) {
            formulaCount += 1;
          }
          if (entry.numFmt) {
            cell.numFmt = entry.numFmt;
          } else if (detectedNumFmt) {
            cell.numFmt = detectedNumFmt;
          }
        }
      }

      if (!usedTemplate || companyHeaderAdded) {
        const colCount = worksheet.columnCount || 0;
        for (let c = 1; c <= colCount; c++) {
          let maxLen = c === 1 && logoEmbedded ? 16 : 12;
          worksheet.getColumn(c).eachCell({ includeEmpty: false }, (cell) => {
            // Ignorar texto fusionado del banner corporativo para no ensanchar de más la col 2
            if (companyHeaderAdded && Number(cell.row) <= 2) return;
            const txt =
              cell.value && typeof cell.value === 'object' && 'formula' in cell.value
                ? '123456.78 €'
                : String(cell.value ?? '');
            maxLen = Math.max(maxLen, Math.min(48, txt.length + 4));
          });
          worksheet.getColumn(c).width = maxLen;
        }
      }

      summaryWritten.push({
        name: worksheet.name,
        headerRow: headerRowNumber,
        dataStartRow,
        dataEndRow,
        rowsWritten: rowsInput.length,
        formulaCount,
        logoEmbedded,
        companyHeaderAdded
      });
    }

    const snapshotId = this.captureBeforeWrite(
      outPath,
      'office_create_excel',
      `Generar/actualizar Excel ${path.basename(outPath)}`
    );
    await workbook.xlsx.writeFile(outPath);
    const outStat = fs.statSync(outPath);

    return {
      created: true,
      format: 'xlsx',
      path: outPath,
      sizeBytes: outStat.size,
      usedTemplate,
      sheets: summaryWritten,
      ...(snapshotId ? { snapshotId } : {})
    };
  }

  private async createWord(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const targetPath = combineProjectFolderAndTargetPath(
      String(params.outputPath || ''),
      typeof params.projectFolder === 'string' ? params.projectFolder : undefined,
      '.docx'
    );
    if (!targetPath) {
      throw new Error('Falta outputPath para generar el documento Word.');
    }

    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const outPath = resolveOfficeFilePath(workspaceRoot, targetPath, {
      operation: 'write',
      authorizedRoots
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const templatePathRaw = typeof params.templatePath === 'string' ? params.templatePath.trim() : '';
    if (templatePathRaw) {
      const resolvedTemplate = resolveOfficeFilePath(workspaceRoot, templatePathRaw, {
        operation: 'read',
        authorizedRoots,
        authorizedReadFiles
      });
      if (!fs.existsSync(resolvedTemplate)) {
        throw new Error(`La plantilla Word no existe: ${resolvedTemplate}`);
      }

      const content = fs.readFileSync(resolvedTemplate);
      const zip = new PizZip(content);
      const docXml = zip.file('word/document.xml')?.asText() || '';
      const usesDoubleBraces = docXml.replace(/<[^>]+>/g, '').includes('{{');
      const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        ...(usesDoubleBraces ? { delimiters: { start: '{{', end: '}}' } } : {})
      });
      const templateData: Record<string, unknown> =
        params.templateData && typeof params.templateData === 'object'
          ? { ...(params.templateData as Record<string, unknown>) }
          : {};
      if (Array.isArray(params.templateVariables)) {
        for (const item of params.templateVariables as Array<{ key?: string; value?: unknown }>) {
          if (item && typeof item.key === 'string' && item.key.trim()) {
            templateData[item.key.trim()] = item.value ?? '';
          }
        }
      }
      doc.render(templateData);
      const outBuffer = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
      const snapshotId = this.captureBeforeWrite(
        outPath,
        'office_create_word',
        `Rellenar plantilla Word ${path.basename(outPath)}`
      );
      fs.writeFileSync(outPath, outBuffer);

      return {
        created: true,
        format: 'docx',
        path: outPath,
        sizeBytes: outBuffer.length,
        usedTemplate: true,
        ...(snapshotId ? { snapshotId } : {})
      };
    }

    const title = String(params.title || 'Documento Generado por Alpha');
    const subtitle = typeof params.subtitle === 'string' ? params.subtitle : '';
    const footerText = typeof params.footerText === 'string' ? params.footerText : '';
    const companyInfo =
      params.companyInfo && typeof params.companyInfo === 'object'
        ? (params.companyInfo as IOfficeCompanyInfo)
        : undefined;
    const sections = Array.isArray(params.sections)
      ? (params.sections as IOfficeDocumentSection[])
      : [];

    const children: Array<Paragraph | Table> = [];

    if (companyInfo && (companyInfo.name || companyInfo.includeLogo || companyInfo.logoPath)) {
      const logoAsset = resolveOfficeLogoAsset(
        companyInfo.logoPath
          ? resolveOfficeFilePath(workspaceRoot, companyInfo.logoPath, {
              operation: 'read',
              authorizedRoots,
              authorizedReadFiles
            })
          : undefined
      );
      const companyDetails = [
        companyInfo.cif ? `CIF: ${companyInfo.cif}` : '',
        companyInfo.address || '',
        companyInfo.phone ? `Tel: ${companyInfo.phone}` : '',
        companyInfo.email || '',
        companyInfo.website || ''
      ]
        .filter(Boolean)
        .join(' · ');

      children.push(
        new Paragraph({
          spacing: { after: 180 },
          children: [
            ...(companyInfo.includeLogo !== false || companyInfo.logoPath
              ? [
                  new ImageRun({
                    data: logoAsset.buffer,
                    transformation: { width: 46, height: 46 },
                    type: logoAsset.extension === 'jpeg' ? 'jpg' : 'png'
                  }),
                  new TextRun({ text: '   ' })
                ]
              : []),
            new TextRun({
              text: companyInfo.name || 'Empresa',
              bold: true,
              size: 26,
              color: '1E293B'
            }),
            ...(companyDetails
              ? [
                  new TextRun({ text: '\n' }),
                  new TextRun({
                    text: companyDetails,
                    size: 18,
                    color: '64748B'
                  })
                ]
              : [])
          ]
        })
      );
    }

    children.push(
      new Paragraph({
        text: title,
        heading: HeadingLevel.TITLE,
        spacing: { after: subtitle ? 120 : 280 }
      })
    );

    if (subtitle) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: subtitle,
              italics: true,
              color: '64748B',
              size: 22
            })
          ],
          spacing: { after: 280 }
        })
      );
    }

    for (const section of sections) {
      if (section.heading) {
        children.push(
          new Paragraph({
            text: section.heading,
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 240, after: 120 }
          })
        );
      }

      for (const p of section.paragraphs || []) {
        children.push(
          new Paragraph({
            text: String(p),
            spacing: { after: 140 }
          })
        );
      }

      for (const bullet of section.bullets || []) {
        children.push(
          new Paragraph({
            text: String(bullet),
            bullet: { level: 0 },
            spacing: { after: 80 }
          })
        );
      }

      if (section.table && Array.isArray(section.table.headers) && section.table.headers.length > 0) {
        const tableRows: TableRow[] = [];

        tableRows.push(
          new TableRow({
            tableHeader: true,
            children: section.table.headers.map(
              (hdr) =>
                new TableCell({
                  shading: { type: ShadingType.SOLID, color: '1E293B', fill: '1E293B' },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.LEFT,
                      children: [
                        new TextRun({
                          text: String(hdr),
                          bold: true,
                          color: 'FFFFFF',
                          size: 20
                        })
                      ]
                    })
                  ]
                })
            )
          })
        );

        const normalizedTableRows = normalizeGenericTableRows(section.table.rows);
        for (const r of normalizedTableRows) {
          tableRows.push(
            new TableRow({
              children: section.table.headers.map((_, colIdx) => {
                const val = r[colIdx] ?? '';
                return new TableCell({
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: String(val), size: 20 })]
                    })
                  ]
                });
              })
            })
          );
        }

        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
              insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
              insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' }
            },
            rows: tableRows
          })
        );
      }
    }

    if (footerText) {
      children.push(
        new Paragraph({
          spacing: { before: 320 },
          children: [
            new TextRun({
              text: footerText,
              size: 18,
              color: '64748B',
              italics: true
            })
          ]
        })
      );
    }

    const doc = new Document({
      creator: 'Alpha Genesis OS',
      title,
      sections: [{ children }]
    });

    const buffer = await Packer.toBuffer(doc);
    const snapshotId = this.captureBeforeWrite(
      outPath,
      'office_create_word',
      `Generar Word ${path.basename(outPath)}`
    );
    fs.writeFileSync(outPath, buffer);

    return {
      created: true,
      format: 'docx',
      path: outPath,
      sizeBytes: buffer.length,
      usedTemplate: false,
      sectionCount: sections.length,
      ...(snapshotId ? { snapshotId } : {})
    };
  }

  private async createPdf(workspaceRoot: string, params: Record<string, unknown>): Promise<unknown> {
    const targetPath = combineProjectFolderAndTargetPath(
      String(params.outputPath || ''),
      typeof params.projectFolder === 'string' ? params.projectFolder : undefined,
      '.pdf'
    );
    if (!targetPath) {
      throw new Error('Falta outputPath para generar el PDF.');
    }

    const authorizedRoots = this.extractAuthorizedRoots(params);
    const authorizedReadFiles = this.extractAuthorizedReadFiles(params);
    const outPath = resolveOfficeFilePath(workspaceRoot, targetPath, {
      operation: 'write',
      authorizedRoots
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const rawHtml = typeof params.html === 'string' ? params.html.trim() : '';
    const templateName = typeof params.templateName === 'string' ? params.templateName.trim() : '';
    const templatePath = typeof params.templatePath === 'string' ? params.templatePath.trim() : '';
    const saveTemplateName = typeof params.saveTemplateName === 'string' ? params.saveTemplateName.trim() : '';
    const assetPaths = this.extractStringArrayParam(params, 'assetPaths') || [];
    const customLogoPath =
      params.companyInfo && typeof params.companyInfo === 'object'
        ? (params.companyInfo as IOfficeCompanyInfo).logoPath
        : undefined;
    if (typeof customLogoPath === 'string' && customLogoPath.trim() && !assetPaths.includes(customLogoPath.trim())) {
      assetPaths.push(customLogoPath.trim());
    }

    if (rawHtml || templateName || templatePath) {
      let sourceHtml = rawHtml;
      let mergedAssets = [...assetPaths];
      let pageSize: 'A4' | 'Letter' | 'Custom' =
        params.pageSize === 'Letter' ? 'Letter' : params.pageSize === 'Custom' ? 'Custom' : 'A4';
      let pageWidthPt =
        Number.isFinite(Number(params.pageWidthPt)) && Number(params.pageWidthPt) > 72
          ? Number(params.pageWidthPt)
          : undefined;
      let pageHeightPt =
        Number.isFinite(Number(params.pageHeightPt)) && Number(params.pageHeightPt) > 72
          ? Number(params.pageHeightPt)
          : undefined;
      let landscape = Boolean(params.landscape);
      let usedTemplate = false;

      if (!sourceHtml && (templateName || templatePath)) {
        const loaded = OfficeHtmlPdfRenderer.loadTemplate(
          workspaceRoot,
          templateName || templatePath,
          authorizedRoots,
          authorizedReadFiles
        );
        sourceHtml = loaded.html;
        mergedAssets = Array.from(new Set([...(loaded.assetPaths || []), ...mergedAssets]));
        if (!params.pageSize && loaded.pageSize) pageSize = loaded.pageSize;
        if (!pageWidthPt && loaded.pageWidthPt) pageWidthPt = loaded.pageWidthPt;
        if (!pageHeightPt && loaded.pageHeightPt) pageHeightPt = loaded.pageHeightPt;
        if (params.landscape === undefined && loaded.landscape !== undefined) {
          landscape = Boolean(loaded.landscape);
        }
        usedTemplate = true;
      }

      const templateVariables = this.normalizeTemplateVariables(params);
      const lineItems = this.normalizeTemplateLineItems(params);
      const hasInterpolationData =
        Object.keys(templateVariables).length > 0 || lineItems.length > 0;

      if (saveTemplateName && rawHtml) {
        OfficeHtmlPdfRenderer.saveTemplate(
          workspaceRoot,
          saveTemplateName,
          {
            html: rawHtml,
            assetPaths: mergedAssets,
            pageSize,
            pageWidthPt,
            pageHeightPt,
            landscape,
            description:
              typeof params.templateDescription === 'string'
                ? params.templateDescription
                : undefined
          },
          authorizedRoots
        );
      }

      const finalHtml = hasInterpolationData
        ? renderHtmlTemplateWithData(sourceHtml, { variables: templateVariables, lineItems })
        : sourceHtml;

      const { pdfBuffer } = await OfficeHtmlPdfRenderer.renderHtmlToPdf(finalHtml, {
        workspaceRoot,
        authorizedRoots,
        authorizedReadFiles,
        assetPaths: mergedAssets,
        pageSize,
        pageWidthPt,
        pageHeightPt,
        landscape
      });

      const snapshotId = this.captureBeforeWrite(
        outPath,
        'office_create_pdf',
        `Generar/clonar PDF ${path.basename(outPath)}`
      );
      fs.writeFileSync(outPath, pdfBuffer);
      const stat = fs.statSync(outPath);
      return {
        created: true,
        format: 'pdf',
        mode: usedTemplate ? 'html-template' : 'html-clone',
        usedTemplate,
        ...(saveTemplateName ? { savedTemplateName: saveTemplateName } : {}),
        path: outPath,
        sizeBytes: stat.size,
        ...(snapshotId ? { snapshotId } : {})
      };
    }

    const title = String(params.title || 'Informe Alpha Genesis');
    const subtitle = typeof params.subtitle === 'string' ? params.subtitle : '';
    const companyInfo =
      params.companyInfo && typeof params.companyInfo === 'object'
        ? (params.companyInfo as IOfficeCompanyInfo)
        : undefined;
    const footerText =
      typeof params.footerText === 'string' && params.footerText.trim()
        ? params.footerText.trim()
        : `Generado por Alpha Genesis · ${new Date().toLocaleDateString('es-ES')}`;
    const sections = Array.isArray(params.sections)
      ? (params.sections as IOfficeDocumentSection[])
      : [];

    const snapshotId = this.captureBeforeWrite(
      outPath,
      'office_create_pdf',
      `Generar PDF "${title}" en ${path.basename(outPath)}`
    );

    await new Promise<void>((resolve, reject) => {
      const pdf = new PDFDocument({
        size: 'A4',
        margin: 50,
        bufferPages: true,
        info: {
          Title: title,
          Author: companyInfo?.name || 'Alpha Genesis OS'
        }
      });

      const stream = fs.createWriteStream(outPath);
      stream.on('finish', resolve);
      stream.on('error', reject);
      pdf.on('error', reject);

      pdf.pipe(stream);

      // Cabecera superior con logotipo opcional y datos corporativos
      const hasCompany = Boolean(
        companyInfo && (companyInfo.name || companyInfo.includeLogo || companyInfo.logoPath)
      );
      const bannerHeight = hasCompany ? 96 : 82;
      pdf.rect(0, 0, pdf.page.width, bannerHeight).fill('#0F172A');

      let titleLeft = 50;
      if (hasCompany && companyInfo && (companyInfo.includeLogo !== false || companyInfo.logoPath)) {
        const logoAsset = resolveOfficeLogoAsset(
          companyInfo.logoPath
            ? resolveOfficeFilePath(workspaceRoot, companyInfo.logoPath, {
                operation: 'read',
                authorizedRoots,
                authorizedReadFiles
              })
            : undefined
        );
        pdf.image(logoAsset.buffer, 46, 18, { width: 52, height: 52 });
        titleLeft = 112;
      }

      pdf.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17).text(title, titleLeft, 22, {
        width: pdf.page.width - titleLeft - 50
      });
      if (subtitle) {
        pdf.fillColor('#94A3B8').font('Helvetica').fontSize(10).text(subtitle, titleLeft, 46, {
          width: pdf.page.width - titleLeft - 50
        });
      }
      if (hasCompany && companyInfo) {
        const corpLine = [
          companyInfo.name || '',
          companyInfo.cif ? `CIF ${companyInfo.cif}` : '',
          companyInfo.phone || '',
          companyInfo.email || '',
          companyInfo.address || ''
        ]
          .filter(Boolean)
          .join(' · ');
        if (corpLine) {
          pdf.fillColor('#CBD5E1').font('Helvetica').fontSize(8.5).text(corpLine, titleLeft, 66, {
            width: pdf.page.width - titleLeft - 50
          });
        }
      }

      pdf.y = bannerHeight + 22;

      const ensureSpace = (neededHeight: number) => {
        if (pdf.y + neededHeight > pdf.page.height - 70) {
          pdf.addPage();
          pdf.y = 50;
        }
      };

      for (const section of sections) {
        if (section.heading) {
          ensureSpace(36);
          pdf.fillColor('#1E293B').font('Helvetica-Bold').fontSize(13).text(section.heading);
          pdf.moveDown(0.35);
          pdf
            .strokeColor('#6366F1')
            .lineWidth(1)
            .moveTo(50, pdf.y)
            .lineTo(pdf.page.width - 50, pdf.y)
            .stroke();
          pdf.moveDown(0.45);
        }

        for (const p of section.paragraphs || []) {
          ensureSpace(26);
          pdf.fillColor('#1F2937').font('Helvetica').fontSize(10.5).text(String(p), {
            align: 'left',
            lineGap: 3
          });
          pdf.moveDown(0.45);
        }

        for (const bullet of section.bullets || []) {
          ensureSpace(20);
          pdf.fillColor('#1F2937').font('Helvetica').fontSize(10.5).text(`•  ${String(bullet)}`, {
            indent: 12,
            lineGap: 2
          });
          pdf.moveDown(0.25);
        }

        if (section.table && Array.isArray(section.table.headers) && section.table.headers.length > 0) {
          const headers = section.table.headers;
          const rows = normalizeGenericTableRows(section.table.rows);
          const usableWidth = pdf.page.width - 100;
          const colWidth = usableWidth / headers.length;
          const rowHeight = 22;

          const drawTableRow = (cells: Array<unknown>, isHeader: boolean, shaded: boolean) => {
            ensureSpace(rowHeight + 6);
            const yTop = pdf.y;
            if (isHeader) {
              pdf.rect(50, yTop, usableWidth, rowHeight).fill('#1E293B');
            } else if (shaded) {
              pdf.rect(50, yTop, usableWidth, rowHeight).fill('#F8FAFC');
            }

            pdf.strokeColor('#CBD5E1').lineWidth(0.5).rect(50, yTop, usableWidth, rowHeight).stroke();

            for (let c = 0; c < headers.length; c++) {
              const x = 50 + c * colWidth;
              if (c > 0) {
                pdf.moveTo(x, yTop).lineTo(x, yTop + rowHeight).stroke();
              }
              pdf
                .fillColor(isHeader ? '#FFFFFF' : '#1E293B')
                .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
                .fontSize(9)
                .text(String(cells[c] ?? ''), x + 6, yTop + 6, {
                  width: colWidth - 12,
                  height: rowHeight - 8,
                  ellipsis: true
                });
            }
            pdf.y = yTop + rowHeight;
          };

          pdf.moveDown(0.2);
          drawTableRow(headers, true, false);
          rows.forEach((r, idx) => drawTableRow(r, false, idx % 2 === 1));
          pdf.moveDown(0.7);
        }
      }

      const range = pdf.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        pdf.switchToPage(i);
        pdf
          .fillColor('#64748B')
          .font('Helvetica')
          .fontSize(8.5)
          .text(`${footerText}   ·   Página ${i + 1} de ${range.count}`, 50, pdf.page.height - 40, {
            width: pdf.page.width - 100,
            align: 'center'
          });
      }

      pdf.end();
    });

    const stat = fs.statSync(outPath);
    return {
      created: true,
      format: 'pdf',
      path: outPath,
      sizeBytes: stat.size,
      sectionCount: sections.length,
      ...(snapshotId ? { snapshotId } : {})
    };
  }
}
