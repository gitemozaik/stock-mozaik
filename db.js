// ─────────────────────────────────────────────────────────────
// db.js : accès à IndexedDB. Aucune règle métier, aucun affichage.
// Pour faire évoluer le schéma : augmenter VERSION_BASE et ajouter
// un bloc « if (ancienne < N) » dans onupgradeneeded.
// ─────────────────────────────────────────────────────────────
export const NOM_BASE = 'stock-mozaik';
export const VERSION_BASE = 1;
export const STORES = ['produits', 'lots', 'mouvements', 'bons', 'reliquats', 'meta'];

let promesseBase = null;

export function ouvrir() {
  if (promesseBase) return promesseBase;
  promesseBase = new Promise((resolve, reject) => {
    const req = indexedDB.open(NOM_BASE, VERSION_BASE);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      const ancienne = e.oldVersion;
      if (ancienne < 1) {
        db.createObjectStore('produits', { keyPath: 'id' });
        db.createObjectStore('lots', { keyPath: 'id' }).createIndex('produitId', 'produitId');
        const mvt = db.createObjectStore('mouvements', { keyPath: 'id' });
        mvt.createIndex('ts', 'ts');
        mvt.createIndex('operationId', 'operationId');
        // Index unique : dernier rempart contre un bon importé deux fois.
        db.createObjectStore('bons', { keyPath: 'id' })
          .createIndex('cles', 'cles', { unique: true, multiEntry: true });
        db.createObjectStore('reliquats', { keyPath: 'id' });
        db.createObjectStore('meta', { keyPath: 'cle' });
        db.createObjectStore('instantanes', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); promesseBase = null; };
      resolve(req.result);
    };
    req.onerror = () => { promesseBase = null; reject(req.error); };
    req.onblocked = () => reject(new Error("Fermer les autres onglets de l'application, puis réessayer."));
  });
  return promesseBase;
}

const attendre = (req) => new Promise((ok, ko) => {
  req.onsuccess = () => ok(req.result);
  req.onerror = () => ko(req.error);
});

/**
 * Exécute fn dans UNE transaction : tout est écrit, ou rien.
 * Dans fn, n'attendre que des opérations de base (pas de fetch ni de dialogue).
 */
export async function transaction(stores, mode, fn) {
  const db = await ouvrir();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let resultat, erreur;
    const s = (nom) => {
      const o = t.objectStore(nom);
      return {
        lire: (cle) => attendre(o.get(cle)),
        tous: () => attendre(o.getAll()),
        parIndex: (index, valeur) => attendre(o.index(index).getAll(valeur)),
        ecrire: (v) => attendre(o.put(v)),
        ajouter: (v) => attendre(o.add(v)),
        supprimer: (cle) => attendre(o.delete(cle)),
        vider: () => attendre(o.clear()),
      };
    };
    t.oncomplete = () => resolve(resultat);
    t.onabort = () => reject(erreur || t.error || new Error('Enregistrement annulé.'));
    (async () => fn(s))().then(
      (v) => { resultat = v; },
      (e) => { erreur = e; try { t.abort(); } catch { reject(e); } },
    );
  });
}

export const lireMeta = async (cle, defaut = null) =>
  (await transaction(['meta'], 'readonly', (s) => s('meta').lire(cle)))?.valeur ?? defaut;

export const ecrireMeta = (cle, valeur) =>
  transaction(['meta'], 'readwrite', (s) => s('meta').ecrire({ cle, valeur }));

export const mouvementsDepuis = (iso) =>
  transaction(['mouvements'], 'readonly', (s) => s('mouvements').parIndex('ts', IDBKeyRange.lowerBound(iso)));
