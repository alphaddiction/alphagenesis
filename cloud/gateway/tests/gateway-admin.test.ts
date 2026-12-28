import assert from 'assert';
import {
  handleGatewayRequest,
  BridgeRelayDO,
  __resetGatewayMemoryCachesForTests,
  GatewayEnv,
  DurableObjectNamespaceLike,
  DurableObjectStateLike,
  KVNamespaceBinaryLike,
  KVNamespaceLike,
  KVNamespaceListResult
} from '../src/index';

class MemoryKV implements KVNamespaceBinaryLike {
  private store = new Map<string, string | ArrayBuffer>();

  get(key: string, type?: 'text'): Promise<string | null>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  async get(key: string, type: 'text' | 'arrayBuffer' = 'text'): Promise<string | ArrayBuffer | null> {
    if (!this.store.has(key)) return null;
    const raw = this.store.get(key)!;
    if (type === 'arrayBuffer') {
      if (raw instanceof ArrayBuffer) return raw.slice(0);
      return Buffer.from(String(raw), 'utf8').buffer;
    }
    if (typeof raw === 'string') return raw;
    return Buffer.from(raw).toString('utf8');
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    _options?: { expirationTtl?: number }
  ): Promise<void> {
    if (typeof value === 'string') {
      this.store.set(key, value);
    } else if (value instanceof ArrayBuffer) {
      this.store.set(key, value.slice(0));
    } else {
      const copy = new Uint8Array(value.byteLength);
      copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      this.store.set(key, copy.buffer);
    }
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options?: { prefix?: string; limit?: number }): Promise<KVNamespaceListResult> {
    const prefix = options?.prefix || '';
    const limit = options?.limit || 100;
    const keys: Array<{ name: string }> = [];
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        keys.push({ name: key });
        if (keys.length >= limit) break;
      }
    }
    return { keys, list_complete: true };
  }
}

async function runTests() {
  const adminSecret = 'SUPER-ADMIN-ALBERTO-SECRET-99';

  // 1. Modo HMAC sin KV: requiere admin secret y genera tokens aleatorios válidos
  const envNoKv: GatewayEnv = {
    GEMINI_API_KEY: 'fake-gemini-key',
    ALPHA_ADMIN_SECRET: adminSecret
  };

  const unauthAdmin = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/verify', { method: 'GET' }),
    envNoKv
  );
  assert.strictEqual(unauthAdmin.status, 401);

  const authAdmin = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/verify', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': adminSecret }
    }),
    envNoKv
  );
  assert.strictEqual(authAdmin.status, 200);
  const authAdminJson = (await authAdmin.json()) as any;
  assert.strictEqual(authAdminJson.admin, true);
  assert.strictEqual(authAdminJson.kvConfigured, false);

  // Token aleatorio en modo HMAC
  const hmacCreate = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': adminSecret
      },
      body: JSON.stringify({ plan: 'pro', note: 'Sin KV' })
    }),
    envNoKv
  );
  assert.strictEqual(hmacCreate.status, 201);
  const hmacCreateJson = (await hmacCreate.json()) as any;
  assert.ok(hmacCreateJson.token.startsWith('ALPHA-S1.'));

  const hmacVerify = await handleGatewayRequest(
    new Request('https://gateway.local/v1/verify', {
      method: 'GET',
      headers: { Authorization: `Bearer ${hmacCreateJson.token}` }
    }),
    envNoKv
  );
  assert.strictEqual(hmacVerify.status, 200);

  // Token personalizado sin KV debe explicar claramente que requiere KV
  const customWithoutKv = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': adminSecret
      },
      body: JSON.stringify({ customToken: 'ALPHA-AMIGO-01' })
    }),
    envNoKv
  );
  assert.strictEqual(customWithoutKv.status, 400);

  // 2. Modo completo con KV: custom token, activación única, listado y revocación
  const kv = new MemoryKV();
  const envKv: GatewayEnv = {
    GEMINI_API_KEY: 'fake-gemini-key',
    ALPHA_ADMIN_SECRET: adminSecret,
    ALPHA_TOKENS_KV: kv
  };

  const kvCreateRandom = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': adminSecret
      },
      body: JSON.stringify({ plan: 'pro', note: 'Amigo aleatorio', singleUseActivation: true })
    }),
    envKv
  );
  assert.strictEqual(kvCreateRandom.status, 201);
  const kvRandomJson = (await kvCreateRandom.json()) as any;
  assert.ok(/^ALPHA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(kvRandomJson.token));

  const kvCreateCustom = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': adminSecret
      },
      body: JSON.stringify({
        customToken: 'alpha-carlos-01',
        plan: 'enterprise',
        maxDevices: 1,
        note: 'Carlos dev friend',
        singleUseActivation: true
      })
    }),
    envKv
  );
  assert.strictEqual(kvCreateCustom.status, 201);
  const kvCustomJson = (await kvCreateCustom.json()) as any;
  assert.strictEqual(kvCustomJson.token, 'ALPHA-CARLOS-01');

  // Primera activación OK
  const redeem1 = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${kvCustomJson.token}`
      },
      body: JSON.stringify({ username: 'Carlos', email: 'carlos@test.com', deviceId: 'dev_1' })
    }),
    envKv
  );
  assert.strictEqual(redeem1.status, 200);

  // Segunda activación del mismo token single-use debe bloquearse (409)
  const redeem2 = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${kvCustomJson.token}`
      },
      body: JSON.stringify({ username: 'Intruso', email: 'x@test.com', deviceId: 'dev_2' })
    }),
    envKv
  );
  assert.strictEqual(redeem2.status, 409);

  // Listar tokens como admin
  const listRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': adminSecret }
    }),
    envKv
  );
  assert.strictEqual(listRes.status, 200);
  const listJson = (await listRes.json()) as any;
  assert.strictEqual(listJson.tokens.length, 2);

  // Revocar token y comprobar rechazo 403 en /v1/verify
  const revokeRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': adminSecret
      },
      body: JSON.stringify({ tokenId: kvRandomJson.record.tokenId, revoked: true })
    }),
    envKv
  );
  assert.strictEqual(revokeRes.status, 200);

  const verifyRevoked = await handleGatewayRequest(
    new Request('https://gateway.local/v1/verify', {
      method: 'GET',
      headers: { Authorization: `Bearer ${kvRandomJson.token}` }
    }),
    envKv
  );
  assert.strictEqual(verifyRevoked.status, 403);

  // 3. Broker Google OAuth (solo usuarios autenticados, rechaza redirectUri no loopback)
  const unauthGoogleCfg = await handleGatewayRequest(
    new Request('https://gateway.local/v1/oauth/google/config', { method: 'GET' }),
    envKv
  );
  assert.strictEqual(unauthGoogleCfg.status, 401);

  const envWithGoogle: GatewayEnv = {
    ...envKv,
    GOOGLE_OAUTH_CLIENT_ID: 'client-123.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret-super-privado'
  };

  const healthGoogle = await handleGatewayRequest(
    new Request('https://gateway.local/health', { method: 'GET' }),
    envWithGoogle
  );
  const healthGoogleJson = (await healthGoogle.json()) as any;
  assert.strictEqual(healthGoogleJson.googleOAuthConfigured, true);

  const authGoogleCfg = await handleGatewayRequest(
    new Request('https://gateway.local/v1/oauth/google/config', {
      method: 'GET',
      headers: { Authorization: `Bearer ${kvCustomJson.token}` }
    }),
    envWithGoogle
  );
  assert.strictEqual(authGoogleCfg.status, 200);
  const authGoogleCfgJson = (await authGoogleCfg.json()) as any;
  assert.strictEqual(authGoogleCfgJson.configured, true);
  assert.strictEqual(authGoogleCfgJson.clientId, 'client-123.apps.googleusercontent.com');
  assert.strictEqual(JSON.stringify(authGoogleCfgJson).includes('secret-super-privado'), false);

  const badRedirectExchange = await handleGatewayRequest(
    new Request('https://gateway.local/v1/oauth/google/exchange', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${kvCustomJson.token}`
      },
      body: JSON.stringify({
        code: 'abc',
        codeVerifier: 'xyz',
        redirectUri: 'https://evil.example.com/callback'
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(badRedirectExchange.status, 400);

  // 4. Cuotas semanales de imágenes por plan (Alpha Seed = 10/sem, Alpha Core = ilimitado) + self-revoke
  const freeTokRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ plan: 'free', role: 'user', note: 'Seed tester' })
    }),
    envWithGoogle
  );
  const freeTok = ((await freeTokRes.json()) as any).token;

  const ownerTokRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ plan: 'enterprise', role: 'admin', note: 'Owner Alpha Core' })
    }),
    envWithGoogle
  );
  const ownerTok = ((await ownerTokRes.json()) as any).token;

  const verifySeed = (await (
    await handleGatewayRequest(
      new Request('https://gateway.local/v1/verify', {
        method: 'GET',
        headers: { Authorization: `Bearer ${freeTok}` }
      }),
      envWithGoogle
    )
  ).json()) as any;
  assert.strictEqual(verifySeed.planName, 'Alpha Seed');
  assert.strictEqual(verifySeed.weeklyImageLimit, 10);
  assert.strictEqual(verifySeed.imagesRemainingThisWeek, 10);

  const verifyOwner = (await (
    await handleGatewayRequest(
      new Request('https://gateway.local/v1/verify', {
        method: 'GET',
        headers: { Authorization: `Bearer ${ownerTok}` }
      }),
      envWithGoogle
    )
  ).json()) as any;
  assert.strictEqual(verifyOwner.planName, 'Alpha Core');
  assert.strictEqual(verifyOwner.unlimited, true);
  assert.strictEqual(verifyOwner.weeklyImageLimit, null);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AA==' } }] } }]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  try {
    for (let i = 0; i < 10; i++) {
      const imgRes = await handleGatewayRequest(
        new Request('https://gateway.local/v1/gemini/gemini-2.5-flash-image:generateContent', {
          method: 'POST',
          headers: { Authorization: `Bearer ${freeTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'logo' }] }] })
        }),
        envWithGoogle
      );
      assert.strictEqual(imgRes.status, 200);
    }

    const eleventhImg = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash-image:generateContent', {
        method: 'POST',
        headers: { Authorization: `Bearer ${freeTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'logo 11' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(eleventhImg.status, 429);

    for (let i = 0; i < 12; i++) {
      const ownerImg = await handleGatewayRequest(
        new Request('https://gateway.local/v1/gemini/gemini-2.5-flash-image:generateContent', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'owner img' }] }] })
        }),
        envWithGoogle
      );
      assert.strictEqual(ownerImg.status, 200);
      assert.strictEqual(ownerImg.headers.get('X-Alpha-Images-Remaining'), 'unlimited');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Self-revoke individual KV token
  const selfRevokeSeed = (await (
    await handleGatewayRequest(
      new Request('https://gateway.local/v1/token/self-revoke', {
        method: 'POST',
        headers: { Authorization: `Bearer ${freeTok}` }
      }),
      envWithGoogle
    )
  ).json()) as any;
  assert.strictEqual(selfRevokeSeed.revoked, true);
  assert.strictEqual(selfRevokeSeed.tokenType, 'individual-kv');

  const verifyAfterSelfRevoke = await handleGatewayRequest(
    new Request('https://gateway.local/v1/verify', {
      method: 'GET',
      headers: { Authorization: `Bearer ${freeTok}` }
    }),
    envWithGoogle
  );
  assert.strictEqual(verifyAfterSelfRevoke.status, 403);

  // Token estático compartido informa honestamente que no puede revocar una sola copia
  const envStatic: GatewayEnv = {
    ...envWithGoogle,
    ALPHA_GATEWAY_TOKENS: 'ALPHA-SHARED-STATIC-01'
  };
  const selfRevokeStatic = (await (
    await handleGatewayRequest(
      new Request('https://gateway.local/v1/token/self-revoke', {
        method: 'POST',
        headers: { Authorization: 'Bearer ALPHA-SHARED-STATIC-01' }
      }),
      envStatic
    )
  ).json()) as any;
  assert.strictEqual(selfRevokeStatic.revoked, false);
  assert.strictEqual(selfRevokeStatic.tokenType, 'shared-static');

  // 5. Persistencia de cuota diaria de chat en Cloudflare KV entre reinicios de memoria (A2)
  const quotaTokRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ plan: 'free', role: 'user', dailyLimit: 3, note: 'Daily KV test' })
    }),
    envWithGoogle
  );
  const quotaTok = ((await quotaTokRes.json()) as any).token;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

  try {
    for (let i = 0; i < 2; i++) {
      const chatRes = await handleGatewayRequest(
        new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
          method: 'POST',
          headers: { Authorization: `Bearer ${quotaTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: `ping ${i}` }] }] })
        }),
        envWithGoogle
      );
      assert.strictEqual(chatRes.status, 200);
    }

    // Simular nuevo Worker isolate limpiando caché en memoria; KV debe conservar remainingToday = 1
    __resetGatewayMemoryCachesForTests();
    const verifyAfterClear = (await (
      await handleGatewayRequest(
        new Request('https://gateway.local/v1/verify', {
          method: 'GET',
          headers: { Authorization: `Bearer ${quotaTok}` }
        }),
        envWithGoogle
      )
    ).json()) as any;
    assert.strictEqual(verifyAfterClear.remainingToday, 1);

    const thirdChat = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: { Authorization: `Bearer ${quotaTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'ping 3' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(thirdChat.status, 200);
    assert.strictEqual(thirdChat.headers.get('X-Alpha-Remaining-Today'), '0');

    __resetGatewayMemoryCachesForTests();
    const fourthChatBlocked = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: { Authorization: `Bearer ${quotaTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'ping 4' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(fourthChatBlocked.status, 429);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 6. Protección anti fuerza bruta (HTTP 429 + Retry-After) en /v1/admin/* y /v1/activation/redeem (A2)
  const adminAttackerIp = '198.51.100.77';
  for (let i = 0; i < 4; i++) {
    const attempt = await handleGatewayRequest(
      new Request('https://gateway.local/v1/admin/verify', {
        method: 'GET',
        headers: { 'X-Alpha-Admin': 'WRONG-SECRET', 'CF-Connecting-IP': adminAttackerIp }
      }),
      envWithGoogle
    );
    assert.strictEqual(attempt.status, 401);
  }
  const fifthAdminLockout = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/verify', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': 'WRONG-SECRET', 'CF-Connecting-IP': adminAttackerIp }
    }),
    envWithGoogle
  );
  assert.strictEqual(fifthAdminLockout.status, 429);
  assert.ok(Number(fifthAdminLockout.headers.get('Retry-After')) > 0);

  // Incluso con secreto real tras lockout, sigue bloqueado mientras dure la ventana
  const blockedEvenValid = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/verify', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': adminSecret, 'CF-Connecting-IP': adminAttackerIp }
    }),
    envWithGoogle
  );
  assert.strictEqual(blockedEvenValid.status, 429);

  // Otra IP legítima sigue pudiendo entrar
  const legitimateAdmin = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/verify', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': adminSecret, 'CF-Connecting-IP': '198.51.100.88' }
    }),
    envWithGoogle
  );
  assert.strictEqual(legitimateAdmin.status, 200);

  // Brute force en /v1/activation/redeem también bloquea con 429 + Retry-After
  const redeemAttackerIp = '198.51.100.99';
  for (let i = 0; i < 4; i++) {
    const failRedeem = await handleGatewayRequest(
      new Request('https://gateway.local/v1/activation/redeem', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ALPHA-INVALIDO-9999',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': redeemAttackerIp
        },
        body: JSON.stringify({ username: 'Brute', email: 'b@test.com', deviceId: 'dev_b' })
      }),
      envWithGoogle
    );
    assert.strictEqual(failRedeem.status, 401);
  }
  const fifthRedeemLock = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ALPHA-INVALIDO-9999',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': redeemAttackerIp
      },
      body: JSON.stringify({ username: 'Brute', email: 'b@test.com', deviceId: 'dev_b' })
    }),
    envWithGoogle
  );
  assert.strictEqual(fifthRedeemLock.status, 429);
  assert.ok(Number(fifthRedeemLock.headers.get('Retry-After')) > 0);

  // 7. Límites multi-dispositivo por plan (PC + Android) y vinculación por X-Alpha-Device-Id
  // 7a. Alpha Seed (free): máximo 1 dispositivo
  const seedMultiRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ plan: 'free', singleUseActivation: true, note: 'Seed 1 dev' })
    }),
    envWithGoogle
  );
  const seedMultiJson = (await seedMultiRes.json()) as any;
  assert.strictEqual(seedMultiJson.record.maxDevices, 1);

  const seedRedeem1 = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seedMultiJson.token}` },
      body: JSON.stringify({ username: 'Ana', email: 'ana@test.com', deviceId: 'pc_ana', platform: 'desktop' })
    }),
    envWithGoogle
  );
  assert.strictEqual(seedRedeem1.status, 200);
  assert.strictEqual(((await seedRedeem1.json()) as any).devicesUsed, 1);

  const seedRedeem2Blocked = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seedMultiJson.token}` },
      body: JSON.stringify({
        username: 'Ana',
        email: 'ana@test.com',
        deviceId: 'andr_ana',
        platform: 'android'
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(seedRedeem2Blocked.status, 409);
  assert.strictEqual(((await seedRedeem2Blocked.json()) as any).code, 'DEVICE_LIMIT_REACHED');

  // 7b. Alpha Pulse (pro): hasta 2 dispositivos (PC + Móvil compartiendo cuota)
  const pulseRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ plan: 'pro', singleUseActivation: true, note: 'Pulse PC+Android' })
    }),
    envWithGoogle
  );
  const pulseJson = (await pulseRes.json()) as any;
  assert.strictEqual(pulseJson.record.maxDevices, 2);

  const pulsePc = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pulseJson.token}` },
      body: JSON.stringify({ username: 'Luis', email: 'luis@test.com', deviceId: 'pc_luis', platform: 'desktop' })
    }),
    envWithGoogle
  );
  assert.strictEqual(pulsePc.status, 200);

  // Re-activación idempotente en el mismo deviceId no consume hueco extra
  const pulsePcRepeat = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pulseJson.token}` },
      body: JSON.stringify({ username: 'Luis', email: 'luis@test.com', deviceId: 'pc_luis', platform: 'desktop' })
    }),
    envWithGoogle
  );
  assert.strictEqual(pulsePcRepeat.status, 200);
  assert.strictEqual(((await pulsePcRepeat.json()) as any).devicesUsed, 1);

  // Segundo dispositivo (Android) entra dentro del límite de Alpha Pulse (2)
  const pulseAndroid = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pulseJson.token}` },
      body: JSON.stringify({
        username: 'Luis',
        email: 'luis@test.com',
        deviceId: 'andr_luis_pixel',
        platform: 'android',
        deviceName: 'Pixel 9'
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(pulseAndroid.status, 200);
  assert.strictEqual(((await pulseAndroid.json()) as any).devicesUsed, 2);

  // Tercer dispositivo bloqueado (409)
  const pulseThirdBlocked = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pulseJson.token}` },
      body: JSON.stringify({
        username: 'Luis',
        email: 'luis@test.com',
        deviceId: 'andr_extra',
        platform: 'android'
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(pulseThirdBlocked.status, 409);

  // Un dispositivo no vinculado tampoco puede colarse en /v1/gemini/* ni /v1/verify con X-Alpha-Device-Id
  const intruderVerify = await handleGatewayRequest(
    new Request('https://gateway.local/v1/verify', {
      method: 'GET',
      headers: { Authorization: `Bearer ${pulseJson.token}`, 'X-Alpha-Device-Id': 'andr_extra' }
    }),
    envWithGoogle
  );
  assert.strictEqual(intruderVerify.status, 403);

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;
  try {
    const intruderGemini = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pulseJson.token}`,
          'Content-Type': 'application/json',
          'X-Alpha-Device-Id': 'andr_extra',
          'X-Alpha-Platform': 'android'
        },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'hola' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(intruderGemini.status, 403);

    const authorizedAndroidGemini = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pulseJson.token}`,
          'Content-Type': 'application/json',
          'X-Alpha-Device-Id': 'andr_luis_pixel',
          'X-Alpha-Platform': 'android'
        },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'hola android' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(authorizedAndroidGemini.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verificar reenvío ?alt=sse en streamGenerateContent para streaming móvil
  let capturedUpstreamUrl = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    capturedUpstreamUrl = String(input);
    return new Response('data: {"candidates":[{"content":{"parts":[{"text":"hola"}]}}]}\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    });
  }) as typeof fetch;
  try {
    const sseRes = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:streamGenerateContent?alt=sse', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pulseJson.token}`,
          'Content-Type': 'application/json',
          'X-Alpha-Device-Id': 'andr_luis_pixel',
          'X-Alpha-Platform': 'android'
        },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'stream test' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(sseRes.status, 200);
    assert.ok(capturedUpstreamUrl.includes(':streamGenerateContent?'));
    assert.ok(capturedUpstreamUrl.includes('&alt=sse'));
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Admin desvincula PC viejo -> ahora entra el nuevo dispositivo en ese hueco
  const unlinkRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/admin/tokens/unlink-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alpha-Admin': adminSecret },
      body: JSON.stringify({ tokenId: pulseJson.record.tokenId, deviceId: 'pc_luis' })
    }),
    envWithGoogle
  );
  assert.strictEqual(unlinkRes.status, 200);
  assert.strictEqual(((await unlinkRes.json()) as any).devicesUsed, 1);

  const pulseThirdNowAllowed = await handleGatewayRequest(
    new Request('https://gateway.local/v1/activation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pulseJson.token}` },
      body: JSON.stringify({
        username: 'Luis',
        email: 'luis@test.com',
        deviceId: 'andr_extra',
        platform: 'android'
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(pulseThirdNowAllowed.status, 200);
  assert.strictEqual(((await pulseThirdNowAllowed.json()) as any).devicesUsed, 2);

  // 11. Memoria compartida PC <-> Movil (/v1/memory) aislada por token y dispositivo autorizado
  const pcSaveMem = await handleGatewayRequest(
    new Request('https://gateway.local/v1/memory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${pulseJson.token}`,
        'X-Alpha-Device-Id': 'andr_luis_pixel',
        'X-Alpha-Platform': 'android'
      },
      body: JSON.stringify({
        category: 'Preference',
        title: 'Horario favorito',
        content: 'Prefiero reuniones por la mañana antes de las 12.',
        source: 'desktop',
        importance: 8
      })
    }),
    envWithGoogle
  );
  assert.strictEqual(pcSaveMem.status, 200);
  const pcSaveJson = (await pcSaveMem.json()) as any;
  assert.strictEqual(pcSaveJson.items.length, 1);
  const savedMemId = pcSaveJson.items[0].id;

  const mobileFetchMem = await handleGatewayRequest(
    new Request('https://gateway.local/v1/memory', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${pulseJson.token}`,
        'X-Alpha-Device-Id': 'andr_extra',
        'X-Alpha-Platform': 'android'
      }
    }),
    envWithGoogle
  );
  assert.strictEqual(mobileFetchMem.status, 200);
  const mobileFetchJson = (await mobileFetchMem.json()) as any;
  assert.strictEqual(mobileFetchJson.items.length, 1);
  assert.ok(mobileFetchJson.items[0].content.includes('reuniones por la mañana'));

  // Dispositivo desvinculado no puede leer recuerdos del token
  const unlinkedMem = await handleGatewayRequest(
    new Request('https://gateway.local/v1/memory', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${pulseJson.token}`,
        'X-Alpha-Device-Id': 'pc_luis',
        'X-Alpha-Platform': 'windows'
      }
    }),
    envWithGoogle
  );
  assert.strictEqual(unlinkedMem.status, 403);

  // Borrado individual y limpieza total
  const delSingle = await handleGatewayRequest(
    new Request(`https://gateway.local/v1/memory?id=${encodeURIComponent(savedMemId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${pulseJson.token}`,
        'X-Alpha-Device-Id': 'andr_extra'
      }
    }),
    envWithGoogle
  );
  assert.strictEqual(delSingle.status, 200);
  assert.strictEqual(((await delSingle.json()) as any).items.length, 0);

  // Fallback automático 404 (modelo retirado para claves nuevas -> gemini-3.5-flash)
  const prevFetchForFallback = globalThis.fetch;
  const gatewaySeenUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    gatewaySeenUrls.push(urlStr);
    if (urlStr.includes('/gemini-2.5-flash:')) {
      return new Response(
        JSON.stringify({ error: { code: 404, message: 'no longer available to new users' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'FALLBACK_35_OK' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const fallbackRes = await handleGatewayRequest(
      new Request('https://gateway.local/v1/gemini/gemini-2.5-flash:generateContent', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pulseJson.token}`,
          'X-Alpha-Device-Id': 'andr_extra',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hola' }] }] })
      }),
      envWithGoogle
    );
    assert.strictEqual(fallbackRes.status, 200);
    const fbJson = (await fallbackRes.json()) as any;
    assert.strictEqual(fbJson.candidates[0].content.parts[0].text, 'FALLBACK_35_OK');
    assert.ok(gatewaySeenUrls.some((u) => u.includes('/gemini-3.5-flash:generateContent')));
  } finally {
    globalThis.fetch = prevFetchForFallback;
  }

  // BridgeRelayDO + WebSocket ticket + Push tiempo real PC <-> Móvil
  class MockSocket {
    sent: string[] = [];
    attachment: unknown = null;
    peer: MockSocket | null = null;
    closed = false;
    serializeAttachment(v: unknown) {
      this.attachment = v;
    }
    deserializeAttachment() {
      return this.attachment;
    }
    send(msg: string) {
      this.sent.push(msg);
      if (this.peer) this.peer.sent.push(msg);
    }
    close() {
      this.closed = true;
    }
  }

  class MockDoState implements DurableObjectStateLike {
    private kvMap = new Map<string, unknown>();
    private sockets = new Map<WebSocket, string[]>();
    storage = {
      get: async <T = unknown>(k: string) => this.kvMap.get(k) as T | undefined,
      put: async <T = unknown>(k: string, v: T) => {
        this.kvMap.set(k, v);
      },
      delete: async (k: string) => this.kvMap.delete(k),
      list: async <T = unknown>(opts?: { prefix?: string; limit?: number }) => {
        const res = new Map<string, T>();
        for (const [k, v] of this.kvMap.entries()) {
          if (!opts?.prefix || k.startsWith(opts.prefix)) {
            res.set(k, v as T);
            if (opts?.limit && res.size >= opts.limit) break;
          }
        }
        return res;
      }
    };
    acceptWebSocket(ws: WebSocket, tags: string[] = []) {
      this.sockets.set(ws, tags);
    }
    getWebSockets(tag?: string): WebSocket[] {
      const out: WebSocket[] = [];
      for (const [ws, tags] of this.sockets.entries()) {
        if ((ws as unknown as MockSocket).closed) continue;
        if (!tag || tags.includes(tag)) out.push(ws);
      }
      return out;
    }
  }

  const doInstances = new Map<string, { state: MockDoState; relay: BridgeRelayDO }>();
  const mockDoNs: DurableObjectNamespaceLike = {
    idFromName: (name: string) => name,
    get: (id: unknown) => {
      const key = String(id);
      let entry = doInstances.get(key);
      if (!entry) {
        const state = new MockDoState();
        entry = { state, relay: new BridgeRelayDO(state) };
        doInstances.set(key, entry);
      }
      return {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          entry!.relay.fetch(input instanceof Request ? input : new Request(input, init))
      };
    }
  };

  const envWithDo: GatewayEnv = {
    ...envWithGoogle,
    BRIDGE_DO: mockDoNs
  };

  // Emitir ticket WebSocket para PC desde dispositivo vinculado (hmac)
  const ticketRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/ws-ticket', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'pc_alpha_1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ role: 'pc' })
    }),
    envWithDo
  );
  assert.strictEqual(ticketRes.status, 200);
  const ticketJson = (await ticketRes.json()) as any;
  assert.ok(String(ticketJson.ticket).startsWith('ALPHA-WS1.'));
  assert.strictEqual(ticketJson.wsSupported, true);

  // Ticket inválido rechazado en /v1/bridge/ws sin Authorization header
  const badWs = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/ws?role=pc&ticket=ALPHA-WS1.bad.sig', {
      method: 'GET',
      headers: { Upgrade: 'websocket' }
    }),
    envWithDo
  );
  assert.strictEqual(badWs.status, 401);

  // Simular DO push en vivo: PC WS + Mobile WS conectados
  const doIdKey = doInstances.keys().next().value || (await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/status', {
      headers: { Authorization: `Bearer ${hmacCreateJson.token}`, 'X-Alpha-Device-Id': 'andr_do_1' }
    }),
    envWithDo
  ), doInstances.keys().next().value!);
  const doEntry = doInstances.get(doIdKey)!;
  const pcSock = new MockSocket();
  const mobileSock = new MockSocket();
  pcSock.serializeAttachment({ role: 'pc', deviceId: 'pc_alpha_1' });
  mobileSock.serializeAttachment({ role: 'mobile', deviceId: 'andr_do_1' });
  doEntry.state.acceptWebSocket(pcSock as unknown as WebSocket, ['pc']);
  doEntry.state.acceptWebSocket(mobileSock as unknown as WebSocket, ['mobile']);

  // Heartbeat via WS notifica al móvil y marca pcOnline
  await doEntry.relay.webSocketMessage(
    pcSock as unknown as WebSocket,
    JSON.stringify({ type: 'heartbeat', payload: { pcOnline: true, pcHostname: 'DO-PC', remoteEnabled: true } })
  );
  assert.ok(mobileSock.sent.some((s) => s.includes('"bridge_status"') && s.includes('DO-PC')));

  // Mobile crea comando HTTP -> DO empuja al instante por pcSock (sin esperar /poll)
  const doCmdRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/command', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt: 'Lista mis archivos', kind: 'list_files' })
    }),
    envWithDo
  );
  assert.strictEqual(doCmdRes.status, 202);
  const doCmdId = ((await doCmdRes.json()) as any).command.id;
  assert.ok(pcSock.sent.some((s) => s.includes('"bridge_commands"') && s.includes(doCmdId)));

  // PC emite chunk en streaming vía WS -> Mobile lo recibe al instante sin polling HTTP
  await doEntry.relay.webSocketMessage(
    pcSock as unknown as WebSocket,
    JSON.stringify({
      type: 'command_update',
      commandId: doCmdId,
      streaming: true,
      status: 'running',
      partialText: 'Archivos encontrados: notas.md'
    })
  );
  assert.ok(mobileSock.sent.some((s) => s.includes('"command_update"') && s.includes('notas.md')));

  // Aprobación móvil vía HTTP -> DO la empuja al instante por pcSock
  const doAprRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/approval', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ commandId: doCmdId, approvalId: 'apr_do_9', decision: 'allow_once' })
    }),
    envWithDo
  );
  assert.strictEqual(doAprRes.status, 200);
  assert.ok(pcSock.sent.some((s) => s.includes('"bridge_approval"') && s.includes('apr_do_9')));

  // 8. Ruta /v1/stt/transcribe: Groq Whisper Turbo primario + rotación a Gemini si Groq da 429
  const origGatewayFetch = globalThis.fetch;
  try {
    let sttStep = 0;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      sttStep += 1;
      const u = String(url);
      if (u.includes('api.groq.com/openai/v1/audio/transcriptions')) {
        if (sttStep === 1) {
          return new Response(
            JSON.stringify({ text: 'Hola Alpha desde Groq Cloud Gateway' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Fallback Gemini Audio en Gateway' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origGatewayFetch(url);
    }) as typeof fetch;

    const sttEnv = {
      ...envWithDo,
      GEMINI_API_KEY: 'AIzaTestGatewayKey',
      GROQ_API_KEY: 'gsk_test_gateway_groq_key'
    };
    const sttRes1 = await handleGatewayRequest(
      new Request('https://gateway.local/v1/stt/transcribe', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hmacCreateJson.token}`,
          'X-Alpha-Device-Id': 'andr_do_1',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          audioBase64: Buffer.from('wav-mock').toString('base64'),
          mimeType: 'audio/wav',
          language: 'es-ES',
          prompt: 'Vocabulario frecuente: Alpha, Notion.'
        })
      }),
      sttEnv
    );
    assert.strictEqual(sttRes1.status, 200);
    const sttJson1 = (await sttRes1.json()) as any;
    assert.strictEqual(sttJson1.provider, 'groq_whisper');
    assert.strictEqual(sttJson1.transcript, 'Hola Alpha desde Groq Cloud Gateway');

    const sttRes2 = await handleGatewayRequest(
      new Request('https://gateway.local/v1/stt/transcribe', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hmacCreateJson.token}`,
          'X-Alpha-Device-Id': 'andr_do_1',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          audioBase64: Buffer.from('wav-mock-2').toString('base64'),
          mimeType: 'audio/wav',
          language: 'es-ES'
        })
      }),
      sttEnv
    );
    assert.strictEqual(sttRes2.status, 200);
    const sttJson2 = (await sttRes2.json()) as any;
    assert.strictEqual(sttJson2.provider, 'google_ai_studio');
    assert.strictEqual(sttJson2.transcript, 'Fallback Gemini Audio en Gateway');
  } finally {
    globalThis.fetch = origGatewayFetch;
  }

  // 9. Puente de archivos efímero PC -> Móvil (/v1/bridge/file, máx 20 MiB) + bloqueo ejecutables
  const pdfPayload = Buffer.from('%PDF-1.4\n%Presupuesto Alpha Test\n%%EOF', 'utf8');
  const uploadPdfRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/file', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'pc_alpha_1',
        'X-File-Name': encodeURIComponent('Presupuesto 2026.pdf'),
        'X-File-Mime': 'application/pdf'
      },
      body: pdfPayload
    }),
    envWithDo
  );
  assert.strictEqual(uploadPdfRes.status, 201);
  const uploadPdfJson = (await uploadPdfRes.json()) as any;
  assert.ok(String(uploadPdfJson.fileId).startsWith('bf_'));
  assert.strictEqual(uploadPdfJson.mimeType, 'application/pdf');
  assert.strictEqual(uploadPdfJson.sizeBytes, pdfPayload.byteLength);

  const downloadPdfRes = await handleGatewayRequest(
    new Request(`https://gateway.local/v1/bridge/file/${uploadPdfJson.fileId}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1'
      }
    }),
    envWithDo
  );
  assert.strictEqual(downloadPdfRes.status, 200);
  assert.strictEqual(downloadPdfRes.headers.get('Content-Type'), 'application/pdf');
  const downloadedBuf = Buffer.from(await downloadPdfRes.arrayBuffer());
  assert.strictEqual(downloadedBuf.toString('utf8'), pdfPayload.toString('utf8'));

  const deletePdfRes = await handleGatewayRequest(
    new Request(`https://gateway.local/v1/bridge/file/${uploadPdfJson.fileId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1'
      }
    }),
    envWithDo
  );
  assert.strictEqual(deletePdfRes.status, 200);

  const afterDeleteRes = await handleGatewayRequest(
    new Request(`https://gateway.local/v1/bridge/file/${uploadPdfJson.fileId}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1'
      }
    }),
    envWithDo
  );
  assert.strictEqual(afterDeleteRes.status, 404);

  const blockedExeRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/file', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'pc_alpha_1',
        'X-File-Name': 'payload.exe',
        'X-File-Mime': 'application/octet-stream'
      },
      body: Buffer.from('MZ', 'utf8')
    }),
    envWithDo
  );
  assert.strictEqual(blockedExeRes.status, 400);

  const oversizeRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/file', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'pc_alpha_1',
        'X-File-Name': 'huge.pdf',
        'X-File-Mime': 'application/pdf'
      },
      body: new Uint8Array(20 * 1024 * 1024 + 64)
    }),
    envWithDo
  );
  assert.strictEqual(oversizeRes.status, 413);

  const fetchCmdRes = await handleGatewayRequest(
    new Request('https://gateway.local/v1/bridge/command', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hmacCreateJson.token}`,
        'X-Alpha-Device-Id': 'andr_do_1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ kind: 'fetch_file', path: 'informes/Presupuesto 2026.pdf' })
    }),
    envWithDo
  );
  assert.strictEqual(fetchCmdRes.status, 202);
  const fetchCmdJson = (await fetchCmdRes.json()) as any;
  assert.strictEqual(fetchCmdJson.command.kind, 'fetch_file');
  assert.strictEqual(fetchCmdJson.command.path, 'informes/Presupuesto 2026.pdf');

  console.log('ALL CLOUD GATEWAY ADMIN & TOKEN TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
