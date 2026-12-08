import {google, sendGoogle} from './google.mjs';
async function send(url, options = {}) {
  const response = await fetch(url, {...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(120000)});
  if (response.status === 401 || response.status === 403) throw new Error('Inicia sesión con una cuenta invitada para sincronizar. La salida sigue en este dispositivo.');
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'La bandeja privada aún no respondió.');
  return result;
}

export async function deliverPackage(digest, blob) {
  if (google) return sendGoogle(digest,blob);
  if (document.documentElement.dataset.receptor !== 'movil') {
    return send('./api/drive/paquetes', {method: 'POST', body: blob, headers: {'Content-Type': 'application/zip', 'X-Estrato-SHA256': digest}});
  }
  const base = './api/movil/salidas/' + digest;
  const status = await send(base + '?size=' + blob.size);
  if (status.state === 'done') return status;
  if (status.state === 'invalid') throw new Error(status.error);
  if (status.state !== 'queued') {
    const saved = new Set(status.parts);
    for (let i = 0; i * status.block < blob.size; i++) {
      if (!saved.has(i)) await send(base + '/' + i + '?size=' + blob.size, {
        method: 'PUT', body: blob.slice(i * status.block, (i + 1) * status.block),
        headers: {'Content-Type': 'application/octet-stream'},
      });
    }
    await send(base + '?size=' + blob.size, {method: 'POST'});
  }
  throw new Error('Salida recibida en la cola privada del proyecto. Pendiente de confirmación de Drive para escritorio.');
}
