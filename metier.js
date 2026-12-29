// ─────────────────────────────────────────────────────────────
// metier.js : règles de gestion du stock. Aucun affichage.
// Quantités : toujours en unité de stock du produit (pce, paquet, kg…),
// sauf sur les lignes de bon et reliquats, qui sont en colis du fournisseur.
// Un lot est soit en réserve, soit dans la machine (lieu = 'machine').
// Prix : HTVA.
// ─────────────────────────────────────────────────────────────
import { transaction } from './db.js';

export const UNITES = ['pce', 'paquet', 'sac', 'sachet', 'boîte', 'pot', 'seau', 'barquette', 'bouteille', 'canette', 'brique', 'bac', 'carton', 'rouleau', 'kg', 'L'];
// Un produit a un type de rangement (famille) ; un lot est dans un emplacement précis.
export const FAMILLES = ['Frigo', 'Congélateur', 'Réserve sèche', 'Bar et snacks', 'Entretien'];
export const EMPLACEMENTS_DEFAUT = [
  ['ss1', 'Surgélateur stock 1', 'Congélateur'], ['ss2', 'Surgélateur stock 2', 'Congélateur'], ['gf', 'Grand frigo stock', 'Frigo'],
  ['rs', 'Réserve sèche', 'Réserve sèche'], ['bar', 'Bar et snacks', 'Bar et snacks'],
  ['fb', 'Frigo bar', 'Bar et snacks'], ['ft', 'Frigo Terracotta', 'Bar et snacks'], ['sc', 'Surgélateur cuisine', 'Congélateur'],
  ['fc1', 'Frigo cuisine 1', 'Frigo'], ['fc2', 'Frigo cuisine 2', 'Frigo'], ['ent', 'Entretien', 'Entretien'],
].map(([id, nom, famille]) => ({ id, nom, famille }));
export const MOTIFS_PERTE = { perime: 'Périmé', casse: 'Casse', autre: 'Autre' };
export const JOURS_REVERIF_DDM = 14;

// ── Outils ──
export const nouvelId = () => crypto.randomUUID();
export const arr = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const normaliser = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const cleBon = (fournisseur, numero) =>
  `${normaliser(fournisseur)}|${normaliser(numero).replace(/ /g, '')}`;

const p2 = (n) => String(n).padStart(2, '0');
export const dateLocale = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const joursEntre = (de, a) => Math.round((Date.parse(a + 'T00:00Z') - Date.parse(de + 'T00:00Z')) / 864e5);

function dateValide(a, m, j) {
  const d = new Date(Date.UTC(a, m - 1, j));
  return a >= 2000 && a < 2100 && d.getUTCMonth() === m - 1 && d.getUTCDate() === j ? `${a}-${p2(m)}-${p2(j)}` : null;
}
const finDeMois = (a, m) => (m >= 1 && m <= 12 ? dateValide(a, m, new Date(Date.UTC(a, m, 0)).getUTCDate()) : null);

/** Accepte 3101, 310127, 31/01/27, 31/01/2027, 2027-01-31 et 03/2027 (fin de mois). */
export function lireDate(texte, auj = dateLocale()) {
  const t = String(texte ?? '').trim();
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return dateValide(+m[1], +m[2], +m[3]);
  const siecle = (a) => (+a < 100 ? 2000 + +a : +a);
  let g = t.split(/[^\d]+/).filter(Boolean);
  if (g.length === 1) {
    const c = g[0];
    if (c.length === 4) g = [c.slice(0, 2), c.slice(2)];
    else if (c.length === 6) {
      const court = dateValide(siecle(c.slice(4)), +c.slice(2, 4), +c.slice(0, 2));
      return court || finDeMois(+c.slice(2), +c.slice(0, 2));
    } else if (c.length === 8) g = [c.slice(0, 2), c.slice(2, 4), c.slice(4)];
    else return null;
  }
  if (g.length === 3) return dateValide(siecle(g[2]), +g[1], +g[0]);
  if (g.length === 2) {
    if (g[1].length === 4) return finDeMois(+g[1], +g[0]);
    // Jour + mois sans année : l'année la plus plausible (passé récent toléré).
    const an = +auj.slice(0, 4);
    for (const a of [an, an + 1]) {
      const d = dateValide(a, +g[1], +g[0]);
      if (d && joursEntre(auj, d) >= -30) return d;
    }
  }
  return null;
}

/** Accepte 1,5 / 1.5 / 1 234,56 / 1.234,56 */
export function lireNombre(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let t = String(v ?? '').replace(/[\s\u00a0\u202f€]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return /^-?\d*\.?\d+$|^-?\d+\.$/.test(t) ? Number(t) : null;
}

// ── Lots : péremption et FEFO ──
export const estPerime = (lot, auj = dateLocale()) => (lot.limite ? Date.now() > Date.parse(lot.limite) : lot.typeDate === 'DLC' && !!lot.date && lot.date < auj);

/** perime (DLC passée) · ddm (DDM passée, à vérifier) · bientot · acompleter · ok */
export function statutLot(lot, joursAlerte = 7, auj = dateLocale()) {
  if (lot.limite) return estPerime(lot) ? 'perime' : 'ok'; // en cuisine : limite à l'heure près
  if (lot.typeDate === 'aucune') return 'ok';
  if (!lot.date) return 'acompleter';
  const j = joursEntre(auj, lot.date);
  if (j < 0) {
    if (lot.typeDate === 'DLC') return 'perime';
    return lot.verifieLe && joursEntre(lot.verifieLe, auj) < JOURS_REVERIF_DDM ? 'ok' : 'ddm';
  }
  return j <= joursAlerte ? 'bientot' : 'ok';
}

/** FEFO : date la plus proche d'abord, sans date à la fin, puis ordre d'entrée. */
export const trierFefo = (lots) => [...lots].sort((a, b) =>
  (a.date || '9999').localeCompare(b.date || '9999') || a.entreeLe.localeCompare(b.entreeLe));

export const totalQte = (lots) => arr(lots.reduce((t, l) => t + l.qte, 0));

/** Répartit une sortie sur les lots. Un lot à DLC dépassée n'est jamais utilisé. */
export function allouer(lots, qte, { lotId = null, auj = dateLocale() } = {}) {
  let dispo = trierFefo(lots.filter((l) => l.qte > 0 && !estPerime(l, auj)));
  if (lotId) dispo = [...dispo.filter((l) => l.id === lotId), ...dispo.filter((l) => l.id !== lotId)];
  let reste = qte;
  const prises = [];
  for (const lot of dispo) {
    if (reste <= 0) break;
    const q = arr(Math.min(lot.qte, reste));
    prises.push({ lot, qte: q });
    reste = arr(reste - q);
  }
  return { prises, manque: Math.max(0, reste), perimes: totalQte(lots.filter((l) => l.qte > 0 && estPerime(l, auj))) };
}

export const enMachine = (l) => l.lieu === 'machine';
export const enCuisine = (l) => l.lieu === 'cuisine';
export const enReserve = (l) => !enMachine(l) && !enCuisine(l);
const reserve = (lots) => lots.filter(enReserve);

// ── Fabriques ──
export const nouveauProduit = (p = {}) => ({
  id: nouvelId(), nom: '', zone: FAMILLES[2], emplacement: null, alerte: null, joursDegele: null, joursOuvert: null, unite: 'pce', nomColis: 'carton', contenance: null,
  typeDate: 'DLC', seuil: null, pas: 1, prixRef: null, favori: false, suivi: true, archive: false,
  aRecompter: false, codesBarres: [], refs: [], creeLe: new Date().toISOString(), ...p,
});

const nouveauLot = (produit, qte, d = {}) => ({
  id: nouvelId(), produitId: produit.id, qteInitiale: qte, qte,
  typeDate: d.typeDate || produit.typeDate,
  date: (d.typeDate || produit.typeDate) === 'aucune' ? null : d.date || null,
  prixUnitaire: d.prixUnitaire ?? produit.prixRef ?? null,
  prixEstime: d.prixUnitaire == null || !!d.prixEstime,
  lotFournisseur: d.lotFournisseur || '', temperature: d.temperature ?? null,
  lieu: 'reserve', emplacement: d.emplacement || null, fournisseur: d.fournisseur || '', qteCommandee: d.qteCommandee ?? null, ligneId: d.ligneId || null,
  bonId: d.bonId || null, origine: d.origine || 'manuel', verifieLe: null, entreeLe: new Date().toISOString(),
});

const mouvement = (type, lot, qte, operationId, par, extra = {}) => ({
  id: nouvelId(), ts: new Date().toISOString(), type, operationId, produitId: lot.produitId, lotId: lot.id,
  qte: arr(qte), prixUnitaire: lot.prixUnitaire, prixEstime: lot.prixEstime,
  motif: null, commentaire: '', par, annule: false, ...extra,
});

const exiger = (condition, message) => { if (!condition) throw new Error(message); };

// ── Produits ──
export async function enregistrerProduit(p) {
  exiger(p.nom.trim(), 'Le nom du produit est obligatoire.');
  return transaction(['produits', 'lots'], 'readwrite', async (s) => {
    const tous = await s('produits').tous();
    exiger(!tous.some((x) => x.id !== p.id && !x.archive && normaliser(x.nom) === normaliser(p.nom)),
      `« ${p.nom} » existe déjà dans le catalogue.`);
    const code = p.codesBarres.find((c) => tous.some((x) => x.id !== p.id && !x.archive && x.codesBarres.includes(c)));
    exiger(!code, `Le code-barres ${code} est déjà lié à un autre produit.`);
    const avant = tous.find((x) => x.id === p.id);
    if (avant && avant.unite !== p.unite) {
      const lots = await s('lots').parIndex('produitId', p.id);
      exiger(!lots.some((l) => l.qte > 0), "Impossible de changer l'unité tant qu'il reste du stock.");
    }
    await s('produits').ecrire({ ...p, nom: p.nom.trim() });
    return p;
  });
}

export const archiverProduit = (id) => transaction(['produits', 'lots'], 'readwrite', async (s) => {
  const lots = await s('lots').parIndex('produitId', id);
  exiger(!lots.some((l) => l.qte > 0), 'Il reste du stock : le mettre à zéro par un inventaire avant de retirer le produit.');
  await s('produits').ecrire({ ...(await s('produits').lire(id)), archive: true });
});

/** Retrouve un produit : référence fournisseur, puis code-barres, puis nom exact. */
export function trouverProduit(produits, { fournisseur, reference, codeBarre, libelle }) {
  const actifs = produits.filter((p) => !p.archive);
  const f = normaliser(fournisseur), r = normaliser(reference);
  return (r && actifs.find((p) => refDe(p, f, r)))
    || (codeBarre && actifs.find((p) => p.codesBarres.includes(codeBarre)))
    || (libelle && actifs.find((p) => normaliser(p.nom) === normaliser(libelle))) || null;
}

// ── Entrée, sortie, perte ──
export const entrer = ({ produitId, qte, par, ...infos }) =>
  transaction(['produits', 'lots', 'mouvements'], 'readwrite', async (s) => {
    exiger(qte > 0, 'La quantité doit être supérieure à zéro.');
    const produit = await s('produits').lire(produitId);
    const lot = nouveauLot(produit, arr(qte), infos);
    const op = nouvelId();
    await s('lots').ajouter(lot);
    await s('mouvements').ajouter(mouvement('entree', lot, lot.qte, op, par));
    if (infos.prixUnitaire != null) await s('produits').ecrire({ ...produit, prixRef: infos.prixUnitaire });
    return op;
  });

/**
 * forcer = la personne prend réellement plus que le stock connu :
 * la différence est ajoutée en ajustement et le produit passe « à recompter ».
 */
export const sortir = ({ produitId, qte, par, lotId = null, forcer = false }) =>
  transaction(['produits', 'lots', 'mouvements'], 'readwrite', async (s) => {
    exiger(qte > 0, 'La quantité doit être supérieure à zéro.');
    const produit = await s('produits').lire(produitId);
    const lots = reserve(await s('lots').parIndex('produitId', produitId));
    const { prises, manque, perimes } = allouer(lots, qte, { lotId });
    const op = nouvelId();
    if (manque > 0) {
      exiger(forcer && !perimes, 'Stock utilisable insuffisant.');
      const lot = nouveauLot(produit, manque, { origine: 'ecart' });
      await s('mouvements').ajouter(mouvement('ajustement', lot, manque, op, par, { commentaire: 'Sortie supérieure au stock connu' }));
      prises.push({ lot, qte: manque });
      await s('produits').ecrire({ ...produit, aRecompter: true });
    }
    for (const { lot, qte: q } of prises) {
      await s('lots').ecrire({ ...lot, qte: arr(lot.qte - q) });
      await s('mouvements').ajouter(mouvement('sortie', lot, -q, op, par));
    }
    return op;
  });

export const perdre = ({ lotId, qte, motif, commentaire = '', par }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const lot = await s('lots').lire(lotId);
    exiger(MOTIFS_PERTE[motif], 'Choisir un motif.');
    exiger(qte > 0 && qte <= lot.qte, `La quantité doit être comprise entre 0 et ${lot.qte}.`);
    const op = nouvelId();
    await s('lots').ecrire({ ...lot, qte: arr(lot.qte - qte) });
    await s('mouvements').ajouter(mouvement('perte', lot, -qte, op, par, { motif, commentaire }));
    return op;
  });

// ── Machine à snacks ──
async function deplacer(s, lot, qte, vers, emplacement, op, par) {
  const freres = await s('lots').parIndex('produitId', lot.produitId);
  // Même lot d'origine déjà présent à l'arrivée : on le complète, sinon on en crée un.
  const origine = lot.lotOrigine || lot.id;
  const place = emplacement || freres.find((l) => l.id === origine)?.emplacement || lot.emplacement;
  const cible = freres.find((l) => l.id !== lot.id && (l.lieu || 'reserve') === vers && (l.lotOrigine || l.id) === origine
      && l.date === lot.date && l.typeDate === lot.typeDate && (vers === 'machine' || (l.emplacement || null) === (place || null)))
    || { ...lot, id: nouvelId(), lotOrigine: origine, lieu: vers, emplacement: place, qte: 0, qteInitiale: 0, qteCommandee: null, entreeLe: new Date().toISOString() };
  await s('lots').ecrire({ ...lot, qte: arr(lot.qte - qte) });
  await s('lots').ecrire({ ...cible, qte: arr(cible.qte + qte) });
  const note = { commentaire: vers === 'machine' ? 'Vers la machine' : enMachine(lot) ? 'Retour en réserve' : 'Déplacé' };
  await s('mouvements').ajouter(mouvement('transfert', lot, -qte, op, par, note));
  await s('mouvements').ajouter(mouvement('transfert', cible, qte, op, par, note));
}

/** Déplace tout ou partie d'un lot vers un autre emplacement. */
export const deplacerLot = ({ lotId, qte, emplacement, par }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const lot = await s('lots').lire(lotId);
    exiger(qte > 0 && qte <= lot.qte, `La quantité doit être comprise entre 0 et ${lot.qte}.`);
    if (qte === lot.qte) await s('lots').ecrire({ ...lot, emplacement });
    else await deplacer(s, lot, qte, 'reserve', emplacement, nouvelId(), par);
  });

/** Remplit la machine depuis la réserve, dates les plus proches d'abord. */
export const remplirMachine = ({ produitId, qte, par }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    exiger(qte > 0, 'La quantité doit être supérieure à zéro.');
    const { prises, manque } = allouer(reserve(await s('lots').parIndex('produitId', produitId)), qte);
    exiger(!manque, 'Il n\'y a pas assez de stock utilisable en réserve.');
    const op = nouvelId();
    for (const { lot, qte: q } of prises) await deplacer(s, lot, q, 'machine', null, op, par);
    return op;
  });

export const retirerMachine = ({ lotId, qte, par }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const lot = await s('lots').lire(lotId);
    exiger(qte > 0 && qte <= lot.qte, `La quantité doit être comprise entre 0 et ${lot.qte}.`);
    const op = nouvelId();
    await deplacer(s, lot, qte, 'reserve', null, op, par);
    return op;
  });

/** Relevé : ce qui manque dans la machine a été vendu. comptages : [{ produitId, reste, theorique }] */
export const releverMachine = (comptages, par) =>
  transaction(['lots', 'mouvements', 'meta'], 'readwrite', async (s) => {
    let vendus = 0;
    for (const c of comptages) {
      const op = nouvelId();
      let delta = arr(c.theorique - c.reste);
      const lots = trierFefo((await s('lots').parIndex('produitId', c.produitId)).filter((l) => enMachine(l) && l.qte > 0));
      if (delta < 0) { // plus de pièces que prévu : corrigé sur le lot le plus récent
        const lot = lots.at(-1);
        await s('lots').ecrire({ ...lot, qte: arr(lot.qte - delta) });
        await s('mouvements').ajouter(mouvement('ajustement', lot, -delta, op, par, { commentaire: 'Relevé machine' }));
      }
      for (const lot of lots) {
        if (delta <= 0) break;
        const q = arr(Math.min(lot.qte, delta));
        await s('lots').ecrire({ ...lot, qte: arr(lot.qte - q) });
        await s('mouvements').ajouter(mouvement('vente', lot, -q, op, par, { commentaire: 'Relevé machine' }));
        delta = arr(delta - q); vendus = arr(vendus + q);
      }
    }
    await s('meta').ecrire({ cle: 'releveMachine', valeur: { le: new Date().toISOString(), par, vendus } });
    return vendus;
  });

// ── En cuisine : dégelé, ouvert, réchauffé ──
// Le produit quitte la réserve une seule fois, puis se termine par « Utilisé » ou « Jeté ». Il n'y retourne jamais.
export const ETATS = { degele: 'Dégelé', ouvert: 'Ouvert', rechauffe: 'Réchauffé' };
export const JOURS_DEGELE = 2; // guide Horeca G-023 : 48 h maximum, à 4 °C maximum

/** Limite d'utilisation. Jamais plus tard que la DLC d'origine ou que la limite précédente. */
export function limiteCuisine(etat, jours, lot, maintenant = new Date()) {
  const finDuJour = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59);
  const choix = [etat === 'rechauffe' ? finDuJour(maintenant) : new Date(+maintenant + jours * 864e5)];
  if (lot?.limite) choix.push(new Date(lot.limite));
  else if (lot?.typeDate === 'DLC' && lot.date) choix.push(finDuJour(new Date(lot.date + 'T12:00')));
  return new Date(Math.min(...choix));
}

/** lotId : partir d'un lot déjà en cuisine (réchauffer un produit dégelé). Sinon, FEFO sur la réserve. */
export const preparer = ({ produitId, qte, etat, jours, par, lotId = null }) =>
  transaction(['produits', 'lots', 'mouvements'], 'readwrite', async (s) => {
    exiger(qte > 0, 'La quantité doit être supérieure à zéro.');
    exiger(ETATS[etat] && (etat === 'rechauffe' || jours > 0), "Indiquer dans combien de jours l'utiliser.");
    const tous = await s('lots').parIndex('produitId', produitId);
    const { prises, manque } = allouer(lotId ? tous.filter((l) => l.id === lotId) : reserve(tous), qte);
    exiger(!manque, 'Il n\'y a pas assez de stock utilisable.');
    const op = nouvelId(), note = { commentaire: ETATS[etat] };
    for (const { lot, qte: q } of prises) {
      const limite = limiteCuisine(etat, jours, lot);
      const nouveau = {
        ...lot, id: nouvelId(), lotOrigine: lot.lotOrigine || lot.id, lieu: 'cuisine', etat, limite: limite.toISOString(), typeDate: 'DLC', date: dateLocale(limite),
        qte: q, qteInitiale: 0, qteCommandee: null, entreeLe: new Date().toISOString(),
      };
      await s('lots').ecrire({ ...lot, qte: arr(lot.qte - q) });
      await s('lots').ajouter(nouveau);
      await s('mouvements').ajouter(mouvement('transfert', lot, -q, op, par, note));
      await s('mouvements').ajouter(mouvement('transfert', nouveau, q, op, par, note));
    }
    const produit = await s('produits').lire(produitId);
    if (etat === 'ouvert' && produit.joursOuvert !== jours) await s('produits').ecrire({ ...produit, joursOuvert: jours });
    return op;
  });

export const utiliser = ({ lotId, qte, par }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const lot = await s('lots').lire(lotId);
    exiger(qte > 0 && qte <= lot.qte, `La quantité doit être comprise entre 0 et ${lot.qte}.`);
    await s('lots').ecrire({ ...lot, qte: arr(lot.qte - qte) });
    await s('mouvements').ajouter(mouvement('sortie', lot, -qte, nouvelId(), par, { commentaire: `Utilisé en cuisine (${ETATS[lot.etat].toLowerCase()})` }));
  });

/** Annule une opération entière. La trace reste dans l'historique. */
export const annulerOperation = (operationId, par) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const mvts = await s('mouvements').parIndex('operationId', operationId);
    exiger(mvts.length && !mvts.some((m) => m.annule), 'Cette saisie est déjà annulée.');
    for (const m of mvts) {
      const lot = await s('lots').lire(m.lotId);
      await s('lots').ecrire({ ...lot, qte: arr(lot.qte - m.qte) });
      await s('mouvements').ecrire({ ...m, annule: true, annuleLe: new Date().toISOString(), annulePar: par });
    }
    for (const id of new Set(mvts.map((m) => m.lotId))) {
      exiger((await s('lots').lire(id)).qte >= 0, 'Impossible : une partie de ce lot a déjà été utilisée.');
    }
  });

export const modifierLot = (id, champs) => transaction(['lots'], 'readwrite', async (s) =>
  s('lots').ecrire({ ...(await s('lots').lire(id)), ...champs }));

/** Valeur des pertes. sansPrix = nombre de pertes impossibles à chiffrer. */
export function valeurPertes(mouvements) {
  const p = mouvements.filter((m) => m.type === 'perte' && !m.annule);
  return {
    total: p.reduce((t, m) => t - m.qte * (m.prixUnitaire ?? 0), 0),
    sansPrix: p.filter((m) => m.prixUnitaire == null).length,
  };
}

// ── Bons de livraison ──
/** Compare un bon à ceux déjà connus. bloquant = même fournisseur + même numéro. */
export function chercherDoublon(bon, existants) {
  const exact = existants.find((b) => b.cles.some((c) => bon.cles.includes(c)));
  if (exact) return { bloquant: true, bon: exact };
  const nums = bon.cles.map((c) => c.split('|')[1]);
  const refs = new Set(bon.lignes.map((l) => l.reference).filter(Boolean));
  // Même fournisseur, même jour et au moins la moitié des articles : sans doute la même livraison.
  const memeLivraison = (b) => bon.date && b.date === bon.date && normaliser(b.fournisseur) === normaliser(bon.fournisseur)
    && b.lignes.filter((l) => refs.has(l.reference)).length >= Math.min(refs.size, b.lignes.length) / 2;
  const proche = existants.find((b) => b.cles.some((c) => nums.includes(c.split('|')[1])) || b.empreinte === bon.empreinte || memeLivraison(b));
  return proche ? { bloquant: false, bon: proche } : null;
}

export const ajouterBon = (bon) => transaction(['bons'], 'readwrite', async (s) => {
  exiger(!chercherDoublon(bon, await s('bons').tous())?.bloquant, `Le bon ${bon.numero} a déjà été importé.`);
  await s('bons').ajouter(bon);
});

export const supprimerBon = (id) => transaction(['bons'], 'readwrite', async (s) => {
  exiger((await s('bons').lire(id)).statut !== 'recu', 'Un bon déjà réceptionné ne peut pas être supprimé.');
  await s('bons').supprimer(id);
});

export const modifierLigne = (bonId, ligneId, champs) => transaction(['bons'], 'readwrite', async (s) => {
  const bon = await s('bons').lire(bonId);
  exiger(bon.statut !== 'recu', 'Ce bon est déjà clôturé.');
  Object.assign(bon.lignes.find((l) => l.id === ligneId), champs);
  bon.statut = 'en_cours';
  await s('bons').ecrire(bon);
  return bon;
});

export const refDe = (produit, fournisseur, reference) => produit?.refs.find((r) =>
  normaliser(r.fournisseur) === normaliser(fournisseur) && normaliser(r.ref) === normaliser(reference));

const memeNom = (a, b) => normaliser(a).replace('piece', 'pce') === normaliser(b);

/** Relie une ligne à un produit et traduit le colis du fournisseur en unités de stock. */
export function champsAssociation(ligne, produit, fournisseur) {
  const ref = refDe(produit, fournisseur, ligne.reference);
  const memeUnite = !ligne.uniteStock || ligne.uniteStock === produit.unite;
  const c = {
    produitId: produit.id,
    contenance: (memeUnite && ligne.contenanceBon) || ref?.contenance || (ligne.reference && !ref ? (memeNom(ligne.uniteColis, produit.unite) ? 1 : null) : produit.contenance) || null,
    typeDate: ligne.typeDateBon || produit.typeDate,
  };
  // Facture Bidfood : « 6,00 » pour 1 carton de 6 paquets. On revient au carton commandé.
  if (ligne.condi > 1 && !ligne.uniteBrute && ref && /^carton$/i.test(ref.uniteColis || '')) {
    Object.assign(c, { uniteBrute: ligne.uniteColis, qteCommandee: arr(ligne.qteCommandee / ligne.condi), prixColis: ligne.prixColis == null ? null : ligne.prixColis * ligne.condi, uniteColis: 'carton' });
  } else if (ligne.uniteColis === 'unité' && ref?.uniteColis) c.uniteColis = ref.uniteColis;
  return c;
}

/** Quantité reçue en colis. Un colis entamé ou incomplet se compte au détail. */
export const qteRecue = (l) => (l.statut === 'complet' ? l.qteCommandee
  : l.statut === 'partiel' ? (l.qteRecue || 0) + (l.recuDetail || 0) / (l.contenance || 1) : 0);
export const enStock = (l) => arr(qteRecue(l) * (l.contenance || 0));

/** Ce qui empêche de clôturer une ligne (null si tout est bon). */
export function blocageLigne(l, produit) {
  if (!l.statut) return 'À pointer';
  if (l.statut === 'partiel' && !(qteRecue(l) > 0)) return 'Quantité reçue à saisir';
  if (qteRecue(l) > 0 && !produit) return 'Produit à associer';
  if (qteRecue(l) > 0 && produit.suivi && !(l.contenance > 0)) return 'Contenu du colis à préciser';
  if (arr((l.autres || []).reduce((t, a) => t + (a.qte || 0), 0)) > enStock(l) && produit?.suivi) return 'Plusieurs dates : quantités trop élevées';
  return null;
}

/** Crée les lots et les reliquats en une seule fois. */
export const cloturerReception = (bonId, par, ranger = () => null) =>
  transaction(['bons', 'produits', 'lots', 'mouvements', 'reliquats'], 'readwrite', async (s) => {
    const bon = await s('bons').lire(bonId);
    exiger(bon.statut !== 'recu', 'Ce bon est déjà clôturé.');
    const produits = new Map((await s('produits').tous()).map((p) => [p.id, p]));
    const op = nouvelId();
    for (const l of bon.lignes) {
      const produit = produits.get(l.produitId);
      const souci = blocageLigne(l, produit);
      exiger(!souci, `${l.libelle} : ${souci}`);
      const recue = qteRecue(l);
      const prixUnitaire = l.prixColis != null && l.contenance > 0 ? l.prixColis / l.contenance : null;
      if (recue > 0 && produit.suivi) {
        // Un article peut arriver avec plusieurs dates : un lot par date.
        const autres = (l.autres || []).filter((a) => a.qte > 0);
        const parts = [{ qte: arr(enStock(l) - autres.reduce((t, a) => t + a.qte, 0)), date: l.date }, ...autres].filter((p) => p.qte > 0);
        for (const [i, part] of parts.entries()) {
          const lot = nouveauLot(produit, arr(part.qte), {
            ...l, emplacement: l.emplacement || ranger(produit), date: part.date, prixUnitaire, bonId, ligneId: l.id, fournisseur: bon.fournisseur, origine: 'bon', qteCommandee: i ? null : arr(l.qteCommandee * l.contenance),
          });
          await s('lots').ajouter(lot);
          await s('mouvements').ajouter(mouvement('entree', lot, lot.qte, op, par, { commentaire: `Bon ${bon.numero}` }));
        }
      }
      if (produit) {
        // L'app apprend : la prochaine livraison reconnaîtra cette référence et son contenu.
        const ref = refDe(produit, bon.fournisseur, l.reference);
        const infos = { fournisseur: bon.fournisseur, ref: l.reference, contenance: l.contenance || ref?.contenance || null, uniteColis: ref?.uniteColis || l.uniteColis };
        const maj = {
          ...produit,
          refs: !l.reference ? produit.refs : [...produit.refs.filter((x) => x !== ref), infos],
          contenance: produit.contenance || (l.contenance > 1 ? l.contenance : null),
          nomColis: produit.contenance ? produit.nomColis : l.uniteColis,
          prixRef: prixUnitaire ?? produit.prixRef,
        };
        produits.set(produit.id, maj);
        await s('produits').ecrire(maj);
      }
      const manque = arr(l.qteCommandee - recue);
      if (manque > 0) {
        // Colis incomplet : on compte ce qui manque à l'unité plutôt qu'en fraction de carton.
        const detail = produit && l.contenance > 1 && !Number.isInteger(manque);
        await s('reliquats').ajouter({
          id: nouvelId(), bonId, ligneId: l.id, numero: bon.numero, fournisseur: bon.fournisseur,
          produitId: l.produitId || null, libelle: l.libelle, reference: l.reference,
          uniteColis: detail ? produit.unite : l.uniteColis, contenance: detail ? 1 : l.contenance, prixColis: detail ? prixUnitaire : l.prixColis,
          qteCommandee: detail ? arr(l.qteCommandee * l.contenance) : l.qteCommandee, qteManquante: detail ? arr((l.qteCommandee - recue) * l.contenance) : manque,
          motif: l.statut, commentaire: l.commentaire || '', statut: 'ouvert',
          creeLe: new Date().toISOString(), closLe: null, par, suites: [],
        });
      }
    }
    Object.assign(bon, { statut: 'recu', recuLe: new Date().toISOString(), recuPar: par });
    await s('bons').ecrire(bon);
  });

// ── Facture qui complète une commande déjà importée ──
export const trouverCommande = (facture, bons) => bons.find((b) => b.origine === 'commande' && !b.facture && normaliser(b.fournisseur) === normaliser(facture.fournisseur)
  && b.date && facture.date && Math.abs(joursEntre(b.date, facture.date)) <= 1
  && facture.lignes.filter((l) => b.lignes.some((x) => x.reference === l.reference)).length >= Math.min(b.lignes.length, facture.lignes.length) / 2) || null;

/** Reprend prix et n° de lot, et liste les différences entre reçu (ou commandé) et facturé. */
export const rapprocherFacture = (bonId, facture) => transaction(['bons', 'lots'], 'readwrite', async (s) => {
  const bon = await s('bons').lire(bonId);
  const ecarts = [];
  const lots = bon.statut === 'recu' ? (await s('lots').tous()).filter((l) => l.bonId === bonId) : [];
  for (const l of bon.lignes) {
    const f = facture.lignes.find((x) => x.reference === l.reference);
    l.qteFacturee = f ? f.qteCommandee : 0;
    if (f?.prixColis != null) l.prixColis = f.prixColis;
    if (f && !l.lotFournisseur) l.lotFournisseur = f.lotFournisseur;
    const attendu = arr(bon.statut === 'recu' ? qteRecue(l) : l.qteCommandee);
    if (attendu !== arr(l.qteFacturee)) ecarts.push({ libelle: l.libelle, attendu, facture: l.qteFacturee, unite: l.uniteColis });
    for (const lot of lots.filter((x) => x.ligneId === l.id)) {
      await s('lots').ecrire({ ...lot, lotFournisseur: lot.lotFournisseur || l.lotFournisseur, ...(l.prixColis != null && l.contenance ? { prixUnitaire: l.prixColis / l.contenance, prixEstime: false } : {}) });
    }
  }
  for (const f of facture.lignes) {
    if (f.qteCommandee > 0 && !bon.lignes.some((l) => l.reference === f.reference)) ecarts.push({ libelle: f.libelle, attendu: 0, facture: f.qteCommandee, unite: f.uniteColis });
  }
  bon.facture = facture.numero;
  bon.cles = [...new Set([...bon.cles, ...facture.cles])];
  await s('bons').ecrire(bon);
  return { ecarts, recu: bon.statut === 'recu' };
});

// ── Reliquats ──
export const cloreReliquat = (id, statut, par) => transaction(['reliquats'], 'readwrite', async (s) => {
  const r = await s('reliquats').lire(id);
  exiger(r.statut === 'ouvert', 'Ce reliquat est déjà clos.');
  const le = new Date().toISOString();
  r.suites.push({ le, par, action: statut, qte: r.qteManquante });
  await s('reliquats').ecrire({ ...r, statut, closLe: le });
});

/** Relivraison, éventuellement partielle : le reste demeure ouvert. */
export const relivrerReliquat = ({ id, qteColis, produitId, contenance, par, ...infos }) =>
  transaction(['reliquats', 'produits', 'lots', 'mouvements'], 'readwrite', async (s) => {
    const r = await s('reliquats').lire(id);
    exiger(r.statut === 'ouvert', 'Ce reliquat est déjà clos.');
    exiger(qteColis > 0 && qteColis <= r.qteManquante, `La quantité doit être comprise entre 0 et ${r.qteManquante}.`);
    const produit = await s('produits').lire(produitId);
    if (produit.suivi) {
      exiger(contenance > 0, 'Préciser le contenu du colis.');
      const lot = nouveauLot(produit, arr(qteColis * contenance), {
        ...infos, fournisseur: r.fournisseur, bonId: r.bonId, origine: 'relivraison', prixUnitaire: r.prixColis != null ? r.prixColis / contenance : null,
      });
      await s('lots').ajouter(lot);
      await s('mouvements').ajouter(mouvement('entree', lot, lot.qte, nouvelId(), par, { commentaire: `Relivraison bon ${r.numero}` }));
    }
    const le = new Date().toISOString();
    const reste = arr(r.qteManquante - qteColis);
    r.suites.push({ le, par, action: 'relivre', qte: qteColis });
    await s('reliquats').ecrire({
      ...r, produitId, contenance, qteManquante: reste, statut: reste > 0 ? 'ouvert' : 'relivre', closLe: reste > 0 ? null : le,
    });
  });

// ── Inventaire et corrections ──
/**
 * Comptage d'un produit dans un emplacement. Enregistré tout de suite.
 * lignes : lots connus [{ lotId, compte, theorique, date }] ; nouveaux : [{ qte, date }].
 * L'écart est calculé sur le stock affiché au moment du comptage : une sortie faite entre-temps reste juste.
 */
export const compterProduit = ({ produitId, emplacement, lignes, nouveaux, par, commentaire = 'Inventaire' }) =>
  transaction(['produits', 'lots', 'mouvements', 'meta'], 'readwrite', async (s) => {
    const produit = await s('produits').lire(produitId);
    const op = nouvelId();
    for (const c of lignes) {
      const lot = await s('lots').lire(c.lotId);
      const qte = Math.max(0, arr(lot.qte + c.compte - c.theorique));
      await s('lots').ecrire({ ...lot, qte, date: c.date === undefined ? lot.date : c.date, emplacement });
      if (qte !== lot.qte) await s('mouvements').ajouter(mouvement('ajustement', lot, qte - lot.qte, op, par, { commentaire }));
    }
    for (const n of nouveaux.filter((x) => x.qte > 0)) {
      const lot = nouveauLot(produit, arr(n.qte), { origine: 'inventaire', date: n.date, emplacement });
      await s('lots').ajouter(lot);
      await s('mouvements').ajouter(mouvement('ajustement', lot, lot.qte, op, par, { commentaire }));
    }
    await s('produits').ecrire({ ...produit, aRecompter: false, emplacement: produit.emplacement || emplacement });
    const faits = (await s('meta').lire('comptages'))?.valeur || {};
    faits[emplacement] = { ...faits[emplacement], [produitId]: new Date().toISOString() };
    await s('meta').ecrire({ cle: 'comptages', valeur: faits });
    return op;
  });

export const terminerInventaire = (emplacement, par) => transaction(['meta'], 'readwrite', async (s) => {
  const faits = (await s('meta').lire('comptages'))?.valeur || {};
  const inv = (await s('meta').lire('inventaires'))?.valeur || {};
  inv[emplacement] = { le: new Date().toISOString(), par, comptes: Object.keys(faits[emplacement] || {}).length };
  delete faits[emplacement];
  await s('meta').ecrire({ cle: 'inventaires', valeur: inv });
  await s('meta').ecrire({ cle: 'comptages', valeur: faits });
});

/** Corrige un lot : quantité, date, type de date, emplacement. L'ancienne quantité reste dans l'historique. */
export const corrigerLot = ({ lotId, qte, theorique, par, ...champs }) =>
  transaction(['lots', 'mouvements'], 'readwrite', async (s) => {
    const lot = await s('lots').lire(lotId);
    exiger(qte >= 0, 'La quantité ne peut pas être négative.');
    const q = Math.max(0, arr(lot.qte + qte - theorique));
    if (q !== lot.qte) await s('mouvements').ajouter(mouvement('ajustement', lot, q - lot.qte, nouvelId(), par, { commentaire: 'Correction' }));
    await s('lots').ecrire({ ...lot, ...champs, verifieLe: champs.date === lot.date ? lot.verifieLe : null, qte: q });
  });
