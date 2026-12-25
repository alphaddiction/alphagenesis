import assert from 'assert';
import * as http from 'http';
import '../../../../genesis-core/index';
import { configManager } from '../../../../genesis-core/index';
import { GoogleAuthentication } from '../client/google-authentication';
import { GoogleAIProvider } from '../services/google-provider';
import { GoogleRequestMapper } from '../mapping/google-request-mapper';
import { GoogleErrorHandler } from '../errors/google-error-handler';
import { GoogleSTTProvider } from '../../../../voice/stt/providers/google-stt-provider';
import { handleGatewayRequest, GatewayEnv } from '../../../../../cloud/gateway/src/index';

async function runTests() {
  // 1. Pruebas unitarias directas del Worker (health, auth, whitelist, rate-limit)
  const testEnv: GatewayEnv = {
    GEMINI_API_KEY: 'AIzaTestFakeServerSecretKey',
    ALPHA_GATEWAY_TOKENS: 'ALPHA-TEST-1, ALPHA-TEST-2',
    DAILY_LIMIT_PER_TOKEN: '2'
  };

  const healthRes = await handleGatewayRequest(new Request('https://gw.test/health'), testEnv);
  assert.strictEqual(healthRes.status, 200);
  const healthJson: any = await healthRes.json();
  assert.strictEqual(healthJson.ok, true);
  assert.strictEqual(healthJson.geminiConfigured, true);
  assert.strictEqual(healthJson.authConfigured, true);

  const unauthRes = await handleGatewayRequest(new Request('https://gw.test/v1/verify'), testEnv);
  assert.strictEqual(unauthRes.status, 401);

  const verifyRes = await handleGatewayRequest(
    new Request('https://gw.test/v1/verify', {
      headers: { Authorization: 'Bearer ALPHA-TEST-2' }
    }),
    testEnv
  );
  assert.strictEqual(verifyRes.status, 200);
  const verifyJson: any = await verifyRes.json();
  assert.strictEqual(verifyJson.valid, true);
  assert.strictEqual(verifyJson.remainingToday, 2);

  const blockedModelRes = await handleGatewayRequest(
    new Request('https://gw.test/v1/gemini/unauthorized-model:generateContent', {
      method: 'POST',
      headers: { Authorization: 'Bearer ALPHA-TEST-2', 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [] })
    }),
    testEnv
  );
  assert.strictEqual(blockedModelRes.status, 403);

  // 2. Servidor HTTP local simulando el Gateway en la nube para validar el cliente completo sin API key local
  let seenAuthHeader = '';
  let seenTargetPath = '';

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || '/';
    if (req.method === 'GET' && reqUrl === '/v1/verify') {
      if (req.headers.authorization !== 'Bearer ALPHA-CLOUD-CLIENT') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, valid: true, remainingToday: 249, dailyLimit: 250 }));
      return;
    }

    if (req.method === 'POST' && reqUrl.startsWith('/v1/gemini/')) {
      seenAuthHeader = String(req.headers.authorization || '');
      seenTargetPath = reqUrl;

      if (reqUrl.endsWith(':streamGenerateContent')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const streamPayload = [
          {
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Hola desde Alpha Cloud! ' },
                    {
                      functionCall: { name: 'filesystem_list', args: { path: '.' }, id: 'remote_fc_1' },
                      thoughtSignature: 'sig_abc_123'
                    }
                  ]
                }
              }
            ]
          }
        ];
        res.end(JSON.stringify(streamPayload));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Respuesta cloud directa' }] } }]
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;
  const gatewayUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Limpiar apiKey local y configurar Alpha Cloud Gateway
    await configManager.set('apiKey', '');
    await configManager.set('aiProvider', 'alpha-cloud');
    await configManager.set('cloudGatewayUrl', gatewayUrl);
    await configManager.set('cloudGatewayToken', 'ALPHA-CLOUD-CLIENT');

    assert.strictEqual(GoogleAuthentication.isCloudGatewayPreferred(), true);
    const stt = new GoogleSTTProvider();
    assert.strictEqual(await stt.isAvailable(), true);

    const testConn = await GoogleAuthentication.testCloudGateway(gatewayUrl, 'ALPHA-CLOUD-CLIENT');
    assert.strictEqual(testConn.ok, true);
    assert.strictEqual(testConn.valid, true);
    assert.strictEqual(testConn.remainingToday, 249);

    const provider = new GoogleAIProvider();
    const chatRes = await provider.generateChatResponse(
      [{ role: 'user', content: 'Prueba cloud' }],
      { model: 'gemini-2.5-flash', maxRetries: 0 }
    );
    assert.strictEqual(chatRes.response, 'Respuesta cloud directa');
    assert.strictEqual(seenAuthHeader, 'Bearer ALPHA-CLOUD-CLIENT');
    assert.strictEqual(seenTargetPath, '/v1/gemini/gemini-2.5-flash:generateContent');

    let streamed = '';
    const streamRes = await provider.generateStream(
      [{ role: 'user', content: 'Prueba stream y tools' }],
      { model: 'gemini-2.5-flash' },
      (chunk) => {
        streamed += chunk;
      }
    );
    assert.strictEqual(streamed, 'Hola desde Alpha Cloud! ');
    assert.strictEqual(streamRes.toolCalls?.length, 1);
    assert.strictEqual(streamRes.toolCalls?.[0].name, 'filesystem_list');
    assert.strictEqual(streamRes.toolCalls?.[0].remoteCallId, 'remote_fc_1');
    assert.strictEqual(streamRes.toolCalls?.[0].thoughtSignature, 'sig_abc_123');

    // Verificar que GoogleRequestMapper mapea toolCalls con thoughtSignature y functionResponse con role 'user'
    const mappedTurn2 = GoogleRequestMapper.mapRequest([
      { role: 'user', content: 'lista archivos' },
      { role: 'assistant', content: '', toolCalls: streamRes.toolCalls },
      {
        role: 'function',
        name: 'filesystem_list',
        toolCallId: streamRes.toolCalls?.[0].remoteCallId,
        content: JSON.stringify(['a.ts', 'b.ts'])
      }
    ]);
    assert.strictEqual(mappedTurn2.contents[1].role, 'model');
    assert.strictEqual(mappedTurn2.contents[1].parts[0].thoughtSignature, 'sig_abc_123');
    assert.strictEqual(mappedTurn2.contents[1].parts[0].functionCall.id, 'remote_fc_1');
    assert.strictEqual(mappedTurn2.contents[2].role, 'user');
    assert.strictEqual(mappedTurn2.contents[2].parts[0].functionResponse.id, 'remote_fc_1');
    assert.deepStrictEqual(mappedTurn2.contents[2].parts[0].functionResponse.response, { output: ['a.ts', 'b.ts'] });

    // Verificar que HTTP 400 ya no se enmascara como error de red
    const err400 = GoogleErrorHandler.handleError({ status: 400, message: 'Bad arg' });
    assert.ok(err400.message.includes('400'));

    // Fallback automático cuando un modelo (ej. gemini-2.5-flash) devuelve 404 para claves nuevas -> cambia a gemini-3.5-flash
    const seenFallbackPaths: string[] = [];
    const fallbackSrv = http.createServer((req, res) => {
      seenFallbackPaths.push(req.url || '');
      if ((req.url || '').includes('gemini-2.5-flash')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 404, message: 'no longer available to new users' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Fallback 3.5 OK' }] } }] }));
    });
    await new Promise<void>((resolve) => fallbackSrv.listen(0, '127.0.0.1', resolve));
    try {
      const fbAddr = fallbackSrv.address() as any;
      await configManager.set('cloudGatewayUrl', `http://127.0.0.1:${fbAddr.port}`);
      const fbOut = await provider.generateChatResponse(
        [{ role: 'user', content: 'test fallback 404' }],
        { model: 'gemini-2.5-flash', maxRetries: 0 }
      );
      assert.strictEqual(fbOut.response, 'Fallback 3.5 OK');
      assert.ok(seenFallbackPaths.some((p) => p.includes('/v1/gemini/gemini-3.5-flash:generateContent')));
    } finally {
      fallbackSrv.close();
    }

    console.log('ALL CLOUD GATEWAY ROUTING TESTS PASSED');
  } finally {
    await configManager.set('aiProvider', 'gemini');
    await configManager.set('cloudGatewayUrl', '');
    await configManager.set('cloudGatewayToken', '');
    server.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
