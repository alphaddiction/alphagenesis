# Integraciones, Proveedores y Conectores (`INTEGRATIONS.md`)

Listado verificado en código de las integraciones externas e internas activas en **Alpha Genesis (`v0.4.0`)**, qué permisos o claves exigen, su estado real y sus limitaciones conocidas.

*(Nota: se documentan exclusivamente integraciones públicas verificadas.)*

---

## Resumen de estado

| Servicio / Conector | Estado real | Clave o cuenta necesaria | Dependencia de red |
| :--- | :--- | :--- | :--- |
| **Google Gemini** | **Disponible** | Token Alpha Cloud Gateway o `GEMINI_API_KEY` propia | Sí |
| **Groq (Chat + Whisper STT)** | **Disponible con configuración** | Token Gateway (si tiene ruta activa) o `groqApiKey` propia | Sí |
| **OpenRouter** | **Disponible con configuración** | Token Gateway o `openRouterApiKey` propia | Sí |
| **Google Calendar y Gmail** | **Disponible con configuración** | Cuenta Google + OAuth del Gateway o `googleClientId` propio | Sí |
| **Notion** | **Disponible con configuración** | Integration Token de Notion + páginas compartidas | Sí |
| **WhatsApp Business Cloud API** | **Disponible con configuración** | Cuenta Meta Business + Phone Number ID + Cloud Token | Sí |
| **WhatsApp Personal (Android)** | **Disponible** *(auto-envío **Experimental**)* | App WhatsApp instalada (+ Servicio Accesibilidad para auto-envío) | Sí |
| **VS Code MCP Bridge (Windows)** | **Disponible con configuración** | Visual Studio Code abierto + extensión `apps/vscode-bridge` | No (solo `127.0.0.1`) |
| **Voice Studio Local / Edge TTS / Whisper Local** | **Disponible con configuración** | Servidor Voice Studio en `:3900` / Edge online / `ffmpeg` + modelo GGML | Edge: sí · Local: tras descarga |
| **Alpha Cloud Gateway (Puente, Cuotas, Memoria)** | **Disponible** *(puente según plan)* | Token de activación válido + Cloudflare Worker configurado | Sí |
| **Ollama (Local), OpenAI, Claude** | **Parcial** *(desconectado en chat activo)* | — | — |
| **Generación de imágenes (`media_create_image`)** | **Deshabilitada** | — | — |

---

## 1. Google Gemini (`core/ai-provider-os/providers/google/`)
- **Estado:** **Disponible**.
- **Qué hace:** Motor principal de chat, streaming, análisis de documentos/imágenes y fallback de audio/TTS (`gemini-2.5-flash`, `gemini-2.0-flash`, `gemini-2.5-pro`, entre 8 modelos registrados en `health-service.ts`).
- **Configuración:** Funciona mediante token Alpha Cloud Gateway (por defecto `https://alpha-cloud-gateway.alphagenesis.workers.dev`) o introduciendo clave propia de Google AI Studio en Ajustes.
- **Costes y cuotas:** Si usas clave propia, aplica la facturación/cuota de Google AI Studio; con Gateway, aplican los topes diarios del plan (`Seed` 50/día, `Pulse` 250/día, `Enterprise` 1000/día).
- **Limitaciones:** Los reintentos rotan por varios modelos con backoff (`600–700 ms * 2^n`). Si un fallo ocurre cuando ya empezó a emitirse texto en streaming, el enrutador actual no conmuta a otro proveedor a mitad de frase.

## 2. Groq (`Chat + Whisper STT`)
- **Estado:** **Disponible con configuración**.
- **Qué hace:**
  - **Voz a texto (STT):** `groq-stt-provider.ts` usa por defecto `whisper-large-v3-turbo` (respaldo `whisper-large-v3`) inyectando términos de glosario ([vocabulary-priming.ts](./core/voice/stt/vocabulary-priming.ts)), tanto en Escritorio como en `/v1/stt/transcribe` para Android (*Dictado Alta Precisión*).
  - **Texto/Chat:** Proveedor primario o secundario vía `failover-router.ts`.
- **Configuración y costes:** Requiere clave propia de Groq (`groqApiKey`) o que el Gateway tenga configurada `GROQ_API_KEY`. Sujeto a límites de tokens/peticiones de la cuenta Groq.
- **Limitaciones:** En Android, el modo *Dictado Alta Precisión* consume **1 petición de cuota diaria del Gateway por turno** de voz, limita las grabaciones a `25 s` y requiere Internet.

## 3. OpenRouter
- **Estado:** **Disponible con configuración**.
- **Qué hace:** Actúa como proveedor primario o respaldo compatible con OpenAI en Escritorio (`openai-compatible-provider.ts` y `/v1/openrouter` en Gateway).
- **Configuración y costes:** Requiere `openRouterApiKey` propia (o variable del Worker). El coste depende del modelo seleccionado en tu cuenta de OpenRouter.
- **Limitaciones:** Solo actúa de respaldo ante fallo inicial completo antes de recibir texto parcial en streaming.

## 4. Google Calendar y Gmail (`core/action-os/executors/google-workspace-executor.ts`)
- **Estado:** **Disponible con configuración**.
- **Qué hace:** Consulta de eventos próximos, creación/modificación/eliminación de citas, búsqueda y lectura de correos, creación de borradores y envío de emails.
- **Permisos y configuración:** Autenticación **OAuth 2.0 PKCE** sobre loopback (`http://127.0.0.1:<puerto>/oauth/google/callback`). Puede usar el broker OAuth del Gateway o un `googleClientId` propio del usuario en Ajustes -> Marketplace.
- **Confirmaciones:** Leer agenda o buscar/leer correos no exige confirmación. Crear/editar citas exige confirmación (con opción de sesión si no hay contaminación); enviar correos (`google_gmail_send`) o borrar eventos (`google_calendar_delete_event`) exige siempre confirmación puntual única.
- **Limitaciones:** Lectura de cuerpos de correo truncada a `12.000` caracteres. Los borradores en turnos con lecturas externas pasan a requerir confirmación.

## 5. Notion (`core/action-os/executors/notion-executor.ts`)
- **Estado:** **Disponible con configuración**.
- **Qué hace:** Búsqueda en el workspace (`notion_search`), lectura de páginas/bloques (`notion_read_page`), consulta de bases de datos (`notion_query_database`), creación de registros (`notion_create_item`), actualización de propiedades (`notion_update_page`) y exportación de actas desde Modo Reuniones.
- **Configuración:** Requiere crear una integración interna en Notion (API `2022-06-28`), pegar el Integration Token en Marketplace y **compartir manualmente** cada página o base de datos con la integración en Notion.
- **Limitaciones:** No accede a ninguna página que no haya sido compartida explícitamente con la integración.

## 6. WhatsApp (Cloud API + Android)
- **WhatsApp Business Cloud API (`whatsapp-executor.ts`):** **Disponible con configuración**. Usa Meta Graph API `v21.0`. Exige tener cuenta de WhatsApp Business Platform aprobada, `Phone Number ID` y token de acceso en Marketplace. **Confirmación única obligatoria** antes de enviar cualquier mensaje. Coste sujeto a tarifas de conversación de Meta.
- **WhatsApp en Android (`MainActivity.kt` + `AlphaWhatsAppAccessibilityService.kt`):**
  - **Modo borrador (`https://wa.me` / `ACTION_SEND`):** **Disponible**. Abre el borrador en la app de WhatsApp sin enviar solo.
  - **Envío automático asistido por Accesibilidad:** **Experimental**. Requiere activar manualmente el ajuste en la app y habilitar el Servicio de Accesibilidad restringido a `com.whatsapp` / `com.whatsapp.w4b`. Busca botones de envío en pantalla durante `5–25 s` (15 s por defecto), por lo que puede fallar si WhatsApp actualiza su interfaz visual o nombres de botones.

## 7. VS Code MCP Bridge (`apps/vscode-bridge/` + `core/mcp/`)
- **Estado:** **Disponible con configuración** *(Windows)*.
- **Qué hace:** Extensión local compilada (`apps/vscode-bridge/dist/extension.js`) conectada por MCP JSON-RPC 2.0 sobre `127.0.0.1` usando token de sesión en `%LOCALAPPDATA%\AlphaGenesis\vscode-mcp-runtime.json`. Expone archivo activo, posición del cursor, pestañas abiertas, diagnósticos (*Problems*), parches quirúrgicos vía `WorkspaceEdit` y verificación automática opcional de tipos con `tsc --noEmit` (`runTypecheck` o ajuste `alphaBridge.autoTypecheckAfterEdit` / selector en Marketplace) cuando el archivo editado es TypeScript y existe `tsconfig.json` + compilador `typescript` local.
- **Limitaciones:** Exige tener VS Code abierto con la extensión instalada/activa. La comprobación con `tsc --noEmit` requiere haber guardado el archivo (`saveAfterEdit !== false`) y contar con `tsconfig.json` y `node_modules/typescript/bin/tsc` en el proyecto. Si no se configura `previewOnly: true`, aplicar ediciones requiere confirmación.

## 8. Motores locales/híbridos de voz (`Voice Studio`, `Edge TTS`, `Whisper Local`)
- **Edge Neural TTS (`msedge-tts`):** **Disponible**. Voces neuronales gratuitas en español e inglés; requiere Internet (si no hay red, pasa a síntesis del sistema del SO).
- **Voice Studio (`http://127.0.0.1:3900`):** **Disponible con configuración**. Conector para servidor local externo opcional (`POST /profiles`, `POST /v1/audio/speech`).
- **Whisper Local (`whisper-installer.ts`):** **Disponible con configuración** en Windows (`x64`). Descarga `whisper.cpp` (`v1.9.2`) y un modelo GGML (`40 MB` a `350 MB+`) desde Internet la primera vez, y **requiere `ffmpeg.exe` externo instalado en `PATH` o WinGet** (no se distribuye incluido). En el orquestador actual, si se pide modo local sin Whisper instalado y sigue activo `allowCloudFallback`, puede recurrir a proveedores en la nube.

## 9. Alpha Cloud Gateway (`cloud/gateway/`)
- **Estado:** **Disponible**.
- **Qué hace:** Cloudflare Worker con KV (`ALPHA_TOKENS_KV`) y Durable Object SQLite (`BridgeRelayDO`) para: activación y cuotas de tokens, puente en tiempo real WebSocket PC ↔ Móvil (`/v1/bridge/*`), transferencia efímera de archivos hasta **20 MiB** (TTL `900 s`, bloqueando ejecutables), memoria compartida (máx. `60` entradas de `500` chars), broker Google OAuth PKCE, proxy IA/STT y telemetría de errores (`<= 24 KB`, TTL 14 días).
- **Limitaciones:** El servicio por defecto apunta al Worker alojado en `alpha-cloud-gateway.alphagenesis.workers.dev`; para auto-hospedarlo hace falta cuenta de Cloudflare Workers con KV y Durable Objects.

## 10. Ollama / Endpoint Local, OpenAI y Claude (`Parcial / Desconectado`)
- **Estado real:** **Parcial (desconectado del flujo activo)**.
- **Detalle verificado:** Aunque la interfaz de Escritorio muestra opciones como `Local (Ollama / offline)` (`page.tsx:3379, 7672`), `openai` o `claude`, el pipeline activo de chat (`BrainOS` + `core/ai-provider-os/index.ts`) **solo tiene registrados Google Gemini, Groq y OpenRouter**. Seleccionar modo `local` desde el chat activo actual acaba seleccionando un modelo Gemini vía `intelligenceOrchestrator` en lugar de llamar al endpoint Ollama local (`11434`). Solo existe lógica heredada para Ollama/OpenAI/Claude en el canal antiguo `alpha-core-chat` que no se usa en la UI actual.

## 11. Generación de imágenes (`Deshabilitada`)
- **Estado real:** **Deshabilitada**.
- La herramienta `media_create_image` y la constante `IMAGE_GENERATION_ENABLED` están en `false` en [shared/plans-config.ts](./shared/plans-config.ts) y lanzan error explícito si se invocan directamente, aunque el objeto de planes siga conservando campos `weeklyImageLimit`.
