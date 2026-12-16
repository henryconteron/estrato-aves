import {APP_VERSION, MAX_AUDIO, MAX_PHOTOS, MEDIA_TYPES, MIB, identificationFields, validateRecord, sensitiveReason} from './cuaderno.mjs';

const MAX_PACKAGE = 128 * MIB;
const MAX_BACKUP = 160 * MIB;
const MAX_RECORDS = 4000;
const BACKUP_TYPE = 'estrato-aves-respaldo';
const MIME = 'application/json;charset=utf-8';

export function download(blob, stem, extension) {
  const name = new Date().toISOString().replace(/[:.]/g, '-');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = stem + '-' + name + '.' + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Camera and JPEG capture are adapted from the Estrato field notebook.
export async function compressPhoto(blob) {
  if (!blob.type.startsWith('image/') || !blob.size || blob.size > 50 * MIB) {
    throw new Error('Selecciona una imagen de hasta 50 MB.');
  }
  let image;
  let url;
  try {
    if ('createImageBitmap' in window) {
      image = await createImageBitmap(blob, {imageOrientation: 'from-image'});
    } else {
      url = URL.createObjectURL(blob);
      image = new Image();
      image.src = url;
      await image.decode();
    }
    const width = image.width || image.naturalWidth;
    const height = image.height || image.naturalHeight;
    if (!width || !height) throw new Error('Dimensiones inválidas.');
    // 2400 px keeps enough detail to review distant raptors; EXIF and GPS tags are not copied.
    const scale = Math.min(1, 2400 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.88, .8, .7, .6]) {
      const jpeg = await new Promise((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(new Error('JPEG inválido.')), 'image/jpeg', quality);
      });
      if (jpeg.size <= 3 * MIB) return jpeg;
    }
    throw new Error('La foto comprimida supera 3 MB.');
  } catch {
    throw new Error('No pude leer la foto. Prueba JPEG, PNG o WebP.');
  } finally {
    image?.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}

export function readAudio(file) {
  const suffix = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
  const mime = file.type.split(';')[0].toLowerCase();
  const ext = suffix || Object.keys(MEDIA_TYPES).find(key => MEDIA_TYPES[key] === mime);
  if (!Object.hasOwn(MEDIA_TYPES, ext) || ext === 'jpg' || !file.size || file.size > MAX_AUDIO) {
    throw new Error('Usa audio MP3, WAV, M4A, OGG, Opus, WebM o AAC de hasta 15 MB.');
  }
  return {ext, blob: file.slice(0, file.size, MEDIA_TYPES[ext])};
}

function toDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function fromDataURL(value, ext, max) {
  const prefix = 'data:' + MEDIA_TYPES[ext] + ';base64,';
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > prefix.length + Math.ceil(max / 3) * 4) {
    throw new Error('El respaldo contiene un adjunto inválido.');
  }
  const data = Uint8Array.from(atob(value.slice(prefix.length)), character => character.charCodeAt(0));
  if (!data.length || data.length > max) throw new Error('El tamaño del adjunto no es compatible.');
  if (ext === 'jpg' && (data[0] !== 0xff || data[1] !== 0xd8)) throw new Error('La foto del respaldo no es JPEG.');
  return new Blob([data], {type: MEDIA_TYPES[ext]});
}

export async function makeBackup(records, sharedBefore) {
  const fileBytes = records.reduce((total, {photos, audio}) =>
    total + photos.reduce((size, photo) => size + 4 * Math.ceil(photo.size / 3), 0) +
    (audio ? 4 * Math.ceil(audio.blob.size / 3) : 0), 0);
  if (fileBytes > MAX_BACKUP || records.length > MAX_RECORDS) throw new Error('El cuaderno supera el límite de respaldo.');
  const encoded = [];
  for (const {photos, audio, ...record} of records) {
    encoded.push({...record, sharedBefore: sharedBefore?.has(record.uid), photos: await Promise.all(photos.map(toDataURL)),
      audio: audio ? {ext: audio.ext, data: await toDataURL(audio.blob)} : null});
  }
  const blob = new Blob([JSON.stringify({format: BACKUP_TYPE, version: 1, records: encoded})], {type: MIME});
  if (blob.size > MAX_BACKUP) throw new Error('El respaldo supera 160 MB.');
  return blob;
}

export async function readBackup(file) {
  if (file.size > MAX_BACKUP) throw new Error('El respaldo supera 160 MB.');
  const backup = JSON.parse(await file.text());
  if (backup?.format !== BACKUP_TYPE || backup.version !== 1 || !Array.isArray(backup.records) || backup.records.length > MAX_RECORDS) {
    throw new Error('Selecciona un respaldo JSON de Estrato Aves.');
  }
  const records = [];
  const ids = new Set();
  for (const row of backup.records) {
    if (!row || !Array.isArray(row.photos) || row.photos.length > MAX_PHOTOS ||
        (row.audio !== null && (!row.audio || !Object.hasOwn(MEDIA_TYPES, row.audio.ext) || row.audio.ext === 'jpg'))) {
      throw new Error('El respaldo contiene evidencia inválida.');
    }
    const record = validateRecord({...row,
      photos: row.photos.map(photo => fromDataURL(photo, 'jpg', 3 * MIB)),
      audio: row.audio ? {ext: row.audio.ext, blob: fromDataURL(row.audio.data, row.audio.ext, MAX_AUDIO)} : null,
    });
    if (ids.has(record.uid)) throw new Error('El respaldo contiene fichas duplicadas.');
    ids.add(record.uid);
    records.push(record);
  }
  return records;
}

// Estrato's ZIP32 STORE layout keeps JPEG and audio bytes intact.
const CRC_TABLE = Uint32Array.from({length: 256}, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function header(size) {
  const bytes = new Uint8Array(size);
  return {bytes, view: new DataView(bytes.buffer)};
}

async function makeZip(files) {
  const encoder = new TextEncoder();
  const contents = [];
  const directory = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const checksum = crc32(data);
    const local = header(30);
    local.view.setUint32(0, 0x04034b50, true);
    local.view.setUint16(4, 20, true);
    local.view.setUint16(6, 0x0800, true);
    local.view.setUint16(12, 33, true);
    local.view.setUint32(14, checksum, true);
    local.view.setUint32(18, data.length, true);
    local.view.setUint32(22, data.length, true);
    local.view.setUint16(26, name.length, true);
    contents.push(local.bytes, name, file.blob);
    const central = header(46);
    central.view.setUint32(0, 0x02014b50, true);
    central.view.setUint16(4, 20, true);
    central.view.setUint16(6, 20, true);
    central.view.setUint16(8, 0x0800, true);
    central.view.setUint16(14, 33, true);
    central.view.setUint32(16, checksum, true);
    central.view.setUint32(20, data.length, true);
    central.view.setUint32(24, data.length, true);
    central.view.setUint16(28, name.length, true);
    central.view.setUint32(42, offset, true);
    directory.push(central.bytes, name);
    offset += local.bytes.length + name.length + data.length;
  }
  const end = header(22);
  end.view.setUint32(0, 0x06054b50, true);
  end.view.setUint16(8, files.length, true);
  end.view.setUint16(10, files.length, true);
  end.view.setUint32(12, directory.reduce((total, bytes) => total + bytes.length, 0), true);
  end.view.setUint32(16, offset, true);
  const zip = new Blob([...contents, ...directory, end.bytes], {type: 'application/zip'});
  if (zip.size > MAX_PACKAGE) throw new Error('El paquete supera 128 MB. Exporta un recorrido por vez.');
  return zip;
}

function qgisTime(value) {
  // Older imported records can use the device's local time without a zone.
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : new Date(value).toISOString();
}

// Packages produced by this app contain uncompressed local members, then the central directory.
export async function* storedMembers(blob) {
  let offset = 0;
  while (offset < blob.size) {
    const header = new DataView(await blob.slice(offset, offset + 30).arrayBuffer());
    if (header.byteLength >= 4 && header.getUint32(0, true) === 0x02014b50) return;
    if (header.byteLength !== 30 || header.getUint32(0, true) !== 0x04034b50 || header.getUint16(8, true) !== 0) break;
    const size = header.getUint32(18, true);
    const nameLength = header.getUint16(26, true);
    const start = offset + 30;
    const name = await blob.slice(start, start + nameLength).text();
    const data = start + nameLength + header.getUint16(28, true);
    offset = data + size;
    if (offset > blob.size || size > 48 * MIB) break;
    yield {name, blob: blob.slice(data, offset)};
  }
  throw Error('No se pudo leer el paquete de Estrato Aves.');
}

export async function packageVersions(blob) {
  for await (const member of storedMembers(blob)) {
    if (member.name === 'observaciones.geojson') {
      const {features} = JSON.parse(await member.blob.text());
      if (!Array.isArray(features) || !features.length || features.length > MAX_RECORDS) break;
      const seen = new Set();
      return features.map(({id, properties}) => {
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || properties?.uid !== id ||
            seen.has(id) || !Number.isSafeInteger(properties.revision) || properties.revision < 1) {
          throw Error('El historial de Drive contiene una ficha con código o revisión inválidos.');
        }
        seen.add(id);
        return [id, properties.revision];
      });
    }
  }
  throw Error('No se pudo leer el historial del paquete anterior.');
}

export async function selectFromPackage(blob, uids) {
  const files = [];
  const wantedMedia = new Set();
  let manifest;
  for await (const member of storedMembers(blob)) {
    if (member.name === 'estrato-aves.json') {
      manifest = JSON.parse(await member.blob.text());
    } else if (member.name === 'observaciones.geojson') {
      const observations = JSON.parse(await member.blob.text());
      observations.features = observations.features.filter(f => uids.has(f.properties.uid));
      if (!manifest || observations.features.length !== uids.size) throw Error('Las fichas de la cola no coinciden con el paquete.');
      manifest.records = observations.features.length;
      files.push({name: 'estrato-aves.json', blob: new Blob([JSON.stringify(manifest)])},
        {name: member.name, blob: new Blob([JSON.stringify(observations)])});
      for (const {properties} of observations.features) {
        for (const key of ['foto_1', 'foto_2', 'foto_3', 'audio']) {
          if (properties[key]) wantedMedia.add(properties[key]);
        }
      }
    } else if (wantedMedia.delete(member.name)) files.push(member);
  }
  if (files.length < 2 || wantedMedia.size) throw Error('Faltan datos en la salida pendiente.');
  return makeZip(files);
}

export async function packageDigest(blob) {
  const checksum = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(checksum, byte => byte.toString(16).padStart(2, '0')).join('');
}

// Shared campaign packages never carry the exact position of a reserved record.
export const GENERALIZED_DECIMALS = 2;
// Keeps tombstones valid for earlier versions of the QGIS plugin, which require habitat notes.
export const ARCHIVED_NOTE = 'Ficha archivada por quien la registró.';
const round = (value, decimals) => Number(value.toFixed(decimals));

// Encode only the device calendar date. The fixed noon marker is not an observation time.
function privateDay(iso) {
  const date = new Date(iso);
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12)).toISOString();
}

export function sharedView(record) {
  if (!record.archived && !record.restricted && !sensitiveReason(record)) return record;
  // Allowlist structured fields only. Filenames, free text, places, tags, voices and photos can identify a site.
  const {uid, revision, kind, observedAt, updatedAt, appVersion, archived, count, minutes, detection,
    protocol, distanceBand, activity, rain, wind, fog, clouds, visibility, noise, coordSource, flightDirection, adults, subadults, juveniles, unknownAge} = record;
  return {uid, revision, kind, observedAt: privateDay(observedAt), updatedAt: privateDay(updatedAt),
    appVersion, archived, count, minutes, detection,
    protocol, distanceBand, activity, rain, wind, fog, clouds, visibility, noise, coordSource, flightDirection, adults, subadults, juveniles, unknownAge,
    lat: round(record.lat, GENERALIZED_DECIMALS), lon: round(record.lon, GENERALIZED_DECIMALS),
    accuracy: null, altitude: !archived && Number.isFinite(record.altitude) ? Math.round(record.altitude / 100) * 100 : null,
    altitudeAccuracy: null, generalized: true, restricted: true, route: archived ? 'Retiro' : 'Sitio reservado',
    name: '', scientific: '', certainty: kind === 'ave' ? 'por_revisar' : '', identification: '',
    notes: archived ? ARCHIVED_NOTE : 'Ficha reservada. Las 12:00 UTC sustituyen las horas reales. Consulta el original con la persona responsable.',
    photos: [], audio: null};
}

// Package attribute names for the optional protocol fields added in 0.16.0. README maps them to Darwin Core.
export const PROTOCOL_PROPERTIES = {
  protocol: 'protocolo', startTime: 'hora_inicio', distanceKm: 'distancia_km', observers: 'observadores',
  complete: 'lista_completa', visibility: 'visibilidad', rain: 'lluvia', fog: 'neblina', clouds: 'nubosidad',
  wind: 'viento', noise: 'ruido', distanceBand: 'distancia_ave', countWindow: 'minuto_conteo', activity: 'actividad',
  flightDirection: 'direccion_vuelo', flightHeight: 'altura_vuelo', adults: 'adultos', subadults: 'subadultos',
  juveniles: 'juveniles', unknownAge: 'edad_nd', sex: 'sexo', breeding: 'reproduccion', marked: 'marca',
  markCode: 'codigo_marca', siteType: 'tipo_sitio', threat: 'amenaza',
  landCover: 'cobertura', canopy: 'dosel', disturbance: 'perturbacion', habitatChange: 'cambio_habitat',
};
const NUMERIC_PROPERTIES = new Set(['distanceKm', 'observers', 'adults', 'subadults', 'juveniles', 'unknownAge']);

function protocolProperties(record) {
  return Object.fromEntries(Object.entries(PROTOCOL_PROPERTIES).map(([key, name]) =>
    [name, record[key] ?? (NUMERIC_PROPERTIES.has(key) ? null : '')]));
}

export function makeGpsPackage(records, route, {shared = false} = {}) {
  if (shared) {
    records = records.map(sharedView);
    if (records.some(row => row.generalized)) route = '';
  }
  if (!records.length) throw new Error('No hay fichas en esta selección.');
  if (records.length > MAX_RECORDS) throw new Error('El paquete supera 4.000 fichas. Exporta un recorrido por vez.');
  const files = [];
  const features = records.map(record => {
    const photos = record.photos.map((blob, index) => {
      const name = `fotos/${record.uid}_${index + 1}.jpg`;
      files.push({name, blob});
      return name;
    });
    const audio = record.audio ? `audios/${record.uid}.${record.audio.ext}` : '';
    if (record.audio) files.push({name: audio, blob: record.audio.blob});
    return {
      type: 'Feature',
      id: record.uid,
      geometry: {type: 'Point', coordinates: [record.lon, record.lat]},
      properties: {
        uid: record.uid, revision: record.revision, tipo: record.kind, recorrido: record.route,
        equipo: record.team || '', actualizado_utc: qgisTime(record.updatedAt),
        fecha_utc: qgisTime(record.observedAt), especie: record.name, nombre_cientifico: record.scientific,
        certeza: record.certainty, deteccion: record.detection, identificacion: record.identification,
        ...identificationFields(record),
        visita: record.visit || '', punto: record.point || '', observador: record.observer || '',
        cantidad: record.count, minutos: record.minutes, precision_m: record.accuracy,
        altitud_m: record.altitude ?? null, precision_altitud_m: record.altitudeAccuracy ?? null,
        origen_coordenadas: record.coordSource || '', lecturas_gps: record.gpsSamples ?? null,
        reservado: record.restricted, coordenada_generalizada: Boolean(record.generalized), archivada: Boolean(record.archived),
        version_app: record.appVersion || '', notas: record.notes,
        ...protocolProperties(record),
        foto_1: photos[0] || '', foto_2: photos[1] || '', foto_3: photos[2] || '', audio,
      },
    };
  });
  const observations = new Blob([JSON.stringify({type: 'FeatureCollection', features})], {type: MIME});
  if (observations.size > 48 * MIB) throw new Error('Los atributos superan 48 MB. Exporta un recorrido por vez para abrirlo en QGIS.');
  files.unshift(
    {name: 'estrato-aves.json', blob: new Blob([JSON.stringify({
      format: 'estrato-aves-qgis', version: 1, route, records: records.length, app: APP_VERSION, shared,
    })], {type: MIME})},
    {name: 'observaciones.geojson', blob: observations},
  );
  if (files.reduce((sum, file) => sum + file.blob.size, 0) > MAX_PACKAGE) {
    throw new Error('El paquete supera 128 MB. Exporta un recorrido por vez.');
  }
  return makeZip(files);
}
