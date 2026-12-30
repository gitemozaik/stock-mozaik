// ─────────────────────────────────────────────────────────────
// sync.js : garde tous les appareils à jour.
// Règle de base : on enregistre d'abord sur l'appareil, puis on envoie.
//  - envoi : dès qu'une saisie est faite ; elle reste dans la file tant que Google ne l'a pas confirmée ;
//  - réception : toutes les 12 secondes quand l'app est utilisée, et dès qu'on la rouvre ;
//  - le stock d'un lot = la somme de ses mouvements : deux sorties simultanées comptent toutes les deux.
// ─────────────────────────────────────────────────────────────
import { META_APPAREIL, MORCEAUX, STORES, lireMeta, morceaux, surEnregistrement, transaction } from './db.js';
import { arr, dateLocale, normaliser, nouvelId, signe, sortir } from './metier.js';
import { creerSauvegarde, defaireRestauration } from './echange.js';
import * as N from './nuage.js';

/** phase : attente | connexion | choix | horsligne | pret */
export const etat = { phase: 'attente', email: null, attente: 0, enCours: false, derniere: null, erreur: null, code: null, local: null, ecart: null, refus: 0 };
let changer = () => {}, recu = () => {};
let lien = null;           // { base, curseur } de cet appareil
let provisoire = null;     // curseur vu, pas encore sûr
let controleLe = Date.now();
let suspendu = false, controler = false; // controler : vérifier au prochain tour quelle base est utilisée
let publication = false;   // remplacement des données partagées en cours
let reessai = 0;           // pas de nouvel essai de publication avant cette heure
let minuterie = null, cycle = null, actif = Date.now();

const cleDe = (store) => (store === 'meta' ? 'cle' : 'id');
const garderLien = (l) => { lien = l; return transaction(['meta'], 'readwrite', (s) => s('meta').ecrire({ cle: 'sync', valeur: l })); };
const compterAttente = async () => { const f = await transaction(['envois'], 'readonly', (s) => s('envois').tous()); etat.attente = f.length; etat.refus = f.filter((e) => e.refuse).length; };
const signaler = (o = {}) => { Object.assign(etat, o); changer(); };

// ── Un objet, entre l'appareil et Google ──
/** Forme envoyée : lignes d'un bon rangées par identifiant. Google refuse « undefined ». */
function versNuage(store, v) {
  const o = JSON.parse(JSON.stringify(v)), m = morceaux(store, v);
  if (store === 'lots') delete o.qte;
  if (m) o[MORCEAUX[store]] = JSON.parse(JSON.stringify(m));
  return o;
}
function depuisNuage(store, d) {
  if (store === 'meta' && d.valeur === undefined) return { ...d, valeur: {} };
  if (store !== 'bons' || !d.lignes) return d;
  return { ...d, lignes: Object.values(d.lignes).sort((a, b) => a._o - b._o).map(({ _o, ...l }) => l) };
}

// ── Deux réponses données en même temps ──
/** Ni l'une ni l'autre ne connaissait l'autre. */
const enMemeTemps = (a, b) => signe(a) !== signe(b) && !(a.vus || []).includes(signe(b)) && !(b.vus || []).includes(signe(a));
const PRUDENCE = { non: 2, oui: 0 };
/** Régime : « Non » gagne, puis « ? », puis « Oui ». Sinon, la réponse donnée en connaissance de l'autre. */
function trancher(a, b, prudence) {
  if (signe(a) === signe(b)) return (a.vus || []).length > (b.vus || []).length ? a : b;
  const rang = (x) => (prudence ? PRUDENCE[x.v] ?? 1 : 0);
  const gagne = enMemeTemps(a, b) ? (rang(a) - rang(b) || a.le.localeCompare(b.le) || signe(a).localeCompare(signe(b))) > 0 ? a : b : (a.vus || []).includes(signe(b)) ? a : b;
  const perd = gagne === a ? b : a;
  return { ...gagne, vus: [...new Set([...(perd.vus || []), ...(gagne.vus || []), signe(perd)])].slice(-12) };
}

// ── Réception ──
/** Range des objets reçus. Ce qui attend encore d'être envoyé d'ici n'est jamais écrasé. */
async function ranger(objets) {
  let change = false;
  await transaction([...STORES, 'envois'], 'readwrite', async (s) => {
    const lots = new Set();
    for (const { s: store, i: id, d, supprime } of objets) {
      if (!STORES.includes(store) || (store === 'meta' && META_APPAREIL.includes(id))) continue;
      const local = await s(store).lire(id), envoi = await s('envois').lire(`${store}~${id}`);
      if (envoi?.tout || envoi?.supprime) continue; // notre version complète part juste après
      if (supprime) { if (local && !envoi) { await s(store).supprimer(id); change = true; } continue; }
      const v = { ...d }, partie = MORCEAUX[store];
      if (envoi && local) {
        for (const k of envoi.champs) if (k in local) v[k] = k === partie ? versNuage(store, local)[k] : local[k]; else delete v[k];
        const m = morceaux(store, local);
        if (envoi.sous.length && m) { v[partie] = { ...v[partie] }; for (const k of envoi.sous) if (k in m) v[partie][k] = m[k]; else delete v[partie][k]; }
      }
      if (local && ((store === 'produits' && d.regimes) || (store === 'meta' && id === 'comptes' && d.valeur))) {
        const recus = d[partie], ici = local[partie] || {}, renvoyer = [];
        v[partie] = { ...v[partie] };
        for (const k of Object.keys(recus)) {
          const a = ici[k], b = recus[k];
          if (!a || !b?.le) continue;
          if (store === 'meta' && enMemeTemps(a, b)) recomptes.add(k.split('|')[1]);
          v[partie][k] = trancher(a, b, store === 'produits');
          if (store === 'produits' && signe(v[partie][k]) !== signe(b) && !envoi?.sous.includes(k)) renvoyer.push(k);
        }
        if (renvoyer.length) {
          const e = envoi || { cle: `${store}~${id}`, store, id, n: 0, champs: [], sous: [] };
          await s('envois').ecrire({ ...e, n: e.n + 1, sous: [...new Set([...e.sous, ...renvoyer])] });
        }
      }
      const final = depuisNuage(store, v);
      final[cleDe(store)] = id;
      if (store === 'lots') { final.qte = local?.qte ?? 0; lots.add(id); }
      if (store === 'mouvements') lots.add(final.lotId);
      const trier = (o) => JSON.stringify(o, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
      if (!local || trier(local) !== trier(final)) { await s(store).ecrire(final); change = true; }
    }
    for (const id of lots) {
      const lot = await s('lots').lire(id);
      if (!lot) continue;
      const qte = arr((await s('mouvements').parIndex('lotId', id)).reduce((t, m) => t + (m.annule ? 0 : m.qte), 0));
      if (qte !== lot.qte) { await s('lots').ecrire({ ...lot, qte }); change = true; }
      if (qte < 0) negatifs.add(id);
    }
  }, { journal: false });
  return change;
}

/**
 * Plus de sorties que de stock, faites sur deux appareils à la fois : produit à recompter.
 * À vérifier seulement quand tout est reçu : au milieu, il manque encore des entrées.
 */
const negatifs = new Set(), recomptes = new Set(); // recomptes : comptés par deux personnes à la fois
async function signalerNegatifs() {
  if (!negatifs.size && !recomptes.size) return;
  const ids = [...negatifs], doubles = [...recomptes];
  negatifs.clear(); recomptes.clear();
  await transaction(['lots', 'produits'], 'readwrite', async (s) => {
    for (const id of doubles) { const p = await s('produits').lire(id); if (p && !p.aRecompter) await s('produits').ecrire({ ...p, aRecompter: true }); }
    for (const id of ids) {
      const lot = await s('lots').lire(id), p = lot?.qte < 0 ? await s('produits').lire(lot.produitId) : null;
      if (p && !p.aRecompter) await s('produits').ecrire({ ...p, aRecompter: true });
    }
  });
}

async function tirer() {
  // Un curseur n'est adopté qu'après 10 s : un envoi encore en route chez Google ne peut pas être manqué.
  const sur = provisoire && Date.now() - provisoire.vu > 10000 ? provisoire.curseur : null;
  let change = false, nouvelle = null;
  const fin = await N.recevoir(lien.base, lien.curseur, async (objets) => {
    nouvelle = objets.find((o) => o.s === 'base')?.i || nouvelle;
    if (await ranger(objets)) change = true;
  });
  if (nouvelle) { await adopter(nouvelle); return true; }
  await signalerNegatifs();
  if (sur) { await garderLien({ ...lien, curseur: sur }); provisoire = null; }
  if (fin && JSON.stringify(fin) !== JSON.stringify(lien.curseur) && !provisoire) provisoire = { curseur: fin, vu: Date.now() };
  return change;
}

// ── Envoi ──
/** Google refuse le contenu lui-même (à distinguer d'une coupure ou d'une limite). */
const REFUS = ['invalid-argument', 'failed-precondition', 'out-of-range'];
/** À chaque ouverture, on redonne une chance aux saisies refusées. */
const relancerRefus = () => transaction(['envois'], 'readwrite', async (s) => { for (const { refuse, ...e } of await s('envois').tous()) if (refuse) await s('envois').ecrire(e); });
async function pousser() {
  const file = await transaction([...STORES, 'envois'], 'readonly', async (s) => {
    const r = [];
    for (const e of await s('envois').tous()) if (!e.refuse) r.push({ e, v: e.supprime ? null : await s(e.store).lire(e.id) });
    return r;
  });
  if (!file.length) return;
  // Un lot part avant ses mouvements, et les mouvements dans l'ordre où ils ont été faits.
  const ordre = ['meta', 'produits', 'bons', 'lots', 'mouvements', 'reliquats'];
  file.sort((a, b) => ordre.indexOf(a.e.store) - ordre.indexOf(b.e.store) || (a.v?.ts || '').localeCompare(b.v?.ts || ''));
  const lignes = file.map(({ e, v }) => {
    const o = { cle: e.cle, s: e.store, i: e.id };
    if (!v) return { ...o, supprime: true };
    const n = versNuage(e.store, v), partie = MORCEAUX[e.store];
    if (e.tout) return { ...o, entier: n };
    return { ...o, champs: [...e.champs.map((k) => [[k], n[k]]), ...e.sous.filter(() => !e.champs.includes(partie)).map((k) => [[partie, k], n[partie]?.[k]])] };
  });
  const refuses = new Map();
  try { await N.envoyer(lien.base, lignes); }
  catch (err) {
    if (!REFUS.includes(err.code)) throw err;
    // Une seule saisie refusée ne doit pas retenir toutes les autres : on les envoie une par une et on met celle-là de côté.
    for (const l of lignes) try { await N.envoyer(lien.base, [l]); } catch (e) { if (!REFUS.includes(e.code)) throw e; refuses.set(l.cle, e.message); }
  }
  await transaction(['envois'], 'readwrite', async (s) => {
    for (const { e } of file) if ((await s('envois').lire(e.cle))?.n === e.n) { if (refuses.has(e.cle)) await s('envois').ecrire({ ...e, refuse: refuses.get(e.cle) }); else await s('envois').supprimer(e.cle); } // modifié entre-temps : repartira
  });
}

/** Un tour complet. Un seul à la fois ; un appel pendant un tour en demande un autre après. */
let encore = false;
export function synchroniser() {
  if (etat.phase !== 'pret' || !lien || publication || suspendu) return Promise.resolve();
  if (!lien.base) { // premier partage pas encore réussi : l'app reste utilisable, on réessaie de temps en temps
    if (lien.aPublier && Date.now() >= reessai) return publier().catch((e) => console.warn('Partage', e));
    programmer();
    return Promise.resolve();
  }
  if (cycle) { encore = true; return cycle; }
  signaler({ enCours: true });
  cycle = (async () => {
    try {
      do {
        encore = false;
        // Au cas où l'avertissement d'un remplacement ne serait jamais arrivé.
        if (Date.now() - controleLe > 5 * 60e3) controler = true;
        if (controler) { const base = await N.lireBase(); if (base && base !== lien.base) await adopter(base); controler = false; controleLe = Date.now(); }
        if (lien.prevenir) { await N.envoyer(lien.prevenir, [{ cle: 'base~suivante', s: 'base', i: lien.base, entier: {} }]); await garderLien({ ...lien, prevenir: null }); }
        const change = await tirer();
        await pousser();
        if (change) recu();
      } while (encore);
      Object.assign(etat, { erreur: null, code: null, derniere: new Date().toISOString() });
      if (etat.ecart === null) { etat.ecart = 0; N.ecartHeure().then((x) => { etat.ecart = x; if (Math.abs(x) > 5 * 60e3) recu(); }).catch(() => { etat.ecart = null; }); }
      copieDuJour().catch((e) => console.warn('Copie automatique', e));
    } catch (e) {
      console.warn('Synchronisation', e);
      etat.erreur = e.code === 'unavailable' || !navigator.onLine ? 'horsligne' : e.message;
      etat.code = e.code || null;
    } finally {
      cycle = null;
      await compterAttente();
      signaler({ enCours: false });
      programmer();
    }
  })();
  return cycle;
}
function programmer() {
  clearTimeout(minuterie);
  if (document.hidden && !etat.attente) return;
  const repos = Date.now() - actif > 10 * 60e3;
  minuterie = setTimeout(synchroniser, etat.code === 'resource-exhausted' ? 5 * 60e3 : etat.erreur ? 20000 : repos ? 60000 : 12000);
}

// ── Relier un appareil ──
const NOMS = ['produits', 'lots', 'mouvements', 'bons', 'reliquats', 'meta'];
/** Envoie tout le contenu de cet appareil dans une nouvelle base, puis la fait adopter par tous. */
export async function publier() {
  if (publication) return;
  publication = true;
  clearTimeout(minuterie);
  try { if (cycle) await cycle; await publierTout(); }
  catch (e) {
    lien = await lireMeta('sync');
    if (lien?.avant) { await defaireRestauration(); lien = await lireMeta('sync'); throw e; } // rien n'a changé, ni ici ni ailleurs
    if (etat.phase === 'choix' && etat.local?.partage) { await garderLien({ base: null, curseur: null }); throw e; }
    // Premier partage : le stock de cet appareil reste utilisable, le partage reprendra tout seul.
    reessai = Date.now() + (e.code === 'resource-exhausted' ? 30 * 60e3 : 20000);
    signaler({ phase: 'pret', local: null, code: e.code || null, erreur: e.code === 'unavailable' ? 'horsligne' : e.message });
  } finally { publication = false; await compterAttente(); programmer(); }
  synchroniser();
}
/** Restaurer ou effacer : tout est partagé, ou rien ne change. */
export async function remplacerPartout(action) {
  await exigerEnLigne();
  suspendu = true;
  try { if (cycle) await cycle; await action(); await publier(); } finally { suspendu = false; synchroniser(); }
}
async function publierTout() {
  lien = await lireMeta('sync');
  const ancienne = await N.lireBase(), base = `${dateLocale()}-${nouvelId().slice(0, 8)}`;
  await garderLien({ base: null, curseur: null, aPublier: true, avant: lien?.avant || (lien?.base ? lien : null) });
  const { envois, file } = await transaction([...STORES, 'envois'], 'readwrite', async (s) => {
    const r = [], mvts = await s('mouvements').tous(), sommes = new Map();
    for (const m of mvts) if (!m.annule) sommes.set(m.lotId, arr((sommes.get(m.lotId) || 0) + m.qte));
    // Sécurité pour d'anciennes données : le total des mouvements doit donner le stock affiché.
    for (const l of await s('lots').tous()) {
      const ecart = arr(l.qte - (sommes.get(l.id) || 0));
      if (ecart) await s('mouvements').ajouter({ id: nouvelId(), ts: new Date().toISOString(), type: 'ajustement', operationId: nouvelId(), produitId: l.produitId, lotId: l.id, qte: ecart, prixUnitaire: l.prixUnitaire ?? null, prixEstime: l.prixEstime ?? null, motif: null, commentaire: 'Mise en commun', par: '', annule: false });
    }
    for (const store of NOMS) for (const v of await s(store).tous()) {
      const id = v[cleDe(store)];
      if (!(store === 'meta' && META_APPAREIL.includes(id))) r.push({ cle: `${store}~${id}`, s: store, i: id, entier: versNuage(store, v) });
    }
    return { envois: r, file: await s('envois').tous() };
  }, { journal: false });
  await N.envoyer(base, envois);
  try { await N.choisirBase(base, ancienne); }
  catch (e) { // réponse perdue en route : le changement a peut-être quand même été fait
    controler = true;
    if ((await N.lireBase()) !== base) throw e;
  }
  // Ce qui a été saisi pendant l'envoi reste dans la file et partira ensuite.
  await transaction(['envois'], 'readwrite', async (s) => { for (const e of file) if ((await s('envois').lire(e.cle))?.n === e.n) await s('envois').supprimer(e.cle); });
  provisoire = null;
  await garderLien({ base, curseur: null, prevenir: ancienne }); // les autres appareils sont prévenus au tour suivant
  signaler({ phase: 'pret', local: null, erreur: null, code: null });
}

/** Remplace le contenu de cet appareil par les données partagées, après en avoir gardé une copie. garder : reprendre ensuite les saisies pas encore envoyées. */
export async function adopter(base, garder = true) {
  const { base: derniere, depuis } = await N.lireEtat();
  base = derniere || base;
  const ecart = garder ? await N.ecartHeure().catch(() => null) : null;
  const avant = await creerSauvegarde(), tout = [];
  const curseur = await N.recevoir(base, null, async (objets) => { tout.push(...objets); });
  await transaction([...STORES, 'envois', 'instantanes'], 'readwrite', async (s) => {
    await s('instantanes').ecrire({ id: 'avant', creeLe: new Date().toISOString(), texte: avant });
    // Dans la même transaction que l'effacement : une coupure ici ne fait rien perdre.
    const mis = (await s('meta').lire('sauvetage'))?.valeur, objets = garder ? mis?.objets || [] : [];
    if (garder) for (const e of await s('envois').tous()) objets.push({ ...e, v: e.supprime ? null : await s(e.store).lire(e.id) });
    // Déjà envoyées, mais dans l'ancienne base et après le remplacement : à reprendre aussi.
    if (garder && ecart != null && Math.abs(ecart) < 2 * 60e3) {
      const deja = new Set(objets.map((o) => `${o.store}~${o.id}`)), ajouter = (store, v, plus) => { const id = v[cleDe(store)]; if (!deja.has(`${store}~${id}`)) objets.push({ store, id, champs: [], sous: [], tout: true, v, ...plus }); };
      for (const m of await s('mouvements').tous()) if (m.ts > depuis) ajouter('mouvements', m);
      for (const l of await s('lots').tous()) if (l.entreeLe > depuis) ajouter('lots', l);
      for (const m of await s('meta').tous()) if (/^(temp|restes)-/.test(m.cle)) ajouter('meta', m, { tout: false, sous: Object.keys(m.valeur || {}).filter((k) => (m.valeur[k].finLe || m.valeur[k].le) > depuis) });
    }
    if (objets.length) await s('meta').ecrire({ cle: 'sauvetage', valeur: { depuis, objets, ecart } });
    for (const store of STORES) if (store !== 'meta') await s(store).vider();
    for (const m of await s('meta').tous()) if (!META_APPAREIL.includes(m.cle)) await s('meta').supprimer(m.cle);
    await s('envois').vider();
  }, { journal: false });
  for (let k = 0; k < tout.length; k += 500) await ranger(tout.slice(k, k + 500));
  negatifs.clear(); recomptes.clear(); // déjà signalés par l'appareil qui les a constatés
  provisoire = null;
  // prevenir : si l'appareil qui a tout remplacé n'a pas pu avertir les autres, celui-ci le fait.
  await garderLien({ base, curseur: curseur && { s: curseur.s - 60, n: curseur.n }, prevenir: lien?.base && lien.base !== base ? lien.base : null }); // une minute de marge
  await repecher();
  signaler({ phase: 'pret', local: null });
}

// ── Saisies pas encore envoyées quand les données ont été remplacées ailleurs ──
/** Tous les lots de l'opération existent encore, ou ont été gardés avec elle. */
async function applicable(s, op) {
  for (const m of op.mvts) if (!(await s('produits').lire(m.produitId)) || !((await s('lots').lire(m.lotId)) || op.lots.some((l) => l.id === m.lotId))) return false;
  return true;
}
async function inserer(s, op) {
  for (const l of op.lots) if (!(await s('lots').lire(l.id))) await s('lots').ajouter({ ...l, qte: 0 });
  for (const m of op.mvts) if (!(await s('mouvements').lire(m.id))) await s('mouvements').ajouter(m);
  await recalculer(s, op.mvts.map((m) => m.lotId));
}
async function recalculer(s, ids) {
  for (const id of new Set(ids)) {
    const lot = await s('lots').lire(id);
    if (!lot) continue;
    const q = arr((await s('mouvements').parIndex('lotId', id)).reduce((t, m) => t + (m.annule ? 0 : m.qte), 0));
    await s('lots').ecrire({ ...lot, qte: q });
    if (q < 0) negatifs.add(id);
  }
}
/**
 * Faites après le remplacement et toujours possibles : reprises. Les autres sont montrées dans « Saisies à vérifier ».
 * Températures, restes et régimes : toujours repris.
 */
async function repecher() {
  const garde = await lireMeta('sauvetage');
  if (!garde) return;
  await transaction(STORES, 'readwrite', async (s) => {
    const { depuis, objets, ecart } = garde;
    // L'heure des saisies vient de l'appareil. Si elle est fausse ou inconnue, rien n'est repris d'office : on montre.
    const sure = ecart != null && Math.abs(ecart) < 2 * 60e3, apres = (ts) => sure && ts > depuis && Date.parse(ts) < Date.now() + 2 * 60e3;
    const de = (store) => objets.filter((o) => o.store === store && o.v), aVoir = (await s('meta').lire('aVerifier'))?.valeur || [];
    const noter = (texte, plus = {}) => aVoir.push({ id: nouvelId(), le: new Date().toISOString(), texte, ...plus });
    const recopier = (cible, o, sauf = []) => { const r = { ...cible }; for (const k of o.champs) if (!sauf.includes(k)) { if (k in o.v) r[k] = o.v[k]; else delete r[k]; } return r; };
    for (const o of de('produits')) {
      const p = await s('produits').lire(o.id);
      if (!p) { if (o.tout && !(await s('produits').tous()).some((x) => !x.archive && normaliser(x.nom) === normaliser(o.v.nom))) await s('produits').ajouter({ ...o.v, aRecompter: false }); continue; }
      if (o.tout) continue;
      const r = recopier(p, o, ['aRecompter', 'regimes']);
      if (o.sous.length) { r.regimes = { ...p.regimes }; for (const k of o.sous) if (o.v.regimes?.[k]) r.regimes[k] = r.regimes[k] ? trancher(o.v.regimes[k], r.regimes[k], true) : o.v.regimes[k]; }
      await s('produits').ecrire(r);
    }
    const neufs = new Map(de('lots').filter((o) => o.tout).map((o) => [o.id, o.v]));
    for (const o of de('lots').filter((x) => !x.tout)) { const l = await s('lots').lire(o.id); if (l) await s('lots').ecrire(recopier(l, o)); }
    const ops = new Map(), faites = new Set();
    for (const o of de('mouvements')) {
      const m = await s('mouvements').lire(o.id);
      if (m) { if (!o.tout) { await s('mouvements').ecrire(recopier(m, o)); await recalculer(s, [m.lotId]); } continue; }
      if (o.v.annule) continue; // fait puis annulé : rien à reprendre
      const op = ops.get(o.v.operationId) || { mvts: [], lots: [] };
      op.mvts.push(o.v);
      if (neufs.has(o.v.lotId) && !op.lots.some((l) => l.id === o.v.lotId)) op.lots.push(neufs.get(o.v.lotId));
      ops.set(o.v.operationId, op);
    }
    for (const [id, op] of [...ops].sort((a, b) => a[1].mvts[0].ts.localeCompare(b[1].mvts[0].ts))) {
      if (op.mvts.every((m) => apres(m.ts)) && await applicable(s, op)) { await inserer(s, op); faites.add(id); } else noter('', { ...op, le: op.mvts[0].ts, par: op.mvts[0].par });
    }
    for (const o of de('bons')) {
      const b = await s('bons').lire(o.id), entre = faites.has(`${o.id}-recu`), v = o.v.statut === 'recu' && !entre ? { ...o.v, statut: 'en_cours', recuLe: undefined, recuPar: undefined } : o.v;
      if (!b) { if (o.tout) await s('bons').ajouter(v); continue; }
      if (b.statut !== 'recu') await s('bons').ecrire({ ...b, ...(entre ? { statut: 'recu', recuLe: v.recuLe, recuPar: v.recuPar } : { statut: 'en_cours' }), lignes: b.lignes.map((l) => (o.tout || o.sous.includes(l.id) ? v.lignes.find((x) => x.id === l.id) || l : l)) });
    }
    for (const o of de('reliquats')) {
      const r = await s('reliquats').lire(o.id);
      if (r && !o.tout) await s('reliquats').ecrire(recopier(r, o));
      else if (!r && o.tout && faites.has(`${o.v.bonId}-recu`)) await s('reliquats').ajouter(o.v);
    }
    for (const o of de('meta')) {
      if (META_APPAREIL.includes(o.id) || ['comptages', 'pin', 'derniereSauvegarde'].includes(o.id)) continue;
      if (o.id === 'reglages') { noter('Les réglages changés sur cet appareil sont à refaire.'); continue; }
      const toujours = /^(temp|restes)-/.test(o.id), valeur = { ...(await s('meta').lire(o.id))?.valeur };
      let change = false;
      for (const k of o.tout ? Object.keys(o.v.valeur || {}) : o.sous) {
        const x = o.v.valeur?.[k];
        if (x && typeof x === 'object' && (toujours || apres(x.passee || x.le || ''))) { valeur[k] = x; change = true; }
      }
      if (change) await s('meta').ecrire({ cle: o.id, valeur });
    }
    await s('meta').ecrire({ cle: 'aVerifier', valeur: aVoir });
    await s('meta').supprimer('sauvetage');
  });
  await signalerNegatifs();
}
const retirerSaisie = async (s, id) => s('meta').ecrire({ cle: 'aVerifier', valeur: ((await s('meta').lire('aVerifier'))?.valeur || []).filter((x) => x.id !== id) });
export const ignorerSaisie = (id) => transaction(['meta'], 'readwrite', (s) => retirerSaisie(s, id));
/** Reprend une saisie à la demande. Une sortie dont le lot n'existe plus est faite sur le stock actuel. */
export async function reprendreSaisie(id) {
  const faite = await transaction(STORES, 'readwrite', async (s) => {
    const op = ((await s('meta').lire('aVerifier'))?.valeur || []).find((x) => x.id === id);
    if (!op?.mvts || !(await applicable(s, op))) return op;
    await inserer(s, op); await retirerSaisie(s, id);
    return true;
  });
  await signalerNegatifs();
  if (faite === true) return;
  if (!faite?.mvts?.every((m) => m.type === 'sortie')) throw new Error("Impossible de la reprendre telle quelle : l'encoder à nouveau, puis toucher « Ignorer ».");
  const parProduit = new Map();
  for (const m of faite.mvts) parProduit.set(m.produitId, arr((parProduit.get(m.produitId) || 0) - m.qte));
  for (const [produitId, qte] of parProduit) await sortir({ produitId, qte, par: faite.par, forcer: true });
  await ignorerSaisie(id);
}
/** Le code PIN du stock partagé, avant de le remplacer depuis un appareil qui n'y est pas encore relié. */
export const pinPartage = async () => (await N.lireObjet(await N.lireBase(), 'meta~pin'))?.valeur || null;

export async function adopterPartage() { await adopter(await N.lireBase(), false); recu(); synchroniser(); }

async function relier() {
  lien = await lireMeta('sync');
  if (lien?.avant) { await defaireRestauration(); lien = await lireMeta('sync'); } // remplacement interrompu : on revient à l'état d'avant
  if (lien?.aPublier) { signaler({ phase: 'pret' }); return publier(); } // premier partage interrompu : on le reprend, sans bloquer l'app
  if (lien?.base) { await relancerRefus(); await repecher(); signaler({ phase: 'pret' }); await compterAttente(); return verifierBase(); }
  try {
    const base = await N.lireBase();
    const local = await transaction(['produits', 'lots', 'mouvements', 'meta'], 'readonly', async (s) => ({
      produits: (await s('produits').tous()).filter((p) => !p.archive).length, lots: (await s('lots').tous()).filter((l) => l.qte > 0).length, mouvements: (await s('mouvements').tous()).length, regle: !!(await s('meta').lire('reglages')),
    }));
    if (!base && !local.produits && !local.mouvements) return publier();       // tout premier appareil, vide
    if (base && !local.produits && !local.mouvements) { await adopter(base, false); recu(); synchroniser(); return; } // nouvel appareil
    signaler({ phase: 'choix', local: { ...local, partage: !!base } });
  } catch (e) { signaler({ phase: 'horsligne', erreur: e.message }); }
}
/** Une restauration faite ailleurs change la base : au démarrage, on vérifie que c'est toujours la bonne. */
async function verifierBase() {
  try { const base = await N.lireBase(); if (base && base !== lien.base) { await adopter(base); recu(); } } catch { /* hors ligne : le tour suivant réessaiera */ }
  return synchroniser();
}

export const exigerEnLigne = async () => { await N.lireBase(); if (etat.phase === 'pret') { await synchroniser(); if (etat.erreur) throw new Error('Synchronisation impossible pour le moment. Réessayer avec internet.'); } };
export const connecter = N.connecter;
export const reessayer = () => { signaler({ phase: 'attente', erreur: null }); return relier(); };

/** Retire toutes les données de cet appareil. Refusé s'il reste des saisies à envoyer. */
export async function deconnecter() {
  await synchroniser();
  if (etat.attente) throw new Error(`${etat.attente} saisie(s) ne sont pas encore envoyées. Se reconnecter à internet d'abord.`);
  etat.phase = 'attente'; clearTimeout(minuterie);
  await transaction([...STORES, 'envois', 'instantanes'], 'readwrite', async (s) => { for (const x of [...STORES, 'envois', 'instantanes']) await s(x).vider(); }, { journal: false });
  lien = null; provisoire = null;
  await N.deconnecter();
}

// ── Copies automatiques : une par jour, les 14 dernières ──
let copieFaite = null, copieApres = 0;
async function copieDuJour() {
  const jour = dateLocale();
  if (copieFaite === jour || Date.now() < copieApres) return;
  copieFaite = jour;
  try {
    if (await N.copieExiste(jour)) return;
    const texte = await creerSauvegarde(), d = JSON.parse(texte).donnees;
    if (!d.produits.length) { copieFaite = null; return; }
    await N.deposerCopie(jour, texte, { produits: d.produits.filter((p) => !p.archive).length, mouvements: d.mouvements.length });
    for (const c of (await N.listerCopies()).slice(14)) await N.supprimerCopie(c);
  } catch (e) { copieFaite = null; copieApres = Date.now() + 30 * 60e3; throw e; }
}
export const listerCopies = N.listerCopies;
export const lireCopie = N.lireCopie;

// ── Démarrage ──
export function demarrer({ surEtat, surReception, surSaisie = () => {} }) {
  changer = surEtat; recu = surReception;
  let envoi = null;
  surEnregistrement(() => { surSaisie(); actif = Date.now(); compterAttente().then(changer); clearTimeout(envoi); envoi = setTimeout(synchroniser, 400); });
  addEventListener('online', () => (etat.phase === 'horsligne' ? reessayer() : synchroniser()));
  addEventListener('pointerdown', () => { if (Date.now() - actif > 10 * 60e3) { actif = Date.now(); synchroniser(); } actif = Date.now(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { actif = Date.now(); synchroniser(); } });
  N.surveiller((u) => {
    etat.email = u?.email || null;
    if (u) { if (etat.phase === 'connexion') signaler({ phase: 'attente' }); if (etat.phase === 'attente') relier().catch((e) => signaler({ phase: 'horsligne', erreur: e.message })); }
    else signaler({ phase: 'connexion' });
  });
}
