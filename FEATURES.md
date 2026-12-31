# Catálogo de Funciones (`FEATURES.md`)

Inventario completo de capacidades de **Alpha Genesis (`v0.4.0`)** clasificado estrictamente según lo comprobado en el repositorio. Para ver requisitos y claves de conectores externos consulta [INTEGRATIONS.md](./INTEGRATIONS.md), y para el detalle del modelo de permisos consulta [SECURITY.md](./SECURITY.md).

---

## Leyenda de estados

- **Disponible:** implementada y operativa con la configuración base.
- **Disponible con configuración:** operativa tras introducir credenciales, activar un permiso o configurar una herramienta externa.
- **Experimental:** implementada con limitaciones técnicas importantes, heurísticas preliminares o dependencia de formatos concretos.
- **Parcial:** funciona solo en un subconjunto de casos, carece de partes prometidas en la interfaz o está desconectada de una vía activa.
- **Deshabilitada:** existe código interno o límites declarados, pero está apagada de forma explícita en tiempo de ejecución.
- **Planificada:** recogida en [ROADMAP.md](./ROADMAP.md); todavía no disponible.

---

## 1. Funciones Disponibles

### Chat IA y rotación de modelos Gemini
- **Qué hace:** Conversación en streaming frase a frase, ejecución de herramientas mediante `ActionToolBridge` y rotación entre 8 modelos Gemini ante límites o fallos (`v0.1.0` → `v0.1.17`).
- **Requisitos:** Conexión a Internet y token Alpha Cloud Gateway (o `GEMINI_API_KEY`).
- **Limitaciones:** Los reintentos aplican espera exponencial (`600–700 ms * 2^n`). Si un stream se corta después de haber enviado texto parcial, no conmuta de proveedor en ese mismo turno. Las métricas de CPU/latencia en `get-system-status` de escritorio incluyen valores fijos/simulados en interfaz.

### Voz en Escritorio (Groq / Gemini Audio / Edge TTS / Comandos locales)
- **Qué hace:** Dictado por micrófono, escucha manos libres con pausa configurable (`3,3 s` por defecto), interrupción por voz (*barge-in*), lectura en voz alta frase a frase, comandos locales sin consumo de IA (`"minimízate"`, `"abre ajustes"`, `"modo voz"`, `"desconecta la escucha"`) y reglas de pronunciación editables (`speechPreferences`) (`v0.1.0` → `v0.2.1`).
- **Requisitos:** Micrófono, Internet para STT/TTS en la nube (salvo TTS nativo del sistema operativo y comandos locales).
- **Limitaciones:** Las opciones sin red dependen de voces locales del sistema o de instalar Whisper Local aparte.

### App Móvil Android (Modo Voz, Chat, Dual-SIM, Widget, Recordatorios hablados, Biometría)
- **Qué hace:** Interfaz Jetpack Compose (`minSdk 26`, `targetSdk 36`, versión `0.4.0`) que abre en Modo Voz, cambia a chat de texto, permite compartir imágenes (`<= 1,5 MB`) y PDFs (`<= 3,5 MB`) desde otras apps, ofrece widget `4x1` (`Hablar` y `Resumen del día`), localiza contactos en agenda y SIM (SIM phonebook en Android 12+), soporta selección Dual-SIM con confirmación, habla recordatorios respetando modo silencio salvo auriculares/Bluetooth y permite bloqueo biométrico (`v0.1.5` → `v0.4.0`).
- **Requisitos:** Android 8.0+ (Android 12+ para lectura SIM `SimPhonebookContract`), permisos concedidos en runtime según uso (`RECORD_AUDIO`, `POST_NOTIFICATIONS`, `READ_CONTACTS`, `CALL_PHONE`, `READ_PHONE_STATE`) e instalación vía APK desde GitHub Releases (`REQUEST_INSTALL_PACKAGES` para auto-actualización).
- **Limitaciones:** El parser telefónico (`+34` / `0034`) está orientado a formatos españoles. `CALL_PHONE` es necesario para marcar directo (si se deniega, abre el marcador del sistema). `AlarmManager` usa alarmas inexactas si no está concedido el permiso de alarma exacta. El campo de preferencia `preferSpeakerphone` no está conectado actualmente en `AlphaVoiceManager`.

### Modo Sencillo Ultra-Limpio (Windows y Android)
- **Qué hace:** Cambia la pantalla principal por botones grandes, alto contraste y tipografía ampliada (`Hablar con Alpha`, `Repetir/Escuchar`, `Resumen/Mi día`, entrada de texto grande y botón directo de salida) pensada para personas mayores o lectura rápida (`v0.4.0`).
- **Requisitos:** Ninguno; activable y desactivable desde la barra superior/ajustes en Windows o en *Control y Privacidad -> Esencial* en Android.

### Suite Ofimática Real: Excel (`.xlsx`), Word (`.docx`) y PDF básico + Vista Previa
- **Qué hace:** Crea carpetas en workspace, lee documentos (`.xlsx`, `.xlsm`, `.csv`, `.docx`, `.pdf` hasta `25 MB` / `45.000` caracteres), genera Excel con formato y fórmulas traducidas del español (`=SUMA`→`=SUM`, `=PROMEDIO`, `=SI`, `=BUSCARV`, etc.), genera documentos Word corporativos o rellena plantillas `{{clave}}`, genera PDFs paginados y ofrece panel lateral de vista previa (`v0.1.2` → `v0.2.0`).
- **Requisitos:** Carpeta de trabajo autorizada.
- **Limitaciones:** El visor previo de Excel está acotado a `120` filas × `20` columnas y solo evalúa en vivo fórmulas simples (`SUM`, `AVERAGE`, `COUNT` y aritmética básica); el visor PDF limita el payload base64 a `12 MB`. Editar celdas directamente desde el panel lateral valida ruta y guarda copia previa en `TimeMachine`, aunque no muestra el modal interactivo de `ActionToolBridge`.

### Puente en vivo PC ↔ Móvil y envío de archivos hasta 20 MiB
- **Qué hace:** En planes multidispositivo (`Pulse` / `Enterprise` / `Core`) compartiendo token, consulta estado de Windows, ventanas, chats recientes, aprueba acciones delicadas desde Android con 1 toque, transmite respuestas por WebSocket y transfiere documentos desde el PC hasta `20 MiB` a la caché privada del móvil para abrirlos o compartirlos (`v0.1.24` → `v0.2.2`).
- **Requisitos:** Token compartido de plan multidispositivo, Gateway activo, PC encendido y conectado, y consentimiento `remoteBridgeEnabled` activo.
- **Limitaciones:** Archivos mayores de `20 MiB` y formatos ejecutables/script están bloqueados; la copia temporal en el relay caduca a los `900 s` (15 minutos) o se elimina al descargar en Android.

### Memoria Local, Memoria Compartida, User Model y Adaptación Conversacional
- **Qué hace:** Guarda recuerdos locales persistentes con consentimiento, sincroniza hasta `60` recuerdos (`<= 500` chars) en planes/cuentas con Gateway (`/v1/memory`), adapta vocabulario y estilo (`UserModel`) e incluye ajuste conversacional discreto en RAM (`affective-cues.ts`, apagado por defecto) (`v0.1.2` → `v0.1.12`).
- **Requisitos:** Consentimiento explícito por interruptor (`persistentMemory`, `adaptiveUserModel`, `emotionalAdaptation`).
- **Limitaciones:** Búsqueda local por relevancia/palabras clave (sin base vectorial `pgvector` ni embeddings externos). El módulo emocional vive solo en RAM (`TTL 12 min`), prohíbe diagnósticos o etiquetas permanentes y nunca debe tomarse como evaluación psicológica.

### Modo Reuniones, Resumen del día, Misiones Programadas y Auto-Skills
- **Qué hace:** Estructura notas de reuniones y las exporta a Word/PDF, Notion o Calendar; ejecuta *Briefing / Resumen del día* en PC o en versión de bolsillo móvil; programa misiones recurrentes desde Escritorio (`scheduledMissionsService`) y guarda flujos repetitivos como plantillas (`customSkillsRegistry`, máx. `12`) (`v0.2.0` → `v0.3.0`).
- **Requisitos:** En PC, las integraciones externas opcionales (Calendar, Gmail, Notion) deben estar conectadas para incluir sus datos en reuniones/briefing.
- **Limitaciones:** En Android, la hora visual `08:30` dentro del modal de Briefing no persiste ni programa una alarma diaria automática. Los temporizadores rápidos (`timer_set`) de Escritorio viven en memoria y se pierden si cierras la app; los recordatorios de `AgendaReminderService` sí persisten en JSON local.

### Alpha Academy, Máquina del Tiempo y Lienzo Vivo Interactivo
- **Qué hace:** Cola humana *Aprobar / Editar / Rechazar* para reglas de negocio en JSON local (`academy-store.ts`), clonador básico de estilo de redacción, backups previos verificados con SHA-256 para deshacer cambios en un clic (`time-machine.ts`, máx. `250` copias de `<= 25 MiB`) y widgets interactivos dentro del chat (`LiveCanvasWidget`: calculadora, comparativa, checklist y Kanban) (`v0.3.0`).
- **Requisitos:** Uso desde UI o herramientas autorizadas.
- **Limitaciones:** `TimeMachine` protege herramientas ejecutadas vía `ActionToolBridge`, `office-update-excel-cell` y escrituras/borrados directos IPC (`fs-write-file`, `fs-delete` vía `safe-direct-ipc`), mientras los comandos de terminal (`shell_execute`) no generan copia previa. El roleplay en Academy puntúa por solapamiento léxico simple (`>= 25 %`).

### Director Anti-Burnout y Ritmo de Energía (`Opt-in Local`)
- **Qué hace:** Desactivado por defecto; si se activa manualmente en *Privacidad* o *Salud*, revisa bloques seguidos de recordatorios locales, Google Calendar (si está conectado) e histograma horario de uso para alertar sobre jornadas sin pausas y proponer descansos sin modificar el calendario automáticamente. Se desactiva al instante diciendo `"Alpha no me controles"` (`v0.4.0`).
- **Requisitos:** Activación explícita del usuario (`antiBurnoutEnabled`).
- **Limitaciones:** Es una herramienta de organización horaria y descanso; **no** sustituye asesoramiento médico ni interpreta biomarcadores o wearables todavía.

### Bóveda de Continuidad / Legado Digital Cifrado
- **Qué hace:** Cifra localmente (`scrypt` + `AES-256-GCM`) un paquete JSON con contacto de confianza, pistas de cuentas clave, obligaciones recurrentes e instrucciones urgentes, desbloqueado únicamente mediante frase secreta (requiere confirmación única para sellar o abrir por asistente) (`v0.4.0`).
- **Requisitos:** Recordar o guardar físicamente la frase de desbloqueo.
- **Limitaciones:** La frase generada automáticamente toma 12 palabras de un vocabulario interno de 48 palabras (`~67` bits de entropía). No tiene recuperación sin frase, ni envío automático ni validez legal sucesoria por sí misma.

### Seguridad Base, AuthGate, Modo Emergencia y Auto-Actualizador Windows Holo-HUD
- **Qué hace:** Puerta de acceso con contraseña/token y 12 palabras de recuperación locales, aislamiento de rutas sensibles (`path-guard`), Electron con DPAPI (`secret-vault.js`), actualizaciones incrementales Windows con soporte opcional de HUD visual (`delta-updater.js`, `-ShowHud`), modo actualización automática Holo-HUD (`AlphaHoloInstaller.cs` con `--updated` sin `/S`) y ventana `holo-update-hud.js`, botón de Emergencia que congela herramientas/subprocesos y revoca el token, batería continua Red Team en CI (`npm run test:security`, `.github/workflows/security-redteam.yml`) y herramienta de solo lectura `security_redteam_audit` (`v0.1.0` → `v0.4.0` + `main`).
- **Limitaciones:** Detalladas punto por punto en [SECURITY.md](./SECURITY.md).

---

## 2. Funciones Disponibles con Configuración

- **Proveedores alternativos Groq y OpenRouter (`v0.1.17`):** requieren clave propia (o rutas activas en Gateway); ver [INTEGRATIONS.md](./INTEGRATIONS.md).
- **Google Calendar y Gmail (`v0.1.2`):** requieren cuenta Google y flujo OAuth 2.0 PKCE.
- **Notion (`v0.1.2`):** requiere Integration Token y compartir páginas manualmente.
- **WhatsApp Business Cloud API (`v0.3.0`):** requiere cuenta Meta Business verificada, Phone Number ID y token.
- **VS Code MCP Bridge (`v0.1.12` + `main`):** Windows; requiere VS Code abierto con la extensión instalada (`apps/vscode-bridge`); admite comprobación automática opcional de tipos TypeScript (`tsc --noEmit`) tras guardar parches (`runTypecheck` / `alphaBridge.autoTypecheckAfterEdit`).
- **Whisper Local STT y Voice Studio (`v0.1.0` → `v0.2.1`):** Windows; requiere descarga de binario/modelo GGML desde Internet, **`ffmpeg.exe` externo** en el sistema (para Whisper) o servidor local en `127.0.0.1:3900` (para Voice Studio).
- **Dictado Alta Precisión Android (`v0.2.1`):** requiere activación manual, Internet y consume 1 petición de cuota diaria del Gateway por cada turno de voz (máx. `25 s`).
- **Firma digital Authenticode Windows (`v0.4.0`):** scripts preparados para `signtool.exe` en CI solo cuando existe certificado cargado en secretos (`WIN_CSC_LINK_BASE64`); sin él, el instalador `.exe` sale sin firmar.

---

## 3. Funciones Experimentales

- **Clonación visual de PDF y Visual Diff (`v0.1.4`):** soporta solo hasta **4 páginas** por documento, valida borradores desde un **70 %** de coincidencia visual de tinta (`inkRecallPct`), requiere ejecutarse dentro de Electron (`printToPDF`), depende de fuentes del sistema y utiliza las librerías nativas `@napi-rs/canvas` y `sharp`. No ofrece fidelidad visual total ni equivalencia tipográfica idéntica.
- **Piloto Visual Windows sobre apps sin API (`v0.3.0`):** manipula interfaz de Windows por coordenadas `(x, y)` y foco de ventana mediante PowerShell + `user32.dll` (`SendKeys`), siempre con confirmación puntual previa (`<= 300` caracteres). No usa árbol semántico de accesibilidad UI Automation.
- **Filtro/verificación acústica de locutor (`v0.1.12`):** heurística por bandas espectrales y pitch sobre PCM de 16 bits. Ante grabaciones cortas o entornos ruidosos (`SNR < 4,5 dB`) adopta modo permisivo (*fail-open*); no es autenticación biométrica de alta seguridad.
- **Envío automático en WhatsApp Personal Android (`v0.3.0`):** depende de activar el Servicio de Accesibilidad y de selectores de UI de WhatsApp; puede fallar tras actualizaciones de WhatsApp.

---

## 4. Funciones Parciales (Implementación limitada o desajuste detectado)

- **Escudos Inteligentes (`IBAN Check`, Contratos, Letras Pequeñas y Consejo de 3 Mentes, `v0.3.0`):**
  - La validación matemática **MOD-97** de IBAN funciona, pero el cruce con historial del workspace **solo inspecciona hasta 14 archivos de texto plano** (`.txt`, `.md`, `.csv`, `.json`, `.tsv`, `.html`), ignorando `.pdf`, `.xlsx` y `.docx`. No accede automáticamente a Gmail, no valida DNS/SPF/DKIM y no bloquea transferencias bancarias ni constituye asesoramiento antifraude o legal.
  - La comparativa de contratos (`auditContractDiff`) en modo archivo solo lee texto UTF-8 plano.
  - El *Consejo de 3 Mentes* combina plantillas estáticas y cálculo de ratio presupuestario (no lanza un debate real entre tres modelos).
- **Radar Financiero (`radarMonthlyGaps` y `radarSubscriptionsAndAnomalies`, `v0.3.0`):** detecta huecos mensuales deduciendo proveedor y mes **solo a partir de los nombres de archivo**, sin leer facturas por dentro; la detección de suscripciones opera sobre listas de texto aportadas. No constituye contabilidad certificada ni asesoramiento financiero.
- **Ollama / Endpoint Local, OpenAI y Claude (`Desconectado en chat activo`):** las opciones aparecen en menús de Escritorio, pero `BrainOS` solo tiene registrados Gemini, Groq y OpenRouter; usar `Local` en el chat actual redirige a Gemini en lugar de a Ollama `:11434`.
- **Cápsula Post-Llamada, Briefing programado y Modo Conducción en Android (`v0.3.0` → `main`):** la cápsula post-llamada cierra automáticamente a los 15 segundos tras finalizar la llamada mediante temporizador coroutine en `AlphaAppViewModel`; la hora `08:30` en UI de Briefing sigue sin programar alarma recurrente; *Modo Conducción* amplía el botón principal y activa lectura hablada (sin Android Auto).

---

## 5. Funciones Deshabilitadas

- **Generación de imágenes (`media_create_image`):** existe la estructura de herramienta y campos de cuota en [plans-config.ts](./shared/plans-config.ts), pero `IMAGE_GENERATION_ENABLED = false` la oculta y bloquea en tiempo de ejecución.

---

## 6. Funciones Planificadas

- Consulta [ROADMAP.md](./ROADMAP.md) para ver todas las capacidades futuras aún no implementadas (sin fecha comprometida).
