import {mountSurvey} from './visor.mjs';
import {loadOrthoTile} from './ortofoto.mjs';
import {tileRenderer} from './teselas.mjs';
import {instrument} from './calculos.mjs';
import {CERTAINTIES, ID_FIELDS, REVIEWS, observationTitle as displayName, PROTOCOLS, CONDITIONS, DETAIL_FIELDS, AGE_FIELDS} from './cuaderno.mjs';

const $ = id => document.getElementById(id);
const WORLD_BOUNDS = [{lat: -90, lon: -180}, {lat: 90, lon: 180}];
const SUMACO_BOUNDS = [{lat: -1.03, lon: -78.06}, {lat: -.40, lon: -77.45}];
const date = new Intl.DateTimeFormat('es-EC', {dateStyle: 'medium', timeStyle: 'short'});
const detection = {visual: 'Vista', auditiva: 'Oída', visual_y_auditiva: 'Vista y oída'};
const normalized = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function mountMap({sumaco = false} = {}) {
  const surface = $('map-surface');
  const canvas = $('map-background');
  const markers = $('map-markers');
  const detail = $('map-detail');
  const view = {lat: 0, lon: 0, scale: 1};
  let base;
  const detailTiles = tileRenderer(redraw, () => {
    $('tile-warning').hidden = false;
  });
  let ortho, mode='photo', split=.5;
  const photos=tileRenderer(redraw,()=>{ $('ortho-warning').hidden=false; },loadOrthoTile);
  function legend() {
    $('ortho-date').hidden = mode==='base';
    $('ortho-date').textContent = ortho ? 'Ortofoto · '+ortho.fecha : '';
    const {fuente='',fecha=''} = plan?.image || {};
    const label = /Sentinel[- ]?2\b/i.test(fuente) ? 'Sentinel-2' : /Sentinel\b/i.test(fuente) ? 'Sentinel' : 'Plan';
    const when = /última toma/i.test(fuente) ? 'hasta '+fecha.slice(0,4) : fecha;
    $('base-date').textContent = plan?.image ? label+' · '+when : 'Mapa base';
  }
  function drawOrtho(ctx,width,height,density) {
    if (!ortho || mode==='base') return;
    const [w,s,e,n]=ortho.bbox;
    const [left,top]=project(w,n,width,height), [right,bottom]=project(e,s,width,height);
    const edge=mode==='split' ? Math.round(width*split) : width;
    ctx.save();
    ctx.beginPath();ctx.rect(0,0,edge,height);ctx.clip();
    // At native resolution and beyond, avoid blending adjacent source pixels.
    const native=ortho.niveles.at(-1);
    ctx.imageSmoothingEnabled=(right-left)*density < native.ancho && (bottom-top)*density < native.alto;
    photos.draw(ctx,ortho,{left,top,right,bottom},edge,height,density);
    ctx.restore();
    if(mode==='split' && edge>0 && edge<width) {
      ctx.fillStyle='#17382eaa';ctx.fillRect(edge-2,0,4,height);
      ctx.fillStyle='#fff2c3';ctx.fillRect(edge-1,0,2,height);
    }
  }
  const measure = instrument({redraw,centerPoint:()=>[view.lon,view.lat],recenter:p=>fit(p.map(([lon,lat])=>({lon,lat})))});
  let plan, picture, stopIndex = -1, selectStop;
  function orthoBounds() {
    const [w,s,e,n]=ortho.bbox;
    return [{lon:w,lat:s},{lon:e,lat:n}];
  }
  const planned = () => {
    if (!plan) return ortho && mode!=='base' ? orthoBounds() : [];
    const all = [...plan.stops];
    for (const line of plan.lines) for (const [lon,lat] of line.pairs) all.push({lon,lat});
    for (const layer of [plan.image,plan.grid].filter(Boolean)) {
      const [west,south,east,north] = layer.bbox;
      all.push({lon:west,lat:south},{lon:east,lat:north});
    }
    return all;
  };
  let selected;
  let detailRecord;
  let records = [];
  let shown = [];
  let fitted = false;
  let here = null;
  let drag;
  let frame = 0;
  const urls = [];

  function center(lon, lat, scale) {
    view.lon = Math.max(-180, Math.min(180, lon));
    view.lat = Math.max(-90, Math.min(90, lat));
    view.scale = Math.max(.25, Math.min(600000, scale));
  }

  function project(lon, lat, width, height) {
    const sx = Math.max(.05, Math.cos(view.lat * Math.PI / 180)) * view.scale;
    return [width / 2 + (lon - view.lon) * sx, height / 2 - (lat - view.lat) * view.scale];
  }

  function unproject(x, y) {
    const sx = Math.max(.05, Math.cos(view.lat * Math.PI / 180)) * view.scale;
    return [view.lon + (x - surface.clientWidth / 2) / sx, view.lat - (y - surface.clientHeight / 2) / view.scale];
  }

  function paintBase(ctx, width, height) {
    ctx.fillStyle = '#e7eddf';
    ctx.fillRect(0, 0, width, height);
    const [west, north] = unproject(0, 0);
    const [east, south] = unproject(width, height);
    const raw = 92 / view.scale;
    const power = 10 ** Math.floor(Math.log10(raw));
    const steps = [1, 2, 5, 10];
    const step = steps.find(candidate => candidate >= raw / power) * power;
    ctx.font = '11px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#c8d5c6';
    ctx.fillStyle = '#536b5c';
    for (let lon = Math.ceil(west / step) * step; lon <= east + step / 1000; lon += step) {
      const [x] = project(lon, view.lat, width, height);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
      ctx.fillText(lon.toFixed(Math.min(5, Math.max(0, -Math.floor(Math.log10(step))))) + '°', x + 3, height - 8);
    }
    for (let lat = Math.ceil(south / step) * step; lat <= north + step / 1000; lat += step) {
      const [, y] = project(view.lon, lat, width, height);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
      ctx.fillText(lat.toFixed(Math.min(5, Math.max(0, -Math.floor(Math.log10(step))))) + '°', 6, y - 4);
    }
    if (picture && plan?.image) {
      const [w,s,e,n] = plan.image.bbox;
      const [left,top] = project(w,n,width,height);
      const [right,bottom] = project(e,s,width,height);
      ctx.drawImage(picture,left,top,right-left,bottom-top);
      detailTiles.draw(ctx, plan.tiles, {left,top,right,bottom}, width,height,ctx.getTransform().a);
      return;
    }
    if (view.scale < 22 || !base) return;
    for (const line of base.lines) {
      ctx.strokeStyle = line.kind === 'river' ? '#669abb' : '#b29461';
      ctx.lineWidth = line.kind === 'river' ? 1.4 : 2.3;
      ctx.beginPath();
      for (const [index, point] of line.points.entries()) {
        const [x, y] = project(...point, width, height);
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    if (view.scale >= 90) {
      ctx.fillStyle = '#4b5d50';
      ctx.font = '600 11px system-ui, sans-serif';
      for (const town of base.places) {
        const [x, y] = project(town.lon, town.lat, width, height);
        if (x >= -5 && x <= width && y >= 0 && y <= height + 5) {
          ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
          ctx.fillText(town.name, x + 5, y - 4);
        }
      }
    }
  }

  function draw() {
    frame = 0;
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    if (!width || !height) return;
    const density = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * density;
    canvas.height = height * density;
    const ctx = canvas.getContext('2d');
    ctx.scale(density, density);
    paintBase(ctx, width, height);
    drawOrtho(ctx,width,height,density);
    const fragment = document.createDocumentFragment();
    if (plan) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (const line of plan.lines) {
        ctx.beginPath();
        line.pairs.forEach(([lon,lat],i) => {
          const [x,y] = project(lon,lat,width,height);
          if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
        });
        ctx.lineWidth = 5; ctx.strokeStyle = '#302619ce'; ctx.stroke();
        ctx.lineWidth = 3; ctx.strokeStyle = '#ffcf64'; ctx.stroke();
      }
      ctx.restore();
      plan.stops.forEach(({lon,lat,code,route},i) => {
        const [x,y] = project(lon,lat,width,height);
        if (x < 0 || x > width || y < 0 || y > height) return;
        const point = element('button','','map-marker planned-stop');
        point.type = 'button';
        point.style.left = x + 'px';
        point.style.top = y + 'px';
        point.setAttribute('aria-label', 'Parada prevista ' + code + ' ' + route);
        point.setAttribute('aria-pressed', String(i === stopIndex));
        // A real record should stay tappable even at a planned stop.
        if (i === stopIndex) point.style.zIndex = 'auto';
        point.title = [route,code].filter(Boolean).join(' · ');
        if (i === stopIndex || view.scale > 40000 && plan.stops.length <= 30) {
          point.append(element('span',code));
        }
        point.onclick = () => selectStop(i);
        fragment.append(point);
      });
    }
    for (const record of shown) {
      const [x, y] = project(record.lon, record.lat, width, height);
      if (x < 10 || x > width - 10 || y < 10 || y > height - 10) continue;
      const marker = element('button', '', 'map-marker ' + record.source);
      marker.type = 'button';
      marker.style.left = x + 'px';
      marker.style.top = y + 'px';
      marker.setAttribute('aria-label', 'Ver ' + displayName(record) + ', ' + record.route + (record.team ? ', ' + record.team : ''));
      marker.setAttribute('aria-pressed', String(record.uid === selected));
      marker.title = displayName(record);
      marker.addEventListener('click', () => showDetail(record));
      fragment.append(marker);
    }
    if (here) {
      const [x, y] = project(here.lon, here.lat, width, height);
      const radius = here.accuracy * view.scale / 111320;
      ctx.fillStyle = '#2f6fb02a';
      ctx.strokeStyle = '#2f6fb0';
      ctx.beginPath(); ctx.arc(x, y, Math.max(6, radius), 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#2f6fb0'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    }
    measure.paint(ctx,(lon,lat)=>project(lon,lat,width,height));
    markers.replaceChildren(fragment);
    const km = 100 * 111.32 / view.scale;
    $('map-scale').textContent = km < 1 ? Math.round(km * 1000) + ' m' : km.toLocaleString('es-EC', {maximumFractionDigits: 1}) + ' km';
  }

  function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function fit(points = null) {
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    if (!width || !height) return;
    if (!points?.length) points = shown.length ? shown : planned();
    if (!points.length) points = sumaco ? SUMACO_BOUNDS : WORLD_BOUNDS;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const {lon, lat} of points) {
      w = Math.min(w, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
    const lat = (s + n) / 2;
    const scl = Math.min((width - 65) / Math.max(plan || ortho ? .001 : .015, (e - w) * Math.max(.05, Math.cos(lat * Math.PI / 180))),
      (height - 125) / Math.max(plan || ortho ? .001 : .015, n - s));
    center((w + e) / 2, lat, scl);
    fitted = true;
    redraw();
  }

  function clearDetail() {
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    selected = null;
    detailRecord = null;
    detail.replaceChildren(element('h2', 'Ficha de observación'), element('p', 'Selecciona un punto del mapa.', 'hint'));
  }

  function showDetail(record, scroll = true) {
    clearDetail();
    selected = record.uid;
    detailRecord = record;
    const title = element('h2', displayName(record));
    title.tabIndex = -1;
    detail.replaceChildren(title);
    if (!record.revision_id && record.scientific && record.scientific !== displayName(record)) detail.append(element('i', record.scientific));
    detail.append(element('p', record.route + ' · ' + (record.team || 'Equipo sin indicar'), 'hint'));
    const back = element('button', 'Volver al mapa', 'btn subtle map-return');
    back.type = 'button';
    back.addEventListener('click', () => {
      surface.focus({preventScroll: true});
      surface.scrollIntoView({block: 'center'});
    });
    detail.append(back);
    const metadata = element('dl', '', 'map-metadata');
    for (const [label, value] of [
      ['Fecha', date.format(new Date(record.observedAt))],
      ['Procedencia', record.source === 'local' ? 'Este cuaderno' : 'Drive'],
      ['Punto', record.point], ['Visita',record.visit], ['Observador',record.observer],
      ['Propuesta de campo', record.revision_id && [record.name, record.scientific].filter(Boolean).join(' · ')],
      ['Confianza de campo', CERTAINTIES[record.certainty]], ['Detección', detection[record.detection]],
      ...Object.entries(ID_FIELDS).map(([key, [label]]) => [label, key === 'revision_id' && record.kind === 'ave'
        ? REVIEWS[record.revision_id] || 'Sin revisión registrada' : record[key]]),
      ['Referencia', record.identification], ['Cantidad', record.count],
      ['Por edad', Object.entries(AGE_FIELDS).filter(([key]) => record[key]).map(([key, label]) => label + ' ' + record[key]).join(', ')],
      ...Object.entries(DETAIL_FIELDS).map(([key, [label, values]]) => [label,
        record[key] && (key === 'breeding' ? record[key] + ' · ' + (values[record[key]]?.[1] ?? '') : values[record[key]] ?? record[key])]),
      ['Código de marca', record.markCode],
      ['Protocolo', PROTOCOLS[record.protocol]], ['Inicio', record.startTime],
      ['Distancia recorrida', record.distanceKm == null ? null : record.distanceKm + ' km'],
      ['Observadores', record.observers], ['Lista completa', {si: 'Sí', no: 'No'}[record.complete]],
      ['Condiciones', Object.entries(CONDITIONS).filter(([key]) => record[key] !== undefined)
        .map(([key, [label, values]]) => label + ': ' + String(values[record[key]] ?? record[key]).toLowerCase()).join('; ')],
      ['Duración', record.minutes == null ? null : record.minutes + ' min'],
      ['Coordenadas', record.lat.toFixed(5) + ', ' + record.lon.toFixed(5)],
      ['Precisión', record.accuracy == null ? null : record.accuracy + ' m'],
    ]) {
      if (value != null && value !== '') metadata.append(element('dt', label), element('dd', String(value)));
    }
    detail.append(metadata);
    if (record.restricted) detail.append(element('p', 'Ubicación reservada', 'tag'));
    if (record.notes) detail.append(element('p', record.notes, 'map-notes'));
    const evidence = element('div', '', 'map-evidence');
    for (const [index, photo] of record.photos.entries()) {
      const image = element('img');
      image.src = URL.createObjectURL(photo);
      image.alt = 'Foto ' + (index + 1) + ' de la observación';
      urls.push(image.src);
      const link = element('a');
      link.href = image.src;
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', 'Ampliar foto ' + (index + 1));
      link.append(image);
      evidence.append(link);
    }
    if (record.audio) {
      const audio = element('audio');
      audio.src = URL.createObjectURL(record.audio.blob);
      urls.push(audio.src);
      audio.controls = true;
      audio.preload = 'metadata';
      audio.setAttribute('aria-label', 'Audio de la observación');
      evidence.append(audio);
    }
    detail.append(evidence);
    if (scroll) {
      title.focus({preventScroll: true});
      if (matchMedia('(max-width: 740px)').matches) detail.scrollIntoView({block: 'start'});
    }
    redraw();
  }

  const search = $('map-search');
  function filter(autofit = false) {
    // Some password managers treat the last search box before the invitation code as a username.
    if (search.value && globalThis.CSS?.supports?.('selector(:autofill)') && search.matches(':autofill')) search.value = '';
    const query = normalized(search.value).split(/\s+/);
    const source = $('map-source').value;
    shown = records.filter(record => (!source || record.source === source) && query.every(word =>
      normalized([displayName(record), record.name, record.scientific, record.route, record.point, record.visit, record.team, record.notes,
        ...Object.keys(ID_FIELDS).map(key => record[key])].join(' ')).includes(word)));
    $('map-fit').textContent = shown.length ? 'Ver fichas' : plan ? 'Ver plan' : 'Centrar';
    $('map-count').textContent = shown.length + (shown.length === 1 ? ' ficha' : ' fichas');
    const list = $('map-list');
    list.replaceChildren();
    for (const record of shown) {
      const button = element('button', displayName(record) + ' · ' + [record.route,record.point,record.visit].filter(Boolean).join(' · ') + (record.team ? ' · ' + record.team : ''), 'btn subtle');
      button.type = 'button';
      button.addEventListener('click', () => {
        center(record.lon, record.lat, Math.max(view.scale, 2000));
        showDetail(record);
      });
      list.append(button);
    }
    const active = shown.find(record => record.uid === selected);
    if (selected && !active) clearDetail();
    if (active && (active.revision !== detailRecord?.revision || active.source !== detailRecord?.source ||
        active.packageId !== detailRecord?.packageId)) showDetail(active, false);
    if (autofit) fit();
    else redraw();
  }

  const survey=mountSurvey(uid=>{
    const record=records.find(r=>r.uid===uid);
    if (!record) return;
    search.value='';
    $('map-source').value='';
    filter();
    center(record.lon,record.lat,Math.max(view.scale,40000));
    showDetail(record);
  });

  function zoom(factor) { center(view.lon, view.lat, view.scale * factor); redraw(); }

  $('map-zoom-in').onclick = () => zoom(1.65);
  $('map-zoom-out').onclick = () => zoom(1 / 1.65);
  $('map-fit').onclick = () => fit();
  $('map-filters').addEventListener('submit', event => {
    event.preventDefault();
    filter(true);
  });
  search.addEventListener('input', () => filter(true));
  $('map-source').addEventListener('input', () => filter(true));
  surface.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
    surface.setPointerCapture(event.pointerId);
  });
  surface.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const [lon, lat] = unproject(surface.clientWidth / 2 + drag.x - event.clientX,
      surface.clientHeight / 2 + drag.y - event.clientY);
    center(lon, lat, view.scale);
    drag = {...drag, x: event.clientX, y: event.clientY};
    redraw();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    surface.addEventListener(event, () => { drag = null; });
  }
  surface.addEventListener('keydown', event => {
    if (event.target !== surface) return;
    const delta = {ArrowLeft: [-65, 0], ArrowRight: [65, 0], ArrowUp: [0, -65], ArrowDown: [0, 65]}[event.key];
    if (delta) {
      event.preventDefault();
      center(...unproject(surface.clientWidth / 2 + delta[0], surface.clientHeight / 2 + delta[1]), view.scale);
      redraw();
    } else if (['+', '-', '='].includes(event.key)) {
      event.preventDefault();
      zoom(event.key === '-' ? 1 / 1.65 : 1.65);
    }
  });
  new ResizeObserver(() => { if (!fitted) fit(); else redraw(); }).observe(surface);
  if (sumaco) {
    fetch('./recursos/mapa-napo.json').then(response => response.json()).then(data => {
      base = data;
      const attribution = $('map-attribution');
      attribution.textContent = base.credit;
      attribution.href = base.source;
      attribution.parentElement.hidden = Boolean(picture && plan?.image);
      redraw();
    }).catch(() => { /* The coordinate grid remains available. */ });
  }

  return {
    onStop(fn) { selectStop = fn; },
    overlaps([w,s,e,n]) {
      const box=plan?.image?.bbox || plan?.grid?.bbox;
      return !box || (box[0]<e && box[2]>w && box[1]<n && box[3]>s);
    },
    fitOrtho() { if (ortho) fit(orthoBounds()); },
    ortho(layer,next,ratio) {
      if(layer!==ortho || next==='base') photos.reset();
      ortho=layer;mode=next;split=ratio;
      legend();
      if(!fitted && layer && !plan)fit(orthoBounds());
      else redraw();
    },
    plan(data, img, index, refit) {
      if (data !== plan) {
        detailTiles.reset();
        $('tile-warning').hidden = true;
        measure.set(data);
      }
      plan = data;
      legend();
      $('map-fit').textContent = shown.length ? 'Ver fichas' : plan ? 'Ver plan' : 'Centrar';
      picture = img;
      $('map-attribution').parentElement.hidden = Boolean(picture && plan?.image) || !base;
      stopIndex = index;
      $('plan-key').hidden = !plan || !(plan.lines.length || plan.stops.length);
      $('plan-key').firstElementChild.hidden = !plan?.lines.length;
      $('plan-key').lastElementChild.hidden = !plan?.stops.length;
      if (refit) {
        fitted = false;
        fit(planned());
      } else redraw();
    },
    focusStop(stop) {
      center(stop.lon, stop.lat, Math.max(view.scale,40000));
      fitted = true;
      redraw();
    },
    surveyStops: survey.plan,
    update(local, shared, cache) {
      survey.update(local,shared,cache);
      const withdrawn=new Map((cache?.hidden || []).map(r=>[r.uid,r.revision]));
      const latest = new Map(shared.map(record => [record.uid, {...record, source: 'shared'}]));
      const hadRecords = records.length > 0;
      for (const record of local) {
        if (latest.get(record.uid)?.revision > record.revision) continue;
        if (record.archived) latest.delete(record.uid);
        else latest.set(record.uid, {...record, source: 'local'});
      }
      for (const [uid,revision] of withdrawn) {
        const row = latest.get(uid);
        if (row && revision >= row.revision && !(row.source==='local' && row.restricted)) latest.delete(uid);
      }
      records = [...latest.values()].sort((a, b) => b.observedAt.localeCompare(a.observedAt));
      if (!hadRecords && records.length && !plan) fitted = false;
      filter(!fitted);
    },
    show() { if (!fitted) fit(planned()); else redraw(); },
    locate(lat, lon, accuracy) {
      here = {lat, lon, accuracy};
      fitted = true;
      center(lon, lat, Math.max(view.scale, 4000));
      redraw();
    },
  };
}
