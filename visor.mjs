import {HABITAT,KINDS} from './cuaderno.mjs';
import {latestVisible,prepareSurvey,visitNames,summarize,summaryCSV} from './institucional.mjs';

function make(tag,text,cls) {
  const el = document.createElement(tag);
  if (text) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}
function choices(select,names,fallback) {
  const before=select.value;
  select.replaceChildren(...names.map(s=>new Option(s,s)));
  select.value=names.includes(before)?before:fallback;
}
export function mountSurvey(locate) {
  const $=id=>document.getElementById('survey-'+id);
  const panel=$('panel'), route=$('route'), visit=$('visit'), other=$('other');
  let sources, stops=[], data, result, selected='', urls=[];
  function release() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls=[];
    $('review').replaceChildren();
  }
  function compareCell(name,items) {
    const cell=make('div');
    cell.append(make('strong',name));
    if (items.length!==1) {
      cell.append(make('p',items.length?items.length+' fichas · coteja el control':'Sin ficha visible','hint'));
      return cell;
    }
    const r=items[0];
    cell.append(make('p',KINDS[r.kind],'hint'));
    const photo=r.photos?.[0];
    if (photo) {
      const img=make('img');
      img.alt='Primera foto de '+name;
      img.onerror=()=>img.replaceWith(make('p','Foto ilegible','hint'));
      img.src=URL.createObjectURL(photo);
      urls.push(img.src);
      cell.append(img);
    } else cell.append(make('p','Sin foto disponible','hint'));
    cell.append(make('p',HABITAT.landCover[1][r.landCover] || 'Cobertura sin registrar'),
      make('p',HABITAT.disturbance[1][r.disturbance] || 'Indicios sin registrar','hint'),
      make('p',r.minutes? r.minutes+' min registrados':'Duración sin registrar','hint'));
    const button=make('button','Ver en mapa','btn subtle');
    button.type='button';
    button.onclick=()=>locate(r.uid);
    cell.append(button);
    return cell;
  }
  function showRow(row) {
    release();
    selected=row.code;
    for (const b of $('list').children) b.setAttribute('aria-pressed',String(b.dataset.code===selected));
    const pair=make('div','','survey-pair');
    pair.append(compareCell(visit.value,row.group),compareCell(other.value,row.comparison));
    $('review').append(make('h3',row.code+' · '+row.status),make('p',row.reason),pair,
      make('p','Comparación visual de la primera foto de cada ficha única. Valida el encuadre y la ubicación antes de interpretar cambios.','hint'));
  }
  function render() {
    release();
    $('list').replaceChildren();
    $('stats').replaceChildren();
    result=null;
    const ready=Boolean(route.value);
    $('filters').hidden=$('body').hidden=!ready;
    $('empty').hidden=ready;
    $('exceptions').textContent=[
      data.uncoded ? 'Fichas sin recorrido, punto o visita en el cuaderno y la copia recibida: '+data.uncoded+'.' : '',
      data.unassigned ? 'Puntos del plan sin recorrido: '+data.unassigned+'.' : ''
    ].filter(Boolean).join(' ');
    if (!ready) return;
    result=summarize(data,route.value,visit.value,other.value);
    const n=result.rows.length;
    const metrics=[
      [result.planned?result.present+' / '+n:String(result.present),result.planned?'Puntos con ficha del plan':'Puntos con ficha'],
      [String(result.indications),'Puntos con indicios'],
      [String(result.paired),'Pares con foto']
    ];
    for (const [value,label] of metrics) {
      const cell=make('div');
      cell.append(make('strong',value),make('span',label));
      $('stats').append(cell);
    }
    const issues = result.planned ? [(n-result.present)+' sin confirmar en '+visit.value] :
      ['Sin plan para esta ruta. Solo se comparan códigos observados'];
    if (result.outside) issues.push(result.outside+(result.outside===1?' ficha':' fichas')+' fuera del plan');
    if (result.multiple) issues.push(result.multiple+(result.multiple===1?' punto':' puntos')+' con varias fichas');
    issues.push(result.photos+' con ficha única y foto');
    $('scope').textContent=issues.join(' · ');
    $('download').disabled=!n;
    const rows=result.rows.filter(r=>!$('only').checked || r.status!=='Cotejar');
    $('list').hidden=!rows.length;
    $('none').hidden=Boolean(rows.length);
    for (const row of rows) {
      const b=make('button');
      b.type='button';
      b.dataset.code=row.code;
      b.append(make('strong',row.code),make('span',row.status));
      b.onclick=()=>showRow(row);
      $('list').append(b);
    }
    if (rows.length) {
      showRow(rows.find(r=>r.code===selected) || rows.find(r=>r.status==='Revisar indicio') || rows[0]);
      const current=$('list').querySelector('[aria-pressed=true]');
      const top=current.getBoundingClientRect().top-$('list').getBoundingClientRect().top;
      if (top<0 || top+current.offsetHeight>$('list').clientHeight) $('list').scrollTop+=top;
    }
  }
  function setVisits() {
    const names=visitNames(data,route.value);
    const actual=[...(data.visits.get(route.value)?.keys() || [])];
    choices(visit,names,actual.includes('V2')?'V2':actual[0] || 'V1');
    const alternatives=names.filter(n=>n!==visit.value);
    choices(other,alternatives,alternatives.find(n=>actual.includes(n)) || alternatives[0]);
    render();
  }
  function refresh() {
    if (!panel.open || !sources) return;
    const {local,shared,cache}=sources;
    data=prepareSurvey(stops,latestVisible(local,shared,cache?.hidden));
    const date=Date.parse(cache?.syncedAt);
    $('stamp').textContent='Provisional · '+(Number.isFinite(date)?
      'Última lectura de Drive '+new Date(date).toLocaleString('es-EC',{dateStyle:'short',timeStyle:'short',hour12:false}):'Sin lectura previa de Drive');
    choices(route,data.routes,data.routes[0] || '');
    setVisits();
  }
  panel.ontoggle=()=>{
    if (panel.open) refresh();
    else { release(); $('list').replaceChildren(); data=result=null; }
  };
  route.onchange=()=>{ selected=''; visit.replaceChildren(); other.replaceChildren(); setVisits(); };
  visit.onchange=setVisits;
  other.onchange=$('only').onchange=render;
  $('download').onclick=()=>{
    if (!result) return;
    const url=URL.createObjectURL(new Blob([summaryCSV(result)],{type:'text/csv;charset=utf-8'}));
    const a=make('a');
    a.href=url;
    a.download='resumen-privado-provisional.csv';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  };
  return {
    plan(points) { stops=points; refresh(); },
    update(local,shared,cache) { sources={local,shared,cache}; refresh(); }
  };
}
