import {fileHash} from './sha256.mjs';
const DRIVE = 'https://www.googleapis.com/drive/v3/';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const MARKER = 'campana-v1';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FIELDS = 'id,name,mimeType,appProperties,capabilities(canAddChildren,canShare),owners(permissionId),ownedByMe,trashed';
const RECEIPT = 'id,name,parents,sha256Checksum,size,trashed';
const ORTHO_NAME = 'estrato-ortofoto.eaves';
const MAX_ORTHO = 2 * 1024 ** 3;
function checkOrtho(f,folder) {
  if (!ID.test(folder.ownerId || '') || !ID.test(f?.id || '') || f.trashed ||
      f.owners?.[0]?.permissionId!==folder.ownerId || f.lastModifyingUser?.permissionId!==folder.ownerId ||
      f.name!==ORTHO_NAME || !Array.isArray(f.parents) || !f.parents.includes(folder.id) ||
      f.appProperties?.estratoOrto!=='v1' || !/^[a-f0-9]{64}$/.test(f.sha256Checksum) ||
      !Number.isSafeInteger(Number(f.size)) || Number(f.size)<12 || Number(f.size)>MAX_ORTHO)
    throw Error('No se pudo verificar la ortofoto del propietario. Se conserva la copia local.');
}
const MAP_NAME = 'estrato-mapa.geojson';
const MAP_FIELDS = RECEIPT + ',owners(permissionId),lastModifyingUser(permissionId),appProperties';
async function sha(blob) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
}
function checkMap(f,folder) {
  if (!folder.ownerId || f.owners?.[0]?.permissionId!==folder.ownerId || f.lastModifyingUser?.permissionId!==folder.ownerId ||
      !ID.test(f.id) || f.trashed || f.name!==MAP_NAME || !f.parents?.includes(folder.id) || f.appProperties?.estratoMapa!=='v1' ||
      !/^[a-f0-9]{64}$/.test(f.sha256Checksum) || !(Number(f.size)>0 && Number(f.size)<=10*1024*1024)) {
    throw Error('No se pudo verificar el plan del propietario. Se conserva el mapa guardado.');
  }
}
const LISTED = RECEIPT + ',description';
const CHUNK = 8 * 1024 * 1024; // A multiple of 256 KiB, as Drive requires for resumable uploads.
const INDEX = 'estrato-aves-versiones:';

// The file description carries the UID and revision of each record, so other devices can
// reconcile their queue without downloading the whole package.
export function describeVersions(versions) {
  const text = INDEX + JSON.stringify(versions);
  return text.length <= 25000 ? text : '';
}

export function readDescribedVersions(description) {
  if (typeof description !== 'string' || !description.startsWith(INDEX)) return null;
  try {
    const versions = JSON.parse(description.slice(INDEX.length));
    const valid = Array.isArray(versions) && versions.length && versions.every(item => Array.isArray(item) && item.length === 2 &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item[0]) && Number.isSafeInteger(item[1]) && item[1] > 0);
    return valid ? versions : null;
  } catch { return null; }
}
const ID = /^[A-Za-z0-9_-]{10,150}$/;
const api = (path, query) => DRIVE + path + (query ? '?' + new URLSearchParams(query) : '');
const json = value => ({headers: {'Content-Type': 'application/json'}, body: JSON.stringify(value)});

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(Error('No se pudo cargar la conexión de Google.')); };
    document.head.append(script);
  });
}

let sdk;
export function loadDriveSdk() {
  sdk ||= Promise.all([
    globalThis.google?.accounts?.oauth2 || loadScript('https://accounts.google.com/gsi/client'),
    globalThis.gapi || loadScript('https://apis.google.com/js/api.js'),
  ]).then(() => new Promise((resolve, reject) => {
    globalThis.gapi.load('picker', {callback: resolve, onerror: reject, timeout: 15000, ontimeout: reject});
  })).catch(error => { sdk = null; throw error; });
  return sdk;
}

export function authorizeDrive(clientId) {
  const oauth = globalThis.google.accounts.oauth2;
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      include_granted_scopes: false,
      callback: response => {
        if (response.error || !response.access_token || !oauth.hasGrantedAllScopes(response, SCOPE)) {
          reject(Error('Google todavía no autorizó la conexión a Drive.'));
          return;
        }
        resolve(new DriveConnection(response.access_token, Number(response.expires_in)));
      },
      error_callback: () => reject(Error('Se cerró la ventana de Google. Vuelve a conectar cuando quieras.')),
    });
    client.requestAccessToken({prompt: 'select_account'});
  });
}

export function campaignId(input) {
  const value = input.trim();
  if (ID.test(value)) return value;
  try {
    const url = new URL(value);
    const app = new URL('.', location.href);
    if (url.origin === app.origin && [app.pathname, app.pathname + 'index.html'].includes(url.pathname)) {
      const id = new URLSearchParams(url.hash.slice(1)).get('campana') || '';
      if (ID.test(id)) return id;
    }
  } catch { /* The input may be an unfinished link. */ }
  return '';
}

export class DriveConnection {
  #token;
  #expires;
  constructor(token, seconds) {
    this.#token = token;
    this.#expires = Date.now() + seconds * 1000;
  }

  get ready() { return Date.now() + 10000 < this.#expires; }

  async request(url, options = {}) {
    if (!this.ready) throw Error('Conecta Google Drive para seguir sincronizando.');
    const response = await fetch(url, {
      ...options,
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: {...options.headers, Authorization: 'Bearer ' + this.#token},
      signal: options.signal && AbortSignal.any ? AbortSignal.any([options.signal,AbortSignal.timeout(120000)]) : options.signal || AbortSignal.timeout(120000),
    });
    if (response.status === 401) {
      this.#expires = 0;
      throw Error('La autorización de Google venció. Conecta Drive de nuevo.');
    }
    return response;
  }

  async data(url, options) {
    const response = await this.request(url, options);
    if (!response.ok) {
      const text = response.status === 403 || response.status === 404
        ? 'Esta cuenta no tiene acceso suficiente a la carpeta. Revisa con quién se compartió e inténtalo de nuevo.'
        : 'Drive no pudo completar la operación (HTTP ' + response.status + ').';
      throw Error(text);
    }
    return response.json();
  }

  async identify() {
    const {user} = await this.data(api('about', {fields: 'user(permissionId,emailAddress)'}));
    if (!ID.test(user?.permissionId || '')) throw Error('Drive no pudo identificar la cuenta conectada.');
    this.account = user.permissionId;
    this.email = user.emailAddress || '';
  }

  async create(name, area = '') {
    const folder = await this.data(api('files', {fields: FIELDS}), {
      method: 'POST',
      ...json({name: 'Estrato Aves - ' + name, description: area, mimeType: FOLDER, writersCanShare: false, appProperties: {estratoAves: MARKER}}),
    });
    return this.validateFolder(folder);
  }

  validateFolder(folder, readOnly = false) {
    if (!ID.test(folder?.id || '') || folder.trashed || folder.mimeType !== FOLDER ||
        folder.appProperties?.estratoAves !== MARKER || (!readOnly && !folder.capabilities?.canAddChildren)) {
      throw Error(readOnly ? 'Elige una carpeta de campaña creada por Estrato Aves.' : 'Elige la carpeta de campaña del QR con una cuenta invitada como editora.');
    }
    return {id: folder.id, name: folder.name, account: this.account, owner: folder.ownedByMe === true, ownerId: folder.owners?.[0]?.permissionId};
  }

  async open(id, readOnly = false) {
    if (!ID.test(id)) throw Error('Elige una carpeta válida de Drive.');
    return this.validateFolder(await this.data(api('files/' + id, {fields: FIELDS})), readOnly);
  }

  async join(id, config) {
    // A previously authorized folder can be reopened directly. A new guest uses Picker
    // to authorize the exact folder under the per-file scope.
    const response = await this.request(api('files/' + id, {fields: FIELDS}));
    if (response.ok) return this.validateFolder(await response.json());
    if (response.status !== 403 && response.status !== 404) throw Error('Drive no pudo verificar la campaña.');
    const folder = await this.pickFolder(config, 'Selecciona en Drive la carpeta indicada por tu anfitrión', true);
    if (folder !== id) throw Error('La carpeta seleccionada debe coincidir con la del QR.');
    return this.open(id);
  }

  pickFolder(config, title, sharedOnly = false) {
    const picker = globalThis.google.picker;
    return new Promise((resolve, reject) => {
      const view = new picker.DocsView(picker.ViewId.FOLDERS)
        .setIncludeFolders(true).setSelectFolderEnabled(true);
      if (sharedOnly) view.setOwnedByMe(false);
      const dialog = new picker.PickerBuilder().addView(view).setAppId(config.appId)
        .setDeveloperKey(config.pickerKey).setOAuthToken(this.#token).setOrigin(location.origin)
        .setTitle(title)
        .setCallback(result => {
          if (result.action === picker.Action.PICKED) resolve(result.docs[0]?.id);
          if (result.action === picker.Action.CANCEL) reject(Error('Se cerró el selector de Drive.'));
          if (result.action === 'error') reject(Error('Google Picker no pudo abrir las carpetas.'));
        }).build();
      dialog.setVisible(true);
    });
  }

  // A folder grant with drive.file does not imply grants for its contents.
  // Picker is a permission UI. Never accept a picked file as a trusted layer.
  async pickLayers(campaign,config) {
    if(this.account!==campaign.account) throw Error('Conecta la cuenta de esta campaña.');
    const folder=await this.open(campaign.id,true);
    if(folder.id!==campaign.id || !folder.ownerId || (campaign.ownerId && campaign.ownerId!==folder.ownerId))
      throw Error('No se pudo confirmar la carpeta original.');
    const picker=globalThis.google.picker;
    const docs=await new Promise((resolve,reject)=>{
      const view=new picker.DocsView(picker.ViewId.DOCS).setParent(folder.id)
        .setIncludeFolders(false).setSelectFolderEnabled(false).setMode(picker.DocsViewMode.LIST);
      const dialog=new picker.PickerBuilder().addView(view).setAppId(config.appId)
        .setDeveloperKey(config.pickerKey).setOAuthToken(this.#token).setOrigin(location.origin)
        .enableFeature(picker.Feature.MULTISELECT_ENABLED)
        .setTitle('Selecciona estrato-mapa.geojson y estrato-ortofoto.eaves')
        .setCallback(result=>{
          if(result.action===picker.Action.PICKED)resolve(result.docs);
          if(result.action===picker.Action.CANCEL)resolve(null);
          if(result.action==='error')reject(Error('No se pudo abrir el selector de Google.'));
        }).build();
      dialog.setVisible(true);
    });
    if(!docs)return null;
    if(!Array.isArray(docs) || !docs.length || docs.length>2 ||
        docs.some(d=>!ID.test(d?.id || '') || ![MAP_NAME,ORTHO_NAME].includes(d.name)))
      throw Error('Selecciona solo estrato-mapa.geojson o estrato-ortofoto.eaves de esta campaña.');
    const names=new Set();
    for(const doc of docs) {
      const f=await this.data(api('files/'+doc.id,{fields:MAP_FIELDS}));
      if(f.id!==doc.id || f.name!==doc.name || names.has(doc.name)) throw Error('Revisa los archivos elegidos.');
      (doc.name===MAP_NAME ? checkMap : checkOrtho)(f,folder);
      names.add(doc.name);
    }
    return {plan:names.has(MAP_NAME),ortho:names.has(ORTHO_NAME)};
  }

  async invite(campaign, email) {
    const folder = await this.open(campaign.id);
    if (!folder.owner || folder.account !== campaign.account) {
      throw Error('Solo la cuenta propietaria puede invitar a esta campaña.');
    }
    await this.data(api('files/' + folder.id + '/permissions', {sendNotificationEmail: 'false', fields: 'id'}), {
      method: 'POST', ...json({type: 'user', role: 'writer', emailAddress: email}),
    });
  }

  async reserveId() {
    const {ids} = await this.data(api('files/generateIds', {count: 1, space: 'drive'}));
    if (!ID.test(ids?.[0] || '')) throw Error('Drive no reservó un identificador para la salida.');
    return ids[0];
  }

  async campaignPackages(campaign, readOnly = false) {
    if (this.account !== campaign.account) throw Error('Conecta la cuenta de esta campaña.');
    await this.open(campaign.id, readOnly);
    const receipts = [];
    let pageToken;
    do {
      const page = await this.data(api('files', {
        q: "'" + campaign.id + "' in parents and trashed = false and name contains 'estrato-aves-'",
        fields: 'nextPageToken,incompleteSearch,files(' + LISTED + ')',
        pageSize: 1000, ...(pageToken && {pageToken}),
      }));
      if (page.incompleteSearch || !Array.isArray(page.files)) throw Error('Drive no devolvió el historial completo. La salida sigue en cola.');
      for (const file of page.files) {
        const match = /^estrato-aves-([a-f0-9]{64})\.zip$/.exec(file.name);
        if (!match) continue;
        this.verify(file, campaign.id, file.name, match[1], Number(file.size));
        const versions = readDescribedVersions(file.description);
        receipts.push({digest: match[1], driveId: file.id, name: file.name, ...(versions && {versions})});
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
    return receipts;
  }

  // Only maps written by the folder owner qualify, even when every guest can add observations.
  async campaignMap(campaign) {
    return this.ownerLayer(campaign,MAP_NAME,checkMap);
  }

  async ownerLayer(campaign,name,check) {
    if (this.account !== campaign.account) throw Error('Conecta la cuenta de esta campaña.');
    const folder = await this.open(campaign.id,true);
    if (folder.id!==campaign.id || !folder.ownerId || (campaign.ownerId && campaign.ownerId!==folder.ownerId)) throw Error('No se pudo comprobar la propiedad del mapa.');
    const query = {fields:'nextPageToken,incompleteSearch,files('+MAP_FIELDS+')', pageSize:100,
      q:"'"+folder.id+"' in parents and trashed = false and name = '"+name+"'"};
    const files=[];
    do {
      const page = await this.data(api('files',query));
      if (page.incompleteSearch || !Array.isArray(page.files)) throw Error('Falta parte del índice de mapas.');
      files.push(...page.files.filter(f=>f.name===name && f.owners?.[0]?.permissionId===folder.ownerId));
      query.pageToken=page.nextPageToken;
    } while (query.pageToken);
    if (files.length>1) throw Error('Hay varios mapas principales. El propietario debe conservar solo uno con el nombre '+name+'.');
    if (!files.length) return null;
    check(files[0],folder);
    return files[0];
  }

  async campaignOrtho(campaign) {
    return this.ownerLayer(campaign,ORTHO_NAME,checkOrtho);
  }

  async publishOrtho(campaign,blob,{signal,confirm,progress}={}) {
    if (this.account!==campaign.account) throw Error('Conecta la cuenta de esta campaña.');
    const folder=await this.open(campaign.id);
    if (!folder.owner || folder.ownerId!==this.account || folder.id!==campaign.id)
      throw Error('Solo la cuenta propietaria puede publicar la ortofoto.');
    if (!(blob instanceof Blob) || blob.size<12 || blob.size>MAX_ORTHO)
      throw Error('Selecciona una ortofoto válida de hasta 2 GiB.');
    const digest=await fileHash(blob,signal,(n,t)=>progress?.('Verificando',n,t));
    const prior=await this.campaignOrtho(campaign);
    signal?.throwIfAborted();
    if (prior?.sha256Checksum===digest && Number(prior.size)===blob.size) return 'same';
    if (!await confirm(Boolean(prior))) return 'cancel';
    // Recheck after the confirmation pause, before starting a new Drive revision.
    const latest=await this.campaignOrtho(campaign);
    if (latest?.id!==prior?.id || latest?.sha256Checksum!==prior?.sha256Checksum)
      throw Error('La ortofoto de Drive cambió. Vuelve a comprobarla.');
    const id=prior?.id || await this.reserveId();
    const meta=prior?{}:{id,name:ORTHO_NAME,parents:[folder.id],mimeType:'application/octet-stream',
      appProperties:{estratoOrto:'v1'},writersCanShare:false};
    const url=UPLOAD+(prior?'/'+id:'')+'?uploadType=resumable&fields='+encodeURIComponent(MAP_FIELDS);
    signal?.throwIfAborted();
    const start=await this.request(url,{method:prior?'PATCH':'POST',signal,body:JSON.stringify(meta),
      headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/octet-stream',
        'X-Upload-Content-Length':String(blob.size)}});
    if (!start.ok) throw Error('Drive no permitió iniciar la carga. Comprueba el espacio y los permisos.');
    const session=new URL(start.headers.get('Location') || '/invalid',UPLOAD);
    if (session.origin!==new URL(UPLOAD).origin || session.pathname!==new URL(url).pathname ||
        !session.searchParams.get('upload_id') || session.username || session.password)
      throw Error('Drive no devolvió una sesión válida para la ortofoto.');
    const result=await this.uploadChunks(session.href,blob,async offset=>{
      signal?.throwIfAborted();
      progress?.('Subiendo',offset,blob.size);
    },signal);
    if (!result.ok) throw Error('Drive no confirmó la publicación. Comprueba la copia antes de repetir.');
    const file=await result.json();
    checkOrtho(file,folder);
    if (file.id!==id || file.sha256Checksum!==digest || Number(file.size)!==blob.size)
      throw Error('La copia de Drive no coincide con la ortofoto local.');
    return prior?'updated':'created';
  }

  // The destination stages each range in IndexedDB. Never concatenate buffers in RAM.
  async orthoSource(campaign,meta,signal) {
    if (this.account!==campaign.account) throw Error('Conecta la cuenta de esta campaña.');
    const folder=await this.open(campaign.id,true);
    checkOrtho(meta,folder);
    const path='files/'+meta.id;
    const size=Number(meta.size);
    const verify=async()=>{
      signal?.throwIfAborted();
      const current=await this.data(api(path,{fields:MAP_FIELDS}),{signal});
      checkOrtho(current,folder);
      if (current.id!==meta.id || current.sha256Checksum!==meta.sha256Checksum || Number(current.size)!==size)
        throw Error('La ortofoto cambió durante la descarga. Inténtalo de nuevo.');
    };
    await verify();
    return {size,verify,readRange:async(start,end)=>{
      const length=end-start;
      if (start<0 || end>size || length<=0 || length>CHUNK) throw Error('Bloque de ortofoto inválido.');
      const reply=await this.request(api(path,{alt:'media'}),{signal,headers:{Range:'bytes='+start+'-'+(end-1)}});
      const range=reply.headers.get('Content-Range');
      if (!(reply.status===206 || (reply.status===200 && length===size)) ||
          (range && range!=='bytes '+start+'-'+(end-1)+'/'+size)) {
        await reply.body?.cancel();
        throw Error('Drive no devolvió el bloque solicitado. Reintenta la descarga.');
      }
      const part=await reply.blob();
      if (part.size!==length) throw Error('La descarga de la ortofoto está incompleta.');
      return part.arrayBuffer();
    }};
  }

  async downloadMap(campaign,meta) {
    if (this.account!==campaign.account || !ID.test(meta.id)) throw Error('Vuelve a conectar Drive.');
    const folder=await this.open(campaign.id,true);
    const file=await this.data(api('files/'+meta.id,{fields:MAP_FIELDS}));
    checkMap(file,folder);
    this.verify(file,folder.id,MAP_NAME,meta.sha256Checksum,Number(meta.size));
    const reply=await this.request(api('files/'+file.id,{alt:'media'}));
    if (!reply.ok) throw Error('No se pudo descargar el mapa de campaña.');
    const body=await reply.blob();
    if (body.size!==Number(file.size) || await sha(body)!==meta.sha256Checksum) throw Error('El mapa ha cambiado. Actualiza de nuevo.');
    return body;
  }

  async publishMap(campaign,blob,confirmChange) {
    const folder=await this.open(campaign.id);
    if (!folder.owner || this.account!==campaign.account || folder.ownerId!==this.account) throw Error('Solo la cuenta propietaria puede compartir el plan.');
    if (!blob.size || blob.size>10*1024*1024) throw Error('El plan debe ocupar como máximo 10 MiB.');
    const digest=await sha(blob);
    const prior=await this.campaignMap(campaign);
    if (prior?.sha256Checksum===digest) return prior;
    if (!await confirmChange(Boolean(prior))) return null;
    const id=prior?.id || await this.reserveId();
    const metadata=prior ? {} : {id,name:MAP_NAME,mimeType:'application/geo+json',parents:[folder.id],appProperties:{estratoMapa:'v1'}};
    const url=UPLOAD+(prior?'/'+id:'')+'?uploadType=resumable&fields='+encodeURIComponent(MAP_FIELDS);
    const start=await this.request(url,{method:prior?'PATCH':'POST',body:JSON.stringify(metadata),
      headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/geo+json','X-Upload-Content-Length':String(blob.size)}});
    if (!start.ok) throw Error('Drive no aceptó el inicio de la publicación.');
    const session=new URL(start.headers.get('Location') || '/invalid',UPLOAD);
    if (session.origin!==new URL(UPLOAD).origin || session.pathname!==new URL(url).pathname || !session.searchParams.has('upload_id')) {
      throw Error('Drive no devolvió una sesión para el mapa.');
    }
    const response=await this.uploadChunks(session.href,blob,async()=>{});
    if (!response.ok) throw Error('Drive no confirmó el mapa. Actualiza antes de volver a intentarlo.');
    const meta=await response.json();
    this.verify(meta,folder.id,MAP_NAME,digest,blob.size);
    checkMap(meta,folder);
    return meta;
  }

  async historicalPackage(campaign, receipt) {
    if (this.account !== campaign.account || !ID.test(receipt.driveId || '')) throw Error('Conecta la cuenta original de esta campaña.');
    const path = 'files/' + receipt.driveId;
    const meta = await this.data(api(path, {fields: RECEIPT}));
    this.verify(meta, campaign.id, receipt.name, receipt.digest, Number(meta.size));
    if (Number(meta.size) > 128 * 1024 * 1024) throw Error('El paquete anterior supera el tamaño permitido.');
    const response = await this.request(api(path, {alt: 'media'}));
    if (!response.ok) throw Error('Drive no pudo leer la salida anterior.');
    const blob = await response.blob();
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    if (Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') !== receipt.digest) throw Error('La descarga del historial está incompleta.');
    return blob;
  }

  async alreadyUploaded(campaign, upload) {
    if (!upload.driveId) return false;
    if (this.account !== campaign.account) throw Error('Vuelve a conectar la cuenta de esta campaña.');
    const response = await this.request(api('files/' + upload.driveId, {fields: RECEIPT}));
    if (response.status === 404) return false;
    if (!response.ok) throw Error('No se pudo verificar el paquete anterior en Drive.');
    const file = await response.json();
    if (file.trashed) return 'trashed';
    this.verify(file, campaign.id, 'estrato-aves-' + upload.digest + '.zip', upload.digest, upload.blob.size);
    return true;
  }

  async send(campaign, upload, assignId, check = async () => {}) {
    if (this.account !== campaign.account) throw Error('Conecta la cuenta con la que abriste esta campaña.');
    await this.open(campaign.id);
    const {digest, blob} = upload;
    const id = upload.driveId || await assignId(await this.reserveId());
    const name = 'estrato-aves-' + digest + '.zip';
    const metadata = {id, name, mimeType: blob.type || 'application/zip', parents: [campaign.id],
      ...(upload.versions && describeVersions(upload.versions) && {description: describeVersions(upload.versions)})};
    const inspect = api('files/' + id, {fields: RECEIPT});
    const existing = await this.request(inspect);
    if (existing.ok) return this.verify(await existing.json(), campaign.id, name, digest, blob.size);
    if (existing.status !== 404) throw Error('No se pudo comprobar el envío anterior en Drive.');
    let response;
    if (blob.size <= 5 * 1024 * 1024) {
      const boundary = 'estrato_' + crypto.randomUUID();
      const body = new Blob([
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata), '\r\n--' + boundary + '\r\nContent-Type: application/zip\r\n\r\n',
        blob, '\r\n--' + boundary + '--\r\n',
      ]);
      await check();
      response = await this.request(UPLOAD + '?uploadType=multipart&fields=' + encodeURIComponent(RECEIPT), {
        method: 'POST', headers: {'Content-Type': 'multipart/related; boundary=' + boundary}, body,
      });
    } else {
      const start = await this.request(UPLOAD + '?uploadType=resumable&fields=' + encodeURIComponent(RECEIPT), {
        method: 'POST', body: JSON.stringify(metadata), headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'application/zip',
          'X-Upload-Content-Length': String(blob.size),
        },
      });
      if (start.status === 409) return this.verify(await this.data(inspect), campaign.id, name, digest, blob.size);
      if (!start.ok) throw Error('Drive no pudo iniciar la carga. La salida sigue en cola.');
      const session = new URL(start.headers.get('Location') || '/invalid', UPLOAD);
      if (session.origin !== new URL(UPLOAD).origin || session.pathname !== new URL(UPLOAD).pathname ||
          !session.searchParams.has('upload_id')) throw Error('Drive no devolvió una sesión de carga válida.');
      response = await this.uploadChunks(session.href, blob, check);
    }
    if (response.status === 409) return this.verify(await this.data(inspect), campaign.id, name, digest, blob.size);
    if (!response.ok) throw Error('Drive no confirmó la carga. La salida sigue en cola.');
    return this.verify(await response.json(), campaign.id, name, digest, blob.size);
  }

  // Send the package in chunks. After a dropped connection, ask Drive how much arrived and resume.
  async uploadChunks(href, blob, check = async () => {}, signal) {
    let offset = 0;
    let failures = 0;
    for (;;) {
      await check(offset);
      const end = Math.min(offset + CHUNK, blob.size);
      let response;
      try {
        response = await this.request(href, {
          method: 'PUT', signal, body: blob.slice(offset, end),
          headers: {'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + blob.size},
        });
      } catch (error) {
        if (signal?.aborted || !this.ready || ++failures > 4) throw error;
        response = await this.request(href, {method: 'PUT', signal, headers: {'Content-Range': 'bytes */' + blob.size}});
      }
      if (response.status>=500 && ++failures<=4) {
        response=await this.request(href,{method:'PUT',signal,headers:{'Content-Range':'bytes */'+blob.size}});
      }
      if (response.status !== 308) return response;
      const range = /^bytes=0-(\d+)$/.exec(response.headers.get('Range') || '');
      const next = range ? Number(range[1]) + 1 : 0;
      if (next<offset || next>end || next>=blob.size) throw Error('Drive devolvió una posición de carga inválida.');
      if (next <= offset) {
        if (++failures > 4) throw Error('Drive no avanzó con la carga. Vuelve a intentarlo.');
      } else failures = 0;
      offset = next;
    }
  }

  verify(file, folder, name, digest, size) {
    if (file.trashed || !file.parents?.includes(folder) || file.name !== name ||
        file.sha256Checksum !== digest || Number(file.size) !== size) {
      throw Error('El archivo de Drive no coincide con la salida o con la carpeta de campaña.');
    }
    return {file: name, sha256: digest};
  }
}
