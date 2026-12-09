import {authorizeDrive, campaignId, loadDriveSdk} from './drive.mjs';
import {bookKey, campaignRegistry, displayName} from './cuadernos.mjs';

const $ = id => document.getElementById(id);
const base = new URL('.', location.href);
const registry = campaignRegistry(base, localStorage, navigator.locks);
const pendingInvite = registry.key + ':invitacion';
const pilot = 'piloto';
const localName = 'Cuaderno local';
export const activeCampaign = registry.active();
export const campaignName = activeCampaign ? displayName(activeCampaign) : '';
export const isSumacoCampaign = /\bSumaco\b/i.test(campaignName);
let config;
let connection;
let loading = false;
let working = false;

export function activeBook() { return activeCampaign && bookKey(activeCampaign); }

function renderList() {
  const options = registry.list().map(item => new Option(displayName(item), bookKey(item)));
  const select = $('campaign-select');
  const selected = select.value;
  select.replaceChildren(new Option(localName, pilot), ...options);
  select.value = [...select.options].some(option => option.value === selected) ? selected : activeBook() || pilot;
}

function status(message) { $('campaign-status').textContent = message; }

export function readCampaignLink() {
  const id = campaignId(new URLSearchParams(location.hash.slice(1)).get('campana') || '');
  if (!id) return false;
  sessionStorage.setItem(pendingInvite, id);
  $('campaign-link').value = id;
  $('campanas').open = true;
  history.replaceState(null, '', '#exportar');
  return true;
}

function paint() {
  $('current-campaign').textContent = campaignName || localName;
  $('campaign-open').disabled = working;
  $('campaign-connect').disabled = working || !config || !navigator.onLine;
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
      status('La conexión para crear campañas está pendiente de configurar. Puedes seguir usando el cuaderno sin señal.');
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
  if (!navigator.onLine && !config) status('Puedes cambiar de cuaderno sin señal. Para conectar con Drive necesitas internet.');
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

export function setupCampaigns({openPanel, beforeSwitch, retry}) {
  $('campaigns-jump').addEventListener('click', () => {
    openPanel('exportar');
    $('campanas').open = true;
    $('campanas').scrollIntoView({block: 'start'});
  });
  $('campanas').addEventListener('toggle', () => {
    if ($('campanas').open) campaignPanelOpened();
  });
  renderList();
  paint();
  if (activeCampaign) $('campanas').open = true;
  if (!readCampaignLink() && sessionStorage.getItem(pendingInvite)) {
    $('campaign-link').value = sessionStorage.getItem(pendingInvite);
    $('campanas').open = true;
  }
  window.addEventListener('storage', event => {
    if (event.key === registry.key) renderList();
  });
  window.addEventListener('online', () => { paint(); if ($('campanas').open) campaignPanelOpened(); });
  window.addEventListener('offline', paint);

  $('campaign-open').addEventListener('click', async () => {
    const selected = $('campaign-select').value;
    if (selected === (activeBook() || pilot)) return;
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
      status(activeCampaign && connection.account !== activeCampaign.account
        ? 'Conectaste otra cuenta. Puedes crear una campaña con ella o volver a conectar la de este cuaderno.'
        : 'Drive conectado. Las salidas en cola de esta campaña se enviarán cuando tengas conexión.');
      retry();
    } catch (error) { status(error.message); }
    finally { toggleBusy(false); }
  });

  for (const [id, operation, confirmed] of [
    ['campaign-create', () => connection.create($('campaign-name').value.trim()), 'Campaña creada en tu Drive.'],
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
        const campaign = await operation();
        await registry.save(campaign);
        renderList();
        $('campaign-select').value = bookKey(campaign);
        if (id === 'campaign-join') sessionStorage.removeItem(pendingInvite);
        status(confirmed + ' Pulsa Abrir cuaderno para entrar.');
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
