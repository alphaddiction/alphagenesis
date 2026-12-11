# ALPHA GENESIS LAB — CONTEXTO ARQUITECTÓNICO MAESTRO

> **Documento Oficial de Memoria y Arquitectura del Sistema**  
> **Fecha de Actualización:** 10 de Diciembre de 2026  
> **Arquitecto Principal:** Antigravity (Google DeepMind) & Alberto (Propietario y Fundador)

---

## 1. VISIÓN DEL PROYECTO — ALPHA GENESIS LAB (ALPHA CORE)

* **Estado:** **ACTIVO Y EN DESARROLLO PRIORITARIO**.
* **Propósito:** Plataforma de Inteligencia Artificial Multifuncional de arquitectura modular y autónoma (no un chatbot convencional). Actúa como un **Sistema Operativo Cognitivo (Cognitive OS)** local capaz de planificar, memorizar, ejecutar herramientas nativas, gestionar workspaces aislados y orquestar modelos de lenguaje avanzados.

---

## 2. ARQUITECTURA TÉCNICA DE ALPHA GENESIS LAB

El sistema está diseñado bajo una arquitectura de micro-módulos desacoplados en el directorio `/core` que se comunican mediante un Bus de Eventos (`EventBus`) y un Registro de Servicios (`ServiceRegistry`):

```
                   ┌──────────────────────────────────────────────┐
                   │             ALPHA DESKTOP (UI)               │
                   │        Electron Main + Next.js (/alpha)      │
                   └──────────────────────┬───────────────────────┘
                                          │ IPC Seguro (preload.js)
                   ┌──────────────────────▼───────────────────────┐
                   │                   BRAIN OS                   │
                   │           Orquestador de Pipelines           │
                   └───────┬───────────────────────────────┬──────┘
                           │                               │
        ┌──────────────────▼───────────┐   ┌───────────────▼──────────────┐
        │  INTELLIGENCE ORCHESTRATOR   │   │          ACTION OS           │
        │   - Google Gemini (Flash)    │   │  ActionToolBridge (ReAct)    │
        │   - Anthropic Claude         │   │  - Filesystem Tool           │
        │   - Ollama Local (Llama 3)   │   │  - Shell Execute Tool        │
        │   - Provider Health Monitor  │   │  - System Notifications      │
        │   - Dynamic Failover         │   │  - Planner / Goals Bridge    │
        └──────────────────────────────┘   └──────────────────────────────┘
                           │                               │
        ┌──────────────────┴───────────────────────────────┴──────────────┐
        │                       SUBSISTEMAS CORE                          │
        │  - Genesis Core (Lifecycle, Service Registry, Event Bus)        │
        │  - Identity OS & Session Manager (Autenticación y Sesión)        │
        │  - Persona Engine (Constitución, Identidad y Prompt Dinámico)    │
        │  - Memory OS (Persistencia Contextual y Vectorial)              │
        │  - Workspace OS (Aislamiento de Entornos de Trabajo)            │
        │  - Goal Engine & Planner OS (Gestión de Objetivos y Tareas)     │
        └─────────────────────────────────────────────────────────────────┘
```

---

## 3. MAPA DE DIRECTORIOS DEL REPOSITORIO

* **`/apps/desktop`**: Núcleo de la aplicación de escritorio Electron.
  * `main.js`: Proceso principal de Electron, servidor Next.js subordinado (puerto 3001), ventana frameless boot, bandeja de sistema (Tray) y handlers IPC.
  * `preload.js`: API segura expuesta en `window.alphaAPI` para el renderizador.
  * `boot.html`: Splash screen animado de arranque con telemetría en tiempo real.
* **`/core`**: Motor modular de Alpha Genesis:
  * `genesis-core/`: Ciclo de vida (`LifecycleManager`), bus de eventos (`EventBus`), registro de servicios (`ServiceRegistry`), arranque (`BootManager`), monitoreo de salud (`HealthMonitor`).
  * `brain-os/`: Orquestador cognitivo end-to-end (`BrainOSPipeline`) con bucle ReAct multi-paso para tool calling y streaming bidireccional.
  * `ai-provider-os/`: Adaptadores para proveedores de IA (Google Gemini Studio, Claude, Ollama) con tipado unificado y streaming de tokens.
  * `intelligence-orchestrator/`: Clasificación de complejidad de prompts, balanceo de carga, monitoreo de cuotas y failover automático en caso de errores 429/Timeout.
  * `action-os/`: Ejecutores de acciones nativas del sistema operativo (`ActionService`, `ActionToolBridge`, `ActionRepository`).
  * `persona-engine/`: Identidad inmutable de Alpha, valores operacionales y composición de system prompts.
  * `identity-os/`: Gestión de usuarios, credenciales, dispositivos y sesiones activas.
  * `memory-os/`: Memoria semántica y almacenamiento histórico persistente de conversaciones.
  * `workspace-os/`: Creación, conmutación y aislamiento de espacios de trabajo.
  * `goal-engine/` & `planner-os/`: Descomposición jerárquica de objetivos y seguimiento de tareas.
  * `voice/`: Subtecnología de voz bidireccional (STT & TTS):
    - `VoiceService` (`core/voice/voice-service.ts`): Sanitización de Markdown para lectura natural, transcripción multimodal Gemini y puente con **Voice Studio** (`registerVoiceSampleWithStudio`, `synthesizeWithVoiceStudio`).
    - `VoiceProfileManager` (`core/voice/voice-profile-manager.ts`): Memoria persistente de dispositivo (`deviceId`, `hostname`) y usuario controlador para conservar muestras de voz de 10s sin pedirlas en bucle.
    - `VoiceManager` (`src/lib/voice-manager.ts`): Captura nativa con `MediaRecorder`, grabación guiada de muestras de 10s, reproducción clonada de Voice Studio y fallback a `SpeechSynthesis`.
    - Estados visuales en tiempo real del Orbe Central: `ESCUCHANDO` (azul/índigo con pulsos) y `HABLANDO` (rosa/púrpura vibrante).
* **`/src/app/alpha`**: Interfaz de usuario Next.js (App Router, Tailwind CSS, Lucide Icons) con consola de chat reactiva, paneles de telemetría y gestor de workspaces.
* **`/docs/PROJECT_GENESIS`** y **`/ALPHA_TODO.md`**: Documentación fundacional y backlog activo de Alpha Genesis Lab (incluyendo futuras puertas de acceso con correo/contraseña, token de validación única y frase semilla de 12 palabras).

---

## 4. INTEGRACIÓN DE TOOL CALLING (ACCIÓN AUTÓNOMA)

Alpha cuenta con un puente nativo de Function Calling (`ActionToolBridge`) que expone herramientas formales al modelo:

1. `filesystem_read`: Inspección segura de ficheros en el workspace.
2. `filesystem_write`: Creación y modificación de archivos locales.
3. `filesystem_list`: Exploración de directorios y estructuras de carpetas.
4. `shell_execute`: Ejecución de comandos del sistema operativo (bajo validación).
5. `system_notification`: Emisión de avisos nativos del sistema.
6. `planner_create_goal`: Creación de objetivos estratégicos en el Goal Engine.
7. `planner_list_goals`: Consulta de la lista de metas activas.

### Bucle de Ejecución ReAct en BrainOS:
Cuando el usuario envía una instrucción que requiere actuar sobre el ordenador:
1. Gemini recibe las declaraciones de herramientas estructuradas (`tools`).
2. Gemini responde con una solicitud de llamada (`toolCalls`).
3. BrainOS intercepta las llamadas, notifica al usuario mediante el canal de streaming (`⚙️ [ActionOS]: Ejecutando herramienta...`), ejecuta la acción en `ActionToolBridge`, y re-inyecta el resultado como mensaje de rol `function`.
4. Gemini sintetiza la respuesta final basándose en la salida real del sistema operativo.

---

## 5. GUÍA DE EJECUCIÓN Y PRUEBAS

* **Arranque Completo de Alpha Desktop:**
  ```cmd
  iniciar-alpha.bat
  ```
  *(O alternativamente: `npm run desktop` tras verificar que no haya procesos colgados en el puerto 3001).*
* **Puerto de la Aplicación:** `http://localhost:3001/alpha`
* **Configuración del Usuario:** Almacenada localmente en `%APPDATA%\alpha-addiction\config.json`.
* **Claves de IA:** Se configuran en la pestaña de `Configuración` de la aplicación de escritorio o en la variable de entorno `GEMINI_API_KEY`.
