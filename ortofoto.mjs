import {fileHash} from './src/campanas/sha256.mjs';
// A local second layer. Keep only the index in JS and read PNGs by byte range.
const MAX_FILE = 2 * 1024 ** 3;
const MAX_HEADER = 2 * 1024 ** 2;
const MAX_TILE = 512 * 1024;
const SIDE = 256;
const bad = () => { throw Error('Paquete de ortofoto incompleto o inválido. Vuelve a exportarlo desde QGIS.'); };
const int = (n,max) => Number.isSafeInteger(n) && n > 0 && n <= max;
const word = (data,i) => new DataView(data.buffer,data.byteOffset,data.length).getUint32(i);

export async function readOrtho(blob) {
  if (blob?.size>MAX_FILE) throw Error('El archivo supera 2 GiB. Exporta un sector más pequeño en QGIS.');
  if (!(blob instanceof Blob) || !int(blob.size,MAX_FILE) || blob.size<12) bad();
  const head = await blob.slice(0,12).arrayBuffer();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  if (decoder.decode(head.slice(0,8)) !== 'EAVES01\n') bad();
  const length = new DataView(head).getUint32(8,true);
  let offset = 12 + length;
  if (!int(length,MAX_HEADER) || offset >= blob.size) bad();
  let info;
  try { info = JSON.parse(decoder.decode(await blob.slice(12,offset).arrayBuffer())); }
  catch { bad(); }
  const {bbox,fecha,fuente,niveles} = info || {};
  if (info?.version!==1 || info.lado!==SIDE || !Array.isArray(niveles) || !int(niveles.length,9) ||
      !Array.isArray(bbox) || bbox.length!==4 || !bbox.every(Number.isFinite) ||
      typeof fuente!=='string' || !fuente.trim() || [...fuente].length>250 || /[\x00-\x1f]/.test(fuente) ||
      typeof fecha!=='string' || !/^\d{4}-\d\d-\d\d$/.test(fecha) || new Date(fecha).toJSON()?.slice(0,10)!==fecha) bad();
  const [w,s,e,n] = bbox;
  if (w < -180 || e>180 || s < -90 || n>90 || e<=w || n<=s || e-w>180) bad();
  let count=0, prev;
  const levels = niveles.map(item=>{
    const {ancho,alto,bytes} = item || {};
    if (![ancho,alto].every(n=>int(n,65536)) ||
        (prev ? Math.ceil(ancho/2)!==prev.ancho || Math.ceil(alto/2)!==prev.alto : Math.max(ancho,alto)>512) ||
        !Array.isArray(bytes) || bytes.length!==Math.ceil(ancho/SIDE)*Math.ceil(alto/SIDE)) bad();
    count+=bytes.length;
    if (count>65536) bad();
    const offsets = new Float64Array(bytes.length+1);
    for (let i=0; i<bytes.length; i++) {
      if (!int(bytes[i],MAX_TILE) || bytes[i]<57) bad();
      offsets[i]=offset;
      offset+=bytes[i];
    }
    offsets[bytes.length]=offset;
    prev={ancho,alto,offsets,blob};
    return prev;
  });
  if (offset!==blob.size) bad();
  return {bbox,fecha,fuente,niveles:levels,count,embeddedOverview:true};
}

const crcTable=Uint32Array.from({length:256},(_,k)=>{
  for(let i=0;i<8;i++) k=k&1 ? 0xedb88320 ^ (k>>>1) : k>>>1;
  return k;
});
function verifyCRC(data,p,n) {
  const end=p+8+n;
  if(end+4>data.length) bad();
  let crc=0xffffffff;
  for(let i=p+4;i<end;i++) crc=crcTable[(crc ^ data[i])&255] ^ (crc>>>8);
  if(((crc^0xffffffff)>>>0)!==word(data,end)) bad();
}

export function checkPNG(data,w,h) {
  if (data.length<57 || word(data,0)!==0x89504e47 || word(data,4)!==0x0d0a1a0a ||
      word(data,8)!==13 || word(data,12)!==0x49484452 || word(data,16)!==w || word(data,20)!==h ||
      data[24]!==8 || data[25]!==6 || data[26] || data[27] || data[28]) bad();
  verifyCRC(data,8,13);
  let idat=false;
  for(let p=33;p<=data.length-12;) {
    const size=word(data,p), type=word(data,p+4);
    verifyCRC(data,p,size);
    if(type===0x49454e44) {
      if(!idat || size || p+12!==data.length) bad();
      return;
    }
    if(type===0x49444154) idat=true;
    // Only plain RGBA tile data, no animation, profiles or other embedded data.
    else bad();
    p+=12+size;
  }
  bad();
}

export async function loadOrthoTile(level,i) {
  const {ancho,alto,offsets,blob}=level;
  const cols=Math.ceil(ancho/SIDE);
  const w=Math.min(SIDE,ancho-(i%cols)*SIDE),h=Math.min(SIDE,alto-Math.floor(i/cols)*SIDE);
  const raw=new Uint8Array(await blob.slice(offsets[i],offsets[i+1]).arrayBuffer());
  checkPNG(raw,w,h);
  const part=new Blob([raw],{type:'image/png'});
  let img;
  if (globalThis.createImageBitmap) img=await createImageBitmap(part);
  else {
    img=new Image();
    const url=URL.createObjectURL(part);
    try { img.src=url; await img.decode(); } finally { URL.revokeObjectURL(url); }
  }
  if(img.width!==w || img.height!==h) {img.close?.();bad();}
  return img;
}

// Validate in bounded batches. An invalid replacement never reaches the active key.
export async function validateOrtho(layer,progress,signal) {
  let checked=0;
  for(const level of layer.niveles) {
    const count=level.offsets.length-1;
    for(let i=0;i<count;i+=3) {
      if(signal.aborted) throw new DOMException('Cancelado','AbortError');
      await Promise.all(Array.from({length:Math.min(3,count-i)},async(_,j)=>{
        const img=await loadOrthoTile(level,i+j);
        img.close?.();
      }));
      checked+=Math.min(3,count-i);
      if (checked%24===0 || checked===layer.count) progress(checked,layer.count);
    }
  }
}

const $=id=>document.getElementById(id);
const size=n=>(n/1048576).toLocaleString('es-EC',{maximumFractionDigits:1})+' MiB';

export async function setupOrtho({read,save,map,campaign,ready,drive,connect}) {
  const file=$('ortho-file'), remove=$('ortho-remove'), fit=$('ortho-fit');
  const msg=$('ortho-status'), bar=$('ortho-progress'), cancel=$('ortho-cancel');
  const modes=$('ortho-modes'), divider=$('ortho-divider');
  let controller, current, mode='photo';
  function switchMode(next) {
    mode=next;
    for(const b of modes.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.layer===mode));
    divider.hidden=mode!=='split';
    map.ortho(current,mode,Number(divider.value)/100);
  }
  function display(layer) {
    current=layer;
    modes.hidden=fit.hidden=remove.hidden=!layer;
    const last=layer?.niveles.at(-1);
    $('ortho-info').textContent=layer ? last.ancho+' × '+last.alto+' px · '+size(last.blob.size) : 'Desde QGIS';
    $('ortho-credit').textContent=layer ? layer.fuente+' · '+layer.fecha : '';
    $('ortho-date').textContent=layer ? layer.fecha : '';
    $('ortho-warning').hidden=true;
    switchMode('photo');
  }
  modes.onclick=e=>{const b=e.target.closest('button');if(b)switchMode(b.dataset.layer);};
  divider.oninput=()=>switchMode('split');
  fit.onclick=()=>{switchMode('photo');map.fitOrtho();};
  cancel.onclick=()=>controller?.abort();
  remove.onclick=async()=>{
    if(controller || !confirm('¿Quitar la ortofoto de este dispositivo? El plan y las fichas se conservan.'))return;
    busy(true);cancel.hidden=true;
    try { await save(null);display(null);msg.textContent='Ortofoto retirada de este dispositivo.'; }
    catch {msg.textContent='No se pudo retirar la ortofoto.';}
    finally {busy(false);}
  };
  const share=$('ortho-share'), fetchMap=$('ortho-download');
  $('ortho-cloud').hidden=!campaign;
  share.hidden=!campaign?.owner;
  if(campaign) $('ortho-help').textContent=campaign.owner
    ? 'Carga un archivo .eaves de QGIS y compártelo si tienes permiso. Cada invitado decide cuándo descargarlo.'
    : 'Descarga la ortofoto antes de salir. Se guarda en esta campaña y podrás abrirla sin señal.';
  function busy(value) {
    file.disabled=remove.disabled=share.disabled=fetchMap.disabled=value;
    cancel.hidden=!value;
  }
  function progress(action,n,total) {
    bar.hidden=false;bar.max=total;bar.value=n;
    msg.textContent=action+' · '+size(n)+' de '+size(total);
  }
  async function checkSpace(bytes) {
    const estimate=await navigator.storage?.estimate?.().catch(()=>null);
    if(estimate && estimate.quota-estimate.usage<bytes)
      throw Error('Espacio insuficiente. Se necesitan al menos '+size(bytes)+' libres para guardar esta copia.');
  }
  async function install(source,signal,digest) {
    let layer;
    const check=async copy=>{
      if(digest && await fileHash(copy,signal,(n,t)=>progress('Verificando',n,t))!==digest)
        throw Error('El archivo descargado no coincide con el de Drive. Se conserva la copia anterior.');
      layer=await readOrtho(copy);
      if(!map.overlaps(layer.bbox) && !confirm('Esta ortofoto queda fuera del plan actual. ¿Guardarla de todos modos?'))
        throw new DOMException('Cancelado','AbortError');
      bar.hidden=false;bar.max=layer.count;bar.value=0;
      msg.textContent='Comprobando '+layer.count+' teselas…';
      await validateOrtho(layer,(done,total)=>{
        bar.value=done;msg.textContent='Comprobando teselas · '+done+' de '+total;
      },signal);
      await source.verify?.();
    };
    await save(source,signal,(n,t)=>progress(digest?'Descargando':'Guardando',n,t),check);
    display(layer);
    map.fitOrtho();
    msg.textContent=digest?'Ortofoto de la campaña guardada sin conexión.':'Guardada sin conexión. La copia queda en este dispositivo.';
  }
  async function run(task,cloud=false) {
    if(controller)return;
    if(cloud && !navigator.onLine) {
      msg.textContent='Sin señal. La copia local sigue disponible si ya la descargaste.';return;
    }
    if(cloud && !ready()) {connect();return;}
    controller=new AbortController();
    busy(true);
    msg.textContent=cloud?'Consultando Drive…':'Leyendo la ortofoto…';
    try {await task(controller.signal);}
    catch(e) {
      msg.textContent=e.name==='AbortError'?'Operación cancelada. Comprueba Drive si estabas publicando.':
        e.name==='QuotaExceededError'?'Espacio insuficiente para guardar la ortofoto.':
        e.name==='Error'?e.message:cloud?'Transferencia interrumpida. Comprueba la conexión y vuelve a intentarlo.':
          'No se pudo leer o guardar el archivo. Revisa la copia local.';
    } finally {
      controller=null;file.value='';bar.hidden=true;busy(false);
    }
  }
  file.onchange=()=>{
    const input=file.files[0];
    if(input)run(async signal=>{
      const blob=input.slice(0,input.size,'application/octet-stream');
      const layer=await readOrtho(blob);
      if(!remove.hidden && !confirm('¿Sustituir la ortofoto local por la del '+layer.fecha+'? El plan y las fichas se conservan.')) {
        msg.textContent='Se conserva la ortofoto anterior.';return;
      }
      await checkSpace(blob.size);
      await install(blob,signal);
    });
  };
  share.onclick=()=>run(async signal=>{
    if(!current) throw Error('Carga una ortofoto de QGIS antes de compartirla.');
    const blob=current.niveles[0].blob;
    const upload=()=>drive().publishOrtho(campaign,blob,{signal,progress,confirm:prior=>confirm(
      (prior?'¿Reemplazar la ortofoto':'¿Publicar la ortofoto')+' de «'+campaign.name+'»?\n'+current.fuente+' · '+
      current.fecha+' · '+size(blob.size)+'\nTodos los invitados podrán guardarla. Revisa la licencia y los sitios sensibles.')});
    const result=navigator.locks ? await navigator.locks.request('estrato-ortofoto-'+campaign.id,{signal},upload) : await upload();
    msg.textContent=result==='same'?'La misma ortofoto ya está en Drive. No se volvió a subir.':
      result==='cancel'?'Publicación cancelada.':'Ortofoto verificada en Drive. Los invitados ya pueden descargarla.';
  },true);
  fetchMap.onclick=()=>run(async signal=>{
    const connection=drive();
    const meta=await connection.campaignOrtho(campaign);
    signal.throwIfAborted();
    if(!meta) {msg.textContent=campaign.owner ? 'La campaña aún no tiene una ortofoto publicada.' :
        'Drive no muestra la ortofoto. Pulsa Autorizar mapas de Drive y elige estrato-ortofoto.eaves. Si falta, consulta al propietario.';return;}
    const bytes=Number(meta.size);
    if(current && current.niveles[0].blob.size===bytes &&
        await fileHash(current.niveles[0].blob,signal,(n,t)=>progress('Verificando',n,t))===meta.sha256Checksum) {
      msg.textContent='Ya tienes esta versión sin conexión. No se volvió a descargar.';return;
    }
    await checkSpace(bytes);
    if(!confirm('¿Descargar '+size(bytes)+' de «'+campaign.name+'»? Se recomienda usar wifi.'+
        (current?' La copia local se sustituirá cuando termine la verificación.':''))) {
      msg.textContent='Descarga cancelada.';return;
    }
    const source=await connection.orthoSource(campaign,meta,signal);
    await install(source,signal,meta.sha256Checksum);
  },true);
  busy(true);cancel.hidden=true;
  try {
    const blob=await read();
    if(blob)display(await readOrtho(blob));
  } catch {
    remove.hidden=false;
    msg.textContent='No se pudo abrir la ortofoto guardada. Cárgala de nuevo o quítala.';
  } finally {busy(false);}
}
