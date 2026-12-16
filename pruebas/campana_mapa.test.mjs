import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parsePlan,encodePlan} from '../plan.mjs';
import {length,distance,area,sample,stats} from '../calculos.mjs';
import {mergeMap} from '../src/campanas/mapa.mjs';
import {makeGpsPackage,readBackup} from '../archivos.mjs';
import {DriveConnection} from '../src/campanas/drive.mjs';

const grid={name:'Altura',unit:'m',bbox:[-2,-2,0,0],width:2,height:2,values:[0,null,10,-2],fuente:'Ensayo',fecha:'2025-10-10'};
const gridPlan=g=>parsePlan(JSON.stringify({type:'FeatureCollection',features:[],estratoGrid:g}));
test('muestreo de norte a sur, borde, cero, sin datos, desnivel y escala',()=>{
  const {grid:g}=gridPlan(grid);
  assert.equal(sample(g,[-2,0]),0);
  assert.equal(sample(g,[0,-2]),-2);
  assert.equal(sample(g,[-.1,-.5]),null);
  assert.equal(sample(g,[-2.1,-1]),null);
  assert.deepEqual(stats(g,[[-2,-2],[0,-2],[-2,0]]),{n:3,min:-2,max:10,mean:8/3,delta:-10});
  assert.equal(stats(g,[[1,1],[0,-2]]).delta,null);
  assert.equal(stats(g,[[1,1]]),null);
});
test('validar dimensiones, descartar metadatos y conservar unidades',async()=>{
  for (const data of [{width:193},{width:0},{height:1},{values:[null,null,null,null]},
    {values:[1,2,'3',4]},{bbox:[1,0,0,1]},{fecha:'2025-02-29'},{name:'\u0000'},{unit:''}]) {
    assert.throws(()=>gridPlan({...grid,...data}));
  }
  const plan=gridPlan({...grid,privado:'descartar'});
  const json=await encodePlan(plan).text();
  assert(!json.includes('descartar'));
  assert.deepEqual(parsePlan(json).grid,grid);
});
test('línea y superficie en el ecuador y cruce de 180°',()=>{
  assert(Math.abs(distance([0,0],[0,1])-111195)<1);
  assert(Math.abs(length([[0,0],[0,1],[0,0]])-222390)<1);
  assert(Math.abs(area([[0,0],[.001,0],[.001,.001],[0,.001]])-12364.35)<0.1);
  assert(Math.abs(distance([179.99,0],[-179.99,0])-2223.9)<0.1);
});
test('actualizar el visor, ocultar retiros y reservas y reutilizar adjuntos',async()=>{
  const xs=await readBackup(new Blob([await readFile('recursos/salida-ficticia.json')]));
  const a={...xs[0],kind:'habitat',name:'',scientific:'',route:'Ejemplo',notes:'Bosque',restricted:false,archived:false,
    revision:1,point:'A01',visit:'V1',siteType:undefined,breeding:undefined,marked:undefined,threat:undefined};
  const b={...a,uid:xs[1].uid,point:'A02'};
  const make=rows=>makeGpsPackage(rows,'',{shared:true});
  const files=[await make([a,b]),await make([{...a,notes:'Editada',revision:2}]),
    await make([{...b,restricted:true,revision:2},{...a,archived:true,revision:3}])];
  const receipts=files.map((_,i)=>({digest:String(i)}));
  let calls=0;
  const pull=({digest})=>{ calls++;return files[+digest]; };
  const original=await mergeMap(null,receipts.slice(0,2).reverse(),pull);
  assert.equal(original.records.length,2);
  assert.equal(original.records.find(x=>x.uid===a.uid).notes,'Editada');
  await mergeMap(original,receipts.slice(0,2),pull);
  assert.equal(calls,2);
  const after=await mergeMap(original,receipts,pull);
  assert.equal(after.records.length,0);
  assert.equal(after.hidden.length,2);
  assert(!JSON.stringify(after.hidden).includes('Bosque'));
  assert.equal(calls,3);
  await assert.rejects(mergeMap(null,receipts.slice(0,1),()=>makeGpsPackage([a],'')));
});
test('solo la cuenta de la carpeta puede publicar y se rechaza un mapa alterado por un invitado',async()=>{
  const d=new DriveConnection('test',3600);
  d.account='12345678900';
  const folder={owner:false,id:'123456789012',account:d.account,ownerId:'12345678901'};
  d.open=async()=>folder;
  await assert.rejects(d.publishMap(folder,new Blob(['123']),()=>true),/propietaria/);
  const mock={name:'estrato-mapa.geojson',id:'L12345678901',owners:[{permissionId:folder.ownerId}],
    lastModifyingUser:{permissionId:d.account},parents:[folder.id],appProperties:{estratoMapa:'v1'},sha256Checksum:'a'.repeat(64),size:'123'};
  d.data=async()=>({files:[mock]});
  await assert.rejects(d.campaignMap(folder),/verificar/);
  mock.lastModifyingUser.permissionId=folder.ownerId;
  assert.equal((await d.campaignMap(folder)).id,mock.id);
  mock.parents=['Ajena'];
  await assert.rejects(d.campaignMap(folder),/verificar/);
});
