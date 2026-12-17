import {readTiles, checkPreview, checkTiles, tileSummary} from './teselas.mjs';
// Planes preparados en QGIS. Sin peticiones remotas ni atributos de observaciones.
export const MAX_PLAN = 10 * 1024 * 1024;
const invalid = msg => { throw new Error(msg); };

function coordinate(pair) {
  if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) ||
      Math.abs(pair[0]) > 180 || Math.abs(pair[1]) > 90) {
    invalid('Revisa las coordenadas. Exporta en WGS 84 (EPSG:4326), longitud y latitud.');
  }
  return pair.slice(0, 2);
}

function label(value, limit) {
  if (value == null) return '';
  if (!['number','string'].includes(typeof value)) invalid('Comprueba los nombres de recorridos y puntos.');
  const text = String(value).trim();
  if (text.length > limit || /[\x00-\x1f]/.test(text)) invalid('Hay un nombre inválido o demasiado largo en el plan.');
  return text;
}

function raster(value) {
  const {bbox, data, fuente, fecha} = value;
  if (!Array.isArray(bbox) || bbox.length !== 4) invalid('Faltan los límites de la imagen.');
  const [w,s] = coordinate(bbox), [e,n] = coordinate(bbox.slice(2));
  if (e <= w || n <= s || e - w > 180) invalid('La extensión de la imagen no es válida.');
  if (typeof data !== 'string' || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    invalid('Usa la imagen JPEG integrada por el complemento de QGIS.');
  }
  if (typeof fuente !== 'string' || !label(fuente, 250) || typeof fecha !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(fecha) || !Number.isFinite(Date.parse(fecha)) ||
      new Date(fecha).toISOString().slice(0,10) !== fecha) invalid('Falta la fuente o la fecha de la imagen.');
  return {bbox, data, fuente:fuente.trim(), fecha};
}

function numericGrid(g) {
  if (!Array.isArray(g.bbox) || g.bbox.length !== 4) invalid('Falta la extensión de la capa de cálculo.');
  const [w,s] = coordinate(g.bbox), [e,n] = coordinate(g.bbox.slice(2));
  const {width,height,values,fecha} = g;
  if (w >= e || s >= n || e-w > 180 || ![width,height].every(x => Number.isInteger(x) && x > 0 && x <= 192)
      || !Array.isArray(values) || values.length !== width*height || !values.some(Number.isFinite)
      || !values.every(v => v === null || Number.isFinite(v))) invalid('Capa de cálculo inválida.');
  const name = label(g.name,80), unit = label(g.unit,20), fuente = label(g.fuente,200);
  if (!name || !unit || !fuente || typeof fecha !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(fecha)
      || new Date(fecha).toJSON()?.slice(0,10) !== fecha) invalid('Comprueba la fuente, fecha, variable y unidad de la capa.');
  return {bbox:[w,s,e,n],width,height,values,name,unit,fuente,fecha};
}

// Reconstruir con una lista explícita de atributos antes de compartir en Drive.
export function encodePlan(plan) {
  const features = [
    ...plan.lines.map(l => ({type:'Feature',geometry:{type:'LineString',coordinates:l.pairs},properties:{recorrido:l.route}})),
    ...plan.stops.map(p => ({type:'Feature',geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{recorrido:p.route,punto:p.code}})),
  ];
  const blob = new Blob([JSON.stringify({type:'FeatureCollection',features,
    estratoRaster:plan.image || undefined, estratoGrid:plan.grid || undefined,
    estratoTeselas:plan.tiles || undefined})],{type:'application/geo+json'});
  if (blob.size > MAX_PLAN) invalid('El plan supera 10 MiB.');
  return blob;
}

export function parsePlan(json) {
  let input;
  try { input = JSON.parse(json); } catch { invalid('No se pudo leer el GeoJSON. Revisa el archivo de QGIS.'); }
  if (input?.type !== 'FeatureCollection' || !Array.isArray(input.features)) invalid('Elige una colección GeoJSON de puntos o líneas.');
  if (input.crs && !/(?:[:/]4326|:CRS84)$/i.test(input.crs.properties?.name)) invalid('Reproyecta a EPSG:4326 antes de exportar.');
  const image = input.estratoRaster ? raster(input.estratoRaster) : null;
  const grid = input.estratoGrid ? numericGrid(input.estratoGrid) : null;
  const tiles = readTiles(input.estratoTeselas, image);
  const stops = [], lines = [];
  let count = 0;
  for (const feature of input.features) {
    const {type,coordinates} = feature?.geometry || {};
    const props = feature?.properties || {};
    if (feature?.type !== 'Feature' || !Array.isArray(coordinates)) invalid('Hay geometrías vacías en el plan.');
    const name = props.name ?? props.nombre;
    const route = label(props.recorrido ?? props.ruta ?? (type !== 'Point' ? name : ''),120);
    if (type === 'Point') {
      const [lon,lat] = coordinate(coordinates);
      stops.push({lon,lat,route,code:label(props.punto ?? props.codigo ?? name,40) || 'P' + (stops.length + 1)});
      if (stops.length > 500) invalid('El plan supera 500 puntos.');
    } else if (type === 'LineString' || type === 'MultiLineString') {
      if (!coordinates.length) invalid('Hay una ruta vacía.');
      for (const path of type === 'MultiLineString' ? coordinates : [coordinates]) {
        if (!Array.isArray(path) || path.length < 2) invalid('Una línea necesita dos o más vértices.');
        count += path.length;
        if (lines.length >= 100 || count > 30000) invalid('Simplifica las rutas a un máximo de 100 líneas y 30.000 vértices.');
        const pairs = path.map(coordinate);
        if (pairs.some(([x],i) => i && Math.abs(x - pairs[i-1][0]) > 180)) invalid('Divide la ruta al cruzar el antimeridiano.');
        lines.push({route, pairs});
      }
    } else invalid('Solo se admiten puntos, líneas y multilíneas. Exporta las demás capas por separado.');
  }
  if (count + stops.length > 30000) invalid('El plan supera 30.000 vértices. Simplifica las rutas en QGIS.');
  if (!grid && !image && !lines.length && !stops.length) invalid('El plan no contiene puntos, rutas ni imagen.');
  const routes = [...new Set(lines.map(l => l.route).filter(Boolean))];
  const keys = new Set();
  for (const stop of stops) {
    if (!stop.route && routes.length === 1) stop.route = routes[0];
    const key = JSON.stringify([stop.route, stop.code]);
    if (keys.has(key)) invalid('Hay puntos con el mismo código y recorrido. Diferéncialos en QGIS.');
    keys.add(key);
  }
  return {image, stops, lines, grid, tiles};
}

export async function decodePlan(plan, stored = false) {
  if (!plan?.image) return null;
  checkPreview(plan.image.data, plan.tiles);
  const img = new Image();
  img.src = plan.image.data;
  try { await img.decode(); } catch { invalid('La imagen está dañada. Vuelve a exportarla en QGIS.'); }
  if (Math.max(img.naturalWidth,img.naturalHeight) > 2048) invalid('Exporta una imagen de hasta 2048 píxeles por lado.');
  await checkTiles(plan.tiles, img, stored);
  return img;
}

const $ = id => document.getElementById(id);

export async function setupPlan({read, save, map, useStop, onRoutes}) {
  let current, picture;
  let applying = false, locallyRemoved = false;
  const select = $('plan-stop');
  const status = $('plan-status');
  const file = $('plan-file');
  const remove = $('plan-remove');
  const visible = $('plan-visible');
  function show(fit = false) {
    const picked = current?.stops[+select.value];
    $('plan-picked').hidden = !picked || !visible.checked;
    $('picked-label').textContent = picked ? [picked.route,picked.code].filter(Boolean).join(' · ') : '';
    map.plan(visible.checked ? current : null, picture, +select.value, fit);
    $('plan-credit').hidden = !(visible.checked && current?.image);
  }
  function update(plan, img, fit) {
    current = plan;
    picture = img;
    visible.checked = true;
    $('plan-actions').hidden = !plan;
    $('plan-choose').hidden = !plan?.stops.length;
    $('plan-credit').textContent = plan?.image ? plan.image.fuente + ' · ' + plan.image.fecha : '';
    const routes = new Set();
    select.replaceChildren(new Option('Elegir un punto previsto','-1'));
    plan?.lines.forEach(line => { if (line.route) routes.add(line.route); });
    plan?.stops.forEach(({route,code}, i) => {
      if (route) routes.add(route);
      select.append(new Option([route,code].filter(Boolean).join(' · '),String(i)));
    });
    $('plan-add').disabled = true;
    $('plan-title').textContent = plan ? 'Plan sin conexión' : 'Planificar salida';
    $('plan-info').textContent = plan ? [
      tileSummary(plan.tiles) || (plan.image && 'Imagen'), plan.grid?.name,
      plan.lines.length && (plan.lines.length === 1 ? '1 línea' : plan.lines.length + ' líneas'),
      plan.stops.length && (plan.stops.length === 1 ? '1 punto' : plan.stops.length + ' puntos'),
    ].filter(Boolean).join(' · ') : 'Desde QGIS';
    $('plan-name').textContent = plan?.digest ? 'Plan de la campaña · disponible sin señal' : plan?.name || '';
    map.surveyStops?.(plan?.stops || []);
    onRoutes([...routes]);
    show(fit);
  }
  visible.onchange = () => show();
  $('plan-fit').onclick = () => {
    visible.checked = true;
    show(true);
    $('map-surface').scrollIntoView({block:'center'});
  };
  function focusStop(i) {
    if (!current) return;
    status.textContent = '';
    select.value = String(i);
    visible.checked = true;
    const stop = current.stops[i];
    $('plan-add').disabled = !stop;
    show();
    if (stop) map.focusStop(stop);
  }
  map.onStop(i => {
    focusStop(i);
    $('plan-picked').scrollIntoView({block:'nearest'});
  });
  select.onchange = () => focusStop(+select.value);
  $('picked-add').onclick = $('plan-add').onclick = () => {
    const stop = current?.stops[+select.value];
    if (stop) useStop(stop);
  };
  async function perform(operation) {
    if (applying) return;
    applying = true;
    file.disabled = remove.disabled = true;
    try { await operation(); }
    catch (e) { status.textContent = e.name === 'QuotaExceededError' ? 'Espacio insuficiente para el plan.' : e.message; }
    finally { applying = false; file.disabled = remove.disabled = false; file.value = ''; }
  }
  file.onchange = () => perform(async () => {
    const data = file.files[0];
    if (!data) return;
    status.textContent = 'Comprobando la imagen, las teselas y los recorridos…';
    if (data.size > MAX_PLAN) invalid('El plan supera 10 MiB. Reduce el área en QGIS.');
    const plan = parsePlan(await data.text());
    plan.name = data.name;
    const img = await decodePlan(plan);
    if (current && !confirm('¿Reemplazar el plan de esta campaña en este dispositivo? Se mantienen las fichas.')) {
      status.textContent = 'Se conserva el plan anterior.';
      return;
    }
    await save(plan);
    locallyRemoved=false;
    update(plan, img, true);
    status.textContent = 'Guardado en este dispositivo. Comprueba el mapa antes de salir.';
    $('plan-panel').open = false;
    $('map-surface').scrollIntoView({block:'center'});
  });
  remove.onclick = () => perform(async () => {
    if (!confirm('¿Quitar la imagen, los puntos y las rutas de este dispositivo? Las fichas se conservan.')) return;
    await save({removed:true});
    locallyRemoved=true;
    update(null,null,true);
    status.textContent = 'Plan retirado de este dispositivo.';
  });
  await perform(async () => {
    const plan = await read();
    locallyRemoved=Boolean(plan?.removed);
    if (plan && !locallyRemoved) update(plan, await decodePlan(plan, true), true);
  });
  // Las descargas no deben borrar una preparación local elegida por la persona.
  return {
    current: () => current,
    async receive(meta,download,force=false) {
      if (!meta || current?.digest===meta.sha256Checksum) return;
      if (locallyRemoved && !force) return 'Plan retirado de este dispositivo. Pulsa Actualizar desde Drive para recuperarlo.';
      const before=current;
      if (applying) return;
      if (current && !current.digest && !force) return 'Hay un plan de campaña. Pulsa Actualizar desde Drive para revisarlo.';
      if (current && !current.digest && !confirm('¿Sustituir tu plan local por el de la campaña? Conserva el archivo original. Las fichas se mantienen.')) return;
      const raw=await download();
      const plan=parsePlan(await raw.text());
      plan.digest=meta.sha256Checksum;
      const img=await decodePlan(plan);
      if (current!==before || applying) return;
      applying=true;
      file.disabled=remove.disabled=true;
      try {
        await save(plan);
        locallyRemoved=false;
        update(plan,img,!current);
        status.textContent='Plan actualizado desde Drive y guardado sin conexión.';
      } finally { applying=false; file.disabled=remove.disabled=false; }
    },
  };
}
