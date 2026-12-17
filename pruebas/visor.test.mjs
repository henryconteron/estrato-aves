import test from 'node:test';
import assert from 'node:assert/strict';
import {latestVisible,prepareSurvey,visitNames,summarize,summaryCSV} from '../institucional.mjs';

const stops=['P1','P2','P3'].map(code=>({route:'A',code}));
const row=(uid, props={})=>({uid,kind:'habitat',revision:1,route:'A',point:'P1',visit:'V1',photos:[new Blob(['x'])],
  disturbance:'no',landCover:'bosque',...props});
const summary=rows=>summarize(prepareSurvey(stops,rows),'A','V1','V2');

test('El retiro de Drive impide mostrar una copia antigua o simultánea, y admite una revisión posterior',()=>{
  for (const revision of [1,2]) assert.deepEqual(latestVisible([row(1)],[row(1)],[{uid:1,revision}]),[]);
  assert.equal(latestVisible([row(1,{revision:3})],[],[{uid:1,revision:2}]).length,1);
});
test('Reserva y sensibilidad prevalecen sin recuperar revisiones públicas anteriores',()=>{
  for(const props of [{archived:true},{name:'Águila andina'},{scientific:'Spizaetus isidori'},{siteType:'nido'},
    {threat:'conflicto'},{restricted:true},{generalized:true},{hidden:true},{coordenada_generalizada:true}]) {
    const sensitive=row('a',props);
    assert.deepEqual(latestVisible([sensitive],[row('a')]),[]);
    assert.deepEqual(latestVisible([row('a')],[sensitive]),[]);
    assert.deepEqual(latestVisible([row('a')],[{...sensitive,revision:2}]),[]);
  }
});
test('La edición reemplaza la versión anterior una única vez',()=>{
  const edited=row('a',{revision:3,point:'P2'});
  const visible=latestVisible([row('a')],[edited,row('a')]);
  assert.deepEqual(visible,[edited]);
  assert.equal(summary(visible).rows[1].record,edited);
});
test('Múltiples fichas en una parada se cuentan como un punto y no se elige la foto principal',()=>{
  const s=summary([row(1),row(2),row(3,{visit:'V2'})]);
  assert.equal(s.present,1); assert.equal(s.photos,0); assert.equal(s.multiple,1); assert.equal(s.paired,0);
  assert.equal(s.rows[0].record,null);
  assert.equal(s.rows[1].status,'Sin confirmar');
});
test('Cruce por códigos exactos, sin unir otras rutas ni visitas',()=>{
  const d=prepareSurvey([...stops,{route:'B',code:'P1'},{code:'X'}],
    [row(1,{point:' P1 '}),row(2,{route:'B'}),row(3,{visit:'V2'}),row(4,{visit:'v1'}),
     row(5,{point:'p1'}),row(6,{visit:''}),row(7,{point:' '})]);
  const s=summarize(d,'A','V1','V2');
  assert.equal(s.outside,1);assert.equal(s.present,1);assert.equal(s.paired,1);
  assert.equal(s.rows[0].pair.uid,3); assert.equal(d.uncoded,2);assert.equal(d.unassigned,1);
  assert.equal(summarize(d,'B','V1','V2').paired,0);
  assert(visitNames(d,'A').includes('v1'));
});
test('Sin plan solo se comparan códigos observados. Una visita no se compara consigo misma',()=>{
  const d=prepareSurvey([], [row(1),row(2,{visit:'V2',point:'P2'})]);
  const s=summarize(d,'A','V1','V2');
  assert(!s.planned);assert.equal(s.rows.length,2);assert.equal(s.present,1);
  assert.equal(summarize(d,'A','V1','V1').paired,0);
  assert(summaryCSV(s).includes('Sin plan'));
});
test('Una cobertura dudosa se revisa antes de sugerir revisar un indicio',()=>{
  const s=summary([row(1,{disturbance:'si',landCover:'ne'}),row(2,{point:'P2',disturbance:'si'}),row(3,{point:'P3',photos:[]})]);
  assert.equal(s.indications,1);
  assert.deepEqual(s.rows.map(r=>r.status),['Revisar evidencia','Revisar indicio','Revisar foto']);
});
test('El resumen no incorpora texto de las fichas, identificadores o estadísticas de validación externa',()=>{
  const csv=summaryCSV(summarize(prepareSurvey([], [row(1,{route:'=1+1',point:'SITIO',observer:'PERSONA',lat:-0.772,notes:'NOTA'})]),'=1+1','V1','V2'));
  assert(!/SITIO|PERSONA|NOTA|0\.772|=1|QGIS|acuerdo/i.test(csv));
  assert(csv.startsWith('\uFEFF'));
});

test('Las aves adicionales no sustituyen a la ficha principal y la parada sin detección sí cuenta',()=>{
  const s=summary([row(1),row(2,{kind:'ave'}),row(3,{kind:'ave'}),row(4,{kind:'ave',point:'P2'}),
    row(5,{kind:'sin_deteccion',point:'P3'})]);
  assert.equal(s.present,2);assert.equal(s.multiple,0);
  assert.equal(s.rows[0].group.length,1);assert.equal(s.rows[1].status,'Sin confirmar');
});
test('Sin fichas visibles los puntos del plan quedan sin confirmar',()=>{
  const s=summary([]);
  assert.equal(s.rows.length,3);assert.equal(s.present,0);
  assert(s.rows.every(row=>row.status==='Sin confirmar'));
});
test('Una revisión reciente vence a una versión archivada o reservada obsoleta',()=>{
  for(const props of [{archived:true},{restricted:true}]) {
    const shared=row(1,{revision:3});
    assert.deepEqual(latestVisible([row(1,props)],[shared]),[shared]);
    assert.deepEqual(latestVisible([], [shared], [{uid:1,revision:3}]),[]);
  }
});
