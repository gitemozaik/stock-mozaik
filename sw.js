// Hors ligne : tous les fichiers sont gardés sur la tablette.
// À CHAQUE modification d'un fichier, augmenter VERSION : la tablette
// affichera alors « Nouvelle version disponible ».
const VERSION = 'v4.3';
const CACHE = 'stock-mozaik-' + VERSION;
const FICHIERS = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'metier.js', 'echange.js', 'fournisseurs.js', 'sync.js', 'nuage.js', 'firebase.min.js', 'pdf.min.js', 'pdf.worker.min.js',
  'manifest.webmanifest', 'lecture.js',
  'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'exemple-bon.csv', 'exemple-bon.json', 'exemple-catalogue.csv'];
// Lecteur de dates : lourd et stable, gardé à part pour ne pas le retélécharger à chaque version.
// Changer ce nom seulement si un de ces fichiers est remplacé.
const CACHE_LECTURE = 'lecture-mozaik-1';
const LECTURE = ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm', 'lecture-zones.onnx', 'lecture-texte.onnx'];
async function lecture(url) {
  const cache = await caches.open(CACHE_LECTURE), garde = await cache.match(url);
  if (garde) return garde;
  const rep = await fetch(url);
  if (rep.ok) await cache.put(url, rep.clone());
  return rep;
}

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => c.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' }))))));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const nom of await caches.keys()) if (nom.startsWith('stock-mozaik-') && nom !== CACHE) await caches.delete(nom);
  for (const nom of await caches.keys()) if (nom.startsWith('lecture-mozaik-') && nom !== CACHE_LECTURE) await caches.delete(nom);
  await self.clients.claim();
})()));

self.addEventListener('message', (e) => {
  if (e.data === 'activer') self.skipWaiting();
  if (e.data === 'lecture') e.waitUntil((async () => { for (const f of LECTURE) await lecture(self.registration.scope + f).catch(() => {}); })());
});

// « Partager » depuis Gmail ou Drive : le fichier est déposé ici, l'app le lit à l'ouverture.
async function recevoir(requete) {
  const cache = await caches.open('partage-recu');
  const fichiers = (await requete.formData()).getAll('documents');
  await Promise.all(fichiers.map((f, i) => cache.put(`partage-${i}`, new Response(f, { headers: { 'X-Nom': encodeURIComponent(f.name) } }))));
  return Response.redirect('./?partage=1', 303);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && e.request.url === self.registration.scope + 'partage') { e.respondWith(recevoir(e.request)); return; }
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const nom = e.request.url.slice(self.registration.scope.length).split('?')[0];
  if (LECTURE.includes(nom)) { e.respondWith(lecture(self.registration.scope + nom)); return; }
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request, { ignoreSearch: true }))
      || (e.request.mode === 'navigate' && (await cache.match('index.html')))
      || fetch(e.request);
  })());
});
