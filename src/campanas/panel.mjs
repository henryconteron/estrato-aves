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
  $('create-form').hidden = mode !== 'create';
  $('join-form').hidden = mode !== 'join';
  $('choose-create').setAttribute('aria-pressed', String(mode === 'create'));
  $('choose-join').setAttribute('aria-pressed', String(mode === 'join'));
  $('campaign-instructions').textContent = mode === 'create'
    ? 'Conecta la cuenta que será propietaria de la carpeta de la campaña.'
    : mode === 'join' ? 'Conecta el correo invitado y toma una foto del QR o pega la invitación.'
    : 'Conecta la cuenta de este cuaderno para sincronizar o gestionar la campaña.';
  campaignPanelOpened();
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

async function scanInvitation(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const url = URL.createObjectURL(file);
  toggleBusy(true);
  $('campaign-link').value = '';
  sessionStorage.removeItem(pendingInvite);
  try {
    const image = new Image();
    image.src = url;
    await Promise.all([image.decode(), import('../../recursos/jsqr-1.4.0.js')]);
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = globalThis.jsQR(pixels.data, pixels.width, pixels.height);
    const id = campaignId(code?.data || '');
    if (!id) throw Error();
    sessionStorage.setItem(pendingInvite, id);
    $('campaign-link').value = id;
    status('Invitación leída. Usa la cuenta invitada para abrir el cuaderno.');
  } catch {
    status('No se pudo leer una invitación de Estrato Aves. Fotografía el QR completo o pega su enlace.');
  } finally {
    URL.revokeObjectURL(url);
    toggleBusy(false);
  }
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
  $('campaign-open').disabled = working;
  $('scan-invite').disabled = working;
  $('choose-create').disabled = $('choose-join').disabled = working;
  $('campaign-connect').disabled = working || !config || !navigator.onLine;
  $('campaign-connect').textContent = connection?.ready ? 'Cambiar cuenta de Google' : 'Conectar Google Drive';
  $('campaign-create').disabled = working || !connection?.ready || !navigator.onLine;
  $('campaign-join').disabled = $('campaign-create').disabled;
  $('campaign-invite').hidden = !(activeCampaign?.owner && connection?.ready && connection.account === activeCampaign.account);
  $('campaign-invite').querySelector('button').disabled = working || !navigator.onLine;
  $('campaign-drive-link').hidden = !activeCampaign;
  if (activeCampaign) $('campaign-drive-link').href = 'https://drive.google.com/drive/folders/' + activeCampaign.id;
  $('campaign-account').textContent = connection?.ready ? 'Cuenta conectada · ' + connection.email : '';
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

export async function sendCampaign(upload, assignId) {
  if (!connection?.ready || connection.account !== activeCampaign.account) {
    paint();
    throw Error('Conecta en Campañas la misma cuenta de Google para enviar la salida pendiente.');
  }
  return connection.send(activeCampaign, upload, assignId);
}

function activateBook(key, nextPanel) {
  if (key === pilot) sessionStorage.setItem(legacyKey, '1');
  else sessionStorage.removeItem(legacyKey);
  registry.activate(key === pilot ? null : key);
  history.replaceState(null, '', '#' + nextPanel);
  location.reload();
}

async function renderInvitation(url) {
  const {default: qrcode} = await import('../../recursos/qrcode-generator.mjs');
  const code = qrcode(0, 'M');
  code.addData(url, 'Byte');
  code.make();
  const canvas = $('campaign-qr');
  const scale = 5;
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
  $('campaign-invitation').hidden = false;
}

export function setupCampaigns({openPanel, beforeSwitch, retry, firstBook}) {
  $('scan-invite').addEventListener('change', scanInvitation);
  $('campaigns-jump').addEventListener('click', () => {
    openPanel('campanas');
    choose('manage');
  });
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
      await connection.invite(activeCampaign, $('campaign-email').value.trim());
      const url = new URL(base);
      url.hash = 'campana=' + activeCampaign.id;
      await renderInvitation(url.href);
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
