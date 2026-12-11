import {localSpeciesCount, suggestBirds} from './sugerencias.mjs';
import {
  CERTAINTIES, ID_FIELDS, REVIEWS, MAX_PHOTOS, acknowledgeUpload, acknowledgeWithdrawal, enqueueUpload, openBook, readDraft, readWithdrawals,
  readOutbox, readRecords, readShared, recoverRecords, saveRecord, setArchived, sharedIds, writeDraft, observationTitle,
  reserveDriveFile, eraseNotebooks, unsentRecords, indexReceipt, rememberDelivery, replaceQueued,
  APP_VERSION, isSensitiveName, sentVersions,
} from './cuaderno.mjs';
import {compressPhoto, download, makeBackup, makeGpsPackage, readAudio, readBackup, packageVersions, selectFromPackage, packageDigest} from './archivos.mjs';
import {mountMap} from './mapa.mjs';
import {averageFixes} from './gps.mjs';
import {pullSharedMap} from './sincronizar_mapa.mjs';
import {deliverPackage} from './envio.mjs';
import {apiFetch, google} from './google.mjs';
import {enableLegacyBook, legacyOpen, activeBook, activeCampaign, campaignName, isSumacoCampaign, readCampaignLink, sendCampaign, setupCampaigns, historicalPackage, campaignPackages} from './src/campanas/panel.mjs';

const $ = id => document.getElementById(id);
const form = $('observation');
const state = {db: null, records: [], editing: null, photos: [], audio: null, epoch: 0, dirty: false, busy: false,
  outbox: [], withdrawals: [], sending: false, sendAgain: false, driveNotice: '', shared: null, downloadingMap: false, pullAgain: false};
const formKeys = ['kind', 'route', 'team', 'observed', 'name', 'scientific', 'certainty', 'count',
  'detection', 'identification', 'minutes', 'notes', 'lat', 'lon', 'accuracy', 'altitude', 'altitudeAccuracy',
  'coordSource', 'gpsSamples', 'visit', 'point', 'observer', ...Object.keys(ID_FIELDS)];
const GPS_WINDOW = 20000;
const GPS_GOOD = 10;
const GPS_WARN = 30;
const mediaUrls = [];
const displayTime = new Intl.DateTimeFormat('es-EC', {dateStyle: 'medium', timeStyle: 'short'});
const fieldDate = new Intl.DateTimeFormat('es-EC', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});

function showFieldDate() {
  const value = new Date($('observed').value);
  $('field-date').textContent = Number.isFinite(value.getTime()) ? fieldDate.format(value) : '';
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
  if (focus && $(id).hidden) $('message').hidden = true;
  document.querySelectorAll('[data-view]').forEach(view => { view.hidden = view.id !== id; });
  document.querySelectorAll('[data-panel]').forEach(tab => {
    if (tab.dataset.panel === id) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  if (id === 'fichas') renderRecords();
  if (id === 'exportar') renderExport();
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
  return {fields, restricted: $('restricted').checked, photos: state.photos.slice(), audio: state.audio,
    editing: state.editing, dirty: state.dirty};
}

async function storeDraft() {
  if (!state.db) return;
  const epoch = state.epoch;
  await writeDraft(state.db, currentDraft());
  if (epoch === state.epoch && state.dirty) $('draft-status').textContent = 'Borrador guardado';
}

function changed() {
  if (!state.db) return;
  state.dirty = true;
  $('draft-status').textContent = 'Guardando borrador…';
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => storeDraft().catch(report), 180);
}

function chooseKind() {
  const bird = $('kind').value === 'ave';
  const noDetection = $('kind').value === 'sin_deteccion';
  $('bird-fields').disabled = !bird;
  $('bird-fields').hidden = !bird;
  $('no-detection-hint').hidden = !noDetection;
  $('minutes').required = noDetection;
  $('notes').required = $('kind').value === 'habitat';
  const mode = $('detection').value;
  const result = $('revision_id').value;
  for (const [section, visible] of [
    ['visual-traits', mode === 'visual' || mode === 'visual_y_auditiva'],
    ['sound-traits', mode === 'auditiva' || mode === 'visual_y_auditiva'],
    ['review-fields', Boolean(result)], ['review-name', Boolean(result) && result !== 'inconclusa'],
  ]) {
    $(section).hidden = !visible;
    for (const field of $(section).querySelectorAll('input, textarea')) {
      field.disabled = !visible;
      if (section.startsWith('review-')) field.required = visible;
    }
  }
}

function applyDraft(draft, route = '', team = '', carry = {}) {
  clearTimeout(draftTimer);
  stopGPS();
  state.epoch++;
  form.reset();
  $('observed').value = localDate();
  $('route').value = route;
  $('team').value = team;
  for (const key of ['visit', 'observer']) $(key).value = carry[key] || '';
  if (draft) {
    for (const key of formKeys) {
      if (typeof draft.fields?.[key] === 'string') $(key).value = draft.fields[key];
    }
    $('restricted').checked = Boolean(draft.restricted);
  }
  state.photos = draft?.photos || [];
  state.audio = draft?.audio || null;
  $('audio-file').closest('details').open = false;
  $('audio-status').textContent = '';
  state.editing = draft?.editing || null;
  $('comparison').open = false;
  $('legacy-certainty').disabled = $('legacy-certainty').hidden = $('certainty').value !== 'confirmada';
  $('propuesta-id').open = Boolean($('name').value || $('scientific').value || $('comparacion').value || $('identification').value || $('certainty').value !== 'por_revisar');
  $('revision-ave').open = Boolean($('revision_id').value);
  state.dirty = Boolean(draft?.dirty);
  $('gps-status').textContent = 'Coordenadas decimales WGS84.';
  $('form-title').textContent = state.editing ? 'Editar ficha' : 'Nueva ficha';
  $('field-meta').open = false;
  showFieldDate();
  $('cancel-edit').hidden = !state.editing;
  $('draft-status').textContent = state.dirty ? 'Borrador recuperado' : 'En este dispositivo';
  chooseKind();
  renderMedia();
  if (!state.editing && !$('lat').value) autoStartGPS();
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
  $('cancel-edit').disabled = value;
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
  try {
    const permission = await navigator.permissions?.query({name: 'geolocation'});
    if (permission?.state === 'granted' && gpsWatch === null && !$('lat').value && !state.editing) takeGPS();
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
  };
}

async function submit(event) {
  event.preventDefault();
  if (!state.db || state.busy) return;
  clearTimeout(draftTimer);
  setBusy(true);
  form.inert = true;
  try {
    const record = collectRecord();
    const nextDraft = {fields: {route: record.route, team: record.team, visit: record.visit, observer: record.observer}};
    await saveRecord(state.db, record, state.editing?.revision || 0, nextDraft);
    applyDraft(null, record.route, record.team, record);
    $('draft-status').textContent = 'Ficha guardada';
    showMessage('Ficha guardada en este dispositivo.', false, {label: 'Ver mis fichas', run: () => openPanel('fichas')});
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
  $('kind').value = 'ave';
  $('name').value = bird.name;
  $('scientific').value = bird.scientific;
  $('certainty').value = 'por_revisar';
  $('identification').value = 'Comparación de rasgos · Estrato Aves';
  $('propuesta-id').open = true;
  if (bird.restricted) $('restricted').checked = true;
  chooseKind();
  changed();
  $('name').focus();
}

function renderComparison() {
  if (!$('comparison').open || $('kind').value !== 'ave') return;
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
  if (state.dirty && !window.confirm('¿Cambiar de ficha y descartar el borrador abierto?')) return;
  const fields = Object.fromEntries(formKeys.map(key => [key, String(record[key] ?? '')]));
  fields.observed = localDate(record.observedAt);
  applyDraft({fields, restricted: record.restricted, photos: record.photos, audio: record.audio, editing: {
    uid: record.uid, revision: record.revision, archived: record.archived, observedAt: record.observedAt,
  }});
  storeDraft().catch(report);
  openPanel('registro');
}

function renderRecords() {
  const root = $('records');
  const showingArchived = $('show-archived').checked;
  const route = $('filter-route').value;
  const search = $('search').value;
  const records = state.records.filter(record => record.archived === showingArchived &&
    (!route || record.route === route) && matches(search, [record.name, record.scientific, record.route, record.team, record.notes,
      ...Object.keys(ID_FIELDS).map(key => record[key])].join(' ')));
  root.replaceChildren();
  $('list-summary').textContent = records.length + (records.length === 1 ? ' ficha en esta vista.' : ' fichas en esta vista.');
  for (const record of records) {
    const card = element('article', '', 'card record');
    const header = element('div', '', 'record-top');
    const title = observationTitle(record);
    header.append(element('h2', title));
    if (record.kind === 'ave') header.append(element('span', REVIEWS[record.revision_id] || CERTAINTIES[record.certainty], 'tag'));
    card.append(header);
    if (record.revision_id) {
      const proposal = [record.name, record.scientific].filter(Boolean).join(' · ');
      if (proposal) card.append(element('p', 'Propuesta de campo · ' + proposal, 'hint'));
    } else if (record.scientific && title !== record.scientific) card.append(element('i', record.scientific));
    card.append(element('p', [record.route, record.visit && 'Visita ' + record.visit, record.point && 'Punto ' + record.point,
      record.observer, record.team, displayTime.format(new Date(record.observedAt))].filter(Boolean).join(' · '), 'hint'));
    const detail = [record.count ? record.count + ' ave(s)' : '', record.minutes ? record.minutes + ' min' : '',
      record.photos.length ? record.photos.length + ' foto(s)' : '', record.audio ? 'Audio' : '',
      record.restricted ? 'Ubicación reservada' : ''].filter(Boolean).join(' · ');
    if (detail) card.append(element('p', detail, 'hint'));
    if (record.notes) card.append(element('p', record.notes, 'notes'));
    const actions = element('div', '', 'actions');
    actions.append(button('Editar y ver evidencia', () => edit(record)));
    actions.append(button(record.archived ? 'Recuperar' : 'Archivar', async () => {
      try {
        await setArchived(state.db, record.uid, !record.archived);
        await refresh();
        drainOutbox();
      } catch (error) { report(error); }
    }));
    card.append(actions);
    root.append(card);
  }
  if (!records.length) root.append(element('p', 'No hay fichas que coincidan.', 'hint'));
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
  $('routes').replaceChildren(...activeRoutes.map(route => new Option(route)));
  setRoutes($('filter-route'), routes(state.records));
  setRoutes($('export-route'), activeRoutes);
  renderRecords();
  renderExport();
  map?.update(state.records, state.shared?.records || []);
}

function renderMapStatus(message = '') {
  if (activeCampaign) {
    $('map-status').textContent = 'Mapa del cuaderno de este dispositivo. Los paquetes compartidos están en Drive.';
    return;
  }
  const cache = state.shared;
  const last = cache ? cache.records.length + ' fichas de Drive guardadas para usar sin señal. ' +
    'Última actualización: ' + displayTime.format(new Date(cache.syncedAt)) :
    'Aún falta descargar las fichas de Drive para consultarlas sin señal.';
  $('map-status').textContent = [message, last].filter(Boolean).join(' ');
}

async function updateSharedMap() {
  if (!state.db || activeCampaign) return;
  if (state.downloadingMap) { state.pullAgain = true; return; }
  if (!navigator.onLine) {
    renderMapStatus('Sin conexión.');
    return;
  }
  state.downloadingMap = true;
  $('map-refresh').disabled = true;
  renderMapStatus('Consultando la bandeja de Drive…');
  try {
    state.shared = await pullSharedMap(state.db, safe => {
      state.shared = safe;
      map?.update(state.records, safe.records);
    });
    map?.update(state.records, state.shared.records);
    renderMapStatus();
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

function exportSelection(records, forDrive = false, outbox = state.outbox) {
  const route = $('export-route').value;
  const inRoute = record => !route || record.route === route;
  if (forDrive && activeCampaign) {
    // Campaign packages carry reserved records with generalized coordinates, and archived
    // records that were already shared, so QGIS can withdraw them.
    const sent = sentVersions(outbox);
    const selected = records.filter(record => inRoute(record) && (!record.archived || sent.has(record.uid)));
    return {route, selected, omitted: 0};
  }
  const eligible = records.filter(record => !record.archived && inRoute(record));
  const includeReserved = $('include-restricted').checked;
  const selected = eligible.filter(record => !record.restricted || includeReserved);
  return {route, selected, omitted: eligible.length - selected.length};
}

function renderExport() {
  const {selected, omitted} = exportSelection(state.records);
  const forDrive = exportSelection(state.records, true).selected;
  const missingHistory = state.outbox.some(row => !row.versions && (row.blob || activeCampaign));
  $('export-count').textContent = selected.length + ' ficha(s) en la descarga.' +
    (missingHistory ? ' Se comprobará el historial al sincronizar.' :
      ' Para sincronizar: ' + unsentRecords(forDrive, state.outbox).length + '.') +
    (omitted ? ' ' + omitted + ' reservada(s) fuera de la descarga.' : '') +
    (activeCampaign && forDrive.some(record => record.restricted) ? ' Las reservadas se sincronizan con coordenadas generalizadas a unos 1,1 km.' : '');
  $('export-zip').disabled = $('queue-drive').disabled = state.busy || !selected.length;
  if (activeCampaign && !exportSelection(state.records, true).selected.length) $('queue-drive').disabled = true;
}

async function refreshOutbox() {
  [state.outbox, state.withdrawals] = await Promise.all([readOutbox(state.db), readWithdrawals(state.db)]);
  renderExport();
  renderDrive();
}

function renderDrive() {
  const pending = state.outbox.filter(upload => upload.blob).length;
  const delivered = state.outbox.filter(row => !row.blob && !row.remoteOnly).length;
  const labels = [];
  if (!activeCampaign && state.withdrawals.length) labels.push('Retiros del mapa pendientes: ' + state.withdrawals.length + '.');
  if (pending) labels.push(pending + (pending === 1 ? ' salida pendiente.' : ' salidas pendientes.'));
  if (delivered) labels.push(delivered + (delivered === 1 ? ' salida entregada a ' : ' salidas entregadas a ') + (google ? 'Drive.' : 'Drive para escritorio.'));
  labels.push(state.driveNotice || (pending && !navigator.onLine ? 'Se intentará enviar cuando vuelva la conexión.' : 'Las salidas se guardan en cola antes de enviarlas.'));
  $('drive-status').textContent = labels.join(' ');
}

async function reconcileCampaignQueue(db, upload) {
  const known = new Map((await readOutbox(db)).map(row => [row.digest, row]));
  if (!known.get(upload.digest)?.blob) return null;
  const published = [];
  for (const receipt of await campaignPackages()) {
    const row = known.get(receipt.digest);
    const versions = row?.versions || receipt.versions || await packageVersions(row?.blob || await historicalPackage(receipt));
    if (!row?.versions || row.blob) await rememberDelivery(db, receipt, versions);
    published.push({versions});
  }
  const versions = upload.versions || await packageVersions(upload.blob);
  const changes = unsentRecords(versions.map(([uid, revision]) => ({uid, revision})), published);
  if (changes.length === versions.length) return upload;
  if (!changes.length) return replaceQueued(db, upload.digest, null);
  const blob = await selectFromPackage(upload.blob, new Set(changes.map(row => row.uid)));
  return replaceQueued(db, upload.digest, {
    blob, digest: await packageDigest(blob), route: upload.route, enqueuedAt: upload.enqueuedAt,
    versions: changes.map(({uid, revision}) => [uid, revision]),
  });
}

async function sendQueued(original) {
  const upload = activeCampaign ? await reconcileCampaignQueue(state.db, original) : original;
  if (!upload) return false;
  const {digest, blob} = upload;
  if (!upload.versions) await indexReceipt(state.db, digest, await packageVersions(blob));
  const receipt = activeCampaign
    ? await sendCampaign(upload, id => reserveDriveFile(state.db, digest, id))
    : await deliverPackage(digest, blob);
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
    for (const upload of pending) {
      const delivered = activeCampaign && navigator.locks
        ? await navigator.locks.request('estrato-aves:envio:' + activeBook(), () => sendQueued(upload))
        : await sendQueued(upload);
      sent ||= delivered;
    }
    state.driveNotice = pending.length && !sent ? 'Todo al día. Drive ya tiene estas revisiones.' : '';
    if (!$('mapa').hidden) updateSharedMap();
  } catch (error) {
    state.driveNotice = error?.message || 'El envío sigue pendiente.';
    retry = navigator.onLine;
  } finally {
    await refreshOutbox().catch(report);
    state.sending = false;
    if (state.sendAgain || retry) {
      retryTimer = setTimeout(drainOutbox, retry ? 15000 : 0);
      state.sendAgain = false;
    }
  }
}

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
  $('map-refresh').disabled = !navigator.onLine || state.downloadingMap || Boolean(activeCampaign);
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
    if ((!persisted || (quota && free < 200 * MIB_BYTES)) && !sessionStorage.getItem('estrato-aves:aviso-espacio')) {
      sessionStorage.setItem('estrato-aves:aviso-espacio', '1');
      showMessage(persisted ? 'Queda poco espacio para fichas (' + mb(free) + '). Sincroniza o descarga un respaldo.'
        : 'El navegador no protegió el almacenamiento de las fichas. Instala Estrato Aves y descarga un respaldo al volver de cada salida.', true);
    }
  } catch { target.textContent = 'No se pudo comprobar el almacenamiento.'; }
}
const MIB_BYTES = 1024 * 1024;

function offerUpdate(worker) {
  showMessage('Hay una nueva versión de Estrato Aves. Actualiza antes de salir a campo para que todo el equipo use la misma.', false, {
    label: 'Actualizar ahora',
    run: () => {
      if (state.busy || state.sending || usingMicrophone) {
        showMessage('Espera a que termine la operación en curso y vuelve a tocar Actualizar.', true);
        return;
      }
      if (state.dirty) storeDraft().catch(report);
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
    state.shared = await readShared(state.db);
    map = mountMap({sumaco: isSumacoCampaign});
    renderMapStatus();
    applyDraft(await readDraft(state.db));
    await refresh();
    await refreshOutbox();
    drainOutbox();
    setBusy(false);
    form.inert = false;
    openPanel(location.hash.slice(1) || 'registro', false);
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
  const details = event.target.closest('details');
  if (details) details.open = true;
}, true);
form.addEventListener('input', event => {
  if (!formKeys.includes(event.target.id) && event.target.id !== 'restricted') return;
  if (event.target.id === 'observed') showFieldDate();
  if (['kind', 'detection', 'revision_id'].includes(event.target.id)) chooseKind();
  if (['kind', 'detection', 'silueta', 'plumaje', 'conducta', 'voz', 'timbre'].includes(event.target.id)) renderComparison();
  if (['lat', 'lon'].includes(event.target.id)) {
    stopGPS();
    for (const key of ['accuracy', 'altitude', 'altitudeAccuracy', 'gpsSamples']) $(key).value = '';
    $('coordSource').value = 'manual';
    $('gps-status').textContent = 'Coordenadas escritas a mano.';
    $('gps-status').classList.remove('warn');
  }
  if (['name', 'scientific'].includes(event.target.id) && !$('restricted').checked && isSensitiveName($('name').value, $('scientific').value)) {
    $('restricted').checked = true;
    showMessage('Marqué la ubicación como reservada porque la especie es sensible. Puedes desmarcarla si no corresponde.');
  }
  changed();
});
$('gps').addEventListener('click', takeGPS);
for (const id of ['camera', 'photos']) $(id).addEventListener('change', event => addPhotos(event.target));
async function keepAudio(file) {
  state.audio = readAudio(file);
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
    stream = await navigator.mediaDevices.getUserMedia({audio: true});
    recorder = new MediaRecorder(stream, {mimeType: mime, audioBitsPerSecond: 96000});
    const chunks = [];
    let size = 0;
    const finished = new Promise((resolve, reject) => {
      recorder.ondataavailable = ({data}) => {
        chunks.push(data);
        size += data.size;
        if (size >= 14 * 1024 * 1024 && recorder?.state === 'recording') recorder.stop();
      };
      recorder.onerror = () => reject(Error('Se interrumpió la grabación. Comprueba que el micrófono esté disponible.'));
      recorder.onstop = resolve;
      recorder.start(1000);
    });
    window.addEventListener('pagehide', stopOnExit);
    $('record-audio').textContent = 'Detener y adjuntar';
    $('record-audio').disabled = false;
    notice.textContent = 'Grabando en este dispositivo…';
    timer = setTimeout(stopOnExit, 10 * 60 * 1000);
    await finished;
    await keepAudio(new File(chunks, 'grabacion', {type: mime.split(';')[0]}));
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
$('cancel-edit').addEventListener('click', () => {
  if (state.dirty && !window.confirm('¿Salir y descartar los cambios del borrador?')) return;
  applyDraft(null, $('route').value, $('team').value);
  storeDraft().catch(report);
  openPanel('fichas');
});
for (const id of ['search', 'filter-route', 'show-archived']) $(id).addEventListener('input', renderRecords);
for (const id of ['export-route', 'include-restricted']) $(id).addEventListener('input', renderExport);
$('export-zip').addEventListener('click', () => runExport('zip'));
$('queue-drive').addEventListener('click', () => runExport('drive'));
$('map-refresh').addEventListener('click', updateSharedMap);
$('export-backup').addEventListener('click', () => runExport('json'));
$('load-example').addEventListener('click', () => restore(null, true));
$('import-backup').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  restore(file);
});
window.addEventListener('online', () => {
  showNetwork();
  if (!navigator.serviceWorker?.controller) prepareOffline();
  drainOutbox();
  updateSharedMap();
});
window.addEventListener('offline', () => {
  showNetwork();
  state.driveNotice = '';
  renderDrive();
  renderMapStatus('Sin conexión.');
});
window.addEventListener('cuaderno-bloqueado', () => showMessage('Cierra las otras pestañas de Estrato Aves para terminar de abrir el cuaderno.', true));
let hadController = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (hadController) { location.reload(); return; }
  hadController = true;
  if (navigator.serviceWorker.controller) $('offline-ready').textContent = 'Listo sin conexión';
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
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
    $('comparison-scope').textContent = 'Catálogo inicial de ' + localSpeciesCount + ' especies registradas en Wildsumaco y alrededores. Compara los rasgos escritos y seleccionados en este dispositivo.';
    $('comparison').addEventListener('toggle', renderComparison);
  }
  if (activeCampaign) {
    $('map-refresh').hidden = true;
    $('restricted-help').textContent = 'Úsala para nidos, dormideros u otros sitios delicados. Al sincronizar, Drive recibe la ficha con coordenadas generalizadas a unos 1,1 km. La ubicación exacta queda en este dispositivo, en el respaldo y en la descarga manual. Si la ficha ya se había compartido, la versión generalizada reemplaza a la exacta en QGIS, pero el paquete anterior sigue en Drive hasta que la persona propietaria lo borre.';
    $('map-source').parentElement.hidden = true;
    $('drive-help').textContent = 'Sincronizar envía las fichas nuevas o editadas de los recorridos seleccionados. Las reservadas viajan con coordenadas generalizadas y las archivadas se retiran de QGIS. La descarga manual incluye las coordenadas exactas.';
  }
  await start();
}
setupCampaigns({
  openPanel,
  firstBook: openNotebook,
  retry: drainOutbox,
  eraseLocal: async (keys, onBlocked) => {
    if (state.busy || state.sending || state.downloadingMap) throw Error('Hay una operación en curso. Espera a que termine y vuelve a intentarlo.');
    clearTimeout(draftTimer);
    clearTimeout(retryTimer);
    form.inert = true;
    state.db?.close();
    state.db = null;
    await eraseNotebooks(keys, onBlocked);
  },
  beforeSwitch: async () => {
    if (!activeCampaign && !legacyOpen) return;
    if (!state.db || state.busy || state.sending || state.downloadingMap) throw Error('Espera a que termine la operación antes de cambiar de cuaderno.');
    if (state.dirty) {
      clearTimeout(draftTimer);
      await storeDraft();
    }
  },
});
showNetwork();
prepareOffline();
protectStorage();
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
  if (!$('mapa').hidden && !document.hidden && navigator.onLine) updateSharedMap();
}, 30000);
