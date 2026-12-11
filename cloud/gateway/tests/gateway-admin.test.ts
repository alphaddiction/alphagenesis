import assert from 'assert';
import { handleGatewayRequest, GatewayEnv, KVNamespaceLike, KVNamespaceListResult } from '../src/index';

class MemoryKV implements KVNamespaceLike {
  private store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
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

  console.log('ALL CLOUD GATEWAY ADMIN & TOKEN TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
