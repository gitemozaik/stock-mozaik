// ─────────────────────────────────────────────────────────────
// metier.js : règles de gestion du stock. Aucun affichage.
// Quantités : toujours en unité de stock du produit (pce, kg, L),
// sauf sur les lignes de bon et reliquats, qui sont en colis.
// Prix : HTVA.
// ─────────────────────────────────────────────────────────────
import { transaction } from './db.js';

export const UNITES = ['pce', 'kg', 'L'];
export const ZONES_DEFAUT = ['Frigo', 'Congélateur', 'Réserve sèche'];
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
export const estPerime = (lot, auj = dateLocale()) => lot.typeDate === 'DLC' && !!lot.date && lot.date < auj;

/** perime (DLC passée) · ddm (DDM passée, à vérifier) · bientot · acompleter · ok */
export function statutLot(lot, joursAlerte = 7, auj = dateLocale()) {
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

// ── Fabriques ──
export const nouveauProduit = (p = {}) => ({
  id: nouvelId(), nom: '', zone: ZONES_DEFAUT[2], unite: 'pce', nomColis: 'carton', contenance: null,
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
  return (r && actifs.find((p) => p.refs.some((x) => normaliser(x.fournisseur) === f && normaliser(x.ref) === r)))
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
    const lots = await s('lots').parIndex('produitId', produitId);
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
  const proche = existants.find((b) => b.cles.some((c) => nums.includes(c.split('|')[1])) || b.empreinte === bon.empreinte);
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

/** Relie une ligne à un produit et vérifie la cohérence des unités. */
export function champsAssociation(ligne, produit) {
  const memeUnite = !ligne.uniteStock || ligne.uniteStock === produit.unite;
  return {
    produitId: produit.id,
    contenance: (memeUnite && ligne.contenanceBon) || produit.contenance || null,
    typeDate: ligne.typeDateBon || produit.typeDate,
  };
}

export const qteRecue = (l) => (l.statut === 'complet' ? l.qteCommandee : l.statut === 'partiel' ? l.qteRecue ?? 0 : 0);

/** Ce qui empêche de clôturer une ligne (null si tout est bon). */
export function blocageLigne(l, produit) {
  if (!l.statut) return 'À pointer';
  if (l.statut === 'partiel' && !(l.qteRecue > 0)) return 'Quantité reçue à saisir';
  if (qteRecue(l) > 0 && !produit) return 'Produit à associer';
  if (qteRecue(l) > 0 && produit.suivi && !(l.contenance > 0)) return 'Contenu du colis à préciser';
  return null;
}

/** Crée les lots et les reliquats en une seule fois. */
export const cloturerReception = (bonId, par) =>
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
        const lot = nouveauLot(produit, arr(recue * l.contenance), { ...l, prixUnitaire, bonId, origine: 'bon' });
        await s('lots').ajouter(lot);
        await s('mouvements').ajouter(mouvement('entree', lot, lot.qte, op, par, { commentaire: `Bon ${bon.numero}` }));
      }
      if (produit) {
        // L'app apprend : la prochaine livraison reconnaîtra cette référence.
        const connu = !l.reference || produit.refs.some((r) =>
          normaliser(r.fournisseur) === normaliser(bon.fournisseur) && normaliser(r.ref) === normaliser(l.reference));
        const maj = {
          ...produit,
          refs: connu ? produit.refs : [...produit.refs, { fournisseur: bon.fournisseur, ref: l.reference }],
          contenance: produit.contenance || l.contenance || null,
          prixRef: prixUnitaire ?? produit.prixRef,
        };
        produits.set(produit.id, maj);
        await s('produits').ecrire(maj);
      }
      if (recue < l.qteCommandee) {
        await s('reliquats').ajouter({
          id: nouvelId(), bonId, ligneId: l.id, numero: bon.numero, fournisseur: bon.fournisseur,
          produitId: l.produitId || null, libelle: l.libelle, uniteColis: l.uniteColis, contenance: l.contenance,
          prixColis: l.prixColis, qteCommandee: l.qteCommandee, qteManquante: arr(l.qteCommandee - recue),
          motif: l.statut, commentaire: l.commentaire || '', statut: 'ouvert',
          creeLe: new Date().toISOString(), closLe: null, par, suites: [],
        });
      }
    }
    Object.assign(bon, { statut: 'recu', recuLe: new Date().toISOString(), recuPar: par });
    await s('bons').ecrire(bon);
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
        ...infos, bonId: r.bonId, origine: 'relivraison', prixUnitaire: r.prixColis != null ? r.prixColis / contenance : null,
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

// ── Inventaire ──
/**
 * comptages : [{ produitId, compte, theorique }]. L'écart est calculé par rapport au
 * stock affiché AU MOMENT du comptage : une sortie encodée entre-temps reste juste.
 */
export const validerInventaire = (zone, comptages, par) =>
  transaction(['produits', 'lots', 'mouvements', 'meta'], 'readwrite', async (s) => {
    const op = nouvelId();
    let ecarts = 0;
    for (const c of comptages) {
      const produit = await s('produits').lire(c.produitId);
      let delta = arr(c.compte - c.theorique);
      if (delta) ecarts++;
      const note = { commentaire: `Inventaire ${zone}` };
      if (delta > 0) {
        const lot = nouveauLot(produit, delta, { origine: 'inventaire' });
        await s('lots').ajouter(lot);
        await s('mouvements').ajouter(mouvement('ajustement', lot, delta, op, par, note));
      } else {
        for (const lot of trierFefo((await s('lots').parIndex('produitId', produit.id)).filter((l) => l.qte > 0))) {
          if (delta >= 0) break;
          const q = arr(Math.min(lot.qte, -delta));
          await s('lots').ecrire({ ...lot, qte: arr(lot.qte - q) });
          await s('mouvements').ajouter(mouvement('ajustement', lot, -q, op, par, note));
          delta = arr(delta + q);
        }
      }
      await s('produits').ecrire({ ...produit, aRecompter: false });
    }
    const inv = (await s('meta').lire('inventaires'))?.valeur || {};
    await s('meta').ecrire({ cle: 'inventaires', valeur: { ...inv, [zone]: { le: new Date().toISOString(), par, comptes: comptages.length, ecarts } } });
    await s('meta').supprimer('brouillonInventaire');
    return ecarts;
  });
