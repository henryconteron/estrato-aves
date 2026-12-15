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

export function parsePlan(json) {
  let input;
  try { input = JSON.parse(json); } catch { invalid('No se pudo leer el GeoJSON. Revisa el archivo de QGIS.'); }
  if (input?.type !== 'FeatureCollection' || !Array.isArray(input.features)) invalid('Elige una colección GeoJSON de puntos o líneas.');
  if (input.crs && !/(?:[:/]4326|:CRS84)$/i.test(input.crs.properties?.name)) invalid('Reproyecta a EPSG:4326 antes de exportar.');
  const image = input.estratoRaster ? raster(input.estratoRaster) : null;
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
  if (!image && !lines.length && !stops.length) invalid('El plan no contiene puntos, rutas ni imagen.');
  const routes = [...new Set(lines.map(l => l.route).filter(Boolean))];
  const keys = new Set();
  for (const stop of stops) {
    if (!stop.route && routes.length === 1) stop.route = routes[0];
    const key = JSON.stringify([stop.route, stop.code]);
    if (keys.has(key)) invalid('Hay puntos con el mismo código y recorrido. Diferéncialos en QGIS.');
    keys.add(key);
  }
  return {image, stops, lines};
}

async function decodePlan(plan) {
  if (!plan?.image) return null;
  const img = new Image();
  img.src = plan.image.data;
  try { await img.decode(); } catch { invalid('La imagen está dañada. Vuelve a exportarla en QGIS.'); }
  if (Math.max(img.naturalWidth,img.naturalHeight) > 2048) invalid('Exporta una imagen de hasta 2048 píxeles por lado.');
  return img;
}

const $ = id => document.getElementById(id);

export async function setupPlan({read, save, map, useStop, onRoutes}) {
  let current, picture;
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
    $('plan-info').textContent = plan ? [plan.image && 'Imagen',plan.lines.length === 1 ? '1 línea' : plan.lines.length + ' líneas',plan.stops.length === 1 ? '1 punto' : plan.stops.length + ' puntos'].filter(Boolean).join(' · ') : 'Desde QGIS';
    $('plan-name').textContent = plan?.name || '';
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
    file.disabled = remove.disabled = true;
    try { await operation(); }
    catch (e) { status.textContent = e.name === 'QuotaExceededError' ? 'Espacio insuficiente para el plan.' : e.message; }
    finally { file.disabled = remove.disabled = false; file.value = ''; }
  }
  file.onchange = () => perform(async () => {
    const data = file.files[0];
    if (!data) return;
    status.textContent = 'Comprobando mapa y recorridos…';
    if (data.size > MAX_PLAN) invalid('El plan supera 10 MiB. Reduce el área en QGIS.');
    const plan = parsePlan(await data.text());
    plan.name = data.name;
    const img = await decodePlan(plan);
    if (current && !confirm('¿Reemplazar el plan de esta campaña en este dispositivo? Se mantienen las fichas.')) {
      status.textContent = 'Se conserva el plan anterior.';
      return;
    }
    await save(plan);
    update(plan, img, true);
    status.textContent = 'Guardado en este dispositivo. Comprueba el mapa antes de salir.';
    $('plan-panel').open = false;
    $('map-surface').scrollIntoView({block:'center'});
  });
  remove.onclick = () => perform(async () => {
    if (!confirm('¿Quitar la imagen, los puntos y las rutas de este dispositivo? Las fichas se conservan.')) return;
    await save(null);
    update(null,null,true);
    status.textContent = 'Plan retirado de este dispositivo.';
  });
  await perform(async () => {
    const plan = await read();
    if (plan) update(plan, await decodePlan(plan), true);
  });
}
