# Alpha Genesis · Android Mobile Edition (`apps/mobile`)

Aplicación nativa Android (Kotlin + Jetpack Compose) centrada en el uso por voz de bolsillo con la estética de Alpha Genesis y validación obligatoria de licencia mediante **Alpha Cloud Gateway**.

## Capacidades integradas (`v0.1.11`)
- **Identidad móvil exclusiva**: icono y emblema dedicados en Android (`drawable-nodpi/alpha_logo.png` + adaptive icons) independientes del logo de Windows.
- **Recordatorios hablados inteligentes (`AlphaReminderSpeakerService` + `ReminderSpeechHelper`)**: además de la notificación, al sonar la alarma Alpha baja suavemente la música y te habla diciendo **«Oye [tu nombre]: [recordatorio]»** incluso con pantalla apagada; si el móvil está en silencio o vibración respeta el altavoz y solo habla si llevas auriculares/Bluetooth (interruptor en *Control y Privacidad*).
- **Verificación universal de contactos y llamadas 100 % manos libres**: contraste automático por nombre y por número en **cuenta de Google, memoria del teléfono y tarjetas SIM** (`PhoneLookup` + `CommonDataKinds.Phone` + `SimPhonebookContract`, con normalización `+34`/`0034`). Si ya existe, indica con qué nombre está guardado y llama al instante; si es un número nuevo, pide confirmación, permite editarlo y ofrece guardarlo en agenda por voz (`"guárdalo como..."`) o en 1 toque.
- **Memoria compartida PC ↔ Móvil**: sincronización cifrada bajo consentimiento con `/v1/memory` del Gateway (`[ACTION_MEMORY|...]`), consulta/borrado por recuerdo y caché cifrada offline.
- **Control de batería y escucha continua**: acceso directo a *Batería sin restricciones*, `ForegroundService` de micrófono (`Pausar / Detener`), detección real de llamada (`AudioManager.mode`), reintento automático ante fallos `5 / 11` y filtro `"Alpha..."`.
- **Auto-actualizador nativo (`AndroidAppUpdater`) y firma fija**: consulta `releases/latest`, descarga el `.apk` en caché y actualiza encima manteniendo tus datos cifrados.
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
