import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DiagnosticsCollector, sanitizeDiagnosticText } from '../diagnostics-collector';
import worker, { GatewayEnv, KVNamespaceLike } from '../../../cloud/gateway/src/index';

function createMockKV(): KVNamespaceLike {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(options?: { prefix?: string; limit?: number }) {
      const prefix = options?.prefix || '';
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .slice(0, options?.limit || 100)
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    }
  };
}

async function runDiagnosticsTelemetryTests(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-diag-test-'));
  const logFile = path.join(tmpDir, 'diagnostics.log.json');

  try {
    // 1. Verificar sanitización estricta de credenciales y rutas privadas
    const dirtyText =
      'Error token ALPHA-AMIGO-999 con key AIzaSyAbCdEfGhIjKlMnOpQrSt en C:\\Users\\alberto\\Desktop\\archivo.txt correo amigo@empresa.es y ntn_secret12345';
    const cleanText = sanitizeDiagnosticText(dirtyText);
    assert.ok(!cleanText.includes('ALPHA-AMIGO-999'));
    assert.ok(!cleanText.includes('AIzaSyAbCdEf'));
    assert.ok(!cleanText.includes('ntn_secret12345'));
    assert.ok(!cleanText.includes('alberto'));
    assert.ok(!cleanText.includes('amigo@empresa.es'));
    assert.ok(cleanText.includes('[ALPHA_TOKEN]'));
    assert.ok(cleanText.includes('[GOOGLE_API_KEY]'));

    // 2. Preparar Gateway real en memoria (Worker + Mock KV)
    const kv = createMockKV();
    const env: GatewayEnv = {
      GEMINI_API_KEY: 'fake-gemini-key',
      ALPHA_ADMIN_SECRET: 'SUPER-ADMIN-SECRET',
      ALPHA_TOKENS_KV: kv
    };

    // Emitir token válido para "amigo" como Administrador
    const issueReq = new Request('https://gateway.local/v1/admin/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': 'SUPER-ADMIN-SECRET'
      },
      body: JSON.stringify({ customToken: 'ALPHA-AMIGO-TEST', plan: 'pro', note: 'Amigo Tester' })
    });
    const issueRes = await worker.fetch(issueReq, env);
    assert.equal(issueRes.status, 201);

    // 3. Conectar DiagnosticsCollector directamente al Worker mediante fetch mockeado -> worker.fetch
    const collector = new DiagnosticsCollector({
      storagePath: logFile,
      subscribeEventBus: false,
      runtimeSnapshotFn: () => ({
        cloudGatewayUrl: 'https://gateway.local',
        cloudGatewayToken: 'ALPHA-AMIGO-TEST',
        telemetryConsentGranted: true,
        appVersion: '0.1.2',
        deviceId: 'dev_pcamigo01',
        deviceName: 'PC-AMIGO-LAB'
      }),
      fetchFn: (async (url, init) => {
        const req = new Request(String(url), init);
        return worker.fetch(req, env);
      }) as typeof fetch
    });

    // Registrar error simulado en la app del amigo (con credenciales falsas dentro del stack que deben limpiarse)
    const recorded = collector.record({
      severity: 'error',
      source: 'google',
      code: 'CALENDAR_FAIL',
      message: 'Fallo al crear cita con token ALPHA-AMIGO-TEST en C:\\Users\\amigo\\docs',
      stack: 'Error at C:\\Users\\amigo\\app\\main.js:12:5'
    });
    await collector.flushPendingTelemetry();
    assert.equal(recorded.sentToCloud, true);
    assert.ok(!recorded.message.includes('ALPHA-AMIGO-TEST'));
    assert.ok(!recorded.stack?.includes('amigo'));

    // 4. Deduplicación: el mismo error inmediato NO debe duplicar subida al Gateway
    const duplicate = collector.record({
      severity: 'error',
      source: 'google',
      code: 'CALENDAR_FAIL',
      message: 'Fallo al crear cita con token ALPHA-AMIGO-TEST en C:\\Users\\amigo\\docs'
    });
    await collector.flushPendingTelemetry();
    assert.equal(duplicate.sentToCloud, false);

    // 5. Consentimiento desactivado: NO debe enviar errores nuevos a Cloudflare
    const optOutCollector = new DiagnosticsCollector({
      storagePath: path.join(tmpDir, 'diag-optout.json'),
      subscribeEventBus: false,
      runtimeSnapshotFn: () => ({
        cloudGatewayUrl: 'https://gateway.local',
        cloudGatewayToken: 'ALPHA-AMIGO-TEST',
        telemetryConsentGranted: false,
        appVersion: '0.1.2'
      }),
      fetchFn: (async () => {
        throw new Error('No debía llamarse a fetch cuando telemetryConsentGranted=false');
      }) as typeof fetch
    });
    const localOnly = optOutCollector.record({
      severity: 'fatal',
      source: 'voice',
      message: 'Fallo sin envío remoto'
    });
    await optOutCollector.flushPendingTelemetry();
    assert.equal(localOnly.sentToCloud, false);
    assert.equal(optOutCollector.getRecent(5).length, 1);

    // 6. Un usuario normal NO puede leer los fallos del Creador (debe devolver 401/403)
    const userReadReq = new Request('https://gateway.local/v1/admin/telemetry', {
      method: 'GET',
      headers: { 'X-Alpha-Token': 'ALPHA-AMIGO-TEST' }
    });
    const userReadRes = await worker.fetch(userReadReq, env);
    assert.ok(userReadRes.status === 401 || userReadRes.status === 403);

    // 7. El Creador SÍ puede listar y limpiar los fallos en su panel
    const adminReadReq = new Request('https://gateway.local/v1/admin/telemetry', {
      method: 'GET',
      headers: { 'X-Alpha-Admin': 'SUPER-ADMIN-SECRET' }
    });
    const adminReadRes = await worker.fetch(adminReadReq, env);
    assert.equal(adminReadRes.status, 200);
    const adminData = (await adminReadRes.json()) as {
      ok: boolean;
      summary: {
        totalReports: number;
        uniqueDevicesCount: number;
        uniqueTokensCount: number;
        widespreadCount: number;
        isolatedCount: number;
      };
      reports: Array<{
        id: string;
        source: string;
        message: string;
        tokenPrefix: string;
        fullToken?: string;
        tokenNote?: string;
        deviceId?: string;
        deviceName?: string;
        appVersion: string;
        scopeClassification?: string;
        affectedDevicesCount?: number;
        affectedTokensCount?: number;
      }>;
    };
    assert.equal(adminData.ok, true);
    assert.equal(adminData.reports.length, 1);
    assert.equal(adminData.reports[0].source, 'google');
    assert.equal(adminData.reports[0].appVersion, '0.1.2');
    assert.ok(adminData.reports[0].message.includes('[ALPHA_TOKEN]'));
    assert.equal(adminData.reports[0].deviceId, 'dev_pcamigo01');
    assert.equal(adminData.reports[0].deviceName, 'PC-AMIGO-LAB');
    assert.equal(adminData.reports[0].fullToken, 'ALPHA-AMIGO-TEST');
    assert.equal(adminData.reports[0].tokenNote, 'Amigo Tester');
    assert.equal(adminData.reports[0].scopeClassification, 'isolated_device');
    assert.equal(adminData.summary.uniqueDevicesCount, 1);

    // Verificar que KV en reposo NO guarda el token completo en texto plano (va sellado con ts1.*)
    const errKeys = await kv.list({ prefix: 'err:', limit: 10 });
    assert.equal(errKeys.keys.length, 1);
    const rawKvEntry = (await kv.get(errKeys.keys[0].name)) || '';
    assert.ok(!rawKvEntry.includes('ALPHA-AMIGO-TEST'), 'KV err:* no debe contener fullToken en claro');
    assert.ok(rawKvEntry.includes('ts1.'), 'KV err:* debe sellar tokenSealed con AES-GCM');

    // Simular un segundo token/dispositivo sufriendo el mismo fallo -> clasificacion widespread
    await worker.fetch(
      new Request('https://gateway.local/v1/admin/tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alpha-Admin': 'SUPER-ADMIN-SECRET'
        },
        body: JSON.stringify({ customToken: 'ALPHA-SEGUNDO-02', plan: 'pro', note: 'Movil Soporte' })
      }),
      env
    );
    await worker.fetch(
      new Request('https://gateway.local/v1/telemetry/errors', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Alpha-Token': 'ALPHA-SEGUNDO-02',
          'X-Alpha-Device-Id': 'andr_movil02'
        },
        body: JSON.stringify({
          severity: 'error',
          source: 'google',
          code: 'CALENDAR_FAIL',
          message: 'Fallo al crear cita con token [ALPHA_TOKEN] en C:\\Users\\[USER]\\docs',
          appVersion: '0.4.0',
          platform: 'android',
          arch: 'arm64',
          deviceId: 'andr_movil02',
          deviceName: 'Pixel 9 Pro'
        })
      }),
      env
    );
    const widespreadRes = await worker.fetch(adminReadReq, env);
    const widespreadData = (await widespreadRes.json()) as typeof adminData;
    assert.equal(widespreadData.reports.length, 2);
    assert.equal(widespreadData.summary.uniqueDevicesCount, 2);
    assert.equal(widespreadData.summary.uniqueTokensCount, 2);
    assert.equal(widespreadData.reports[0].scopeClassification, 'widespread');
    assert.equal(widespreadData.reports[0].fullToken, 'ALPHA-SEGUNDO-02');
    assert.equal(widespreadData.reports[0].deviceName, 'Pixel 9 Pro');

    // Limpiar todos los reportes
    const delRes = await worker.fetch(
      new Request('https://gateway.local/v1/admin/telemetry', {
        method: 'DELETE',
        headers: { 'X-Alpha-Admin': 'SUPER-ADMIN-SECRET' }
      }),
      env
    );
    assert.equal(delRes.status, 200);
    const delJson = (await delRes.json()) as { ok: boolean; deletedCount: number };
    assert.equal(delJson.deletedCount, 2);

    const adminAfter = await worker.fetch(adminReadReq, env);
    const adminAfterJson = (await adminAfter.json()) as { reports: unknown[] };
    assert.equal(adminAfterJson.reports.length, 0);

    console.log('ALL DIAGNOSTICS & CLOUD TELEMETRY TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runDiagnosticsTelemetryTests().catch((err) => {
  console.error('DIAGNOSTICS TELEMETRY TEST FAILED:', err);
  process.exit(1);
});
