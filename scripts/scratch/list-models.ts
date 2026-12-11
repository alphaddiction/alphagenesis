import { GoogleAuthentication } from '../../core/ai-provider-os/providers/google/client/google-authentication';

async function list() {
  const apiKey = GoogleAuthentication.getApiKey();
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
  const res = await fetch(url);
  const data = await res.json();
  const names = data.models?.map((m: any) => m.name) || [];
  console.log('Nombres de modelos Gemini permitidos:', names.filter((n: string) => n.includes('gemini')));
}

list().catch(console.error);
