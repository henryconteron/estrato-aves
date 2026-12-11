import assert from 'node:assert/strict';
import test from 'node:test';
import {DriveConnection} from '../src/campanas/drive.mjs';

test('QGIS admite una campaña compartida para lectura y el flujo de campo exige edición', async () => {
  const connection = new DriveConnection('ensayo', 300);
  connection.account = 'cuenta-lectora';
  const folder = {id: 'campana-aves', mimeType: 'application/vnd.google-apps.folder',
    appProperties: {estratoAves: 'campana-v1'}, capabilities: {canAddChildren: false}};
  connection.data = async url => new URL(url).pathname.endsWith('/' + folder.id) ? folder : {files: []};
  const campaign = await connection.open(folder.id, true);
  assert.deepEqual(await connection.campaignPackages(campaign, true), []);
  await assert.rejects(connection.open(folder.id));
  await assert.rejects(connection.campaignPackages(campaign));
  assert.throws(() => connection.validateFolder({...folder, appProperties: {}}, true));
});
