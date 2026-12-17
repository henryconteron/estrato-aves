import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {DriveConnection} from '../src/campanas/drive.mjs';
import {fileHash} from '../src/campanas/sha256.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const folder={id:'folder_123456',ownerId:'owner_1234567',account:'owner_1234567',owner:true};
function connection() {
  const drive=new DriveConnection('dummy',3600);
  drive.account=folder.account;
  drive.open=async id=>{assert.equal(id,folder.id);return {...folder};};
  return drive;
}
const source=randomBytes(150);
const meta={id:'image_1234567',name:'estrato-ortofoto.eaves',parents:[folder.id],appProperties:{estratoOrto:'v1'},
  size:String(source.length),sha256Checksum:hash(source),owners:[{permissionId:folder.ownerId}],lastModifyingUser:{permissionId:folder.ownerId}};

test('SHA-256 incremental coincide con el nativo en bloques completos y parciales',async()=>{
  for(const n of [0,1,55,56,63,64,65,128,1024*1024+100,4*1024*1024]){
    const bytes=randomBytes(n),b=new Blob([bytes]);
    assert.equal(await fileHash(b),hash(bytes));
  }
  await assert.rejects(fileHash(new Blob([source]),AbortSignal.abort()),{name:'AbortError'});
});

test('una cuenta invitada no puede publicar ni indicando que es propietaria',async()=>{
  const c=connection();
  c.account='invitado_12345';
  c.open=async()=>({...folder,owner:false});
  await assert.rejects(c.publishOrtho({...folder,account:c.account},new Blob([source])),/propietaria/);
  await assert.rejects(c.campaignOrtho(folder),/cuenta/);
});

test('se rechazan capas ajenas, alteradas, duplicadas, incompletas y mayores de 2 GiB',async()=>{
  const c=connection();
  for(const fields of [{lastModifyingUser:{permissionId:'invitado_12345'}},{parents:['other']},{size:'2147483649'},
                        {sha256Checksum:''},{appProperties:{}},{trashed:true},{id:'../a'}]) {
    c.data=async()=>({files:[{...meta,...fields}]});
    await assert.rejects(c.campaignOrtho(folder),/verificar/);
  }
  c.data=async()=>({files:[meta,meta]});
  await assert.rejects(c.campaignOrtho(folder),/varios/);
  c.data=async()=>({files:[{...meta,owners:[{permissionId:'invitado_12345'}]}]});
  assert.equal(await c.campaignOrtho(folder),null);
  c.data=async()=>({files:[],incompleteSearch:true});
  await assert.rejects(c.campaignOrtho(folder),/índice/);
});

test('una copia idéntica y una cancelación no transfieren bytes',async()=>{
  const c=connection();
  c.data=async()=>({files:[meta]});
  c.request=async()=>{throw Error('transferencia inesperada');};
  assert.equal(await c.publishOrtho(folder,new Blob([source])),'same');
  assert.equal(await c.publishOrtho(folder,new Blob([source,source]),{confirm:()=>false}),'cancel');
  await assert.rejects(c.publishOrtho(folder,new Blob([source,source]),{confirm:()=>{
    c.data=async()=>({files:[]});return true;
  }}),/cambió/);
});

test('los bloques incompletos, fuera de orden o de una versión distinta no reemplazan el mapa',async()=>{
  const c=connection();
  c.data=async()=>meta;
  const src=await c.orthoSource(folder,meta);
  c.request=async()=>new Response(source,{status:200});
  await assert.rejects(src.readRange(0,10),/bloque/);
  c.request=async()=>new Response(source.slice(0,5),{status:206});
  await assert.rejects(src.readRange(0,10),/incompleta/);
  c.request=async()=>new Response(source.slice(0,10),{status:206,headers:{'Content-Range':'bytes 0-9/150'}});
  await assert.rejects(src.readRange(10,20),/bloque/);
  assert.deepEqual(Buffer.from(await src.readRange(0,10)),source.slice(0,10));
  c.data=async()=>({...meta,size:'123'});
  await assert.rejects(src.verify(),/cambió/);
});

test('al interrumpirse un envío se consulta el último byte confirmado antes de continuar',async()=>{
  const c=connection(),ranges=[];
  c.request=async(_,options)=>{
    ranges.push(options.headers['Content-Range']);
    if (ranges.length===1)throw Error('corte simulado');
    if (ranges.length===2)return new Response(null,{status:308,headers:{Range:'bytes=0-63'}});
    assert.deepEqual(Buffer.from(await options.body.arrayBuffer()),source.slice(64));
    return Response.json(meta);
  };
  assert.ok((await c.uploadChunks('mock',new Blob([source]))).ok);
  assert.deepEqual(ranges,['bytes 0-149/150','bytes */150','bytes 64-149/150']);
});

test('publicar en la carpeta propietaria, descargar como invitado y actualizar el mismo archivo',async()=>{
  const host=connection(), guest=connection();
  guest.account='invitado_12345';
  const invited={...folder,account:guest.account,owner:false};
  guest.open=async()=>invited;
  const drive=new Map();
  let pending, created=0;
  host.reserveId=async()=>{created++;return meta.id;};
  host.request=guest.request=async function(url,opts={}) {
    const parsed=new URL(url);
    if (opts.method==='POST' || opts.method==='PATCH') {
      assert.equal(this,host);
      pending=opts.method==='POST'?JSON.parse(opts.body):drive.get(meta.id).metadata;
      if(opts.method==='PATCH')assert(parsed.pathname.endsWith('/'+meta.id));
      assert.deepEqual(pending.parents,[folder.id]);
      return new Response(null,{headers:{Location:url+'&upload_id=simulacion'}});
    }
    if(opts.method==='PUT') {
      assert.equal(this,host);
      const bytes=Buffer.from(await opts.body.arrayBuffer());
      const metadata={...pending,size:String(bytes.length),sha256Checksum:hash(bytes),
        owners:meta.owners,lastModifyingUser:meta.lastModifyingUser};
      drive.set(pending.id,{metadata,bytes});
      return Response.json(metadata);
    }
    if(parsed.searchParams.has('q')) {
      const q=parsed.searchParams.get('q');
      assert(q.includes(folder.id) && q.includes(meta.name));
      return Response.json({files:[...drive.values()].map(item=>item.metadata)});
    }
    const {metadata,bytes}=drive.get(parsed.pathname.split('/').at(-1));
    if(!parsed.searchParams.has('alt'))return Response.json(metadata);
    const [a,b]=opts.headers.Range.match(/\d+/g).map(Number);
    return new Response(bytes.slice(a,b+1),{status:206});
  };
  for(const [step,buffer] of [['created',source],['updated',randomBytes(320)]]) {
    assert.equal(await host.publishOrtho(folder,new Blob([buffer]),{confirm:()=>true}),step);
    const remote=await guest.campaignOrtho(invited);
    const copy=await guest.orthoSource(invited,remote);
    const received=Buffer.concat([Buffer.from(await copy.readRange(0,128)),Buffer.from(await copy.readRange(128,copy.size))]);
    await copy.verify();
    assert.deepEqual(received,buffer);
    assert.equal(hash(received),remote.sha256Checksum);
    assert.equal(created,1);
    assert.equal(drive.size,1);
  }
});

test('Picker valida tanto el archivo elegido como la carpeta y el último editor antes de aceptarlo',async t=>{
  const original=globalThis.google, locationBefore=globalThis.location;
  t.after(()=>{globalThis.google=original;globalThis.location=locationBefore;});
  const c=connection();
  c.account='guest_123456';
  c.open=async()=>({...folder,owner:false});
  const camp={...folder,account:c.account,owner:false};
  const config={appId:'demo',pickerKey:'demo'};
  let docs=[{name:meta.name,id:meta.id}];
  globalThis.location={origin:'https://example.test'};
  globalThis.google={picker:{
    ViewId:{DOCS:'d'},DocsViewMode:{LIST:'l'},Feature:{MULTISELECT_ENABLED:'m'},Action:{PICKED:'picked',CANCEL:'cancel'},
    DocsView:class {setParent(id){assert.equal(id,folder.id);return this} setIncludeFolders(){return this} setSelectFolderEnabled(){return this} setMode(){return this}},
    PickerBuilder:class {addView(){return this} setAppId(){return this} setDeveloperKey(){return this} setOAuthToken(){return this} setOrigin(){return this} enableFeature(){return this} setTitle(){return this} setCallback(f){this.cb=f;return this} build(){return this} setVisible(){this.cb({action:'picked',docs})}}
  }};
  c.data=async()=>meta;
  assert.deepEqual(await c.pickLayers(camp,config),{plan:false,ortho:true});
  c.data=async()=>({...meta,parents:['other']});
  await assert.rejects(c.pickLayers(camp,config),/verificar/);
  c.data=async()=>({...meta,lastModifyingUser:{permissionId:c.account}});
  await assert.rejects(c.pickLayers(camp,config),/verificar/);
  docs=[{name:'ajena',id:meta.id}];
  await assert.rejects(c.pickLayers(camp,config),/Selecciona/);
});