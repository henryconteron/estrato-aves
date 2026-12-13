import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {unsentRecords, currentSelection} from '../cuaderno.mjs';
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

test('la cola solo conserva revisiones elegidas que siguen vigentes en el cuaderno', () => {
  const records = [{uid:'a', revision:2, restricted:true}, {uid:'b', revision:1},
    {uid:'c', revision:3, archived:true}, {uid:'d', revision:1}];
  const versions = [['a',1], ['b',1], ['c',2], ['d',1], ['ausente',1]];
  assert.deepEqual(currentSelection(versions, records, [{versions:[['d',1]]}], true), [records[1]]);
  assert.deepEqual(currentSelection([['a',1]], records, [], true), []);
  assert.deepEqual(currentSelection([['a',2],['c',3]], records, [], false), []);
  assert.deepEqual(currentSelection([['a',2],['c',3]], records, [], true), [records[0],records[2]]);
});

test('una revisión sensible restaurada no filtra la ruta, notas, marcas ni evidencia al compartir', async () => {
  const records = await readBackup(new Blob([await readFile(new URL('../recursos/salida-ficticia.json', import.meta.url))]));
  const record = {...records.find(r => r.audio), restricted:false, kind:'ave', name:'Rapaz',
    taxon_revisado:'Águila andina', route:'ruta-privada', point:'punto-privado', notes:'dato-privado',
    markCode:'marca-privada', lat:-0.123456, lon:-77.123456};
  const text = await (await makeGpsPackage([record], record.route, {shared:true})).text();
  for (const value of ['ruta-privada','punto-privado','dato-privado','marca-privada','-77.123456','-0.123456','audios/','fotos/','Águila andina']) {
    assert.ok(!text.includes(value), value);
  }
  assert.ok(text.includes('"reservado":true'));
  const local = await (await makeGpsPackage([record],record.route)).text();
  assert.ok(local.includes('ruta-privada') && local.includes('audios/') && local.includes('-77.123456'));
});
