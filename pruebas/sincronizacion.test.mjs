import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {unsentRecords} from '../cuaderno.mjs';
import {makeGpsPackage, packageVersions, readBackup, selectFromPackage} from '../archivos.mjs';

test('los paquetes anteriores permiten recuperar UID y revisión sin incluir los medios en el índice', async () => {
  const file = await readFile(new URL('../recursos/salida-ficticia.json', import.meta.url));
  const records = await readBackup(new Blob([file]));
  const blob = await makeGpsPackage(records, '');
  const versions = await packageVersions(blob);
  assert.deepEqual(versions, records.map(({uid, revision}) => [uid, revision]));
  const edit = {...records[0], revision: records[0].revision + 1};
  assert.deepEqual(unsentRecords([edit, ...records.slice(1)], [{versions}]), [edit]);
  assert.deepEqual(unsentRecords([edit], [{versions: [[edit.uid, edit.revision]]}, {versions}]), []);
});

test('una cola mixta conserva exactamente los bytes de la ficha faltante y sus adjuntos', async () => {
  const file = await readFile(new URL('../recursos/salida-ficticia.json', import.meta.url));
  const records = await readBackup(new Blob([file]));
  const habitat = records.find(row => row.kind === 'habitat');
  const original = await makeGpsPackage(records, 'Recorrido');
  const partial = await selectFromPackage(original, new Set([habitat.uid]));
  const expected = await makeGpsPackage([habitat], 'Recorrido');
  assert.deepEqual(await partial.arrayBuffer(), await expected.arrayBuffer());
});
