# Alpha Genesis · Android Mobile Edition (`apps/mobile`)

Aplicación nativa Android (Kotlin + Jetpack Compose) centrada en el uso por voz de bolsillo con la estética de Alpha Genesis y validación obligatoria de licencia mediante **Alpha Cloud Gateway**.

## Capacidades integradas (`v0.1.8`)
- **Identidad móvil exclusiva**: icono y emblema dedicados en Android (`drawable-nodpi/alpha_logo.png` + adaptive icons) independientes del logo de Windows.
- **Entrada en `Modo Voz` + cambio 1-toque a `Modo Chat`**: orbe interactivo reactivo, interrupción al tocar (*barge-in*), bucle `Continuo` y subtítulo discreto opcional.
- **Streaming SSE frase a frase y Voz HD opcional**: empieza a hablar en cuanto termina la primera frase, con selector de velocidad, detección precisa de llamada real sin falsas pausas en dictado, reintento automático ante fallos transitorios de motor de voz y opción de voz Gemini HD con respaldo local.
- **Escucha real en segundo plano + palabra clave «Alpha»**: `ForegroundService` de micrófono con notificación visible (`Pausar / Detener`), control por botón de auriculares (`MediaSession`), mosaico rápido (*Hablar con Alpha*) y bucle de escucha continua al minimizar con filtro opcional `"Alpha..."` (`WakeWordHelper`).
- **Auto-actualizador nativo (`AndroidAppUpdater`) y firma fija**: consulta `releases/latest`, descarga el `.apk` en caché y lanza el instalador del sistema manteniendo tus datos cifrados.
- **Compartir y bolsillo real**: recepción de fotos, texto y **PDFs** desde otras apps (`ACTION_SEND`), cámara directa desde Modo Voz, borradores hacia WhatsApp/Calendario y alarmas de recordatorio.
- **Llamadas con detección Dual-SIM**: resolución de contactos, detección de tarjeta SIM / preferencia por voz y confirmación previa antes de marcar con `TelecomManager`.
- **Seguridad local y remota**: activación obligatoria por token cifrada con `AndroidKeyStore` (`AES-256-GCM`), historial cifrado en disco, bloqueo biométrico opcional y Modo Emergencia.

## Compilar y probar en local (Windows)
```powershell
cd apps/mobile
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot"
.\gradlew.bat testDebugUnitTest assembleDebug
```
El APK de depuración se genera en `apps/mobile/app/build/outputs/apk/debug/app-debug.apk`.
