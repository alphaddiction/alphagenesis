<p align="center">
  <img src="public/alpha-logo.png" alt="Alpha Genesis Logo" width="128" />
</p>

<h1 align="center">Alpha Genesis</h1>

<p align="center">
  <strong>Asistente operativo con voz y texto para Windows y Android.</strong><br />
  Alpha Genesis permite interactuar con documentos, archivos y servicios conectados. Las acciones sensibles requieren confirmación humana explícita.
</p>

<p align="center">
  <a href="https://github.com/alphaddiction/alphagenesis/releases/latest">
    <img src="https://img.shields.io/badge/Release-v0.4.0%20Windows%20%2B%20Android-6366f1?style=for-the-badge" alt="Release v0.4.0" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-Apache%202.0-10b981?style=for-the-badge" alt="Apache License 2.0" />
  </a>
</p>

---

## Estado actual

- **Versión actual:** `v0.4.0` ([Releases](https://github.com/alphaddiction/alphagenesis/releases/latest)).
- **Plataformas compatibles:** Windows 10/11 (`x64`, `Alpha-Setup-0.4.0.exe`) y Android 8.0+ (`API 26+`, `Alpha-Mobile-0.4.0.apk`; la lectura directa de agenda SIM requiere Android 12+).
- **Estado del proyecto:** acceso anticipado en evolución continua. Conviven capacidades operativas con funciones experimentales y parciales documentadas en [FEATURES.md](./FEATURES.md).
- **Idioma principal:** español (con soporte secundario de voces y respuestas en inglés).
- **Conexión a Internet:** necesaria para el chat con modelos IA en la nube (Google Gemini, Groq u OpenRouter), dictado en nube, voces neuronales Edge, conectores externos y puente remoto PC ↔ Móvil. Sin conexión solo funcionan comandos locales de interfaz, lectura/programación local de recordatorios ya configurados y síntesis de voz nativa del sistema operativo si está instalada.
- **Integraciones externas:** detalladas con requisitos y límites reales en [INTEGRATIONS.md](./INTEGRATIONS.md).

---

## Funciones principales

1. **Conversación por voz y texto:** respuestas en streaming frase a frase, rotación automática ante errores de cuota en Gemini (con respaldo opcional de Groq u OpenRouter antes de iniciar respuesta), reglas editables de pronunciación y comandos locales sin consumo de cuota.
2. **Creación y lectura de documentos Office:** creación de carpetas autorizadas, lectura hasta `25 MB` (`.xlsx`, `.xlsm`, `.csv`, `.docx`, `.pdf`) y generación de Excel con fórmulas reales, Word (`.docx`) y PDFs con panel lateral de vista previa (`120×20` celdas en visor Excel).
3. **Puente entre Windows y Android (`Pulse` / `Enterprise`):** consulta de archivos, ventanas y chats activos del ordenador, aprobaciones remotas en 1 toque y descarga temporal de archivos de hasta `20 MiB` a la caché privada del móvil compartiendo token.
4. **Sistema de permisos y confirmaciones (`Zero Blind Trust`):** creación fluida de archivos nuevos no ejecutables dentro del workspace autorizado; confirmación humana explícita antes de sobrescribir, enviar correos/mensajes, ejecutar terminal fuera de la lista blanca de lectura, usar Piloto Visual o abrir enlaces. Incluye copias locales previas (*Máquina del Tiempo* en herramientas del asistente) y Botón de Emergencia (`Kill-Switch`).
5. **Memoria y aprendizaje revisado:** memoria persistente local bajo consentimiento (y sincronización opcional en Gateway hasta `60` entradas), extracción de notas de reuniones, misiones programadas en Escritorio y reglas de negocio en bandeja humana (*Aprobar / Editar / Rechazar* en `Academy`).
6. **Integraciones externas opcionales:** Google Calendar y Gmail (`OAuth 2.0 PKCE`), Notion, WhatsApp Business Cloud API (más borradores/accesibilidad en Android) y extensión local VS Code MCP en Windows ([INTEGRATIONS.md](./INTEGRATIONS.md)).
7. **Accesibilidad y cuidado opcional (`v0.4.0`):** *Modo Sencillo* con letras grandes y botones claros en Windows y Android, *Bóveda de Continuidad* cifrada localmente (`scrypt` + `AES-256-GCM`) y *Director Anti-Burnout* opcional por consentimiento (`Opt-in`, desactivable al instante diciendo `«Alpha no me controles»`).

---

## Prueba rápida

Flujo básico verificable sin necesidad de configurar conectores externos:

1. Instala y abre **Alpha Desktop** en Windows (`Alpha-Setup-0.4.0.exe`).
2. Completa la pantalla inicial de acceso (`AuthGate`) con tu token de activación, usuario y contraseña, y guarda tu frase de recuperación de 12 palabras.
3. En la pantalla principal escribe o dicta:  
   *«Crea una carpeta `Prueba_Q1` en mi workspace y genera dentro un Excel de gastos con 3 filas y fórmula `=SUMA(...)` de total»*.
4. Comprueba en la respuesta los botones **Vista previa** / **Abrir archivo** y el visor lateral de Excel.
5. Después pide: *«Añade una fila más a ese mismo Excel»* para verificar que, al modificar un archivo ya existente, Alpha solicita **confirmación explícita** antes de guardar y crea una copia previa en *Máquina del Tiempo*.

---

## Instalación

### Windows

- **Requisitos:** Windows 10/11 (`x64`), conexión a Internet, token de acceso Alpha (o clave propia de proveedor IA en Ajustes para uso directo).
- **Descarga:** obtén `Alpha-Setup-0.4.0.exe` desde [Releases](https://github.com/alphaddiction/alphagenesis/releases/latest).
- **Instalación y aviso de SmartScreen:** ejecuta el instalador Holo-HUD, elige destino (por defecto `%LOCALAPPDATA%\Programs\Alpha`) y acepta términos de uso. *Nota:* mientras no haya un certificado comercial cargado en el entorno de compilación (`WIN_CSC_LINK_BASE64`), el instalador sale sin firma digital comercial y Windows Defender SmartScreen puede mostrar advertencia la primera vez.
- **Primer arranque y configuración:** en `AuthGate` introduce usuario, contraseña y **token de activación** (solicítalo al administrador de tu instancia o usa el emitido para tu plan). Guarda la frase de 12 palabras, configura tu carpeta de trabajo y ajusta tus consentimientos de privacidad (escucha continua, memoria, Anti-Burnout, puente remoto y telemetría).
- **Actualizaciones:** desde *Ajustes -> Buscar actualización*. Si el núcleo de dependencias no cambia y la carpeta permite escritura, descarga parches incrementales verificados por SHA-256; en caso contrario ejecuta la actualización completa desde Releases.

### Android

- **Requisitos:** Android 8.0+ (`API 26+`; Android 12+ para lectura directa de contactos SIM), conexión a Internet y token válido.
- **Instalación:** descarga `Alpha-Mobile-0.4.0.apk` desde [Releases](https://github.com/alphaddiction/alphagenesis/releases/latest) y autoriza la instalación de orígenes conocidos cuando Android lo solicite *(no está publicada en Google Play Store)*.
- **Permisos según uso:**
  - `RECORD_AUDIO`: hablar con Alpha (solo cuando usas micrófono o escucha activa).
  - `POST_NOTIFICATIONS`: notificaciones de recordatorios y servicio persistente en segundo plano.
  - `READ_CONTACTS`, `CALL_PHONE`, `READ_PHONE_STATE`: solo si habilitas el módulo Dual-SIM/llamadas.
  - Exención de batería (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) y `REQUEST_INSTALL_PACKAGES`: opcionales para estabilidad en segundo plano y auto-actualizador APK.
  - Servicio de Accesibilidad: desactivado por defecto; solo si activas el envío automático experimental en WhatsApp.
- **Vinculación con Windows:** inicia sesión con el **mismo token** en ambos dispositivos (planes multidispositivo) con el puente remoto habilitado en Ajustes.
- **Actualización, desvinculación y desinstalación:** desde *Ajustes -> Móvil y App -> Buscar actualización* instala la nueva versión conservando tu sesión cifrada; usa **Desvincular este teléfono** o el **Botón de Emergencia** antes de desinstalar si ya no quieres mantener el enlace activo.

---

## Privacidad y permisos

- **Almacenamiento y cifrado local:** en Windows, los tokens y claves API se cifran con Windows DPAPI (`safeStorage`) dentro de `config.json`, `auth-gate.json` se sella bajo `authGateSealedV1` con `safeStorage` cuando está disponible en Electron (con contraseñas y frase semilla hasheadas con `scrypt`), y la Bóveda de Continuidad usa `scrypt` + `AES-256-GCM`; en Android, sesión, recuerdos offline y hasta 60 mensajes recientes se cifran con Android KeyStore (`AES/GCM/NoPadding`) con copias del sistema desactivadas (`allowBackup="false"`). *(Sin Electron `safeStorage`, `auth-gate.json` mantiene hashes `scrypt` pero estado en JSON legible).*
- **Qué datos salen del dispositivo:** consultas de chat hacia el Gateway o API elegida (Gemini, Groq u OpenRouter); audio cuando activas STT en nube; texto cuando usas voces Edge o Gemini; hasta `60` recuerdos (`<= 500` chars) y archivos del puente (`<= 20 MiB`, caducidad `900 s`) al Gateway de Cloudflare; datos explícitos enviados a Google, Notion o WhatsApp; e informes sanitizados de fallos (`errorTelemetry`, activado por defecto en Escritorio y desactivable en *Privacidad*).
- **Control manual:** puedes detener la escucha en cualquier momento con el botón **Parar**, el aviso de notificación o comandos locales (`"desconecta la escucha"`, `"para"`), desvincular un dispositivo desde Android o activar **Emergencia** (congela herramientas en memoria e intenta revocar el token en el Gateway).
- **Frases de recuperación:** si pierdes las 12 palabras de `AuthGate` o la frase secreta de la Bóveda de Continuidad no existe respaldo remoto para recuperarlas.

Consulta todos los detalles y limitaciones en [SECURITY.md](./SECURITY.md).

---

## Limitaciones conocidas

- **Dependencia de red y claves:** gran parte del asistente (chat IA, dictado en nube, voces Edge/HD, puente remoto, Google, Notion, WhatsApp) requiere Internet y token válido o claves API propias con posibles costes del proveedor elegido.
- **Modo 100 % offline no completo:** aunque en la interfaz de Escritorio aparece el selector `Local (Ollama / offline)`, el flujo principal de chat (`BrainOS`) solo enruta actualmente Gemini, Groq y OpenRouter (redirigiendo a Gemini). Whisper Local requiere descarga online previa (`40–350 MB+`) y **`ffmpeg.exe` externo** instalado en el sistema; Android no dispone de LLM ni Whisper offline.
- **Generación de imágenes:** deshabilitada actualmente en tiempo de ejecución (`IMAGE_GENERATION_ENABLED = false`).
- **Límites de archivos y visores:** lectura Office hasta `25 MB` (`45.000` caracteres); visor lateral Excel de hasta `120×20` celdas con evaluación en vivo limitada a `SUM`/`AVERAGE`/`COUNT` y aritmética simple; visor PDF limitado a `12 MB`; puente móvil limitado a `20 MiB` con bloqueo de ejecutables; chat móvil limitado a `1,5 MB` en fotos y `3,5 MB` en PDFs.
- **Funciones experimentales y parciales:**
  - La **clonación visual de PDF** trabaja hasta **4 páginas**, aprueba desde **70 %** de coincidencia visual en Electron (`printToPDF`), depende de tipografías instaladas y utiliza las librerías nativas `@napi-rs/canvas` y `sharp`.
  - Los **escudos IBAN/contratos** (validación MOD-97 en disco limitada a `14` archivos de texto plano, sin leer `.pdf`/`.xlsx`/`.docx`) y el **radar financiero** (basado en nombres de archivo o listas aportadas) son ayudas preliminares de revisión: **no garantizan detección de fraudes ni constituyen asesoramiento legal, fiscal o financiero**.
  - El **análisis emocional** (en RAM) y el **Director Anti-Burnout** (horarios) **no realizan diagnósticos médicos ni psicológicos** ni sustituyen atención profesional.
  - El filtro acústico de locutor actúa en modo permisivo ante grabaciones cortas o ruido (`< 4,5 dB SNR`); el Piloto Visual Windows actúa por coordenadas `(x, y)` y requiere confirmación paso a paso; y en Android, *Dictado Alta Precisión* consume cuota diaria del Gateway y topa en `25 s`, *Post-Llamada* se cierra automáticamente tras `15 s` y *Modo Conducción* no incluye Android Auto.
- **Seguridad práctica:** DPAPI no protege frente a malware ejecutándose bajo tu propia sesión de Windows; el bloqueo de Emergencia vive en RAM; las ejecuciones mediante terminal (`shell_execute`) no crean copias previas en *Máquina del Tiempo*; y sin certificado comercial cargado el instalador Windows carece de firma Authenticode.

---

## Planes definidos en código

Configurados en [shared/plans-config.ts](./shared/plans-config.ts):

| Plan | Orientación | Dispositivos máx. | Cuota de texto en Gateway |
| :--- | :--- | :--- | :--- |
| **Alpha Seed** (`free`, 0 €/mes) | Primer contacto individual | 1 dispositivo | 50 peticiones/día |
| **Alpha Pulse** (`pro`, 19 €/mes) | Uso diario con PC + Android | 2 dispositivos (con puente) | 250 peticiones/día |
| **Alpha Enterprise** (`enterprise`, 79 €/mes) | Equipos y ajuste avanzado | 5 dispositivos (con puente) | 1.000 peticiones/día |

*(La cuota de generación de imágenes definida internamente permanece inactiva mientras `IMAGE_GENERATION_ENABLED` esté en `false`.)*

---

## Documentación ampliada

- [FEATURES.md](./FEATURES.md) — Catálogo completo clasificado (`Disponible`, `Disponible con configuración`, `Experimental`, `Parcial`, `Deshabilitada`, `Planificada`).
- [SECURITY.md](./SECURITY.md) — Modelo de permisos, cifrado por plataforma, datos externos, kill-switch y limitaciones reales.
- [INTEGRATIONS.md](./INTEGRATIONS.md) — Conectores, proveedores IA, claves necesarias, costes y límites.
- [ROADMAP.md](./ROADMAP.md) — Funcionalidades futuras y pendientes sin fecha comprometida.
- [CHANGELOG.md](./CHANGELOG.md) — Historial técnico verificado por versión (`v0.1.0` – `v0.4.0`).

---

## Licencia

Distribuido bajo la licencia **Apache License 2.0** (`Copyright 2025 Alpha Genesis Lab`). Consulta el texto completo en [LICENSE](./LICENSE).
