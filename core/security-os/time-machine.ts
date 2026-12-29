import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import ExcelJS from 'exceljs';
import { resolveAlphaDataDir } from '../genesis-core/app-paths';
import { emergencyModeManager } from './emergency-mode';

export interface ITimeMachineSnapshot {
  snapshotId: string;
  targetPath: string;
  fileName: string;
  extension: string;
  toolName: string;
  summary: string;
  kind: 'pre_write' | 'pre_undo';
  existedBefore: boolean;
  sha256Before: string;
  sizeBytesBefore: number;
  createdAt: string;
  restoredAt?: string;
  snapshotFileRel?: string;
}

export interface ITimeMachineDiffResult {
  snapshotId: string;
  targetPath: string;
  fileName: string;
  format: 'text' | 'excel' | 'binary';
  existedBefore: boolean;
  existsNow: boolean;
  summaryLines: string[];
  addedCount: number;
  removedCount: number;
  changedCount: number;
  excelCellChanges?: Array<{
    sheet: string;
    cell: string;
    before: string;
    after: string;
  }>;
  textDiffPreview?: string;
}

export interface ITimeMachineUndoResult {
  restored: boolean;
  snapshotId: string;
  targetPath: string;
  action: 'reverted' | 'deleted_new_file';
  redoSnapshotId?: string;
  message: string;
}

const MAX_SNAPSHOTS = 250;
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.json',
  '.csv',
  '.tsv',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.kt',
  '.html',
  '.css',
  '.xml',
  '.yaml',
  '.yml',
  '.sql'
]);

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normalizeCellText(val: any): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('formula' in val && val.formula) {
      const res = 'result' in val && val.result !== undefined ? `=${val.result}` : '';
      return `=${val.formula}${res ? ` (${res})` : ''}`;
    }
    if ('text' in val && typeof val.text === 'string') return val.text;
    if (Array.isArray(val.richText)) {
      return val.richText.map((r: any) => String(r?.text || '')).join('');
    }
    if (val instanceof Date) return val.toISOString().slice(0, 10);
  }
  return String(val);
}

async function readExcelCellMap(filePathOrBuf: string | Buffer): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const wb = new ExcelJS.Workbook();
  if (typeof filePathOrBuf === 'string') {
    await wb.xlsx.readFile(filePathOrBuf);
  } else {
    const ab = filePathOrBuf.buffer.slice(
      filePathOrBuf.byteOffset,
      filePathOrBuf.byteOffset + filePathOrBuf.byteLength
    );
    await wb.xlsx.load(ab as ArrayBuffer);
  }
  wb.eachSheet((ws) => {
    ws.eachRow((row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        const key = `${ws.name}!${cell.address}`;
        map.set(key, normalizeCellText(cell.value));
      });
    });
  });
  return map;
}

class TimeMachineService {
  private baseDir = '';
  private snapshotsDir = '';
  private indexPath = '';

  constructor(customDir?: string) {
    this.initStorageDir(customDir);
  }

  private initStorageDir(customDir?: string): void {
    const dir = customDir ? path.resolve(customDir) : resolveAlphaDataDir('time-machine');
    this.baseDir = dir;
    this.snapshotsDir = path.join(dir, 'snapshots');
    this.indexPath = path.join(dir, 'index.json');
    try {
      if (!fs.existsSync(this.snapshotsDir)) {
        fs.mkdirSync(this.snapshotsDir, { recursive: true });
      }
    } catch {}
  }

  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  private readIndex(): ITimeMachineSnapshot[] {
    try {
      if (!fs.existsSync(this.indexPath)) return [];
      const raw = fs.readFileSync(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeIndex(entries: ITimeMachineSnapshot[]): void {
    try {
      if (!fs.existsSync(this.baseDir)) {
        fs.mkdirSync(this.baseDir, { recursive: true });
      }
      const trimmed = entries.slice(-MAX_SNAPSHOTS);
      const removed = entries.slice(0, Math.max(0, entries.length - MAX_SNAPSHOTS));
      for (const old of removed) {
        if (old.snapshotFileRel) {
          const p = path.join(this.snapshotsDir, path.basename(old.snapshotFileRel));
          if (fs.existsSync(p)) {
            try {
              fs.unlinkSync(p);
            } catch {}
          }
        }
      }
      fs.writeFileSync(this.indexPath, JSON.stringify(trimmed, null, 2), 'utf8');
    } catch (err) {
      console.error('[TimeMachine] Error persistiendo índice:', err);
    }
  }

  /**
   * Captura un punto de restauración antes de modificar o crear un archivo.
   */
  public captureSnapshot(params: {
    targetPath: string;
    toolName: string;
    summary?: string;
    kind?: 'pre_write' | 'pre_undo';
  }): ITimeMachineSnapshot | null {
    const absTarget = path.resolve(String(params.targetPath || '').trim());
    if (!absTarget) return null;

    const snapshotId = `tm_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const ext = path.extname(absTarget).toLowerCase();
    let existedBefore = false;
    let sha256Before = '';
    let sizeBytesBefore = 0;
    let snapshotFileRel = '';

    if (fs.existsSync(absTarget)) {
      const stat = fs.statSync(absTarget);
      if (!stat.isFile()) return null;
      if (stat.size > MAX_SNAPSHOT_BYTES) {
        return null;
      }
      existedBefore = true;
      const bytes = fs.readFileSync(absTarget);
      sha256Before = sha256Buffer(bytes);
      sizeBytesBefore = bytes.length;
      snapshotFileRel = `${snapshotId}${ext || '.bin'}.bak`;
      if (!fs.existsSync(this.snapshotsDir)) {
        fs.mkdirSync(this.snapshotsDir, { recursive: true });
      }
      fs.writeFileSync(path.join(this.snapshotsDir, snapshotFileRel), bytes);
    }

    const entry: ITimeMachineSnapshot = {
      snapshotId,
      targetPath: absTarget,
      fileName: path.basename(absTarget),
      extension: ext,
      toolName: String(params.toolName || 'unknown'),
      summary: String(params.summary || `Cambio previo vía ${params.toolName || 'archivo'}`).slice(0, 220),
      kind: params.kind || 'pre_write',
      existedBefore,
      sha256Before,
      sizeBytesBefore,
      createdAt: new Date().toISOString(),
      ...(snapshotFileRel ? { snapshotFileRel } : {})
    };

    const entries = this.readIndex();
    entries.push(entry);
    this.writeIndex(entries);
    return entry;
  }

  public listSnapshots(options?: { limit?: number; targetPath?: string }): ITimeMachineSnapshot[] {
    const entries = this.readIndex();
    const filterPath = options?.targetPath ? path.resolve(options.targetPath).toLowerCase() : '';
    const filtered = filterPath
      ? entries.filter((e) => e.targetPath.toLowerCase() === filterPath)
      : entries;
    const limit = Math.max(1, Math.min(100, options?.limit || 30));
    return filtered.slice(-limit).reverse();
  }

  public getSnapshot(snapshotId: string): ITimeMachineSnapshot | null {
    const id = String(snapshotId || '').trim();
    if (!id) return null;
    return this.readIndex().find((e) => e.snapshotId === id) || null;
  }

  public async diffSnapshot(snapshotId: string): Promise<ITimeMachineDiffResult> {
    const snap = this.getSnapshot(snapshotId);
    if (!snap) {
      throw new Error(`Snapshot "${snapshotId}" no encontrado en la Máquina del Tiempo.`);
    }

    const existsNow = fs.existsSync(snap.targetPath);
    const snapPath = snap.snapshotFileRel
      ? path.join(this.snapshotsDir, path.basename(snap.snapshotFileRel))
      : '';

    if (snap.extension === '.xlsx' || snap.extension === '.xlsm') {
      const beforeMap =
        snap.existedBefore && snapPath && fs.existsSync(snapPath)
          ? await readExcelCellMap(fs.readFileSync(snapPath))
          : new Map<string, string>();
      const afterMap = existsNow
        ? await readExcelCellMap(snap.targetPath)
        : new Map<string, string>();

      const allKeys = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
      const changes: Array<{ sheet: string; cell: string; before: string; after: string }> = [];
      let addedCount = 0;
      let removedCount = 0;
      let changedCount = 0;

      for (const key of allKeys) {
        const b = beforeMap.get(key) ?? '';
        const a = afterMap.get(key) ?? '';
        if (b !== a) {
          const [sheet, cell] = key.split('!');
          changes.push({ sheet: sheet || 'Hoja', cell: cell || key, before: b, after: a });
          if (!b && a) addedCount += 1;
          else if (b && !a) removedCount += 1;
          else changedCount += 1;
        }
      }

      const summaryLines = changes.slice(0, 15).map(
        (c) => `${c.sheet}!${c.cell}: "${c.before || '(vacío)'}" -> "${c.after || '(vacío)'}"`
      );
      if (changes.length > 15) {
        summaryLines.push(`...y ${changes.length - 15} celdas más modificadas.`);
      }
      if (summaryLines.length === 0) {
        summaryLines.push('Sin diferencias de valores en celdas.');
      }

      return {
        snapshotId: snap.snapshotId,
        targetPath: snap.targetPath,
        fileName: snap.fileName,
        format: 'excel',
        existedBefore: snap.existedBefore,
        existsNow,
        summaryLines,
        addedCount,
        removedCount,
        changedCount,
        excelCellChanges: changes.slice(0, 80)
      };
    }

    if (TEXT_EXTENSIONS.has(snap.extension)) {
      const beforeText =
        snap.existedBefore && snapPath && fs.existsSync(snapPath)
          ? fs.readFileSync(snapPath, 'utf8')
          : '';
      const afterText = existsNow ? fs.readFileSync(snap.targetPath, 'utf8') : '';
      const beforeLines = beforeText ? beforeText.split(/\r?\n/) : [];
      const afterLines = afterText ? afterText.split(/\r?\n/) : [];
      const beforeSet = new Set(beforeLines);
      const afterSet = new Set(afterLines);

      const added = afterLines.filter((l) => !beforeSet.has(l));
      const removed = beforeLines.filter((l) => !afterSet.has(l));
      const previewLines: string[] = [];
      for (const r of removed.slice(0, 20)) previewLines.push(`- ${r}`);
      for (const a of added.slice(0, 20)) previewLines.push(`+ ${a}`);

      return {
        snapshotId: snap.snapshotId,
        targetPath: snap.targetPath,
        fileName: snap.fileName,
        format: 'text',
        existedBefore: snap.existedBefore,
        existsNow,
        summaryLines: [
          `Líneas antes: ${beforeLines.length} · Líneas actuales: ${afterLines.length}`,
          `+${added.length} añadidas · -${removed.length} eliminadas`
        ],
        addedCount: added.length,
        removedCount: removed.length,
        changedCount: Math.max(added.length, removed.length),
        textDiffPreview: previewLines.join('\n') || '(Sin cambios de texto visibles)'
      };
    }

    const currentBytes = existsNow ? fs.statSync(snap.targetPath).size : 0;
    const currentHash = existsNow ? sha256Buffer(fs.readFileSync(snap.targetPath)) : '';
    const changed = currentHash !== snap.sha256Before;
    return {
      snapshotId: snap.snapshotId,
      targetPath: snap.targetPath,
      fileName: snap.fileName,
      format: 'binary',
      existedBefore: snap.existedBefore,
      existsNow,
      summaryLines: [
        `Archivo binario/maquetado (${snap.extension || 'bin'}).`,
        `Tamaño anterior: ${snap.sizeBytesBefore} B · Tamaño actual: ${currentBytes} B`,
        changed ? 'Contenido modificado respecto al punto de restauración.' : 'Archivo idéntico al punto guardado.'
      ],
      addedCount: !snap.existedBefore && existsNow ? 1 : 0,
      removedCount: snap.existedBefore && !existsNow ? 1 : 0,
      changedCount: changed ? 1 : 0
    };
  }

  /**
   * Restaura un archivo exactamente al estado previo a la acción de Alpha.
   */
  public undoSnapshot(snapshotId: string): ITimeMachineUndoResult {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('Operación bloqueada: Modo Emergencia activo.');
    }

    const entries = this.readIndex();
    const targetIdx = entries.findIndex((e) => e.snapshotId === String(snapshotId || '').trim());
    if (targetIdx === -1) {
      throw new Error(`No existe ningún punto de restauración con ID "${snapshotId}".`);
    }

    const snap = entries[targetIdx];
    const redo = this.captureSnapshot({
      targetPath: snap.targetPath,
      toolName: 'office_time_machine_undo',
      summary: `Respaldo previo al deshacer (${snap.snapshotId})`,
      kind: 'pre_undo'
    });

    let action: 'reverted' | 'deleted_new_file' = 'reverted';
    if (!snap.existedBefore) {
      if (fs.existsSync(snap.targetPath)) {
        fs.unlinkSync(snap.targetPath);
      }
      action = 'deleted_new_file';
    } else {
      const snapFile = snap.snapshotFileRel
        ? path.join(this.snapshotsDir, path.basename(snap.snapshotFileRel))
        : '';
      if (!snapFile || !fs.existsSync(snapFile)) {
        throw new Error(`La copia de respaldo para "${snap.fileName}" ya no está disponible en disco.`);
      }
      const bytes = fs.readFileSync(snapFile);
      const actualHash = sha256Buffer(bytes);
      if (snap.sha256Before && actualHash !== snap.sha256Before) {
        throw new Error('Integridad comprometida: la copia de respaldo no coincide con su huella SHA-256.');
      }
      const parentDir = path.dirname(snap.targetPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
      fs.writeFileSync(snap.targetPath, bytes);
    }

    // Releer índice tras captureSnapshot y marcar restaurado
    const latestEntries = this.readIndex();
    const updatedIdx = latestEntries.findIndex((e) => e.snapshotId === snap.snapshotId);
    if (updatedIdx !== -1) {
      latestEntries[updatedIdx].restoredAt = new Date().toISOString();
      this.writeIndex(latestEntries);
    }

    return {
      restored: true,
      snapshotId: snap.snapshotId,
      targetPath: snap.targetPath,
      action,
      ...(redo ? { redoSnapshotId: redo.snapshotId } : {}),
      message:
        action === 'deleted_new_file'
          ? `Archivo creado "${snap.fileName}" eliminado al restaurar el estado previo.`
          : `"${snap.fileName}" restaurado con éxito al estado previo.`
    };
  }
}

export const timeMachineService = new TimeMachineService();
