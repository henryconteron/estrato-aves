import {localSpeciesCount, suggestBirds} from './sugerencias.mjs';
import {
  CERTAINTIES, ID_FIELDS, REVIEWS, MAX_PHOTOS, acknowledgeUpload, acknowledgeWithdrawal, enqueueUpload, openBook, readDraft, readWithdrawals,
  readOutbox, readRecords, readShared, recoverRecords, saveRecord, setArchived, sharedIds, writeDraft, observationTitle,
  reserveDriveFile, checkQueued, currentSelection, eraseNotebooks, unsentRecords, indexReceipt, rememberDelivery, replaceQueued,
  APP_VERSION, sentVersions, sensitiveReason, SENSITIVE_FIELDS, deliveryStates, BREEDING, FLYING, AGE_FIELDS, PROTOCOLS, CONDITIONS,
  HABITAT, autoSend, setAutoSend, readPlan, savePlan, ACTIVITIES, DISTANCES, COUNT_WINDOWS, HEIGHTS, SEXES, MARKS, SITES, THREATS,
} from './cuaderno.mjs';
import {guia} from './guia.mjs';
import {compressPhoto, download, makeBackup, makeGpsPackage, readAudio, readBackup, packageVersions, selectFromPackage, packageDigest} from './archivos.mjs';
import {pullCampaignMap} from './src/campanas/mapa.mjs';
import {setupPlan,encodePlan} from './plan.mjs';
import {setupOrtho} from './ortofoto.mjs';
import {readOrthoFile,saveOrthoFile} from './cuaderno.mjs';
import {mountMap} from './mapa.mjs';
import {averageFixes} from './gps.mjs';
import {pullSharedMap} from './sincronizar_mapa.mjs';
import {deliverPackage} from './envio.mjs';
import {apiFetch, google} from './google.mjs';
import {enableLegacyBook, legacyOpen, activeBook, activeCampaign, campaignName, isSumacoCampaign, readCampaignLink, sendCampaign, mapConnection, authorizeLayers, driveReady, alreadyUploaded, setupCampaigns, historicalPackage, campaignPackages} from './src/campanas/panel.mjs';

const $ = id => document.getElementById(id);
const form = $('observation');
const state = {db: null, records: [], editing: null, photos: [], audio: null, epoch: 0, dirty: false, busy: false,
  outbox: [], withdrawals: [], sending: false, sendAgain: false, driveNotice: '', shared: null, downloadingMap: false, pullAgain: false};
// Fields of the sampling event. They are repeated on every record until a new event starts.
const EVENT_KEYS = ['route', 'team', 'visit', 'observer', 'observers', 'protocol', 'startTime', 'minutes', 'distanceKm',
  'complete', ...Object.keys(CONDITIONS)];
// Optional coded fields of one detection or site; empty values are not stored.
const CODED_KEYS = ['distanceBand', 'countWindow', 'activity', 'flightDirection', 'flightHeight', 'sex', 'breeding', 'marked',
  'markCode', 'siteType', 'threat', ...Object.keys(HABITAT)];
const BIRD_ONLY = new Set(['distanceBand', 'countWindow', 'activity', 'flightDirection', 'flightHeight', 'sex', 'breeding',
  'marked', 'markCode', ...Object.keys(AGE_FIELDS)]);
const formKeys = ['kind', 'observed', 'name', 'scientific', 'certainty', 'count',
  'detection', 'identification', 'notes', 'lat', 'lon', 'accuracy', 'altitude', 'altitudeAccuracy',
  'coordSource', 'gpsSamples', 'point', ...EVENT_KEYS, ...CODED_KEYS, ...Object.keys(AGE_FIELDS), ...Object.keys(ID_FIELDS)];
const PROTOCOL_HELP = {
  punto: 'Cuenta desde el mismo lugar durante un tiempo fijo (5 o 10 min). Anota la distancia de cada ave y en qué minuto la detectaste.',
  recorrido: 'Avanza por el sendero anotando lo que detectas. Registra la duración y la distancia recorrida.',
  mirador: 'Observa rapaces o un dormidero desde un punto con vista amplia. Anota la hora de cada detección, la edad y hacia dónde vuela.',
  incidental: 'Observación fuera de un conteo. No sirve para estimar abundancia, pero sí como registro de presencia.',
};
const GPS_WINDOW = 20000;
const GPS_GOOD = 10;
const GPS_WARN = 30;
const mediaUrls = [];
const displayTime = new Intl.DateTimeFormat('es-EC', {dateStyle: 'medium', timeStyle: 'short'});
const fieldDate = new Intl.DateTimeFormat('es-EC', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});

function showFieldDate() {
  const value = new Date($('observed').value);
  $('field-date').textContent = !state.started ? 'Al iniciar la observación' :
    Number.isFinite(value.getTime()) ? fieldDate.format(value) : 'Revisa la fecha';
}
let draftTimer;
let retryTimer;
let map;
let usingMicrophone = false;
let recorder;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const node = element('button', label, 'btn subtle');
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function showMessage(text, isError = false, action = null) {
  const target = $('message');
  target.replaceChildren(document.createTextNode(text));
  if (action) target.append(button(action.label, action.run));
  target.classList.toggle('error', isError);
  target.hidden = false;
  if (isError && matchMedia('(max-width: 740px)').matches) target.scrollIntoView({block: 'start'});
}

function report(error) {
  const text = error?.name === 'QuotaExceededError'
    ? 'El navegador se quedó sin espacio. Exporta un respaldo antes de liberar almacenamiento.'
    : error?.message || 'La operación no se pudo completar.';
  showMessage(text, true);
}

function openPanel(id, focus = true) {
  if (usingMicrophone && id !== 'registro') {
    history.replaceState(null, '', '#registro');
    showMessage('Termina la grabación antes de cambiar de sección.');
    return;
  }
  if (!activeCampaign && !legacyOpen) id = 'campanas';
  const known = $(id)?.hasAttribute('data-view');
  if (!known) id = 'registro';
  if (location.hash !== '#' + id) {
    if (focus && known) history.pushState(null, '', '#' + id);
    else history.replaceState(null, '', '#' + id);
  }
  // The form's GPS reading belongs to the open record; it also frees the receiver for the map.
  if (id !== 'registro' && gpsWatch !== null) stopGPS();
  if (focus && $(id).hidden) $('message').hidden = true;
  document.querySelectorAll('[data-view]').forEach(view => { view.hidden = view.id !== id; });
  document.querySelectorAll('[data-panel]').forEach(tab => {
    if (tab.dataset.panel === id) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  if (id === 'fichas') renderRecords();
  if (id === 'exportar') { renderExport(); renderDrive(); }
  if (id === 'mapa') {
    map?.show();
    updateSharedMap();
  }
  document.title = [$(id).querySelector('h1').textContent, campaignName, 'Estrato Aves'].filter(Boolean).join(' · ');
  if (focus) {
    const title = $(id).querySelector('h1');
    title.tabIndex = -1;
    title.focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
}

function localDate(iso) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function currentDraft() {
  const fields = Object.fromEntries(formKeys.map(key => [key, $(key).value]));
  return {fields, started: state.started, carry: state.editing ? state.carry : null, autoScientific: Boolean(autoScientific), restricted: $('restricted').checked, photos: state.photos.slice(), audio: state.audio,
    editing: state.editing, dirty: state.dirty};
}

async function storeDraft() {
  if (!state.db) return;
  const epoch = state.epoch;
  await writeDraft(state.db, currentDraft());
  if (epoch === state.epoch && state.dirty) $('draft-status').textContent = 'Borrador guardado';
}

// The save bar offers a shortcut to the first missing field, including collapsed sections.
function firstMissing() {
  return Array.from(form.elements).find(el => el.willValidate &&
    (!el.validity.valid || (el.required && !el.value.trim())));
}

function renderNext() {
  const count = [...Object.keys(HABITAT), 'threat'].filter(key => $(key).value).length;
  $('habitat-count').textContent = count ? ' · ' + count : '';
  const field = firstMissing();
  const next = $('next-field');
  next.hidden = !field;
  if (!field) return;
  const labels = {route:'Recorrido', detection:'Detección', lat:'Ubicación', lon:'Longitud',
    minutes:'Duración', notes:'Notas', observed:'Hora'};
  const label = labels[field.id] || field.labels?.[0]?.textContent.replace('*','').trim() || 'campo';
  next.textContent = (field.value.trim() ? 'Revisa ' : field.id === 'notes' ? 'Faltan ' : 'Falta ') + label.toLocaleLowerCase('es');
}

function goToField(field) {
  if (!field) return;
  for (let el = field.parentElement; el && el !== form; el = el.parentElement) {
    if (el.tagName === 'DETAILS') el.open = true;
  }
  const target = field.hasAttribute('data-chips') ? field.nextElementSibling.querySelector('button') :
    field.id === 'lat' && !$('lon').value ? $('gps') : field;
  target.focus({preventScroll: true});
  target.scrollIntoView({block:'center'});
}

$('next-field').addEventListener('click', () => goToField(firstMissing()));

function changed() {
  renderNext();
  if (!state.db) return;
  state.dirty = true;
  $('draft-status').textContent = 'Guardando borrador…';
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => storeDraft().catch(report), 180);
}

function chooseKind() {
  const bird = $('kind').value === 'ave';
  const noDetection = $('kind').value === 'sin_deteccion';
  const protocol = $('protocol').value;
  $('bird-fields').disabled = !bird;
  $('bird-fields').hidden = !bird;
  if (!bird && !noDetection) $('habitat-details').open = true;
  $('no-detection-hint').hidden = !noDetection;
  const durationSlot = $(noDetection ? 'no-detection-hint' : 'duration-home');
  if ($('duration-field').parentElement !== durationSlot) durationSlot.append($('duration-field'));
  $('minutes').required = noDetection;
  $('duration-home').hidden = noDetection;
  $('notes').required = $('kind').value === 'habitat';
  const mode = $('detection').value;
  const result = $('revision_id').value;
  $('traits-hint').hidden = Boolean(mode);
  for (const [section, visible] of [
    ['visual-traits', mode === 'visual' || mode === 'visual_y_auditiva'],
    ['sound-traits', mode === 'auditiva' || mode === 'visual_y_auditiva'],
    ['review-fields', Boolean(result)], ['review-name', Boolean(result) && result !== 'inconclusa'],
    ['window-field', protocol === 'punto'], ['distance-field', protocol === 'recorrido'],
    ['direction-field', FLYING.has($('activity').value)], ['height-field', FLYING.has($('activity').value)],
    ['mark-code-field', Boolean($('marked').value) && $('marked').value !== 'no'],
  ]) {
    $(section).hidden = !visible;
    for (const field of $(section).querySelectorAll('input, textarea, select')) {
      field.disabled = !visible;
      if (section.startsWith('review-')) field.required = visible;
    }
  }
  $('protocol-help').textContent = PROTOCOL_HELP[protocol] || '';
  const poor = $('rain').value === '1' || $('fog').value === '1' || Number($('wind').value) >= 2 || $('noise').value === '2';
  $('conditions-warning').hidden = !poor;
  showEventSummary();
  showSensitivity();
}

function optionText(id) {
  const select = $(id);
  return select.value ? select.selectedOptions[0].textContent : '';
}

function showEventSummary() {
  const parts = [optionText('protocol'), $('visit').value && 'Visita ' + $('visit').value,
    $('observer').value, $('startTime').value && 'desde ' + $('startTime').value, $('minutes').value && $('minutes').value + ' min',
    $('distanceKm').value && !$('distance-field').hidden && $('distanceKm').value + ' km',
    ...['rain', 'wind'].map(key => $(key).value && CONDITIONS[key][0] + ': ' + optionText(key).toLowerCase())];
  $('event-summary').textContent = parts.filter(Boolean).join(' · ') || 'Protocolo, equipo y condiciones';
}

function sensitivityValues() {
  const values = Object.fromEntries(SENSITIVE_FIELDS
    .map(key => [key, $(key).disabled || $(key).closest('[hidden]') ? '' : $(key).value]));
  if ($('kind').value !== 'ave') values.name = values.scientific = values.breeding = values.marked = '';
  return values;
}

function showSensitivity() {
  const reason = sensitiveReason(sensitivityValues());
  $('restricted-reason').hidden = !reason;
  $('restricted-reason').textContent = reason ? 'La ubicación se reserva porque ' + reason + '.' : '';
  return reason;
}

function eventValues(source) {
  return Object.fromEntries(EVENT_KEYS.map(key => [key, source[key] == null ? '' : String(source[key])]));
}

function applyDraft(draft, carry = {}) {
  clearTimeout(draftTimer);
  stopGPS();
  state.epoch++;
  state.comparing = false;
  form.reset();
  $('comparison-results').replaceChildren();
  $('comparison-status').textContent = '';
  $('observed').value = localDate();
  for (const key of EVENT_KEYS) $(key).value = carry[key] || '';
  if (draft) {
    for (const key of formKeys) {
      if (typeof draft.fields?.[key] === 'string') $(key).value = draft.fields[key];
    }
    $('restricted').checked = Boolean(draft.restricted);
  }
  const match = catalogSpecies($('name').value);
  autoScientific = match?.scientific === $('scientific').value && draft?.autoScientific !== false ? match.scientific : '';
  state.photos = draft?.photos || [];
  state.audio = draft?.audio || null;
  $('audio-file').closest('details').open = false;
  $('audio-status').textContent = '';
  state.editing = draft?.editing || null;
  state.started = Boolean(state.editing || (draft?.started ?? draft?.dirty));
  state.carry = state.editing ? (draft?.carry ?? state.carry) : null;
  $('legacy-certainty').disabled = $('legacy-certainty').hidden = $('certainty').value !== 'confirmada';
  $('propuesta-id').open = Boolean($('scientific').value || $('comparacion').value || $('identification').value);
  $('demography').open = ['sex', 'breeding', 'marked', ...Object.keys(AGE_FIELDS)].some(key => $(key).value);
  $('traits').open = ['silueta', 'plumaje', 'conducta', 'timbre', 'voz', 'condiciones'].some(key => $(key).value);
  $('revision-ave').open = Boolean($('revision_id').value);
  $('event-details').open = false;
  $('habitat-details').open = Boolean($('threat').value || Object.keys(HABITAT).some(key => $(key).value));
  state.dirty = Boolean(draft?.dirty);
  $('gps-status').textContent = 'Coordenadas decimales WGS84.';
  $('form-title').textContent = state.editing ? 'Editar ficha' : 'Nueva ficha';
  $('field-meta').open = false;
  showFieldDate();
  $('cancel-edit').hidden = !state.editing;
  $('new-event').disabled = state.busy || Boolean(state.editing);
  $('save-object').textContent = state.editing ? ' cambios' : ' ficha';
  $('clear-form').hidden = !state.started || Boolean(state.editing);
  $('draft-status').textContent = state.dirty ? 'Borrador recuperado' : 'En este dispositivo';
  chooseKind();
  if (draft) autoReserve();
  paintChips();
  renderNext();
  renderMedia();
}

// Opening a notebook, adjusting the route or saving the last bird must not timestamp the next one.
function beginObservation(source) {
  if (state.started || state.editing) return;
  state.started = true;
  $('clear-form').hidden = false;
  if (source !== 'observed') $('observed').value = localDate();
  showFieldDate();
  if (!['gps', 'lat', 'lon'].includes(source)) autoStartGPS();
}

function renderMedia() {
  for (const url of mediaUrls.splice(0)) URL.revokeObjectURL(url);
  const target = $('media');
  target.replaceChildren();
  for (const [index, photo] of state.photos.entries()) {
    const item = element('div');
    const image = element('img');
    image.alt = 'Foto ' + (index + 1) + ' de la ficha';
    image.src = URL.createObjectURL(photo);
    mediaUrls.push(image.src);
    const remove = button('Quitar', () => {
      state.photos.splice(index, 1);
      changed();
      renderMedia();
    });
    remove.setAttribute('aria-label', 'Quitar foto ' + (index + 1));
    remove.disabled = state.busy;
    item.append(image, remove);
    target.append(item);
  }
  if (state.audio) {
    const item = element('div', '', 'audio-preview');
    const audio = element('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = URL.createObjectURL(state.audio.blob);
    mediaUrls.push(audio.src);
    const remove = button('Quitar audio', () => {
      state.audio = null;
      $('audio-status').textContent = '';
      changed();
      renderMedia();
    });
    remove.disabled = state.busy;
    item.append(audio, remove);
    target.append(item);
  }
  $('photo-count').textContent = state.photos.length + ' de ' + MAX_PHOTOS + ' fotos';
  $('audio-label').textContent = state.audio ? 'Cambiar audio' : 'Adjuntar audio';
  $('audio').disabled = $('audio-file').disabled = state.busy;
  $('record-audio').disabled = state.busy && recorder?.state !== 'recording';
  $('camera').disabled = $('photos').disabled = state.busy || state.photos.length >= MAX_PHOTOS;
}

function setBusy(value) {
  state.busy = value;
  $('save').disabled = value || !state.db;
  $('clear-form').disabled = $('cancel-edit').disabled = value;
  $('new-event').disabled = value || Boolean(state.editing);
  $('load-example').disabled = $('export-backup').disabled = $('import-backup').disabled = value || !state.db;
  renderMedia();
  renderExport();
}

async function addPhotos(input) {
  const files = [...input.files];
  input.value = '';
  if (state.busy || !files.length) return;
  setBusy(true);
  try {
    const slots = MAX_PHOTOS - state.photos.length;
    const added = [];
    const errors = [];
    for (const file of files.slice(0, slots)) {
      try { added.push(await compressPhoto(file)); } catch (error) { errors.push(error.message); }
    }
    state.photos.push(...added);
    if (added.length) {
      beginObservation('photos');
      state.dirty = true;
      await storeDraft();
    }
    if (files.length > slots) errors.push('Se permiten hasta tres fotos por ficha.');
    if (errors.length) showMessage(errors.join(' '), true);
  } catch (error) {
    report(error);
  } finally {
    setBusy(false);
  }
}

let gpsWatch = null;
let gpsTimer = null;

function stopGPS() {
  if (gpsWatch !== null) navigator.geolocation.clearWatch(gpsWatch);
  clearTimeout(gpsTimer);
  gpsWatch = gpsTimer = null;
  $('gps').textContent = 'Usar GPS';
}

function showFix(result, finished) {
  $('lat').value = result.lat.toFixed(7);
  $('lon').value = result.lon.toFixed(7);
  $('accuracy').value = result.accuracy.toFixed(1);
  $('altitude').value = result.altitude === null ? '' : result.altitude.toFixed(0);
  $('altitudeAccuracy').value = result.altitudeAccuracy === null ? '' : result.altitudeAccuracy.toFixed(1);
  $('coordSource').value = 'gps';
  $('gpsSamples').value = String(result.samples);
  const altitude = result.altitude === null ? 'sin altitud' : 'altitud ' + result.altitude.toFixed(0) + ' m';
  const text = (finished ? 'Posición promediada' : 'Promediando') + ' con ' + result.samples + ' lectura(s). Precisión ' +
    result.accuracy.toFixed(1) + ' m, ' + altitude + '.';
  const warning = result.accuracy > GPS_WARN ? ' Precisión baja: busca un claro o espera más lecturas.' : '';
  $('gps-status').textContent = text + warning;
  $('gps-status').classList.toggle('warn', Boolean(warning));
  changed();
}

function takeGPS() {
  if (gpsWatch !== null) {
    stopGPS();
    return;
  }
  if (!navigator.geolocation || !window.isSecureContext) {
    $('gps-status').textContent = 'GPS disponible desde HTTPS o en localhost. También puedes escribir las coordenadas.';
    return;
  }
  beginObservation('gps');
  const epoch = state.epoch;
  const fixes = [];
  $('gps').textContent = 'Detener GPS';
  $('gps-status').textContent = 'Buscando posición… Mantén el teléfono quieto unos segundos.';
  const finish = () => {
    stopGPS();
    if (epoch === state.epoch && fixes.length) showFix(averageFixes(fixes), true);
  };
  gpsWatch = navigator.geolocation.watchPosition(({coords}) => {
    if (epoch !== state.epoch) { stopGPS(); return; }
    fixes.push({latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy,
      altitude: coords.altitude, altitudeAccuracy: coords.altitudeAccuracy});
    showFix(averageFixes(fixes), false);
    if (fixes.length >= 5 && Math.min(...fixes.map(fix => fix.accuracy)) <= GPS_GOOD) finish();
  }, error => {
    if (epoch !== state.epoch) return;
    if (fixes.length) { finish(); return; }
    stopGPS();
    $('gps-status').textContent = error.code === 1
      ? 'Permite la ubicación en el navegador o escribe las coordenadas.'
      : 'GPS sin posición. Prueba con cielo abierto o escribe las coordenadas.';
  }, {enableHighAccuracy: true, timeout: 30000, maximumAge: 0});
  gpsTimer = setTimeout(finish, GPS_WINDOW);
}

async function autoStartGPS() {
  const epoch = state.epoch;
  try {
    const permission = await navigator.permissions?.query({name: 'geolocation'});
    if (epoch === state.epoch && permission?.state === 'granted' && gpsWatch === null && !$('lat').value && !$('lon').value && !state.editing) takeGPS();
  } catch { /* Some browsers do not expose the geolocation permission. */ }
}

function collectRecord() {
  const values = currentDraft().fields;
  const bird = values.kind === 'ave';
  const previous = state.editing;
  const number = key => values[key] === '' ? null : Number(values[key]);
  return {
    uid: previous?.uid || crypto.randomUUID(),
    revision: (previous?.revision || 0) + 1,
    updatedAt: new Date().toISOString(),
    observedAt: previous?.observedAt && localDate(previous.observedAt) === values.observed
      ? previous.observedAt : new Date(values.observed).toISOString(),
    kind: values.kind, route: values.route.trim(), team: values.team.trim(), minutes: number('minutes'),
    name: bird ? values.name.trim() : '', scientific: bird ? values.scientific.trim() : '',
    certainty: bird ? values.certainty : '', detection: bird ? values.detection : '',
    identification: bird ? values.identification.trim() : '', count: bird ? number('count') : null,
    ...Object.fromEntries(Object.keys(ID_FIELDS).filter(key => bird && !$(key).disabled && values[key].trim())
      .map(key => [key, values[key].trim()])),
    lat: number('lat'), lon: number('lon'), accuracy: number('accuracy'),
    altitude: number('altitude'), altitudeAccuracy: number('altitudeAccuracy'),
    coordSource: values.coordSource || (previous ? undefined : 'manual'), gpsSamples: number('gpsSamples'),
    visit: values.visit.trim(), point: values.point.trim(), observer: values.observer.trim(), appVersion: APP_VERSION,
    notes: values.notes.trim(), restricted: $('restricted').checked,
    archived: previous?.archived || false, photos: state.photos.slice(), audio: state.audio,
    ...protocolValues(values, bird),
  };
}

// Optional protocol fields: only visible, filled values are stored.
function protocolValues(values, bird) {
  const result = {};
  const visible = key => !$(key).disabled && !$(key).closest('[hidden]') && (bird || !BIRD_ONLY.has(key));
  for (const key of ['protocol', 'startTime', 'complete', ...Object.keys(CONDITIONS), ...CODED_KEYS]) {
    if (values[key].trim() && visible(key)) result[key] = values[key].trim();
  }
  for (const key of ['distanceKm', 'observers', ...Object.keys(AGE_FIELDS)]) {
    if (values[key] !== '' && visible(key)) result[key] = Number(values[key]);
  }
  const ages = Object.keys(AGE_FIELDS).reduce((sum, key) => sum + (result[key] || 0), 0);
  if (bird && ages && values.count === '') result.count = ages;
  return result;
}

async function submit(event) {
  event.preventDefault();
  if (!state.db || state.busy) return;
  if (firstMissing()) { goToField(firstMissing()); return; }
  clearTimeout(draftTimer);
  setBusy(true);
  form.inert = true;
  try {
    const record = collectRecord();
    const expected = record.kind === 'ave' && catalogSpecies(record.name);
    if (expected && record.scientific && normalize(expected.scientific) !== normalize(record.scientific) &&
        !confirm('El catálogo asocia ' + expected.name + ' con ' + expected.scientific +
          '. ¿Conservar el nombre científico escrito a mano «' + record.scientific + '»?')) {
      $('propuesta-id').open = true;
      await storeDraft();
      return;
    }
    if (sensitiveReason(record)) record.restricted = true;
    const prior = state.records.find(row => row.uid === record.uid);
    const wasQueued = prior && deliveryStates([prior], state.outbox).get(record.uid) === 'en_cola';
    const shared = prior && sentVersions(state.outbox.filter(row => !row.blob || row.driveId)).has(record.uid);
    const carry = state.editing && state.carry ? state.carry : eventValues(currentDraft().fields);
    await saveRecord(state.db, record, state.editing?.revision || 0, {fields: carry});
    state.carry = null;
    applyDraft(null, carry);
    const automatic=await queueCurrent(record);
    $('draft-status').textContent = 'Ficha guardada';
    showMessage('Ficha guardada en este dispositivo.' + (record.restricted ? ' Ubicación reservada.' : '') +
      (automatic || (wasQueued ? ' La revisión anterior queda fuera de la cola. Pulsa Enviar para compartir los cambios.' : '')) +
      (shared && record.restricted ? ' Revisa quién tiene acceso a copias anteriores en Drive y QGIS.' : ''), false,
      {label: 'Ver mis fichas', run: () => openPanel('fichas')});
    if (matchMedia('(max-width: 740px)').matches) window.scrollTo(0, 0);
    await refresh();
    drainOutbox();
  } catch (error) {
    report(error);
    if (state.dirty) await storeDraft().catch(report);
  } finally {
    form.inert = false;
    setBusy(false);
  }
}

let autoScientific = '';
function catalogSpecies(name) {
  return guia.find(entry => normalize(entry.name) === normalize(name));
}

function normalize(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function matches(query, text) {
  const candidate = normalize(text);
  return normalize(query).split(/\s+/).every(word => candidate.includes(word));
}

function reference(label, url) {
  const link = element('a', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function useSuggestion(bird) {
  if (!state.db || state.busy) return;
  beginObservation('name');
  $('kind').value = 'ave';
  $('name').value = bird.name;
  $('scientific').value = autoScientific = bird.scientific;
  $('certainty').value = 'por_revisar';
  $('identification').value = 'Comparación de rasgos · Estrato Aves';
  $('propuesta-id').open = true;
  if (bird.restricted) $('restricted').checked = true;
  chooseKind();
  paintChips();
  autoReserve();
  changed();
  $('name').focus();
}

function renderComparison() {
  if (!state.comparing || $('kind').value !== 'ave') return;
  const results = $('comparison-results');
  results.replaceChildren();
  const status = $('comparison-status');
  if (!$('detection').value) {
    status.textContent = 'Primero indica si la viste, la oíste o ambas cosas.';
    return;
  }
  const {candidates, prompt} = suggestBirds(currentDraft().fields);
  status.textContent = candidates.length
    ? (candidates.length === 1 ? 'Una especie para comparar.' : candidates.length + ' especies para comparar.')
    : 'Los rasgos anotados aún no distinguen una candidata del catálogo. ' + prompt;
  for (const {bird, matched, visual, auditory} of candidates) {
    const item = element('article', '', 'comparison-bird');
    item.append(element('h3', bird.name), element('i', bird.scientific),
      element('p', 'Coincide con tu descripción · ' + matched.join(' · ')));
    if (auditory) item.append(element('p', bird.escuchar));
    if (visual) item.append(element('p', bird.compare));
    item.append(reference(bird.sourceName, bird.source));
    item.append(button('Usar como propuesta por revisar', () => useSuggestion(bird)));
    results.append(item);
  }
}

function edit(record) {
  if (state.busy) return;
  if (state.dirty && (state.started || state.editing || $('point').value) && !window.confirm('¿Cambiar de ficha y descartar el borrador abierto?')) return;
  if (!state.editing) state.carry = eventValues(currentDraft().fields);
  const fields = Object.fromEntries(formKeys.map(key => [key, String(record[key] ?? '')]));
  fields.observed = localDate(record.observedAt);
  applyDraft({fields, restricted: record.restricted, photos: record.photos, audio: record.audio, editing: {
    uid: record.uid, revision: record.revision, archived: record.archived, observedAt: record.observedAt,
  }});
  storeDraft().catch(report);
  openPanel('registro');
}

const DELIVERY = {pendiente: 'Sin enviar', en_cola: 'En cola', enviada: 'Enviada'};
const recordUrls = [];

function tracksDelivery() {
  return Boolean(activeCampaign || google);
}

function recordFacts(record) {
  return [record.count ? record.count + ' ave(s)' : '', DISTANCES[record.distanceBand], ACTIVITIES[record.activity],
    record.flightDirection && 'hacia ' + record.flightDirection, BREEDING[record.breeding] && 'Reproducción ' + record.breeding,
    MARKS[record.marked] && record.marked !== 'no' && MARKS[record.marked], SITES[record.siteType], THREATS[record.threat],
    ...Object.entries(HABITAT).map(([key, [, options]]) => options[record[key]]),
    record.minutes ? record.minutes + ' min' : '', record.audio ? 'Audio' : '',
    record.restricted ? 'Ubicación reservada' : ''].filter(Boolean).join(' · ');
}

async function archive(record, archived) {
  try {
    await setArchived(state.db, record.uid, archived);
    await refresh();
    const automatic=await queueCurrent(state.records.find(r=>r.uid===record.uid));
    drainOutbox();
    if (automatic) {showMessage((archived?'Ficha archivada.':'Ficha recuperada.')+automatic);return;}
    if (archived) showMessage(activeCampaign && sentVersions(state.outbox).has(record.uid)
      ? 'Ficha archivada. Pulsa Enviar para actualizar QGIS. Las copias previas se conservan.' : 'Ficha archivada.', false, {label: 'Deshacer', run: () => archive(record, false)});
    else showMessage('Ficha recuperada.');
  } catch (error) { report(error); }
}

function renderRecords() {
  const root = $('records');
  const showingArchived = $('show-archived').checked;
  const route = $('filter-route').value;
  const search = $('search').value;
  const delivery = deliveryStates(state.records, state.outbox);
  const status = $('filter-status').value;
  $('filter-status').parentElement.hidden = !tracksDelivery();
  const records = state.records.filter(record => record.archived === showingArchived &&
    (!route || record.route === route) && (!status || !tracksDelivery() || delivery.get(record.uid) === status) &&
    matches(search, [record.name, record.scientific, record.route, record.team, record.notes,
      ...Object.keys(ID_FIELDS).map(key => record[key])].join(' ')));
  for (const url of recordUrls.splice(0)) URL.revokeObjectURL(url);
  root.replaceChildren();
  $('list-summary').textContent = records.length + (records.length === 1 ? ' ficha en esta vista.' : ' fichas en esta vista.');
  for (const record of records) {
    const card = element('article', '', 'card record');
    const header = element('div', '', 'record-top');
    const title = observationTitle(record);
    const heading = element('div', '', 'record-heading');
    if (record.photos.length) {
      const thumb = element('img', '', 'thumb');
      thumb.src = URL.createObjectURL(record.photos[0]);
      thumb.alt = '';
      recordUrls.push(thumb.src);
      heading.append(thumb);
    }
    heading.append(element('h2', title));
    header.append(heading);
    const tags = element('div', '', 'tags');
    if (record.kind === 'ave') tags.append(element('span', REVIEWS[record.revision_id] || CERTAINTIES[record.certainty], 'tag'));
    if (tracksDelivery() && !record.archived) {
      const sent = delivery.get(record.uid);
      tags.append(element('span', DELIVERY[sent], 'tag delivery ' + sent));
    }
    header.append(tags);
    card.append(header);
    if (record.revision_id) {
      const proposal = [record.name, record.scientific].filter(Boolean).join(' · ');
      if (proposal) card.append(element('p', 'Propuesta de campo · ' + proposal, 'hint'));
    } else if (record.scientific && title !== record.scientific) card.append(element('i', record.scientific));
    card.append(element('p', [record.route, record.visit && 'Visita ' + record.visit, record.point && 'Punto ' + record.point,
      record.observer, record.team, displayTime.format(new Date(record.observedAt))].filter(Boolean).join(' · '), 'hint'));
    const detail = recordFacts(record);
    if (detail) card.append(element('p', detail, 'hint'));
    if (record.notes) card.append(element('p', record.notes, 'notes'));
    const actions = element('div', '', 'actions');
    actions.append(button(record.photos.length || record.audio ? 'Editar y ver evidencia' : 'Editar', () => edit(record)));
    const toggle = button(record.archived ? 'Recuperar' : 'Archivar', () => archive(record, !record.archived));
    toggle.className = 'btn quiet';
    actions.append(toggle);
    card.append(actions);
    root.append(card);
  }
  if (!records.length) {
    const empty = element('div', '', 'empty-state');
    const filtered = search || route || status || showingArchived;
    empty.append(element('p', filtered ? 'No hay fichas que coincidan con la búsqueda.' : 'Aún no hay fichas en este cuaderno.'));
    if (!filtered) empty.append(button('Registrar la primera ficha', () => openPanel('registro')));
    root.append(empty);
  }
}

function setRoutes(select, routes) {
  const current = select.value;
  select.replaceChildren(new Option('Todos los recorridos', ''), ...routes.map(route => new Option(route)));
  if (routes.includes(current)) select.value = current;
}

async function refresh() {
  state.records = (await readRecords(state.db)).sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  const active = state.records.filter(record => !record.archived);
  const routes = records => [...new Set(records.map(record => record.route))].sort((a, b) => a.localeCompare(b, 'es'));
  const activeRoutes = routes(active);
  $('record-count').textContent = active.length;
  $('routes').replaceChildren(...[...new Set([...activeRoutes, ...(state.plannedRoutes || [])])].map(route => new Option(route)));
  setRoutes($('filter-route'), routes(state.records));
  setRoutes($('export-route'), activeCampaign ? routes(exportSelection(state.records, true, state.outbox, '').selected) : activeRoutes);
  renderRecords();
  renderExport();
  map?.update(state.records, state.shared?.records || [], state.shared);
}

function renderMapStatus(message = '') {
  const cache = state.shared;
  if (activeCampaign) {
    $('map-refresh').textContent=driveReady() || !navigator.onLine ? 'Actualizar desde Drive' : 'Conectar Drive';
    $('publish-plan').hidden=!activeCampaign.owner;
    const own=new Set(state.records.map(r=>r.uid));
    const received=cache?.records.filter(r=>!own.has(r.uid)).length || 0;
    const sharedCount = received === 0 ? 'Aún no hay fichas de otros dispositivos' :
      received === 1 ? '1 ficha del equipo guardada aquí' : received + ' fichas del equipo guardadas aquí';
    const last = cache ? sharedCount + ' · ' + displayTime.format(new Date(cache.syncedAt)) :
      'Verás tus fichas y las que comparta el equipo al sincronizar.';
    $('map-status').textContent=[message || (!navigator.onLine ? 'Sin señal.' : !driveReady() ? 'Conecta tu cuenta para ver novedades.' : ''), last].filter(Boolean).join(' ');
    return;
  }
  const last = cache ? cache.records.length + ' fichas de Drive guardadas para usar sin señal. ' +
    'Última actualización: ' + displayTime.format(new Date(cache.syncedAt)) :
    'Aún falta descargar las fichas de Drive para consultarlas sin señal.';
  $('map-status').textContent = [message, last].filter(Boolean).join(' ');
}

async function updateSharedMap(force=false) {
  if (!state.db) return;
  if (state.publishing) return;
  if (state.downloadingMap) { state.pullAgain = true; return; }
  if (!navigator.onLine || activeCampaign && !driveReady()) {
    renderMapStatus();
    return;
  }
  state.downloadingMap = true;
  $('map-refresh').disabled = true;
  renderMapStatus('Consultando Drive…');
  try {
    if (activeCampaign) {
      const connection=mapConnection(), messages=[];
      try {
        const meta=await connection.campaignMap(activeCampaign);
        const info=await state.planner?.receive(meta,()=>connection.downloadMap(activeCampaign,meta),force===true);
        if (info) messages.push(info);
      } catch (e) { messages.push(e.message); }
      try {
        state.shared=await pullCampaignMap(state.db,connection,activeCampaign);
        map?.update(state.records,state.shared.records,state.shared);
      } catch (e) { messages.push(e.message); }
      renderMapStatus(messages.join(' '));
    } else {
      state.shared = await pullSharedMap(state.db, safe => {
        state.shared = safe;
        map?.update(state.records, safe.records, safe);
      });
      map?.update(state.records, state.shared.records, state.shared);
      renderMapStatus();
    }
  } catch {
    renderMapStatus('Drive no está disponible en este momento.');
  } finally {
    $('map-refresh').disabled = !navigator.onLine;
    state.downloadingMap = false;
    if (state.pullAgain) {
      state.pullAgain = false;
      updateSharedMap();
    }
  }
}

$('pick-layers').onclick=async()=>{
  const status=$('layer-status');
  if (!navigator.onLine) {status.textContent='Necesitas conexión para autorizar mapas.';return;}
  if (!driveReady()) { $('campaigns-jump').click();return; }
  $('pick-layers').disabled=true;
  status.textContent='Elige los archivos en la carpeta de la campaña.';
  try {
    const layers=await authorizeLayers();
    if (!layers) {status.textContent='Selección cancelada.';return;}
    if (layers.plan) await updateSharedMap(true);
    status.textContent=layers.ortho ? 'Ortofoto autorizada. Pulsa Descargar de Drive para guardar una copia.' :
      'Plan autorizado. Para acceder a la ortofoto, selecciónala también en Drive.';
    if (layers.ortho) $('ortho-panel').open=true;
  } catch(error) { status.textContent=error.message; }
  finally { $('pick-layers').disabled=false; }
};

$('publish-plan').onclick=async()=>{
  const plan=state.planner?.current(), status=$('plan-status');
  if (!plan) { status.textContent='Carga primero un plan de QGIS.';return; }
  if (!navigator.onLine) { status.textContent='El plan está guardado aquí. Conéctate para compartirlo.';return; }
  if (!driveReady()) { openPanel('campanas');return; }
  const buttons=['publish-plan','plan-file','plan-remove'].map($);
  buttons.forEach(b=>b.disabled=true);
  state.publishing=true;
  try {
    const drive=mapConnection();
    const saved=await drive.publishMap(activeCampaign,encodePlan(plan),prior=>confirm(
      (prior?'¿Reemplazar el plan':'¿Compartir el plan')+' de «'+activeCampaign.name+'»? Todos los invitados podrán guardarlo sin señal. Revisa rutas y lugares sensibles.'));
    if (saved && state.planner.current()===plan) {
      await savePlan(state.db,{...plan,digest:saved.sha256Checksum});
      plan.digest=saved.sha256Checksum;
      $('plan-name').textContent='Plan de la campaña · disponible sin señal';
    }
    status.textContent=saved?'Mapa verificado en Drive. El equipo lo recibirá al conectar.':'Publicación cancelada.';
  } catch (e) { status.textContent=e.message; }
  finally { state.publishing=false;buttons.forEach(b=>b.disabled=false); }
};

function exportSelection(records, forDrive = false, outbox = state.outbox, route = $('export-route').value) {
  const inRoute = record => !route || record.route === route;
  if (forDrive && activeCampaign) {
    // Campaign packages carry reserved records with generalized coordinates, and archived
    // records that were already shared, so QGIS can withdraw them.
    const sent = sentVersions(outbox.filter(row => !row.blob || row.driveId));
    const selected = records.filter(record => inRoute(record) && (!record.archived || sent.has(record.uid)));
    return {route, selected, omitted: 0};
  }
  const eligible = records.filter(record => !record.archived && inRoute(record));
  const includeReserved = !forDrive && $('include-restricted').checked;
  const selected = eligible.filter(record => includeReserved || (!record.restricted && !sensitiveReason(record)));
  return {route, selected, omitted: eligible.length - selected.length};
}

// Offline snapshots remain in storage until receipts are reconciled. Only count live revisions.
function pendingPackages() {
  const revisions = new Map(state.records.map(row => [row.uid, row.revision]));
  return state.outbox.filter(row => row.blob && (!row.versions ||
    row.versions.some(([uid, revision]) => revisions.get(uid) === revision))).length;
}

function renderPending() {
  const pending = unsentRecords(exportSelection(state.records, true, state.outbox, '').selected, state.outbox).length;
  const badge = $('pending-count');
  badge.textContent = pending;
  badge.hidden = !tracksDelivery() || !pending;
  badge.setAttribute('aria-label', pending + ' fichas sin enviar');
  return pending;
}

function renderExport() {
  renderPending();
  const {selected, omitted} = exportSelection(state.records);
  const forDrive = exportSelection(state.records, true).selected;
  const toSend = unsentRecords(forDrive, state.outbox).length;
  const queued = pendingPackages();
  $('sync-summary').textContent = !tracksDelivery() ? 'Este cuaderno no está conectado a una campaña.'
    : !state.records.length ? 'Aún no hay fichas guardadas.'
    : toSend ? toSend + (toSend === 1 ? ' ficha por enviar.' : ' fichas por enviar.')
    : queued ? 'Cola pendiente. Mantén la campaña abierta con señal y Drive conectado.'
    : $('export-route').value ? 'Este recorrido está al día.' : 'Todo enviado.';
  $('sync-summary').classList.toggle('done', tracksDelivery() && !toSend && !queued && Boolean(state.records.length));
  const sendLabel = navigator.onLine && (!activeCampaign || driveReady()) ? 'Enviar ' : 'Poner en cola ';
  $('queue-drive').textContent = toSend ? sendLabel + toSend + (toSend === 1 ? ' ficha' : ' fichas') : 'Enviar fichas pendientes';
  $('reconnect').hidden = !activeCampaign || !navigator.onLine || driveReady() || (!toSend && !queued);
  const missingHistory = state.outbox.some(row => !row.versions && (row.blob || activeCampaign));
  $('export-count').textContent = selected.length + ' ficha(s) en la descarga.' +
    (missingHistory ? ' Se comprobará el historial al sincronizar.' :
      ' Para sincronizar: ' + unsentRecords(forDrive, state.outbox).length + '.') +
    (omitted ? ' ' + omitted + ' reservada(s) fuera de la descarga.' : '') +
    (activeCampaign && forDrive.some(record => record.restricted) ? ' Las reservadas se comparten sin adjuntos y con ubicación aproximada.' : '');
  $('export-zip').disabled = state.busy || !selected.length;
  $('queue-drive').disabled = state.busy || !toSend;
}

async function refreshOutbox() {
  [state.outbox, state.withdrawals] = await Promise.all([readOutbox(state.db), readWithdrawals(state.db)]);
  renderExport();
  renderRecords();
  renderDrive();
}

function renderDrive() {
  const pending = pendingPackages();
  const delivered = state.outbox.filter(row => !row.blob && !row.remoteOnly).length;
  const labels = [];
  if (!activeCampaign && state.withdrawals.length) labels.push('Retiros del mapa pendientes: ' + state.withdrawals.length + '.');
  if (pending) labels.push(pending + (pending === 1 ? ' salida pendiente.' : ' salidas pendientes.'));
  if (delivered) labels.push(delivered + (delivered === 1 ? ' salida entregada a ' : ' salidas entregadas a ') + (google ? 'Drive.' : 'Drive para escritorio.'));
  if (state.driveNotice) labels.push(state.driveNotice);
  else if (!navigator.onLine) labels.push('Sin señal. Los envíos quedan en este dispositivo hasta recuperar la conexión.');
  else if (!$('reconnect').hidden) labels.push('Conecta tu cuenta de esta campaña para entregar la cola.');
  $('drive-status').textContent = labels.join(' ');
}

async function reconcileQueue(db, original) {
  const known = new Map((await readOutbox(db)).map(row => [row.digest, row]));
  const upload = known.get(original.digest);
  if (!upload?.blob) return null;
  const published = [];
  // Reconcile lost confirmations before changing any package or its reserved Drive ID.
  if (activeCampaign) {
    for (const receipt of await campaignPackages()) {
      const row = known.get(receipt.digest);
      const versions = row?.versions || receipt.versions || await packageVersions(row?.blob || await historicalPackage(receipt));
      if (!row?.versions || row.blob) await rememberDelivery(db, receipt, versions);
      published.push({versions});
      if (receipt.digest === upload.digest) return null;
    }
  }
  const versions = upload.versions || await packageVersions(upload.blob);
  if (!upload.versions) await indexReceipt(db, upload.digest, versions);
  const previous = activeCampaign && upload.driveId && await alreadyUploaded(upload);
  if (previous === 'trashed') {
    await replaceQueued(db, upload.digest, null);
    throw Object.assign(Error('Hay un paquete en la papelera de Drive. Revisa la ficha antes de volver a enviarla.'), {manual: true});
  }
  if (previous) {
    await acknowledgeUpload(db, upload.digest, 'estrato-aves-' + upload.digest + '.zip');
    return null;
  }
  const selected = currentSelection(versions, await readRecords(db), published, Boolean(activeCampaign));
  if (!selected.length) return replaceQueued(db, upload.digest, null);
  const protect = activeCampaign && selected.some(row => row.archived || row.restricted || sensitiveReason(row));
  // Rebuild legacy packages that predate the privacy filter. Reuse original media bytes otherwise.
  if (!protect && selected.length === versions.length) return {...upload, versions};
  const blob = protect ? await makeGpsPackage(selected, '', {shared: true})
    : await selectFromPackage(upload.blob, new Set(selected.map(row => row.uid)));
  const digest = await packageDigest(blob);
  if (digest === upload.digest) return {...upload, versions};
  return replaceQueued(db, upload.digest, {
    blob, digest, route: upload.route, enqueuedAt: upload.enqueuedAt,
    versions: selected.map(({uid, revision}) => [uid, revision]),
  });
}

async function sendQueued(original) {
  const upload = await reconcileQueue(state.db, original);
  if (!upload) return false;
  const {digest, blob} = upload;
  const check = () => checkQueued(state.db, upload);
  const receipt = activeCampaign
    ? await sendCampaign(upload, id => reserveDriveFile(state.db, digest, id), check)
    : await deliverPackage(digest, blob, check);
  if (receipt?.sha256 !== digest || receipt.file !== 'estrato-aves-' + digest + '.zip') {
    throw Error(receipt?.error || 'La bandeja de Drive aún no respondió.');
  }
  await acknowledgeUpload(state.db, digest, receipt.file);
  return true;
}

async function drainOutbox() {
  if (!state.db) return;
  if (state.sending) { state.sendAgain = true; return; }
  clearTimeout(retryTimer);
  state.sending = true;
  let retry = false;
  try {
    const withdrawals = activeCampaign ? [] : await readWithdrawals(state.db);
    const pending = (await readOutbox(state.db)).filter(upload => upload.blob);
    if ((!withdrawals.length && !pending.length) || !navigator.onLine) {
      state.driveNotice = '';
      return;
    }
    state.driveNotice = 'Enviando a la bandeja privada…';
    renderDrive();
    for (const {uid, pending: revision} of withdrawals) {
      const response = await apiFetch('./api/drive/retiros', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({uid, revision}),
        signal: AbortSignal.timeout(30000),
      });
      const receipt = await response.json();
      if (!response.ok || receipt.uid !== uid || receipt.revision !== revision) {
        throw new Error(receipt.error || 'El retiro del mapa sigue pendiente.');
      }
      await acknowledgeWithdrawal(state.db, uid, revision);
    }
    let sent = false;
    let failure;
    for (const upload of pending) {
      try {
        const delivered = activeCampaign && navigator.locks
          ? await navigator.locks.request('estrato-aves:envio:' + activeBook(), () => sendQueued(upload))
          : await sendQueued(upload);
        sent ||= delivered;
      } catch (error) {
        if (!failure || failure.manual) failure = error;
        if (!navigator.onLine || (activeCampaign && !driveReady())) break;
      }
    }
    if (failure) throw failure;
    state.driveNotice = pending.length && !sent ? 'Cola revisada. Si hay cambios pendientes, pulsa Enviar.' : '';
    if (activeCampaign || !$('mapa').hidden) updateSharedMap();
  } catch (error) {
    state.driveNotice = error?.message || 'El envío sigue pendiente.';
    retry = !error.manual && navigator.onLine && (!activeCampaign || driveReady());
  } finally {
    await refreshOutbox().catch(report);
    state.sending = false;
    if (state.sendAgain || retry) {
      retryTimer = setTimeout(drainOutbox, retry ? 15000 : 0);
      state.sendAgain = false;
    }
  }
}

async function queueCurrent(record) {
  if (!activeCampaign || !$('auto-send').checked || !record) return '';
  try {
    if (!await autoSend(state.db)) { $('auto-send').checked=false; return ''; }
    const history=await readOutbox(state.db);
    const {selected}=exportSelection([record],true,history,'');
    if (!selected.length || !unsentRecords(selected,history).length) return '';
    const blob=await makeGpsPackage(selected,'',{shared:true});
    const digest=await packageDigest(blob);
    await enqueueUpload(state.db,{digest,blob,route:'',enqueuedAt:new Date().toISOString()},selected,false);
    await refreshOutbox();
    return ' Cambio en cola para la campaña.';
  } catch {
    return ' No se pudo preparar el envío. La ficha está guardada. Reintenta desde Enviar.';
  }
}

$('auto-send').onchange=async()=>{
  const check=$('auto-send');
  check.disabled=true;
  try {
    if (check.checked && !confirm('¿Enviar a «'+activeCampaign.name+'» las fichas que guardes o edites desde ahora en este cuaderno? Las ordinarias incluyen posición, fotos y audio. Las reservadas se comparten resumidas.')) check.checked=false;
    await setAutoSend(state.db,check.checked);
    $('auto-note').textContent=check.checked?'Con la app abierta y Drive conectado, la cola se enviará al recuperar señal.':'Envío manual. Lo que ya esté en cola seguirá pendiente de envío.';
  } catch(e) {check.checked=false;report(e);}
  finally {check.disabled=false;}
};

async function runExport(kind) {
  if (!state.db || state.busy) return;
  setBusy(true);
  try {
    const records = await readRecords(state.db);
    if (kind === 'zip' || kind === 'drive') {
      const history = await readOutbox(state.db);
      let {route, selected} = exportSelection(records, kind === 'drive', history);
      if (kind === 'drive') {
        for (const receipt of history.filter(row => !row.versions && row.blob)) {
          receipt.versions = await packageVersions(receipt.blob);
          await indexReceipt(state.db, receipt.digest, receipt.versions);
        }
        selected = unsentRecords(selected, history);
        if (!selected.length) {
          showMessage('Todo al día. Las fichas de esta selección ya están en cola o entregadas.');
          drainOutbox();
          return;
        }
      }
      const blob = await makeGpsPackage(selected.sort((a, b) => a.uid.localeCompare(b.uid)), route,
        {shared: kind === 'drive' && Boolean(activeCampaign)});
      if (kind === 'drive') {
        const digest = await packageDigest(blob);
        const queued = await enqueueUpload(state.db, {digest, blob, route, enqueuedAt: new Date().toISOString()}, selected, !activeCampaign);
        await refreshOutbox();
        showMessage(queued.deliveredAt ? 'Esta salida ya está en la bandeja de Drive.' : 'Salida guardada en la cola de Drive.');
        drainOutbox();
      } else {
        download(blob, 'estrato-aves-qgis', 'zip');
        showMessage('Paquete listo. Selecciónalo en el complemento de QGIS.');
      }
    } else {
      download(await makeBackup(records, new Set(await sharedIds(state.db))), 'estrato-aves-respaldo', 'json');
      showMessage(records.some(record => record.restricted)
        ? 'Respaldo descargado. Contiene coordenadas exactas de sitios reservados: guárdalo en un lugar protegido.'
        : 'Respaldo completo descargado.');
    }
  } catch (error) { report(error); } finally { setBusy(false); }
}

async function restore(file, example = false) {
  if ((!file && !example) || !state.db || state.busy) return;
  setBusy(true);
  try {
    if (example) {
      const response = await fetch('./recursos/salida-ficticia.json');
      if (!response.ok) throw new Error('La salida de prueba no está disponible en este dispositivo.');
      file = await response.blob();
    }
    const incoming = await readBackup(file);
    const {added, updated, skipped} = await recoverRecords(state.db, incoming);
    await refresh();
    drainOutbox();
    if (example) {
      $('export-route').value = incoming[0].route;
      renderExport();
      showMessage(added ? 'Salida de prueba cargada en este cuaderno.' : 'La salida de prueba ya está en el cuaderno.',
        false, {label: 'Ver en el mapa', run: () => {
          $('map-search').value = incoming[0].route;
          $('map-source').value = '';
          openPanel('mapa');
          $('map-search').dispatchEvent(new Event('input'));
        }});
    } else showMessage(added + ' ficha(s) recuperada(s), ' + updated + ' actualizada(s) con una revisión más reciente. ' +
      skipped + ' ya estaban al día en el cuaderno.');
  } catch (error) { report(error); } finally { setBusy(false); }
}

function showNetwork() {
  $('network').textContent = navigator.onLine ? 'Con conexión' : 'Sin conexión';
  $('network').toggleAttribute('data-offline', !navigator.onLine);
  $('map-refresh').disabled = !navigator.onLine || state.downloadingMap;
}

function setupInvitation() {
  if (!google || activeCampaign) return;
  const box = $('acceso-piloto'), input = $('codigo-invitacion'), activate = $('activar-invitacion'), status = $('estado-invitacion');
  box.hidden = false;
  const ready = () => {
    input.hidden = activate.hidden = box.querySelector('label').hidden = true;
    status.textContent = 'Invitación del dispositivo activada.';
  };
  const info = 'Puedes guardar fichas sin señal. Activa tu invitación con conexión para compartir la salida.';
  status.textContent = info;
  const invite = new URLSearchParams(location.hash.slice(1)).get('invitacion');
  if (invite && /^[a-zA-Z0-9_-]{32,90}$/.test(invite)) {
    input.value = invite;
    history.replaceState(null, '', '#exportar');
  }
  async function check() {
    if (!navigator.onLine) return;
    try {
      const result = await apiFetch('./api/invitacion', {cache: 'no-store'});
      const reply = await result.json();
      if (reply.autorizado) ready();
      else {
        input.hidden = activate.hidden = box.querySelector('label').hidden = false;
        status.textContent = reply.error || info;
      }
    } catch { /* Local capture stays available while the receiver is unavailable. */ }
  }
  activate.addEventListener('click', async () => {
    activate.disabled = true;
    try {
      const result = await apiFetch('./api/invitacion', {method:'POST',headers:{'Content-Type':'text/plain'},body:input.value.trim()});
      const reply = await result.json();
      if (!result.ok || !reply.autorizado) throw Error(reply.error || 'No se pudo activar la invitación.');
      input.value = '';
      ready();
      drainOutbox();
      updateSharedMap();
    } catch (error) {
      status.textContent = navigator.onLine ? error.message : 'Conéctate para activar la invitación. Las fichas quedan guardadas.';
    } finally { activate.disabled = false; }
  });
  check();
  window.addEventListener('online', check);
}

async function protectStorage() {
  const target = $('storage-status');
  if (!navigator.storage?.persist) {
    target.textContent = 'Este navegador no permite proteger el almacenamiento. Descarga respaldos con frecuencia.';
    return;
  }
  try {
    const persisted = await navigator.storage.persisted() || await navigator.storage.persist();
    const {usage = 0, quota = 0} = await navigator.storage.estimate?.() || {};
    const free = quota - usage;
    const mb = value => (value / MIB_BYTES).toFixed(0) + ' MB';
    target.textContent = (persisted
      ? 'Almacenamiento protegido: el navegador no borrará las fichas por falta de espacio.'
      : 'Almacenamiento sin protección: instala la app y descarga respaldos con frecuencia.') +
      (quota ? ' Usado ' + mb(usage) + ' de ' + mb(quota) + '.' : '');
    const lowSpace = quota && free < 200 * MIB_BYTES;
    // Warn only when there is something to lose, and only once per session.
    if ((lowSpace || (!persisted && state.records.length)) && !sessionStorage.getItem('estrato-aves:aviso-espacio')) {
      sessionStorage.setItem('estrato-aves:aviso-espacio', '1');
      showMessage(lowSpace ? 'Queda poco espacio para fichas (' + mb(free) + '). Envía las fichas o descarga un respaldo.'
        : 'Consejo: instala Estrato Aves en la pantalla de inicio y descarga un respaldo al volver de cada salida.', Boolean(lowSpace));
    }
  } catch { target.textContent = 'No se pudo comprobar el almacenamiento.'; }
}
const MIB_BYTES = 1024 * 1024;

function offerUpdate(worker) {
  showMessage('Hay una nueva versión de Estrato Aves. Actualiza antes de salir a campo para que todo el equipo use la misma.', false, {
    label: 'Actualizar ahora',
    run: async () => {
      if (state.busy || state.sending || usingMicrophone) {
        showMessage('Espera a que termine la operación en curso y vuelve a tocar Actualizar.', true);
        return;
      }
      if (state.dirty) {
        try { await storeDraft(); } catch (error) { report(error); return; }
        showMessage('El borrador está guardado. Termina la ficha y vuelve a abrir la aplicación para actualizar.');
        return;
      }
      worker.postMessage('activar');
    },
  });
}

async function prepareOffline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    $('offline-ready').textContent = 'Abre en HTTPS o localhost';
    return;
  }
  const workers = navigator.serviceWorker;
  const label = $('offline-ready');
  label.textContent = workers.controller ? 'Listo sin conexión' : 'Preparando modo sin conexión…';
  if (workers.controller && !navigator.onLine) return;
  try {
    const registration = await workers.register('./sw.js');
    if (registration.waiting && workers.controller) offerUpdate(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const next = registration.installing;
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && workers.controller) offerUpdate(next);
      });
    });
    if (workers.controller) {
      label.textContent = 'Listo sin conexión';
    } else if (registration.installing) {
      const worker = registration.installing;
      const check = () => {
        if (worker.state === 'redundant' && !workers.controller) label.textContent = 'Descarga incompleta. Reabre con conexión.';
      };
      worker.addEventListener('statechange', check);
      check();
    }
  } catch {
    if (!workers.controller) label.textContent = 'Descarga pendiente. Reabre con conexión.';
  }
}

async function start() {
  form.inert = true;
  try {
    state.db = await openBook(activeBook());
    state.db.onversionchange = () => {
      state.db.close();
      state.db = null;
      form.inert = true;
      showMessage('El cuaderno se actualizó en otra pestaña. Vuelve a abrirlo para continuar.', true);
    };
    if (activeCampaign) {
      $('auto-options').hidden=false;
      $('auto-send').checked=Boolean(await autoSend(state.db));
    }
    state.shared = await readShared(state.db);
    map = mountMap({sumaco: isSumacoCampaign});
    state.planner=await setupPlan({
      read: () => readPlan(state.db),
      save: plan => savePlan(state.db, plan),
      map,
      onRoutes: routes => {
        state.plannedRoutes = routes;
        const names = new Set([...state.records.filter(row => !row.archived).map(row => row.route), ...routes]);
        $('routes').replaceChildren(...[...names].map(route => new Option(route)));
      },
      useStop: stop => {
        if (state.started || state.editing || state.busy || usingMicrophone) {
          $('plan-panel').open = true;
          $('plan-status').textContent = 'Termina la ficha actual antes de elegir otra parada.';
          $('plan-status').scrollIntoView({block:'center'});
          return;
        }
        const route = $('route').value;
        if (($('point').value || (route && stop.route && route !== stop.route)) &&
            !confirm('¿Actualizar el recorrido o punto de la ficha abierta? Revisa los datos de salida.')) return;
        if (stop.route) $('route').value = stop.route;
        $('point').value = stop.code;
        changed();
        openPanel('registro');
        showMessage('Punto ' + stop.code + ' previsto. Revisa el recorrido y registra tu ubicación real al llegar.');
      },
    }).catch(report);
    $('layer-access').hidden=!activeCampaign || Boolean(activeCampaign.owner);
    const book=state.db;
    await setupOrtho({map,campaign:activeCampaign,ready:driveReady,drive:mapConnection,
      connect:()=>$('campaigns-jump').click(),read:()=>readOrthoFile(book),save:(...args)=>saveOrthoFile(book,...args)}).catch(report);
    renderMapStatus();
    applyDraft(await readDraft(state.db));
    await refresh();
    await refreshOutbox();
    drainOutbox();
    setBusy(false);
    form.inert = false;
    openPanel(location.hash.slice(1) || 'registro', false);
    protectStorage();
    if (activeCampaign && driveReady() && $('mapa').hidden) updateSharedMap();
  } catch (error) { report(error); }
}

document.querySelectorAll('[data-panel]').forEach(tab => tab.addEventListener('click', () => openPanel(tab.dataset.panel)));
const sectionLinks = [...document.querySelectorAll('[data-jump]')];
function markSection(current) {
  for (const link of sectionLinks) {
    if (link === current) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

let sectionFrame;
function trackSection() {
  if (sectionFrame || $('registro').hidden || !matchMedia('(max-width: 740px)').matches) return;
  sectionFrame = requestAnimationFrame(() => {
    sectionFrame = 0;
    const readingLine = document.querySelector('.page-index').offsetHeight + 32;
    let current = sectionLinks[0];
    for (const link of sectionLinks) {
      if ($(link.dataset.jump).getBoundingClientRect().top <= readingLine) current = link;
    }
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) current = sectionLinks.at(-1);
    markSection(current);
  });
}
window.addEventListener('scroll', trackSection, {passive: true});
window.addEventListener('resize', trackSection);
sectionLinks.forEach(item => item.addEventListener('click', () => {
  const heading = $(item.dataset.jump);
  heading.focus({preventScroll: true});
  heading.scrollIntoView({block: 'start'});
  markSection(item);
}));
window.addEventListener('hashchange', () => {
  readCampaignLink();
  openPanel(location.hash.slice(1) || 'registro');
});
form.addEventListener('submit', submit);
form.addEventListener('invalid', event => {
  if (event.target === firstMissing()) {
    if (event.target.hasAttribute('data-chips')) event.preventDefault();
    requestAnimationFrame(() => goToField(event.target));
  }
}, true);
form.addEventListener('input', event => {
  const id = event.target.id;
  if (!formKeys.includes(id) && id !== 'restricted') return;
  if (!EVENT_KEYS.includes(id) && id !== 'point') beginObservation(id);
  if (id === 'observed') showFieldDate();
  if (['kind', 'detection', 'revision_id', 'protocol', 'activity', 'marked', ...Object.keys(CONDITIONS)].includes(id)) chooseKind();
  else if (EVENT_KEYS.includes(id)) showEventSummary();
  if (['kind', 'detection', 'silueta', 'plumaje', 'conducta', 'voz', 'timbre'].includes(id)) renderComparison();
  if (id === 'name') {
    const bird = catalogSpecies($('name').value);
    if (!$('scientific').value || $('scientific').value === autoScientific) {
      $('scientific').value = autoScientific = bird?.scientific || '';
    }
  } else if (id === 'scientific') autoScientific = '';
  if (['lat', 'lon'].includes(event.target.id)) {
    stopGPS();
    for (const key of ['accuracy', 'altitude', 'altitudeAccuracy', 'gpsSamples']) $(key).value = '';
    $('coordSource').value = 'manual';
    $('gps-status').textContent = 'Coordenadas escritas a mano.';
    $('gps-status').classList.remove('warn');
  }
  if (['kind', 'revision_id', ...SENSITIVE_FIELDS].includes(id)) autoReserve();
  else if (id === 'restricted') autoReserve();
  changed();
});

// Reserve the location when the record reveals a sensitive species, site, individual or conflict.
function autoReserve() {
  const reason = showSensitivity();
  if (!reason || $('restricted').checked) return;
  $('restricted').checked = true;
  showMessage('Marqué la ubicación como reservada porque ' + reason + '. Revisa los datos si no corresponde.');
}
$('compare').addEventListener('click', () => {
  state.comparing = true;
  renderComparison();
});
$('new-event').addEventListener('click', () => {
  if (state.busy || state.editing || state.started) {
    showMessage('Guarda o vacía la ficha actual antes de empezar otra salida.', true);
    return;
  }
  for (const key of EVENT_KEYS) if (!['observer', 'team', 'route'].includes(key)) $(key).value = '';
  $('point').value = '';
  const now = new Date();
  $('startTime').value = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  $('event-details').open = true;
  chooseKind();
  changed();
  $('route').focus();
  $('route').select();
  showMessage('Nueva salida: revisa el recorrido, el protocolo y las condiciones. Se aplicarán a las fichas siguientes.');
});
function fillVocabularies() {
  for (const [id, [label, values]] of Object.entries(HABITAT)) {
    const group = element('div');
    const caption = element('label', label);
    caption.htmlFor = id;
    const menu = element('select');
    menu.id = menu.name = id;
    menu.append(new Option('Sin indicar', ''));
    for (const [code, name] of Object.entries(values)) menu.append(new Option(name, code));
    group.append(caption, menu);
    $('habitat-fields').append(group);
  }
  const groups = new Map();
  for (const [code, [category, label]] of Object.entries(BREEDING)) {
    if (!groups.has(category)) groups.set(category, document.createElement('optgroup'));
    groups.get(category).label = category;
    groups.get(category).append(new Option(code + ' · ' + label, code));
  }
  $('breeding').append(...groups.values());
  $('species-list').replaceChildren(...guia.map(bird => new Option(bird.scientific, bird.name)));
}
fillVocabularies();

// Short option lists become tappable chips; the select stays as the form value and fires the same events.
function mountChips(select) {
  const group = element('div', '', 'chips');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', select.id + '-label');
  select.labels[0].id = select.id + '-label';
  select.classList.add('visually-hidden');
  select.tabIndex = -1;
  select.after(group);
  const paint = () => {
    group.replaceChildren();
    for (const option of select.options) {
      if (!option.value || option.hidden || option.disabled) continue;
      const chip = element('button', option.textContent, 'chip');
      chip.type = 'button';
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(select.value === option.value));
      chip.disabled = select.disabled;
      chip.addEventListener('click', () => {
        select.value = option.value;
        select.dispatchEvent(new Event('input', {bubbles: true}));
        select.dispatchEvent(new Event('change', {bubbles: true}));
        paint();
      });
      group.append(chip);
    }
  };
  paint();
  select.addEventListener('input', paint);
  return paint;
}
const chipPainters = [...document.querySelectorAll('select[data-chips]')].map(mountChips);
const paintChips = () => chipPainters.forEach(paint => paint());
$('gps').addEventListener('click', takeGPS);
for (const id of ['camera', 'photos']) $(id).addEventListener('change', event => addPhotos(event.target));
async function keepAudio(file) {
  state.audio = readAudio(file);
  beginObservation('audio');
  state.dirty = true;
  renderMedia();
  await storeDraft();
  $('audio-status').textContent = 'Audio adjunto. Puedes escucharlo antes de guardar la ficha.';
}

$('record-audio').addEventListener('click', async () => {
  if (recorder?.state === 'recording') {
    recorder.stop();
    $('record-audio').disabled = true;
    return;
  }
  if (state.busy || !state.db) return;
  const notice = $('audio-status');
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(t => globalThis.MediaRecorder?.isTypeSupported(t));
  if (!mime || !navigator.mediaDevices?.getUserMedia) {
    notice.textContent = 'Este navegador no ofrece grabación directa. Puedes adjuntar una grabación desde Archivos.';
    return;
  }
  let stream;
  let timer;
  const stopOnExit = () => {
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
  };
  try {
    usingMicrophone = true;
    setBusy(true);
    notice.textContent = 'Esperando al micrófono…';
    stream = await navigator.mediaDevices.getUserMedia({audio: {
      echoCancellation: {ideal: false}, noiseSuppression: {ideal: false}, autoGainControl: {ideal: false},
    }});
    beginObservation('audio');
    recorder = new MediaRecorder(stream, {mimeType: mime, audioBitsPerSecond: 96000});
    const chunks = [];
    let interrupted = false;
    let size = 0;
    const finished = new Promise((resolve, reject) => {
      recorder.ondataavailable = ({data}) => {
        chunks.push(data);
        size += data.size;
        if (size >= 14 * 1024 * 1024 && recorder?.state === 'recording') recorder.stop();
      };
      recorder.onerror = () => { interrupted = true; };
      recorder.onstop = () => size ? resolve() : reject(Error('La grabación quedó vacía. Prueba de nuevo o adjunta un archivo.'));
      recorder.start(1000);
    });
    window.addEventListener('pagehide', stopOnExit);
    $('record-audio').textContent = 'Detener y adjuntar';
    $('record-audio').disabled = false;
    notice.textContent = 'Grabando… Mantén esta pantalla abierta y toca Detener y adjuntar antes de salir.';
    timer = setTimeout(stopOnExit, 10 * 60 * 1000);
    await finished;
    await keepAudio(new File(chunks, 'grabacion', {type: mime.split(';')[0]}));
    if (interrupted) notice.textContent = 'La grabación se interrumpió. Escucha el fragmento antes de guardar.';
  } catch (error) {
    notice.textContent = error.name === 'NotAllowedError'
      ? 'El navegador o el sistema denegó el micrófono para este sitio. También puedes adjuntar un archivo.'
      : error.name === 'NotFoundError' ? 'El navegador no encontró un micrófono disponible.' : error.message;
  } finally {
    clearTimeout(timer);
    window.removeEventListener('pagehide', stopOnExit);
    stopOnExit();
    recorder = null;
    usingMicrophone = false;
    $('record-audio').textContent = 'Grabar con el micrófono';
    setBusy(false);
  }
});

async function attachAudio(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || state.busy) return;
  const notice = $('audio-status');
  notice.textContent = '';
  try {
    await keepAudio(file);
  } catch (error) { notice.textContent = error.message; }
}
for (const id of ['audio', 'audio-file']) $(id).addEventListener('change', attachAudio);
$('clear-form').addEventListener('click', async () => {
  if (state.busy || state.editing || !state.started ||
    !confirm('¿Descartar esta ficha sin guardar, incluidas sus fotos y audio? Se conservarán los datos de la salida.')) return;
  applyDraft(null, eventValues(currentDraft().fields));
  try { await storeDraft(); } catch (error) { report(error); }
});
$('cancel-edit').addEventListener('click', () => {
  if (state.dirty && !window.confirm('¿Salir y descartar los cambios del borrador?')) return;
  applyDraft(null, state.carry || eventValues(currentDraft().fields));
  state.carry = null;
  storeDraft().catch(report);
  openPanel('fichas');
});
for (const id of ['search', 'filter-route', 'filter-status', 'show-archived']) $(id).addEventListener('input', renderRecords);
for (const id of ['export-route', 'include-restricted']) $(id).addEventListener('input', renderExport);
$('export-zip').addEventListener('click', () => runExport('zip'));
$('queue-drive').addEventListener('click', () => runExport('drive'));
$('reconnect').addEventListener('click', () => {
  $('campaigns-jump').click();
  $('campaign-connect').scrollIntoView({block:'center'});
  $('campaign-connect').focus({preventScroll:true});
});
$('map-refresh').addEventListener('click', () => activeCampaign && !driveReady() ? $('campaigns-jump').click() : updateSharedMap(true));
$('map-locate').addEventListener('click', () => {
  if (!navigator.geolocation || !window.isSecureContext) {
    $('map-status').textContent = 'La ubicación del teléfono no está disponible en esta página.';
    return;
  }
  $('map-locate').disabled = true;
  $('map-status').textContent = 'Buscando tu ubicación…';
  navigator.geolocation.getCurrentPosition(({coords}) => {
    $('map-locate').disabled = false;
    map?.locate(coords.latitude, coords.longitude, coords.accuracy);
    $('map-status').textContent = 'Tu ubicación, con precisión de ' + Math.round(coords.accuracy) + ' m. No se guarda.';
  }, error => {
    $('map-locate').disabled = false;
    $('map-status').textContent = error.code === 1 ? 'Permite la ubicación en el navegador para verte en el mapa.' : 'No se obtuvo la ubicación. Prueba con cielo abierto.';
  }, {enableHighAccuracy: true, timeout: 20000, maximumAge: 30000});
});
$('export-backup').addEventListener('click', () => runExport('json'));
$('load-example').addEventListener('click', () => restore(null, true));
$('import-backup').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  restore(file);
});
window.addEventListener('online', () => {
  showNetwork();
  renderExport();
  if (!navigator.serviceWorker?.controller) prepareOffline();
  drainOutbox();
  updateSharedMap();
});
window.addEventListener('offline', () => {
  showNetwork();
  renderExport();
  state.driveNotice = '';
  renderDrive();
  renderMapStatus('Sin conexión.');
});
window.addEventListener('cuaderno-bloqueado', () => showMessage('Cierra las otras pestañas de Estrato Aves para terminar de abrir el cuaderno.', true));
let hadController = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (hadController) {
    if (usingMicrophone || state.dirty || state.busy || state.sending) {
      showMessage('Actualización lista. Termina la ficha y vuelve a abrir la aplicación.');
    } else location.reload();
    return;
  }
  hadController = true;
  if (navigator.serviceWorker.controller) $('offline-ready').textContent = 'Listo sin conexión';
});
window.addEventListener('beforeunload', event => {
  if (!usingMicrophone) return;
  event.preventDefault();
  event.returnValue = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (recorder?.state === 'recording') recorder.stop();
    if (state.dirty && !form.inert) {
      clearTimeout(draftTimer);
      storeDraft().catch(report);
    }
  } else if (state.db && !state.busy) {
    refresh().catch(report);
    drainOutbox();
    if (!$('mapa').hidden) updateSharedMap();
  }
});
async function openNotebook() {
  document.body.classList.remove('campaign-first');
  if (isSumacoCampaign) {
    $('campaign-locality').hidden = false;
    $('campaign-plate').hidden = false;
    $('comparison').hidden = false;
    $('comparison-scope').textContent = 'Catálogo inicial de ' + localSpeciesCount + ' especies registradas en Wildsumaco y alrededores. Compara los rasgos que escribiste.';
  }
  if (activeCampaign) {
    $('map-refresh').hidden = false;
    $('restricted-help').textContent = 'La campaña recibe un resumen con ubicación aproximada (cuadrícula de 1,1 km), con hora oculta y sin nombres, notas, fotos ni audio. Conserva el original en un respaldo privado. Reservar no borra las copias ya enviadas.';
    $('map-source').parentElement.hidden = false;
    $('drive-help').textContent = 'Pulsa Enviar después de guardar o editar. La cola se reintenta con señal y Google conectado. Las fichas reservadas viajan resumidas, sin adjuntos. Archivar oculta la ficha al sincronizar la capa de campaña. Las copias previas permanecen en Drive y QGIS.';
  }
  await start();
}
setupCampaigns({
  openPanel,
  pendingCount: () => ({pending: state.db ? renderPending() : 0, queued: pendingPackages()}),
  firstBook: openNotebook,
  retry: () => { drainOutbox(); if (activeCampaign && driveReady()) updateSharedMap(); },
  eraseLocal: async (keys, onBlocked) => {
    if (state.busy || state.sending || state.publishing || state.downloadingMap) throw Error('Hay una operación en curso. Espera a que termine y vuelve a intentarlo.');
    clearTimeout(draftTimer);
    clearTimeout(retryTimer);
    form.inert = true;
    state.db?.close();
    state.db = null;
    await eraseNotebooks(keys, onBlocked);
  },
  beforeSwitch: async () => {
    if (!activeCampaign && !legacyOpen) return;
    if (!state.db || state.busy || state.sending || state.publishing || state.downloadingMap) throw Error('Espera a que termine la operación antes de cambiar de cuaderno.');
    if (state.dirty) {
      clearTimeout(draftTimer);
      await storeDraft();
    }
  },
});
showNetwork();
prepareOffline();
if (activeCampaign || legacyOpen) {
  setupInvitation();
  openNotebook();
} else openPanel('campanas', false);

// Offer access to existing local entries, including drafts and pending exports.
async function findLocalNotebook() {
  const db = await openBook();
  try {
    const tx = db.transaction(['records', 'drafts', 'outbox', 'shared']);
    const counts = await Promise.all(Array.from(tx.objectStoreNames, name => new Promise((resolve, reject) => {
      const count = tx.objectStore(name).count();
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
    })));
    if (counts.some(Boolean) || localStorage.getItem('estrato-aves:sesion:' + new URL('.', location.href).pathname)) enableLegacyBook();
  } finally { db.close(); }
}
findLocalNotebook().catch(report);
setInterval(() => {
  if (!document.hidden && navigator.onLine && (!$('mapa').hidden || activeCampaign && driveReady())) updateSharedMap();
}, 30000);
