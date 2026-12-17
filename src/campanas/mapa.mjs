import {storedMembers, PROTOCOL_PROPERTIES, packageVersions} from '../../archivos.mjs';
import {validateRecord, sensitiveReason, MEDIA_TYPES, ID_FIELDS, readShared, writeShared} from '../../cuaderno.mjs';

function fail() { throw Error('Hay un paquete de mapa incompleto o inválido en la campaña.'); }

export async function unpackMap(blob,digest) {
  const files=new Map();
  for await (const {name,blob:member} of storedMembers(blob)) {
    if (files.has(name) || files.size>=16002) fail();
    files.set(name,member);
  }
  const header=files.get('estrato-aves.json');
  if (!header || header.size>65536) fail();
  const manifest=JSON.parse(await header.text());
  if (manifest.format!=='estrato-aves-qgis' || manifest.version!==1 || manifest.shared!==true) fail();
  const versions=await packageVersions(blob);
  if (versions.length!==manifest.records) fail();
  const {features}=JSON.parse(await files.get('observaciones.geojson').text());
  return features.map(({properties:p,geometry},i)=>{
    const [uid,revision]=versions[i];
    const hidden={uid,revision,hidden:true,packageId:digest};
    // A later withdrawal or sensitive version must also hide the previous public revision.
    if (p.archivada!==false || p.reservado!==false || p.coordenada_generalizada!==false) return hidden;
    if (geometry?.type!=='Point' || !Array.isArray(geometry.coordinates)) fail();
    const [lon,lat]=geometry.coordinates;
    const row={uid,revision,lon,lat,kind:p.tipo,route:p.recorrido,team:p.equipo,visit:p.visita,point:p.punto,
      observer:p.observador,updatedAt:p.actualizado_utc,observedAt:p.fecha_utc,name:p.especie,scientific:p.nombre_cientifico,
      certainty:p.certeza,detection:p.deteccion,identification:p.identificacion,minutes:p.minutos,count:p.cantidad,
      accuracy:p.precision_m,coordSource:p.origen_coordenadas || undefined,gpsSamples:p.lecturas_gps ?? undefined,
      altitude:p.altitud_m,notes:p.notas,archived:false,restricted:false,photos:[],audio:null,packageId:digest};
    for (const [key,field] of Object.entries(PROTOCOL_PROPERTIES)) if (p[field]!=null && p[field]!=='') row[key]=p[field];
    for (const key of Object.keys(ID_FIELDS)) if (p[key]) row[key]=p[key];
    if (sensitiveReason(row)) return hidden;
    function asset(name,type) {
      const member=files.get(name);
      if (!member?.size) fail();
      return member.slice(0,member.size,type);
    }
    for (let j=1;j<=3;j++) if (p['foto_'+j]) {
      const name='fotos/'+uid+'_'+j+'.jpg';
      if (p['foto_'+j]!==name) fail();
      row.photos.push(asset(name,'image/jpeg'));
    }
    if (p.audio) {
      const ext=p.audio.split('.').pop();
      if (!Object.hasOwn(MEDIA_TYPES,ext) || ext==='jpg' || p.audio!=='audios/'+uid+'.'+ext) fail();
      row.audio={ext,blob:asset(p.audio,MEDIA_TYPES[ext])};
    }
    return validateRecord(row);
  });
}

function winner(map,row) {
  const old=map.get(row.uid);
  if (!old || row.revision>old.revision || (row.revision===old.revision &&
      (Number(Boolean(row.hidden))-Number(Boolean(old.hidden)) || row.packageId.localeCompare(old.packageId))>0)) map.set(row.uid,row);
}

// Cache only the winning revision. If a package is removed, rebuild to recover any earlier winners.
export async function mergeMap(previous,receipts,download) {
  const ids=new Map(receipts.map(r=>[r.digest,r]));
  const canReuse=previous?.schema===2 && previous.digests?.every(d=>ids.has(d));
  const known=new Set(canReuse?previous.digests:[]);
  const latest=new Map();
  if (canReuse) for (const r of [...previous.records,...previous.hidden]) winner(latest,r);
  for (const [digest,r] of ids) {
    if (known.has(digest)) continue;
    const rows=await unpackMap(await download(r),digest);
    for (const row of rows) winner(latest,row);
  }
  const records=[],hidden=[];
  for (const row of latest.values()) (row.hidden ? hidden : records).push(row);
  return {schema:2,records,hidden,digests:[...ids.keys()],syncedAt:new Date().toISOString()};
}

export async function pullCampaignMap(db,connection,campaign) {
  const pull=async()=>{
    const receipts=await connection.campaignPackages(campaign);
    const previous=await readShared(db);
    const catalog=await mergeMap(previous,receipts,r=>connection.historicalPackage(campaign,r));
    await writeShared(db,catalog,previous?.schema!==catalog.schema || !previous?.digests || catalog.digests.length!==previous.digests.length ||
      catalog.digests.some((d,i)=>d!==previous.digests[i]));
    return catalog;
  };
  return navigator.locks ? navigator.locks.request('estrato-mapa-'+campaign.id,pull) : pull();
}
