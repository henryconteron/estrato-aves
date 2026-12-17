import {reviewPair} from './revision.mjs';
import {sensitiveReason} from './cuaderno.mjs';

const clean = text => typeof text === 'string' ? text.trim() : '';
const ordered = values => [...new Set(values.filter(Boolean))].sort((a,b) => a.localeCompare(b,'es',{numeric:true}));
const privateRow = r => r.archived || r.hidden || r.restricted || r.generalized ||
  r.coordenada_generalizada || r.reservado || sensitiveReason(r);

// A withdrawal or a sensitive revision wins a tie. Never fall back to an older
// public revision after filtering. The owner's private originals stay in Mis fichas.
export function latestVisible(local, shared, hidden = []) {
  const latest = new Map();
  for (const group of [shared, local, hidden]) {
    for (const r of group) {
      const previous = latest.get(r.uid);
      if (previous && (previous.revision > r.revision ||
          (previous.revision === r.revision && privateRow(previous)))) continue;
      latest.set(r.uid,group === hidden ? {...r,hidden:true} : r);
    }
  }
  return [...latest.values()].filter(r => !privateRow(r));
}

export function prepareSurvey(stops, records) {
  const plans = new Map(), visits = new Map();
  let unassigned = 0, uncoded = 0;
  for (const s of stops) {
    const route = clean(s.route), code = clean(s.code);
    if (!route || !code) { unassigned++; continue; }
    if (!plans.has(route)) plans.set(route, new Set());
    plans.get(route).add(code);
  }
  // Additional bird sightings are not primary habitat / no-detection forms.
  for (const r of records) {
    if (r.kind !== 'habitat' && r.kind !== 'sin_deteccion') continue;
    const route = clean(r.route), visit = clean(r.visit), point = clean(r.point);
    if (!route || !visit || !point) { uncoded++; continue; }
    if (!visits.has(route)) visits.set(route,new Map());
    const byVisit = visits.get(route);
    if (!byVisit.has(visit)) byVisit.set(visit,new Map());
    const points = byVisit.get(visit);
    if (!points.has(point)) points.set(point,[]);
    points.get(point).push(r);
  }
  return {plans,visits,unassigned,uncoded,routes:ordered([...plans.keys(),...visits.keys()])};
}

// QGIS plans contain sites but no visit schedule. The user chooses a visit
// explicitly. Without a plan we only compare observed codes, never infer coverage.
export function visitNames(data,route) {
  return ordered(['V1','V2',...(data.visits.get(route)?.keys() || [])]);
}
export function summarize(data,route,visit,other) {
  const visits = data.visits.get(route);
  const points = visits?.get(visit) || new Map();
  const prior = other && visit !== other ? visits?.get(other) : null;
  const plan = data.plans.get(route);
  const codes = ordered(plan ? [...plan] : [...points.keys(),...(prior?.keys() || [])]);
  const rows = codes.map(code => {
    const group = points.get(code) || [], comparison = prior?.get(code) || [];
    const record = group.length === 1 ? group[0] : null;
    const pair = comparison.length === 1 ? comparison[0] : null;
    let status = 'Cotejar', reason = 'Comprobar la ficha en QGIS';
    if (!group.length) {
      status = 'Sin confirmar'; reason = 'Sin ficha visible para esta visita';
    } else if (!record) {
      status = 'Varias fichas'; reason = 'Identificar la principal en el control';
    } else if (!record.landCover || ['ne','mosaico','otra'].includes(record.landCover) ||
               !record.disturbance || record.disturbance === 'ne') {
      status = 'Revisar evidencia'; reason = 'Cobertura o perturbación sin resolver';
    } else if (record.disturbance === 'si' || record.habitatChange === 'cambio') {
      status = 'Revisar indicio'; reason = 'Cotejar el indicio con la otra visita';
    } else if (!record.photos?.length) {
      status = 'Revisar foto'; reason = 'Consultar si se había previsto una foto';
    }
    const row={code,group,comparison,record,pair,status,reason};
    return {...row,review:reviewPair(row)};
  });
  const count = fn => rows.filter(fn).length;
  return {
    rows, planned:Boolean(plan), present:count(r=>r.group.length),
    multiple:count(r=>r.group.length>1), photos:count(r=>r.record?.photos?.length),
    paired:count(r=>r.record?.photos?.length && r.pair?.photos?.length),
    indications:count(r=>r.status==='Revisar indicio'),
    outside:plan ? [...points].reduce((n,[code,list])=>n+(plan.has(code)?0:list.length),0) : 0
  };
}

// Allowlist numeric totals only. No campaign, route, codes, GPS, dates, text or media.
export function summaryCSV(s) {
  const values = [
    ['Resumen privado provisional','Cantidad'],
    ['Puntos del plan en el recorrido',s.planned?s.rows.length:'Sin plan'],
    ['Puntos con ficha visible en la visita',s.present],
    ['Puntos previstos sin confirmar',s.planned?s.rows.length-s.present:'Sin plan'],
    ['Puntos con varias fichas',s.multiple],
    ['Puntos con ficha única y foto',s.photos],
    ['Puntos con indicio a revisar',s.indications],
    ['Puntos con ficha única y foto en ambas visitas',s.paired],
    ['R1 revisar evidencia',s.rows.filter(r=>r.review.action==='check').length],
    ['R1 valorar otra visita',s.rows.filter(r=>r.review.action==='revisit').length],
    ['R1 sin acción adicional',s.rows.filter(r=>r.review.action==='routine').length],
    ['Fichas fuera del plan en la visita',s.planned?s.outside:'Sin plan']
  ];
  return '\uFEFF'+values.map(row=>row.join(';')).join('\r\n')+'\r\n';
}
