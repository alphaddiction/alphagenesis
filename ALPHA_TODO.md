# ALPHA GENESIS LAB — COSAS QUE HACER (ROADMAP Y PENDIENTES)

> **Estado del E-commerce:** PAUSADO por decisión del fundador (su backlog específico permanece preservado en [PENDIENTES.md](./PENDIENTES.md)).  
> **Última actualización:** 2026-12-11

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
- [ ] **Alpha Cloud Voice Gateway (Producción sin instalaciones externas):**
  - Crear un `TTSOrchestrator` modular (`system` / `voicestudio-local` / `alpha-cloud`) para que el usuario final **no tenga que instalar programas externos** (ni VoiceStudio, ni Python, ni Whisper).
  - **Biblioteca de voces por plan:** servir catálogo de voces según suscripción (Free/Básico vs Pro/Empresa) desde el backend de Alpha.
  - **Clonación en la nube sin descargas:** reutilizar la captura de 10s en Alpha enviando el audio al backend de Alpha (respaldado por API comercial o GPU propia con Docker/OmniVoice), aplicando límites por plan y verificación de consentimiento.

---

## ⚙️ Infraestructura, Boot y Actualizaciones

- [x] Comprobación previa al arranque en `scripts/preflight-updater.js` (dependencias críticas, cliente Prisma y auto-actualización de Electron desde npm antes de abrir la app).
- [x] Botón de cierre limpio (`Salir`) y liberación automática de procesos/puerto `3001`.
- [x] Empaquetado instalable Windows (`electron-builder` NSIS en `electron-builder.json`) y canal de actualizaciones remotas con `electron-updater` (`apps/desktop/main/app-auto-updater.js`, `latest.yml` con hash `SHA-512`).
- [ ] Firma comercial de código Windows (Authenticode) para evitar aviso de SmartScreen en el instalador.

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

## 🔌 Marketplace de Plugins y Conectores Externos (Futuro — v1.x)

- [ ] **Sistema modular de Plugins / Conectores MCP y Registry dinámico:**
  - Sustituir la vista previa actual de `Marketplace de Plugins` (marcada como **Próximamente** en `src/app/alpha/page.tsx`) por un instalador real de extensiones con permisos granulares por conector en `ActionToolBridge`.
- [ ] **Conector `Notion Sync` (API / OAuth de Notion):**
  - Sincronización bidireccional de objetivos, notas y tableros (`notion_search`, `notion_read_page`, `notion_create_item`, `notion_update_status`), incluyendo crear tareas o eventos por voz dentro de bases de datos de Notion / Notion Calendar.
- [ ] **Conector `Google Calendar Sync` (Calendario y Reuniones por Voz):**
  - Autorización OAuth para consultar agenda y crear/modificar eventos directamente por voz o chat (`calendar_list_events`, `calendar_create_event`) al decirle a Alpha cosas como *"apúntame tal día a tal hora una reunión"*.
- [ ] **Otros conectores de productividad (Futuro):**
  - Integraciones opcionales bajo demanda (Gmail, Google Drive, GitHub avanzado, domótica, etc.) sin engordar el núcleo base.
