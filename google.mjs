// The installed app always retains its local copy until Drive confirms the complete file.
export const google = document.documentElement.dataset.receptor === 'google';
const sessionKey = 'estrato-aves:sesion:' + new URL('.', location.href).pathname;
const block = 1024 * 1024;
let endpoint;
async function getEndpoint() {
  if (!endpoint) {
    const res = await fetch('./proyecto.json', {cache:'no-store'});
    const config = res.ok && await res.json();
    if (!config || !/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(config.receptor || '')) {
      throw Error('El receptor de Drive está pendiente de activación. Tu salida sigue guardada en este dispositivo.');
    }
    endpoint = config.receptor;
  }
  return endpoint;
}
export async function rpc(action, payload={}) {
  const token = localStorage.getItem(sessionKey);
  if (!token && action !== 'activate') throw Error('Activa tu invitación en QGIS para compartir la salida.');
  const response = await fetch(await getEndpoint(), {method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
    headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,token,...payload}),signal:AbortSignal.timeout(120000)});
  const json = await response.json();
  if (!json.ok) {
    if (json.auth === false && action !== 'activate') localStorage.removeItem(sessionKey);
    throw Error(json.error || 'Drive todavía no confirmó el envío.');
  }
  return json;
}
function encode(buffer) {
  const bytes=new Uint8Array(buffer), chunks=[];
  for(let i=0;i<bytes.length;i+=8192) chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
  return btoa(chunks.join(''));
}
export async function sendGoogle(digest,blob,check = async () => {}) {
  let answer=await rpc('start',{digest,size:blob.size});
  while (!answer.file) {
    const offset=answer.next;
    if (!Number.isSafeInteger(offset) || offset<0 || offset>=blob.size) throw Error('Drive informó una posición de carga inválida.');
    const part=await blob.slice(offset,offset+block).arrayBuffer();
    await check();
    answer=await rpc('part',{digest,size:blob.size,offset,data:encode(part)});
    if (!answer.file && answer.next<=offset) throw Error('Drive aún no confirmó este fragmento.');
  }
  return answer;
}
export async function apiFetch(path,options={}) {
  if(!google) return fetch(path,options);
  try {
    if (path.endsWith('/invitacion')) {
      if (!options.body && !localStorage.getItem(sessionKey)) {
        await getEndpoint();
        return Response.json({autorizado:false});
      }
      let result;
      if (options.body) {
        // Persist the device's nonce before redemption, so a lost response can be retried.
        const nonce=localStorage.getItem(sessionKey+':alta') || crypto.randomUUID()+crypto.randomUUID();
        localStorage.setItem(sessionKey+':alta',nonce);
        result=await rpc('activate',{code:options.body,nonce});
        localStorage.setItem(sessionKey,result.session);
        localStorage.removeItem(sessionKey+':alta');
      } else await rpc('access');
      return Response.json({autorizado:true});
    }
    if (path.endsWith('/retiros')) return Response.json(await rpc('withdraw',JSON.parse(options.body)));
    if (path.endsWith('/mapa')) return Response.json(await rpc('map'));
    const match=/\/evidencia\/([a-f0-9]{64})\/(.+)$/.exec(path);
    if (match) {
      const chunks=[];
      let offset=0, mime;
      for (;;) {
        const item=await rpc('media',{digest:match[1],ref:decodeURIComponent(match[2]),offset});
        mime=item.mime;
        const bytes=Uint8Array.from(atob(item.data),c=>c.charCodeAt(0));
        chunks.push(bytes);offset+=bytes.length;
        if (offset===item.size) break;
        if (!bytes.length || offset>item.size) throw Error('Adjunto incompleto.');
      }
      return new Response(new Blob(chunks,{type:mime}),{headers:{'Content-Type':mime}});
    }
    throw Error('Operación desconocida.');
  } catch(error) { return Response.json({error:error.message},{status:503}); }
}
