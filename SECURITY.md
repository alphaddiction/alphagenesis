# Seguridad, Permisos y Privacidad (`SECURITY.md`)

Este documento describe los controles implementados hoy en el repositorio de **Alpha Genesis**, qué protegen, cómo almacenan los datos y **qué limitaciones reales tienen**. Ninguna de estas medidas debe interpretarse como una garantía absoluta de seguridad, detección de fraude o inmunidad total frente a ataques locales o de ingeniería social.

---

## 1. Modelo de permisos (`CapabilityPolicyEngine` y `ShellPolicy`)

Todas las llamadas a herramientas ejecutadas por el asistente pasan por [policy-engine.ts](./core/security-os/policy-engine.ts) y [action-tool-bridge.ts](./core/action-os/bridge/action-tool-bridge.ts).

### Acciones permitidas sin confirmación (`allow`)
- **Lectura e inspección dentro del alcance autorizado:** listar o leer archivos del workspace (`filesystem_list`, `filesystem_read`), leer documentos Office (`office_read_document` hasta `25 MB`), buscar documentos en carpetas autorizadas de usuario (`document_find_user_file`), consultar contexto/errores en VS Code (`vscode_*` en solo lectura), consultar Notion/Google Calendar/Gmail en modo lectura y consultar el estado del puente o calendario.
- **Creación de archivos y carpetas nuevos no ejecutables dentro del workspace autorizado:** escribir archivos nuevos (`filesystem_write` si no existe y no es script/ejecutable), crear subcarpetas dentro del workspace (`filesystem_create_folder`) y crear libros Excel/Word/PDF nuevos (`office_create_*`, `office_append_expense_row` cuando el archivo aún no existe).
- **Comandos de terminal en lista blanca de solo lectura:** únicamente cuando el turno no está marcado como contaminado y el comando no contiene metacaracteres ni redirecciones: `git status|diff|log|branch|show|rev-parse` (bloqueando flags peligrosos como `-c`, `--exec`, `--upload-pack`) y `node` / `npm` con `-v` / `--version`. Se ejecutan con `execFile` sin intérprete de shell, rutas de sistema fijas y variables de entorno filtradas ([shell-policy.ts](./core/security-os/shell-policy.ts)).
- **Cadenas multi-paso sin acciones sensibles (`chain_plan_execute`):** si todos los pasos del plan son `allow` y el número de pasos no excede el tope (`1..8`).
- **Auditoría Red Team de solo lectura (`security_redteam_audit`):** ejecuta comprobaciones de seguridad en entorno temporal/aislado o *smoke* sin estado en [redteam-audit.ts](./core/security-os/redteam-audit.ts), bloqueándose si `EmergencyMode` está activo y sin permiso para modificar código del núcleo.

### Acciones que requieren confirmación (permitiendo aprobación por sesión si el turno está limpio)
- Crear o actualizar eventos en Google Calendar, crear o actualizar páginas en Notion, capturar pantalla (`screen_capture_analyze`), editar código en VS Code (`vscode_edit_code` cuando `previewOnly !== true`), activar o editar misiones programadas y auto-skills, o exportar actas a Notion/Calendar.

### Acciones que siempre exigen confirmación puntual única (`allowSession: false`)
- Sobrescribir o modificar archivos existentes (`filesystem_write` existente, actualizaciones en `office_*` o `meeting_minutes` existente).
- Escribir archivos con extensiones de script o binarios ejecutables (`SCRIPT_OR_BINARY_EXTENSIONS`).
- Leer documentos de usuario en Escritorio/Documentos/Descargas fuera del workspace o crear carpetas fuera del workspace raíz autorizado.
- Ejecutar cualquier comando `shell_execute` fuera de la lista blanca (o en lista blanca si el turno está contaminado), protegido mediante un permiso criptográfico efímero de un solo uso con validez de **30 segundos** (`issueShellApprovalGrant`).
- Enviar correos (`google_gmail_send`), borrar eventos de Calendar, enviar mensajes por WhatsApp (`whatsapp_send_message`), abrir enlaces externos (`open_external_url`, restringido a `http`/`https`), controlar la UI de Windows (`desktop_ui_inspect`, `desktop_ui_act`), restaurar versiones en Máquina del Tiempo (`office_time_machine_undo`), aprobar/rechazar/importar reglas en Academy, sellar o abrir la Bóveda de Continuidad (`seal`/`unlock`), lanzar cadenas multi-paso que contengan algún paso con confirmación, y usar `clipboard_write`, `google_gmail_create_draft` o `send_file_to_mobile` cuando el turno contiene datos externos no confiables.

### Acciones bloqueadas de forma determinista (`deny`)
- Reglas `HARD_BLOCK_RULES` en [shell-policy.ts](./core/security-os/shell-policy.ts): comandos ofuscados (`-EncodedCommand`, `IEX`), descarga y ejecución remota, exfiltración de red, borrados destructivos (`rm -rf`, `format`, `diskpart`, `del /f|s|q`), persistencia en registro/tareas/servicios, `runas`, consulta de credenciales y mutaciones sobre el núcleo protegido.
- Mutación o lectura de rutas bloqueadas en [path-guard.ts](./core/security-os/path-guard.ts) (ver sección 5).

---

## 2. Almacenamiento local y cifrado

### En Windows (Escritorio)
- **Secretos de configuración ([secret-vault.js](./apps/desktop/main/secret-vault.js)):** las claves de API y tokens conectados (`apiKey`, `groqApiKey`, `openRouterApiKey`, `cloudGatewayToken`, `notionToken`, `googleClientSecret`, `googleAccessToken`, `googleRefreshToken`, `vscodeBridgeToken`, `whatsappCloudToken` y credenciales administrativas) se cifran mediante `electron.safeStorage` (**Windows DPAPI**) bajo `encryptedSecrets` en `config.json`. Los ficheros temporales `.tmp` y `.pre-vault.bak` pasan por escritura atómica y sobrescritura con ceros (hasta `16 MiB`) antes de borrarse. Si `safeStorage` no está disponible, los secretos nuevos solo permanecen en memoria RAM durante la sesión.
- **Puerta de acceso local ([pre-session-auth.ts](./core/identity-os/auth-gate/pre-session-auth.ts)):** en `%APPDATA%\alpha-addiction\auth-gate.json` se guardan hashes `scrypt` (salt de 16 bytes, clave de 64 bytes) para contraseña y frase de recuperación de 12 palabras (comparados con `timingSafeEqual`), y hash SHA-256 para tokens locales. En Escritorio Electron, cuando `electron.safeStorage` (**Windows DPAPI**) está disponible, el contenido completo del archivo se sella además bajo `authGateSealedV1` mediante `PreSessionAuthService.setStorageCodec`.
- **Bóveda de Continuidad ([continuity-vault.ts](./core/security-os/continuity-vault.ts)):** cifra el archivo `alpha-legacy-vault.enc.json` usando `scryptSync` (`N=16384, r=8, p=1`, salt aleatorio de 32 bytes) y `AES-256-GCM` (IV de 12 bytes + `authTag`). Los datos sensibles de cuentas e instrucciones no se escriben en claro en ese archivo, sino que solo se descifran temporalmente en memoria cuando se introduce la frase correcta.
- **Máquina del Tiempo ([time-machine.ts](./core/security-os/time-machine.ts)):** crea micro-copias de respaldo locales verificadas con SHA-256 (hasta `250` copias de hasta `25 MiB` cada una) antes de escrituras gestionadas por herramientas de `ActionToolBridge`, actualizaciones de celdas en Excel ([office-preview-service.ts](./core/action-os/executors/office-preview-service.ts)) y operaciones directas IPC protegidas por [safe-direct-ipc.ts](./core/filesystem-os/safe-direct-ipc.ts) (`fs-write-file`, `fs-delete`).

### En Android
- **Almacén cifrado ([SecureSessionVault.kt](./apps/mobile/app/src/main/kotlin/com/alphagenesis/mobile/security/SecureSessionVault.kt)):** cifra la configuración de sesión/token, el historial reciente de conversación (máximo 60 mensajes) y la caché offline de recuerdos compartidos (máximo 60 elementos) con `AES/GCM/NoPadding` usando una clave simétrica de 256 bits en **Android KeyStore**.
- **Copias del sistema desactivadas:** el manifiesto fija `android:allowBackup="false"` y excluye `alpha_secure_vault.xml` en `backup_rules.xml` y `data_extraction_rules.xml`.
- **Bloqueo biométrico opcional:** mediante `BiometricPrompt` del sistema operativo si el dispositivo dispone de biometría o credencial segura y el usuario activa el ajuste.
- **Archivos temporales del PC:** los documentos transferidos desde Windows se guardan en la caché privada de la app (`cacheDir/pc-docs`) únicamente mientras se visualizan o comparten.

---

## 3. Gestión de tokens, revocación y Kill-Switch

- **Tipos de token en Gateway ([cloud/gateway/src/index.ts](./cloud/gateway/src/index.ts)):** tokens administrados en Cloudflare KV (`tok:<sha256>`, con soporte de límite de dispositivos y revocación individual), tokens firmados HMAC (`ALPHA-S1.*`, revocables vía `tokrev:*` en KV) y tokens estáticos de entorno (no soportan revocación individual ni límite por dispositivo).
- **Límite por dispositivos y fuerza bruta:** el Gateway aplica bloqueo por IP tras **5 fallos consecutivos en 15 minutos** (`429` durante 15 minutos) en `/v1/activation/redeem` y `/v1/admin/*`, y limita el número de `deviceId` autorizados por plan (`1` en Seed, `2` en Pulse, `5` en Enterprise) cuando el cliente envía la cabecera `X-Alpha-Device-Id`.
- **Desvinculación:** en Android se puede desvincular únicamente el teléfono (`deviceOnly = true`) o revocar el token; en Escritorio existe desactivación del puente remoto y modo emergencia.
- **Botón de Emergencia / Kill-Switch ([emergency-mode.ts](./core/security-os/emergency-mode.ts)):** congela en memoria todas las herramientas, cancela aprobaciones pendientes, detiene subprocesos de shell, cierra puentes y temporizadores activos, desactiva la escucha continua y solicita `POST /v1/token/self-revoke` al Gateway cuando hay red.

---

## 4. Protección de rutas, Electron e instrucciones externas no confiables

- **Contención de rutas ([path-guard.ts](./core/security-os/path-guard.ts)):** resuelve el ancestro real en disco (`fs.realpathSync`) antes de escribir para impedir escapes mediante enlaces simbólicos/junctions o `..`, rechaza flujos alternativos NTFS (`::$DATA`, `:$DATA` o `:` tras la unidad) y segmentos terminados en punto o espacio (`archivo.json. `, `preload.js.`). Bloquea rutas de sistema operativo, carpetas propias de configuración/datos de Alpha, perfiles de navegadores, `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, `.git/config`, `.env*` (excepto lectura de `.env.example`), ficheros de llaves (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.kdbx`, `*.jks`) y módulos internos del núcleo de Alpha.
- **Aislamiento de Electron ([main.js](./apps/desktop/main.js), [ipc-security.js](./apps/desktop/main/ipc-security.js), [holo-update-hud.js](./apps/desktop/main/holo-update-hud.js)):** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (tanto en la ventana principal como en el HUD de actualizaciones), `webSecurity: true`, `<webview>` bloqueado, apertura de ventanas nuevas bloqueada, cabeceras de seguridad en loopback (`127.0.0.1`), guardas en canales IPC comprobando origen, `mainFrame` y esquemas Zod en canales críticos y modernos (`auth-gate-*`, `continuity-vault-*`, `shield-analyze`, `financial-radar-scan`, `academy-*`, `missions-*`, `custom-skills-*`, `time-machine-*`, `office-preview-file`, `office-update-excel-cell`, `whatsapp-cloud-*`, etc.), bloqueo de scripts y comprobación de `EmergencyMode` + `TimeMachine` en `fs-write-file`/`fs-delete` vía [safe-direct-ipc.ts](./core/filesystem-os/safe-direct-ipc.ts) y renderizadores aislados sin JavaScript ni red para convertir HTML a PDF.
- **Defensas frente a instrucciones no confiables (`TurnTaintRegistry` en [policy-engine.ts](./core/security-os/policy-engine.ts)):** cuando en un turno se leen correos, webs, archivos ajenos o salidas de herramientas externas, el `requestId` queda marcado como contaminado en ese turno, se envuelven las salidas con etiqueta `_untrustedExternalData: true`, se anula la aprobación por sesión (`allowSession: false`) y herramientas como portapapeles, borradores de Gmail, transferencia móvil o comandos `git` de lectura pasan a exigir confirmación humana.

---

## 5. Limitaciones reales de estas protecciones

Conviene conocer con transparencia lo que este diseño **no** cubre hoy:

1. **Amenaza local en el mismo usuario de Windows:** Windows DPAPI (`safeStorage`), los archivos JSON locales y el estado en memoria **protegen frente a copias estáticas o herramientas del propio agente, pero no frente a malware o usuarios con acceso dentro de la misma sesión de Windows**. Igualmente, el borrado con ceros no asegura la eliminación física inmediata de bloques en unidades SSD modernas por *wear leveling*.
2. **Ejecución sin `safeStorage` y alcance local de `revokeAndLockWithSeed`:** en Escritorio con Electron activo `auth-gate.json` se sella bajo `authGateSealedV1` con `safeStorage` (DPAPI), pero si el servicio se ejecuta fuera de Electron sin códec de cifrado disponible los metadatos de estado (`locked`, `plan`, `role`, `activeSession`) quedan en JSON legible en disco (las contraseñas y frase semilla permanecen siempre hasheadas con `scrypt`). Asimismo, la función local *"Bloquear por Robo"* (`revokeAndLockWithSeed`) bloquea la copia local donde se ejecuta, no otros dispositivos remotos si no se revoca el token en el Gateway.
3. **Kill-Switch en memoria y tokens estáticos:** el bloqueo `emergencyModeManager.frozen` vive en RAM (se reinicia al reabrir la aplicación) y `/v1/token/self-revoke` no revoca tokens estáticos ni actúa si el dispositivo está completamente sin conexión.
4. **Alcance parcial de `TimeMachine` y módulos pasivos:**
   - Las escrituras/borrados directos IPC (`fs-write-file`, `fs-delete`) y la edición de celdas en Vista Office (`office-update-excel-cell`) validan rutas, respetan el Modo Emergencia y crean copia previa en `TimeMachine` (y `fs-write-file` bloquea scripts/binarios), pero no abren modal interactivo por cada clic de UI como las herramientas de `ActionToolBridge`; los comandos ejecutados con `shell_execute` siguen sin generar copia previa en `TimeMachine`.
   - En Escritorio, [google-authentication.ts](./core/ai-provider-os/providers/google/client/google-authentication.ts) y [google-provider.ts](./core/ai-provider-os/providers/google/services/google-provider.ts) envían `X-Alpha-Device-Id` al Cloud Gateway (`/v1/verify` y `/v1/gemini/*`); otros conectores externos directos no dependen de esa cabecera.
   - Los módulos `BehaviorSecurityService`, `DataSecurityService` y `IdentitySecurityService` de `core/security-os/` están registrados internamente pero no intervienen en la ejecución actual de herramientas.
5. **CSP en Electron:** Electron mantiene `script-src 'self' 'unsafe-inline'` en la ventana principal por compatibilidad con Next.js.
6. **Límites de prompt injection y verificación vocal:** ningún etiquetado heurístico ofrece protección total frente a *prompt injection* si un usuario confirma una acción propuesta tras leer un documento malicioso; además, `compareVoiceprints` ([acoustic-analyzer.ts](./core/voice/acoustic-analyzer.ts)) actúa en modo permisivo (*fail-open*) cuando la grabación es corta (`< 18` frames) o tiene baja relación señal/ruido (`SNR < 4.5 dB`).
7. **Entropía de la Bóveda de Continuidad:** la generación automática de frase de 12 palabras elige palabras de un diccionario propio de 48 palabras (`~67` bits de entropía teóricos, inferior al estándar BIP-39 de 2048 palabras); usa la frase completa o escribe una frase propia más larga si buscas mayor entropía. Si se pierde la frase de descifrado, **no existe puerta trasera para recuperar el contenido**.
8. **Actualizadores sin firma comercial por defecto:** sin certificado cargado en secretos de compilación (`WIN_CSC_LINK_BASE64`), el instalador Windows no lleva firma Authenticode (`verifyUpdateCodeSignature: false`), y los parches incrementales (`alpha-delta-manifest.json`) dependen de HTTPS y verificación SHA-256 (sin firma asimétrica separada del manifiesto).

---

## 6. Qué datos pueden salir del dispositivo y hacia qué servicios

| Qué sale | Destino | Cuándo ocurre |
| :--- | :--- | :--- |
| Prompts de chat, historial activo de sesión, fragmentos de documentos/imágenes adjuntos | Alpha Cloud Gateway (`workers.dev`) o directamente API de Google Gemini, Groq u OpenRouter | En cada consulta de chat IA (salvo comandos locales sin IA) |
| Audio grabado del micrófono (cuando usas STT en nube) y glosario corto de términos | Alpha Cloud Gateway (`/v1/stt/transcribe`), Groq Whisper API o Gemini Audio | Al usar dictado en nube o *Dictado Alta Precisión* en Android; **no** ocurre con comandos locales ni si usas Whisper Local ya instalado sin fallback cloud |
| Texto de respuestas para síntesis vocal en nube | Microsoft Edge TTS o Gemini TTS (vía Gateway/API) | Cuando seleccionas voces neuronales Edge o voces HD Gemini; **no** ocurre con TTS local del sistema o Voice Studio local |
| Estado mínimo de puente, archivos solicitados (`<= 20 MiB`, TTL 15 min) y hasta 60 recuerdos (`<= 500` chars) | Alpha Cloud Gateway (Cloudflare Workers / KV / Durable Object) | Solo si activas puente remoto PC ↔ Móvil o memoria compartida en el mismo token |
| Correos, eventos de agenda, páginas o mensajes explícitos | Google Workspace API, Notion API o Meta WhatsApp Cloud API | Solo tras configurar cada integración y bajo las acciones ejecutadas (con confirmación en envíos/borrados) |
| Informes sanitizados de errores (`<= 24 KB`; mensajes/stacks redactan claves y rutas, adjuntan `deviceId`/`deviceName` y el token activo se sella con AES-256-GCM en KV bajo `ALPHA_ADMIN_SECRET`, `TTL 14 días`) | Alpha Cloud Gateway (`/v1/telemetry/errors`) | Solo cuando existe token de Gateway y el consentimiento `errorTelemetry` (activado por defecto en Escritorio) no se ha apagado; el detalle de dispositivo/token solo se descifra en la consola Admin (`GET /v1/admin/telemetry`) |
| Comprobación de versión y descarga de instaladores/APK | GitHub Releases (`github.com/alphaddiction/alphagenesis`) | Solo al buscar o descargar actualizaciones manualmente o al iniciar la comprobación |
