import assert from 'node:assert/strict';
import test from 'node:test';
import {bookKey, campaignRegistry, displayName} from '../src/campanas/cuadernos.mjs';

test('dos pestañas conservan las campañas anteriores y separan las cuentas de una carpeta compartida', async () => {
  const base = new URL('https://example.test/estrato-aves/');
  const previous = {name: 'Estrato Aves - Bosque', id: 'carpeta-bosque', account: 'cuenta-anterior', owner: true};
  const key = 'estrato-aves:campanas:/estrato-aves/';
  const values = new Map([[key, JSON.stringify([previous])], [key + ':activa', bookKey(previous)]]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const first = campaignRegistry(base, storage);
  const second = campaignRegistry(base, storage);
  const guest = {...previous, account: 'cuenta-invitada', owner: false};
  const other = {...previous, id: 'otra-carpeta', name: 'Estrato Aves - Costa'};
  await first.save(guest);
  await second.save(other);
  await first.save({...guest, name: 'Bosque actualizado'});
  assert.deepEqual(second.list().map(bookKey), [previous, guest, other].map(bookKey));
  assert.equal(displayName(first.active()), 'Bosque');
  second.activate(bookKey(guest));
  assert.equal(displayName(second.active()), 'Bosque actualizado');
  first.activate(null);
  assert.equal(second.active(), undefined);
  assert.equal(second.list().length, 3);
});
