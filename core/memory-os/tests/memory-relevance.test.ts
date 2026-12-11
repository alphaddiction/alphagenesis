import assert from 'assert';
import { MemorySearch } from '../search/memory-search';
import { IMemoryEntry } from '../types';

function runTests() {
  const search = new MemorySearch();
  const now = new Date().toISOString();
  const entries: IMemoryEntry[] = [
    {
      id: 'm1',
      workspaceId: 'ws1',
      userId: 'u1',
      category: 'Conversation',
      title: 'Saludo inicial',
      content: 'Hola, qué tal estás hoy',
      tags: ['saludo'],
      metadata: {},
      createdAt: now,
      updatedAt: now,
      lastAccess: now,
      accessCount: 1,
      importance: 4
    },
    {
      id: 'm2',
      workspaceId: 'ws1',
      userId: 'u1',
      category: 'FileInsight',
      title: 'Puerto de Voice Studio',
      content: 'VoiceStudio API v0.6.0 corre en http://127.0.0.1:3900 usando omnivoice-gguf con Vulkan.',
      tags: ['voicestudio', 'puerto', 'audio'],
      metadata: {},
      createdAt: now,
      updatedAt: now,
      lastAccess: now,
      accessCount: 1,
      importance: 9
    },
    {
      id: 'm3',
      workspaceId: 'ws1',
      userId: 'u1',
      category: 'Preference',
      title: 'Idioma y estilo de código',
      content: 'Alberto prefiere respuestas directas en español y arquitectura modular en TypeScript.',
      tags: ['preferencia', 'typescript'],
      metadata: {},
      createdAt: now,
      updatedAt: now,
      lastAccess: now,
      accessCount: 1,
      importance: 8
    }
  ];

  // Búsqueda con tildes y palabras sueltas debe priorizar FileInsight de VoiceStudio
  const res1 = search.searchRelevant(entries, '¿En qué puerto está VoiceStudio?', {
    workspaceId: 'ws1',
    limit: 2
  });
  assert.ok(res1.length >= 1);
  assert.strictEqual(res1[0].id, 'm2');

  // Búsqueda de preferencias
  const res2 = search.searchRelevant(entries, 'preferencia idioma TypeScript', {
    workspaceId: 'ws1',
    limit: 2
  });
  assert.ok(res2.length >= 1);
  assert.strictEqual(res2[0].id, 'm3');

  console.log('ALL MEMORY RELEVANCE TESTS PASSED');
}

runTests();
