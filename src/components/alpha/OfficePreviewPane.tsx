'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  RefreshCw,
  Send,
  Sparkles,
  Table as TableIcon
} from 'lucide-react';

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

export interface IOfficeLivePreviewData {
  kind: 'spreadsheet' | 'word' | 'pdf' | 'text';
  format: string;
  path: string;
  fileName: string;
  sizeBytes: number;
  updatedAtMs: number;
  sheetNames?: string[];
  activeSheet?: string;
  colLetters?: string[];
  rows?: IOfficePreviewRow[];
  totalRows?: number;
  truncated?: boolean;
  editableCells?: boolean;
  sanitizedHtml?: string;
  plainText?: string;
  pdfPageCount?: number;
  pdfBase64?: string;
  textContent?: string;
}

interface OfficePreviewPaneProps {
  preview: IOfficeLivePreviewData | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onSelectSheet: (sheetName: string) => void;
  onUpdateExcelCell: (cellRef: string, value: string) => Promise<void>;
  onAskAiChange: (promptText: string) => void;
  onOpenExternal: (revealFolder: boolean) => void;
}

export const OfficePreviewPane: React.FC<OfficePreviewPaneProps> = ({
  preview,
  loading,
  error,
  onRefresh,
  onSelectSheet,
  onUpdateExcelCell,
  onAskAiChange,
  onOpenExternal
}) => {
  const [selectedCellRef, setSelectedCellRef] = useState<string>('');
  const [cellDraftValue, setCellDraftValue] = useState<string>('');
  const [savingCell, setSavingCell] = useState<boolean>(false);
  const [pdfTextMode, setPdfTextMode] = useState<boolean>(false);
  const [wordRawMode, setWordRawMode] = useState<boolean>(false);
  const [aiEditInput, setAiEditInput] = useState<string>('');

  const pdfBlobUrl = useMemo(() => {
    if (!preview || preview.kind !== 'pdf' || !preview.pdfBase64 || typeof window === 'undefined') {
      return '';
    }
    try {
      const byteChars = atob(preview.pdfBase64);
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        byteArr[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([byteArr], { type: 'application/pdf' });
      return URL.createObjectURL(blob);
    } catch {
      return '';
    }
  }, [preview?.path, preview?.updatedAtMs, preview?.pdfBase64]);

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) {
        try {
          URL.revokeObjectURL(pdfBlobUrl);
        } catch {}
      }
    };
  }, [pdfBlobUrl]);

  useEffect(() => {
    setSelectedCellRef('');
    setCellDraftValue('');
    setPdfTextMode(false);
    setWordRawMode(false);
  }, [preview?.path, preview?.activeSheet]);

  const handlePickCell = (cell: IOfficePreviewCell) => {
    setSelectedCellRef(cell.ref);
    setCellDraftValue(
      cell.formula
        ? cell.formula
        : cell.rawValue !== null && cell.rawValue !== undefined
          ? String(cell.rawValue)
          : ''
    );
  };

  const handleCommitCell = async () => {
    if (!selectedCellRef || savingCell) return;
    setSavingCell(true);
    try {
      await onUpdateExcelCell(selectedCellRef, cellDraftValue);
    } finally {
      setSavingCell(false);
    }
  };

  const handleTriggerAiEdit = () => {
    const clean = aiEditInput.trim();
    if (!clean || !preview) return;
    setAiEditInput('');
    onAskAiChange(`Sobre el documento "${preview.fileName}" (${preview.path}): ${clean}`);
  };

  if (loading && !preview) {
    return (
      <div className="p-6 bg-gradient-to-b from-[#0b0c16] to-[#06060c] border border-white/10 rounded-2xl flex flex-col items-center justify-center min-h-[340px] gap-3">
        <span className="w-7 h-7 rounded-full border-2 border-cyan-500/20 border-t-cyan-400 animate-spin" />
        <p className="text-[11px] font-mono text-gray-400">Renderizando vista previa Office en vivo...</p>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="p-6 bg-gradient-to-b from-[#0b0c16] to-[#06060c] border border-white/10 rounded-2xl flex flex-col items-center justify-center text-center min-h-[340px] gap-3">
        <TableIcon className="w-8 h-8 text-purple-400/70" />
        <div>
          <p className="text-xs font-bold text-white font-mono">Vista Previa en Vivo Office</p>
          <p className="text-[11px] text-gray-500 mt-1 max-w-xs">
            Genera o selecciona cualquier archivo Excel (`.xlsx`), Word (`.docx`) o PDF (`.pdf`) para visualizarlo y editarlo junto al chat.
          </p>
        </div>
        {error && <p className="text-[10px] font-mono text-rose-300">{error}</p>}
      </div>
    );
  }

  const badgeTone =
    preview.kind === 'spreadsheet'
      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
      : preview.kind === 'word'
        ? 'bg-blue-500/15 border-blue-500/35 text-blue-300'
        : preview.kind === 'pdf'
          ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
          : 'bg-purple-500/15 border-purple-500/35 text-purple-300';

  return (
    <div className="p-4 bg-gradient-to-b from-[#0b0c16] to-[#06060c] border border-white/10 rounded-2xl flex flex-col flex-grow min-h-[420px] max-h-full overflow-hidden">
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          {preview.kind === 'spreadsheet' ? (
            <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <FileText className="w-4 h-4 text-cyan-400 shrink-0" />
          )}
          <span className="text-xs font-bold text-white font-mono truncate" title={preview.path}>
            {preview.fileName}
          </span>
          <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${badgeTone}`}>
            {preview.format}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Recargar vista previa"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 transition-all"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onOpenExternal(false)}
            title="Abrir en programa predeterminado"
            className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[10px] font-mono text-cyan-200 flex items-center gap-1 transition-all"
          >
            <ExternalLink className="w-3 h-3" /> Abrir
          </button>
          <button
            type="button"
            onClick={() => onOpenExternal(true)}
            title="Abrir carpeta contenedora"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 transition-all"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-2 px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-[10px] font-mono text-rose-300">
          {error}
        </div>
      )}

      {/* Contenido según tipo */}
      {preview.kind === 'spreadsheet' && (
        <div className="flex flex-col flex-grow min-h-0 mt-3 gap-2">
          {/* Pestañas de hojas */}
          {preview.sheetNames && preview.sheetNames.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {preview.sheetNames.map((sName) => {
                const active = sName === preview.activeSheet;
                return (
                  <button
                    key={sName}
                    type="button"
                    onClick={() => onSelectSheet(sName)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-mono border shrink-0 transition-all ${
                      active
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-bold'
                        : 'bg-white/[0.03] border-white/10 text-gray-400 hover:text-white'
                    }`}
                  >
                    {sName}
                  </button>
                );
              })}
            </div>
          )}

          {/* Barra de edición directa de celda */}
          {preview.editableCells && (
            <div className="flex items-center gap-2 p-2 rounded-xl bg-black/40 border border-white/10">
              <span className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-bold text-emerald-300 min-w-[44px] text-center">
                {selectedCellRef || 'Celda'}
              </span>
              <input
                type="text"
                disabled={!selectedCellRef || savingCell}
                value={cellDraftValue}
                onChange={(e) => setCellDraftValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCommitCell();
                  }
                }}
                placeholder={
                  selectedCellRef
                    ? 'Valor o fórmula (=SUM(B2:B8))...'
                    : 'Haz clic en una celda abajo para editarla en vivo'
                }
                className="flex-grow bg-transparent text-[11px] font-mono text-white outline-none placeholder-gray-500"
              />
              <button
                type="button"
                disabled={!selectedCellRef || savingCell}
                onClick={() => void handleCommitCell()}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-500/35 text-[10px] font-mono font-bold text-emerald-200 flex items-center gap-1 disabled:opacity-40"
              >
                <Check className="w-3 h-3" /> {savingCell ? '...' : 'Aplicar'}
              </button>
            </div>
          )}

          {/* Tabla Excel */}
          <div className="flex-grow min-h-[220px] max-h-[340px] overflow-auto rounded-xl border border-white/10 bg-[#05050a]">
            <table className="w-full border-collapse text-[10.5px] font-mono">
              <thead className="sticky top-0 bg-[#111322] z-10">
                <tr>
                  <th className="w-9 px-2 py-1.5 border-b border-r border-white/10 text-gray-500 text-center">#</th>
                  {(preview.colLetters || []).map((letter) => (
                    <th
                      key={letter}
                      className="px-2.5 py-1.5 border-b border-r border-white/10 text-gray-300 text-left font-bold min-w-[82px]"
                    >
                      {letter}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(preview.rows || []).map((row) => (
                  <tr key={row.rowNumber} className="hover:bg-white/[0.03]">
                    <td className="px-2 py-1 border-b border-r border-white/10 text-gray-500 text-center bg-[#0b0c16]">
                      {row.rowNumber}
                    </td>
                    {row.cells.map((cell) => {
                      const selected = cell.ref === selectedCellRef;
                      return (
                        <td
                          key={cell.ref}
                          onClick={() => handlePickCell(cell)}
                          title={cell.formula ? `${cell.ref} · Fórmula: ${cell.formula}` : cell.ref}
                          className={`px-2.5 py-1 border-b border-r border-white/5 cursor-pointer truncate max-w-[180px] ${
                            selected
                              ? 'bg-emerald-500/20 ring-1 ring-inset ring-emerald-400 text-white font-semibold'
                              : 'text-gray-200'
                          } ${cell.isNumeric ? 'text-right tabular-nums' : 'text-left'}`}
                        >
                          {cell.isFormula && <span className="text-cyan-400 mr-1 text-[9px]">fx</span>}
                          {cell.displayValue}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.truncated && (
            <p className="text-[9.5px] font-mono text-gray-500">
              Mostrando las primeras 120 filas de {preview.totalRows}.
            </p>
          )}
        </div>
      )}

      {preview.kind === 'word' && (
        <div className="flex flex-col flex-grow min-h-0 mt-3 gap-2">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-gray-400">Documento Word maquetado</span>
            <button
              type="button"
              onClick={() => setWordRawMode((v) => !v)}
              className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
            >
              {wordRawMode ? 'Vista Maquetada' : 'Ver Texto'}
            </button>
          </div>
          <div className="flex-grow min-h-[240px] max-h-[360px] overflow-y-auto rounded-xl border border-white/10 bg-[#0d0f1a] p-4">
            {wordRawMode || !preview.sanitizedHtml ? (
              <pre className="text-[11px] font-mono text-gray-200 whitespace-pre-wrap leading-relaxed">
                {preview.plainText || 'Documento vacío.'}
              </pre>
            ) : (
              <div
                className="prose prose-invert prose-sm max-w-none text-gray-200 text-xs leading-relaxed [&_h1]:text-base [&_h1]:font-bold [&_h1]:text-white [&_h1]:mb-2 [&_h2]:text-sm [&_h2]:font-bold [&_h2]:text-cyan-300 [&_h2]:mt-3 [&_h2]:mb-1.5 [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-white/20 [&_th]:bg-white/10 [&_th]:px-2 [&_th]:py-1 [&_td]:border [&_td]:border-white/10 [&_td]:px-2 [&_td]:py-1 [&_ul]:list-disc [&_ul]:pl-5"
                dangerouslySetInnerHTML={{ __html: preview.sanitizedHtml }}
              />
            )}
          </div>
        </div>
      )}

      {preview.kind === 'pdf' && (
        <div className="flex flex-col flex-grow min-h-0 mt-3 gap-2">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-gray-400">
              PDF nativo ({preview.pdfPageCount || 1} página{preview.pdfPageCount === 1 ? '' : 's'})
            </span>
            <button
              type="button"
              onClick={() => setPdfTextMode((v) => !v)}
              className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
            >
              {pdfTextMode ? 'Ver PDF Visual' : 'Ver Texto Extraído'}
            </button>
          </div>
          {pdfTextMode || !pdfBlobUrl ? (
            <pre className="flex-grow min-h-[240px] max-h-[360px] overflow-y-auto rounded-xl border border-white/10 bg-[#05050a] p-3.5 text-[11px] font-mono text-gray-200 whitespace-pre-wrap leading-relaxed">
              {preview.plainText || 'No se pudo extraer texto del PDF.'}
            </pre>
          ) : (
            <iframe
              title={preview.fileName}
              src={`${pdfBlobUrl}#view=FitH`}
              className="w-full flex-grow min-h-[320px] max-h-[380px] rounded-xl border border-white/10 bg-white"
            />
          )}
        </div>
      )}

      {preview.kind === 'text' && (
        <pre className="mt-3 flex-grow min-h-[240px] max-h-[360px] overflow-y-auto rounded-xl border border-white/10 bg-[#05050a] p-3.5 text-[11px] font-mono text-gray-200 whitespace-pre-wrap leading-relaxed">
          {preview.textContent || ''}
        </pre>
      )}

      {/* Barra rápida para pedir edición en vivo a Alpha */}
      <div className="mt-3 pt-3 border-t border-white/10 flex items-center gap-2">
        <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0" />
        <input
          type="text"
          value={aiEditInput}
          onChange={(e) => setAiEditInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleTriggerAiEdit();
            }
          }}
          placeholder={`Pedir a Alpha un cambio en ${preview.fileName}...`}
          className="flex-grow bg-[#05050a] border border-white/10 rounded-xl px-3 py-1.5 text-[11px] text-white placeholder-gray-500 outline-none focus:border-purple-500/50"
        />
        <button
          type="button"
          onClick={handleTriggerAiEdit}
          disabled={!aiEditInput.trim()}
          className="px-2.5 py-1.5 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/35 text-[10px] font-mono text-purple-100 flex items-center gap-1 disabled:opacity-40"
        >
          <Send className="w-3 h-3" /> Editar
        </button>
      </div>
    </div>
  );
};
