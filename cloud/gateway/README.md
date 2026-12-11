# Alpha Cloud Gateway (Cloudflare Workers · 0 €)

Gateway ligero para conectar Alpha Desktop sin repartir tu `GEMINI_API_KEY` ni obligar a otros usuarios a configurar claves propias.

## Configuración inicial en Cloudflare (coste 0 €)

1. Crea una cuenta gratuita en https://dash.cloudflare.com/sign-up (no exige tarjeta para Workers Free).
2. Desde esta carpeta (`cloud/gateway`), inicia sesión:
   ```powershell
   npx wrangler login
   ```
3. Guarda tus secretos en Cloudflare (nunca quedan en el código):
   ```powershell
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put ALPHA_ADMIN_SECRET
   ```
   - `GEMINI_API_KEY`: tu API Key real de Google Gemini.
   - `ALPHA_ADMIN_SECRET`: una clave maestra secreta solo para ti (como **Alpha Administrator**). No se mete nunca en el instalador.
   - *(Opcional compatibilidad)*: `npx wrangler secret put ALPHA_GATEWAY_TOKENS` si deseas mantener tokens fijos adicionales separados por comas.
   - *(Opcional Google Calendar & Gmail en 1 clic para todos los usuarios)*:
     ```powershell
     npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
     npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
     ```
     Así nunca expones tu `Client Secret` dentro del `.exe` y tus usuarios conectan su propio Google Calendar y Gmail con un único clic (sin entrar en Google Cloud Console).

4. *(Opcional recomendado para tokens personalizados, 1 solo uso y revocación — también gratis en Cloudflare Free)*:
   ```powershell
   npx wrangler kv namespace create ALPHA_TOKENS_KV
   ```
   Copia el `id` que te devuelve la consola, descomenta el bloque `[[kv_namespaces]]` en `wrangler.toml` y pégalo ahí.
   *(Sin KV también puedes emitir tokens aleatorios firmados con `ALPHA_ADMIN_SECRET` desde Alpha Desktop.)*

5. Despliega el Worker:
   ```powershell
   npx wrangler deploy
   ```
6. En **tu** Alpha Desktop → **Ajustes → Seguridad y Alpha Administrator**, introduce tu `ALPHA_ADMIN_SECRET` para generar tokens válidos (aleatorios o personalizados) para tus usuarios o revocarlos en un clic.
