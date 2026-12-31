# Historial de Cambios (`CHANGELOG.md`)

Registro cronológico basado en las etiquetas (`git tag`) y confirmaciones verificadas del repositorio. Las funciones clasificadas como experimentales o parciales se señalan de forma explícita.

---

## En desarrollo (`main` tras `v0.4.0`)

### Endurecimiento de seguridad, estabilidad y pruebas (`Red Team` / CI)
- **Protección de rutas Win32/NTFS (`path-guard.ts`):** rechazo explícito de flujos alternativos NTFS (`::$DATA`, `:$DATA` o `:` tras la unidad) y segmentos con puntos o espacios finales en rutas sensibles, workspace y núcleo inmutable.
- **Guarda segura para IPC directo de archivos (`safe-direct-ipc.ts`):** validación de `EmergencyMode`, bloqueo de scripts/binarios y snapshot previo en `TimeMachine` para `fs-write-file` y `fs-delete`.
- **Esquemas Zod en canales IPC modernos (`ipc-security.js`):** validación de cargas para `auth-gate-*`, `continuity-vault-*`, `shield-analyze`, `financial-radar-scan`, `academy-*`, `missions-*`, `custom-skills-*`, `time-machine-*`, `office-preview-file`, `office-update-excel-cell`, `whatsapp-cloud-*`, etc.
- **Sellado DPAPI opcional de `AuthGate` y cabecera de dispositivo Desktop:** soporte `PreSessionAuthService.setStorageCodec` (`authGateSealedV1` con `electron.safeStorage` en Escritorio) y envío de `X-Alpha-Device-Id` en `GoogleAuthentication` y `GoogleAIProvider` hacia el Cloud Gateway.
- **Estabilidad Desktop, dependencias y Android Post-Call:** corregido el alcance de variables en `security-emergency-unfreeze` y añadido paro de `scheduledMissionsService` en emergencia; `sandbox: true` en `HoloUpdateHudWindow`; declarados `sharp` y `@napi-rs/canvas` en `package.json`; temporizador coroutine real de `15 s` en `triggerPostCallCapsule` (`AlphaAppViewModel.kt`); y nueva suite `core/security-os/tests/red-team.test.ts` integrada en el workflow Windows de CI.
- **Automatización continua Red Team y auto-auditoría de solo lectura:** nuevo runner unificado `scripts/run-security-tests.js` con scripts `test:redteam` / `test:security` / `test:docs` en `package.json`, workflow continuo `.github/workflows/security-redteam.yml` (`push`, `pull_request` y ejecución diaria programada + tests Android) y herramienta de diagnóstico aislada `security_redteam_audit` sin capacidad de escritura sobre el núcleo.
- **Caja Negra con identificación exacta de dispositivo, alcance y token de soporte:** Desktop (`diagnostics-collector.ts`) y Android (`AlphaGatewayClient.kt`) adjuntan `deviceId` y `deviceName` al reportar fallos; el Gateway sella en reposo el token del cliente en Cloudflare KV (`ts1.*`, `AES-256-GCM` derivado de `ALPHA_ADMIN_SECRET`) y únicamente `GET /v1/admin/telemetry` lo descifra junto al usuario vinculado, nota de token y clasificación de alcance (`Aislado`, `Multi-dispositivo` o `General`).
- **Holo-HUD también al actualizar (`--updated` / delta):** `AlphaHoloInstaller.cs` distingue `--updated` sin `/S` para mostrar la interfaz Holo-HUD en actualizaciones completas automáticas (manteniendo `/S` para passthrough silencioso), `app-auto-updater.js` delega en ese flujo y `delta-updater.js` incorpora progreso visual WPF opcional (`-ShowHud`) durante parches incrementales.
- **Verificación automática con `tsc --noEmit` en VS Code MCP:** nuevo corredor local seguro en `apps/vscode-bridge/src/tsc-runner.ts` conectado a `vscode_edit_code` (`runTypecheck`, ajuste `alphaBridge.autoTypecheckAfterEdit` y opción en el Marketplace de Escritorio) para validar proyectos TypeScript con `tsconfig.json` tras guardar parches.
- **Organización de hoja de ruta:** marcadas como pausadas temporalmente la Tanda 4 y la Tanda 5 en [ALPHA_TODO.md](./ALPHA_TODO.md) y [ROADMAP.md](./ROADMAP.md).

---

## `v0.4.0` (2026-12-30)

### Novedades
- **Modo Sencillo Ultra-Limpio (Windows y Android):** vista opcional de alto contraste, letras ampliadas y botones directos con salida rápida (`easyModeEnabled`, `EasyModeMobileStage`).
- **Director Anti-Burnout y Ritmo de Energía (`Opt-in Local`):** análisis opcional (`anti-burnout-director.ts`, herramienta `wellbeing_anti_burnout_audit`) sobre recordatorios locales, Google Calendar e histograma horario, apagado por defecto y desactivable con la frase `"Alpha no me controles"`.
- **Bóveda de Continuidad / Legado Digital Cifrado:** módulo local cifrado con `scrypt` + `AES-256-GCM` (`continuity-vault.ts`), confirmación puntual obligatoria en herramientas (`seal`/`unlock`) y panel en Escritorio (`AlphaEnterpriseHubModal`).
- **Holo-HUD en actualizador Windows + firma Authenticode condicional:** ventana transparente `holo-update-hud.js` durante descargas de `app-auto-updater.js`, instalación silenciosa `quitAndInstall(true, true)` y soporte condicional de `signtool.exe` en `wrap-holo-installer.js` y CI cuando exista secreto `WIN_CSC_LINK_BASE64`.

### Correcciones e infraestructura
- Corregida la validación de esquema en `electron-builder 26.18.0` eliminando `win.publisherName` y exportando `CSC_KEY_PASSWORD` solo cuando hay certificado en CI (`fffd414`).
- Pruebas añadidas: `core/action-os/tests/tanda-6.test.ts` y test `easyModePreferencePersistsAndTogglesCleanly` en `AlphaAppViewModelTest.kt`.

---

## `v0.3.0` (2026-12-29)

### Novedades
- **Cadena multi-paso con confirmación global (`chain_plan_execute`):** planifica secuencias de herramientas solicitando confirmación única cuando hay mutaciones o acciones externas.
- **WhatsApp Business Cloud API y automatización opcional en Android:** conector oficial Meta Graph `v21.0` (`whatsapp-executor.ts`) en Desktop y envío automático *experimental* asistido por Servicio de Accesibilidad en Android (`AlphaWhatsAppAccessibilityService`).
- **Ticket / Dosier móvil → PC:** envío guiado de foto de ticket a filas Excel y creación de dosieres PDF paginados.
- **Android Widget, Cápsula Post-Llamada y Modo Conducción:** widget `4x1` en escritorio Android, detección de fin de llamada (`PostCallWatcher`, *parcial: sin auto-cierre a 15s*) y botón ampliado con voz en Modo Conducción (*parcial: sin Android Auto*).
- **Alpha Academy, Máquina del Tiempo y Lienzo Vivo:** gestión de reglas con cola humana (`academy-store.ts`), clonador léxico de estilo, snapshots SHA-256 pre-escritura (`time-machine.ts`) y widgets interactivos en chat (`LiveCanvasWidget`, `MobileLiveCanvasCard`).
- **Misiones Programadas, Auto-Skills, Escudos y Radar:** tareas programables (`scheduledMissionsService`), skills reutilizables (`customSkillsRegistry`), validación IBAN MOD-97 + regex + plantillas legales (*parcial: escudos de disco limitados a texto plano*) y **Piloto Visual Windows** (*experimental* por coordenadas).

---

## `v0.2.3` (2026-12-28)
- **Rediseño del HUD móvil Android:** cabecera en dos niveles, acceso directo a `PC`, buscador remoto y pestañas diferenciadas de ajustes (`Esencial`, `Móvil y App`, `Ayuda y Plan`) según el plan activo.

## `v0.2.2` (2026-12-28)
- **Transferencia efímera de documentos PC → Móvil:** subida segura al relay `/v1/bridge/file` hasta `20 MiB` (TTL `900 s`, bloqueo de ejecutables) y descarga a caché privada Android con botones *Abrir* y *Compartir*.

## `v0.2.1` (2026-12-28)
- **STT con Groq Whisper + glosario + pre-búfer móvil:** transcripción vía `whisper-large-v3-turbo` con refuerzo de glosario (`vocabulary-priming.ts`) y *Dictado Alta Precisión* opt-in en Android con pre-búfer de 400 ms (consumiendo 1 petición de cuota por turno).

## `v0.2.0` (2026-12-27)
- **Vista previa Office en vivo, Modo Reuniones y Resumen del día:** visor lateral Excel/Word/PDF en Escritorio, traducción de fórmulas españolas (`=SUMA`→`=SUM`), extractor de acuerdos de reunión (`meeting-service.ts`) y rutinas diarias (`routine-briefing-service.ts`) en Windows y Android.

## `v0.1.24` (2026-12-27)
- **Puente en vivo PC ↔ Móvil por WebSocket:** Durable Object `BridgeRelayDO` en Cloudflare Workers, respuestas en streaming hacia móvil y tarjetas remotas de aprobación en 1 toque.

## `v0.1.20` – `v0.1.22` (2026-12-27)
- Mejoras de fiabilidad en el aplicador incremental de parches Windows (`delta-updater.js`, hash de `prisma/schema.prisma`, relanzamiento por `wscript.exe`/PowerShell) y corrección de rutas `brain-os` en el puente remoto. *(Nota: el paso 9 de `scripts/tests/delta-updater.test.js` depende de procesos desacoplados que pueden fallar en sandboxes restringidos).*

## `v0.1.16` – `v0.1.17` (2026-12-26)
- **Actualizador incremental delta SHA-256 en Windows** (`delta-updater.js`) y **rotación ante cuotas 429 con respaldo Groq / OpenRouter**.

## `v0.1.12` – `v0.1.15` (2026-12-25 – 2026-12-26)
- **Adaptación emocional conversacional opt-in en RAM**, **filtro acústico de voces lejanas** (*experimental*) y **puente MCP local para Visual Studio Code** (`apps/vscode-bridge`) con semáforo anti-colisión `.alpha-data/ide-locks.json`.
- Mejoras visuales en renderizado, estabilidad de compilación Android y ajustes de empaquetado.

## `v0.1.8` – `v0.1.11` (2026-12-24 – 2026-12-25)
- **Android:** recordatorios hablados con respeto de modo silencio salvo auriculares/Bluetooth (`v0.1.11`), búsqueda universal en Google/dispositivo/SIM con guardado rápido (`v0.1.10`), llamadas por voz con parser numérico español, tarjeta de optimización de batería y memoria compartida PC ↔ Móvil (`v0.1.9`), escucha en segundo plano con filtro por palabra clave y auto-actualizador APK (`v0.1.8`).

## `v0.1.5` – `v0.1.7` (2026-12-23 – 2026-12-24)
- **Lanzamiento inicial de Alpha Móvil en Android:** Modo Voz, streaming SSE, Dual-SIM, servicio en segundo plano y bloqueo biométrico (`v0.1.6`), correcciones de permisos 16-bit, queries Dual-SIM y caja de errores (`v0.1.7`), más límites por plan en Gateway (`v0.1.5`).

## `v0.1.0` – `v0.1.4` (2026-12-19 – 2026-12-23)
- **Base Escritorio Windows + Gateway:** AuthGate con 12 palabras, Cloudflare Gateway KV/HMAC, suite Office (`exceljs`, `docx`, `pdfkit`), conectores Google Workspace OAuth PKCE y Notion Sync, voz TTS neural, cifrado DPAPI (`secret-vault.js`), contención de rutas (`path-guard.ts`), **clonación visual experimental de PDF** (`v0.1.4`) y documentación pública inicial.
