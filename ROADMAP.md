# Hoja de Ruta (`ROADMAP.md`)

Este archivo recoge únicamente capacidades **planificadas o en desarrollo futuro** que **todavía no están disponibles** para uso general en `v0.4.0`.

> Todas las entradas de este documento representan líneas de trabajo previstas **sin fecha de lanzamiento comprometida**. Ninguna debe tomarse como promesa comercial ni fecha cerrada.

---

## Conectores, Voz y Distribución

- **Modo 100 % Offline real en Escritorio (`BrainOS` + Ollama + STT/TTS locales):** conectar correctamente el selector `Local (Ollama)` al pipeline principal `BrainOS`, junto a empaquetado más limpio de STT local sin requerir dependencias externas manuales (`ffmpeg.exe` aparte). *Estado: Parcial/desconectado actualmente · Sin fecha comprometida.*
- **Activación de generación visual de imágenes en la nube:** habilitar `media_create_image` (`IMAGE_GENERATION_ENABLED`) cuando se complete su integración y control de costes en producción. *Estado: Deshabilitada actualmente · Sin fecha comprometida.*
- **Clonación vocal en la nube (GPU):** enviar la muestra opcional de 10 s a infraestructura propia bajo consentimiento explícito y cuotas por plan sin exigir servidor local. *Estado: Planificada · Sin fecha comprometida.*
- **Verificación automática de tipos (`tsc`) en ediciones VS Code MCP:** ejecutar comprobación automática de tipos tras cada ronda de parches en el editor. *Estado: Planificada · Sin fecha comprometida.*
- **Marketplace dinámico para servidores MCP externos de terceros:** instalar y aislar servidores MCP arbitrarios con permisos por conector. *Estado: Planificada · Sin fecha comprometida.*
- **Firma digital comercial Authenticode activa en CI + Distribución en Google Play Store:** cargar certificado comercial de firma de código en Windows para eliminar advertencias de SmartScreen y adaptar permisos de Android (como instalación APK externa y Servicio de Accesibilidad) a políticas de tienda oficial. *Estado: Planificada · Sin fecha comprometida.*

---

## Continuidad Física PC ↔ Móvil (`Tanda 4` en backlog interno)

- **Relevo Vivo y App-Cast táctil PC ↔ Móvil:** transferir la vista de un documento o ventana clave entre Windows y Android con interfaz táctil adaptada. *Estado: Planificada · Sin fecha comprometida.*
- **Cámara escáner directa a formulario PC y firma visual móvil en PDF:** capturar documentos impresos en escritorio para rellenar plantillas o estampar firma manuscrita limpia en PDFs del PC. *Estado: Planificada · Sin fecha comprometida.*
- **Memoria espacial y asistente en tienda:** recordar ubicaciones físicas fotografiadas y escanear tarjetas de visita o códigos QR hacia contactos/Notion. *Estado: Planificada · Sin fecha comprometida.*
- **Lectura interactiva de PDFs (*barge-in* continuo) y grabación sin cobertura:** interrumpir y reanudar lectura larga de documentos o grabar notas sin red para sincronizarlas al recuperar conexión. *Estado: Planificada · Sin fecha comprometida.*
- **Automatización contextual local por ubicación (`Geofence Opt-in`):** recordatorios locales en Android al entrar o salir de lugares autorizados sin rastreo remoto. *Estado: Planificada · Sin fecha comprometida.*

---

## Privacidad Avanzada y Modo Empresa (`Tanda 5` en backlog interno)

- **Memoria fotográfica local cifrada (`OCR Timeline Opt-in`):** búsqueda local sobre texto visible en pantalla con caducidad y auto-borrado configurable. *Estado: Planificada · Sin fecha comprometida.*
- **Modo Discreto al compartir pantalla y organización de Escritorio/Descargas:** ocultar conversaciones o recuerdos privados en 1 clic durante videollamadas y ordenar descargas locales. *Estado: Planificada · Sin fecha comprometida.*
- **Recuperación de proyectos antiguos y empaquetado de entregas (ZIP/PDF).** *Estado: Planificada · Sin fecha comprometida.*
- **Modo Empresa sin Terminal + Audit Log local inmutable:** desactivar herramientas de consola en perfiles no técnicos y registrar trazas criptográficas SHA-256 locales. *Estado: Planificada · Sin fecha comprometida.*

---

## Plataformas Adicionales y Salud Conectada

- **Alpha para iOS (iPhone / iPad):** aplicación nativa conectada al mismo ecosistema de cuenta y puente. *Estado: Planificada · Sin fecha comprometida.*
- **Integración voluntaria con pasarelas de salud (`Health Connect` y `Apple HealthKit`):** ampliar las rutinas opcionales de descanso hacia métricas cotidianas bajo estricto consentimiento, manteniendo siempre la regla de **no emitir diagnósticos médicos** ni sustituir a familiares o profesionales sanitarios. *Estado: Planificada · Sin fecha comprometida.*
