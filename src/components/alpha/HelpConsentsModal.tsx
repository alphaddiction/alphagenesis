'use client';

import { useEffect, useMemo, useState } from 'react';
import { IMAGE_GENERATION_ENABLED } from '@/shared/plans-config';
import {
  HelpCircle,
  X,
  ChevronDown,
  ChevronRight,
  Mic,
  Shield,
  Sparkles,
  Lock,
  Radio,
  CheckCircle2,
  AlertTriangle,
  FileText,
  Database,
  ShieldAlert,
  Crown,
  Layers
} from 'lucide-react';

export interface UserConsents {
  voiceCapture: boolean;
  continuousListening?: boolean;
  ambientListening: boolean;
  audioCloudTransmission?: boolean;
  audioSampleStorage?: boolean;
  persistentMemory: boolean;
  adaptiveUserModel: boolean;
  emotionalAdaptation?: boolean;
  antiBurnoutEnabled?: boolean;
  voiceProsodyAnalysis?: boolean;
  voiceSpeakerVerification?: boolean;
  cloudFallback: boolean;
  screenCapture?: boolean;
  errorTelemetry?: boolean;
}

export type HelpPlanTopicId = 'plan-seed' | 'plan-pulse' | 'plan-enterprise' | 'plan-core';

export interface HelpPlanSummary {
  planId: string;
  planName: string;
  planDesc: string;
  roleLabel: string;
  isOwnerCore: boolean;
  isEnterpriseOrCore: boolean;
  hasVerifiedCloudPlan: boolean;
  quotaLine?: string;
  imagesRemainingThisWeek?: number | null;
  weeklyImageLimit?: number | null;
  topicId: HelpPlanTopicId;
}

/**
 * Calcula un resumen uniforme del plan actual del usuario para barra lateral, Configuración y Ayuda.
 * Mantiene oculta la edición privada Alpha Core para cuentas que no pertenezcan al propietario/admin.
 */
export function resolveUiPlanSummary(input: {
  cloudPlanStatus?: {
    ok?: boolean;
    valid?: boolean;
    plan?: string;
    planId?: string;
    planName?: string;
    unlimited?: boolean;
    role?: string;
    remainingToday?: number | null;
    dailyLimit?: number | null;
    imagesRemainingThisWeek?: number | null;
    weeklyImageLimit?: number | null;
  } | null;
  authGateStatus?: { account?: { plan?: string } | null } | null;
  creatorAuthority?: { isCreator?: boolean; adminVerified?: boolean } | null;
  cloudAdminVerified?: boolean;
  aiProvider?: string;
}): HelpPlanSummary {
  const cp = input.cloudPlanStatus;
  const hasVerifiedCloudPlan = Boolean(cp?.ok && cp.valid);
  const isOwnerCore = Boolean(
    input.cloudAdminVerified ||
      cp?.role === 'admin' ||
      cp?.planId === 'owner' ||
      cp?.unlimited ||
      (input.creatorAuthority?.isCreator && input.creatorAuthority?.adminVerified)
  );

  const rawPlanKey = String(
    cp?.planId ||
      cp?.plan ||
      input.authGateStatus?.account?.plan ||
      (input.aiProvider === 'alpha-cloud' ? 'free' : 'direct')
  ).toLowerCase();

  let planId = 'free';
  let planName = 'Alpha Seed';
  let planDesc = 'Plan inicial gratuito para comenzar con Alpha.';
  let topicId: HelpPlanTopicId = 'plan-seed';

  if (isOwnerCore) {
    planId = 'owner';
    planName = 'Alpha Core';
    planDesc = 'Edición privada de propietario sin límites.';
    topicId = 'plan-core';
  } else if (rawPlanKey === 'enterprise') {
    planId = 'enterprise';
    planName = 'Alpha Enterprise';
    planDesc = 'Plan para empresas y equipos con capacidad extendida.';
    topicId = 'plan-enterprise';
  } else if (rawPlanKey === 'pro') {
    planId = 'pro';
    planName = 'Alpha Pulse';
    planDesc = 'Plan personal avanzado para uso intensivo diario.';
    topicId = 'plan-pulse';
  } else if (rawPlanKey === 'direct' && input.aiProvider && input.aiProvider !== 'alpha-cloud') {
    planId = 'direct';
    planName = input.aiProvider === 'local' ? 'Modo Local (Tu PC)' : 'Clave Propia';
    planDesc = 'Funcionando directamente con tu propio proveedor configurado.';
  }

  const remainingImg = typeof cp?.imagesRemainingThisWeek === 'number' ? cp.imagesRemainingThisWeek : null;
  const weeklyLimit = typeof cp?.weeklyImageLimit === 'number' ? cp.weeklyImageLimit : null;
  const remainingToday = typeof cp?.remainingToday === 'number' ? cp.remainingToday : null;
  const dailyLimit = typeof cp?.dailyLimit === 'number' ? cp.dailyLimit : null;

  const quotaLine = isOwnerCore
    ? IMAGE_GENERATION_ENABLED
      ? 'Sin límites de uso'
      : 'Edición Propietario (envío de imágenes deshabilitado por ahora)'
    : hasVerifiedCloudPlan
      ? IMAGE_GENERATION_ENABLED && remainingImg !== null
        ? `${remainingImg} de ${weeklyLimit ?? '?'} imágenes esta semana`
        : remainingToday !== null
          ? `Consultas disponibles hoy: ${remainingToday} de ${dailyLimit ?? '?'}`
          : 'Acceso activo'
      : input.aiProvider === 'alpha-cloud'
        ? 'Valida tu acceso en Configuración para ver el estado de tu plan'
        : 'Usando tu propio proveedor';

  const isEnterpriseOrCore = Boolean(isOwnerCore || planId === 'enterprise');

  return {
    planId,
    planName,
    planDesc,
    roleLabel: isOwnerCore ? 'Propietario' : isEnterpriseOrCore ? 'Empresa' : 'Cuenta activa',
    isOwnerCore,
    isEnterpriseOrCore,
    hasVerifiedCloudPlan,
    quotaLine,
    imagesRemainingThisWeek: remainingImg,
    weeklyImageLimit: weeklyLimit,
    topicId
  };
}

interface HelpConsentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  consents: UserConsents;
  onUpdateConsents: (next: UserConsents) => void;
  activePlanSummary?: HelpPlanSummary | null;
  initialTopic?: string;
}

interface HelpCategory {
  id: string;
  title: string;
  icon: any;
  items: Array<{
    id: string;
    label: string;
  }>;
}

export function HelpConsentsModal({
  isOpen,
  onClose,
  consents,
  onUpdateConsents,
  activePlanSummary,
  initialTopic
}: HelpConsentsModalProps) {
  const isOwnerCore = Boolean(activePlanSummary?.isOwnerCore);

  const categories: HelpCategory[] = useMemo(
    () => [
      {
        id: 'general',
        title: 'Ayuda General (Para Todos)',
        icon: Sparkles,
        items: [
          { id: 'what-alpha-does', label: 'Qué SÍ puede hacer Alpha' },
          { id: 'what-alpha-cannot', label: 'Qué NO hace Alpha (Límites)' },
          { id: 'documents-guide', label: 'Pasarle archivos sin líos' }
        ]
      },
      {
        id: 'plans',
        title: 'Planes y Funciones',
        icon: Layers,
        items: [
          { id: 'plans-overview', label: 'Cómo funcionan los planes' },
          { id: 'plan-seed', label: 'Alpha Seed (Plan 0 €)' },
          { id: 'plan-pulse', label: 'Alpha Pulse (Personal)' },
          { id: 'plan-enterprise', label: 'Alpha Enterprise (Empresas)' },
          ...(isOwnerCore ? [{ id: 'plan-core', label: 'Alpha Core (Propietario)' }] : [])
        ]
      },
      {
        id: 'privacy',
        title: 'Privacidad, Emergencia y Memoria',
        icon: Lock,
        items: [
          { id: 'consents', label: 'Tus permisos paso a paso' },
          { id: 'emergency-memory', label: 'Botón Emergencia y Memoria' }
        ]
      },
      {
        id: 'safety-voice',
        title: 'Seguridad y Voz',
        icon: Shield,
        items: [
          { id: 'action-os', label: 'Cuándo pide permiso y cuándo no' },
          { id: 'voice-modes', label: 'Cómo hablar con Alpha' },
          { id: 'voice-keywords', label: 'Atajos y palabras clave' },
          { id: 'auth-12words', label: 'Tu clave y 12 palabras' }
        ]
      }
    ],
    [isOwnerCore]
  );

  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({
    general: true,
    plans: true,
    privacy: true,
    'safety-voice': false
  });
  const [selectedTopic, setSelectedTopic] = useState<string>('what-alpha-does');

  useEffect(() => {
    if (!isOpen) return;
    if (initialTopic) {
      if (initialTopic === 'plan-core' && !isOwnerCore) {
        setSelectedTopic('plans-overview');
      } else {
        setSelectedTopic(initialTopic);
      }
      if (initialTopic.startsWith('plan')) {
        setExpandedCats((prev) => ({ ...prev, plans: true }));
      }
    }
  }, [isOpen, initialTopic, isOwnerCore]);

  if (!isOpen) return null;

  const toggleCategory = (catId: string) => {
    setExpandedCats((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };

  const toggleConsent = (key: keyof UserConsents) => {
    const nextVal = !consents[key];
    const next: UserConsents = {
      ...consents,
      [key]: nextVal
    };
    if (key === 'audioCloudTransmission') {
      next.cloudFallback = nextVal;
    } else if (key === 'cloudFallback') {
      next.audioCloudTransmission = nextVal;
    }
    if (key === 'continuousListening') {
      next.ambientListening = nextVal;
    } else if (key === 'ambientListening') {
      next.continuousListening = nextVal;
    }
    onUpdateConsents(next);
  };

  const renderMyPlanBanner = (expectedPlanId: string) => {
    if (!activePlanSummary || activePlanSummary.topicId !== expectedPlanId) return null;
    return (
      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-emerald-200 font-semibold">
          Este es tu plan actual ({activePlanSummary.planName})
        </span>
        {activePlanSummary.quotaLine && (
          <span className="text-emerald-300/90 font-mono text-[10px]">{activePlanSummary.quotaLine}</span>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="w-[900px] max-w-[95vw] h-[590px] max-h-[88vh] bg-[#090911] border border-purple-500/30 rounded-2xl shadow-[0_0_50px_rgba(168,85,247,0.2)] flex flex-col overflow-hidden">
        {/* Cabecera */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-[#06060c]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center">
              <HelpCircle className="w-4 h-4 text-purple-300" />
            </div>
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-white font-mono">
                Centro de Ayuda y Control de Alpha
              </h2>
              <p className="text-[11px] text-gray-400">
                Explicación sencilla para todo el mundo: qué hace Alpha, qué no hace y cómo ajustar tus permisos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition-all"
            title="Cerrar ayuda"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cuerpo dividido */}
        <div className="flex flex-1 min-h-0">
          {/* Menú izquierdo */}
          <aside className="w-64 shrink-0 border-r border-white/10 bg-[#06060c]/70 p-3 overflow-y-auto space-y-2">
            {categories.map((cat) => {
              const Icon = cat.icon;
              const isExpanded = !!expandedCats[cat.id];
              return (
                <div key={cat.id} className="rounded-xl border border-white/5 bg-white/[0.02] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors"
                  >
                    <span className="flex items-center gap-2 text-[11px] font-semibold text-gray-200">
                      <Icon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                      {cat.title}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="px-2 pb-2 space-y-1">
                      {cat.items.map((item) => {
                        const active = selectedTopic === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setSelectedTopic(item.id)}
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-[11px] transition-all ${
                              active
                                ? 'bg-purple-600/25 border border-purple-500/40 text-white font-semibold'
                                : 'text-gray-400 hover:text-gray-200 hover:bg-white/5 border border-transparent'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </aside>

          {/* Contenido derecho */}
          <div className="flex-1 p-6 overflow-y-auto space-y-4 text-xs text-gray-300 leading-relaxed">
            {selectedTopic === 'what-alpha-does' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-purple-400" />
                    Qué SÍ puede hacer Alpha por ti
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Alpha es un asistente para ayudarte en tus tareas de oficina, organización y consultas diarias sin complicaciones.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    {
                      title: 'Suite Office real y clonación visual PDF',
                      desc: 'Crea Excel (con fórmulas reales), Word y PDF nuevos, edita celdas en el panel lateral en vivo y clona el diseño exacto de tus facturas o presupuestos con logotipo.'
                    },
                    {
                      title: 'Puente en vivo PC ↔ Móvil Android (Pulse / Enterprise)',
                      desc: 'Consulta tu workspace y ventanas del PC desde Android, aprueba acciones delicadas en 1 toque y recibe PDFs o documentos de hasta 20 MB en el móvil listos para abrir o compartir.'
                    },
                    {
                      title: 'Modo Reuniones y Resumen del día',
                      desc: 'Dicta o pega notas de reunión para extraer decisiones y tareas (exportables a Word, PDF, Notion o Calendar) y escucha tu Resumen del día con agenda, correos y avisos.'
                    },
                    {
                      title: 'Conexión en vivo con VS Code',
                      desc: 'Vincula tu editor desde Marketplace para que Alpha vea tu archivo activo, pestañas y errores del panel Problems, y aplique cambios confirmados directamente en el código.'
                    },
                    {
                      title: 'Voz natural y Dictado Alta Precisión',
                      desc: 'Habla por micrófono o Modo Voz con respuesta en streaming, glosario propio, respaldo sin conexión y cambio automático entre modelos si se alcanza un límite temporal.'
                    },
                    {
                      title: 'Cadena en 1 Frase y Lienzo Vivo interactivo',
                      desc: 'Encadena varios pasos seguidos con una sola confirmación previa y usa calculadoras, comparativas, checklists y tableros Kanban interactivos exportables a Excel o PDF.'
                    },
                    {
                      title: 'Alpha Academy, Máquina del Tiempo y Escudos',
                      desc: 'Aprueba reglas y estilo propio desde la bandeja de Academy, deshaz cambios en Excel/Word/PDF en 1 clic y detecta fraudes IBAN, cambios ocultos en contratos o letra pequeña legal.'
                    },
                    {
                      title: 'Leer archivos, agenda, llamadas y WhatsApp bajo tu permiso',
                      desc: 'Arrastra PDFs o tickets para apuntarlos en Excel, dicta partes con fotos, automatiza envíos por WhatsApp (móvil o Business API), programa misiones y usa Dual-SIM o widget rápido en Android.'
                    },
                    {
                      title: 'Bienestar Anti-Burnout, Bóveda de Continuidad y Modo Sencillo',
                      desc: 'Recibe alertas opt-in si acumulas maratones de reuniones sin descansos (desactivable diciendo «Alpha no me controles»), protege tu legado digital cifrado AES-256-GCM con frase de 12 palabras y activa Modo Sencillo con botones gigantes y alta legibilidad.'
                    }
                  ].map((item) => (
                    <div key={item.title} className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-1">
                      <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        {item.title}
                      </div>
                      <p className="text-[11px] text-gray-400 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/25 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-purple-200">
                    Igual de importante: conoce los límites claros de lo que Alpha nunca hará por su cuenta.
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedTopic('what-alpha-cannot')}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white"
                    >
                      Ver qué NO hace Alpha
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTopic('plans-overview')}
                      className="px-3 py-1.5 rounded-lg bg-purple-600/40 hover:bg-purple-600/60 border border-purple-400/40 text-[11px] font-semibold text-white"
                    >
                      Ver Planes
                    </button>
                  </div>
                </div>
              </div>
            )}

            {selectedTopic === 'what-alpha-cannot' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    Qué NO hace Alpha (Límites para tu seguridad)
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Para proteger tus archivos, tu privacidad y tu equipo, Alpha tiene barreras firmes que no puede saltarse.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    {
                      title: 'No puede curiosear carpetas privadas del sistema ni enviar ejecutables',
                      desc: 'Alpha tiene prohibido entrar en archivos internos de Windows, claves (.env*), contraseñas o abrir/enviar programas ejecutables (.exe, .apk, scripts) por el puente móvil.'
                    },
                    {
                      title: 'No modifica ni borra archivos tuyos ya existentes sin preguntar',
                      desc: 'Crear un borrador nuevo es directo, pero si pides cambiar un archivo que ya tenías, borrar algo, enviar un correo real o ejecutar acciones delicadas en tu equipo, siempre se detiene y espera tu confirmación.'
                    },
                    {
                      title: 'No envía ni genera imágenes ni vídeos por ahora',
                      desc: 'Alpha cuenta con la capacidad de generar imágenes, pero actualmente tanto el envío de imágenes como la creación de vídeo no están habilitados.'
                    },
                    {
                      title: 'No sustituye a médicos, psicólogos ni emergencias',
                      desc: 'Puede acompañarte o recordarte rutinas si tú se lo pides, pero nunca hace diagnósticos médicos ni puede llamar automáticamente a urgencias por su cuenta.'
                    },
                    {
                      title: 'El botón de Emergencia frena Alpha en tu PC, no ordenadores ajenos',
                      desc: 'Si pulsas Emergencia, Alpha se bloquea al momento y corta su propia llave de acceso en tu equipo, pero no puede apagar ni aislar servidores o tiendas web externas que no estén conectadas bajo permiso de su dueño.'
                    },
                    {
                      title: 'No escucha sin avisarte ni guarda audios a escondidas',
                      desc: 'Mientras tenga el micrófono en modo continuo verás siempre una barra visible arriba con botones para pausarlo o pararlo. Además puedes impedir que envíe audio fuera de tu ordenador.'
                    }
                  ].map((item) => (
                    <div key={item.title} className="p-3.5 rounded-xl bg-[#05050a] border border-amber-500/20 space-y-1">
                      <div className="text-xs font-bold text-amber-300">{item.title}</div>
                      <p className="text-[11px] text-gray-300 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedTopic === 'documents-guide' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <FileText className="w-4 h-4 text-cyan-300" />
                    Cómo pasarle documentos a Alpha sin copiar rutas
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    No hace falta saber dónde está guardada exactamente la ruta de un archivo. Tienes dos formas muy fáciles:
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2.5">
                  <p>
                    <strong className="text-purple-300">1. Arrastrar al chat o usar el Clip:</strong>{' '}
                    Suelta cualquier documento tuyo (PDF, Word, Excel, notas de texto o fotos) dentro del chat o pulsa el icono del clip al lado del micrófono. Alpha solo tendrá permiso para leer ese documento concreto en tu consulta.
                  </p>
                  <p>
                    <strong className="text-cyan-300">2. Pedirle que busque un archivo por nombre:</strong>{' '}
                    Escríbele o dile, por ejemplo: <em>&ldquo;busca mi factura de enero en Documentos o en el Escritorio&rdquo;</em>. Alpha buscará coincidencias de nombre y, antes de abrir el contenido de una carpeta personal de fuera de su espacio de trabajo, te pedirá que confirmes con un clic.
                  </p>
                  <p className="text-gray-400">
                    Por seguridad, nunca aceptará programas ni archivos de sistema aunque intentes arrastrarlos.
                  </p>
                </div>
              </div>
            )}

            {selectedTopic === 'plans-overview' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-purple-300" />
                    Cómo funcionan los planes de Alpha
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Alpha cuenta con tres planes adaptados a cada necesidad. Todos incluyen la misma protección de seguridad, privacidad y manejo básico de documentos y voz.
                  </p>
                </div>

                {activePlanSummary && (
                  <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/30 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-purple-200 font-semibold">
                        Tu plan actual: <span className="text-white">{activePlanSummary.planName}</span>
                      </div>
                      {activePlanSummary.quotaLine && (
                        <div className="text-[11px] text-purple-300/90 mt-0.5">{activePlanSummary.quotaLine}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTopic(activePlanSummary.topicId)}
                      className="px-3 py-1.5 rounded-lg bg-purple-600/40 hover:bg-purple-600/60 border border-purple-400/40 text-[11px] font-semibold text-white"
                    >
                      Ver detalles de mi plan
                    </button>
                  </div>
                )}

                <div className="space-y-2.5">
                  {[
                    {
                      topicId: 'plan-seed' as const,
                      name: 'Alpha Seed (Plan 0 €)',
                      summary: 'Pensado para empezar y probar Alpha en tareas cotidianas con margen básico de uso diario.'
                    },
                    {
                      topicId: 'plan-pulse' as const,
                      name: 'Alpha Pulse (Uso Personal Avanzado)',
                      summary: 'Pensado para quien usa Alpha todos los días con mucha mayor capacidad de trabajo continuo y prioridad.'
                    },
                    {
                      topicId: 'plan-enterprise' as const,
                      name: 'Alpha Enterprise (Empresas y Equipos)',
                      summary: 'Orientado a negocios y equipos profesionales que necesitan alto rendimiento diario y funciones ampliadas.'
                    }
                  ].map((tier) => (
                    <div key={tier.topicId} className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-bold text-white">{tier.name}</div>
                        <p className="text-[11px] text-gray-400 mt-0.5">{tier.summary}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedTopic(tier.topicId)}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-purple-200 shrink-0"
                      >
                        Ver funciones
                      </button>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] text-gray-400">
                  En cada apartado de la izquierda verás qué incluye y qué limitaciones tiene cada plan de forma individual.
                </p>
              </div>
            )}

            {selectedTopic === 'plan-seed' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Alpha Seed · Plan Gratuito (0 €)</h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Ideal para conocer a Alpha y resolver tareas personales puntuales sin coste.
                  </p>
                </div>
                {renderMyPlanBanner('plan-seed')}
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-emerald-500/20 space-y-1.5">
                  <div className="text-xs font-bold text-emerald-300">Qué incluye este plan</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>1 dispositivo activo (Windows o Android) con hasta 50 consultas al día.</li>
                    <li>Chat completo, Modo Voz, lectura de documentos y creación de Excel, Word y PDF nuevos.</li>
                    <li>Panel de ajustes simplificado con solo lo esencial para empezar rápido sin configuraciones técnicas.</li>
                    <li>Recordatorios locales y conexión con Google Calendar, Gmail o Notion desde Marketplace.</li>
                  </ul>
                </div>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-amber-500/20 space-y-1.5">
                  <div className="text-xs font-bold text-amber-300">Limitaciones propias de Alpha Seed</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Solo permite 1 dispositivo activo a la vez (sin puente remoto PC ↔ Móvil simultáneo).</li>
                    <li>El envío y generación de imágenes está integrado en Alpha pero deshabilitado por el momento.</li>
                    <li>No incluye el panel completo de calibración técnica ni múltiples terminales de Empresa.</li>
                  </ul>
                </div>
              </div>
            )}

            {selectedTopic === 'plan-pulse' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Alpha Pulse · Plan Personal Avanzado</h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Pensado para profesionales, estudiantes o autónomos que utilizan Alpha como herramienta diaria.
                  </p>
                </div>
                {renderMyPlanBanner('plan-pulse')}
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-purple-500/25 space-y-1.5">
                  <div className="text-xs font-bold text-purple-300">Qué añade de forma exclusiva Alpha Pulse</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Hasta 2 dispositivos vinculados con tu mismo token (Windows + Móvil Android) y 250 consultas diarias.</li>
                    <li>Puente remoto en vivo PC ↔ Móvil: consulta archivos/ventanas del PC, envía PDFs hasta 20 MB al móvil y aprueba acciones en 1 toque.</li>
                    <li>Vista Office interactiva, clonación visual de PDFs, VS Code en vivo, Modo Reuniones, Resumen del día y Voz HD opcional.</li>
                    <li>Configuración limpia enfocada solo en lo esencial del día a día sin abrumarte con menús técnicos.</li>
                  </ul>
                </div>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-amber-500/20 space-y-1.5">
                  <div className="text-xs font-bold text-amber-300">Limitaciones propias de Alpha Pulse</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Licencia individual (hasta 2 dispositivos) sujeta al cupo diario personal.</li>
                    <li>El envío y creación de imágenes sigue temporalmente deshabilitado hasta su activación.</li>
                    <li>Los ajustes avanzados de calibración acústica, pronunciación y respaldos multi-API se reservan a Alpha Enterprise.</li>
                  </ul>
                </div>
              </div>
            )}

            {selectedTopic === 'plan-enterprise' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Alpha Enterprise · Empresas y Equipos</h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Diseñado para negocios, despachos y equipos que integran Alpha en su operativa diaria.
                  </p>
                </div>
                {renderMyPlanBanner('plan-enterprise')}
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-cyan-500/25 space-y-1.5">
                  <div className="text-xs font-bold text-cyan-300">Qué incluye de forma exclusiva Alpha Enterprise</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Hasta 5 dispositivos y 1.000 consultas/día para flujos continuos de facturación, informes Office y soporte interno.</li>
                    <li>Todos los ajustes avanzados desbloqueados en PC y Móvil: diccionario de pronunciación, calibración de pausas, prosodia vocal, filtros acústicos, selección de motor TTS/STT y claves de respaldo multi-API.</li>
                    <li>Puente remoto completo PC ↔ Móvil y flujos integrados de Reuniones, Resumen del día, VS Code y Marketplace.</li>
                  </ul>
                </div>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-amber-500/20 space-y-1.5">
                  <div className="text-xs font-bold text-amber-300">Consideraciones del plan Enterprise</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Aunque dispone del techo más alto entre los planes de cliente, mantiene límites de uso justo para evitar abusos automáticos.</li>
                    <li>El envío de imágenes permanece deshabilitado temporalmente hasta nueva activación.</li>
                    <li>Al igual que todos los planes, requiere confirmación humana en envíos, borrados y acciones sensibles en el equipo.</li>
                  </ul>
                </div>
              </div>
            )}

            {isOwnerCore && selectedTopic === 'plan-core' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                    <Crown className="w-4 h-4 text-amber-300" />
                    Alpha Core · Edición Privada del Propietario
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Este apartado y tu rango solo son visibles para ti como creador y administrador de Alpha.
                  </p>
                </div>
                {renderMyPlanBanner('plan-core')}
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-amber-500/30 space-y-1.5">
                  <div className="text-xs font-bold text-amber-200">Ventajas exclusivas de Alpha Core</div>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300">
                    <li>Sin límites diarios de consultas ni restricciones de plan cliente (el envío de imágenes permanece deshabilitado temporalmente igual que en el resto de la versión actual).</li>
                    <li>Acceso a las herramientas privadas de administración, control de claves y publicación en tu entorno local verificado.</li>
                    <li>Los usuarios de Seed, Pulse o Enterprise nunca ven este plan ni tus privilegios internos.</li>
                  </ul>
                </div>
              </div>
            )}

            {selectedTopic === 'consents' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-purple-400" />
                    Tus permisos paso a paso
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Aquí decides qué puede hacer Alpha y cómo trata tu voz o tus recuerdos. Se guarda automáticamente al cambiar cualquier interruptor.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    {
                      key: 'voiceCapture' as const,
                      title: 'Usar el micrófono para hablar con Alpha',
                      desc: 'Permite grabar tu voz cuando pulsas el botón del micrófono. Por sí solo no guarda grabaciones ni activa escucha continua.'
                    },
                    {
                      key: 'continuousListening' as const,
                      title: 'Escucha continua y palabra clave',
                      desc: 'Permite que Alpha siga esperando tu voz o la frase "oye alpha". Verás siempre una barra arriba para pausarla o cortarla.'
                    },
                    {
                      key: 'audioCloudTransmission' as const,
                      title: 'Apoyo de internet si no tienes reconocimiento sin conexión',
                      desc: 'Si no tienes instalado el motor de voz local en tu PC, permite procesar tu voz por internet. Apágalo si quieres que el audio no salga de tu ordenador.'
                    },
                    {
                      key: 'audioSampleStorage' as const,
                      title: 'Guardar muestra de tu voz en tu ordenador',
                      desc: 'Solo necesario si grabas tu muestra de 10 segundos para funciones avanzadas de voz. Si lo apagas, no guarda el archivo de audio.'
                    },
                    {
                      key: 'persistentMemory' as const,
                      title: 'Recordar contexto de un día para otro',
                      desc: 'Permite que Alpha anote proyectos y preferencias útiles. En la pestaña Privacidad puedes ver, corregir o borrar esos recuerdos.'
                    },
                    {
                      key: 'adaptiveUserModel' as const,
                      title: 'Adaptarse a tu forma de expresarte',
                      desc: 'Permite ajustar si prefieres respuestas más breves o más detalladas y aprender tus horarios habituales.'
                    },
                    {
                      key: 'emotionalAdaptation' as const,
                      title: 'Adaptación emocional discreta en sesión',
                      desc: 'Desactivado por defecto. Si lo activas, adapta tono, extensión y ritmo de respuesta según tu texto y contexto actual, sin diagnosticar ni guardar etiquetas emocionales.'
                    },
                    {
                      key: 'voiceProsodyAnalysis' as const,
                      title: 'Análisis vocal de ritmo, pausas y entonación (Fase 2)',
                      desc: 'Desactivado por defecto. Requiere activar la adaptación emocional; evalúa solo en RAM desviaciones respecto a tu propio ritmo al hablar, sin guardar diagnósticos ni audios adicionales.'
                    },
                    {
                      key: 'voiceSpeakerVerification' as const,
                      title: 'Blindaje anti-voces ajenas (huella vocal local)',
                      desc: 'Usa tu muestra de 10 segundos (si ya la grabaste) para ignorar voces de terceras personas detrás de ti.'
                    },
                    {
                      key: 'screenCapture' as const,
                      title: 'Mirar tu pantalla solo cuando se lo pidas',
                      desc: 'Nunca captura tu pantalla por sorpresa: solo cuando tú se lo pides y tras pulsar Confirmar.'
                    },
                    {
                      key: 'errorTelemetry' as const,
                      title: 'Enviar aviso anónimo si ocurre un fallo técnico',
                      desc: 'Si algo falla en el programa, envía información técnica del fallo sin tus archivos ni contraseñas para poder repararlo antes.'
                    }
                  ].map((item) => {
                    const enabled =
                      item.key === 'screenCapture' ||
                      item.key === 'errorTelemetry' ||
                      item.key === 'audioCloudTransmission' ||
                      item.key === 'audioSampleStorage'
                        ? consents[item.key] !== false
                        : Boolean(consents[item.key]);
                    return (
                      <div
                        key={item.key}
                        className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-xs font-bold text-white">{item.title}</div>
                          <div className="text-[11px] text-gray-400 mt-0.5">{item.desc}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleConsent(item.key)}
                          className={`w-11 h-6 rounded-full transition-all duration-300 relative border shrink-0 ${
                            enabled
                              ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]'
                              : 'bg-white/5 border-white/10'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                              enabled ? 'left-5.5' : 'left-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {selectedTopic === 'emergency-memory' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-rose-400" />
                    Botón de Emergencia y Control de Tu Memoria
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Herramientas pensadas para que tengas el freno en tu mano en todo momento.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#05050a] border border-rose-500/25 space-y-2">
                  <div className="text-xs font-bold text-rose-300">Para qué sirve el botón rojo &ldquo;Emergencia&rdquo;</div>
                  <p>
                    Si alguna vez ves que Alpha hace algo que no esperabas o quieres cortarlo en seco, pulsa <strong>Emergencia</strong> arriba del todo o en Privacidad: detiene al instante lo que estuviera ejecutando, apaga la escucha del micrófono, congela todas sus herramientas e intenta anular su llave de acceso personal en internet.
                  </p>
                  <p className="text-gray-400">
                    Alpha no volverá a actuar hasta que tú pulses <strong>Desbloquear Alpha</strong>. Ten en cuenta que este botón bloquea tu aplicación Alpha; si tienes otro ordenador o página web externa aparte, tendrás que revisarla por separado.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5" />
                    Cómo gestionar lo que Alpha recuerda
                  </div>
                  <p>
                    En la pestaña lateral <strong>Privacidad</strong> puedes ver en texto claro lo que Alpha ha ido guardando sobre tus tareas, buscar recuerdos concretos, corregir algo si lo entendió mal, pausar que siga guardando o borrarlo todo con un clic.
                  </p>
                </div>
              </div>
            )}

            {selectedTopic === 'action-os' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-300" />
                  Cuándo pide permiso y cuándo no
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2.5">
                  <p><strong className="text-emerald-300">Lo hace fluido sin molestar:</strong> leer archivos de su carpeta autorizada y crear documentos o imágenes nuevas desde cero.</p>
                  <p><strong className="text-amber-300">Siempre se frena para preguntarte:</strong> si va a modificar o borrar un archivo que ya existe, enviar un correo real, escribir una nota fuera, capturar la pantalla, leer un documento de tus carpetas personales no adjuntado o lanzar órdenes en tu ordenador.</p>
                  <p><strong className="text-rose-300">Seguridad reforzada frente a textos sospechosos:</strong> si Alpha acaba de leer un correo, una web o un documento de fuera y detecta cualquier intento de acción delicada justo después, te pedirá confirmación puntual obligatoria de un solo uso.</p>
                </div>
              </div>
            )}

            {selectedTopic === 'voice-modes' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 text-cyan-300" />
                  Formas de hablar con Alpha
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p><strong className="text-purple-300">Manual:</strong> Pulsas el micrófono para hablar y vuelves a pulsar al terminar para enviar.</p>
                  <p><strong className="text-cyan-300">Auto 1s (Manos libres):</strong> Hablas con normalidad y, al hacer una pausa de un segundo, Alpha envía tu mensaje sin tocar botones.</p>
                  <p><strong className="text-emerald-300">Continuo:</strong> Cuando Alpha termina de responderte vuelve a escucharte automáticamente; si la interrumpes hablando encima, se calla y te escucha.</p>
                  <p><strong className="text-white">Modo Voz:</strong> Botón en la parte superior del chat que oculta el texto para hablar con Alpha como si fuese una llamada.</p>
                </div>
              </div>
            )}

            {selectedTopic === 'voice-keywords' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white">Atajos de teclado y palabras clave</h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>En <strong>Configuración</strong> puedes elegir una combinación de teclas para abrir o cerrar el micrófono incluso sin estar mirando la ventana.</p>
                  <p>También puedes personalizar la frase para llamarla (por defecto <strong>&ldquo;oye alpha&rdquo;</strong>) y la frase para que deje de escucharte al instante (por defecto <strong>&ldquo;para alpha&rdquo;</strong>).</p>
                </div>
              </div>
            )}

            {selectedTopic === 'auth-12words' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white">Tu llave de acceso y las 12 palabras de seguridad</h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>Tu llave o código activa el acceso de tu cuenta en Alpha. Al configurar tu acceso personal se genera una frase de recuperación de <strong>12 palabras</strong>.</p>
                  <p>Apúntalas en un lugar seguro fuera del ordenador (en papel o libreta): sirven para recuperar tu acceso si olvidas la contraseña o bloquear tu cuenta si pierdes el equipo.</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Pie */}
        <div className="px-6 py-3 border-t border-white/10 bg-[#06060c] flex items-center justify-between">
          <span className="text-[11px] text-gray-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            Todos tus permisos de privacidad se guardan automáticamente
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-[11px] font-bold uppercase tracking-wider text-white hover:opacity-90"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
