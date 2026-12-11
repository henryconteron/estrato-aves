const DB_NAME = 'estrato-aves';
export const APP_VERSION = '0.15.0';

export async function eraseNotebooks(bookKeys, onBlocked) {
  const prefix = DB_NAME + ':campana:';
  const names = new Set([DB_NAME, ...bookKeys.map(key => prefix + key)]);
  if (indexedDB.databases) {
    for (const {name} of await indexedDB.databases()) {
      if (name?.startsWith(prefix) && /^[\w-]{10,150}:[\w-]{10,150}$/.test(name.slice(prefix.length))) names.add(name);
    }
  }
  for (const name of names) {
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onblocked = onBlocked;
      request.onerror = () => reject(request.error);
      request.onsuccess = resolve;
    });
  }
}
export const MIB = 1024 ** 2;
export const MAX_PHOTOS = 3;
export const MAX_AUDIO = 15 * MIB;
export const MEDIA_TYPES = {
  jpg: 'image/jpeg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  ogg: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', aac: 'audio/aac',
};
export const KINDS = {
  ave: 'Ave registrada', habitat: 'Hábitat o posible amenaza', sin_deteccion: 'Parada sin detección',
};
export const CERTAINTIES = {por_revisar: 'Por revisar', probable: 'Probable', segura: 'Segura según quien observó', confirmada: 'Confirmada en la ficha anterior'};
export const REVIEWS = {grupo: 'Identificada hasta grupo o género', especie: 'Identificada hasta especie', inconclusa: 'Evidencia insuficiente'};
export const ID_FIELDS = {
  silueta: ['Tamaño y silueta', 320], plumaje: ['Marcas y partes del cuerpo', 800],
  conducta: ['Conducta', 320], timbre: ['Timbre', 160], voz: ['Frase oída', 800],
  condiciones: ['Condiciones de observación', 500], comparacion: ['Alternativas y dudas', 800],
  revision_id: ['Revisión posterior', 12], taxon_revisado: ['Nombre según la revisión', 160],
  revisor: ['Revisó', 120], fecha_revision: ['Fecha de revisión', 10], fundamento: ['Fundamento de revisión', 1000],
};

export function identificationFields(record) {
  return Object.fromEntries(Object.keys(ID_FIELDS).filter(key => record[key]).map(key => [key, record[key]]));
}

export function observationTitle(record) {
  if (record.kind !== 'ave') return KINDS[record.kind];
  if (record.revision_id === 'inconclusa') return 'Ave sin identificar';
  return record.taxon_revisado || record.name || record.scientific || 'Ave sin identificar';
}
const DETECTIONS = new Set(['visual', 'auditiva', 'visual_y_auditiva']);
export const COORD_SOURCES = {gps: 'GPS del teléfono', manual: 'Escrita a mano'};
// Optional protocol codes. Records saved before 0.15.0 do not carry them.
export const PROTOCOL_FIELDS = {visit: ['Visita', 40], point: ['Punto', 40], observer: ['Código de quien observa', 40]};
// Species whose location is reserved by default, by scientific or common name.
export const SENSITIVE_NAMES = [/\bspizaetus\s+isidori\b/, /\baguila\s+andina\b/, /\baguila\s+negra\s+y\s+castana\b/,
  /\bvultur\s+gryphus\b/, /\bcondor\b/];

export function isSensitiveName(...texts) {
  const text = texts.join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return SENSITIVE_NAMES.some(pattern => pattern.test(text));
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function requested(operation) {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

export async function openBook(campaign) {
  const operation = indexedDB.open(campaign ? DB_NAME + ':campana:' + campaign : DB_NAME, 4);
  operation.onupgradeneeded = ({oldVersion}) => {
    if (oldVersion < 1) {
      operation.result.createObjectStore('records', {keyPath: 'uid'});
      operation.result.createObjectStore('drafts');
    }
    if (oldVersion < 2) operation.result.createObjectStore('outbox', {keyPath: 'digest'});
    if (oldVersion < 3) operation.result.createObjectStore('shared');
    // Each step runs only for databases created before that version.
    if (oldVersion < 4) {
      const visibility = operation.result.createObjectStore('visibility', {keyPath: 'uid'});
      if (oldVersion >= 2) {
        // Old receipts did not identify the individual records in a submitted package.
        const tx = operation.transaction;
        const history = tx.objectStore('outbox').count();
        history.onsuccess = () => {
          if (!history.result) return;
          const cursor = tx.objectStore('records').openCursor();
          cursor.onsuccess = () => {
            if (!cursor.result) return;
            const {uid, revision, restricted, archived} = cursor.result.value;
            visibility.put({uid, pending: restricted || archived ? revision : null});
            cursor.result.continue();
          };
        };
      }
    }
  };
  operation.onblocked = () => { window.dispatchEvent(new Event('cuaderno-bloqueado')); };
  return requested(operation);
}

async function transaction(db, stores, mode, work) {
  const tx = db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Operación local cancelada.'));
  });
  try {
    const result = await work(tx);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* The transaction has already ended. */ }
    await done.catch(() => {});
    throw error;
  }
}

export const readRecords = db => transaction(db, 'records', 'readonly', tx => requested(tx.objectStore('records').getAll()));
export const readDraft = db => transaction(db, 'drafts', 'readonly', tx => requested(tx.objectStore('drafts').get('active')));
export const writeDraft = (db, draft) => transaction(db, 'drafts', 'readwrite', tx => requested(tx.objectStore('drafts').put(draft, 'active')));
export const readShared = db => transaction(db, 'shared', 'readonly', async tx => {
  const store = tx.objectStore('shared');
  const [catalog, stamp] = await Promise.all([requested(store.get('current')), requested(store.get('syncedAt'))]);
  return catalog && {...catalog, syncedAt: stamp || catalog.syncedAt};
});
export const writeShared = (db, catalog, changed = true) => transaction(db, 'shared', 'readwrite', tx => {
  const store = tx.objectStore('shared');
  if (changed) store.put(catalog, 'current');
  return requested(store.put(catalog.syncedAt, 'syncedAt'));
});

export const readOutbox = db => transaction(db, 'outbox', 'readonly', tx => requested(tx.objectStore('outbox').getAll()));

export function unsentRecords(records, outbox) {
  const versions = new Map();
  for (const upload of outbox) {
    for (const [uid, revision] of upload.versions || []) {
      versions.set(uid, Math.max(versions.get(uid) || 0, revision));
    }
  }
  return records.filter(row => row.revision > (versions.get(row.uid) || 0));
}

export function sentVersions(outbox) {
  const versions = new Map();
  for (const upload of outbox) {
    for (const [uid, revision] of upload.versions || []) versions.set(uid, Math.max(versions.get(uid) || 0, revision));
  }
  return versions;
}

export function indexReceipt(db, digest, versions) {
  return transaction(db, 'outbox', 'readwrite', async tx => {
    const store = tx.objectStore('outbox');
    const row = await requested(store.get(digest));
    if (row && !row.versions) await requested(store.put({...row, versions}));
  });
}

export function rememberDelivery(db, receipt, versions) {
  return transaction(db, 'outbox', 'readwrite', async tx => {
    const store = tx.objectStore('outbox');
    const row = await requested(store.get(receipt.digest));
    if (row?.versions && !row.blob) return;
    const {blob, ...details} = row || {};
    store.put({...details, ...receipt, versions, remoteOnly: !row,
      deliveredAt: row?.deliveredAt || new Date().toISOString()});
  });
}

// Swap the immutable offline snapshot only once the replacement is ready.
export function replaceQueued(db, original, next) {
  return transaction(db, 'outbox', 'readwrite', async tx => {
    const store = tx.objectStore('outbox');
    if (!(await requested(store.get(original)))?.blob) return null;
    const existing = next && await requested(store.get(next.digest));
    if (next && !existing) store.add(next);
    store.delete(original);
    return existing ? (existing.blob ? existing : null) : next;
  });
}

export function reserveDriveFile(db, digest, id) {
  return transaction(db, 'outbox', 'readwrite', async tx => {
    const outbox = tx.objectStore('outbox');
    const upload = await requested(outbox.get(digest));
    if (!upload) throw Error('La salida ya no está en cola.');
    if (upload.driveId) return upload.driveId;
    await requested(outbox.put({...upload, driveId: id}));
    return id;
  });
}

export function enqueueUpload(db, upload, selection, trackSharedMap = true) {
  return transaction(db, ['outbox', 'visibility', 'records'], 'readwrite', async tx => {
    const outbox = tx.objectStore('outbox');
    const previous = await requested(outbox.get(upload.digest));
    const versions = selection.map(row => [row.uid, row.revision]);
    if (previous) {
      if (!previous.versions) outbox.put({...previous, versions});
      return previous;
    }
    if (unsentRecords(selection, await requested(outbox.getAll())).length !== selection.length) {
      throw Error('Otra pestaña ya preparó parte de la salida. Vuelve a sincronizar para incluir las fichas pendientes.');
    }
    const visibility = tx.objectStore('visibility');
    for (const {uid, revision, restricted} of selection) {
      if ((await requested(tx.objectStore('records').get(uid)))?.revision !== revision) {
        throw new Error('Una ficha cambió mientras se preparaba el envío. Vuelve a seleccionar la salida.');
      }
      if (trackSharedMap && !restricted && !await requested(visibility.getKey(uid))) visibility.add({uid, pending: null});
    }
    outbox.add({...upload, versions});
    return upload;
  });
}

async function queueWithdrawal(tx, record) {
  if (!record.archived && !record.restricted) return;
  const store = tx.objectStore('visibility');
  if (await requested(store.getKey(record.uid))) store.put({uid: record.uid, pending: record.revision});
}

export const readWithdrawals = db => transaction(db, 'visibility', 'readonly', async tx =>
  (await requested(tx.objectStore('visibility').getAll())).filter(row => row.pending));

export const sharedIds = db => transaction(db, 'visibility', 'readonly', tx =>
  requested(tx.objectStore('visibility').getAllKeys()));

export function acknowledgeWithdrawal(db, uid, revision) {
  return transaction(db, 'visibility', 'readwrite', async tx => {
    const store = tx.objectStore('visibility');
    if ((await requested(store.get(uid)))?.pending === revision) store.put({uid, pending: null});
  });
}

export function acknowledgeUpload(db, digest, name) {
  return transaction(db, 'outbox', 'readwrite', async tx => {
    const outbox = tx.objectStore('outbox');
    const upload = await requested(outbox.get(digest));
    if (!upload?.blob) return;
    const {blob, ...receipt} = upload;
    outbox.put({...receipt, name, deliveredAt: new Date().toISOString()});
  });
}

function validTime(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function optionalNumber(value, min, max, integer = false) {
  return value === null || (Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)));
}

export function validateRecord(record) {
  if (!record || !UUID.test(record.uid) || !Object.hasOwn(KINDS, record.kind) ||
      !Number.isSafeInteger(record.revision) || record.revision < 1 ||
      !validTime(record.observedAt) || !validTime(record.updatedAt) ||
      typeof record.restricted !== 'boolean' || typeof record.archived !== 'boolean') {
    throw new Error('La ficha tiene un código, tipo o fecha inválidos.');
  }
  for (const [key, max] of Object.entries({route: 120, name: 120, scientific: 120, identification: 160, notes: 4000})) {
    if (typeof record[key] !== 'string' || record[key].length > max) {
      throw new Error('Un texto de la ficha tiene un formato o longitud inválidos.');
    }
  }
  if (!record.route.trim()) throw new Error('Escribe el nombre del recorrido.');
  if (record.team !== undefined && (typeof record.team !== 'string' || record.team.length > 100)) {
    throw new Error('El nombre de equipo de la ficha es inválido.');
  }
  if (!Number.isFinite(record.lat) || Math.abs(record.lat) > 90 ||
      !Number.isFinite(record.lon) || Math.abs(record.lon) > 180 ||
      !optionalNumber(record.accuracy, 0, Number.MAX_VALUE)) {
    throw new Error('Revisa las coordenadas y la precisión.');
  }
  for (const [key, [label, max]] of Object.entries(PROTOCOL_FIELDS)) {
    if (record[key] !== undefined && (typeof record[key] !== 'string' || record[key].length > max)) {
      throw new Error('Revisa el campo «' + label + '».');
    }
  }
  if ((record.altitude !== undefined && !optionalNumber(record.altitude, -500, 9000)) ||
      (record.altitudeAccuracy !== undefined && !optionalNumber(record.altitudeAccuracy, 0, Number.MAX_VALUE)) ||
      (record.gpsSamples !== undefined && !optionalNumber(record.gpsSamples, 1, 1000, true)) ||
      (record.coordSource !== undefined && !Object.hasOwn(COORD_SOURCES, record.coordSource)) ||
      (record.appVersion !== undefined && (typeof record.appVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(record.appVersion)))) {
    throw new Error('Revisa la altitud y el origen de las coordenadas.');
  }
  if (!optionalNumber(record.minutes, 1, 1440, true) || !optionalNumber(record.count, 1, 99999, true)) {
    throw new Error('Revisa los minutos en el punto y el número de aves.');
  }
  if (record.kind === 'ave') {
    for (const [key, [label, max]] of Object.entries(ID_FIELDS)) {
      if (record[key] !== undefined && (typeof record[key] !== 'string' || record[key].length > max)) {
        throw new Error('Revisa el campo «' + label + '».');
      }
    }
    if ((!record.revision_id && [record.revisor, record.fecha_revision, record.fundamento, record.taxon_revisado].some(Boolean)) ||
        (record.revision_id === 'inconclusa' && record.taxon_revisado)) {
      throw new Error('Los datos de revisión deben corresponder al resultado elegido.');
    }
    if (record.revision_id) {
      const date = record.fecha_revision || '';
      if (!Object.hasOwn(REVIEWS, record.revision_id) || !record.revisor?.trim() || !record.fundamento?.trim() ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + 'T12:00:00Z').toJSON()?.slice(0, 10) !== date ||
          (record.revision_id !== 'inconclusa' && !record.taxon_revisado?.trim())) {
        throw new Error('Completa el resultado, el nombre cuando proceda, la persona, la fecha y el fundamento de la revisión.');
      }
    }
    if (!Object.hasOwn(CERTAINTIES, record.certainty) || !DETECTIONS.has(record.detection)) {
      throw new Error('Indica cómo detectaste el ave y la certeza de tu identificación.');
    }
    if (record.certainty !== 'por_revisar' && !record.name.trim() && !record.scientific.trim()) {
      throw new Error('Escribe una identificación o selecciona «Por revisar».');
    }
  }
  if (record.kind === 'sin_deteccion' && record.minutes === null) throw new Error('Indica los minutos que duró la parada.');
  if (record.kind === 'habitat' && !record.notes.trim()) throw new Error('Describe el hábitat o la perturbación observada.');
  if (!Array.isArray(record.photos) || record.photos.length > MAX_PHOTOS ||
      record.photos.some(blob => !(blob instanceof Blob) || blob.type !== 'image/jpeg' || !blob.size || blob.size > 3 * MIB)) {
    throw new Error('La ficha contiene fotografías inválidas.');
  }
  if (record.audio !== null && (!record.audio || !Object.hasOwn(MEDIA_TYPES, record.audio.ext) || record.audio.ext === 'jpg' ||
      !(record.audio.blob instanceof Blob) || record.audio.blob.type !== MEDIA_TYPES[record.audio.ext] ||
      !record.audio.blob.size || record.audio.blob.size > MAX_AUDIO)) {
    throw new Error('La ficha contiene un audio inválido.');
  }
  return record;
}

export async function saveRecord(db, record, expectedRevision, nextDraft) {
  validateRecord(record);
  await transaction(db, ['records', 'drafts', 'visibility'], 'readwrite', async tx => {
    const records = tx.objectStore('records');
    const previous = await requested(records.get(record.uid));
    if ((previous?.revision || 0) !== expectedRevision) {
      throw new Error('Esta ficha cambió en otra pestaña. Abre la versión actual desde Mis fichas.');
    }
    records.put(record);
    await queueWithdrawal(tx, record);
    tx.objectStore('drafts').put(nextDraft, 'active');
  });
}

export function setArchived(db, uid, archived) {
  return transaction(db, ['records', 'visibility'], 'readwrite', async tx => {
    const records = tx.objectStore('records');
    const record = await requested(records.get(uid));
    if (!record || record.archived === archived) return;
    const updated = {...record, archived, revision: record.revision + 1, updatedAt: new Date().toISOString()};
    records.put(updated);
    await queueWithdrawal(tx, updated);
  });
}

export function recoverRecords(db, incoming) {
  return transaction(db, ['records', 'visibility'], 'readwrite', async tx => {
    const records = tx.objectStore('records');
    const existing = new Map((await requested(records.getAll())).map(row => [row.uid, row.revision]));
    let added = 0;
    let updated = 0;
    for (const {sharedBefore, ...record} of incoming) {
      const known = existing.get(record.uid);
      if (known !== undefined && known >= record.revision) continue;
      records.put(record);
      if (known !== undefined) {
        await queueWithdrawal(tx, record);
        updated++;
      } else {
        // Earlier backups did not distinguish local observations from previously shared ones.
        if (sharedBefore !== false) {
          tx.objectStore('visibility').put({uid: record.uid, pending: record.restricted || record.archived ? record.revision : null});
        }
        added++;
      }
      existing.set(record.uid, record.revision);
    }
    return {added, updated, skipped: incoming.length - added - updated};
  });
}
