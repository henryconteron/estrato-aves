import {test} from 'node:test';
import assert from 'node:assert/strict';
import qrcode from '../recursos/qrcode-generator.mjs';
import {createReader} from '../src/campanas/lector-qr.mjs';
import {campaignId} from '../src/campanas/drive.mjs';

const base = 'https://example.org/estrato-aves/';
const id = 'prueba_de_invitacion_012345678901';
const link = base + '#campana=' + id;

// The same bundled decoder runs in the browser and in this isolated test process.
globalThis.self = globalThis;
globalThis.location = new URL(base);

function picture(text, dark, light) {
  const qr = qrcode(0,'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount(), scale = 6, width = (n+8)*scale;
  const pixels = new Uint8ClampedArray(4*width*width).fill(255);
  for (let y=0; y<width; y++) {
    for (let x=0; x<width; x++) {
      const i = Math.floor(y/scale)-4, j = Math.floor(x/scale)-4;
      const black = i>=0 && i<n && j>=0 && j<n && qr.isDark(i,j);
      const pos = 4*(y*width+x);
      pixels.fill(black ? dark : light, pos, pos+3);
    }
  }
  return {width,height:width,getContext:()=>({getImageData:()=>({data:pixels.slice()})})};
}

test('una invitación con poco contraste se recupera localmente', async () => {
  const canvas = picture(link,119,137);
  const read = createReader();
  assert.equal(await read(canvas), '');
  assert.equal(campaignId(await read(canvas,true)), id);
});

test('el lector local sigue funcionando si falla el lector nativo', async t => {
  t.after(()=>{ delete globalThis.BarcodeDetector; });
  globalThis.BarcodeDetector = class { detect() { throw Error('No disponible'); } };
  const read = createReader();
  assert.equal(await read(picture(link,0,255)),link);
});

test('el QR de otro sitio no sirve para unirse a una campaña', async () => {
  const read = createReader();
  const other = 'https://otro.example.org/estrato-aves/#campana='+id;
  const text = await read(picture(other,0,255));
  assert.equal(text,other);
  assert.equal(campaignId(text),'');
  assert.equal(campaignId(link),id);
  assert.equal(campaignId(id),id);
});
