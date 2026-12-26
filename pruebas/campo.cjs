// Optional offline browser checks. No Google credential, network upload or existing profile.
const {chromium}=require(process.env.ESTRATO_PLAYWRIGHT || 'playwright');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
  const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1)||'index.html';
  const f=path.resolve(root,name);
  if(!f.startsWith(root+path.sep)||name.includes('.git')||!fs.existsSync(f)||!fs.statSync(f).isFile())return res.writeHead(404).end();
  const types={mjs:'text/javascript',js:'text/javascript',html:'text/html',css:'text/css',json:'application/json',webmanifest:'application/manifest+json',jpg:'image/jpeg',webp:'image/webp',png:'image/png',woff2:'font/woff2'};
  res.writeHead(200,{'Content-Type':types[name.split('.').pop()]||'application/octet-stream'});
  fs.createReadStream(f).pipe(res);
});
async function check(browser,url,width) {
  const ctx=await browser.newContext({viewport:{width,height:850},acceptDownloads:true});
  const errors=[];
  await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await ctx.addInitScript(()=>{
    window.testsGPS=[];
    navigator.geolocation.watchPosition=(fix,error)=>testsGPS.push({fix,error});
    navigator.geolocation.clearWatch=i=>{testsGPS[i-1].stopped=true;};
  });
  const p=await ctx.newPage();
  p.setDefaultTimeout(14000);
  const el=s=>p.locator(s);
  p.on('dialog',d=>d.accept());
  p.on('pageerror',e=>errors.push(String(e)));
  const tab=name=>el('[data-panel='+name+']').click();
  const getFile=async id=>{
    const pending=p.waitForEvent('download');
    await el(id).click();
    return fs.readFileSync(await (await pending).path());
  };
  const ready=async()=>{
    await p.reload({waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>!document.querySelector('#save').disabled);
    await tab('registro');
  };
  try {
    await p.goto(url);
    await p.waitForFunction(()=>navigator.serviceWorker.controller);
    await p.evaluate(()=>{
      const c={id:'proyecto_pruebas_123',account:'cuenta_pruebas_123',name:'Estrato Aves - Control',owner:true};
      const key='estrato-aves:campanas:'+new URL('.',location.href).pathname;
      localStorage.setItem(key,JSON.stringify([c]));
      localStorage.setItem(key+':activa',c.id+':'+c.account);
    });
    await ctx.setOffline(true);
    await ready();
    await el('#route').fill('Sendero de prueba');
    await el('#kind').selectOption('habitat');
    await el('#notes').fill('Prueba de campo');
    await el('#point').fill('A01');
    await el('#gps').click();
    await el('#lat').fill('-0.5');
    await el('#lon').fill('-77.8');
    await p.evaluate(()=>testsGPS[0].fix({coords:{latitude:-1,longitude:-78,accuracy:4}}));
    const manual=await el('#coordSource').inputValue()==='manual' && await el('#lat').inputValue()==='-0.5' && await el('#lon').inputValue()==='-77.8';
    console.log('Conserva posición manual ante lectura tardía:',manual);
    await el('#gps').click();
    await p.evaluate(()=>testsGPS[0].error({code:1}));
    assert.equal(await el('#gps').innerText(),'Detener GPS');
    await p.evaluate(()=>testsGPS[1].fix({coords:{latitude:-0.5,longitude:-77.8,accuracy:4}}));
    assert.equal(await el('#coordSource').inputValue(),'gps');
    await el('#gps').click();
    await el('#photos').setInputFiles(path.join(root,'recursos/aguila-andina.jpg'));
    await el('#media img').waitFor();
    await p.waitForFunction(()=>!document.querySelector('#audio').disabled);
    const demo=JSON.parse(fs.readFileSync(path.join(root,'recursos/salida-ficticia.json')));
    const audio=Buffer.from(demo.records.find(r=>r.audio).audio.data.split(',')[1],'base64');
    await el('#audio').setInputFiles({name:'a.wav',mimeType:'audio/wav',buffer:audio});
    await p.waitForFunction(()=>document.querySelector('#audio-status').textContent.includes('Audio adjunto'));
    await ready();
    await el('#media img').waitFor();
    await p.waitForFunction(()=>document.querySelector('#media audio')?.duration>0);
    assert.equal(await el('#notes').inputValue(),'Prueba de campo');
    await el('#save').click();
    await p.waitForFunction(()=>document.querySelector('#record-count').textContent==='1');
    await tab('fichas');
    const edit=p.getByRole('button',{name:'Editar y ver evidencia'});
    await edit.click();
    await p.getByRole('button',{name:'Quitar foto 1'}).click();
    await el('#cancel-edit').click();
    await el('#fichas').waitFor();
    const intact=await el('#fichas img').count()===1;
    console.log('Conserva foto tras cancelar:',intact);
    await ready();
    await tab('fichas');
    await edit.click();
    await el('#notes').fill('Segunda revisión');
    await el('#save').click();
    await p.waitForFunction(()=>document.querySelector('#draft-status').textContent==='Ficha guardada');
    await tab('exportar');
    const backup=await getFile('#export-backup');
    const {records}=JSON.parse(backup);
    assert.equal(records.length,1);
    assert.equal(records[0].revision,2);
    assert.equal(records[0].coordSource,'gps');
    assert.equal(records[0].accuracy,4);
    assert.equal(records[0].point,'A01');
    assert.equal(records[0].photos.length,1);
    assert.equal(records[0].audio.ext,'wav');
    await el('#import-backup').setInputFiles({name:'respaldo.json',mimeType:'application/json',buffer:backup});
    await p.waitForFunction(()=>document.querySelector('#message').textContent.includes('ya estaban'));
    assert.equal(await el('#record-count').textContent(),'1');
    await el('#export-zip').evaluate(b=>b.closest('details').open=true);
    const zip=await getFile('#export-zip');
    if(process.env.ESTRATO_QA_DIR) fs.writeFileSync(path.join(process.env.ESTRATO_QA_DIR,'campo-'+width+'.zip'),zip);
    assert(zip.includes(Buffer.from('audios/'+records[0].uid+'.wav')));
    assert(zip.includes(Buffer.from('fotos/'+records[0].uid+'_1.jpg')));
    assert.deepEqual(errors,[]);
    assert(manual && intact);
    console.log('OK',width,'borrador, GPS, foto, audio, edición, respaldo, recuperación y ZIP sin red');
  } finally {await ctx.close();}
}
(async()=>{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const url='http://127.0.0.1:'+server.address().port+'/';
  for(const width of [390,1200]){
    const executablePath=width===1200 && process.env.ESTRATO_SECOND_BROWSER;
    const browser=await chromium.launch(executablePath?{executablePath}:{channel:process.env.ESTRATO_CHANNEL || 'chromium'});
    try{await check(browser,url,width)}finally{await browser.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
