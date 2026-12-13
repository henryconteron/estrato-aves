import {google, sendGoogle} from './google.mjs';
async function send(url, options = {}) {
  const response = await fetch(url, {...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(120000)});
  if (response.status === 401 || response.status === 403) throw new Error('Inicia sesión con una cuenta invitada para sincronizar. La salida sigue en este dispositivo.');
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'La bandeja privada aún no respondió.');
  return result;
}

export async function deliverPackage(digest, blob, check = async () => {}) {
  await check();
  if (google) return sendGoogle(digest,blob,check);
  return send('./api/drive/paquetes', {method: 'POST', body: blob, headers: {'Content-Type': 'application/zip', 'X-Estrato-SHA256': digest}});
}
