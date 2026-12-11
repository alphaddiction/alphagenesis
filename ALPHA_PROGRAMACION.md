# ALPHA PROGRAMACIÓN — Guía Técnica y Diccionario del Ecosistema Alpha

> **Propósito doble:**
> 1. **Para Alberto:** Manual práctico para aprender programación moderna (desde estructuras básicas como `if/else` hasta arquitectura backend, Electron, APIs HTTP y audio/IA) usando ejemplos reales del propio código de Alpha.
> 2. **Para Alpha (a futuro):** Mapa conceptual de sus propios patrones, convenciones y módulos, útil para auto-inspección y evolución controlada del código.

---

## 1. Fundamentos de Programación (TypeScript / JavaScript)

Alpha está escrito principalmente en **TypeScript (`.ts` / `.tsx`)**, que es JavaScript con **tipos estrictos** para detectar errores antes de ejecutar el programa.

### Condicionales: `if`, `else if`, `else` y ternario `? :`
Sirven para **tomar decisiones** según una condición sea verdadera (`true`) o falsa (`false`).
- **`if`**: "Si ocurre esto, ejecuta este bloque".
- **`else if`**: "Si no ocurrió lo anterior, pero sí ocurre esto otro...".
- **`else`**: "Si no se cumplió nada de lo anterior, haz esto por defecto".
- **Operador ternario (`condicion ? si : no`)**: Forma corta en una sola línea.

```ts
// Ejemplo real de Alpha (fallback de voz):
if (clonedVoiceEnabled && voiceStudioOnline) {
  usarVoiceStudio();
} else if (systemTtsAvailable) {
  usarVozDelSistema();
} else {
  mostrarSoloTexto();
}

// Ternario en interfaz (botón Modo Voz):
const label = isJarvisMode ? 'Modo Chat' : 'Modo Voz';
```

### `switch`
Sirve cuando una misma variable puede tener **varios valores fijos** y quieres evitar encadenar muchos `else if`.

```ts
switch (provider) {
  case 'whisper-local':
    return 'Transcripción offline';
  case 'google-stt':
    return 'Transcripción en la nube';
  default:
    return 'Proveedor desconocido';
}
```

### Bucles y transformación de listas: `for`, `.map()`, `.filter()`, `.find()`
- **`for` / `for...of`**: Repite una acción elemento por elemento (por ejemplo, recorrer los trozos de audio grabados o las muestras de un WAV).
- **`.map()`**: Transforma cada elemento de una lista en otro (muy usado en React para pintar botones o listas).
- **`.filter()`**: Se queda solo con los elementos que cumplen una condición.
- **`.find()`**: Devuelve el **primer** elemento que cumple una condición.

```ts
// .map() para crear opciones del selector AlphaSelect:
const options = profiles.map((p) => ({
  value: p.id,
  label: p.name
}));
```

### Funciones, Parámetros y `return`
Una **función** es un bloque reutilizable con nombre. Recibe datos de entrada (**parámetros**) y devuelve un resultado (**`return`**).
- **`void`**: Indica que la función ejecuta algo pero no devuelve ningún valor.
- **Arrow function (`=>`)**: Forma moderna y compacta de escribir funciones (`const sumar = (a, b) => a + b`).

### Asincronía: `Promise`, `async` y `await`
Muchas tareas tardan tiempo (leer un archivo, pedir una respuesta a Gemini, llamar a VoiceStudio, esperar a que el usuario grabe 10s). En lugar de congelar la pantalla, se usa asincronía:
- **`Promise<T>`**: Promesa de que en el futuro llegará un dato de tipo `T` (o un error).
- **`async`**: Marca una función como asíncrona (permite usar `await` dentro).
- **`await`**: Pausa esa función (sin congelar la app) hasta que la promesa termine.

```ts
const status = await window.alphaAPI.voiceStudioStatus('http://127.0.0.1:3900');
```

### Manejo de errores: `try`, `catch`, `finally`
- **`try`**: Intenta ejecutar código que puede fallar (red caída, disco sin permisos, servidor apagado).
- **`catch (err)`**: Captura el error si algo falló en el `try`, evitando que la aplicación se cierre de golpe. Aquí aplicamos **fallbacks** (plan B).
- **`finally`**: Se ejecuta **siempre** al final, haya habido error o no (ideal para apagar micrófonos, cerrar contextos de audio o quitar spinners de carga).

### Tipado fuerte: `interface`, `type` y Genéricos `<T>`
- **`interface` / `type`**: Definen la "forma" exacta de un objeto (qué campos tiene y de qué tipo es cada uno).
- **Genéricos `<T>`**: Permiten que una función o clase trabaje con distintos tipos sin perder seguridad (ej. `Promise<IVoiceIdentityStatus>`).

---

## 2. Arquitectura de Alpha (Frontend, Backend y Electron)

Alpha Desktop combina **tres capas** que trabajan juntas:

### A. Frontend / Renderer (`src/app/alpha/page.tsx`, `src/components/`, `src/lib/`)
Es **lo que ves en pantalla** (React + Next.js + Tailwind CSS):
- Botones, chat, scrollbars, desplegables (`AlphaSelect`), captura de micrófono (`MediaRecorder`, `AudioContext`).
- **Hooks de React importantes:**
  - **`useState`**: Guarda estado que, al cambiar, **vuelve a dibujar** la interfaz (ej. `isListening`, `messages`).
  - **`useRef`**: Guarda un valor mutable entre renderizados **sin** redibujar la pantalla (ideal para timers, flags en tiempo real como `isSendingRef` o bucles de voz continua).
  - **`useEffect`**: Ejecuta código al montar el componente o cuando cambia una variable (ej. cargar configuración inicial o registrar atajos).
- **Importante por seguridad:** El Frontend **no** tiene acceso directo al disco duro ni a procesos del sistema operativo.

### B. Backend / Core de Alpha (`core/`)
Es **el cerebro y los servicios internos** ejecutándose en Node.js:
- `core/alpha-core.ts`, `core/brain-os/`, `core/memory-os/`: Orquestación de IA, herramientas y memoria.
- `core/voice/`: Servicio de voz (`voice-service.ts`), perfiles de identidad (`voice-profile-manager.ts`), y orquestador STT (`core/voice/stt/`).
- `core/ai-provider-os/`: Conexión con proveedores LLM (Gemini, modelos locales, reintentos con backoff).

### C. Electron (`apps/desktop/main.js` y `apps/desktop/preload.js`)
Electron envuelve la web de Next.js dentro de una ventana nativa de escritorio:
- **`main.js` (Proceso Principal):** Corre en Node.js con acceso total al sistema operativo (archivos, procesos hijo, `whisper-cli.exe`, atajos globales `globalShortcut`, llamadas HTTP locales a `127.0.0.1:3900`).
- **`preload.js` (Puente Seguro):** Usa `contextBridge.exposeInMainWorld('alphaAPI', ...)` para exponer **solo** las funciones permitidas al Frontend.
- **IPC (`ipcMain.handle` <-> `ipcRenderer.invoke`):** Es el "teléfono interno" entre la ventana visual (Frontend) y el proceso principal (Backend/Electron).

---

## 3. Redes, Protocolos y APIs (`HTTP`, `REST`, `JSON`, `Ports`)

### `localhost` / `127.0.0.1` y Puertos
- **`127.0.0.1` (`localhost`)**: Es la dirección IP de **tu propio ordenador**. Nada sale a Internet.
- **Puerto (`:3001`, `:3900`)**: Es como el "número de puerta" de cada programa dentro de tu PC:
  - Alpha Next.js suele correr en `:3001`.
  - VoiceStudio corre en `:3900`.

### Peticiones HTTP (`GET`, `POST`, `PUT`, `DELETE`)
Es el lenguaje estándar para hablar con servidores y microservicios:
- **`GET`**: Pedir información sin modificar nada (ej. `GET /health` o `GET /profiles` en VoiceStudio).
- **`POST`**: Enviar datos para crear algo o procesar una petición (ej. `POST /profiles` para clonar una voz o `POST /v1/audio/speech` para generar audio).
- **`PUT`**: Reemplazar o actualizar un recurso existente (ej. `PUT /profiles/{id}/audio` para actualizar la muestra de 10s).
- **`DELETE`**: Eliminar un recurso.

### Códigos de estado HTTP (`Status Codes`)
- **`200` / `201`**: Todo salió bien.
- **`400` / `422`**: Enviaste datos con formato incorrecto o falta un campo obligatorio.
- **`401` / `403`**: No autorizado / falta clave o permiso.
- **`404`**: La ruta o el recurso no existe.
- **`500` / `503`**: Error interno del servidor o servicio temporalmente saturado (como el `503` que vimos en Google AI Studio).

### Formatos de envío: `JSON` vs `FormData`
- **`application/json`**: Texto estructurado (`{ "input": "Hola", "voice": "demo0001" }`). Ideal para texto, configuraciones y comandos.
- **`multipart/form-data`**: Permite enviar **archivos binarios reales** (como un `.wav` o una imagen) junto con campos de texto (`name`, `kind`, `ref_audio`).
- **Base64**: Convierte bytes binarios (audio/imagen) en texto ASCII para poder pasarlos dentro de un JSON o por IPC.

### `OpenAPI` (`/openapi.json`) y `Timeouts`
- **`openapi.json`**: Contrato automático que describe todas las rutas, parámetros y respuestas de una API (así pudimos calibrar VoiceStudio v0.5.8 con exactitud).
- **`AbortSignal.timeout(ms)`**: Corta una petición si el servidor tarda más de `ms` milisegundos, evitando que Alpha se quede colgada esperando para siempre.

---

## 4. Sistema de Voz e Inteligencia Artificial en Alpha

### Conceptos clave de Audio
- **STT (Speech-To-Text):** Voz -> Texto. En Alpha lo hace `Whisper.cpp` en local (principal, offline, gratuito) o Google AI Studio (fallback configurable).
- **TTS (Text-To-Speech):** Texto -> Voz. En Alpha lo hace VoiceStudio (voz clonada) o `SpeechSynthesis` del navegador/sistema (fallback inmediato).
- **PCM / WAV:** Formato de audio sin comprimir. `24 kHz, 16-bit, mono` significa 24.000 muestras por segundo, cada una de 16 bits, en un solo canal. Es el formato universal que entienden casi todos los motores de IA de voz.
- **VAD (Voice Activity Detection):** Detección automática de voz midiendo la energía (**RMS**) del micrófono. Permite saber cuándo empiezas a hablar y cuándo llevas 1 segundo en silencio para enviar el mensaje sin pulsar botones.
- **Barge-In:** Capacidad de interrumpir a Alpha mientras está hablando si detecta voz humana real (y no el eco de sus propios altavoces).
- **Wake Word / Stop Word:** Palabras clave (`"oye alpha"`, `"para alpha"`) normalizadas sin tildes ni puntuación para activar o detener la escucha manos libres.

---

## 5. Patrones de Arquitectura que usa Alpha

1. **Singleton (`getInstance()`):** Garantiza que solo exista **una única instancia** de servicios críticos (como `VoiceService`, `VoiceProfileManager`, `STTOrchestrator`, `VoiceManager`) en toda la app.
2. **Orquestador + Fallback:** Nunca depender de un único punto de fallo. Si falla el proveedor principal (ej. Whisper o VoiceStudio), el orquestador cae limpiamente al alternativo sin romper la conversación.
3. **Exponential Backoff (Reintentos con espera creciente):** Si una API devuelve error temporal (`503`), esperar cada vez un poco más (ej. 1s, 2s, 4s) antes de reintentar en lugar de bombardear el servidor.
4. **Event Bus (`eventBus.publish`):** Permite que un módulo avise de algo (`voice:studio-cloned`) sin estar acoplado directamente a quien escucha ese aviso.
5. **Separación por Responsabilidades (Modularidad):**
   - La **UI** solo muestra estado y captura interacción.
   - Los **Servicios (`core/`)** contienen la lógica de negocio y llamadas a proveedores.
   - Los **Adaptadores/Proveedores** encapsulan cada motor externo (Google, Whisper, VoiceStudio, y a futuro **Alpha Cloud**), de modo que cambiar de motor no obliga a reescribir la aplicación.
6. **Creación segura (`POST`) vs Actualización (`PUT`) en APIs:**
   - Antes de usar `PUT /profiles/{id}/audio` para reemplazar un recurso existente, `VoiceService` consulta `GET /profiles/{id}` para comprobar que el perfil no sea de demostración (`!is_demo`) ni de diseño (`kind === 'clone'`). Si no cumple, usa `POST /profiles` para crear un perfil clonado nuevo sin sobrescribir perfiles ajenos.

---

## 6. Seguridad, Criptografía y Control de Acceso (`PreSessionAuthService`)

Implementado en `core/identity-os/auth-gate/pre-session-auth.ts` y `src/components/alpha/AuthGateScreen.tsx`:

- **Hashing de contraseñas con `crypto.scryptSync` + Salt:**
  - Nunca se guarda una contraseña (ni las 12 palabras) en texto plano. Se genera un **salt** aleatorio de 16 bytes por usuario (`scrypt$<salt>$<hash>`) para que dos contraseñas iguales produzcan hashes totalmente distintos.
- **`crypto.timingSafeEqual`:**
  - Compara dos hashes en **tiempo constante** para evitar ataques de temporización (*timing attacks*).
- **Tokens de Validación Única (`SHA-256`):**
  - Los tokens `ALPHA-XXXX-XXXX-XXXX` se almacenan solo como hash `SHA-256`. Al usarse una vez en `activateWithToken()`, quedan marcados como `used: true` y no pueden reutilizarse.
- **Frase Semilla de 12 Palabras y `sessionVersion`:**
  - Al activar la cuenta se generan 12 palabras con `crypto.randomInt`. Si el usuario recupera la cuenta (`recoverWithSeedPhrase`) o la bloquea por robo (`revokeAndLockWithSeed`), se incrementa `sessionVersion`, invalidando instantáneamente cualquier sesión anterior.
- **Puerta de Aprobación Interactiva en `ActionOS` (`Promise` + `Map` + IPC):**
  - Cuando la IA solicita `shell_execute` o `filesystem_write`, `ActionToolBridge.executeTool()` se pausa con `await approvalHandler(...)`.
  - Electron crea una `Promise` pendiente guardada en un `Map` por `approvalId`, envía el evento `action-approval-required` a React, y solo continúa o deniega cuando el usuario pulsa **Permitir una vez**, **Permitir en esta sesión** (`Set` en memoria) o **Denegar**.
- **Menú de Ayuda Dividido (`Split-Pane`) y Consentimientos (`userConsents`):**
  - `HelpConsentsModal` usa un diseño maestro-detalle: categorías colapsables a la izquierda (`expandedCats`, `selectedTopic`) y explicación o interruptores de privacidad a la derecha persistidos en `config.json`.
- **Memoria Semántica Local y Herramientas de Recuerdo (`MemoryOS` + `ActionToolBridge`):**
  - `MemorySearch.searchRelevant()` normaliza texto sin tildes (`normalize('NFD')`), elimina palabras vacías (*stopwords*) y ordena los recuerdos por coincidencia en título/etiquetas/contenido, importancia (`1-10`), categoría (`Knowledge`, `Preference`, `Decision`, `FileInsight`) y recencia.
  - Alpha dispone de `memory_save` y `memory_search` para guardar y consultar datos clave que descubre al hablar contigo o al leer archivos, respetando siempre `userConsents.persistentMemory`.
- **User Model Adaptativo (`UserModelManager` + `PersonaEngine` + `BrainOS`):**
  - `UserModelManager.observeInteraction()` analiza cada mensaje de forma pasiva y determinista (coste cero de LLM) usando tablas de reglas y léxicos (`SLANG_AND_CLOSENESS_LEXICON`, `STYLE_RULES`, `TOPIC_LEXICON`) más un histograma de horas activas (`activeHoursHistogram`) para inferir jerga, nivel de cercanía, longitud preferida, temas frecuentes y rutinas.
  - `BrainOS` inyecta `userModelManager.buildPromptContext()` en `PersonaService.composeSystemInstructions()` solo cuando `userConsents.adaptiveUserModel` está activo (sincronizado desde `config.json` de Electron a `core:config-manager`), y Alpha puede ajustar preferencias explícitas mediante `user_model_get` y `user_model_update_preference`.
- **Empaquetado Instalable y Auto-Update (`electron-builder` + `electron-updater`):**
  - En producción (`app.isPackaged`), `apps/desktop/main.js` arranca `next start` directamente usando el binario embebido de Electron (`process.execPath` con `ELECTRON_RUN_AS_NODE=1`), sin exigir Node.js ni `npm` en el PC del usuario, y excluye `.env*` y `cloud/` del paquete (`electron-builder.json`).
  - `apps/desktop/main/app-auto-updater.js` usa `electron-updater` contra un canal genérico configurable (`updateFeedUrl`) que valida el hash `SHA-512` publicado en `latest.yml` y emite el progreso por IPC (`app-update-status`) hacia la interfaz.
