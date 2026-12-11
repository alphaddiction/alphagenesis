const DEFAULT_CLOUD_GATEWAY_URL = 'https://alpha-cloud-gateway.alphagenesis.workers.dev';

function normalizeGatewayUrl(rawUrl) {
  return String(rawUrl || DEFAULT_CLOUD_GATEWAY_URL).trim().replace(/\/+$/, '');
}

async function requestAdminEndpoint(gatewayUrl, adminSecret, pathname, options = {}) {
  const cleanUrl = normalizeGatewayUrl(gatewayUrl);
  const cleanSecret = String(adminSecret || '').trim();
  if (!cleanUrl || !cleanSecret) {
    return {
      ok: false,
      status: 400,
      error: 'Introduce la clave secreta de Alpha Administrator.'
    };
  }

  try {
    const response = await fetch(`${cleanUrl}${pathname}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Alpha-Admin': cleanSecret
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(10000)
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: data?.error || `Error HTTP ${response.status} del Gateway`
      };
    }

    return { ok: true, status: response.status, ...data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: `No se pudo conectar con Cloudflare Gateway (${err?.message || 'error de red'}).`
    };
  }
}

module.exports = {
  normalizeGatewayUrl,
  verifyAdminSecret: (gatewayUrl, adminSecret) =>
    requestAdminEndpoint(gatewayUrl, adminSecret, '/v1/admin/verify', { method: 'GET' }),
  issueAdminToken: (gatewayUrl, adminSecret, payload) =>
    requestAdminEndpoint(gatewayUrl, adminSecret, '/v1/admin/tokens', {
      method: 'POST',
      body: payload || {}
    }),
  listAdminTokens: (gatewayUrl, adminSecret) =>
    requestAdminEndpoint(gatewayUrl, adminSecret, '/v1/admin/tokens', { method: 'GET' }),
  revokeAdminToken: (gatewayUrl, adminSecret, payload) =>
    requestAdminEndpoint(gatewayUrl, adminSecret, '/v1/admin/tokens/revoke', {
      method: 'POST',
      body: payload || {}
    }),
  listTelemetryReports: (gatewayUrl, adminSecret) =>
    requestAdminEndpoint(gatewayUrl, adminSecret, '/v1/admin/telemetry', { method: 'GET' }),
  clearTelemetryReports: (gatewayUrl, adminSecret, id) => {
    const suffix = id ? `?id=${encodeURIComponent(String(id).trim())}` : '';
    return requestAdminEndpoint(gatewayUrl, adminSecret, `/v1/admin/telemetry${suffix}`, { method: 'DELETE' });
  }
};
