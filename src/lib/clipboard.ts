/**
 * Copia texto al portapapeles de forma segura en Electron (IPC nativo),
 * Web Clipboard API y fallback clásico con <textarea> para evitar NotAllowedError.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  const value = String(text ?? '');
  if (!value) return false;

  if (typeof window !== 'undefined' && window.alphaAPI?.copyText) {
    try {
      const ok = await window.alphaAPI.copyText(value);
      if (ok) return true;
    } catch {
      // Continuar con fallbacks web
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Continuar con fallback execCommand
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  return false;
}
