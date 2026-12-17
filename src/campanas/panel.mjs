import {readPhoto, setupScanner} from './lector-qr.mjs';
import {authorizeDrive, campaignId, loadDriveSdk} from './drive.mjs';
import {bookKey, campaignRegistry, displayName} from './cuadernos.mjs';

const $ = id => document.getElementById(id);
const base = new URL('.', location.href);
const registry = campaignRegistry(base, localStorage, navigator.locks);
const pendingInvite = registry.key + ':invitacion';
const pilot = 'piloto';
const localName = 'Cuaderno local';
export let activeCampaign = registry.active();
export let campaignName = activeCampaign ? displayName(activeCampaign) : '';
export let isSumacoCampaign = /\bSumaco\b/i.test(campaignName);
let config;
let connection;
let loading = false;
let working = false;
let invitationImage;
const resetSignal = registry.key + ':reinicio';

export function activeBook() { return activeCampaign && bookKey(activeCampaign); }

let legacyAvailable = false;
const legacyKey = registry.key + ':local';
if (/^[a-zA-Z0-9_-]{32,90}$/.test(new URLSearchParams(location.hash.slice(1)).get('invitacion') || '')) {
  sessionStorage.setItem(legacyKey, '1');
}
export const legacyOpen = !activeCampaign && sessionStorage.getItem(legacyKey) === '1';
export function enableLegacyBook() {
  legacyAvailable = true;
  renderList();
}

function choose(mode) {
  $('campaign-connection').hidden = false;
  $('campaign-connection').dataset.mode = mode;
  if (mode !== 'manage') $('campaign-other').open = true;
  $('create-form').hidden = mode !== 'create';
  $('join-form').hidden = mode !== 'join';
  $('choose-create').setAttribute('aria-pressed', String(mode === 'create'));
  $('choose-join').setAttribute('aria-pressed', String(mode === 'join'));
  $('campaign-instructions').textContent = mode === 'create'
    ? 'Conecta la cuenta que será propietaria de la carpeta de la campaña.'
    : mode === 'join' ? 'Conecta la cuenta propietaria o invitada. Escanea el QR o pega el enlace.'
    : 'Conecta la cuenta que usaste para abrir esta campaña.';
  campaignPanelOpened();
  if (!$('campanas').hidden && mode !== 'manage') {
    $('campaign-connection').scrollIntoView({block:'nearest'});
  }
}

function renderList() {
  const options = registry.list().map(item => new Option(displayName(item), bookKey(item)));
  const select = $('campaign-select');
  const selected = select.value;
  if (legacyAvailable || legacyOpen) options.unshift(new Option(localName, pilot));
  select.replaceChildren(...options);
  $('saved-books').hidden = !options.length;
  select.value = [...select.options].some(option => option.value === selected) ? selected : activeBook() || options[0]?.value || '';
}

function status(message) { $('campaign-status').textContent = message; }

function beginScan() {
  toggleBusy(true);
  $('qr-result').classList.remove('qr-warning');
  $('qr-result').textContent = 'Leyendo el código…';
}

function finishScan(text, error = '') {
  const id = campaignId(text);
  const field = $('campaign-link');
  const notice = $('qr-result');
  toggleBusy(false);
  if (!text && !error) {
    notice.textContent = '';
    return;
  }
  field.value = id;
  if (id) sessionStorage.setItem(pendingInvite, id);
  else sessionStorage.removeItem(pendingInvite);
  notice.classList.toggle('qr-warning', !id);
  notice.textContent = error || (!id
    ? 'Se leyó un QR, pero no corresponde a una invitación de Estrato Aves. Usa el que generó la campaña.'
    : !navigator.onLine ? 'QR leído. Conéctate a internet para entrar a la campaña.'
    : connection?.ready ? 'QR leído. Pulsa «Unirme y abrir cuaderno».'
    : 'QR leído. Conecta tu cuenta de Google y pulsa «Unirme y abrir cuaderno».');
  notice.scrollIntoView({block:'nearest'});
}

async function scanInvitation(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || working) return;
  beginScan();
  let value = '', error = '';
  try {
    value = await readPhoto(file);
    if (!value) error = 'No se distingue el QR. Acércate, centra el código completo y evita los reflejos. También puedes pegar el enlace.';
  } catch (problem) {
    error = problem?.message?.startsWith('No se pudo abrir la foto') ? problem.message
      : 'No se pudo procesar la foto. Prueba con otra imagen o pega el enlace.';
  }
  finishScan(value, error);
}

export function readCampaignLink() {
  const id = campaignId(new URLSearchParams(location.hash.slice(1)).get('campana') || '');
  if (!id) return false;
  sessionStorage.setItem(pendingInvite, id);
  $('campaign-link').value = id;
  choose('join');
  history.replaceState(null, '', '#campanas');
  return true;
}

function paint() {
  $('current-campaign').textContent = campaignName || localName;
  const open = Boolean(activeCampaign || legacyOpen);
  $('campaign-current').hidden = !open;
  $('campaigns-lead').hidden = open;
  $('campaigns-title').textContent = open ? 'Mi campaña' : 'Campañas';
  $('welcome-label').hidden = open;
  document.querySelector('.welcome-plate').hidden = open;
  $('campaign-other').classList.toggle('first-use', !open);
  if (open) {
    $('campaign-current-name').textContent = campaignName || localName;
    $('campaign-current-detail').textContent = !activeCampaign
      ? 'Cuaderno de este dispositivo, sin carpeta de campaña.'
      : (activeCampaign.owner ? 'Coordinas esta campaña: las salidas llegan a tu Drive.' : 'Participas con una invitación.') +
        (connection?.ready ? ' Cuenta conectada: ' + connection.email + '.' : ' Conecta Google para enviar las fichas.');
  }
  $('campaign-open').disabled = working;
  $('campaign-close').disabled = working;
  $('campaign-reset').disabled = working;
  $('scan-invite').disabled = $('qr-live').disabled = $('qr-gallery').disabled = working;
  $('campaign-link').readOnly = working;
  $('choose-create').disabled = $('choose-join').disabled = working;
  $('campaign-connect').disabled = working || !config || !navigator.onLine;
  $('campaign-connect').textContent = connection?.ready ? 'Cambiar cuenta de Google' : 'Conectar Google Drive';
  $('campaign-create').disabled = working || !connection?.ready || !navigator.onLine;
  $('campaign-join').disabled = $('campaign-create').disabled;
  $('campaign-invite').hidden = !(activeCampaign?.owner && connection?.ready && connection.account === activeCampaign.account);
  if ($('campaign-invite').hidden) $('campaign-invitation').hidden = true;
  $('campaign-invite').querySelector('button').disabled = working || !navigator.onLine;
  $('campaign-drive-link').hidden = !activeCampaign;
  if (activeCampaign) $('campaign-drive-link').href = 'https://drive.google.com/drive/folders/' + activeCampaign.id;
  $('campaign-account').textContent = connection?.ready ? 'Cuenta conectada · ' + connection.email : '';
}

export function driveReady() {
  return Boolean(activeCampaign && connection?.ready && connection.account === activeCampaign.account);
}

async function loadConfig() {
  if (loading || config || !navigator.onLine) return;
  loading = true;
  status('Preparando la conexión a Google…');
  try {
    const response = await fetch('./campanas-config.json', {cache: 'no-store'});
    const settings = response.ok && await response.json();
    if (!/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(settings?.clientId || '') ||
        !/^\d+$/.test(settings.appId || '') || !/^AIza[\w-]+$/.test(settings.pickerKey || '')) {
      status('La conexión para crear campañas está pendiente de configurar.');
      return;
    }
    await loadDriveSdk();
    config = settings;
    status('Conecta tu cuenta para crear una campaña, unirte o enviar salidas guardadas.');
  } catch {
    status('Google todavía no está disponible. Abre esta sección cuando tengas conexión.');
  } finally { loading = false; paint(); }
}

function toggleBusy(busy) {
  working = busy;
  paint();
}

export function campaignPanelOpened() {
  if (!navigator.onLine) status('Conéctate a internet para crear o aceptar una campaña. Los cuadernos guardados se abren sin señal.');
  loadConfig();
}

export const alreadyUploaded = upload => connection.alreadyUploaded(activeCampaign, upload);

export async function sendCampaign(upload, assignId, check) {
  if (!connection?.ready || connection.account !== activeCampaign.account) {
    paint();
    throw Error('Conecta en Campañas la misma cuenta de Google para enviar la salida pendiente.');
  }
  return connection.send(activeCampaign, upload, assignId, check);
}

export function authorizeLayers() {
  return mapConnection().pickLayers(activeCampaign,config);
}

export function mapConnection() {
  if (!driveReady()) throw Error('Conecta Drive en Campañas para actualizar el mapa.');
  return connection;
}

export function historicalPackage(receipt) {
  if (!connection?.ready) throw Error('Conecta Drive en Campañas una vez para reconocer las fichas enviadas con la versión anterior.');
  return connection.historicalPackage(activeCampaign, receipt);
}

export function campaignPackages() {
  if (!connection?.ready) throw Error('Conecta Drive en Campañas para comprobar y enviar la salida pendiente.');
  return connection.campaignPackages(activeCampaign);
}

function activateBook(key, nextPanel) {
  if (key === pilot) sessionStorage.setItem(legacyKey, '1');
  else sessionStorage.removeItem(legacyKey);
  registry.activate(key === pilot ? null : key);
  history.replaceState(null, '', '#' + nextPanel);
  location.reload();
}

async function renderInvitation(url, email) {
  const {default: qrcode} = await import('../../recursos/qrcode-generator.mjs');
  const code = qrcode(0, 'M');
  code.addData(url, 'Byte');
  code.make();
  const canvas = $('campaign-qr');
  const scale = 10;
  const width = code.getModuleCount();
  canvas.width = canvas.height = (width + 8) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'black';
  for (let row = 0; row < width; row++) {
    for (let col = 0; col < width; col++) {
      if (code.isDark(row, col)) ctx.fillRect((col + 4) * scale, (row + 4) * scale, scale, scale);
    }
  }
  $('campaign-qr-link').value = url;
  const message = 'Te invito a la campaña «' + campaignName + '» en Estrato Aves. Abre este enlace con la cuenta de Google invitada para unirte:\n' + url;
  $('invitation-recipient').textContent = 'Drive dio acceso a ' + email + '. Envíale la invitación.';
  $('invite-email').href = 'mailto:' + encodeURIComponent(email).replace('%40', '@') + '?subject=' +
    encodeURIComponent('Invitación a ' + campaignName + ' en Estrato Aves') + '&body=' + encodeURIComponent(message);
  $('invite-whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(message);
  $('invite-download').href = canvas.toDataURL('image/png');
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  invitationImage = blob && new File([blob], 'estrato-aves-invitacion.png', {type: 'image/png'});
  $('invite-share-qr').hidden = !(invitationImage && navigator.canShare?.({files: [invitationImage]}));
  $('campaign-invitation').hidden = false;
}

function restart() {
  sessionStorage.removeItem(pendingInvite);
  sessionStorage.removeItem(legacyKey);
  history.replaceState(null, '', base.pathname);
  location.reload();
}

export function setupCampaigns({openPanel, beforeSwitch, retry, firstBook, eraseLocal, pendingCount = () => ({pending: 0, queued: 0})}) {
  $('campaign-reset').addEventListener('click', async () => {
    if (working || !confirm('¿Borrar todos los datos de Estrato Aves de este dispositivo? Las fichas, fotos, audios y salidas que aún no enviaste se perderán. Esta acción es irreversible.')) return;
    toggleBusy(true);
    const notice = $('reset-status');
    notice.textContent = 'Borrando los datos locales…';
    const erase = async () => {
      await eraseLocal(registry.list().map(bookKey), () => {
        notice.textContent = 'Cierra las demás ventanas de Estrato Aves en este dispositivo para terminar.';
      });
      registry.activate(null);
      localStorage.removeItem(registry.key);
      const sessionKey = 'estrato-aves:sesion:' + base.pathname;
      localStorage.removeItem(sessionKey);
      localStorage.removeItem(sessionKey + ':alta');
      localStorage.setItem(resetSignal, '1');
      localStorage.removeItem(resetSignal);
    };
    try {
      if (navigator.locks) await navigator.locks.request(registry.key, erase);
      else await erase();
      restart();
    } catch (error) {
      notice.textContent = 'No se completó el reinicio. ' + error.message;
      toggleBusy(false);
    }
  });
  $('invite-share-qr').addEventListener('click', async () => {
    try {
      await navigator.share({files: [invitationImage]});
    } catch (error) {
      if (error.name !== 'AbortError') status('Puedes guardar la imagen QR y adjuntarla en tu mensaje.');
    }
  });
  setupScanner({begin:beginScan, finish:finishScan});
  $('scan-invite').addEventListener('change', scanInvitation);
  $('qr-gallery').addEventListener('change', scanInvitation);
  $('campaign-link').addEventListener('input', () => {
    $('qr-result').textContent = '';
    const id = campaignId($('campaign-link').value);
    if (id) sessionStorage.setItem(pendingInvite, id);
    else sessionStorage.removeItem(pendingInvite);
  });
  $('campaigns-jump').addEventListener('click', () => {
    openPanel('campanas');
    choose('manage');
  });
  $('campaign-continue').addEventListener('click', () => openPanel('registro'));
  $('campaign-close').addEventListener('click', async () => {
    if (working) return;
    const {pending, queued} = pendingCount();
    const question = pending || queued
      ? [pending && ('Cambios sin enviar (incluidos retiros): ' + pending + '. Al volver a abrir, pulsa Enviar.'),
        queued && ('Paquetes en cola: ' + queued + '. Al volver a abrir, reconecta Google con señal.'),
        'Los datos se conservan en este dispositivo. ¿Cerrar de todos modos?'].filter(Boolean).join('\n')
      : '¿Cerrar esta campaña en este dispositivo? Las fichas quedan guardadas y puedes volver a abrirla desde el inicio.';
    if (!confirm(question)) return;
    try {
      toggleBusy(true);
      await beforeSwitch();
      registry.activate(null);
      sessionStorage.removeItem(legacyKey);
      sessionStorage.removeItem(pendingInvite);
      history.replaceState(null, '', base.pathname + '#campanas');
      location.reload();
    } catch (error) {
      status(error.message);
      toggleBusy(false);
    }
  });
  if (activeCampaign || legacyOpen) $('campaign-other').open = false;
  $('choose-create').addEventListener('click', () => choose('create'));
  $('choose-join').addEventListener('click', () => choose('join'));
  renderList();
  paint();
  if (!readCampaignLink() && sessionStorage.getItem(pendingInvite)) {
    $('campaign-link').value = sessionStorage.getItem(pendingInvite);
    choose('join');
    history.replaceState(null, '', '#campanas');
  } else if (activeCampaign && location.hash === '#campanas' && $('campaign-connection').hidden) choose('manage');
  window.addEventListener('storage', event => {
    if (event.key === registry.key) renderList();
    if (event.key === resetSignal && event.newValue) restart();
  });
  window.addEventListener('online', () => { paint(); if (!$('campanas').hidden && !$('campaign-connection').hidden) campaignPanelOpened(); });
  window.addEventListener('offline', () => { paint(); if (!$('campanas').hidden) campaignPanelOpened(); });

  $('campaign-open').addEventListener('click', async () => {
    const selected = $('campaign-select').value;
    if (selected === activeBook() || (selected === pilot && legacyOpen)) { openPanel('registro'); return; }
    try {
      toggleBusy(true);
      await beforeSwitch();
      activateBook(selected, 'registro');
    } catch (error) {
      status(error.message);
      toggleBusy(false);
    }
  });
  $('campaign-connect').addEventListener('click', async () => {
    try {
      toggleBusy(true);
      const candidate = await authorizeDrive(config.clientId);
      await candidate.identify();
      connection = candidate;
      status(!activeCampaign ? 'Cuenta conectada. Completa los datos de la campaña.' : connection.account !== activeCampaign.account
        ? 'Conectaste otra cuenta. Puedes crear una campaña con ella o volver a conectar la de este cuaderno.'
        : 'Drive conectado. Las salidas en cola de esta campaña se enviarán cuando tengas conexión.');
      retry();
    } catch (error) { status(error.message); }
    finally { toggleBusy(false); }
  });

  for (const [id, operation, confirmed] of [
    ['campaign-create', () => connection.create($('campaign-name').value.trim(), $('campaign-area').value.trim()), 'Campaña creada en tu Drive.'],
    ['campaign-join', () => {
      const id = campaignId($('campaign-link').value);
      if (!id) throw Error('Pega el enlace de la invitación o escanea el QR de nuevo.');
      return connection.join(id, config);
    }, 'Cuenta invitada confirmada por Drive.'],
  ]) {
    $(id).closest('form').addEventListener('submit', async event => {
      event.preventDefault();
      if (working || !navigator.onLine || !connection?.ready) return;
      try {
        toggleBusy(true);
        await beforeSwitch();
        const campaign = await operation();
        await registry.save(campaign);
        renderList();
        $('campaign-select').value = bookKey(campaign);
        sessionStorage.removeItem(pendingInvite);
        status(confirmed);
        if (activeCampaign || legacyOpen) {
          activateBook(bookKey(campaign), 'registro');
        } else {
          registry.activate(bookKey(campaign));
          activeCampaign = campaign;
          campaignName = displayName(campaign);
          isSumacoCampaign = /\bSumaco\b/i.test(campaignName);
          history.replaceState(null, '', '#registro');
          paint();
          await firstBook();
        }
      } catch (error) { status(error.message); }
      finally { toggleBusy(false); }
    });
  }

  $('campaign-invite').addEventListener('submit', async event => {
    event.preventDefault();
    if (working || !navigator.onLine || !connection?.ready) return;
    try {
      toggleBusy(true);
      $('campaign-invitation').hidden = true;
      const email = $('campaign-email').value.trim();
      await connection.invite(activeCampaign, email);
      const url = new URL(base);
      url.hash = 'campana=' + activeCampaign.id;
      await renderInvitation(url.href, email);
      status('Drive dio acceso al correo indicado. Comparte el QR o el enlace con esa persona.');
      $('campaign-email').value = '';
    } catch (error) { status(error.message); }
    finally { toggleBusy(false); }
  });
  $('campaign-copy').addEventListener('click', async () => {
    const link = $('campaign-qr-link');
    try {
      await navigator.clipboard.writeText(link.value);
      status('Enlace de campaña copiado.');
    } catch {
      link.focus();
      link.select();
      status('Copia el enlace seleccionado para enviarlo.');
    }
  });
}
