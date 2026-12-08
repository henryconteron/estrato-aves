import {MEDIA_TYPES, readShared, validateRecord, writeShared} from './cuaderno.mjs';
import {apiFetch} from './google.mjs';

export function pullSharedMap(db, onPruned) {
  const pull = () => fetchCatalog(db, onPruned);
  return navigator.locks ? navigator.locks.request('estrato-aves-mapa', pull) : pull();
}

async function fetchCatalog(db, onPruned) {
  const response = await apiFetch('./api/drive/mapa', {cache: 'no-store', signal: AbortSignal.timeout(30000)});
  const data = await response.json();
  if (!response.ok || data.version !== 1 || !Array.isArray(data.records)) {
    throw new Error(data.error || 'Drive no pudo entregar el mapa.');
  }
  const stored = await readShared(db);
  const previous = new Map(stored?.records.map(record => [record.uid, record]) || []);
  const ids = new Set();
  for (const {package: id, record} of data.records) {
    if (!/^[0-9a-f]{64}$/.test(id) || record.restricted !== false || ids.has(record.uid)) {
      throw new Error('La actualización del mapa contiene una ficha inválida.');
    }
    ids.add(record.uid);
  }
  // Apply withdrawals even when an unrelated new attachment cannot be downloaded.
  const retained = stored?.records.filter(record => ids.has(record.uid)) || [];
  const pruned = retained.length !== previous.size;
  if (pruned) {
    const safe = {...stored, records: retained};
    await writeShared(db, safe);
    onPruned?.(safe);
  }
  const records = [];
  let changed = !stored;
  for (const {package: id, record} of data.records) {
    const saved = previous.get(record.uid);
    if (saved?.packageId === id && saved.revision === record.revision) {
      records.push(saved);
      continue;
    }
    changed = true;
    const getAsset = async path => {
      const segments = path.split('/').map(encodeURIComponent).join('/');
      const result = await apiFetch('./api/drive/mapa/evidencia/' + id + '/' + segments,
        {cache: 'no-store', signal: AbortSignal.timeout(60000)});
      if (!result.ok) throw new Error('Faltó una foto o un audio. Se conserva el mapa guardado.');
      return result.blob();
    };
    const photos = await Promise.all(record.photos.map(getAsset));
    let audio = null;
    if (record.audio) {
      const ext = record.audio.split('.').pop();
      const blob = await getAsset(record.audio);
      if (blob.type !== MEDIA_TYPES[ext]) throw new Error('El tipo de audio no coincide con la ficha.');
      audio = {ext, blob};
    }
    records.push(validateRecord({...record, photos, audio, packageId: id}));
  }
  const catalog = {records, syncedAt: new Date().toISOString()};
  await writeShared(db, catalog, changed);
  return catalog;
}
