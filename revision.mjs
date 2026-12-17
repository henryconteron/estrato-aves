import {distance} from './calculos.mjs';

// R1 is a post-visit screen for this pilot, not an ecological diagnosis.
// Do not disclose why a record is invisible, even if this client owns it.
export const actions = {
  check:'Revisar evidencia', revisit:'Valorar otra visita', routine:'Sin acción adicional'
};

export function reviewPair(row) {
  const metrics=[];
  const result=(action,code,reason)=>({action,code,reason,metrics});
  const check=(code,reason)=>result('check',code,reason);
  if ([row.group,row.comparison].some(g=>g.length>1)) {
    return check('multiple','Hay varias fichas en una visita. Identifica la principal con el control de campo.');
  }
  if (!row.record || !row.pair) return check('incomplete','Falta una ficha visible. Verifica el control y la última copia del equipo. La visita queda sin confirmar.');
  const a=row.record,b=row.pair;
  if ([a,b].some(r=>![r.lon,r.lat,r.accuracy].every(Number.isFinite) || r.accuracy<0 || r.coordSource!=='gps')) {
    return check('location','Falta una posición con precisión conocida. Coteja el punto en QGIS.');
  }
  const d=distance([a.lon,a.lat],[b.lon,b.lat]);
  const time=r=>/(Z|[+-]\d\d:\d\d)$/i.test(r.observedAt)?Date.parse(r.observedAt):NaN;
  const days=Math.abs(time(a)-time(b))/86400000;
  const n=x=>x>15 && x<15.05?'>15':x.toLocaleString('es-EC',{maximumFractionDigits:1});
  metrics.push(n(d)+' m entre posiciones','precisión indicada de '+n(a.accuracy)+' y '+n(b.accuracy)+' m');
  if (Number.isFinite(days)) metrics.push(Math.floor(days)+' días completos');
  if (d>15 || Math.max(a.accuracy,b.accuracy)>15) return check('precision','La separación o la imprecisión supera 15 m. Confirma si observaste el mismo punto.');
  if (!Number.isFinite(days) || days<7) return check('interval','Comprueba las fechas y su zona horaria. El piloto requiere al menos siete días completos entre visitas.');
  if ([a,b].some(r=>!r.photos?.length)) return check('photo','Falta una foto. Comprueba si estaba prevista o si se omitió por seguridad o privacidad.');
  if ([a,b].some(r=>!r.landCover || ['ne','mosaico','otra'].includes(r.landCover) || !['si','no'].includes(r.disturbance)))
    return check('unknown','Hay datos de cobertura o perturbación indeterminados. Revisa la visibilidad y las notas.');
  const [first,last]=Date.parse(a.observedAt)<Date.parse(b.observedAt)?[a,b]:[b,a];
  if (first.habitatChange!=='inicial' || last.habitatChange!=='estable' || a.landCover!==b.landCover || a.disturbance!==b.disturbance)
    return check('contrast','Las descripciones difieren o el cambio requiere cotejo. Comprueba el encuadre y las notas antes de interpretar el indicio.');
  if (a.disturbance==='si') return result('revisit','repeated','Las dos fichas consignan indicios. Verifica si se trata del mismo indicio antes de proponer otra salida.');
  return result('routine','clear','Las dos fichas coinciden sin indicios visibles de perturbación. Esto no indica ausencia de aves.');
}
