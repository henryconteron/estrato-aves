// Offset grid in the plan's own WGS84 extent. No network tile addresses are accepted.
const SIDE = 256;
// Approximate decoded RGBA budget, excluding the overview and three in-flight tiles.
// A small field display needs less memory than a desktop or high-DPI viewport.
function tileBudget(w,h,d) {
  const axis = length => Math.ceil(length*d*2/SIDE)+1;
  return Math.min(96,Math.max(16,axis(w)*axis(h)));
}
const bad = () => { throw Error('Teselas dañadas o incompletas. Vuelve a exportar el plan desde QGIS.'); };
const columns = length => Math.ceil(length / SIDE);

function dimensions(level, index) {
  const stride = columns(level.ancho);
  return [Math.min(SIDE, level.ancho - (index % stride) * SIDE),
    Math.min(SIDE, level.alto - Math.floor(index / stride) * SIDE)];
}

// Check the JPEG frame before asking a phone to allocate memory for it.
function verifyJPEG(data, width, height, limit = 262144) {
  if (typeof data !== 'string' || data.length > limit || data.length % 4 ||
      !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data)) bad();
  const bytes = atob(data);
  const byte = pos => bytes.charCodeAt(pos);
  const word = pos => 256 * byte(pos) + byte(pos+1);
  if (word(bytes.length-2) !== 0xffd9) bad();
  let frame = false;
  for (let i=2; i<bytes.length-2;) {
    if (byte(i++) !== 255) bad();
    while (byte(i) === 255) i++;
    const marker = byte(i++);
    const size = word(i);
    if (!(size >= 2 && i + size <= bytes.length - 2)) bad();
    if ([192,193,194].includes(marker)) {
      const h = word(i+3), w = word(i+5);
      if (frame || size < 8 || !h || !w || Math.max(w,h)>2048 ||
          (width !== undefined && (h !== height || w !== width))) bad();
      frame = true;
    }
    if (marker === 218) {
      if (!frame) bad();
      return;
    }
    i += size;
  }
  bad();
}

export function checkPreview(data, tiles) {
  const prefix = 'data:image/jpeg;base64,';
  const first = tiles?.niveles[0];
  try {
    if (typeof data !== 'string' || !data.startsWith(prefix)) bad();
    verifyJPEG(data.slice(prefix.length), first ? first.ancho/2 : undefined,
      first ? first.alto/2 : undefined, 10*1024*1024);
  } catch {
    throw Error('La imagen de referencia es inválida o excede el tamaño permitido. Vuelve a exportar el plan desde QGIS.');
  }
}

export function readTiles(input, image) {
  if (input === undefined) return null;
  if (!image || input?.version !== 1 || input.lado !== SIDE || !Array.isArray(input.niveles)
      || input.niveles.length < 1 || input.niveles.length > 4) bad();
  let w, h, size = 0;
  const niveles = input.niveles.map(level => {
    const {ancho, alto, datos} = level || {};
    if (![ancho,alto].every(n => Number.isInteger(n) && n >= 2 && n <= 8192 && n % 2 === 0)
      || (w ? (ancho !== w * 2 || alto !== h * 2) : Math.max(ancho,alto) > 1024)
      || !Array.isArray(datos) || datos.length !== columns(ancho)*columns(alto)) bad();
    w = ancho;
    h = alto;
    for (let i=0; i<datos.length; i++) {
      size += datos[i]?.length || 0;
      if (size > 10 * 1024 * 1024) bad();
      verifyJPEG(datos[i], ...dimensions(level,i));
    }
    return {ancho, alto, datos};
  });
  return {version:1, lado:SIDE, niveles};
}

export function tileSummary(tiles) {
  if (!tiles) return '';
  const last = tiles.niveles[tiles.niveles.length-1];
  return tiles.niveles.reduce((n,l) => n+l.datos.length,0) + ' teselas · ' + last.ancho + ' × ' + last.alto + ' px';
}

async function decode(level, index) {
  const src = level.datos[index];
  let img;
  try {
    if (globalThis.createImageBitmap) {
      const raw = atob(src), data = new Uint8Array(raw.length);
      for (let i=0; i<data.length; i++) data[i] = raw.charCodeAt(i);
      img = await createImageBitmap(new Blob([data],{type:'image/jpeg'}));
    } else {
      img = new Image();
      img.src = 'data:image/jpeg;base64,' + src;
      await img.decode();
    }
  } catch { bad(); }
  const [w,h] = dimensions(level,index);
  if (img.width !== w || img.height !== h) { img.close?.(); bad(); }
  return img;
}

// Fully check a new download before replacing the last usable offline copy.
export async function checkTiles(tiles, preview, stored = false) {
  if (!tiles) return;
  const first = tiles.niveles[0];
  if (first.ancho !== preview.naturalWidth*2 || first.alto !== preview.naturalHeight*2) bad();
  if (stored) return;
  for (const level of tiles.niveles) {
    for (let first=0; first<level.datos.length; first+=3) {
      await Promise.all(level.datos.slice(first,first+3).map(async (_,k) => {
        const img = await decode(level,first+k);
        img.close?.();
      }));
    }
  }
}

export function visibleTiles(tiles, rect, width, height, density) {
  const {left,top,right,bottom} = rect;
  if (right<=0 || bottom<=0 || left>=width || top>=height || right<=left || bottom<=top) return [];
  const levels = tiles.niveles;
  let z = -1;
  while (z+1 < levels.length && ((right-left)*density > levels[z+1].ancho/2 ||
      (bottom-top)*density > levels[z+1].alto/2)) z++;
  // Local orthophotos carry the overview as their first tiled level.
  if (tiles.embeddedOverview && z < 0) z = 0;
  for (; z>=0; z--) {
    const level = levels[z];
    const dx = (right-left) / level.ancho, dy = (bottom-top) / level.alto;
    const startX = Math.max(0, Math.floor(-left/(SIDE*dx)));
    const startY = Math.max(0, Math.floor(-top/(SIDE*dy)));
    const endX = Math.min(columns(level.ancho),Math.ceil((width-left)/(SIDE*dx)));
    const endY = Math.min(columns(level.alto),Math.ceil((height-top)/(SIDE*dy)));
    if ((endX-startX)*(endY-startY)>tileBudget(width,height,density)) continue;
    const cells = [];
    const snap = n => Math.round(n*density)/density;
    for (let row=startY; row<endY; row++) {
      for (let col=startX; col<endX; col++) {
        const i = row * columns(level.ancho) + col;
        const x = snap(left+col*SIDE*dx), y = snap(top+row*SIDE*dy);
        const w = snap(Math.min(right,left+(col+1)*SIDE*dx))-x;
        const h = snap(Math.min(bottom,top+(row+1)*SIDE*dy))-y;
        cells.push({level, z, i, key:z+'-'+i, x,y,w,h});
      }
    }
    return cells;
  }
  return [];
}

export function tileRenderer(redraw, onError, load=decode) {
  const cache = new Map(), loading = new Set(), failed = new Set();
  let source, budget, wanted = new Set();
  function trim(limit) {
    for (const [key,img] of cache) {
      if (cache.size <= limit) break;
      if (wanted.has(key)) continue;
      img.close?.();
      cache.delete(key);
    }
  }
  function reset() {
    for (const img of cache.values()) img.close?.();
    cache.clear();
    failed.clear();
    wanted.clear();
    source = null;
  }
  function draw(ctx, tiles, rect, width, height, density) {
    if (tiles !== source) { reset(); source = tiles; }
    if (!tiles) return;
    const cells = visibleTiles(tiles,rect,width,height,density);
    wanted = new Set(cells.map(c=>c.key));
    budget = tileBudget(width,height,density);
    trim(budget);
    for (const {level,i,key,x,y,w,h} of cells) {
      const img = cache.get(key);
      if (img) {
        cache.delete(key);
        cache.set(key,img);
        ctx.drawImage(img,x,y,w,h);
      } else if (loading.size < 3 && !loading.has(key) && !failed.has(key)) {
        loading.add(key);
        load(level,i).then(bitmap=>{
          if (source !== tiles || !wanted.has(key)) { bitmap.close?.(); return; }
          trim(budget-1);
          cache.set(key,bitmap);
        }).catch(()=>{
          if (source === tiles) { failed.add(key); onError(); }
        }).finally(()=>{ loading.delete(key); redraw(); });
      }
    }
  }
  return {draw,reset};
}
