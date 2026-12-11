import assert from 'assert';
import '../../genesis-core/index';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { NotionExecutor, NotionFetchProvider, extractNotionId, buildNotionBlocksFromText } from '../executors/notion-executor';

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function runTests() {
  const requests: Array<{
    url: string;
    method: string;
    body: {
      properties?: {
        Tarea?: { title?: Array<{ text?: { content?: string } }> };
        Fecha?: { date?: { start?: string } };
        Estado?: { status?: { name?: string } };
        Completado?: { checkbox?: boolean };
      };
      children?: unknown[];
    } | null;
    auth: string | null;
    version: string | null;
  }> = [];

  try {
    // 1. Extracción robusta de IDs desde URL o hex limpio
    assert.strictEqual(
      extractNotionId('https://www.notion.so/alpha/Tablero-Alpha-ab12cd34ef567890ab12cd34ef567890?v=1234'),
      'ab12cd34-ef56-7890-ab12-cd34ef567890'
    );
    assert.strictEqual(
      extractNotionId('12345678-1234-1234-1234-1234567890ab'),
      '12345678-1234-1234-1234-1234567890ab'
    );
    assert.throws(() => extractNotionId('no-es-un-id-valido'));

    // 2. Conversión de texto/markdown en bloques de Notion
    const blocks = buildNotionBlocksFromText('# Reunión Alpha\n- Revisar gateway\n- [x] Subir v0.1.1');
    assert.strictEqual(blocks.length, 3);
    assert.strictEqual(blocks[0].type, 'heading_1');
    assert.strictEqual(blocks[1].type, 'bulleted_list_item');
    assert.strictEqual(blocks[2].type, 'to_do');
    assert.strictEqual((blocks[2].to_do as { checked?: boolean })?.checked, true);

    // 3. Visibilidad condicional en ActionToolBridge según configuración
    NotionExecutor.setTokenResolverForTests(() => '');
    const disabledTools = ActionToolBridge.getToolDeclarations({ notionEnabled: false });
    assert.strictEqual(disabledTools.some((t) => t.name === 'notion_search'), false);

    NotionExecutor.setTokenResolverForTests(() => 'ntn_test_secret_token_123456');
    const enabledTools = ActionToolBridge.getToolDeclarations();
    assert.strictEqual(enabledTools.some((t) => t.name === 'notion_search'), true);
    assert.strictEqual(enabledTools.some((t) => t.name === 'notion_create_item'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('notion_create_item'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('notion_update_page'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('notion_search'), false);

    // 4. Mock de API REST oficial de Notion v1
    NotionExecutor.setFetchForTests((async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      const headers = new Headers(init?.headers || {});
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      requests.push({
        url,
        method,
        body: parsedBody,
        auth: headers.get('Authorization'),
        version: headers.get('Notion-Version')
      });

      if (url.endsWith('/users/me') && method === 'GET') {
        return mockJsonResponse({
          object: 'user',
          name: 'Alpha Integración',
          bot: { workspace_name: 'Workspace Alberto' }
        });
      }

      if (url.endsWith('/search') && method === 'POST') {
        return mockJsonResponse({
          results: [
            {
              object: 'database',
              id: 'db111111-1111-1111-1111-111111111111',
              url: 'https://notion.so/db1',
              last_edited_time: '2026-12-11T12:00:00.000Z',
              title: [{ plain_text: 'Agenda y Reuniones' }],
              properties: {
                Tarea: { type: 'title' },
                Fecha: { type: 'date' },
                Estado: { type: 'status', status: { options: [{ name: 'Pendiente' }, { name: 'Hecho' }] } },
                Completado: { type: 'checkbox' }
              }
            }
          ]
        });
      }

      if (url.endsWith('/databases/db111111-1111-1111-1111-111111111111') && method === 'GET') {
        return mockJsonResponse({
          object: 'database',
          id: 'db111111-1111-1111-1111-111111111111',
          title: [{ plain_text: 'Agenda y Reuniones' }],
          properties: {
            Tarea: { type: 'title' },
            Fecha: { type: 'date' },
            Estado: { type: 'status' },
            Completado: { type: 'checkbox' }
          }
        });
      }

      if (url.endsWith('/databases/db111111-1111-1111-1111-111111111111/query') && method === 'POST') {
        return mockJsonResponse({
          has_more: false,
          results: [
            {
              id: 'aa222222-2222-2222-2222-222222222222',
              url: 'https://notion.so/aa2',
              properties: {
                Tarea: { type: 'title', title: [{ plain_text: 'Revisión con amigo' }] },
                Fecha: { type: 'date', date: { start: '2026-12-12T17:00:00' } },
                Estado: { type: 'status', status: { name: 'Pendiente' } }
              }
            }
          ]
        });
      }

      if (url.endsWith('/pages') && method === 'POST') {
        return mockJsonResponse({
          id: 'bb333333-3333-3333-3333-333333333333',
          url: 'https://notion.so/bb3',
          properties: parsedBody?.properties
        });
      }

      if (url.endsWith('/pages/aa222222-2222-2222-2222-222222222222') && method === 'GET') {
        return mockJsonResponse({
          id: 'aa222222-2222-2222-2222-222222222222',
          url: 'https://notion.so/aa2',
          parent: { type: 'database_id', database_id: 'db111111-1111-1111-1111-111111111111' },
          properties: {
            Tarea: { type: 'title', title: [{ plain_text: 'Revisión con amigo' }] },
            Completado: { type: 'checkbox', checkbox: false }
          }
        });
      }

      if (url.endsWith('/blocks/aa222222-2222-2222-2222-222222222222/children?page_size=60') && method === 'GET') {
        return mockJsonResponse({
          has_more: false,
          results: [
            { type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'Notas de prueba' }] } },
            { type: 'to_do', to_do: { checked: false, rich_text: [{ plain_text: 'Probar Notion Sync' }] } }
          ]
        });
      }

      if (url.endsWith('/pages/aa222222-2222-2222-2222-222222222222') && method === 'PATCH') {
        return mockJsonResponse({
          id: 'aa222222-2222-2222-2222-222222222222',
          url: 'https://notion.so/aa2',
          properties: {
            Tarea: { type: 'title', title: [{ plain_text: 'Revisión con amigo' }] }
          }
        });
      }

      if (url.endsWith('/blocks/aa222222-2222-2222-2222-222222222222/children') && method === 'PATCH') {
        return mockJsonResponse({ results: parsedBody?.children || [] });
      }

      return mockJsonResponse({ message: 'Not found' }, 404);
    }) as NotionFetchProvider);

    // Probar conexión inicial
    const conn = await NotionExecutor.testConnection('ntn_test_secret_token_123456');
    assert.strictEqual(conn.ok, true);
    assert.strictEqual(conn.workspaceName, 'Workspace Alberto');
    assert.strictEqual(conn.accessibleCount, 1);

    // Búsqueda y consulta
    const searchRes = await ActionToolBridge.executeTool('notion_search', { query: 'Agenda' }, process.cwd());
    assert.strictEqual(searchRes.success, true);
    assert.strictEqual(searchRes.data.results[0].title, 'Agenda y Reuniones');

    const queryRes = await ActionToolBridge.executeTool(
      'notion_query_database',
      { databaseId: 'db111111-1111-1111-1111-111111111111' },
      process.cwd()
    );
    assert.strictEqual(queryRes.success, true);
    assert.strictEqual(queryRes.data.items[0].properties.Estado, 'Pendiente');

    const readRes = await ActionToolBridge.executeTool(
      'notion_read_page',
      { pageId: 'https://notion.so/Alpha-aa222222222222222222222222222222?pvs=4' },
      process.cwd()
    );
    assert.strictEqual(readRes.success, true);
    assert.ok(readRes.data.content.includes('## Notas de prueba'));
    assert.ok(readRes.data.content.includes('[ ] Probar Notion Sync'));

    // ApprovalGate bloqueando si el usuario deniega
    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const deniedCreate = await ActionToolBridge.executeTool(
      'notion_create_item',
      {
        parentId: 'db111111-1111-1111-1111-111111111111',
        title: 'Reunión no autorizada'
      },
      process.cwd()
    );
    assert.strictEqual(deniedCreate.success, false);
    assert.strictEqual(deniedCreate.deniedByUser, true);

    // ApprovalGate permitiendo -> mapeo automático de columnas ("Tarea", "Fecha", "Estado")
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    const createdRes = await ActionToolBridge.executeTool(
      'notion_create_item',
      {
        parentId: 'db111111-1111-1111-1111-111111111111',
        title: 'Reunión producto con cliente',
        date: '2026-12-15T18:00:00',
        status: 'Pendiente',
        content: '- Preparar demo\n- Revisar conectores'
      },
      process.cwd()
    );
    assert.strictEqual(createdRes.success, true);
    assert.strictEqual(createdRes.data.created, true);

    const createReq = requests.find((r) => r.url.endsWith('/pages') && r.method === 'POST');
    assert.ok(createReq);
    assert.strictEqual(createReq!.auth, 'Bearer ntn_test_secret_token_123456');
    assert.strictEqual(createReq!.version, '2022-06-28');
    assert.strictEqual(createReq!.body?.properties?.Tarea?.title?.[0]?.text?.content, 'Reunión producto con cliente');
    assert.strictEqual(createReq!.body?.properties?.Fecha?.date?.start, '2026-12-15T18:00:00');
    assert.strictEqual(createReq!.body?.properties?.Estado?.status?.name, 'Pendiente');
    assert.strictEqual(createReq!.body?.children?.length, 2);

    // Actualizar página + añadir bloque
    const updateRes = await ActionToolBridge.executeTool(
      'notion_update_page',
      {
        pageId: 'aa222222-2222-2222-2222-222222222222',
        completed: true,
        appendContent: '- Acta cerrada'
      },
      process.cwd()
    );
    assert.strictEqual(updateRes.success, true);
    assert.strictEqual(updateRes.data.appendedBlocksCount, 1);

    const patchPageReq = requests.find((r) => r.url.endsWith('/pages/aa222222-2222-2222-2222-222222222222') && r.method === 'PATCH');
    assert.ok(patchPageReq);
    assert.strictEqual(patchPageReq!.body?.properties?.Completado?.checkbox, true);

    console.log('ALL NOTION SYNC TESTS PASSED');
  } finally {
    NotionExecutor.setFetchForTests(null);
    NotionExecutor.setTokenResolverForTests(null);
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
  }
}

runTests().catch((err) => {
  console.error('NOTION SYNC TESTS FAILED:', err);
  process.exit(1);
});
