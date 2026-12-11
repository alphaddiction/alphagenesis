const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const eventBus = require('./event-bus');

class MemoryManager {
  constructor() {
    this.memoryPath = null;
    this.conversations = {};
  }

  initialize() {
    try {
      const userDataPath = app.getPath('userData');
      const memoryDir = path.join(userDataPath, 'memory');
      
      if (!fs.existsSync(memoryDir)) {
        fs.mkdirSync(memoryDir, { recursive: true });
      }

      this.memoryPath = path.join(memoryDir, 'history.json');

      if (fs.existsSync(this.memoryPath)) {
        const fileContent = fs.readFileSync(this.memoryPath, 'utf8');
        this.conversations = JSON.parse(fileContent);
      } else {
        this.save();
      }

      console.log('✅ Memory Manager inicializado. Ruta:', this.memoryPath);
      eventBus.publish('memory:loaded', this.conversations);
    } catch (err) {
      console.error('❌ Error al inicializar MemoryManager:', err);
    }
  }

  getHistory(conversationId) {
    if (!this.conversations[conversationId]) {
      this.conversations[conversationId] = [];
    }
    return this.conversations[conversationId];
  }

  saveMessage(conversationId, message) {
    if (!this.conversations[conversationId]) {
      this.conversations[conversationId] = [];
    }

    const newMessage = {
      id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
      role: message.role, // 'user' o 'assistant'
      content: message.content,
      timestamp: message.timestamp || new Date().toISOString()
    };

    this.conversations[conversationId].push(newMessage);
    this.save();

    eventBus.publish('memory:message-saved', { conversationId, message: newMessage });
    return newMessage;
  }

  clearHistory(conversationId) {
    this.conversations[conversationId] = [];
    this.save();
    eventBus.publish('memory:cleared', conversationId);
    return [];
  }

  save() {
    if (!this.memoryPath) return;
    try {
      fs.writeFileSync(this.memoryPath, JSON.stringify(this.conversations, null, 2), 'utf8');
    } catch (err) {
      console.error('❌ Error al guardar history.json:', err);
    }
  }
}

module.exports = new MemoryManager();
