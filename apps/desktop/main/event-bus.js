const EventEmitter = require('events');

class EventBus extends EventEmitter {
  constructor() {
    super();
    // Aumentar el límite de listeners para evitar advertencias de Node.js al registrar múltiples motores
    this.setMaxListeners(30);
  }

  /**
   * Publica un evento con los datos asociados.
   * @param {string} event - Nombre del evento.
   * @param {any} data - Datos del evento.
   */
  publish(event, data) {
    this.emit(event, data);
  }

  /**
   * Se suscribe a un evento. Retorna una función para cancelar la suscripción.
   * @param {string} event - Nombre del evento.
   * @param {Function} callback - Callback a ejecutar cuando ocurra el evento.
   * @returns {Function} Función desuscriptora.
   */
  subscribe(event, callback) {
    this.on(event, callback);
    return () => {
      this.off(event, callback);
    };
  }
}

// Singleton de Event Bus para toda la aplicación Electron
module.exports = new EventBus();
