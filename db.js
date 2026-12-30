// ─────────────────────────────────────────────────────────────
// db.js : accès à IndexedDB. Aucune règle métier, aucun affichage.
// Pour faire évoluer le schéma : augmenter VERSION_BASE et ajouter
// un bloc « if (ancienne < N) » dans onupgradeneeded.
// ─────────────────────────────────────────────────────────────
export const NOM_BASE = 'stock-mozaik';
export const VERSION_BASE = 2;
export const STORES = ['produits', 'lots', 'mouvements', 'bons', 'reliquats', 'meta'];
// Réglages propres à cet appareil : jamais envoyés aux autres.
export const META_APPAREIL = ['brouillonInventaire', 'sync', 'modeEtudiant', 'pinEssais', 'sauvetage', 'aVerifier'];
// Partie d'un objet partagée morceau par morceau : deux personnes peuvent pointer deux lignes du même bon.
// Deux personnes peuvent aussi noter deux régimes différents d'un même produit.
export const MORCEAUX = { bons: 'lignes', meta: 'valeur', produits: 'regimes' };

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
      if (ancienne < 2) {
        // File d'envoi vers les autres appareils, et recalcul du stock d'un lot depuis ses mouvements.
        db.createObjectStore('envois', { keyPath: 'cle' });
        req.transaction.objectStore('mouvements').createIndex('lotId', 'lotId');
        // Deux appareils peuvent importer le même bon hors ligne : le doublon est géré par metier.js.
        req.transaction.objectStore('bons').deleteIndex('cles');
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

const identique = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Découpe la partie partagée d'un objet : lignes d'un bon, ou clés d'un réglage. null si elle ne se découpe pas. */
export function morceaux(store, v) {
  const p = v?.[MORCEAUX[store]];
  if (store === 'bons' && Array.isArray(p)) return Object.fromEntries(p.map((l, _o) => [l.id, { ...l, _o }]));
  if (store === 'produits') return v ? p || {} : null;
  return store === 'meta' && p && typeof p === 'object' && !Array.isArray(p) ? p : null;
}

let prevenir = () => {};
/** f est appelée après chaque enregistrement à envoyer. */
export const surEnregistrement = (f) => { prevenir = f; };

/** Note dans la file d'envoi ce qui a changé, dans la même transaction que le changement. */
async function noter(t, store, id, avant, apres) {
  const envois = t.objectStore('envois'), cle = `${store}~${id}`;
  const e = (await attendre(envois.get(cle))) || { cle, store, id, n: 0, champs: [], sous: [] };
  if (!apres) Object.assign(e, { supprime: true, tout: false, champs: [], sous: [] });
  else if (store === 'meta' && !avant && morceaux(store, apres)) Object.assign(e, { supprime: false, champs: ['cle'], sous: Object.keys(apres.valeur) }); // créé sur deux appareils à la fois : on additionne
  else if (!avant || e.supprime) Object.assign(e, { supprime: false, tout: true });
  else if (!e.tout) {
    const partie = MORCEAUX[store], a = morceaux(store, avant), b = morceaux(store, apres);
    const change = (o1, o2) => [...new Set([...Object.keys(o1), ...Object.keys(o2)])].filter((k) => !identique(o1[k], o2[k]));
    // La quantité d'un lot n'est jamais envoyée : chaque appareil la recalcule depuis les mouvements.
    const champs = change(avant, apres).filter((k) => !(store === 'lots' && k === 'qte') && !(k === partie && a && b));
    const sous = a && b ? change(a, b) : [];
    if (!champs.length && !sous.length) return false;
    e.champs = [...new Set([...e.champs, ...champs])]; e.sous = [...new Set([...e.sous, ...sous])];
  }
  e.n++;
  delete e.refuse; // corrigé depuis : à renvoyer
  await attendre(envois.put(e));
  return true;
}

/**
 * Exécute fn dans UNE transaction : tout est écrit, ou rien.
 * Dans fn, n'attendre que des opérations de base (pas de fetch ni de dialogue).
 * journal: false = ne pas envoyer aux autres appareils (données reçues, restauration).
 */
export async function transaction(stores, mode, fn, { journal = true } = {}) {
  const db = await ouvrir();
  const suivre = journal && mode === 'readwrite' && stores.some((x) => STORES.includes(x));
  if (suivre) stores = [...new Set([...stores, 'envois'])];
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let resultat, erreur, aEnvoyer = false;
    const s = (nom) => {
      const o = t.objectStore(nom);
      const poser = async (v, op) => {
        const id = v[o.keyPath], partage = suivre && STORES.includes(nom) && !(nom === 'meta' && META_APPAREIL.includes(id));
        const avant = partage ? await attendre(o.get(id)) : null;
        const r = await attendre(op === 'add' ? o.add(v) : o.put(v));
        if (partage && await noter(t, nom, id, avant, v)) aEnvoyer = true;
        return r;
      };
      return {
        lire: (cle) => attendre(o.get(cle)),
        tous: () => attendre(o.getAll()),
        parIndex: (index, valeur) => attendre(o.index(index).getAll(valeur)),
        ecrire: (v) => poser(v, 'put'),
        ajouter: (v) => poser(v, 'add'),
        supprimer: async (cle) => {
          await attendre(o.delete(cle));
          if (suivre && STORES.includes(nom)) { await noter(t, nom, cle, null, null); aEnvoyer = true; }
        },
        vider: () => attendre(o.clear()),
      };
    };
    t.oncomplete = () => { resolve(resultat); if (aEnvoyer) prevenir(); };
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
