import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import '../../genesis-core/index';
import {
  brainOS,
  configManager,
  eventBus,
  personaService,
  serviceRegistry,
  userModelManager
} from '../../genesis-core/index';
import { ActionToolBridge } from '../../action-os/bridge/action-tool-bridge';
import { UserModelManager } from '../user-model-manager';

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-user-model-test-'));
  userModelManager.setStorageDirForTests(tmpDir);

  try {
    // 1. Perfil inicial limpio (sin referencias heredadas del e-commerce)
    const initial = await userModelManager.getProfile('alberto_genesis_id');
    assert.strictEqual(initial.userId, 'alberto_genesis_id');
    assert.ok(
      !initial.businessGoals.some((g) => g.description.toLowerCase().includes('alpha addiction')),
      'El perfil inicial no debe incluir metas del e-commerce'
    );

    // 2. Observación pasiva: jerga, humor, estilo, temas y rutinas horarias
    const manager = new UserModelManager({ baseDir: path.join(tmpDir, 'isolated') });
    await manager.observeInteraction({
      userId: 'u_test',
      message: 'Tio que brutal mola mucho el logo de voz con whisper jaja, ve al grano sin rodeos',
      timestamp: new Date(2026, 11, 10, 19, 15, 0),
      platform: 'desktop'
    });
    await manager.observeInteraction({
      userId: 'u_test',
      message: 'Vale crack, dime el codigo de typescript en electron',
      timestamp: new Date(2026, 11, 10, 20, 10, 0),
      platform: 'desktop'
    });
    const learned = await manager.observeInteraction({
      userId: 'u_test',
      message: 'Genial, seguimos con la memoria y el audio',
      timestamp: new Date(2026, 11, 10, 21, 5, 0),
      platform: 'desktop'
    });

    assert.strictEqual(learned.interactionCount, 3, `interactionCount was ${learned.interactionCount}`);
    assert.strictEqual(learned.toneProfile.closeness, 'cercano');
    assert.strictEqual(learned.toneProfile.preferredLength, 'conciso');
    assert.strictEqual(learned.toneProfile.usesHumor, true);
    assert.ok(learned.vocabulary.slangAndPhrases.some((s) => s.phrase === 'tio'), 'missing slang tio');
    assert.ok(learned.vocabulary.slangAndPhrases.some((s) => s.phrase === 'brutal'), 'missing slang brutal');
    assert.ok(
      learned.vocabulary.recurringTopics.some((t) => t.phrase === 'voz y audio'),
      `missing topic voz y audio: ${JSON.stringify(learned.vocabulary.recurringTopics)}`
    );
    assert.ok(
      learned.vocabulary.recurringTopics.some((t) => t.phrase === 'codigo y arquitectura'),
      `missing topic codigo y arquitectura: ${JSON.stringify(learned.vocabulary.recurringTopics)}`
    );
    assert.ok(
      learned.inferredHabits.routines.length >= 1,
      `missing routines: ${JSON.stringify(learned.inferredHabits)}`
    );

    // 3. Prompt context + PersonaEngine injection
    const promptCtx = await manager.buildPromptContext('u_test');
    assert.ok(promptCtx.includes('conciso'));
    assert.ok(promptCtx.includes('tio'));
    assert.ok(promptCtx.includes('Temas frecuentes: voz y audio'));
    const composedPrompt = await personaService.composeSystemInstructions('Recuerdo previo de prueba', promptCtx);
    assert.ok(composedPrompt.includes('=== PERFIL ADAPTATIVO DEL USUARIO ==='));
    assert.ok(composedPrompt.includes('=== MEMORIA SEMÁNTICA RECUPERADA ==='));
    assert.ok(composedPrompt.includes('tio'));

    // 4. ActionToolBridge tools y respeto de userConsents.adaptiveUserModel
    await configManager.set('userConsents', {
      persistentMemory: true,
      adaptiveUserModel: true
    });

    const updateRes = await ActionToolBridge.executeTool(
      'user_model_update_preference',
      {
        closeness: 'cercano',
        preferredLength: 'conciso',
        note: 'Prefiere ejemplos prácticos en TypeScript',
        goalDescription: 'Añadir comandos de voz en segundo plano'
      },
      process.cwd(),
      'req-um-1'
    );
    assert.strictEqual(updateRes.success, true);
    assert.strictEqual(updateRes.data.updated, true);

    const getRes = await ActionToolBridge.executeTool('user_model_get', {}, process.cwd(), 'req-um-2');
    assert.strictEqual(getRes.success, true);
    assert.ok(getRes.data.vocabulary.customNotes.includes('Prefiere ejemplos prácticos en TypeScript'));

    // 5. Integración E2E con BrainOS + consentimiento activo vs desactivado
    let capturedSystemPrompt = '';
    const originalProvider = serviceRegistry.has('ai:provider:google')
      ? serviceRegistry.get<any>('ai:provider:google')
      : null;

    serviceRegistry.register('ai:provider:google', {
      async generateStream(messages: any[], _opts: any, onChunk: (c: string) => void) {
        const sys = messages.find((m) => m.role === 'system');
        capturedSystemPrompt = sys?.content || '';
        onChunk('OK_USER_MODEL');
        return { response: 'OK_USER_MODEL', model: 'mock-gemini', toolCalls: [] };
      }
    });

    try {
      let contextLoadedEvent: any = null;
      const unsub = eventBus.subscribe('request:context-loaded', (ev) => {
        contextLoadedEvent = ev.payload;
      });

      await new Promise<void>((resolve) => {
        brainOS.executeChatStream(
          'req-um-e2e-1',
          'Venga tio, vamos al grano con el audio',
          [],
          process.cwd(),
          () => {},
          () => resolve()
        );
      });

      assert.strictEqual(contextLoadedEvent?.userModelContextFound, true);
      assert.ok(capturedSystemPrompt.includes('=== PERFIL ADAPTATIVO DEL USUARIO ==='));
      assert.ok(capturedSystemPrompt.includes('Prefiere ejemplos prácticos en TypeScript'));

      // Desactivar consentimiento adaptiveUserModel: ni ActionOS ni BrainOS deben actualizar/inyectar
      await configManager.set('userConsents', {
        persistentMemory: false,
        adaptiveUserModel: false
      });

      const deniedUpdate = await ActionToolBridge.executeTool(
        'user_model_update_preference',
        { note: 'No debe guardarse' },
        process.cwd(),
        'req-um-3'
      );
      assert.strictEqual(deniedUpdate.success, true);
      assert.strictEqual(deniedUpdate.data.updated, false);

      capturedSystemPrompt = '';
      contextLoadedEvent = null;
      await new Promise<void>((resolve) => {
        brainOS.executeChatStream(
          'req-um-e2e-2',
          'Mensaje con consentimiento desactivado',
          [],
          process.cwd(),
          () => {},
          () => resolve()
        );
      });
      unsub();

      assert.strictEqual(contextLoadedEvent?.userModelContextFound, false);
      assert.ok(!capturedSystemPrompt.includes('=== PERFIL ADAPTATIVO DEL USUARIO ==='));
    } finally {
      if (originalProvider) {
        serviceRegistry.register('ai:provider:google', originalProvider);
      }
    }

    // 6. Reset de perfil
    const reset = await userModelManager.resetProfile('alberto_genesis_id');
    assert.strictEqual(reset.interactionCount, 0);
    assert.strictEqual(reset.vocabulary.customNotes.length, 0);

    console.log('ALL USER MODEL ADAPTIVE TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
