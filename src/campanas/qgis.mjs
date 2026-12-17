import {tileSummary} from '../../teselas.mjs';
import {parsePlan,decodePlan,encodePlan,MAX_PLAN} from '../../plan.mjs';
import {authorizeDrive, loadDriveSdk} from './drive.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.hash.slice(1));
const port = Number(params.get('puerto'));
const key = params.get('sesion') || '';
history.replaceState(null, '', location.pathname);
let config, connection, campaign;

function status(message) { $('status').textContent = message; }

async function local(path, body) {
  let response;
  try {
    response = await fetch('http://127.0.0.1:' + port + '/' + path, {
      method: 'POST', body, headers: {'X-Estrato-Session': key},
      credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    });
  } catch {
    throw Error('No se pudo contactar con QGIS en esta computadora. Si el navegador pide acceso a la red local, permítelo para esta página. Si la sesión caducó, vuelve a abrirla desde QGIS.');
  }
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'QGIS no pudo completar la sincronización.');
  return data;
}

function action(id, fn) {
  $(id).addEventListener('click', async () => {
    for (const button of document.querySelectorAll('button')) button.disabled = true;
    try { await fn(); }
    catch (error) { status(error.message); }
    finally { for (const button of document.querySelectorAll('button')) button.disabled = false; }
  });
}

let plan;
async function prepare(raw) {
  if (!raw || new Blob([raw]).size>MAX_PLAN) throw Error('El plan supera los 10 MiB.');
  plan=parsePlan(raw);
  await decodePlan(plan);
  $('map-info').textContent=[plan.lines.length+' tramos',plan.stops.length+' paradas',
    plan.image && 'fondo · '+plan.image.fecha,tileSummary(plan.tiles),plan.grid && plan.grid.name+' ('+plan.grid.unit+')'].filter(Boolean).join(' · ');
}
function buttons() {
  $('send-map').hidden=!(campaign?.owner && plan);
  $('manual-map').hidden=!campaign?.owner;
  $('map-upload').disabled=false;
}
$('map-upload').onchange=async event=>{
  const file=event.target.files[0];
  if (!file) return;
  plan=null;
  $('send-map').hidden=true;
  $('map-info').textContent='';
  try {
    if (file.size>MAX_PLAN) throw Error('El plan supera los 10 MiB.');
    await prepare(await file.text());
    status('Revisa el plan antes de compartirlo.');
  } catch (e) { plan=null;status(e.message); }
  finally { buttons(); event.target.value=''; }
};
action('send-map',async()=>{
  const target=campaign;
  const body=encodePlan(plan);
  $('map-upload').disabled=true;
  try {
    const saved=await connection.publishMap(target,body,prior=>confirm((prior?'¿Actualizar el mapa':'¿Compartir el mapa')+' de «'+target.name+'»? El equipo podrá descargarlo, también para usar sin conexión. Revisa los sitios sensibles.'));
    status(saved?'Mapa verificado en Drive. El equipo lo recibe al conectar la campaña.':'Se canceló la publicación.');
  } finally { buttons(); }
});

action('connect', async () => {
  connection = campaign = null;
  buttons();
  $('choose').hidden = $('transfer').hidden = true;
  $('account').textContent = $('campaign').textContent = '';
  const next = await authorizeDrive(config.clientId);
  await next.identify();
  const {fieldMap}=await local('conectar');
  if (fieldMap) await prepare((await local('mapa')).geojson);
  connection = next;
  $('account').textContent = next.email;
  $('connect').textContent = 'Cambiar cuenta';
  $('choose').hidden = false;
  status('Selecciona la carpeta de tu campaña de Estrato Aves.');
});

action('choose', async () => {
  campaign = null;
  buttons();
  $('campaign').textContent = '';
  $('transfer').hidden = true;
  const id = await connection.pickFolder(config, 'Elige la carpeta de campaña para QGIS');
  campaign = await connection.open(id, true);
  $('campaign').textContent = campaign.name;
  $('transfer').hidden = false;
  buttons();
  status(campaign.owner?'Puedes compartir el plan o traer las fichas de la campaña.':'Puedes traer las fichas. Solo quien creó la campaña puede publicar el plan.');
});

action('transfer', async () => {
  status('Revisando los paquetes de la campaña…');
  const files = await connection.campaignPackages(campaign, true);
  const {missing} = await local('plan', JSON.stringify({
    account: connection.account, folder: campaign.id, name: campaign.name, digests: files.map(file => file.digest),
  }));
  const pending = new Set(missing);
  let count = 0;
  for (const file of files) {
    if (!pending.delete(file.digest)) continue;
    status('Descargando paquete ' + (++count) + ' de ' + missing.length + '…');
    const blob = await connection.historicalPackage(campaign, file);
    await local('paquete/' + file.digest, blob);
  }
  status('Abriendo la capa en QGIS…');
  const {records} = await local('importar');
  status(files.length ? 'Sincronización completa. Fichas en QGIS: ' + records + '. Ya puedes volver al mapa.' :
    'Esta campaña todavía no contiene paquetes de salida.');
});

async function init() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[\w-]{43}$/.test(key)) {
    status('En QGIS, abre Complementos → Estrato Aves → Sincronizar con Drive… y elige Conectar con Google.');
    return;
  }
  const response = await fetch('./campanas-config.json', {cache: 'no-store'});
  if (!response.ok) throw Error('No se pudo cargar la configuración de Drive.');
  config = await response.json();
  await loadDriveSdk();
  $('connect').disabled = false;
  status('Mantén QGIS abierto mientras sincronizas.');
}
init().catch(() => status('No se pudo conectar con Google. Comprueba la conexión y vuelve a iniciar desde QGIS.'));
