import test from 'node:test';
import assert from 'node:assert/strict';
import {readTiles,checkPreview,visibleTiles,checkTiles,tileRenderer} from '../teselas.mjs';
import {parsePlan,encodePlan} from '../plan.mjs';

// Small synthetic JPEG headers for schema tests. Browser tests decode complete exports.
function jpeg(w,h) {
  return Buffer.from([255,216,255,192,0,8,8,h>>8,h&255,w>>8,w&255,1,255,218,0,2,1,255,217]).toString('base64');
}
const level=(ancho,alto)=>{
  const datos=[];
  for (let y=0;y<alto;y+=256) for (let x=0;x<ancho;x+=256) datos.push(jpeg(Math.min(ancho-x,256),Math.min(alto-y,256)));
  return {ancho,alto,datos};
};
const pack=(...niveles)=>({version:1,lado:256,niveles});
const raster={bbox:[-78,-1,-77,0],data:'data:image/jpeg;base64,'+jpeg(400,300),fecha:'2025-01-01',fuente:'Ensayo'};
const geo=tiles=>JSON.stringify({type:'FeatureCollection',features:[],estratoRaster:raster,estratoTeselas:tiles});
const area=(x,y,w,h)=>({left:x,top:y,right:x+w,bottom:y+h});

test('el plan de teselas de borde parcial se comparte sin atributos adicionales',async()=>{
  const input=pack(level(800,600),level(1600,1200));
  input.niveles[1].privado='descartar';
  const plan=parsePlan(geo(input));
  assert.equal(plan.tiles.niveles[0].datos.length,12);
  const raw=await encodePlan(plan).text();
  assert.ok(!raw.includes('descartar'));
  assert.deepEqual(parsePlan(raw),plan);
  await assert.rejects(checkTiles(plan.tiles,{naturalWidth:401,naturalHeight:300},true));
  const legacy=parsePlan(geo(undefined));
  assert.equal(legacy.tiles,null);
  assert.ok(!(await encodePlan(legacy).text()).includes('estratoTeselas'));
});

test('rechaza pirámides mal dimensionadas, enlaces y JPEG truncados',()=>{
  const cases=[null,pack(),pack(level(800,600),level(1600,1202)),pack(level(2048,2)),
    {...pack(level(512,512)),version:2},{...pack(level(256,256)),lado:512},
    pack({ancho:512,alto:512,datos:[]})];
  for (const item of [jpeg(255,256),'https://example.com/tile.jpg',jpeg(256,256).slice(0,-4),'x'.repeat(270000)]) {
    const l=level(512,512);l.datos[1]=item;cases.push(pack(l));
  }
  for (const t of cases) assert.throws(()=>readTiles(t,raster),/Teselas/);
  assert.throws(()=>readTiles(pack(level(256,256)),null));
});

test('el visor usa el detalle adecuado y limita la decodificación a la parte visible',()=>{
  const p=pack(level(800,600),level(1600,1200));
  assert.deepEqual(visibleTiles(p,area(0,0,400,300),500,500,1),[]);
  assert.deepEqual(visibleTiles(p,area(510,0,800,600),500,500,1),[]);
  const last=visibleTiles(p,area(-768,-512,800,600),32,88,1);
  assert.equal(last.length,1);assert.equal(last[0].i,11);
  assert.deepEqual([last[0].x,last[0].y,last[0].w,last[0].h],[0,0,32,88]);
  assert.equal(visibleTiles(p,area(0,0,800,600),200,200,2)[0].z,1);
  const wide=pack(level(1024,512),level(2048,1024),level(4096,2048));
  const cells=visibleTiles(wide,area(-1,-1,2050,1025),1200,700,1);
  assert.ok(cells.length>48 && cells[0].z===2);
  const huge=pack(...[1024,2048,4096,8192].map(n=>level(n,n)));
  assert.ok(visibleTiles(huge,area(0,0,8192,8192),8192,8192,2).length<=96);
});

test('al cambiar de campaña se liberan imágenes y se descartan cargas antiguas',async()=>{
  const a=pack(level(800,600)), b=pack(level(800,600));
  const jobs=[],drawn=[],closed=[];
  const ctx={drawImage:img=>drawn.push(img.name)};
  const loader=()=>new Promise(resolve=>jobs.push(resolve));
  const bitmap=name=>({name,close:()=>closed.push(name)});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const r=tileRenderer(()=>{},()=>assert.fail(),loader);
  const paint=p=>r.draw(ctx,p,area(0,0,800,600),100,100,1);
  paint(a);paint(b);jobs.shift()(bitmap('a'));await tick();
  paint(b);jobs.shift()(bitmap('b'));await tick();paint(b);
  assert.deepEqual(drawn,['b']);r.reset();assert.deepEqual(closed,['a','b']);
});

test('comprueba el tamaño de la vista previa antes de decodificar incluso al reabrir',()=>{
  const uri=(w,h)=>'data:image/jpeg;base64,'+jpeg(w,h);
  checkPreview(uri(2048,100));
  assert.throws(()=>checkPreview(uri(2049,100)));
  assert.throws(()=>checkPreview(uri(200,200),pack(level(800,600))));
  assert.throws(()=>checkPreview(uri(32000,32000)));
  assert.throws(()=>checkPreview('https://example.com/abc.jpg'));
  checkPreview(uri(400,300),pack(level(800,600)));
});
