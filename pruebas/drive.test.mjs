import assert from 'node:assert/strict';
import test from 'node:test';
import {DriveConnection, describeVersions, readDescribedVersions} from '../src/campanas/drive.mjs';

const uid = '9bcae74d-0c18-4b95-8c34-503195ee5801';

test('las versiones viajan en la descripción del archivo de Drive', () => {
  const text = describeVersions([[uid, 3]]);
  assert.deepEqual(readDescribedVersions(text), [[uid, 3]]);
  assert.equal(readDescribedVersions('otra descripción'), null);
  assert.equal(readDescribedVersions('estrato-aves-versiones:[["no-es-uid",1]]'), null);
  assert.equal(describeVersions(Array.from({length: 1000}, () => [uid, 1])), '');
});

test('la subida por fragmentos se reanuda donde Drive dejó de recibir', async () => {
  const connection = new DriveConnection('ensayo', 300);
  const size = 20 * 1024 * 1024;
  const blob = new Blob([new Uint8Array(size)]);
  let received = 0;
  let dropped = false;
  const calls = [];
  connection.request = async (url, {headers}) => {
    const range = headers['Content-Range'];
    calls.push(range);
    if (range.startsWith('bytes */')) return new Response(null, {status: 308, headers: received ? {Range: 'bytes=0-' + (received - 1)} : {}});
    const [, start, end] = /bytes (\d+)-(\d+)\//.exec(range).map(Number);
    assert.equal(start, received);
    if (start > 0 && !dropped) { dropped = true; throw Error('Se cortó la conexión'); }
    received = end + 1;
    if (received === size) return Response.json({ok: true}, {status: 200});
    return new Response(null, {status: 308, headers: {Range: 'bytes=0-' + end}});
  };
  const response = await connection.uploadChunks('https://www.googleapis.com/upload/drive/v3/files?upload_id=x', blob);
  assert.equal(response.status, 200);
  assert.equal(received, size);
  assert.ok(calls.includes('bytes */' + size));
});

test('se aborta antes del siguiente fragmento si la ficha cambió', async () => {
  const connection = new DriveConnection('ensayo', 300);
  let checks = 0, puts = 0;
  connection.request = async () => {
    puts++;
    return new Response(null, {status:308, headers:{Range:'bytes=0-262143'}});
  };
  await assert.rejects(connection.uploadChunks('prueba', new Blob([new Uint8Array(20000000)]), async () => {
    if (++checks > 1) throw Error('Cambio local');
  }), /Cambio local/);
  assert.equal(puts, 1);
});

test('un ID reservado distingue entrega previa, archivo ausente y fallo de Drive', async () => {
  const connection = new DriveConnection('ensayo', 300);
  const campaign = {id:'carpeta', account:connection.account};
  const upload = {driveId:'id',digest:'abc',blob:new Blob(['x'])};
  connection.request = async () => Response.json({name:'estrato-aves-abc.zip',parents:['carpeta'],sha256Checksum:'abc',size:'1'});
  assert.equal(await connection.alreadyUploaded(campaign,upload),true);
  connection.request = async () => new Response(null,{status:404});
  assert.equal(await connection.alreadyUploaded(campaign,upload),false);
  connection.request = async () => Response.json({trashed:true});
  assert.equal(await connection.alreadyUploaded(campaign,upload),'trashed');
  connection.request = async () => new Response(null,{status:503});
  await assert.rejects(connection.alreadyUploaded(campaign,upload),/verificar/);
});
