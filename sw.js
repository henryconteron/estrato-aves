const PREFIX = 'estrato-aves-' + encodeURIComponent(self.registration.scope) + '-';
const CACHE = PREFIX + 'v0.23.1';
const SHELL = [
  'recursos/jsqr-1.4.0.js', 'src/campanas/lector-qr.mjs',
  'index.html', 'interface.css', 'aves.mjs', 'cuaderno.mjs', 'archivos.mjs', 'guia.mjs',
  'manifest.webmanifest', 'favicon.ico', 'recursos/icon-192.png', 'recursos/icon-512.png', 'recursos/aguila-andina.jpg',
  'qgis/Estrato_Aves_QGIS.zip', 'mapa.mjs', 'institucional.mjs', 'visor.mjs', 'revision.mjs', 'practica.mjs', 'teselas.mjs', 'ortofoto.mjs', 'plan.mjs', 'calculos.mjs', 'src/campanas/mapa.mjs', 'sincronizar_mapa.mjs', 'recursos/mapa-napo.json',
  'recursos/salida-ficticia.json', 'sugerencias.mjs', 'envio.mjs', 'google.mjs',
  'src/campanas/drive.mjs', 'src/campanas/sha256.mjs', 'gps.mjs', 'src/campanas/panel.mjs', 'src/campanas/cuadernos.mjs', 'recursos/qrcode-generator.mjs',
  'recursos/aguila-cuaderno.webp', 'recursos/tipografia/gloock.woff2',
  'recursos/tipografia/dm-sans.woff2', 'recursos/tipografia/simbolos.woff2',
];
const scoped = path => new URL(path, self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(
    SHELL.map(path => new Request(scoped(path), {cache: 'reload'}))
  )));
});

// The page asks for activation only after the person accepts the update.
self.addEventListener('message', event => {
  if (event.data === 'activar') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  const page = event.request.mode === 'navigate' && [scoped('./'), scoped('index.html')].includes(url.href);
  if (!page && !SHELL.some(path => scoped(path) === url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(page ? scoped('index.html') : url.href) || fetch(event.request);
  })());
});
