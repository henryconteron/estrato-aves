// The camera and the photo reader share this local decoder. Never open a scanned URL.
import {campaignId} from './drive.mjs';

function frame(source, width, height, fraction, limit) {
  const w = fraction ? Math.round(Math.min(width, height) * fraction) : width;
  const h = fraction ? w : height;
  const scale = Math.min(1, limit / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, (width-w)/2, (height-h)/2, w, h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Boost local contrast, including when the code is surrounded by a dark monitor.
export function enhance(data, width, height) {
  const side = Math.max(32, Math.round(Math.min(width, height)/8));
  for (let y = 0; y < height; y += side) {
    for (let x = 0; x < width; x += side) {
      const x1 = Math.min(x + side, width), y1 = Math.min(y + side, height);
      const levels = new Uint32Array(256);
      for (let row = y; row < y1; row++) {
        for (let col = x; col < x1; col++) levels[data[4*(row*width+col)+1]]++;
      }
      const tail = (x1-x)*(y1-y)*.045;
      let lo = 0, hi = 255, n = 0;
      while (lo < 255 && (n += levels[lo]) < tail) lo++;
      n = 0;
      while (hi > 0 && (n += levels[hi]) < tail) hi--;
      if (hi-lo < 8 || hi-lo > 155) continue;
      for (let row = y; row < y1; row++) {
        for (let col = x; col < x1; col++) {
          const i = 4*(row*width+col);
          data[i] = data[i+1] = data[i+2] = (data[i+1]-lo)*255/(hi-lo);
        }
      }
    }
  }
}

export function createReader() {
  let native;
  try {
    if (globalThis.BarcodeDetector) native = new BarcodeDetector({formats:['qr_code']});
  } catch { /* This browser does not support native QR detection. */ }
  return async (canvas, contrast = false) => {
    const {width, height} = canvas;
    let timer;
    try {
      if (native && !contrast) {
        const hits = await Promise.race([
          native.detect(canvas),
          new Promise((_, reject) => { timer = setTimeout(reject, 550); }),
        ]);
        const hit = hits.find(entry => campaignId(entry.rawValue || '')) || hits[0];
        if (hit?.rawValue) return hit.rawValue;
      }
    } catch { native = null; }
    finally { clearTimeout(timer); }
    await import('../../recursos/jsqr-1.4.0.js');
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
    if (contrast) enhance(pixels.data, width, height);
    return globalThis.jsQR(pixels.data, width, height, {inversionAttempts:'attemptBoth'})?.data || '';
  };
}

export async function readPhoto(file) {
  let source, url;
  try {
    if (file.size > 1024 * 1024 && globalThis.createImageBitmap) {
      try {
        source = await createImageBitmap(file, {resizeWidth:1600, resizeQuality:'high', imageOrientation:'from-image'});
      } catch { /* Some WebViews require HTMLImageElement for camera photos. */ }
    }
    if (!source) {
      source = new Image();
      url = URL.createObjectURL(file);
      source.src = url;
      try { await source.decode(); }
      catch { throw Error('No se pudo abrir la foto. Usa una imagen JPG o PNG, o pega el enlace.'); }
    }
    const read = createReader();
    for (const [fraction, limit] of [[0,1280], [.55,880], [.28,720], [0,880]]) {
      await new Promise(resolve => setTimeout(resolve, 0));
      const canvas = frame(source, source.width, source.height, fraction, limit);
      try {
        const text = await read(canvas) || await read(canvas, true);
        if (text) return text;
      } finally { canvas.width = canvas.height = 0; }
    }
    return '';
  } finally {
    if (url) URL.revokeObjectURL(url);
    source?.close?.();
  }
}

const $ = id => document.getElementById(id);

export function setupScanner({begin, finish}) {
  const video = $('qr-video'), dialog = $('qr-dialog'), live = $('qr-live');
  let session;
  const stop = stream => stream?.getTracks().forEach(track => track.stop());
  function close(message = '', value = '') {
    if (!session) return;
    clearTimeout(session.expire);
    clearTimeout(session.next);
    stop(session.stream);
    video.srcObject = null;
    session = null;
    if (dialog.open) dialog.close();
    finish(value, message);
  }

  async function scan(run) {
    if (run !== session) return;
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      const canvas = frame(video, video.videoWidth, video.videoHeight, 1, 680);
      try {
        const text = await run.read(canvas, run.frames++ % 4 === 3);
        if (run !== session) return;
        if (text) return close('', text);
        if (run.frames === 10) $('qr-tip').textContent = 'Acércate un poco y evita los reflejos. Deja visible el borde blanco.';
      } finally { canvas.width = canvas.height = 0; }
    }
    if (run === session) run.next = setTimeout(() => scan(run).catch(() => {
      if (run === session) close('No se pudo leer el video. Prueba con una foto o pega el enlace.');
    }), 280);
  }

  live.hidden = !navigator.mediaDevices?.getUserMedia || !dialog.showModal;
  live.addEventListener('click', async () => {
    if (session || live.disabled) return;
    const run = session = {read:createReader(), frames:0};
    $('qr-tip').textContent = 'Centra el QR completo con su borde blanco. No necesitas tomar una foto.';
    try {
      dialog.showModal();
      begin();
      run.expire = setTimeout(() => close('No se distinguió el QR. Intenta otra vez con más luz o pega el enlace.'), 30000);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio:false, video:{facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720}},
      });
      if (run !== session) { stop(stream); return; }
      run.stream = stream;
      video.srcObject = stream;
      await video.play();
      await scan(run);
    } catch (error) {
      if (run === session) close(error.name === 'NotAllowedError'
        ? 'La cámara no tiene permiso. Puedes elegir una imagen o pegar el enlace.'
        : 'No se pudo usar la cámara en vivo. Prueba con una foto o pega el enlace.');
    }
  });
  const cancel = () => close();
  $('qr-cancel').addEventListener('click', cancel);
  dialog.addEventListener('cancel', cancel);
  dialog.addEventListener('close', () => { if (!dialog.open) cancel(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  window.addEventListener('pagehide', cancel);
  window.addEventListener('hashchange', cancel);
}
