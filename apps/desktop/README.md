# Alpha Desktop Application (/apps/desktop)

Este canal representa la aplicación de escritorio oficial de Alpha para Windows, construida sobre Electron.

## Funcionalidades
1.  **Ejecución en Tray (Bandeja del sistema)**: Cerrar la ventana principal no destruye el proceso; se minimiza en segundo plano y se puede invocar desde el menú de la bandeja.
2.  **Atajo Global (`Ctrl+Alt+A`)**: Oculta y muestra la ventana de conversación instantáneamente desde cualquier parte de Windows.
3.  **Inicio Automático**: Configurable para arrancar con el inicio del sistema operativo Windows.
4.  **Developer Mode vs User Mode**: Modos visuales conmutables que muestran u ocultan la telemetría interna del motor de IA (tokens, latencias, capabilities, logs).
5.  **Ingestión del Proyecto**: Conectores e IPC preparados para leer documentación en caliente de `/docs/PROJECT_GENESIS/` e historial de Git.

## Cómo Ejecutar
Para iniciar la aplicación de escritorio en modo desarrollo, primero asegúrate de que el servidor Next.js está listo y ejecuta:

```bash
npx electron apps/desktop/main.js
```
