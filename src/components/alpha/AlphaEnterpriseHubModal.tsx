'use client';

import { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  Clock,
  Cpu,
  History,
  Lock,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';

export interface AlphaEnterpriseHubModalProps {
  isOpen: boolean;
  initialTab?: 'academy' | 'timemachine' | 'missions' | 'skills' | 'shields' | 'continuity';
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export default function AlphaEnterpriseHubModal({
  isOpen,
  initialTab = 'academy',
  onClose,
  onNotify
}: AlphaEnterpriseHubModalProps) {
  const [tab, setTab] = useState<'academy' | 'timemachine' | 'missions' | 'skills' | 'shields' | 'continuity'>(initialTab);

  // Academy State
  const [courses, setCourses] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleContent, setNewRuleContent] = useState('');
  const [importCourseTitle, setImportCourseTitle] = useState('Manual Interno');
  const [importRawText, setImportRawText] = useState('');
  const [styleSamplesText, setStyleSamplesText] = useState('');
  const [styleSummary, setStyleSummary] = useState('');
  const [roleplayDraft, setRoleplayDraft] = useState('');
  const [roleplayResult, setRoleplayResult] = useState<any>(null);

  // Time Machine State
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [selectedDiff, setSelectedDiff] = useState<any>(null);
  const [tmFeedback, setTmFeedback] = useState('');

  // Missions & Skills State
  const [missions, setMissions] = useState<any[]>([]);
  const [newMissionTitle, setNewMissionTitle] = useState('');
  const [newMissionPrompt, setNewMissionPrompt] = useState('');
  const [newMissionTime, setNewMissionTime] = useState('09:00');
  const [skills, setSkills] = useState<any[]>([]);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillTrigger, setNewSkillTrigger] = useState('');
  const [newSkillSteps, setNewSkillSteps] = useState('');

  // Shields & Radar State
  const [shieldMode, setShieldMode] = useState<'iban_phishing' | 'contract_diff' | 'legal_fine_print' | 'monthly_gaps' | 'subscriptions_anomalies'>('iban_phishing');
  const [shieldInputA, setShieldInputA] = useState('');
  const [shieldInputB, setShieldInputB] = useState('');
  const [shieldSender, setShieldSender] = useState('');
  const [shieldOutput, setShieldOutput] = useState<any>(null);

  // Tanda 6: Bienestar Anti-Burnout + Bóveda de Continuidad CIFRADA
  const [burnoutAudit, setBurnoutAudit] = useState<any>(null);
  const [burnoutLoading, setBurnoutLoading] = useState(false);
  const [vaultMeta, setVaultMeta] = useState<any>(null);
  const [vaultPhrase, setVaultPhrase] = useState('');
  const [vaultOwner, setVaultOwner] = useState('');
  const [vaultContact, setVaultContact] = useState('');
  const [vaultContactChannel, setVaultContactChannel] = useState('');
  const [vaultInstructions, setVaultInstructions] = useState('');
  const [vaultAccountsText, setVaultAccountsText] = useState('');
  const [vaultObligationsText, setVaultObligationsText] = useState('');
  const [vaultUnlockedData, setVaultUnlockedData] = useState<any>(null);
  const [vaultFeedback, setVaultFeedback] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadAll = async () => {
    try {
      const [acRes, tmRes, miRes, skRes, cvRes] = await Promise.all([
        window.alphaAPI?.academyList?.(),
        window.alphaAPI?.timeMachineList?.({ limit: 30 }),
        window.alphaAPI?.missionsList?.(),
        window.alphaAPI?.customSkillsList?.(),
        window.alphaAPI?.continuityVaultMeta?.()
      ]);
      if (acRes?.ok) {
        setCourses(acRes.courses || []);
        setRules(acRes.rules || []);
      }
      if (tmRes?.ok) setSnapshots(tmRes.snapshots || []);
      if (miRes?.ok) setMissions(miRes.missions || []);
      if (skRes?.ok) setSkills(skRes.skills || []);
      if (cvRes?.ok) setVaultMeta(cvRes.meta || null);
    } catch {}
  };

  useEffect(() => {
    if (isOpen) void loadAll();
  }, [isOpen]);

  if (!isOpen) return null;

  const pendingRules = rules.filter((r) => r.status === 'pending');
  const approvedRules = rules.filter((r) => r.status === 'approved');

  const handleReviewRule = async (ruleId: string, decision: 'approve' | 'reject') => {
    const res = await window.alphaAPI?.academyReviewRule?.({ ruleId, decision });
    if (res?.ok) {
      await loadAll();
      onNotify?.(decision === 'approve' ? 'Regla aprobada y activada en Alpha.' : 'Regla descartada.');
    }
  };

  const handleAddRule = async () => {
    if (!newRuleTitle.trim() || !newRuleContent.trim()) return;
    const res = await window.alphaAPI?.academyAddRule?.({
      title: newRuleTitle.trim(),
      content: newRuleContent.trim(),
      status: 'approved',
      sourceType: 'manual'
    });
    if (res?.ok) {
      setNewRuleTitle('');
      setNewRuleContent('');
      await loadAll();
    }
  };

  const handleImportText = async () => {
    if (!importRawText.trim()) return;
    const res = await window.alphaAPI?.academyImportText?.({
      courseTitle: importCourseTitle.trim() || 'Base de Conocimiento',
      rawText: importRawText,
      autoApprove: true
    });
    if (res?.ok) {
      setImportRawText('');
      await loadAll();
      onNotify?.(`Importadas ${res.importedRules?.length || 0} lecciones a Academy.`);
    }
  };

  const handleCloneStyle = async () => {
    const samples = styleSamplesText
      .split(/\n---+\n|\r?\n\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    if (samples.length === 0) return;
    const res = await window.alphaAPI?.userModelCloneStyle?.({ samples });
    if (res?.ok && res.profile?.styleClone) {
      setStyleSummary(res.profile.styleClone.summaryText);
      onNotify?.('Estilo personal aprendido para tus borradores y mensajes.');
    }
  };

  const handleRoleplayEval = async () => {
    if (!roleplayDraft.trim()) return;
    const res = await window.alphaAPI?.academyRoleplayEval?.({
      scenario: 'Simulación cliente',
      responseDraft: roleplayDraft
    });
    if (res?.ok) setRoleplayResult(res);
  };

  const handleDiffSnapshot = async (snapshotId: string) => {
    const res = await window.alphaAPI?.timeMachineDiff?.({ snapshotId });
    if (res?.ok) setSelectedDiff(res.diff);
  };

  const handleUndoSnapshot = async (snapshotId: string) => {
    const res = await window.alphaAPI?.timeMachineUndo?.({ snapshotId });
    if (res?.ok) {
      setTmFeedback(res.message || 'Archivo restaurado.');
      setSelectedDiff(null);
      await loadAll();
      onNotify?.(res.message || 'Cambio revertido.');
    } else if (res?.error) {
      setTmFeedback(res.error);
    }
  };

  const handleCreateMission = async () => {
    if (!newMissionTitle.trim() || !newMissionPrompt.trim()) return;
    const res = await window.alphaAPI?.missionsUpsert?.({
      title: newMissionTitle.trim(),
      prompt: newMissionPrompt.trim(),
      scheduleType: 'daily',
      timeHHmm: newMissionTime || '09:00',
      enabled: true
    });
    if (res?.ok) {
      setNewMissionTitle('');
      setNewMissionPrompt('');
      await loadAll();
    }
  };

  const handleCreateSkill = async () => {
    if (!newSkillName.trim() || !newSkillTrigger.trim() || !newSkillSteps.trim()) return;
    const res = await window.alphaAPI?.customSkillsUpsert?.({
      name: newSkillName.trim(),
      triggerPhrase: newSkillTrigger.trim(),
      stepsTemplate: newSkillSteps.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    });
    if (res?.ok) {
      setNewSkillName('');
      setNewSkillTrigger('');
      setNewSkillSteps('');
      await loadAll();
    }
  };

  const handleRunShield = async () => {
    setShieldOutput(null);
    if (shieldMode === 'monthly_gaps' || shieldMode === 'subscriptions_anomalies') {
      const res = await window.alphaAPI?.financialRadarScan?.({
        mode: shieldMode,
        rawText: shieldInputA
      });
      if (res?.ok) setShieldOutput(res.result);
      return;
    }
    const res = await window.alphaAPI?.shieldAnalyze?.({
      kind: shieldMode,
      payload:
        shieldMode === 'contract_diff'
          ? { textA: shieldInputA, textB: shieldInputB }
          : { text: shieldInputA, senderEmail: shieldSender }
    });
    if (res?.ok) setShieldOutput(res.result);
  };

  return (
    <div className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[88vh] rounded-2xl border border-purple-500/30 bg-[#090b16] text-gray-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Cabecera */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-[#060711]">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-cyan-300" />
            <div>
              <h2 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
                Alpha Academy y Centro Autónomo
              </h2>
              <p className="text-[11px] text-gray-400">
                Enseña reglas revisadas, deshaz cambios de archivos, programa misiones y activa escudos de seguridad.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="px-6 py-2.5 border-b border-white/10 flex flex-wrap gap-2 bg-[#070813]">
          {[
            { id: 'academy', label: `Academy (${pendingRules.length} pend.)`, icon: BookOpen },
            { id: 'timemachine', label: `Máquina del Tiempo (${snapshots.length})`, icon: History },
            { id: 'missions', label: `Misiones Vivas (${missions.filter((m) => m.enabled).length})`, icon: Clock },
            { id: 'skills', label: `Auto-Skills (${skills.length})`, icon: Cpu },
            { id: 'shields', label: 'Escudos y Radar', icon: ShieldCheck },
            { id: 'continuity', label: 'Continuidad y Salud', icon: Activity }
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as any)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all ${
                  active
                    ? 'bg-purple-600/30 border border-purple-400/50 text-white'
                    : 'bg-white/[0.03] border border-white/10 text-gray-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Contenido */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {tab === 'academy' && (
            <div className="space-y-5">
              {/* Bandeja pendiente humana */}
              <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.04] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-200 uppercase font-mono text-[11px]">
                    Bandeja de Revisión ({pendingRules.length}) — Nada entra en vigor sin tu OK
                  </span>
                </div>
                {pendingRules.length === 0 ? (
                  <p className="text-gray-400 text-[11px]">No hay reglas pendientes de aprobar.</p>
                ) : (
                  <div className="space-y-2">
                    {pendingRules.map((r) => (
                      <div
                        key={r.ruleId}
                        className="p-3 rounded-xl bg-black/40 border border-white/10 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-white">{r.title}</div>
                          <div className="text-gray-300 mt-0.5">{r.content}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleReviewRule(r.ruleId, 'approve')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-400/40 text-emerald-200 font-bold flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" /> Aprobar
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewRule(r.ruleId, 'reject')}
                            className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 border border-rose-400/30 text-rose-200 font-bold"
                          >
                            Rechazar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Alta rápida + Importación + Clonador + Roleplay */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <div className="font-bold text-white font-mono">Añadir Regla Aprobada Directa</div>
                  <input
                    value={newRuleTitle}
                    onChange={(e) => setNewRuleTitle(e.target.value)}
                    placeholder="Título (ej: Margen mínimo presupuestos)"
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <textarea
                    value={newRuleContent}
                    onChange={(e) => setNewRuleContent(e.target.value)}
                    placeholder="Contenido exacto de la regla para Alpha..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddRule()}
                    className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Guardar y Activar Regla
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <div className="font-bold text-cyan-200 font-mono">Clonador de Estilo Propio</div>
                  <textarea
                    value={styleSamplesText}
                    onChange={(e) => setStyleSamplesText(e.target.value)}
                    placeholder="Pega 1 o 2 emails/mensajes tuyos reales (separados por línea en blanco) para imitar tu saludo, cierre y tono..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCloneStyle()}
                    className="px-3 py-1.5 rounded-lg bg-cyan-600/30 hover:bg-cyan-600/50 border border-cyan-400/40 text-cyan-100 font-bold"
                  >
                    Analizar y Clonar Mi Estilo
                  </button>
                  {styleSummary && <p className="text-[11px] text-emerald-300">{styleSummary}</p>}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <div className="font-bold text-white font-mono">Importar Curso o Manual</div>
                  <input
                    value={importCourseTitle}
                    onChange={(e) => setImportCourseTitle(e.target.value)}
                    placeholder="Nombre del curso"
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <textarea
                    value={importRawText}
                    onChange={(e) => setImportRawText(e.target.value)}
                    placeholder="Pega apuntes o normas por párrafos..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleImportText()}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold"
                  >
                    Importar Lecciones ({courses.length} cursos)
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <div className="font-bold text-purple-200 font-mono">Simulador / Roleplay contra Reglas</div>
                  <textarea
                    value={roleplayDraft}
                    onChange={(e) => setRoleplayDraft(e.target.value)}
                    placeholder="Escribe una respuesta simulada a un cliente para evaluar cumplimiento..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleRoleplayEval()}
                    className="px-3 py-1.5 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-white font-bold"
                  >
                    Evaluar Respuesta
                  </button>
                  {roleplayResult && (
                    <div className="text-[11px] text-gray-300">
                      Cumplimiento: <strong className="text-emerald-300">{roleplayResult.scorePct}%</strong> ({roleplayResult.matchedRules?.length}/{roleplayResult.checkedApprovedRulesCount} reglas)
                    </div>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2">
                <div className="font-bold text-emerald-300 font-mono">Reglas Activas en Alpha ({approvedRules.length})</div>
                {approvedRules.slice(0, 12).map((r) => (
                  <div key={r.ruleId} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-black/30 border border-white/5">
                    <div>
                      <span className="font-bold text-white">{r.title}: </span>
                      <span className="text-gray-300">{r.content}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.alphaAPI?.academyDeleteRule?.(r.ruleId).then(() => loadAll())}
                      className="text-rose-400 hover:text-rose-300 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'timemachine' && (
            <div className="space-y-4">
              {tmFeedback && (
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
                  {tmFeedback}
                </div>
              )}
              <div className="space-y-2">
                {snapshots.length === 0 ? (
                  <p className="text-gray-400">Aún no hay puntos de restauración guardados. Cada Excel, Word, PDF o archivo modificado por Alpha crea una copia previa automática.</p>
                ) : (
                  snapshots.map((s) => (
                    <div key={s.snapshotId} className="p-3 rounded-xl bg-white/[0.02] border border-white/10 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-white">{s.fileName}</div>
                        <div className="text-[11px] text-gray-400">{s.summary} · {new Date(s.createdAt).toLocaleString('es-ES')}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDiffSnapshot(s.snapshotId)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-200 font-mono text-[10px]"
                        >
                          Ver cambios
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleUndoSnapshot(s.snapshotId)}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold flex items-center gap-1 text-[10px]"
                        >
                          <RotateCcw className="w-3 h-3" /> Deshacer
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {selectedDiff && (
                <div className="p-4 rounded-xl bg-black/50 border border-cyan-500/30 space-y-2">
                  <div className="font-bold text-cyan-200">Comparativa: {selectedDiff.fileName}</div>
                  <ul className="list-disc pl-4 space-y-1 text-gray-300">
                    {(selectedDiff.summaryLines || []).map((line: string, i: number) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                  {selectedDiff.textDiffPreview && (
                    <pre className="p-2.5 rounded bg-black/60 text-[10px] text-gray-300 overflow-x-auto">{selectedDiff.textDiffPreview}</pre>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'missions' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                <div className="font-bold text-white font-mono">Nueva Misión Programada Autónoma</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <input
                    value={newMissionTitle}
                    onChange={(e) => setNewMissionTitle(e.target.value)}
                    placeholder="Título (ej: Radar facturas lunes)"
                    className="md:col-span-2 px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <input
                    value={newMissionTime}
                    onChange={(e) => setNewMissionTime(e.target.value)}
                    placeholder="09:00"
                    className="px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white font-mono"
                  />
                </div>
                <textarea
                  value={newMissionPrompt}
                  onChange={(e) => setNewMissionPrompt(e.target.value)}
                  placeholder="Instrucción (ej: Revisa mis huecos mensuales y avísame si falta la factura de alquiler)"
                  rows={2}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateMission()}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Programar Misión
                </button>
              </div>
              <div className="space-y-2">
                {missions.map((m) => (
                  <div key={m.missionId} className="p-3 rounded-xl bg-black/30 border border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-white">{m.title} · <span className="text-cyan-300 font-mono">{m.timeHHmm}</span></div>
                      <div className="text-gray-400 text-[11px]">{m.prompt}</div>
                      {m.lastSummary && <div className="text-emerald-300 text-[10px] mt-1">Último resultado: {m.lastSummary}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => window.alphaAPI?.missionsUpsert?.({ ...m, enabled: !m.enabled }).then(() => loadAll())}
                        className={`px-2.5 py-1 rounded-lg border text-[10px] font-bold ${
                          m.enabled ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200' : 'bg-white/5 border-white/15 text-gray-400'
                        }`}
                      >
                        {m.enabled ? 'ON' : 'OFF'}
                      </button>
                      <button
                        type="button"
                        onClick={() => window.alphaAPI?.missionsRunNow?.(m.missionId).then(() => loadAll())}
                        className="px-2.5 py-1 rounded-lg bg-cyan-600/30 border border-cyan-400/40 text-cyan-100 text-[10px] font-bold flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Probar
                      </button>
                      <button
                        type="button"
                        onClick={() => window.alphaAPI?.missionsDelete?.(m.missionId).then(() => loadAll())}
                        className="p-1 text-rose-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'skills' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-2.5">
                <div className="font-bold text-white font-mono">Crear Auto-Skill en 1 Clic</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input
                    value={newSkillName}
                    onChange={(e) => setNewSkillName(e.target.value)}
                    placeholder="Nombre Skill (ej: Cierre de Viernes)"
                    className="px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                  <input
                    value={newSkillTrigger}
                    onChange={(e) => setNewSkillTrigger(e.target.value)}
                    placeholder="Frase activadora (ej: haz mi cierre de viernes)"
                    className="px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                  />
                </div>
                <textarea
                  value={newSkillSteps}
                  onChange={(e) => setNewSkillSteps(e.target.value)}
                  placeholder="Un paso por línea:&#10;1. Revisar facturas pendientes del mes&#10;2. Generar resumen Excel&#10;3. Preparar borrador para envío"
                  rows={3}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateSkill()}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Guardar Auto-Skill
                </button>
              </div>
              <div className="space-y-2">
                {skills.map((s) => (
                  <div key={s.skillId} className="p-3 rounded-xl bg-black/30 border border-white/10 flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-white">{s.name} <span className="text-cyan-300 font-normal">&ldquo;{s.triggerPhrase}&rdquo;</span></div>
                      <div className="text-gray-400 text-[11px] mt-1">{(s.stepsTemplate || []).join(' → ')}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => window.alphaAPI?.customSkillsDelete?.(s.skillId).then(() => loadAll())}
                      className="p-1 text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'shields' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'iban_phishing', label: 'Detector IBAN / Phishing' },
                  { id: 'contract_diff', label: 'Inspector Contratos A/B' },
                  { id: 'legal_fine_print', label: 'Letra Pequeña / Multas' },
                  { id: 'monthly_gaps', label: 'Radar Huecos del Mes' },
                  { id: 'subscriptions_anomalies', label: 'Radar Suscripciones' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setShieldMode(opt.id as any);
                      setShieldOutput(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border ${
                      shieldMode === opt.id
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-white'
                        : 'bg-white/[0.03] border-white/10 text-gray-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {shieldMode === 'iban_phishing' && (
                <input
                  value={shieldSender}
                  onChange={(e) => setShieldSender(e.target.value)}
                  placeholder="Email remitente (opcional)"
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                />
              )}
              {shieldMode !== 'monthly_gaps' && (
                <textarea
                  value={shieldInputA}
                  onChange={(e) => setShieldInputA(e.target.value)}
                  placeholder={
                    shieldMode === 'contract_diff'
                      ? 'Pega aquí el texto o borrador A (anterior)...'
                      : 'Pega aquí el correo con IBAN, multa/notificación o lista de gastos...'
                  }
                  rows={4}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                />
              )}
              {shieldMode === 'contract_diff' && (
                <textarea
                  value={shieldInputB}
                  onChange={(e) => setShieldInputB(e.target.value)}
                  placeholder="Pega aquí el texto o borrador B (recibido)..."
                  rows={4}
                  className="w-full px-3 py-2 rounded-lg bg-black/40 border border-white/10 text-white"
                />
              )}
              <button
                type="button"
                onClick={() => void handleRunShield()}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-purple-600 text-white font-bold"
              >
                Ejecutar Análisis Automático
              </button>
              {shieldOutput && (
                <pre className="p-4 rounded-xl bg-black/50 border border-white/15 text-[11px] text-emerald-200 overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(shieldOutput, null, 2)}
                </pre>
              )}
            </div>
          )}

          {tab === 'continuity' && (
            <div className="space-y-5">
              {/* Director Anti-Burnout */}
              <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-emerald-300 font-mono flex items-center gap-1.5">
                      <Activity className="w-4 h-4" />
                      Director Anti-Burnout y Ritmo de Energía (Opt-in Local)
                    </div>
                    <p className="text-[11px] text-gray-300 mt-0.5">
                      Analiza bloques seguidos en Google Calendar y recordatorios para proponer descansos reales sin tocar tu agenda sin permiso.
                      Di &ldquo;Alpha no me controles&rdquo; en cualquier momento para desactivarlo.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={burnoutLoading}
                    onClick={async () => {
                      setBurnoutLoading(true);
                      try {
                        const res = await window.alphaAPI?.wellbeingAuditBurnout?.({ forceCheck: true });
                        if (res?.ok) setBurnoutAudit(res.result);
                      } finally {
                        setBurnoutLoading(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-400/40 text-emerald-100 font-bold text-[11px]"
                  >
                    {burnoutLoading ? 'Analizando jornada...' : 'Analizar Carga de Hoy'}
                  </button>
                </div>

                {burnoutAudit && (
                  <div className="p-3.5 rounded-xl bg-black/45 border border-white/10 space-y-2">
                    <div className="flex flex-wrap gap-4 text-[11px] text-gray-200">
                      <span>Nivel: <strong className="text-emerald-300 uppercase">{burnoutAudit.overloadLevel}</strong></span>
                      <span>Citas hoy: <strong>{burnoutAudit.meetingCount}</strong></span>
                      <span>Total programado: <strong>{burnoutAudit.totalScheduledMinutes} min</strong></span>
                      <span>Racha continua máx.: <strong>{burnoutAudit.longestContinuousStreakMinutes} min</strong></span>
                    </div>
                    {Array.isArray(burnoutAudit.alerts) && burnoutAudit.alerts.length > 0 && (
                      <ul className="list-disc pl-4 space-y-1 text-amber-200">
                        {burnoutAudit.alerts.map((al: string, idx: number) => (
                          <li key={idx}>{al}</li>
                        ))}
                      </ul>
                    )}
                    {Array.isArray(burnoutAudit.breakProposals) && burnoutAudit.breakProposals.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-bold text-cyan-300">Descansos propuestos (solo sugerencia):</div>
                        {burnoutAudit.breakProposals.map((bp: any, idx: number) => (
                          <div key={idx} className="p-2 rounded-lg bg-white/[0.03] border border-white/10 text-[11px] text-gray-200">
                            <span className="font-bold text-white">{bp.title}</span> ({bp.durationMinutes} min) — {bp.reason}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Bóveda de Continuidad / Legado Digital Cifrado */}
              <div className="p-4 rounded-xl border border-purple-500/30 bg-purple-500/[0.04] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-purple-200 font-mono flex items-center gap-1.5">
                      <Lock className="w-4 h-4 text-purple-300" />
                      Bóveda de Continuidad / Legado Digital Cifrado (AES-256-GCM)
                    </div>
                    <p className="text-[11px] text-gray-300 mt-0.5">
                      Tu información operativa crítica se cifra localmente con scrypt + AES-256-GCM usando una frase secreta de 12 palabras.
                      Cero secretos en texto plano en disco.
                    </p>
                  </div>
                  <div className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-black/40 border border-white/10 text-cyan-200">
                    {vaultMeta?.configured
                      ? `Sellada (${vaultMeta.vaultId}) · Contacto: ${vaultMeta.trustedContactName || 'N/D'}`
                      : 'Sin bóveda sellada todavía'}
                  </div>
                </div>

                {vaultFeedback && (
                  <div className="px-3 py-2 rounded-lg bg-black/50 border border-white/15 text-[11px] text-amber-200">
                    {vaultFeedback}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-2 p-3 rounded-xl bg-black/30 border border-white/10">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">1. Sellar o Actualizar Bóveda</span>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await window.alphaAPI?.continuityVaultGeneratePhrase?.();
                          if (r?.ok && r.phrase12Words) {
                            setVaultPhrase(r.phrase12Words);
                            setVaultFeedback('Frase de 12 palabras generada. Cópiala en papel o lugar físico seguro antes de sellar.');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-[10px] font-bold text-white"
                      >
                        Generar Frase 12 Palabras
                      </button>
                    </div>
                    <input
                      value={vaultPhrase}
                      onChange={(e) => setVaultPhrase(e.target.value)}
                      placeholder="Frase secreta de 12 palabras..."
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/15 text-amber-200 font-mono text-[11px]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={vaultOwner}
                        onChange={(e) => setVaultOwner(e.target.value)}
                        placeholder="Tu nombre"
                        className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                      />
                      <input
                        value={vaultContact}
                        onChange={(e) => setVaultContact(e.target.value)}
                        placeholder="Persona de confianza"
                        className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                      />
                    </div>
                    <input
                      value={vaultContactChannel}
                      onChange={(e) => setVaultContactChannel(e.target.value)}
                      placeholder="Teléfono o email de la persona de confianza"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                    />
                    <textarea
                      value={vaultAccountsText}
                      onChange={(e) => setVaultAccountsText(e.target.value)}
                      placeholder="Cuentas clave (1 por línea: Servicio | Pista/Email | Dónde recuperar)"
                      rows={2}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                    />
                    <textarea
                      value={vaultObligationsText}
                      onChange={(e) => setVaultObligationsText(e.target.value)}
                      placeholder="Obligaciones/Pagos recurrentes (1 por línea: Concepto | Proveedor | Nota)"
                      rows={2}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                    />
                    <textarea
                      value={vaultInstructions}
                      onChange={(e) => setVaultInstructions(e.target.value)}
                      placeholder="Instrucciones claras paso a paso en caso de emergencia..."
                      rows={2}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/10 text-white"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const activeAccounts = vaultAccountsText
                          .split(/\r?\n/)
                          .map((l) => l.trim())
                          .filter(Boolean)
                          .map((l) => {
                            const [service = '', identifierOrHint = '', recoveryLocation = ''] = l.split('|').map((s) => s.trim());
                            return { service, identifierOrHint, recoveryLocation };
                          });
                        const recurringObligations = vaultObligationsText
                          .split(/\r?\n/)
                          .map((l) => l.trim())
                          .filter(Boolean)
                          .map((l) => {
                            const [concept = '', provider = '', notes = ''] = l.split('|').map((s) => s.trim());
                            return { concept, provider, notes };
                          });
                        const res = await window.alphaAPI?.continuityVaultSeal?.({
                          phrase12Words: vaultPhrase,
                          ownerName: vaultOwner || 'Propietario',
                          trustedContactName: vaultContact,
                          trustedContactChannel: vaultContactChannel,
                          emergencyInstructions: vaultInstructions,
                          activeAccounts,
                          recurringObligations
                        });
                        if (res?.ok) {
                          setVaultMeta(res.meta);
                          setVaultFeedback('Bóveda cifrada y sellada con éxito. Guarda la frase en un lugar seguro.');
                          onNotify?.('Bóveda de Continuidad sellada.');
                        } else {
                          setVaultFeedback(res?.error || 'Error sellando la bóveda.');
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-gradient-to-r from-purple-600 to-cyan-600 text-white font-bold"
                    >
                      Sellar Bóveda Cifrada (AES-256-GCM)
                    </button>
                  </div>

                  <div className="space-y-2 p-3 rounded-xl bg-black/30 border border-white/10">
                    <div className="font-bold text-white">2. Abrir / Verificar con Frase de 12 Palabras</div>
                    <p className="text-[11px] text-gray-400">
                      Solo se descifra temporalmente en pantalla cuando introduces tu frase exacta.
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        setVaultUnlockedData(null);
                        const res = await window.alphaAPI?.continuityVaultUnlock?.({ phrase12Words: vaultPhrase });
                        if (res?.ok) {
                          setVaultUnlockedData(res.payload);
                          setVaultFeedback('Bóveda descifrada en memoria temporal.');
                        } else {
                          setVaultFeedback(res?.error || 'Frase incorrecta.');
                        }
                      }}
                      className="px-3 py-2 rounded-lg bg-cyan-600/30 hover:bg-cyan-600/50 border border-cyan-400/40 text-cyan-100 font-bold"
                    >
                      Descifrar con la Frase Escrita
                    </button>
                    {vaultUnlockedData && (
                      <pre className="p-3 rounded-lg bg-black/60 border border-emerald-500/30 text-[11px] text-emerald-200 max-h-64 overflow-y-auto whitespace-pre-wrap">
                        {JSON.stringify(vaultUnlockedData, null, 2)}
                      </pre>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
