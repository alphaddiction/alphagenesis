# Alpha Genesis · Android Mobile Edition (`apps/mobile`)

Aplicación nativa Android (Kotlin + Jetpack Compose) adaptada para uso de bolsillo con la identidad visual de Alpha Genesis y validación obligatoria de licencia mediante **Alpha Cloud Gateway**.

## Qué incluye esta edición móvil
- **Arranque Holográfico Semilla de la Vida**: animación Compose Canvas fiel a la edición de escritorio.
- **Activación obligatoria con Token**: bóveda cifrada con **Android KeyStore (AES-256-GCM)**, vinculación de dispositivo (`X-Alpha-Device-Id`, `platform: "android"`) y control de cuota/dispositivos por plan (`Alpha Seed`: 1, `Alpha Pulse`: 2, `Alpha Enterprise`: 5).
- **Interfaz mínima sin menús recargados**: un único hub de conversación, voz y cámara/galería más una hoja discreta de control, privacidad de voz y **Modo Emergencia** (desvinculación o auto-revocación remota).
- **Diseño 100% adaptable**: responde con fluidez a teléfonos compactos (`< 360dp`), pantallas grandes, modo horizontal y teclado virtual (`imePadding`).

## Compilar y probar en local (Windows)
```powershell
cd apps/mobile
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot"
.\gradlew.bat testDebugUnitTest assembleDebug
```
El APK de depuración se genera en `apps/mobile/app/build/outputs/apk/debug/app-debug.apk`.
