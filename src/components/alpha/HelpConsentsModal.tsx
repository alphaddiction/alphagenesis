'use client';

import { useState } from 'react';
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
  CheckCircle2
} from 'lucide-react';

export interface UserConsents {
  voiceCapture: boolean;
  ambientListening: boolean;
  persistentMemory: boolean;
  adaptiveUserModel: boolean;
  cloudFallback: boolean;
  screenCapture?: boolean;
  errorTelemetry?: boolean;
}

interface HelpConsentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  consents: UserConsents;
  onUpdateConsents: (next: UserConsents) => void;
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

const HELP_CATEGORIES: HelpCategory[] = [
  {
    id: 'voice',
    title: 'Voz e Interacción',
    icon: Mic,
    items: [
      { id: 'voice-modes', label: 'Modos de Voz (Manual, Auto 1s, Continuo)' },
      { id: 'voice-keywords', label: 'Atajos y Palabras Clave' },
      { id: 'voice-only', label: 'Modo Voz (100% sin texto)' },
      { id: 'voice-studio', label: 'Voice Studio (Local vs Nube)' }
    ]
  },
  {
    id: 'security',
    title: 'Seguridad y Licencias',
    icon: Shield,
    items: [
      { id: 'action-os', label: 'Confirmaciones de ActionOS' },
      { id: 'auth-12words', label: 'Acceso, Token y 12 Palabras' }
    ]
  },
  {
    id: 'privacy',
    title: 'Privacidad y Consentimientos',
    icon: Lock,
    items: [
      { id: 'consents', label: 'Permisos Granulares de Alpha' }
    ]
  }
];

export function HelpConsentsModal({
  isOpen,
  onClose,
  consents,
  onUpdateConsents
}: HelpConsentsModalProps) {
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({
    voice: true,
    security: true,
    privacy: true
  });
  const [selectedTopic, setSelectedTopic] = useState<string>('consents');

  if (!isOpen) return null;

  const toggleCategory = (catId: string) => {
    setExpandedCats((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };

  const toggleConsent = (key: keyof UserConsents) => {
    onUpdateConsents({
      ...consents,
      [key]: !consents[key]
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="w-[860px] max-w-[95vw] h-[560px] max-h-[88vh] bg-[#090911] border border-purple-500/30 rounded-2xl shadow-[0_0_50px_rgba(168,85,247,0.2)] flex flex-col overflow-hidden">
        {/* Cabecera */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-[#06060c]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center">
              <HelpCircle className="w-4 h-4 text-purple-300" />
            </div>
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-white font-mono">
                Centro de Ayuda, Consejos y Consentimientos
              </h2>
              <p className="text-[10px] text-gray-500 font-mono">
                Selecciona un apartado a la izquierda para ver cómo funciona y controlar tus permisos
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

        {/* Cuerpo dividido: Desplegable izquierdo + Contenido derecho */}
        <div className="flex flex-1 min-h-0">
          {/* Columna izquierda: menú desplegable por categorías */}
          <aside className="w-64 shrink-0 border-r border-white/10 bg-[#06060c]/70 p-3 overflow-y-auto space-y-2">
            {HELP_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const isExpanded = !!expandedCats[cat.id];
              return (
                <div key={cat.id} className="rounded-xl border border-white/5 bg-white/[0.02] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className="w-full px-3 py-2.5 flex items-center justify-between text-left hover:bg-white/[0.04] transition-colors"
                  >
                    <span className="flex items-center gap-2 text-[11px] font-mono font-bold text-gray-200">
                      <Icon className="w-3.5 h-3.5 text-purple-400" />
                      {cat.title}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-gray-500" />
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
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-[11px] font-mono transition-all ${
                              active
                                ? 'bg-purple-600/25 border border-purple-500/40 text-purple-200 font-bold'
                                : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'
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

          {/* Columna derecha: contenido del apartado seleccionado */}
          <div className="flex-1 p-6 overflow-y-auto space-y-4 text-xs text-gray-300 leading-relaxed">
            {selectedTopic === 'consents' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                    <Lock className="w-4 h-4 text-purple-400" />
                    Permisos Granulares de Alpha
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Tú decides qué capacidades están activas. Puedes cambiar cualquier permiso en todo momento.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    {
                      key: 'voiceCapture' as const,
                      title: 'Captura de Voz (Micrófono y Whisper Local)',
                      desc: 'Permite transcribir tu voz localmente mediante Whisper.cpp sin enviar audio fuera de tu equipo.'
                    },
                    {
                      key: 'cloudFallback' as const,
                      title: 'Respaldo en la Nube (Google AI Studio)',
                      desc: 'Si Whisper local falla o no está disponible, permite usar la API en la nube como respaldo.'
                    },
                    {
                      key: 'persistentMemory' as const,
                      title: 'Memoria Contextual Persistente',
                      desc: 'Permite a Alpha recordar preferencias, proyectos y decisiones relevantes entre sesiones.'
                    },
                    {
                      key: 'adaptiveUserModel' as const,
                      title: 'Adaptación de Estilo y Hábitos',
                      desc: 'Autoriza a Alpha a aprender tu forma de expresarte, jerga y rutinas para responder de forma más cercana.'
                    },
                    {
                      key: 'screenCapture' as const,
                      title: 'Visión de Pantalla bajo Demanda',
                      desc: 'Permite capturas puntuales de tu pantalla o ventana solo cuando tú se lo pidas y tras pulsar Confirmar.'
                    },
                    {
                      key: 'errorTelemetry' as const,
                      title: 'Telemetría Automática de Fallos (Caja Negra)',
                      desc: 'Si ocurre un fallo técnico, envía un informe anónimo (sin contraseñas ni archivos personales) para resolver errores más rápido.'
                    },
                    {
                      key: 'ambientListening' as const,
                      title: 'Escucha Ambiental / Reuniones (Fase v1.0.1 Móvil)',
                      desc: 'Modo pasivo reservado para v1.0.1 móvil para resumir reuniones sin interrumpir.'
                    }
                  ].map((item) => {
                    const enabled =
                      item.key === 'screenCapture' || item.key === 'errorTelemetry'
                        ? consents[item.key] !== false
                        : Boolean(consents[item.key]);
                    return (
                      <div
                        key={item.key}
                        className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-xs font-bold text-white font-mono">{item.title}</div>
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

            {selectedTopic === 'voice-modes' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider">
                  Modos de Voz (Manual, Auto 1s y Continuo)
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p><strong className="text-purple-300">Manual:</strong> Pulsas el micrófono para empezar a grabar y vuelves a pulsar para enviar.</p>
                  <p><strong className="text-cyan-300">Auto 1s (Manos Libres):</strong> Alpha detecta cuando empiezas a hablar y envía tu frase automáticamente tras 1 segundo de silencio.</p>
                  <p><strong className="text-emerald-300">Continuo:</strong> Conversación fluida. Cuando Alpha termina de hablar vuelve a escucharte; si empiezas a hablar mientras habla, se detiene de forma natural (Barge-In).</p>
                </div>
              </div>
            )}

            {selectedTopic === 'voice-keywords' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider">
                  Atajos de Teclado y Palabras Clave
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>En <strong>Configuración</strong> puedes grabar cualquier combinación de teclas global (por defecto <code className="text-purple-300">Ctrl+Shift+M</code>) para activar/detener el micrófono sin hacer clic.</p>
                  <p>También puedes editar la palabra de activación (<code className="text-cyan-300">oye alpha</code>) y la palabra de parada (<code className="text-amber-300">para alpha</code>).</p>
                </div>
              </div>
            )}

            {selectedTopic === 'voice-only' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                  <Radio className="w-4 h-4 text-cyan-300" />
                  Modo Voz (100% sin texto)
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>Pulsa el botón <strong>Modo Voz</strong> en la cabecera superior para ocultar el chat de texto y comunicarte únicamente mediante el núcleo de voz animado.</p>
                  <p>Ideal para hablar sin distracciones o futuras versiones móviles.</p>
                </div>
              </div>
            )}

            {selectedTopic === 'voice-studio' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider">
                  Voice Studio (Local vs Futuro Nube)
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>En desarrollo local puedes conectar <strong>Voice Studio</strong> en <code className="text-purple-300">http://127.0.0.1:3900</code> y clonar una muestra de 10 segundos.</p>
                  <p>Si Voice Studio está cerrado o tarda demasiado en CPU, Alpha cambia automáticamente a la voz local del sistema para no quedarse muda.</p>
                </div>
              </div>
            )}

            {selectedTopic === 'action-os' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-300" />
                  Confirmaciones Interactivas de ActionOS
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>Alpha puede leer archivos libremente, pero cada vez que intente <strong>modificar/crear un archivo</strong> (<code className="text-amber-300">filesystem_write</code>) o <strong>ejecutar un comando de consola</strong> (<code className="text-amber-300">shell_execute</code>), se pausará y te pedirá permiso en pantalla.</p>
                  <p>Puedes elegir <strong>Permitir una vez</strong>, <strong>Permitir en esta sesión</strong> o <strong>Denegar</strong>.</p>
                </div>
              </div>
            )}

            {selectedTopic === 'auth-12words' && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-purple-300" />
                  Acceso, Token Único y 12 Palabras
                </h3>
                <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                  <p>Cada licencia se activa con un token de un solo uso y genera una frase única de <strong>12 palabras</strong>.</p>
                  <p>Guárdalas fuera del equipo: permiten recuperar tu contraseña o bloquear la copia y revocar sesiones en caso de pérdida o robo.</p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Pie */}
        <div className="px-6 py-3 border-t border-white/10 bg-[#06060c] flex items-center justify-between">
          <span className="text-[10px] font-mono text-gray-500 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            Los consentimientos se guardan automáticamente
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-[10px] font-mono font-bold uppercase tracking-wider text-white hover:opacity-90"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
