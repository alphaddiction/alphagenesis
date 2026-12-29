'use client';

import { useMemo, useState } from 'react';
import {
  Calculator,
  CheckSquare,
  Columns,
  Download,
  Table2,
  ArrowRight,
  ArrowLeft,
  Check
} from 'lucide-react';
import {
  type AlphaLiveWidgetSpec,
  type IWidgetCalcInput,
  evaluateSafeArithmetic,
  stripAndParseAlphaWidgets
} from '../../../shared/utils/live-widget-parser';

export {
  type AlphaLiveWidgetSpec,
  type IWidgetCalcInput,
  evaluateSafeArithmetic,
  stripAndParseAlphaWidgets
};

export default function LiveCanvasWidget({
  widget,
  onExportPrompt
}: {
  widget: AlphaLiveWidgetSpec;
  onExportPrompt?: (summaryPrompt: string) => void;
}) {
  const [calcValues, setCalcValues] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const inp of widget.inputs || []) {
      initial[inp.id] = Number(inp.value) || 0;
    }
    return initial;
  });

  const [checkItems, setCheckItems] = useState<Array<{ text: string; done: boolean }>>(() =>
    (widget.items || []).map((it) => ({ text: String(it.text || ''), done: Boolean(it.done) }))
  );

  const [tableRows, setTableRows] = useState<Array<Array<string>>>(() =>
    (widget.rows || []).map((r) => r.map((c) => String(c ?? '')))
  );

  const [kanbanCols, setKanbanCols] = useState<Record<string, string[]>>(() => {
    if (widget.columnsKanban && Object.keys(widget.columnsKanban).length > 0) {
      return widget.columnsKanban;
    }
    return { Pendiente: [], 'En curso': [], Hecho: [] };
  });

  const calcResult = useMemo(() => {
    if (widget.type !== 'calculator' || !widget.formula?.expr) return null;
    return evaluateSafeArithmetic(widget.formula.expr, calcValues);
  }, [widget, calcValues]);

  const handleExport = (format: 'Excel' | 'PDF') => {
    if (!onExportPrompt) return;
    let payloadSummary = `Título: ${widget.title}. `;
    if (widget.type === 'calculator') {
      const inputsSummary = (widget.inputs || [])
        .map((i) => `${i.label}: ${calcValues[i.id] ?? i.value}${i.unit || ''}`)
        .join(', ');
      payloadSummary += `Valores: ${inputsSummary}. Resultado (${widget.formula?.label || 'Total'}): ${calcResult?.toFixed(2) ?? ''} ${widget.formula?.unit || ''}.`;
    } else if (widget.type === 'comparison_table') {
      payloadSummary += `Columnas: ${(widget.columns || []).join(' | ')}. Filas: ${tableRows.map((r) => r.join(' | ')).join(' ; ')}.`;
    } else if (widget.type === 'checklist') {
      payloadSummary += `Checklist: ${checkItems.map((i) => `${i.done ? '[X]' : '[ ]'} ${i.text}`).join(', ')}.`;
    } else if (widget.type === 'kanban') {
      payloadSummary += `Kanban: ${Object.entries(kanbanCols).map(([k, v]) => `${k}: ${v.join(', ')}`).join(' | ')}.`;
    }
    onExportPrompt(`Exporta este Lienzo a un archivo ${format} profesional en mi workspace: ${payloadSummary}`);
  };

  return (
    <div className="mt-3 rounded-2xl border border-cyan-500/30 bg-[#060813]/95 p-4 space-y-3 shadow-[0_0_24px_rgba(34,211,238,0.08)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2">
          {widget.type === 'calculator' && <Calculator className="w-4 h-4 text-cyan-300" />}
          {widget.type === 'comparison_table' && <Table2 className="w-4 h-4 text-purple-300" />}
          {widget.type === 'checklist' && <CheckSquare className="w-4 h-4 text-emerald-300" />}
          {widget.type === 'kanban' && <Columns className="w-4 h-4 text-amber-300" />}
          <span className="text-xs font-bold text-white tracking-wide">{widget.title}</span>
          <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-200">
            Lienzo Vivo
          </span>
        </div>
        {onExportPrompt && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleExport('Excel')}
              className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[10px] font-mono text-emerald-200 flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              Excel
            </button>
            <button
              type="button"
              onClick={() => handleExport('PDF')}
              className="px-2 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-[10px] font-mono text-purple-200 flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              PDF
            </button>
          </div>
        )}
      </div>

      {widget.type === 'calculator' && (
        <div className="space-y-3">
          {(widget.inputs || []).map((inp) => {
            const val = calcValues[inp.id] ?? inp.value;
            const min = inp.min ?? 0;
            const max = inp.max ?? Math.max(100, (inp.value || 100) * 3);
            const step = inp.step ?? 1;
            return (
              <div key={inp.id} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-gray-300">{inp.label}</span>
                  <span className="font-mono font-bold text-cyan-200">
                    {val} {inp.unit || ''}
                  </span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={val}
                  onChange={(e) =>
                    setCalcValues((prev) => ({ ...prev, [inp.id]: Number(e.target.value) }))
                  }
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </div>
            );
          })}
          {calcResult !== null && (
            <div className="p-3 rounded-xl bg-gradient-to-r from-cyan-500/15 to-purple-500/15 border border-cyan-400/30 flex items-center justify-between">
              <span className="text-xs text-gray-200 font-semibold">
                {widget.formula?.label || 'Resultado estimado'}
              </span>
              <span className="text-base font-mono font-bold text-white">
                {calcResult.toLocaleString('es-ES', { maximumFractionDigits: 2 })}{' '}
                {widget.formula?.unit || ''}
              </span>
            </div>
          )}
        </div>
      )}

      {widget.type === 'comparison_table' && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-white/15 text-left text-cyan-200">
                {(widget.columns || []).map((col, idx) => (
                  <th key={idx} className="py-1.5 px-2 font-mono font-bold">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-white/5 hover:bg-white/[0.02]">
                  {row.map((cellVal, cIdx) => (
                    <td key={cIdx} className="py-1 px-1">
                      <input
                        value={cellVal}
                        onChange={(e) => {
                          const v = e.target.value;
                          setTableRows((prev) =>
                            prev.map((r, ri) =>
                              ri === rIdx ? r.map((c, ci) => (ci === cIdx ? v : c)) : r
                            )
                          );
                        }}
                        className="w-full bg-black/35 border border-white/10 rounded px-2 py-1 text-gray-200 text-[11px] focus:outline-none focus:border-cyan-400/50"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {widget.type === 'checklist' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono text-gray-400">
            <span>
              Completado: {checkItems.filter((i) => i.done).length} / {checkItems.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {checkItems.map((it, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() =>
                  setCheckItems((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, done: !item.done } : item))
                  )
                }
                className={`w-full text-left px-3 py-2 rounded-xl border text-[11px] flex items-center gap-2 transition-all ${
                  it.done
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200 line-through'
                    : 'bg-black/30 border-white/10 text-gray-200 hover:border-white/25'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded flex items-center justify-center border ${
                    it.done ? 'bg-emerald-500 border-emerald-400 text-black' : 'border-white/30'
                  }`}
                >
                  {it.done && <Check className="w-3 h-3" />}
                </span>
                <span>{it.text}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {widget.type === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {Object.keys(kanbanCols).map((colName, colIdx, allColNames) => (
            <div key={colName} className="p-2.5 rounded-xl bg-black/35 border border-white/10 space-y-2">
              <div className="text-[10px] font-mono font-bold uppercase text-amber-200 flex justify-between">
                <span>{colName}</span>
                <span>{kanbanCols[colName]?.length || 0}</span>
              </div>
              <div className="space-y-1.5">
                {(kanbanCols[colName] || []).map((card, cardIdx) => (
                  <div
                    key={`${card}_${cardIdx}`}
                    className="p-2 rounded-lg bg-[#0d1022] border border-white/10 text-[11px] text-gray-200 space-y-1.5"
                  >
                    <div>{card}</div>
                    <div className="flex justify-end gap-1">
                      {colIdx > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetCol = allColNames[colIdx - 1];
                            setKanbanCols((prev) => ({
                              ...prev,
                              [colName]: prev[colName].filter((_, i) => i !== cardIdx),
                              [targetCol]: [...(prev[targetCol] || []), card]
                            }));
                          }}
                          className="p-1 rounded bg-white/5 hover:bg-white/15 text-gray-300"
                          title={`Mover a ${allColNames[colIdx - 1]}`}
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                      )}
                      {colIdx < allColNames.length - 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetCol = allColNames[colIdx + 1];
                            setKanbanCols((prev) => ({
                              ...prev,
                              [colName]: prev[colName].filter((_, i) => i !== cardIdx),
                              [targetCol]: [...(prev[targetCol] || []), card]
                            }));
                          }}
                          className="p-1 rounded bg-white/5 hover:bg-white/15 text-cyan-300"
                          title={`Mover a ${allColNames[colIdx + 1]}`}
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
