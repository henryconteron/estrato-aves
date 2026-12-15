import assert from 'node:assert/strict';
import test from 'node:test';
import {parsePlan} from '../plan.mjs';

const point = (punto, coordinates = [-77.6,-0.65,770]) =>
  ({type:'Feature', properties:{punto, privado:'atributo omitido'},geometry:{type:'Point',coordinates}});
const line = {type:'Feature', properties:{ruta:'A'},geometry:{type:'MultiLineString',coordinates:[
  [[-77.6,-0.65],[-77.62,-0.66]], [[-77.62,-0.66],[-77.63,-0.66]],
]}};
const load = (features, more = {}) => parsePlan(JSON.stringify({type:'FeatureCollection',features,...more}));

test('admite puntos 3D y líneas de QGIS sin conservar atributos ajenos al plan', () => {
  const plan = load([point('P01'),line],{crs:{properties:{name:'urn:ogc:def:crs:OGC:1.3:CRS84'}}});
  assert.equal(plan.lines.length,2);
  assert.deepEqual(plan.stops,[{lon:-77.6,lat:-0.65,code:'P01',route:'A'}]);
  assert(!JSON.stringify(plan).includes('privado'));
  assert.equal(load([point(0)]).stops[0].code,'0');
});

test('rechaza planes vacíos, ambiguos, excesivos o en otro sistema', () => {
  for (const features of [[],[point('x'),point('x')],[point('x',[0,91])],[point('x',[null,0])],
    [point('x'.repeat(41))],[{...line,geometry:null}], Array.from({length:501},(_,i)=>point(i))]) {
    assert.throws(()=>load(features));
  }
  assert.throws(()=>load([line],{crs:{properties:{name:'EPSG:3857'}}}));
  assert.throws(()=>parsePlan('{'));
});

test('no admite enlaces a imágenes remotas ni extensiones, fechas o créditos inválidos', () => {
  const raster = {bbox:[-78,-1,-77,0],fecha:'2025-04-01',fuente:'Prueba',data:'data:image/jpeg;base64,/9j/AA=='};
  assert.deepEqual(load([],{estratoRaster:raster}).image,raster);
  for (const change of [{bbox:[0,0,0,0]},{data:'https://example.org/tile.jpg'},{fecha:'2025-02-29'},{fuente:''}]) {
    assert.throws(()=>load([],{estratoRaster:{...raster,...change}}));
  }
});
