'use client';

import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle,
  Clock,
  FileText,
  Mic,
  Play,
  Plus,
  Sparkles,
  Square,
  Sun,
  Trash,
  Volume2,
  X
} from 'lucide-react';

interface MeetingsRoutinesModalProps {
  isOpen: boolean;
  initialTab?: 'meetings' | 'routines';
  onClose: () => void;
  onOpenOfficePreview: (filePath: string) => void;
  onPostAssistantCard: (markdownText: string, createdFile?: { kind: string; filePath: string; fileName: string }) => void;
  onSpeakText?: (text: string) => void;
  onCaptureVoiceSegment?: () => Promise<string>;
}

const WEEKDAY_LABELS: Array<{ id: number; label: string }> = [
  { id: 1, label: 'L' },
  { id: 2, label: 'M' },
  { id: 3, label: 'X' },
  { id: 4, label: 'J' },
  { id: 5, label: 'V' },
  { id: 6, label: 'S' },
  { id: 0, label: 'D' }
];

export const MeetingsRoutinesModal: React.FC<MeetingsRoutinesModalProps> = ({
  isOpen,
  initialTab = 'meetings',
  onClose,
  onOpenOfficePreview,
  onPostAssistantCard,
  onSpeakText,
  onCaptureVoiceSegment
}) => {
  const [tab, setTab] = useState<'meetings' | 'routines'>(initialTab);
  const [feedback, setFeedback] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  // Estado Modo Reuniones
  const [meetings, setMeetings] = useState<any[]>([]);
  const [activeMeeting, setActiveMeeting] = useState<any>(null);
  const [meetingTitleInput, setMeetingTitleInput] = useState<string>('');
  const [segmentText, setSegmentText] = useState<string>('');
  const [segmentSpeaker, setSegmentSpeaker] = useState<string>('');
  const [isDecisionMark, setIsDecisionMark] = useState<boolean>(false);
  const [quickTranscript, setQuickTranscript] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  // Estado Rutinas y Briefing Diario
  const [routine, setRoutine] = useState<any>({
    routineId: 'morning_briefing',
    title: 'Briefing de la mañana',
    enabled: false,
    timeHHmm: '08:30',
    daysOfWeek: [1, 2, 3, 4, 5],
    includeCalendar: true,
    includeGmail: true,
    includeNotion: true,
    includeReminders: true,
    speakAloud: true
  });
  const [latestBriefing, setLatestBriefing] = useState<any>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, isOpen]);

  const loadData = async () => {
    if (typeof window === 'undefined' || !window.alphaAPI) return;
    try {
      const [mRes, rRes] = await Promise.all([
        window.alphaAPI.meetingList?.() || Promise.resolve({ ok: false, meetings: [] as any[] }),
        window.alphaAPI.routineList?.() || Promise.resolve({ ok: false, routines: [] as any[], latestBriefing: null as any })
      ]);
      if (Array.isArray(mRes?.meetings)) {
        setMeetings(mRes.meetings);
        const rec = mRes.meetings.find((m: any) => m.status === 'recording') || mRes.meetings[0] || null;
        if (!activeMeeting && rec) {
          setActiveMeeting(rec);
        }
      }
      if (Array.isArray(rRes?.routines) && rRes.routines.length > 0) {
        setRoutine(rRes.routines[0]);
      }
      if (rRes?.latestBriefing) {
        setLatestBriefing(rRes.latestBriefing);
      }
    } catch {}
  };

  useEffect(() => {
    if (isOpen) {
      setFeedback('');
      void loadData();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeMeeting?.status !== 'recording') return;
    const handle = setInterval(() => {
      const started = Date.parse(activeMeeting.startedAt || '');
      if (Number.isFinite(started)) {
        setElapsedSec(Math.max(0, Math.round((Date.now() - started) / 1000)));
      }
    }, 1000);
    return () => clearInterval(handle);
  }, [isOpen, activeMeeting?.meetingId, activeMeeting?.status, activeMeeting?.startedAt]);

  if (!isOpen) return null;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleStartMeeting = async () => {
    if (!window.alphaAPI?.meetingStart || busy) return;
    setBusy(true);
    setFeedback('');
    try {
      const res = await window.alphaAPI.meetingStart({
        title: meetingTitleInput.trim() || undefined
      });
      if (res?.ok && res.session) {
        setActiveMeeting(res.session);
        setMeetings((prev) => [res.session, ...prev]);
        setMeetingTitleInput('');
        setQuickTranscript('');
      } else if (res?.error) {
        setFeedback(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddSegment = async (overrideText?: string) => {
    const text = (overrideText !== undefined ? overrideText : segmentText).trim();
    if (!text || !activeMeeting?.meetingId || !window.alphaAPI?.meetingAppendSegment) return;
    const res = await window.alphaAPI.meetingAppendSegment({
      meetingId: activeMeeting.meetingId,
      text,
      speaker: segmentSpeaker.trim() || undefined,
      isDecision: isDecisionMark
    });
    if (res?.ok && res.session) {
      setActiveMeeting(res.session);
      setSegmentText('');
      setIsDecisionMark(false);
    }
  };

  const handleDictateSegment = async () => {
    if (!onCaptureVoiceSegment) return;
    setFeedback('Escuchando frase de reunión por micrófono...');
    const captured = await onCaptureVoiceSegment();
    if (captured && captured.trim()) {
      setFeedback('');
      await handleAddSegment(captured);
    } else {
      setFeedback('No se captó voz clara para añadir a la reunión.');
    }
  };

  const handleFinalizeMeeting = async () => {
    if (!window.alphaAPI?.meetingFinalize || busy) return;
    setBusy(true);
    setFeedback('Analizando reunión y extrayendo acuerdos y tareas...');
    try {
      const res = await window.alphaAPI.meetingFinalize({
        meetingId: activeMeeting?.status === 'recording' ? activeMeeting.meetingId : undefined,
        title: meetingTitleInput.trim() || activeMeeting?.title || undefined,
        rawTranscript: quickTranscript.trim() || undefined
      });
      if (res?.ok && res.session) {
        setActiveMeeting(res.session);
        setMeetings((prev) => {
          const rest = prev.filter((m) => m.meetingId !== res.session.meetingId);
          return [res.session, ...rest];
        });
        setFeedback('Acta estructurada generada correctamente.');
      } else {
        setFeedback(res?.error || 'No se pudo procesar la reunión.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportMeetingDoc = async (format: 'word' | 'pdf') => {
    if (!activeMeeting?.meetingId || !window.alphaAPI?.meetingExportDoc || busy) return;
    setBusy(true);
    try {
      const res = await window.alphaAPI.meetingExportDoc({
        meetingId: activeMeeting.meetingId,
        format
      });
      if (res?.ok && res.path) {
        setFeedback(`Acta exportada: ${res.fileName}`);
        onPostAssistantCard(`🎙️ Acta de reunión **${activeMeeting.title}** guardada correctamente.`, {
          kind: format === 'pdf' ? 'pdf' : 'word',
          filePath: res.path,
          fileName: res.fileName || 'acta'
        });
        onOpenOfficePreview(res.path);
        void loadData();
      } else {
        setFeedback(res?.error || 'Error exportando el acta.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportNotion = async () => {
    if (!activeMeeting?.meetingId || !window.alphaAPI?.meetingExportNotion || busy) return;
    setBusy(true);
    try {
      const res = await window.alphaAPI.meetingExportNotion({ meetingId: activeMeeting.meetingId });
      setFeedback(res?.ok ? `Publicado en Notion: ${res.title}` : res?.error || 'Error en Notion');
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleFollowUps = async () => {
    if (!activeMeeting?.meetingId || !window.alphaAPI?.meetingScheduleFollowUps || busy) return;
    setBusy(true);
    try {
      const res = await window.alphaAPI.meetingScheduleFollowUps({
        meetingId: activeMeeting.meetingId,
        createCalendarEvents: true
      });
      if (res?.ok) {
        setFeedback(
          `Programados ${res.remindersCreated || 0} recordatorios y ${res.calendarEventsCreated || 0} citas en Calendar.`
        );
      } else {
        setFeedback(res?.error || 'Error agendando tareas.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRoutine = async () => {
    if (!window.alphaAPI?.routineUpsert || busy) return;
    setBusy(true);
    try {
      const res = await window.alphaAPI.routineUpsert(routine);
      if (res?.ok && res.routine) {
        setRoutine(res.routine);
        setFeedback(
          res.routine.enabled
            ? `Rutina activada a las ${res.routine.timeHHmm}.`
            : 'Configuración de rutina guardada (programación pausada).'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRunBriefingNow = async () => {
    if (!window.alphaAPI?.routineRunNow || busy) return;
    setBusy(true);
    setFeedback('Recopilando agenda, correos, Notion y recordatorios...');
    try {
      const res = await window.alphaAPI.routineRunNow({ routineId: routine.routineId });
      if (res?.ok && res.report) {
        setLatestBriefing(res.report);
        setFeedback('Briefing diario generado.');
        onPostAssistantCard(res.report.markdownSummary);
        if (routine.speakAloud && res.report.spokenScript && onSpeakText) {
          onSpeakText(res.report.spokenScript);
        }
      } else {
        setFeedback(res?.error || 'Error generando el briefing.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#0a0b15] border border-white/15 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-gradient-to-r from-purple-900/20 via-[#0a0b15] to-cyan-900/20">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-purple-400" />
            <div>
              <h2 className="text-sm font-bold font-mono text-white uppercase tracking-wider">
                Productividad Pro · Reuniones y Rutinas
              </h2>
              <p className="text-[10px] text-gray-400">
                Extrae actas listas para Word/PDF/Notion/Calendar o automatiza tu briefing matutino.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('meetings')}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-bold border transition-all ${
                tab === 'meetings'
                  ? 'bg-purple-600/25 border-purple-400/50 text-white'
                  : 'bg-white/[0.03] border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              🎙️ Modo Reuniones
            </button>
            <button
              type="button"
              onClick={() => setTab('routines')}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-bold border transition-all ${
                tab === 'routines'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-white/[0.03] border-white/10 text-gray-400 hover:text-white'
              }`}
            >
              ☀️ Briefing Diario
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {feedback && (
          <div className="mx-6 mt-3 px-3.5 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-[11px] font-mono text-cyan-200">
            {feedback}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'meetings' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Lista historial sesiones */}
              <div className="lg:col-span-4 space-y-3">
                <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <input
                    type="text"
                    value={meetingTitleInput}
                    onChange={(e) => setMeetingTitleInput(e.target.value)}
                    placeholder="Título (ej: Reunión Cliente Q1)"
                    className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50"
                  />
                  <button
                    type="button"
                    onClick={handleStartMeeting}
                    disabled={busy}
                    className="w-full px-3 py-2 rounded-xl bg-gradient-to-r from-rose-600/80 to-purple-600/80 hover:opacity-90 text-xs font-mono font-bold text-white flex items-center justify-center gap-2"
                  >
                    <Mic className="w-3.5 h-3.5" /> Iniciar Nueva Reunión
                  </button>
                </div>

                <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
                  {meetings.map((m) => {
                    const selected = activeMeeting?.meetingId === m.meetingId;
                    return (
                      <div
                        key={m.meetingId}
                        onClick={() => setActiveMeeting(m)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-2 ${
                          selected
                            ? 'bg-purple-500/15 border-purple-400/40 text-white'
                            : 'bg-white/[0.02] border-white/5 text-gray-400 hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">{m.title}</p>
                          <p className="text-[10px] font-mono text-gray-500">
                            {m.status === 'recording' ? '🔴 En curso' : '✅ Acta lista'} · {(m.startedAt || '').slice(0, 10)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void window.alphaAPI?.meetingDelete?.(m.meetingId).then(() => {
                              if (activeMeeting?.meetingId === m.meetingId) setActiveMeeting(null);
                              void loadData();
                            });
                          }}
                          className="text-gray-500 hover:text-rose-400 p-1"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {meetings.length === 0 && (
                    <p className="text-[11px] font-mono text-gray-500 p-3 text-center">
                      Inicia una grabación o pega unas notas para generar tu primer acta.
                    </p>
                  )}
                </div>
              </div>

              {/* Editor en vivo o Vista de Acta */}
              <div className="lg:col-span-8 space-y-4">
                {activeMeeting?.status === 'recording' ? (
                  <div className="p-4 rounded-2xl bg-white/[0.02] border border-rose-500/30 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                        <span className="text-xs font-bold font-mono text-white">{activeMeeting.title}</span>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs font-mono text-rose-200">
                        {formatTimer(elapsedSec)}
                      </span>
                    </div>

                    <div className="max-h-44 overflow-y-auto bg-black/40 border border-white/10 rounded-xl p-3 space-y-1.5 text-xs">
                      {(activeMeeting.segments || []).length === 0 ? (
                        <p className="text-gray-500 font-mono text-[11px]">
                          Añade intervenciones habladas con el micrófono o escríbelas abajo conforme avanza la reunión.
                        </p>
                      ) : (
                        activeMeeting.segments.map((seg: any) => (
                          <div key={seg.id} className="text-gray-200">
                            {seg.isDecision && <span className="text-amber-300 mr-1">📌</span>}
                            {seg.speaker && <span className="text-purple-300 font-mono mr-1.5">[{seg.speaker}]</span>}
                            <span>{seg.text}</span>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={segmentSpeaker}
                        onChange={(e) => setSegmentSpeaker(e.target.value)}
                        placeholder="Persona (opcional)"
                        className="w-36 bg-black/50 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                      <input
                        type="text"
                        value={segmentText}
                        onChange={(e) => setSegmentText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAddSegment();
                          }
                        }}
                        placeholder="Anota o dicta un punto de la reunión..."
                        className="flex-1 bg-black/50 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none"
                      />
                      <label className="flex items-center gap-1.5 text-[10px] font-mono text-amber-200 px-2">
                        <input
                          type="checkbox"
                          checked={isDecisionMark}
                          onChange={(e) => setIsDecisionMark(e.target.checked)}
                        />
                        📌 Acuerdo
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleAddSegment()}
                        className="px-3 py-1.5 rounded-xl bg-purple-600/25 border border-purple-500/35 text-xs font-mono text-white flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Añadir
                      </button>
                      {onCaptureVoiceSegment && (
                        <button
                          type="button"
                          onClick={handleDictateSegment}
                          className="px-3 py-1.5 rounded-xl bg-cyan-500/20 border border-cyan-500/35 text-xs font-mono text-cyan-200 flex items-center gap-1"
                        >
                          <Mic className="w-3.5 h-3.5" /> Dictar
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleFinalizeMeeting}
                      disabled={busy}
                      className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 text-xs font-mono font-bold text-white flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5" /> Finalizar y Extraer Acta Estructurada
                    </button>
                  </div>
                ) : activeMeeting?.status === 'ready' ? (
                  <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">{activeMeeting.title}</h3>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleExportMeetingDoc('word')}
                          disabled={busy}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/35 text-[10px] font-mono text-blue-200 flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" /> Word + Vista Previa
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportMeetingDoc('pdf')}
                          disabled={busy}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-[10px] font-mono text-rose-200 flex items-center gap-1"
                        >
                          <FileText className="w-3 h-3" /> PDF + Vista Previa
                        </button>
                        <button
                          type="button"
                          onClick={handleExportNotion}
                          disabled={busy}
                          className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-mono text-gray-200"
                        >
                          Notion
                        </button>
                        <button
                          type="button"
                          onClick={handleScheduleFollowUps}
                          disabled={busy}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-[10px] font-mono text-emerald-200 flex items-center gap-1"
                        >
                          <Calendar className="w-3 h-3" /> Agendar Tareas
                        </button>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-black/40 border border-white/10 text-xs text-gray-200 leading-relaxed">
                      <p className="text-[10px] font-mono uppercase text-purple-300 mb-1">Resumen Ejecutivo</p>
                      {activeMeeting.executiveSummary}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl bg-black/40 border border-white/10">
                        <p className="text-[10px] font-mono uppercase text-emerald-300 mb-1.5">
                          Acuerdos ({(activeMeeting.decisions || []).length})
                        </p>
                        <ul className="space-y-1 text-xs text-gray-300 list-disc pl-4">
                          {(activeMeeting.decisions || []).map((d: string, i: number) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="p-3 rounded-xl bg-black/40 border border-white/10">
                        <p className="text-[10px] font-mono uppercase text-cyan-300 mb-1.5">
                          Tareas y Plazos ({(activeMeeting.actionItems || []).length})
                        </p>
                        <ul className="space-y-1.5 text-xs text-gray-300">
                          {(activeMeeting.actionItems || []).map((it: any, i: number) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <CheckCircle className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                              <span>
                                {it.task}
                                {it.owner ? ` · ${it.owner}` : ''}
                                {it.deadline ? ` (${it.deadline})` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Procesado rápido pegando transcripción / notas de golpe */}
                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/10 space-y-2.5">
                  <p className="text-xs font-bold font-mono text-white">
                    ¿Ya tienes notas o transcripción pegada? Extrae el acta al instante:
                  </p>
                  <textarea
                    rows={4}
                    value={quickTranscript}
                    onChange={(e) => setQuickTranscript(e.target.value)}
                    placeholder="Pega aquí las notas o transcripción de una reunión o clase..."
                    className="w-full bg-black/50 border border-white/10 rounded-xl p-3 text-xs text-white outline-none focus:border-purple-500/50"
                  />
                  <button
                    type="button"
                    disabled={busy || !quickTranscript.trim()}
                    onClick={handleFinalizeMeeting}
                    className="px-4 py-2 rounded-xl bg-purple-600/30 hover:bg-purple-600/45 border border-purple-500/40 text-xs font-mono font-bold text-white disabled:opacity-40"
                  >
                    Procesar Transcripción Ahora
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'routines' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 p-4 rounded-2xl bg-white/[0.02] border border-white/10 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sun className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-bold font-mono text-white">Briefing Automático Diario</span>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-mono text-gray-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(routine.enabled)}
                      onChange={(e) => setRoutine((r: any) => ({ ...r, enabled: e.target.checked }))}
                    />
                    {routine.enabled ? 'Activo' : 'Pausado'}
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <label className="text-xs text-gray-300 font-mono">Hora diaria:</label>
                  <input
                    type="time"
                    value={routine.timeHHmm || '08:30'}
                    onChange={(e) => setRoutine((r: any) => ({ ...r, timeHHmm: e.target.value }))}
                    className="bg-black/50 border border-white/15 rounded-lg px-2.5 py-1 text-xs font-mono text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase text-gray-400">Días activos</p>
                  <div className="flex gap-1.5 flex-wrap">
                    {WEEKDAY_LABELS.map((d) => {
                      const active = (routine.daysOfWeek || []).includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setRoutine((prev: any) => {
                              const cur: number[] = prev.daysOfWeek || [];
                              return {
                                ...prev,
                                daysOfWeek: active ? cur.filter((x) => x !== d.id) : [...cur, d.id]
                              };
                            })
                          }
                          className={`w-8 h-8 rounded-lg text-xs font-mono font-bold border ${
                            active
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : 'bg-white/[0.03] border-white/10 text-gray-500'
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 text-xs text-gray-200">
                  {[
                    ['includeCalendar', '📅 Google Calendar (citas de hoy)'],
                    ['includeGmail', '✉️ Gmail (correos recientes/sin leer)'],
                    ['includeNotion', '📝 Notion (páginas y tareas recientes)'],
                    ['includeReminders', '⏰ Recordatorios locales pendientes'],
                    ['speakAloud', '🔊 Leer resumen de 30 s en voz alta']
                  ].map(([field, label]) => (
                    <label key={field} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(routine[field])}
                        onChange={(e) => setRoutine((r: any) => ({ ...r, [field]: e.target.checked }))}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleSaveRoutine}
                    disabled={busy}
                    className="flex-1 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-mono font-bold text-white"
                  >
                    Guardar Rutina
                  </button>
                  <button
                    type="button"
                    onClick={handleRunBriefingNow}
                    disabled={busy}
                    className="flex-1 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-purple-600 text-xs font-mono font-bold text-white flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" /> Ejecutar Ahora
                  </button>
                </div>
              </div>

              <div className="lg:col-span-7 p-4 rounded-2xl bg-black/40 border border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold font-mono text-amber-300">Último Briefing Generado</span>
                  {latestBriefing?.spokenScript && onSpeakText && (
                    <button
                      type="button"
                      onClick={() => onSpeakText(latestBriefing.spokenScript)}
                      className="px-2.5 py-1 rounded-lg bg-purple-600/20 border border-purple-500/35 text-[10px] font-mono text-purple-200 flex items-center gap-1"
                    >
                      <Volume2 className="w-3 h-3" /> Escuchar
                    </button>
                  )}
                </div>
                {latestBriefing ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2 text-[10px] font-mono">
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                        📅 Citas: {latestBriefing.counts?.eventsCount ?? 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                        ✉️ Correos: {latestBriefing.counts?.emailsCount ?? 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                        ⏰ Recordatorios: {latestBriefing.counts?.remindersCount ?? 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                        📝 Notion: {latestBriefing.counts?.notionCount ?? 0}
                      </span>
                    </div>
                    <pre className="text-xs font-sans text-gray-200 whitespace-pre-wrap leading-relaxed bg-[#080912] p-4 rounded-xl border border-white/5 max-h-[300px] overflow-y-auto">
                      {latestBriefing.markdownSummary}
                    </pre>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 font-mono py-10 text-center">
                    Pulsa **Ejecutar Ahora** (o pídele a Alpha *"hazme el briefing de hoy"*) para ver aquí el resumen del día.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
