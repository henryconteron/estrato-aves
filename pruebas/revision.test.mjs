import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mergeMap} from '../src/campanas/mapa.mjs';
import {makeGpsPackage,readBackup} from '../archivos.mjs';
import {latestVisible,prepareSurvey,summarize,summaryCSV} from '../institucional.mjs';

const rows=await readBackup(new Blob([await readFile(new URL('../recursos/salida-ficticia.json',import.meta.url))]));
const route='Sendero ficticio';
const plan=rows.filter(r=>r.visit==='V1').map(r=>({code:r.point,route}));
const input=prepareSurvey(plan,latestVisible(rows,[]));
const result=summarize(input,route,'V2','V1');

test('La práctica separa una parada sin detección de un punto sin confirmar',()=>{
  assert.deepEqual([result.present,result.indications,result.paired,result.multiple],[5,2,4,1]);
  assert.equal(result.rows[1].record.kind,'sin_deteccion');
  assert.equal(result.rows[2].status,'Sin confirmar');
  assert.equal(result.rows[2].record,null);
  const codes=s=>s.rows.map(r=>r.review.code);
  assert.deepEqual(codes(result),['repeated','clear','incomplete','multiple','precision','contrast']);
  assert.deepEqual(codes(summarize(input,route,'V1','V2')),codes(result));
  const missing=prepareSurvey(plan,rows.filter(r=>!r.restricted));
  assert.deepEqual(summarize(missing,route,'V2','V1'),result);
});

test('Al actualizar una copia antigua de Drive se recupera el origen del GPS sin duplicar',async()=>{
  const file=await makeGpsPackage(rows,'',{shared:true});
  const receipts=[{digest:'prueba'}];
  let calls=0;
  const pull=()=>{calls++;return file;};
  const migrated=await mergeMap({records:[],hidden:[],digests:['prueba']},receipts,pull);
  const next=await mergeMap(migrated,receipts,pull);
  assert.equal(calls,1);
  assert.equal(next.records.length,12);
  const data=prepareSurvey(plan,latestVisible([],next.records,next.hidden));
  assert.deepEqual(summarize(data,route,'V2','V1').rows.map(r=>r.review),result.rows.map(r=>r.review));
});

test('El CSV de R1 solo agrega puntos y omite los datos de las fichas',()=>{
  const csv=summaryCSV(result);
  assert.doesNotMatch(csv,/P0\d|Sendero|SIMULACIÓN|77\.65|2026|reservad/i);
  assert.match(csv,/R1 revisar evidencia;4/);
  assert.match(csv,/R1 valorar otra visita;1/);
  assert.match(csv,/R1 sin acción adicional;1/);
});

test('R1 exige fotos, GPS, intervalo y descripciones concordantes',()=>{
  const {record,pair}=result.rows[0];
  const rule=changes=>summarize(prepareSurvey([],[pair,{...record,...changes}]),route,'V2','V1').rows[0].review;
  for(const change of [{coordSource:'manual'},{coordSource:undefined},{accuracy:null},{lon:NaN}]) assert.equal(rule(change).code,'location');
  assert.equal(rule({accuracy:15.01}).code,'precision');
  const limit=Date.parse(pair.observedAt)+7*86400000;
  assert.equal(rule({accuracy:15,observedAt:new Date(limit).toISOString()}).action,'revisit');
  assert.equal(rule({observedAt:new Date(limit-1).toISOString()}).code,'interval');
  assert.equal(rule({observedAt:'2026-10-22T13:00:00'}).code,'interval');
  assert.equal(rule({photos:[]}).code,'photo');
  for(const change of [{landCover:'mosaico'},{landCover:'otra'},{disturbance:'ne'},{landCover:'pastizal'},
      {habitatChange:'ne'},{habitatChange:''},{disturbance:'no'}]) assert.equal(rule(change).action,'check');
});
