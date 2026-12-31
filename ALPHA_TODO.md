# ALPHA GENESIS LAB — COSAS QUE HACER (ROADMAP Y PENDIENTES)

> **Estado del E-commerce:** PAUSADO por decisión del fundador (su backlog específico permanece preservado en [PENDIENTES.md](./PENDIENTES.md)).  
> **Estado de Tanda 4 y Tanda 5:** PAUSADAS por decisión del fundador para tomar una nueva dirección en el proyecto.  
> **Última actualización:** 2026-12-30 (`v0.4.0` + `main`)

---

## 🔒 Seguridad, Acceso y Licenciamiento (Prioridad Alta)

### 1. Puerta de Acceso Previa al Primer Inicio de Sesión (Auth + Licencia)
- [x] **Pantalla de acceso antes del primer arranque (`Pre-Session Auth Gate`):**
  - Implementado en `core/identity-os/auth-gate/pre-session-auth.ts` y `src/components/alpha/AuthGateScreen.tsx`.
  - Exige autenticación con **usuario / correo electrónico y contraseña** o activación mediante **token de validación única (`ALPHA-XXXX-XXXX-XXXX`)** antes de entrar en Alpha Desktop.
  - Vincula la activación al perfil del usuario y dispositivo (`deviceId` + `hostname`), manteniendo el funcionamiento offline tras activar.
- [x] **Sincronización con servidor remoto de licencias y Panel Admin:**
  - Conectada emisión/validación/revocación remota de tokens con Cloudflare Workers (`cloud/gateway/src/index.ts`), `ALPHA_TOKENS_KV` + firma HMAC-SHA256, `/v1/activation/redeem` sin botón `(Dev)` y panel `Alpha Administrator` + herramientas GitHub exclusivas del Creador (`core/action-os/creator/`).

### 2. Recuperación y Seguridad Anti-Pérdida / Anti-Robo (Frase de 12 Palabras)
- [x] **Generación de frase semilla de 12 palabras aleatorias (`PreSessionAuthService`):**
  - Genera automáticamente al activar la cuenta una frase única de **12 palabras aleatorias** mostrada una sola vez.
  - Guarda únicamente su hash criptográfico derivado con `scrypt` (`recoverySeedHash`, nunca en texto plano) para permitir:
    - Recuperación de cuenta y restablecimiento de contraseña si se olvida.
    - Revocación de sesiones (`sessionVersion++`) y bloqueo de la copia en caso de pérdida o robo.

---

## 🎙️ Voz e Identidad Sensorial (`Voice Studio`)

- [x] Captura de voz nativa en Electron (`MediaRecorder`) y transcripción multimodal con Gemini.
- [x] Memoria persistente de dispositivo + usuario controlador (`core/voice/voice-profile-manager.ts`) para recordar quién controla Alpha y en qué equipo está abierto, evitando pedir en bucle la muestra de voz si es la misma persona.
- [x] Grabación guiada de muestra de **10 segundos** al inicio + almacenamiento local de la muestra para **Voice Studio**.
- [x] **Calibración exacta de endpoints de Voice Studio (`v0.5.8`):**
  - Calibrado en `http://127.0.0.1:3900` con `POST /profiles` (`ref_audio` WAV PCM 24 kHz), `PUT /profiles/{id}/audio` y `POST /v1/audio/speech` (`model: omnivoice`), más botón **Probar Conexión**, selector de perfiles y **Probar Voz**.
- [x] **Alpha Cloud Voice Gateway (Producción sin instalaciones externas):**
  - Implementado `TTSOrchestrator` modular (`core/voice/tts/tts-orchestrator.ts`) con modos `auto` / `alpha-cloud` / `voicestudio-local` / `system`, catálogo de voces neurales gratuitas (`es-ES-AlvaroNeural`, `es-ES-ElviraNeural`, `es-ES-XimenaNeural`, LatAm, EN) y voces HD Pro (`gemini-2.5-flash-preview-tts`), pre-carga por frases en `VoiceManager` y selector en Ajustes sin exigir programas externos al usuario.
  - [ ] **Clonación en la nube sin descargas (fase GPU):** reutilizar la captura de 10s en Alpha enviando el audio a GPU propia en la nube (Docker/OmniVoice), aplicando límites por plan y verificación de consentimiento.

---

## ⚙️ Infraestructura, Boot y Actualizaciones

- [x] Comprobación previa al arranque en `scripts/preflight-updater.js` (dependencias críticas, cliente Prisma y auto-actualización de Electron desde npm antes de abrir la app).
- [x] Botón de cierre limpio (`Salir`) y liberación automática de procesos/puerto `3001`.
- [x] Empaquetado instalable Windows (`electron-builder` NSIS en `electron-builder.json`) y canal de actualizaciones remotas con `electron-updater` (`apps/desktop/main/app-auto-updater.js`, `latest.yml` con hash `SHA-512`).
- [ ] Firma comercial de código Windows (Authenticode) para evitar aviso de SmartScreen en el instalador.
- [x] **Holo-HUD también al actualizar (`--updated` / delta):** `AlphaHoloInstaller.cs` lanza el modo actualización Holo-HUD cuando recibe `--updated` sin `/S` (conservando `/S` para passthrough silencioso), `app-auto-updater.js` delega la instalación en ese flujo y `delta-updater.js` añade HUD visual opcional (`-ShowHud`) durante parches delta.

---

## 🧠 Capacidades Cognitivas (Alpha Core)

- [x] Tool Calling / Function Calling con `ActionToolBridge` y bucle ReAct en `BrainOS`.
- [x] Persistencia semántica local y herramientas activas de memoria (`MemorySearch.searchRelevant`, `memory_save`, `memory_search` en `ActionToolBridge` y respeto de `userConsents.persistentMemory` en `BrainOS`).
- [x] **Acciones de productividad dev y web en escritorio (`ActionToolBridge`):**
  - Portapapeles real de Windows/Electron (`clipboard_read`, `clipboard_write` en `core/action-os/executors/clipboard-executor.ts`), Visión de Pantalla multimodal bajo demanda (`screen_capture_analyze` en `core/action-os/executors/screen-capture-executor.ts`), Web real con protección SSRF (`web_read_page`, `open_external_url` en `core/action-os/executors/browser-executor.ts`), notificaciones nativas (`core/action-os/executors/notification-executor.ts`) y temporizadores reales (`timer_set`, `timer_list`, `timer_cancel` en `core/action-os/timers/desktop-timer-service.ts`).
- [ ] Búsqueda vectorial externa (`pgvector` / embeddings en la nube) cuando se escale a millones de recuerdos en SaaS.
- [x] Permisos granulares y confirmación interactiva de usuario para acciones sensibles de `shell_execute`, `filesystem_write`, `screen_capture_analyze`, `creator_github_publish` y `creator_issue_access_token` (`ActionToolBridge` + modal de aprobación en UI).

---

## 🎧 Escucha Ambiental, Ayuda Inicial y Adaptación al Usuario (Multi-dispositivo)

- [x] **Menú de Ayuda y Consentimientos Iniciales (Pre-Arranque y Botón en Esquina):**
  - Botón flotante de **Ayuda** en la esquina inferior derecha (`src/components/alpha/HelpConsentsModal.tsx`) con desplegable por categorías a la izquierda, guía detallada a la derecha y consentimientos granulares persistentes (`userConsents`).
- [ ] **Modo Escucha Ambiental / Reuniones (Diferido a v1.0.1 — Fase Móvil):**
  - Reservado por decisión del fundador para **v1.0.1 (Móvil)**: escucha continua por tramos mediante VAD + Whisper local, acumulando contexto en un buffer de sesión sin interrumpir y extrayendo decisiones, tareas y resúmenes hacia `Memory OS`.
- [x] **Comandos de Voz Directos en PC (`src/lib/voice-commands.ts`):**
  - Órdenes locales instantáneas sin consumo de cuota IA (`"desconecta la escucha"`, `"abre ajustes"`, `"minimízate"`, `"pasa a segundo plano"`, `"modo voz"`). *(Comandos adicionales de reuniones diferidos a v1.0.1).*
- [x] **User Model Adaptativo (Hábitos, Jerga y Cercanía):**
  - Implementado en `core/user-model/user-model-manager.ts` e integrado en `PersonaEngine` (`PromptComposer`) y `BrainOS` respetando `userConsents.adaptiveUserModel` (sincronizado desde Electron `config.json`), además de herramientas explícitas (`user_model_get`, `user_model_update_preference`) en `ActionToolBridge` para adaptar vocabulario/jerga, tono, longitud, temas y rutinas horarias.
- [x] **Escucha y Respuesta en Segundo Plano (PC implementado / Móvil en v1.0.1):**
  - En Electron: activado `backgroundThrottling: false` en `mainWindow`, reanudación automática de `AudioContext` en `VoiceManager`, atajo no intrusivo y opción de minimizar a la bandeja del sistema manteniendo escucha activa.
  - En móvil (v1.0.1): implementar *Foreground Service* en Android y modo de audio autorizado en iOS.

---

## 🔌 Marketplace de Plugins y Conectores Externos (En Curso — v1.x)

- [x] **Conector `Notion Sync` real + Marketplace interactivo (`NotionExecutor` + `ActionToolBridge`):**
  - Implementado conector real contra la API oficial de Notion (`notion_search`, `notion_read_page`, `notion_query_database`, `notion_create_item`, `notion_update_page`) con mapeo inteligente de columnas, protección de escrituras vía `ApprovalGate` y configuración/validación directa en la pestaña Marketplace (`src/app/alpha/page.tsx`).
- [x] **Conector `Google Calendar & Gmail Sync` + Vigilante Proactivo de Agenda (`v0.1.x`):**
  - OAuth 2.0 loopback PKCE en Electron (`GoogleOAuthService`), ejecutor `GoogleWorkspaceExecutor` (`google_calendar_*`, `google_gmail_*`) con confirmación vía `ApprovalGate` para crear/modificar/eliminar citas y enviar correos, recordatorios locales persistentes por fecha/hora (`AgendaReminderService`) y avisos automáticos por notificación y voz antes de cada cita.
- [x] **Suite Ofimática Real (`OfficeExecutor` — Excel, Word, PDF y Clonación Visual al 99 %):**
  - Lectura (`office_read_document`) de `.xlsx`, `.xlsm`, `.csv`, `.docx` y `.pdf`, creación y rellenado de libros Excel con fórmulas reales (`office_create_excel`, soporte de `templatePath` y `companyInfo`/logo PNG), documentos Word corporativos o rellenado de plantillas `{{variables}}` (`office_create_word`) e informes PDF paginados (`office_create_pdf`).
  - **Clonado visual fiel de PDFs (`v0.1.4`):** inspección geométrica/vectorial (`office_inspect_pdf_design`), extracción de logos de marca transparentes, códigos de barras y fondo limpio, generación de `htmlBlueprint` en `pt` exactos, plantillas reutilizables (`office_list_pdf_templates`), `printToPDF` aislado a cero márgenes y verificación visual por tinta real (`office_preview_pdf_draft`).
  - [x] **Vista previa y edición en vivo de Office (`v0.2.0`):** visor integrado de Excel/Word/PDF en el panel lateral junto al chat, edición de celdas en vivo con confirmación, traductor automático `=SUMA`→`=SUM` y recarga instantánea al modificar archivos.
  - [x] **Puente en vivo PC ↔ Móvil y envío de documentos (`v0.1.24` → `v0.2.3`):** WebSockets DO en tiempo real, streaming de respuestas PC → Móvil, envío efímero de PDFs/documentos hasta 20 MB (`/v1/bridge/file`) con **Abrir / Compartir** en Android, buscador de archivos, nuevo HUD doble nivel con holograma levitante igual al de arranque en PC y ajustes esenciales en `Seed/Pulse` frente a suite completa en `Enterprise`.
  - [x] **Modo Reuniones, Resumen del día y Dictado Alta Precisión (`v0.2.0` – `v0.2.1`):** actas Word/PDF/Notion/Calendar, Resumen del día hablado y STT con Groq Whisper Large v3 Turbo + glosario personal + respaldo automático.
- [x] **Caja Negra de Autodiagnóstico y Telemetría Automática hacia el Creador:**
  - Registrador local sanitizado (`core/diagnostics/diagnostics-collector.ts`, herramienta `diagnostics_get_recent`), envío automático deduplicado de fallos hacia Cloudflare Gateway (`POST /v1/telemetry/errors` en KV) respetando `userConsents.errorTelemetry`, y consulta/resolución exclusiva para el Creador (`GET/DELETE /v1/admin/telemetry`, `creator_telemetry_list`/`clear` y panel en Alpha Administrator).
- [ ] **Sistema modular completo de Plugins / Servidores MCP dinámicos y Marketplace ampliado:**
  - [x] **Cliente MCP local en Core (`core/mcp/`) + Puente MCP para VS Code (`apps/vscode-bridge/`):** conexión autenticada en `127.0.0.1` para consultar archivo activo, cursor, pestañas abiertas y errores (*Problems*), y editar código quirúrgicamente en el editor bajo `ApprovalGate` y `path-guard.ts`.
  - [ ] Ampliar el Marketplace para instalar/desinstalar servidores MCP arbitrarios de terceros dinámicamente con permisos granulares por extensión.

---

## 🛡️ Autonomía Segura, Anti-Colisión IDE y Endurecimiento de Seguridad (Próximos Parches)

### 1. Autonomía Acotada y Convivencia sin Colisiones con el IDE (Siguiente Parche)
- [x] **Guardia de Núcleo Inmutable y Guardado por Capacidad:** protección determinista de rutas (`core/security-os/path-guard.ts`, `CapabilityPolicyEngine`) bloqueando salidas del workspace, symlinks, `..`, `.env*`, núcleo de seguridad (`core/persona-engine/`, `core/security-os/`, `cloud/gateway/`) y exigiendo confirmación al sobrescribir/borrar/compartir mientras permite crear documentos nuevos sin fricción en carpetas autorizadas.
- [x] **Herramientas de Workspace/Carpetas y Búsqueda Segura:** `filesystem_create_folder` (`projectFolder`) y `document_find_user_file` en carpetas humanas autorizadas sin exponer rutas críticas del sistema.
- [x] **Reglas de Locución en Caliente (`speechPreferences`):** ajustes modificables en tiempo real desde Ajustes (omitir paréntesis `(...)`, lectura de `/`, limpieza Markdown y diccionario propio de pronunciación).
- [x] **Semáforo Anti-Colisión IDE (`.alpha-data/ide-locks.json`) en puente VS Code MCP:** bloqueo/coordinación de ediciones desde VS Code con parches quirúrgicos y retorno inmediato de diagnósticos (`postEditDiagnostics`).
- [x] **Parches verificados automáticos con `tsc` en el flujo MCP:** comprobación automática opcional con `tsc --noEmit` tras guardar ediciones TypeScript vía `vscode_edit_code` (`runTypecheck`, ajuste en VS Code `alphaBridge.autoTypecheckAfterEdit` y selector en Marketplace Desktop).

### 2. Endurecimiento de Seguridad ("Blindaje Máximo Propio" → Nivel Empresa)
- [x] **Cifrado de Secretos en Reposo (`apps/desktop/main/secret-vault.js`):** cifrado con `electron.safeStorage` (Windows DPAPI) y migración atómica con saneamiento hacia el renderer.
- [x] **Escape HTML / Anti-XSS, Hardening Electron y Anti-Prompt Injection:** saneamiento de Markdown/HTML en burbujas y PDFs, `ipc-security.js`, aislamiento en `bootWindow`/`renderWin`, host local fijado a `127.0.0.1` y etiquetado de contenido externo no confiable (`turnTaintRegistry`).
- [x] **Cuota Persistente, Multi-Dispositivo por Plan, Modo Emergencia y Anti-Fuerza Bruta en `cloud/gateway/src/index.ts`:** límites de dispositivos vinculados en `shared/plans-config.ts` (`Seed`: 1, `Pulse`: 2, `Enterprise`: 5, `Core`: ilimitado), comprobación `X-Alpha-Device-Id`, cuotas diarias/semanales en Cloudflare KV (`ALPHA_TOKENS_KV`), bloqueo por intentos fallidos, revocación/desvinculación (`/v1/token/self-revoke`, `/v1/admin/tokens/unlink-device`) y `emergency-mode.ts` con congelación de herramientas.
- [x] **Alpha Móvil Nativo en Android (`apps/mobile`, `v0.1.11`):** logotipo móvil exclusivo, **recordatorios hablados por voz** (`AlphaReminderSpeakerService` `mediaPlayback` + `ReminderSpeechHelper` diciendo `«Oye [Nombre]: ...»`, respetando silencio salvo auriculares/Bluetooth, además de detección local instantánea `"avísame en X minutos / a las HH:mm"`), verificación universal de números y contactos en **Google, almacenamiento del teléfono y tarjetas SIM** (`PhoneLookup` + normalización `+34`/`0034`), llamadas 100 % manos libres (`LocalVoiceCommandRouter`, `SpanishPhoneNumberParser`, auto-llamada indicando nombre real y confirmación + edición + guardado rápido `"guárdalo como..."`), control de **batería sin restricciones**, **memoria compartida PC ↔ Móvil**, escucha continua en segundo plano con filtro `"Alpha..."`, firma Release permanente y **auto-actualizador integrado**.
- [x] **Lista Blanca Estricta en `ShellExecutor`:** entorno mínimo sanitizado y validación de ejecutables con política `shell-policy.ts`.
- [ ] **Modo Empresa sin Terminal + Audit Log inmutable y 100 % Local:** perfil corporativo con `shell_execute` desactivado salvo perfil IT, registro auditable inmutable y modo 100 % offline (Ollama + Whisper + síntesis local).

---

## 🌱 Bienestar, Acompañamiento Humano y Contactos de Confianza (Futuro — v1.x)

- [ ] **Módulo Opcional de Cuidado Cotidiano (`Bienestar & Rutinas`):**
  - Activación 100 % voluntaria y revocable en cualquier momento por el usuario (*"Alpha, no me controles"* / `userConsents`), enfocada en pausas saludables, descanso, hidratación, medicación/mediciones y alivio de carga mental.
- [ ] **Pasarelas de Salud y Wearables en Fase Móvil (`v1.0.1`):**
  - Integración futura con **Health Connect (Android)**, **Apple HealthKit (iOS)** y pasarelas compatibles de glucómetros/sensores (p. ej. CGM) para resumir evolución al usuario o generar informes limpios para su médico, utilizando reglas duras deterministas para alertas de umbral y **sin sustituir jamás el diagnóstico médico**.
- [ ] **Puente Humano Real y Contacto de Confianza:**
  - Detección empática de sobrecarga, aislamiento o señales de alerta sin dar consejos médicos ni sustituir apoyo profesional: actuar como **puente hacia personas reales** (sugerir hablar con un **Contacto de Confianza** previamente autorizado por el usuario y facilitar acceso directo a líneas profesionales como el **024** o emergencias).

---

## 🚀 Plan Maestro por Tandas (Hacia la Alpha Única)

### ⚡ Tanda 1 (`v0.3.0` · Automatización en 1 Frase, WhatsApp Automático y Flujos Móvil → PC)
- [x] **Cadena Multi-Paso en 1 Frase con Confirmación Única:** planificador que lee Gmail/documentos, prepara Excel/Word/PDF, agenda citas en Calendar/Notion y muestra **1 sola tarjeta resumen** para aprobar todo junto (**OK**).
- [x] **WhatsApp Automático Dual (`Personal Android + Empresa API`):**
  - *Vía A (WhatsApp Personal en Android):* Servicio de Accesibilidad opt-in para pulsar *Enviar* automáticamente tras tu confirmación (incluyendo PDFs).
  - *Vía B (Empresa / Oficial):* Conector **WhatsApp Cloud API (Meta)** en Marketplace para envío silencioso con 0 % riesgo de baneo.
- [x] **Ticket / Factura / Audio + Fotos en Móvil → Excel o Dosier PDF en PC:** foto de ticket → inserta fila con fórmulas reales en `Gastos.xlsx`; audio desordenado + fotos de visita/obra → dosier corporativo PDF paginado con logotipo enviado al móvil.
- [x] **Cápsula Post-Llamada (`15s tras colgar` en Android):** tras finalizar una llamada de trabajo, captura acuerdos por voz y crea recordatorio, nota en Notion o fila en Excel al instante.
- [x] **Widget Android (`1×1` / `4×1`) + Modo Conducción:** botón directo en escritorio del teléfono para *Hablar* o *Resumen del día* + lectura manos libres con auriculares/coche.

### 🧠 Tanda 2 (`v0.3.0` · Cerebro Vivo `Alpha Academy`, Escudo y Veracidad)
- [x] **UI de Alpha Academy (`Manual Vivo del Negocio`):** consola Desktop y consulta Android sobre [academy-manager.ts](./core/knowledge/academy-manager.ts) para cargar tarifas/reglas/PDFs de empresa con cola humana **Aprobar / Editar / Rechazar**.
- [x] **Clonador de Estilo Propio + Simulador de Negociación:** redacción idéntica a tu cadencia real (`User Model` sobre correos autorizados) + modo entrenamiento (*Roleplay*) de cliente difícil usando tus tarifas reales.
- [x] **Máquina del Tiempo de Oficina (`Diff + Deshacer Real`):** micro-snapshots cifrados previos a cada edición en Excel/Word/PDF para ver cambios celda/párrafo a párrafo y revertir en 1 clic (con log SHA-256).
- [x] **Detector de Contradicciones, Auditor de Trampas PDF y Escudo Anti-Suplantación (`IBAN Check`):** cruzar presupuestos/correos/PDFs de distintas personas buscando incoherencias, comparar contratos entrantes contra borradores previos y alertar si un IBAN/remitente no coincide con facturas históricas.
- [x] **Modo Consejo de Expertos (`Enjambre 3-Perspectivas`):** analizar decisiones o contratos desde 3 roles enfrentados (*Financiero · Legal/Riesgos · Estratega*) entregando un veredicto único de 1 página.
- [x] **Traductor de Letras Pequeñas y Multas:** enfocar cartas legales/burofax/pólizas para extraer en 3 líneas qué exigen, importe, fecha límite (calendarizado automático) y borrador de alegación/recurso en Word/PDF.

### 🎨 Tanda 3 (`v0.3.0` · Lienzo Vivo, Radar Proactivo y Piloto Guiado)
- [x] **Lienzo Vivo (Mini-Apps Interactivas dentro del Chat PC + Móvil):** renderizar calculadoras con sliders, comparadores visuales, tableros Kanban y checklists interactivas en el propio chat exportables a PDF/Excel.
- [x] **Agentes Autónomos Programados (`Misiones en Segundo Plano`):** reglas en lenguaje natural con horario/días (*"cada lunes 08:00 revisa facturas, cruza Gmail y manda PDF resumen"*) con interruptor ON/OFF e historial.
- [x] **Preparación Proactiva en Bandeja, Radar de Olvidos Mensuales y Radar de Suscripciones:** dejar borradores listos ante descuadres, detectar facturas recurrentes olvidadas del mes y cazar pagos duplicados o subidas de cuota.
- [x] **Piloto Visual Windows sobre Apps sin API (`Computer Use` Seguro):** mirar ventana autorizada y ejecutar clics/teclado guiados paso a paso (p. ej. ERPs antiguos, portales sin API) con confirmación y freno de emergencia instantáneo.
- [x] **Auto-Skills en 1 Clic (`Creador de Superpoderes`):** describir un flujo repetitivo en español para guardarlo como herramienta reutilizable en tu Marketplace local (y compartible en equipo en Enterprise).

### 📡 Tanda 4 (`v0.3.3` · Omnipresencia Física PC ↔ Móvil, Cámara y Voz Real · **PAUSADA**)
> *Estado: PAUSADA temporalmente por decisión del fundador.*
- [ ] **Relevo Vivo PC ↔ Móvil + Ventana Adaptada (`App-Cast` Táctil):** pulsar *«Pasar al móvil»* heredando el documento abierto del PC, viendo una vista táctil adaptada de ventanas clave sin RDP incómodo, y retomando en Windows al volver.
- [ ] **Chivato Silencioso en Directo + Intérprete Presencial Cara a Cara:** tarjeta muda de datos reales en vivo durante llamadas/reuniones + traducción bilingüe automática en mesa con acta dual.
- [ ] **Cámara Escáner Directo → Formulario PC + Firma Visual Móvil → Estampado PDF:** rellenar Excel/Word del ordenador mirando papeles en tu mesa y estampar tu firma manuscrita limpia en PDFs del PC desde la calle.
- [ ] **Memoria Espacial con Cámara, Escáner Tarjetas/QR y Copiloto en Tienda Física:** recordar dónde guardaste cosas por foto (*"¿dónde dejé los cables?"*), dar de alta contactos/Notion desde tarjetas de visita y comprobar compatibilidad con tu inventario en tienda.
- [ ] **Podcast Interactivo de PDFs (`Barge-in`) + Grabación Offline sin Cobertura:** interrumpir con preguntas habladas la lectura de informes largos y reanudar en el punto exacto; grabar notas en sótanos/carretera para procesar al recuperar red.
- [ ] **Sensores Contextuales Locales en Android (`Geofence Opt-in`):** recordatorios y rutinas disparados al entrar o salir de sitios concretos sin rastreo en nube.

### 🛡️ Tanda 5 (`v0.4.0` · Blindaje Total, Privacidad y Memoria Visual · **PAUSADA**)
> *Estado: PAUSADA temporalmente por decisión del fundador.*
- [ ] **Memoria Fotográfica Local del PC (`OCR Timeline Cifrado Opt-in`):** recordar texto visto en pantalla días atrás (*"¿qué empresa miré ayer junto a Excel?"*) 100 % en local con auto-borrado configurable.
- [ ] **Modo Discreto (`Búnker Visual`) al Compartir Pantalla + Conserje de Descargas/Escritorio:** ocultar chats y recuerdos privados al compartir pantalla en 1 clic; ordenar `Escritorio/Descargas` y buscar archivos por descripción visual (*"el PDF azul del seguro"*).
- [ ] **Recuperar Proyectos Abandonados + Pasaporte de Proyecto en 1 ZIP/PDF:** reconstruir carpetas viejas caóticas en 15s (última versión, pendientes y precios) y empaquetar proyectos enteros con portada ejecutiva para clientes.
- [ ] **Modo 100 % Offline en 1 Clic + Modo Empresa sin Terminal + Audit Log SHA-256:** conmutación total a Ollama + Whisper + voz local, bloqueo de `shell_execute` para puestos no técnicos y trazabilidad criptográfica.
- [ ] **Separación Trabajo / Personal por Dual-SIM + Alpha Concierge (`Atención 24/7 con Academy`):** aislar contextos por línea SIM y permitir en Enterprise atención externa controlada usando solo reglas aprobadas con paso rápido al móvil ante dudas.

### 🌱 Tanda 6 (`v0.4.0` · Continuidad, Bienestar y Acabado Final)
- [x] **Director Anti-Burnout y Ritmo de Energía (`Opt-in Local`):** detectar maratones de trabajo/reuniones sin pausas y proponer reorganización equilibrada de bloques y descansos en Calendar.
- [x] **Bóveda de Continuidad / Legado Digital Cifrado:** paquete operativo cifrado con guía de cuentas activas, facturación y desbloqueo por frase de 12 palabras para una persona de confianza ante imprevistos graves.
- [x] **Holo-HUD en Actualizaciones Windows + Modo Sencillo Ultra-Limpio (Mayores) + Firma Authenticode.**
