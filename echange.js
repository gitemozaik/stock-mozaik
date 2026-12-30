// ─────────────────────────────────────────────────────────────
// echange.js : lecture et écriture des fichiers (JSON et CSV).
// Aucun affichage. C'est ici qu'on adapte le format d'un grossiste.
// ─────────────────────────────────────────────────────────────
import { META_APPAREIL, STORES, transaction } from './db.js';
import {
  UNITES, arr, champsAssociation, cleBon, lireDate, lireNombre, normaliser, nouveauProduit, nouvelId, trouverProduit,
} from './metier.js';

export const FORMAT_SAUVEGARDE = 'stock-mozaik';
export const VERSION_DONNEES = 1;
// Propre à chaque tablette : jamais dans la sauvegarde.
const META_LOCALES = ['pin', 'derniereSauvegarde', ...META_APPAREIL];

// ── CSV ──
/** UTF-8, sinon Windows-1252 (CSV enregistré par Excel). */
export function decoder(octets) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(octets).replace(/^\uFEFF/, ''); }
  catch { return new TextDecoder('windows-1252').decode(octets); }
}

export function lireCsv(texte) {
  const entete = texte.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].reduce((a, b) => (entete.split(b).length > entete.split(a).length ? b : a));
  const lignes = [];
  let ligne = [], champ = '', cite = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (cite) {
      if (c === '"' && texte[i + 1] === '"') { champ += '"'; i++; }
      else if (c === '"') cite = false;
      else champ += c;
    } else if (c === '"' && !champ) cite = true;
    else if (c === sep) { ligne.push(champ); champ = ''; }
    else if (c === '\n') { ligne.push(champ); lignes.push(ligne); ligne = []; champ = ''; }
    else if (c !== '\r') champ += c;
  }
  if (champ || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  const cles = (lignes.shift() || []).map((c) => normaliser(c).replace(/ /g, '_'));
  return lignes.filter((l) => l.some((v) => v.trim()))
    .map((l) => Object.fromEntries(cles.map((c, i) => [c, (l[i] ?? '').trim()])));
}

/** CSV pour Excel belge : point-virgule, virgule décimale, UTF-8 avec BOM. */
export function ecrireCsv(colonnes, lignes) {
  const cellule = (v) => {
    if (v == null) return '';
    if (typeof v === 'number') return String(arr(v)).replace('.', ',');
    let t = String(v);
    if (/^[=+\-@\t]/.test(t)) t = "'" + t; // empêche Excel d'exécuter une formule
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return '\uFEFF' + [colonnes, ...lignes].map((l) => l.map(cellule).join(';')).join('\r\n') + '\r\n';
}

// ── Import des bons ──
const lireUnite = (u) => {
  const n = normaliser(u);
  if (['l', 'litre', 'litres'].includes(n)) return 'L';
  if (['kg', 'kilo', 'kilos'].includes(n)) return 'kg';
  if (['pce', 'pc', 'pcs', 'piece', 'pieces', 'unite', 'unites'].includes(n)) return 'pce';
  return UNITES.find((x) => normaliser(x) === n || normaliser(x) + 's' === n) || '';
};
const lireTypeDate = (t) => ({ dlc: 'DLC', ddm: 'DDM', aucune: 'aucune' })[normaliser(t)] || null;

export function construireBon(brut, produits) {
  const erreurs = [];
  const numero = String(brut.numero ?? '').trim(), fournisseur = String(brut.fournisseur ?? '').trim();
  if (!numero) erreurs.push('numéro de bon absent');
  if (!fournisseur) erreurs.push('fournisseur absent');
  if (!brut.lignes?.length) erreurs.push('aucune ligne');
  const lignes = (brut.lignes || []).map((l, i) => {
    const ou = `ligne ${i + 1}`;
    const libelle = String(l.libelle ?? '').trim();
    const qteCommandee = lireNombre(l.quantite_commandee ?? l.quantite);
    if (!libelle) erreurs.push(`${ou} : libellé absent`);
    if (!(qteCommandee > 0) && l.quantite_livree !== 0) erreurs.push(`${ou} : quantité commandée invalide`);
    const lire = (champ, nom) => {
      const n = lireNombre(l[champ]);
      if ((n === null && String(l[champ] ?? '').trim()) || n < 0) erreurs.push(`${ou} : ${nom} invalide`);
      return n;
    };
    const date = lireDate(l.date_limite);
    if (!date && String(l.date_limite ?? '').trim()) erreurs.push(`${ou} : date « ${l.date_limite} » illisible`);
    const uniteColis = String(l.unite_colis ?? '').trim() || 'colis';
    const uniteStock = lireUnite(l.unite_stock);
    if (!uniteStock && String(l.unite_stock ?? '').trim()) erreurs.push(`${ou} : unité « ${l.unite_stock} » inconnue`);
    const vendu = 'suggestion' in l ? '' : lireUnite(uniteColis); // lecteurs PDF : le catalogue fait foi
    const ligne = {
      id: nouvelId(), reference: String(l.reference ?? '').trim(), codeBarre: String(l.code_barre ?? '').replace(/\D/g, ''),
      libelle, qteCommandee, uniteColis, uniteStock,
      contenanceBon: lire('contenance', 'contenance') || (vendu && (!uniteStock || vendu === uniteStock) ? 1 : null),
      prixColis: lire('prix_colis_htva', 'prix'), typeDateBon: lireTypeDate(l.type_date),
      date, lotFournisseur: String(l.lot_fournisseur ?? '').trim(),
      produitId: null, contenance: null, typeDate: null,
      condi: l.condi || 1, suggestion: l.suggestion || null, annonce: l.annonce || '', nonAlimentaire: /^non/i.test(l.rayon || ''),
      statut: null, qteRecue: null, recuDetail: null, autres: [], temperature: null, commentaire: '',
    };
    ligne.contenance = ligne.contenanceBon;
    ligne.typeDate = ligne.typeDateBon || 'DLC';
    const p = trouverProduit(produits, { fournisseur, ...ligne });
    if (p) Object.assign(ligne, champsAssociation(ligne, p, fournisseur));
    return ligne;
  });
  const facture = String(brut.numero_facture ?? '').trim();
  if (erreurs.length) throw new Error(`Bon ${numero || '?'} : ${erreurs.slice(0, 5).join(' ; ')}${erreurs.length > 5 ? '…' : ''}.`);
  const date = lireDate(brut.date_livraison);
  return {
    id: nouvelId(), numero, facture, fournisseur, date, statut: 'en_attente', importeLe: new Date().toISOString(),
    origine: brut.origine || 'bon', alerte: brut.alerte || '',
    cles: [...new Set([numero, facture].filter(Boolean).map((n) => cleBon(fournisseur, n)))],
    empreinte: [normaliser(fournisseur), date, ...lignes.map((l) => `${l.reference || normaliser(l.libelle)}x${l.qteCommandee}`).sort()].join('|'),
    lignes,
  };
}

/** Lit un fichier de bon (CSV ou JSON). Un fichier peut contenir plusieurs bons. */
export function lireBons(texte, produits) {
  let bruts;
  if (/^\s*[[{]/.test(texte)) {
    let j;
    try { j = JSON.parse(texte); } catch { throw new Error('Fichier JSON illisible ou incomplet.'); }
    if (j.format === FORMAT_SAUVEGARDE) throw new Error("C'est une sauvegarde complète : utiliser « Restaurer » dans Export / Import.");
    bruts = Array.isArray(j) ? j : j.bons || [j];
  } else {
    const lignes = lireCsv(texte);
    if (!lignes.length || !('numero_bon' in lignes[0]) || !('libelle' in lignes[0])) {
      throw new Error("Ce fichier n'a pas les colonnes d'un bon de livraison (numero_bon, fournisseur, libelle, quantite_commandee…).");
    }
    const parBon = new Map();
    for (const l of lignes) {
      const cle = cleBon(l.fournisseur, l.numero_bon);
      if (!parBon.has(cle)) parBon.set(cle, { ...l, numero: l.numero_bon, lignes: [] });
      parBon.get(cle).lignes.push(l);
    }
    bruts = [...parBon.values()];
  }
  if (!bruts.length) throw new Error('Aucun bon trouvé dans ce fichier.');
  return bruts.map((b) => construireBon(b, produits));
}

// ── Catalogue ──
const COL_CATALOGUE = ['nom', 'zone', 'unite', 'nom_colis', 'contenance', 'type_date', 'seuil_min', 'pas', 'prix_ref_htva', 'favori', 'suivi', 'codes_barres', 'references'];
const ouiNon = (v, defaut) => (String(v ?? '').trim() ? ['oui', 'o', '1', 'x', 'vrai'].includes(normaliser(v)) : defaut);

export const exporterCatalogue = (produits) => ecrireCsv(COL_CATALOGUE, produits.filter((p) => !p.archive).map((p) => [
  p.nom, p.zone, p.unite, p.nomColis, p.contenance, p.typeDate, p.seuil, p.pas, p.prixRef, p.favori ? 'oui' : 'non', p.suivi ? 'oui' : 'non',
  p.codesBarres.join('|'), p.refs.map((r) => [r.fournisseur, r.ref, r.contenance == null ? '' : String(r.contenance).replace('.', ','), r.uniteColis || ''].join(':')).join('|'),
]));

/** Ajoute les nouveaux produits, met à jour ceux qui ont le même nom. */
export async function importerCatalogue(texte) {
  const lignes = lireCsv(texte);
  if (!lignes.length || !('nom' in lignes[0]) || !('unite' in lignes[0])) {
    throw new Error("Ce fichier n'a pas les colonnes d'un catalogue (nom, unite, zone…).");
  }
  return transaction(['produits', 'lots'], 'readwrite', async (s) => {
    const existants = (await s('produits').tous()).filter((p) => !p.archive);
    const lots = await s('lots').tous();
    let ajoutes = 0, modifies = 0;
    for (const [i, l] of lignes.entries()) {
      const unite = lireUnite(l.unite);
      if (!l.nom || !UNITES.includes(unite)) throw new Error(`Ligne ${i + 2} : nom absent ou unité inconnue (${UNITES.join(', ')}). Rien n'a été importé.`);
      const avant = existants.find((p) => normaliser(p.nom) === normaliser(l.nom));
      if (avant && avant.unite !== unite && lots.some((x) => x.produitId === avant.id && x.qte > 0)) {
        throw new Error(`« ${l.nom} » a encore du stock : son unité ne peut pas changer. Rien n'a été importé.`);
      }
      const base = avant || nouveauProduit();
      const p = {
        ...base, nom: l.nom, unite, zone: l.zone || base.zone, nomColis: l.nom_colis || base.nomColis,
        contenance: lireNombre(l.contenance) || base.contenance, typeDate: lireTypeDate(l.type_date) || base.typeDate,
        seuil: lireNombre(l.seuil_min) ?? base.seuil, pas: lireNombre(l.pas) || base.pas, prixRef: lireNombre(l.prix_ref_htva) ?? base.prixRef,
        favori: ouiNon(l.favori, base.favori), suivi: ouiNon(l.suivi, base.suivi),
        codesBarres: [...new Set([...base.codesBarres, ...(l.codes_barres || '').split('|').map((c) => c.replace(/\D/g, '')).filter(Boolean)])],
        refs: [...base.refs],
      };
      for (const r of (l.references || '').split('|').filter((x) => x.includes(':'))) {
        // fournisseur:référence:contenu du colis:nom du colis
        const [fournisseur, num, contenu, uniteColis] = r.split(':').map((x) => x.trim());
        const ref = { fournisseur, ref: num, contenance: lireNombre(contenu) || null, uniteColis: uniteColis || '' };
        const k = p.refs.findIndex((x) => normaliser(x.fournisseur) === normaliser(fournisseur) && x.ref === num);
        if (k < 0) p.refs.push(ref); else if (ref.contenance) p.refs[k] = ref;
      }
      await s('produits').ecrire(p);
      if (avant) { modifies++; Object.assign(avant, p); } else { ajoutes++; existants.push(p); }
    }
    return { ajoutes, modifies };
  });
}

// ── Exports CSV de consultation ──
export async function exporterTableau(type) {
  const { produits, mouvements, reliquats } = await toutLire();
  const nom = new Map(produits.map((p) => [p.id, p]));
  if (type === 'reliquats') {
    return ecrireCsv(['bon', 'fournisseur', 'libelle', 'commande', 'encore_manquant', 'unite', 'motif', 'commentaire', 'statut', 'valeur_htva', 'cree_le', 'clos_le'],
      reliquats.map((r) => [r.numero, r.fournisseur, r.libelle, r.qteCommandee, r.qteManquante, r.uniteColis, r.motif, r.commentaire, r.statut,
        r.prixColis == null ? null : r.qteManquante * r.prixColis, r.creeLe.slice(0, 10), (r.closLe || '').slice(0, 10)]));
  }
  const choix = mouvements.filter((m) => type !== 'pertes' || (m.type === 'perte' && !m.annule)).sort((a, b) => a.ts.localeCompare(b.ts));
  return ecrireCsv(['date', 'type', 'produit', 'quantite', 'unite', 'motif', 'prix_unitaire_htva', 'prix_estime', 'valeur_htva', 'par', 'commentaire', 'annule'],
    choix.map((m) => {
      const p = nom.get(m.produitId);
      return [new Date(m.ts).toLocaleString('fr-BE'), m.type, p?.nom, m.qte, p?.unite, m.motif, m.prixUnitaire, m.prixEstime ? 'oui' : 'non',
        m.prixUnitaire == null ? null : Math.abs(m.qte) * m.prixUnitaire, m.par, m.commentaire, m.annule ? 'oui' : 'non'];
    }));
}

// ── Sauvegarde et restauration ──
const toutLire = () => transaction(STORES, 'readonly', async (s) => {
  const d = {};
  for (const nom of STORES) d[nom] = await s(nom).tous();
  return d;
});

export async function creerSauvegarde() {
  const donnees = await toutLire();
  donnees.meta = donnees.meta.filter((m) => !META_LOCALES.includes(m.cle));
  return JSON.stringify({ format: FORMAT_SAUVEGARDE, version: VERSION_DONNEES, creeLe: new Date().toISOString(), donnees });
}

/** Contrôle le fichier avant de toucher aux données. */
export function lireSauvegarde(texte) {
  let j;
  try { j = JSON.parse(texte); } catch { throw new Error('Sauvegarde illisible ou incomplète.'); }
  if (j?.format !== FORMAT_SAUVEGARDE) throw new Error("Ce fichier n'est pas une sauvegarde de cette application.");
  if (j.version > VERSION_DONNEES) throw new Error("Sauvegarde créée par une version plus récente : mettre d'abord l'application à jour.");
  // Évolutions futures du format : if (j.version < 2) { …convertir j.donnees… }
  for (const nom of STORES) {
    const cle = nom === 'meta' ? 'cle' : 'id';
    if (!Array.isArray(j.donnees?.[nom]) || j.donnees[nom].some((x) => !x?.[cle])) throw new Error(`Sauvegarde incomplète (${nom}).`);
  }
  const ids = new Set(j.donnees.produits.map((p) => p.id));
  if (j.donnees.lots.some((l) => !ids.has(l.produitId))) throw new Error('Sauvegarde incohérente : des lots sans produit.');
  return j;
}

const remplacer = async (s, donnees) => {
  const locales = (await s('meta').tous()).filter((m) => META_LOCALES.includes(m.cle) && m.cle !== 'brouillonInventaire');
  for (const nom of STORES) {
    await s(nom).vider();
    for (const x of donnees[nom]) if (nom !== 'meta' || !META_LOCALES.includes(x.cle)) await s(nom).ajouter(x);
  }
  for (const m of locales) await s('meta').ecrire(m);
};

/** Remplace tout, après avoir gardé une copie de l'état précédent. */
export async function restaurer(sauvegarde) {
  const avant = await creerSauvegarde();
  await transaction([...STORES, 'instantanes'], 'readwrite', async (s) => {
    await s('instantanes').ecrire({ id: 'avant', creeLe: new Date().toISOString(), texte: avant });
    await remplacer(s, sauvegarde.donnees);
    // Tant que tous les appareils n'ont pas reçu ces données, on note comment revenir en arrière.
    const lien = (await s('meta').lire('sync'))?.valeur;
    if (lien?.base) await s('meta').ecrire({ cle: 'sync', valeur: { base: null, curseur: null, aPublier: true, avant: lien } });
  }, { journal: false }); // les autres appareils la reçoivent en entier : voir publier() dans sync.js
}

/** Le remplacement n'a pas pu être partagé : cet appareil reprend ses données d'avant. */
export const defaireRestauration = () => transaction([...STORES, 'instantanes'], 'readwrite', async (s) => {
  const lien = (await s('meta').lire('sync'))?.valeur, copie = await s('instantanes').lire('avant');
  if (!lien?.avant || !copie) return;
  await remplacer(s, JSON.parse(copie.texte).donnees);
  await s('meta').ecrire({ cle: 'sync', valeur: lien.avant });
}, { journal: false });

export const lireInstantane = () => transaction(['instantanes'], 'readonly', (s) => s('instantanes').lire('avant'));

/** Remise à zéro du stock et de l'historique. Catalogue et réglages conservés. */
export async function viderStock() {
  const j = JSON.parse(await creerSauvegarde());
  for (const nom of ['lots', 'mouvements', 'bons', 'reliquats']) j.donnees[nom] = [];
  j.donnees.meta = j.donnees.meta.filter((m) => !['inventaires', 'comptages', 'releveMachine', 'commande', 'comptes'].includes(m.cle) && !m.cle.startsWith('restes-'));
  j.donnees.produits = j.donnees.produits.map((p) => ({ ...p, aRecompter: false }));
  await restaurer(j);
}

/** Tout effacer, catalogue compris. Réglages et code conservés. */
export async function viderTout() {
  const j = JSON.parse(await creerSauvegarde());
  for (const nom of ['produits', 'lots', 'mouvements', 'bons', 'reliquats']) j.donnees[nom] = [];
  j.donnees.meta = j.donnees.meta.filter((m) => m.cle === 'reglages');
  await restaurer(j);
}
