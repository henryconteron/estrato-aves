import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {APP_VERSION, deliveryStates, isSensitiveName, sensitiveReason, sentVersions, validateRecord} from '../cuaderno.mjs';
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
  assert.ok(view.observedAt.endsWith('T12:00:00.000Z'));
  assert.ok(view.updatedAt.endsWith('T12:00:00.000Z'));
  assert.equal(sharedView({...reserved, restricted:false, name:'Ave', scientific:'', notes:'',
    taxon_revisado:'', comparacion:'', identification:'', fundamento:'', observedAt:'2026-12-13T01:11:00.000Z'}).observedAt,
    '2026-12-13T01:11:00.000Z');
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

test('la ficha 0.16.0 acepta datos de la salida y de la detección y rechaza códigos desconocidos', async () => {
  const [record] = await fixture();
  const full = {...record, count: 3, protocol: 'punto', startTime: '06:05', distanceKm: 1.2, observers: 2, complete: 'si',
    visibility: '3', rain: '2', fog: '3', clouds: '1', wind: '0', noise: '1', distanceBand: 'd25_50', countWindow: 'm0_3',
    activity: 'planeo', flightDirection: 'SO', flightHeight: 'sobre_dosel', adults: 2, juveniles: 1, sex: 'nd',
    breeding: 'CF', marked: 'marca_alar', markCode: 'Amarilla 23', siteType: 'posadero'};
  validateRecord(full);
  validateRecord({...full, landCover:'bosque', canopy:'abierto', disturbance:'ne', habitatChange:'inicial'});
  for (const key of ['landCover','canopy','disturbance','habitatChange']) {
    assert.throws(() => validateRecord({...full,[key]:'inventado'}));
  }
  for (const change of [{protocol: 'helicoptero'}, {rain: '4'}, {startTime: '25:00'}, {observers: 0}, {distanceBand: '10m'},
    {flightDirection: 'NNE'}, {breeding: 'XX'}, {adults: -1}, {markCode: 'x'.repeat(41)}, {adults: 3, juveniles: 1}]) {
    assert.throws(() => validateRecord({...full, ...change}), undefined, JSON.stringify(change));
  }
});

test('la reserva automática sigue la sección 21 de las bases de FCAE', () => {
  assert.match(sensitiveReason({name: 'Cóndor andino'}), /especie/);
  assert.match(sensitiveReason({comparacion:'Posible águila andina'}), /especie/);
  assert.match(sensitiveReason({notes:'Dos cóndores'}), /especie/);
  assert.match(sensitiveReason({taxon_revisado: 'Spizaetus isidori'}), /especie/);
  assert.match(sensitiveReason({taxon_revisado: 'Águila andina'}), /especie/);
  assert.match(sensitiveReason({siteType: 'dormidero'}), /dormidero/);
  assert.match(sensitiveReason({breeding: 'ON'}), /nido/);
  assert.match(sensitiveReason({marked: 'transmisor'}), /marca|transmisor/);
  assert.match(sensitiveReason({threat: 'envenenamiento'}), /conflicto/);
  assert.equal(sensitiveReason({name: 'Tangara', breeding: 'S', marked: 'no', siteType: 'comedero', threat: 'tala'}), '');
});

test('el estado de envío distingue fichas enviadas, en cola y sin enviar', () => {
  const records = [{uid: 'a', revision: 2}, {uid: 'b', revision: 1}, {uid: 'c', revision: 3}];
  const outbox = [{versions: [['a', 2]]}, {blob: new Blob(['x']), versions: [['b', 1], ['c', 2]]}];
  const states = deliveryStates(records, outbox);
  assert.equal(states.get('a'), 'enviada');
  assert.equal(states.get('b'), 'en_cola');
  assert.equal(states.get('c'), 'pendiente');
});
