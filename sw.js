// Hors ligne : tous les fichiers sont gardés sur la tablette.
// À CHAQUE modification d'un fichier, augmenter VERSION : la tablette
// affichera alors « Nouvelle version disponible ».
const VERSION = 'v3.1';
const CACHE = 'stock-mozaik-' + VERSION;
const FICHIERS = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'metier.js', 'echange.js', 'fournisseurs.js', 'pdf.min.js', 'pdf.worker.min.js',
  'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'exemple-bon.csv', 'exemple-bon.json', 'exemple-catalogue.csv'];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => c.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' }))))));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const nom of await caches.keys()) if (nom.startsWith('stock-mozaik-') && nom !== CACHE) await caches.delete(nom);
  await self.clients.claim();
})()));

self.addEventListener('message', (e) => { if (e.data === 'activer') self.skipWaiting(); });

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
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request, { ignoreSearch: true }))
      || (e.request.mode === 'navigate' && (await cache.match('index.html')))
      || fetch(e.request);
  })());
});
