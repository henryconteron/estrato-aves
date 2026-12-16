// Geometría esférica para medidas de referencia a escala de campo.
const R = 6371008.8, rad = Math.PI/180;
export function distance(a,b) {
  const h = Math.sin((b[1]-a[1])*rad/2)**2 + Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((b[0]-a[0])*rad/2)**2;
  return 2*R*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function length(points) {
  let sum = 0;
  for (let i=1;i<points.length;i++) sum += distance(points[i-1],points[i]);
  return sum;
}
export function area(points) {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i=0;i<points.length;i++) {
    const [x,y] = points[i], [u,v] = points[(i+1)%points.length];
    sum += ((u-x+540)%360-180)*rad*(Math.sin(y*rad)+Math.sin(v*rad));
  }
  return Math.abs(sum)*R*R/2;
}
export function sample(g,[lon,lat]) {
  if (!g) return null;
  const [w,s,e,n] = g.bbox;
  if (lon<w || lon>e || lat<s || lat>n) return null;
  const x = Math.min(g.width-1,Math.floor((lon-w)*g.width/(e-w)));
  const y = Math.min(g.height-1,Math.floor((n-lat)*g.height/(n-s)));
  return g.values[y*g.width+x];
}
export function stats(g,points) {
  const a = points.map(pt => sample(g,pt)), b = a.filter(Number.isFinite);
  const delta = Number.isFinite(a[0]) && Number.isFinite(a.at(-1)) ? a.at(-1)-a[0] : null;
  return b.length ? {n:b.length, min:Math.min(...b), max:Math.max(...b), mean:b.reduce((x,y)=>x+y,0)/b.length, delta} : null;
}
const fmt = n => n.toLocaleString('es-EC',{maximumFractionDigits:2});
const metres = n => n>=1000 ? fmt(n/1000)+' km' : fmt(n)+' m';

export function instrument({redraw,centerPoint,recenter}) {
  const $ = id => document.getElementById(id);
  const box = $('measure'), out = $('measure-output'), select = $('measure-route');
  let points = [], layer;
  function show() {
    const g = layer?.grid, pos = centerPoint();
    const message = [pos[1].toFixed(5)+', '+pos[0].toFixed(5)];
    if (g) {
      const v = sample(g,pos);
      message.push(g.name+' · '+(v == null ? 'Sin dato aquí' : fmt(v)+' '+g.unit));
    }
    $('measure-position').textContent = message.join('   /   ');
    $('measure-undo').disabled = $('measure-clear').disabled = points.length===0;
    $('measure-add').disabled = points.length>=500;
    const info = [];
    if (points.length) info.push(points.length+' vértices');
    if (points.length>1) info.push('Longitud '+metres(length(points)));
    if (points.length>2) {
      const m = area(points);
      info.push('Área al cerrar '+(m<10000 ? fmt(m)+' m²' : fmt(m/10000)+' ha'));
    }
    const data = g && stats(g,points);
    if (data) {
      info.push('En '+data.n+'/'+points.length+' vértices · mín. '+fmt(data.min)+' · media '+fmt(data.mean)+' · máx. '+fmt(data.max)+' '+g.unit);
      if (points.length>1 && data.delta!=null) info.push('Final − inicio '+fmt(data.delta)+' '+g.unit);
    }
    out.textContent = info.join('   /   ') || 'Mueve el mapa y añade el primer vértice en la cruz.';
  }
  function change() { show(); redraw(); }
  box.ontoggle=()=>{ $('map-cross').hidden=!box.open; change(); };
  $('measure-add').onclick=()=>{ points.push(centerPoint());change(); };
  $('measure-undo').onclick=()=>{ points.pop();change(); };
  $('measure-clear').onclick=()=>{ points=[];change(); };
  select.onchange=()=>{
    const line=layer?.lines[Number(select.value)];
    if (select.value && line) {
      points=line.pairs.slice();
      recenter(points);
      change();
    }
    select.value='';
  };
  return {
    set(plan) {
      layer=plan;
      points=[];
      select.replaceChildren(new Option('Medir un recorrido del plan',''));
      plan?.lines.forEach((l,i)=>select.append(new Option((l.route || 'Tramo '+(i+1))+' · '+metres(length(l.pairs)),String(i))));
      select.hidden=!plan?.lines.length;
      const g=plan?.grid;
      $('measure-source').textContent=g ? g.name+' ('+g.unit+') · '+g.width+' × '+g.height+' · '+g.fuente+' · '+g.fecha :
        'Para consultar valores, exporta una banda numérica desde QGIS.';
      change();
    },
    paint(ctx,project) {
      if (!box.open) return;
      show();
      if (!points.length) return;
      ctx.save();ctx.beginPath();
      points.forEach(([x,y],i)=> {const [a,b]=project(x,y);if (!i) ctx.moveTo(a,b);else ctx.lineTo(a,b);});
      ctx.fillStyle='#66ffff2a';ctx.fill();ctx.strokeStyle='#004447';ctx.lineWidth=5;ctx.stroke();
      ctx.strokeStyle='#8cffff';ctx.lineWidth=2.5;ctx.stroke();
      if (points.length>=3) {
        ctx.beginPath();ctx.moveTo(...project(...points.at(-1)));ctx.lineTo(...project(...points[0]));
        ctx.setLineDash([4,5]);ctx.stroke();
      }
      ctx.fillStyle='#8cffff';
      for (const pt of points.length>500?[points[0],points.at(-1)]:points) {
        ctx.beginPath();ctx.arc(...project(...pt),4,0,2*Math.PI);ctx.fill();
      }
      ctx.restore();
    }
  };
}
