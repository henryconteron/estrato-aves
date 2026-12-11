import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {APP_VERSION, isSensitiveName, sentVersions, validateRecord} from '../cuaderno.mjs';
import {GENERALIZED_DECIMALS, makeGpsPackage, readBackup, sharedView} from '../archivos.mjs';
import {averageFixes} from '../gps.mjs';

const fixture = async () => readBackup(new Blob([await readFile(new URL('../recursos/salida-ficticia.json', import.meta.url))]));

async function geojson(zip) {
  // The package is a STORE zip: find the observations member by its local header.
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  const start = text.indexOf('{"type":"FeatureCollection"');
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw Error('Sin GeoJSON');
}

test('las fichas antiguas siguen siendo válidas y las nuevas aceptan visita, punto, observador y altitud', async () => {
  const [record] = await fixture();
  validateRecord(record);
  validateRecord({...record, visit: 'V1', point: 'P03', observer: 'OBS2', altitude: 1840.5, altitudeAccuracy: 12,
    coordSource: 'gps', gpsSamples: 8, appVersion: APP_VERSION});
  assert.throws(() => validateRecord({...record, coordSource: 'satélite'}));
  assert.throws(() => validateRecord({...record, visit: 'x'.repeat(41)}));
  assert.throws(() => validateRecord({...record, altitude: 12000}));
});

test('las especies sensibles se reconocen por nombre común o científico, con o sin tildes', () => {
  assert.ok(isSensitiveName('Águila andina', ''));
  assert.ok(isSensitiveName('', 'Spizaetus  isidori'));
  assert.ok(isSensitiveName('aguila negra y castaña', ''));
  assert.ok(!isSensitiveName('Águila crestada', 'Spizaetus ornatus'));
});

test('el promedio del GPS pondera la precisión y conserva la altitud', () => {
  const result = averageFixes([
    {latitude: -0.6, longitude: -77.6, accuracy: 5, altitude: 1800, altitudeAccuracy: 10},
    {latitude: -0.7, longitude: -77.7, accuracy: 50, altitude: null, altitudeAccuracy: null},
  ]);
  assert.ok(Math.abs(result.lat + 0.601) < 0.001);
  assert.equal(result.accuracy, 5);
  assert.equal(result.altitude, 1800);
  assert.equal(result.samples, 2);
});

test('el paquete compartido generaliza las reservadas y retira las archivadas sin evidencia', async () => {
  const records = await fixture();
  const reserved = {...records[0], restricted: true, lat: -0.6543219, lon: -77.6551234, accuracy: 4, altitude: 1843};
  const archived = {...records[1], archived: true, revision: records[1].revision + 1};
  const view = sharedView(reserved);
  assert.equal(view.lat, Number((-0.6543219).toFixed(GENERALIZED_DECIMALS)));
  assert.equal(view.accuracy, null);
  assert.equal(view.altitude, 1800);
  const {features} = await geojson(await makeGpsPackage([reserved, archived, {...records[2], restricted: false}], 'R', {shared: true}));
  const byId = new Map(features.map(f => [f.id, f.properties]));
  assert.equal(byId.get(reserved.uid).coordenada_generalizada, true);
  assert.equal(features.find(f => f.id === reserved.uid).geometry.coordinates[1], -0.65);
  assert.equal(byId.get(archived.uid).archivada, true);
  assert.equal(byId.get(archived.uid).foto_1, '');
  assert.equal(byId.get(archived.uid).notas, 'Ficha archivada por quien la registró.');
  assert.equal(byId.get(records[2].uid).coordenada_generalizada, false);
  const exact = await geojson(await makeGpsPackage([reserved], 'R'));
  assert.equal(exact.features[0].geometry.coordinates[1], -0.6543219);
});

test('el historial de envíos guarda la revisión más alta de cada ficha', () => {
  const versions = sentVersions([{versions: [['a', 1], ['b', 2]]}, {versions: [['a', 3]]}, {}]);
  assert.equal(versions.get('a'), 3);
  assert.equal(versions.get('b'), 2);
});
