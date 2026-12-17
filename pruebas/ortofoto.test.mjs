import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readOrtho,checkPNG,validateOrtho} from '../ortofoto.mjs';
import {visibleTiles} from '../teselas.mjs';
import {encodePlan} from '../plan.mjs';

const level=(ancho,alto)=>({ancho,alto,bytes:Array(Math.ceil(ancho/256)*Math.ceil(alto/256)).fill(64)});
const base={version:1,lado:256,fecha:'2011-04-11',fuente:'Ensayo',bbox:[-78,-1,-77,0],niveles:[level(300,301),level(600,601)]};
function file(change={},delta=0){
  const info={...base,...change};
  const header=Buffer.from(JSON.stringify(info));
  const size=Buffer.alloc(4);size.writeUInt32LE(header.length);
  const count=info.niveles.flatMap(l=>l.bytes).reduce((a,b)=>a+b,0);
  return new Blob(['EAVES01\n',size,header,new Uint8Array(count+delta)]);
}
test('lee por rangos y conserva bordes de dimensiones impares',async()=>{
  const im=await readOrtho(file());
  assert.equal(im.count,13);
  assert.equal(im.niveles[1].offsets.at(-1),file().size);
  const cells=visibleTiles(im,{left:0,top:0,right:100,bottom:100},400,400,1);
  assert.equal(cells.length,4);assert.equal(cells[0].z,0);
  const zoom=visibleTiles(im,{left:-512,top:-512,right:88,bottom:89},88,89,1);
  assert.equal(zoom.length,1);assert.equal(zoom[0].i,8);
  assert.equal(zoom[0].w,88);
});
test('rechaza cabeceras, fechas, índices y tamaños incoherentes',async()=>{
  for(const change of [{version:2},{lado:512},{fecha:'2011-02-29'},{fuente:''},{bbox:[0,0,-1,1]},
    {niveles:[]},{niveles:[level(300,300),level(601,599)]},{niveles:[level(513,1)]},
    {niveles:[{ancho:256,alto:256,bytes:[]}]},{niveles:[{ancho:1,alto:1,bytes:[512*1024+1]}]}]){
    await assert.rejects(readOrtho(file(change)));
  }
  for(const blob of [file({},-1),file({},1),new Blob(['data']),new Blob(['EAVES01\nxxxx'])])await assert.rejects(readOrtho(blob));
});
test('controla la cabecera PNG y la cancelación antes de decodificar',async()=>{
  const a=await readOrtho(file());
  await assert.rejects(validateOrtho(a,()=>{},{aborted:true}),{name:'AbortError'});
  await assert.rejects(validateOrtho(a,()=>{},{aborted:false}),/inválido/);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmOQ4xf5DwAB0QFBJpUgNwAAAABJRU5ErkJggg==','base64');
  checkPNG(png,1,1);
  const broken=Buffer.from(png);
  broken[45]^=1;
  assert.throws(()=>checkPNG(broken,1,1));
  assert.throws(()=>checkPNG(png,256,256));
  assert.throws(()=>checkPNG(png.subarray(0,-4),1,1));
});
test('la ortofoto local no se adjunta al plan del equipo',async()=>{
  const encoded=await encodePlan({stops:[],lines:[],ortho:await readOrtho(file())}).text();
  assert.deepEqual(JSON.parse(encoded),{type:'FeatureCollection',features:[]});
});
