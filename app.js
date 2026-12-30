// ─────────────────────────────────────────────────────────────
// app.js : l'interface. Elle appelle metier.js et echange.js,
// et n'écrit jamais elle-même dans le stock.
// ─────────────────────────────────────────────────────────────
import { ecrireMeta, lireMeta, mouvementsDepuis, transaction } from './db.js';
import * as M from './metier.js';
import * as E from './echange.js';
import * as F from './fournisseurs.js';
import * as S from './sync.js';

// ── Affichage : tout texte inséré dans html`` est échappé ──
class Brut { constructor(t) { this.t = t; } toString() { return this.t; } }
const ech = (v) => {
  if (v == null || v === false) return '';
  if (v instanceof Brut) return v.t;
  if (Array.isArray(v)) return v.map(ech).join('');
  return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
};
const html = (t, ...v) => new Brut(t.reduce((s, x, i) => s + x + (i < v.length ? ech(v[i]) : ''), ''));
const $ = (sel, racine = document) => racine.querySelector(sel);

const nf = new Intl.NumberFormat('fr-BE', { maximumFractionDigits: 3 });
const euros = (n) => new Intl.NumberFormat('fr-BE', { style: 'currency', currency: 'EUR' }).format(n);
const lib = (u) => (u === 'pce' ? 'pièce' : u);
const pluriel = (n, mot) => (Math.abs(n) < 2 || ['kg', 'L', 'colis'].includes(mot) || /[sxz]$/.test(mot) ? mot : mot + (/eau$/.test(mot) ? 'x' : 's'));
const qte = (n, unite) => `${nf.format(n)} ${pluriel(n, lib(unite))}`;
const champNb = (n) => (n == null ? '' : String(n).replace('.', ','));
const jourFr = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const heure = (iso) => new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
const accord = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

const icone = (d) => new Brut(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const PAGES = [
  ['accueil', 'Accueil', '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>'],
  ['reception', 'Réception', '<path d="M2 6h12v11H2zM14 10h4l4 4v3h-8z"/><circle cx="7" cy="18.5" r="2"/><circle cx="18" cy="18.5" r="2"/>'],
  ['stock', 'Stock', '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>'],
  ['sortie', 'Sortie', '<path d="M4 14v6h16v-6M12 15V3M7 8l5-5 5 5"/>'],
  ['plus', 'Plus', '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'],
  ['temperatures', 'Températures', '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 9v7"/>'],
  ['dabord', "À utiliser d'abord", '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
  ['commande', 'À commander', '<path d="M3 4h3l2 11h10l2-8H7"/><circle cx="9" cy="19.500" r="1.500"/><circle cx="17" cy="19.500" r="1.500"/>'],
  ['cuisine', 'En cuisine', '<path d="M5 11h14v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM2 11h20M9 7c-1-1.500 1-2.500 0-4M14 7c-1-1.500 1-2.500 0-4"/>'],
  ['machine', 'Machine', '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h5M8 10h5M8 14h5M16.5 6v4M8 18h8"/>'],
  ['perte', 'Perte', '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>'],
  ['inventaire', 'Inventaire', '<path d="M8 4H5v17h14V4h-3M8 2h8v4H8zM8.5 13l2.5 2.5 4.5-5"/>'],
  ['echange', 'Export / Import', '<path d="M7 20V5M3 9l4-4 4 4M17 4v15M13 15l4 4 4-4"/>'],
];

const MENU = ['accueil', 'sortie', 'stock', 'reception', 'inventaire', 'plus'], MENU_ETUDIANT = ['sortie', 'cuisine', 'temperatures', 'perte'];
const page = (id) => PAGES.find((x) => x[0] === id);

let D = {};             // données lues à chaque affichage
let personne = null;    // { nom, le } : oublié après 2 min : les appareils sont partagés
let libreJusqua = 0;    // mode Étudiant levé par le code PIN, jusqu'à 5 min sans activité
const vue = { filtre: '', zone: '', onglet: 'bons', jours: 7, regimes: [], stock: { periode: '', lieu: '', fournisseur: '', tri: 'date', par: 'lot', epuises: false } };
const VERSION_APP = '4.3';
const REGLAGES_DEFAUT = { prenoms: [], emplacements: M.EMPLACEMENTS_DEFAUT, joursDLC: 3, joursDDM: 14, v31: true };

async function charger() {
  const il30 = new Date(Date.now() - 31 * 864e5).toISOString();
  const [base, mouvements, derniereSauvegarde] = await Promise.all([
    transaction(['produits', 'lots', 'bons', 'reliquats', 'meta'], 'readonly', async (s) => ({
      produits: await s('produits').tous(), lots: await s('lots').tous(), bons: await s('bons').tous(),
      reliquats: await s('reliquats').tous(), reglages: (await s('meta').lire('reglages'))?.valeur,
      modeEtudiant: !!(await s('meta').lire('modeEtudiant'))?.valeur, aVerifier: (await s('meta').lire('aVerifier'))?.valeur || [], comptes: (await s('meta').lire('comptes'))?.valeur || {}, commande: (await s('meta').lire('commande'))?.valeur || {},
      registres: (await s('meta').tous()).filter((m) => /^(temp|restes)-/.test(m.cle)),
      inventaires: (await s('meta').lire('inventaires'))?.valeur || {}, releve: (await s('meta').lire('releveMachine'))?.valeur, comptages: (await s('meta').lire('comptages'))?.valeur || {},
    })), mouvementsDepuis(il30), lireMeta('derniereSauvegarde')]);
  // Emplacements déjà enregistrés avant la version 3.1 : ajouter une fois les frigos du bar et de Terracotta.
  if (base.reglages?.emplacements && !base.reglages.v31) {
    const connus = base.reglages.emplacements, noms = connus.map((x) => M.normaliser(x.nom));
    const ajouts = M.EMPLACEMENTS_DEFAUT.filter((x) => (x.id === 'fb' && !noms.some((n) => /frigos? .*bar/.test(n))) || (x.id === 'ft' && !noms.some((n) => /terracotta/.test(n))));
    base.reglages = { ...base.reglages, emplacements: [...connus, ...ajouts], v31: true };
    await ecrireMeta('reglages', base.reglages);
  }
  D = { ...base, mouvements, derniereSauvegarde, pret: !!base.reglages, auj: M.dateLocale() };
  D.etudiant = D.modeEtudiant && Date.now() > libreJusqua;
  D.reglages = { ...REGLAGES_DEFAUT, ...base.reglages };
  D.parId = new Map(D.produits.map((p) => [p.id, p]));
  D.actifs = D.produits.filter((p) => !p.archive && p.suivi).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  D.places = D.reglages.emplacements;
  D.place = (id) => D.places.find((x) => x.id === id);
  /** Rangement habituel d'un produit, sinon le premier emplacement de son type. */
  D.defaut = (p) => (D.place(p.emplacement) || D.places.find((x) => x.famille === p.zone) || D.places[0]).id;
  D.ou = (l) => (M.enMachine(l) ? 'Machine' : M.enCuisine(l) ? 'En cuisine' : D.place(l.emplacement)?.nom || '?');
  for (const l of D.lots) if (!D.place(l.emplacement) && D.parId.has(l.produitId)) l.emplacement = D.defaut(D.parId.get(l.produitId));
  D.tousLots = D.lots;
  D.lots = D.lots.filter((l) => l.qte > 0);
  D.lotsPartout = (id) => M.trierFefo(D.lots.filter((l) => l.produitId === id));
  D.lotsDe = (id) => D.lotsPartout(id).filter(M.enReserve); // réserve seulement
  D.lotsMachine = (id) => D.lotsPartout(id).filter(M.enMachine);
  D.jours = (l) => D.parId.get(l.produitId)?.alerte ?? (l.typeDate === 'DDM' ? D.reglages.joursDDM : D.reglages.joursDLC);
  D.statut = (l) => M.statutLot(l, D.jours(l), D.auj);
  const registre = (prefixe) => D.registres.filter((m) => m.cle.startsWith(prefixe + '-')).flatMap((m) => Object.entries(m.valeur || {}).map(([id, x]) => ({ ...x, id, cle: m.cle }))).sort((a, b) => a.le.localeCompare(b.le));
  D.restes = registre('restes').filter((r) => !r.fin).sort((a, b) => a.limite.localeCompare(b.limite));
  D.tousRestes = registre('restes');
  D.temps = registre('temp');
  D.frigos = D.places.filter(M.aRelever);
  D.zones = [...new Set([...M.FAMILLES, ...D.actifs.map((p) => p.zone)])];
}

// ── Messages et fenêtres ──
let minuterie;
function dire(message, erreur = false, action = null) {
  const t = $('#toast');
  t.textContent = message; t.className = erreur ? 'erreur' : '';
  if (action) {
    const b = document.createElement('button');
    b.className = 'b'; b.textContent = action.texte;
    b.onclick = () => { t.textContent = ''; action.faire(); };
    t.append(b);
  }
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { t.textContent = ''; }, erreur ? 7000 : action ? 10000 : 3500);
}

/** Ouvre une fenêtre ; la promesse donne la valeur passée à fermer(). */
function feuille(titre, corps, brancher = () => {}) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.innerHTML = html`<header><h2>${titre}</h2><button class="b icone" data-fermer>Fermer</button></header><div class="corps">${corps}</div>`;
    document.body.append(d);
    let clos = false;
    const fermer = (v) => { if (clos) return; clos = true; d.close(); d.remove(); resolve(v); };
    d.addEventListener('close', () => fermer());
    // Saisie commencée : « Fermer » demande un deuxième appui.
    let saisi = false, prevenu = false;
    d.addEventListener('input', (e) => { if (e.target.closest('form') && !['search', 'password'].includes(e.target.type)) { saisi = true; prevenu = false; } });
    const quitter = () => {
      if (!saisi || prevenu) { fermer(); return; }
      prevenu = true;
      $('[data-fermer]', d).textContent = 'Fermer sans enregistrer';
      dire('Rien n\'est enregistré. Toucher encore pour fermer.', true);
    };
    d.addEventListener('cancel', (e) => { if (saisi && !prevenu) { e.preventDefault(); quitter(); } });
    $('[data-fermer]', d).onclick = quitter;
    brancher(d, fermer);
    d.showModal();
  });
}

const confirmer = (titre, texte, bouton = 'Confirmer', danger = false) =>
  feuille(titre, html`<p>${texte}</p><button class="b grand ${danger ? 'danger' : 'fort'}" data-ok>${bouton}</button>`,
    (d, fermer) => { $('[data-ok]', d).onclick = () => fermer(true); });

/** Formulaire : l'erreur s'affiche dans la fenêtre, la saisie n'est pas perdue. */
const soumettre = (d, fermer, action) => {
  const f = $('form', d);
  let occupe = false;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (occupe) return;
    occupe = true;
    try { fermer((await action(new FormData(f), f)) ?? true); }
    catch (err) { $('.erreur', f).textContent = err.message; } finally { occupe = false; }
  };
};

// ── Personne et code PIN ──
const nomActif = () => {
  if (D.etudiant) return 'Étudiant';
  if (personne && Date.now() - personne.le > 2 * 60e3) personne = null;
  return personne?.nom || null;
};
const listeNoms = () => [...D.reglages.prenoms, 'Étudiant'];
const choisirNom = (nom) => { if (nom) personne = { nom, le: Date.now() }; };
/** Gestes rapides de cuisine : le prénom est facultatif. */
const parLeger = () => nomActif() || 'Non précisé';
const puces = () => (D.etudiant ? '' : html`<div class="rang" role="group" aria-label="Qui encode ?">${listeNoms().map((n) =>
  html`<button type="button" class="b" data-qui="${n}" aria-pressed="${n === nomActif()}">${n}</button>`)}</div>`);
const brancherPuces = (d, suite = () => {}) => d.querySelectorAll('[data-qui]').forEach((b) => {
  b.onclick = () => {
    choisirNom(b.dataset.qui);
    d.querySelectorAll('[data-qui]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    suite();
  };
});
async function exigerPersonne() {
  if (nomActif()) { choisirNom(nomActif()); return nomActif(); }
  return feuille('Qui es-tu ?', puces(), (d, fermer) => brancherPuces(d, () => fermer(nomActif())));
}
/** Température et régimes : on redemande toujours qui répond, sans proposer la personne d'avant. */
async function redemanderPersonne(f) {
  const avant = personne;
  personne = null;
  try { return await f(); } finally { if (!personne) personne = avant; }
}

async function hacher(pin, sel) {
  const o = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sel + pin));
  return [...new Uint8Array(o)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function definirPin(pin) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error('Le code doit contenir 4 à 8 chiffres.');
  const sel = crypto.randomUUID();
  const valeur = { sel, hash: await hacher(pin, sel) };
  await ecrireMeta('pin', valeur);
}
/** Demandé à chaque fois : la personne suivante n'hérite pas du code. */
async function exigerPin(partage = null) {
  return feuille('Code PIN', html`<form class="pile"><p class="doux">Demandé seulement pour supprimer, restaurer et changer les réglages.</p>
    <input name="pin" type="password" inputmode="numeric" autocomplete="off" aria-label="Code PIN" autofocus>
    <p class="erreur" role="alert"></p><button class="b fort grand">Valider</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const p = partage || await lireMeta('pin'), essais = await lireMeta('pinEssais', { n: 0, jusqua: 0 });
    const attente = Math.ceil((essais.jusqua - Date.now()) / 1000);
    if (attente > 0) throw new Error(`Trop d'essais. Attendre encore ${attente} s.`);
    if (p.hash !== (await hacher(f.get('pin'), p.sel))) {
      const n = essais.n + 1;
      await ecrireMeta('pinEssais', n >= 5 ? { n: 0, jusqua: Date.now() + 60e3 } : { n, jusqua: 0 });
      throw new Error(n >= 5 ? "Code incorrect. Trop d'essais : attendre 1 minute." : 'Code incorrect.');
    }
    await ecrireMeta('pinEssais', { n: 0, jusqua: 0 });
    return true;
  }));
}

// ── Éléments partagés ──
const LIB_STATUT = { perime: 'Périmé', ddm: 'DDM dépassée', bientot: 'À consommer', acompleter: 'à compléter', ok: '' };
const moment = (iso) => `${jourFr(M.dateLocale(new Date(iso))).slice(0, 5)} à ${heure(iso)}`;
const etiquetteDate = (l) => {
  if (l.limite) return html`<span class="tag ${D.statut(l) === 'perime' ? 'perime' : 'bientot'}">${M.ETATS[l.etat]} · ${D.statut(l) === 'perime' ? 'limite dépassée le' : "jusqu'au"} ${moment(l.limite)}</span>`;
  if (l.typeDate === 'aucune') return html`<span class="tag">Sans date</span>`;
  const s = D.statut(l);
  return html`<span class="tag ${s}">${s === 'perime' ? 'Périmé · ' : ''}${l.typeDate} ${l.date ? jourFr(l.date) : LIB_STATUT.acompleter}</span>`;
};
/** Zone de date + bouton photo. */
const saisieDate = (attributs, date) => html`<span class="avecphoto"><input ${attributs} data-date inputmode="numeric" autocomplete="off" value="${jourFr(date)}" placeholder="JJMMAA"><button type="button" class="b" data-photo aria-label="Photographier la date">${icone('<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>')}</button></span>`;
const champDate = (l = {}, nom = 'date') => html`<label class="champ">Date limite <small>ex. 310127, 31/01 ou 03/2027</small>
  ${saisieDate(html`name="${nom}"`, l.date)}<span class="aide" data-lu></span></label>`;
const choixType = (v, nom = 'typeDate') => html`<label class="champ">Type de date<select name="${nom}">${[['DLC', 'DLC (à consommer jusqu\'au)'], ['DDM', 'DDM (de préférence avant)'], ['aucune', 'Sans date']]
  .map(([k, t]) => html`<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`)}</select></label>`;
/** Affiche la date comprise pendant la frappe. */
document.addEventListener('input', (e) => {
  if (!e.target.matches?.('[data-date]')) return;
  const d = M.lireDate(e.target.value), z = e.target.closest('label').querySelector('[data-lu]');
  if (z) z.textContent = d ? `→ ${new Date(d + 'T12:00').toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}` : '';
});
const exigerDate = (texte) => {
  const d = M.lireDate(texte);
  if (!d && String(texte ?? '').trim()) throw new Error('Date non comprise. Exemple : 310127 pour le 31/01/2027.');
  return d;
};
const exigerNombre = (texte, nom, facultatif = false) => {
  const n = M.lireNombre(texte);
  if (n === null && !(facultatif && !String(texte ?? '').trim())) throw new Error(`${nom} : nombre non valide.`);
  return n;
};
const compteurQte = (valeur, unite) => html`<div><div class="pas"><button type="button" class="b" data-pas="-1" aria-label="Moins">−</button>
  <input name="qte" inputmode="decimal" autocomplete="off" aria-label="Quantité en ${lib(unite)}" value="${champNb(valeur)}">
  <button type="button" class="b" data-pas="1" aria-label="Plus">+</button></div><p class="aide" style="text-align:center">en ${pluriel(2, lib(unite))}</p></div>`;
const brancherCompteur = (d, pas, maj) => {
  const i = $('[name=qte]', d);
  d.querySelectorAll('[data-pas]').forEach((b) => {
    b.onclick = () => { i.value = champNb(Math.max(0, M.arr((M.lireNombre(i.value) || 0) + pas * b.dataset.pas))); maj(); };
  });
  i.onfocus = () => i.select();
  i.oninput = maj;
};

const choixPlace = (id, nom = 'emplacement') => html`<label class="champ">Où<select name="${nom}">${D.places.map((x) => html`<option value="${x.id}" ${x.id === id ? 'selected' : ''}>${x.nom}</option>`)}</select></label>`;
/** « 2 cartons de 60 + 25 pièces ». Vide s'il n'y a aucun colis entier. */
const enColis = (lots, p) => {
  const { colis, reste } = M.enColis(lots, p);
  return colis.length ? [...colis.map((c) => `${qte(c.nb, p.nomColis)} de ${nf.format(c.taille)}`), reste ? qte(reste, p.unite) : ''].filter(Boolean).join(' + ') : '';
};
/** Même chose, précédée du total : « 145 pièces (2 cartons de 60 + 25 pièces) ». */
const qteColis = (lots, p) => { const c = enColis(lots, p); return `${qte(M.totalQte(lots), p.unite)}${c ? ` (${c})` : ''}`; };

/** Choix d'un produit : recherche, scan ou création. */
function choisirProduit({ titre = 'Choisir un produit', creation = null, tousProduits = false, scan = true } = {}) {
  const liste = (tousProduits ? D.produits.filter((p) => !p.archive) : D.actifs).slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const rendre = (f) => {
    const n = M.normaliser(f);
    const r = liste.filter((p) => !n || M.normaliser(p.nom).includes(n) || M.aLeCode(p, f));
    return r.length ? html`${r.map((p) => html`<button type="button" class="b" style="justify-content:flex-start" data-p="${p.id}">${p.nom}<span class="doux petit">${p.zone}${p.suivi ? '' : ' · non suivi'}</span></button>`)}`
      : html`<p class="vide">Aucun produit trouvé.</p>`;
  };
  return feuille(titre, html`<div class="rang"><input class="pousse" type="search" placeholder="Rechercher" aria-label="Rechercher un produit" style="width:auto">
    ${creation ? html`<button class="b fort" data-nouveau>+ Nouveau produit</button>` : ''}${scan && scanPossible ? html`<button class="b" data-scan>Scanner</button>` : ''}</div><div class="pile" data-liste>${rendre('')}</div>`, (d, fermer) => {
    const zone = $('[data-liste]', d);
    $('input', d).oninput = (e) => { zone.innerHTML = rendre(e.target.value); };
    zone.onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) fermer(liste.find((p) => p.id === b.dataset.p)); };
    if ($('[data-scan]', d)) $('[data-scan]', d).onclick = async () => { const p = await scanner(); if (p) fermer(p); };
    if (creation) $('[data-nouveau]', d).onclick = async () => { const p = await formProduit(creation); if (p) fermer(p); };
  });
}

function formProduit(init = {}) {
  const p = init.id ? init : M.nouveauProduit({ zone: D.zones[0], ...init });
  return feuille(init.id ? 'Modifier le produit' : 'Nouveau produit', html`<form class="pile">
    <label class="champ">Nom<input name="nom" required value="${p.nom}" autocomplete="off"></label>
    <div class="grille">
      <label class="champ">Type de rangement<select name="zone">${D.zones.map((z) => html`<option ${z === p.zone ? 'selected' : ''}>${z}</option>`)}</select></label>
      <label class="champ">Unité de stock<select name="unite">${M.UNITES.map((u) => html`<option value="${u}" ${u === p.unite ? 'selected' : ''}>${lib(u)}</option>`)}</select></label>
      ${choixType(p.typeDate)}</div>
    <div class="grille">
      <label class="champ">Nom du colis<input name="nomColis" value="${p.nomColis}"></label>
      <label class="champ">Contenu d'un colis<small>en unité de stock</small><input name="contenance" inputmode="decimal" value="${champNb(p.contenance)}"></label>
      <label class="champ">Prix HTVA<small>par unité de stock</small><input name="prixRef" inputmode="decimal" value="${champNb(p.prixRef == null ? null : M.arr(p.prixRef))}"></label></div>
    <div class="grille">
      <label class="champ">Alerte stock bas sous<input name="seuil" inputmode="decimal" value="${champNb(p.seuil)}"></label>
      <label class="champ">Prévenir combien de jours avant<small>vide = réglage général</small><input name="alerte" inputmode="numeric" value="${p.alerte ?? ''}"></label>
      <label class="champ">Jours après dégel<small>vide = ${M.JOURS_DEGELE} (48 h, guide Horeca)</small><input name="joursDegele" inputmode="decimal" value="${champNb(p.joursDegele)}"></label>
      <label class="champ">Jours après ouverture<small>selon l'emballage</small><input name="joursOuvert" inputmode="decimal" value="${champNb(p.joursOuvert)}"></label>
      <label class="champ">Rangement habituel<select name="emplacement"><option value="">Selon le type</option>${D.places.map((x) => html`<option value="${x.id}" ${x.id === p.emplacement ? 'selected' : ''}>${x.nom}</option>`)}</select></label>
      <label class="champ">Pas des boutons − / +<input name="pas" inputmode="decimal" value="${champNb(p.pas)}"></label>
      <label class="champ">Codes-barres<small>séparés par une virgule</small><input name="codes" inputmode="numeric" value="${p.codesBarres.join(', ')}"></label></div>
    <div class="rang"><label class="coche"><input type="checkbox" name="suivi" ${p.suivi ? 'checked' : ''}>Stock suivi</label>
      <label class="coche"><input type="checkbox" name="favori" ${p.favori ? 'checked' : ''}>En tête des sorties</label>
      <label class="coche"><input type="checkbox" name="comptage" ${p.comptage ? 'checked' : ''}>Suivi au comptage (aucune sortie à encoder)</label></div>
    <p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const nb = (k, nom) => exigerNombre(f.get(k), nom, true);
    const prix = nb('prixRef', 'Prix');
    const maj = {
      ...p, nom: f.get('nom'), zone: f.get('zone'), emplacement: f.get('emplacement') || null, alerte: nb('alerte', 'Jours d\'alerte'), joursDegele: nb('joursDegele', 'Jours après dégel') || null, joursOuvert: nb('joursOuvert', 'Jours après ouverture') || null, unite: f.get('unite'), typeDate: f.get('typeDate'),
      nomColis: f.get('nomColis').trim() || 'colis', contenance: nb('contenance', 'Contenu du colis') || null, seuil: nb('seuil', 'Alerte'),
      // Le champ montre un prix arrondi : garder le prix exact s'il n'a pas été touché.
      prixRef: p.prixRef != null && prix === M.arr(p.prixRef) ? p.prixRef : prix, pas: nb('pas', 'Pas') || 1,
      codesBarres: f.get('codes').split(/[\s,;|]+/).filter(Boolean), suivi: f.has('suivi'), favori: f.has('favori'), comptage: f.has('comptage'),
    };
    const fini = await M.enregistrerProduit(maj, init.id ? p : null);
    await charger();
    return fini;
  }));
}

// ── Scan (facultatif : le bouton n'apparaît que si la tablette le permet) ──
const scanPossible = 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
let dernierScan = null; // date et n° de lot lus sur l'étiquette, repris par la fenêtre qui suit
const infosScan = () => (dernierScan && Date.now() - dernierScan.le < 60e3 ? dernierScan : null);

async function scannerCode() {
  let flux, actif = true;
  const code = await feuille('Scanner un code-barres', html`<video playsinline muted></video><p class="erreur" role="alert"></p>`, async (d, fermer) => {
    try {
      flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!actif) { flux.getTracks().forEach((t) => t.stop()); return; }
      const v = $('video', d);
      v.srcObject = flux; await v.play();
      const lecteur = new BarcodeDetector();
      while (actif) {
        const [r] = await lecteur.detect(v).catch(() => []);
        if (r && actif) { fermer(r.rawValue); break; }
        await new Promise((ok) => setTimeout(ok, 200));
      }
    } catch { if (actif) $('.erreur', d).textContent = "Caméra indisponible. Utiliser la recherche par nom."; }
  });
  actif = false;
  flux?.getTracks().forEach((t) => t.stop());
  if (!code) return null;
  navigator.vibrate?.(60);
  dernierScan = { ...M.lireCode(code), le: Date.now() };
  return dernierScan;
}
async function lierCode(p, code) {
  if (!M.aLeCode(p, code)) { await M.enregistrerProduit({ ...p, codesBarres: [...p.codesBarres, code] }, p); await charger(); }
}
/** Rend le produit scanné. Un code inconnu est lié une fois pour toutes. */
async function scanner() {
  const lu = await scannerCode();
  if (!lu) return null;
  const connu = D.actifs.find((p) => M.aLeCode(p, lu.code));
  if (connu) return connu;
  const p = await choisirProduit({ titre: `Code ${lu.code} inconnu : à quel produit le lier ?`, creation: { codesBarres: [lu.code] }, scan: false });
  if (p) await lierCode(p, lu.code);
  return p && D.parId.get(p.id);
}

// ── Photo de la date : lue sur l'appareil, jamais enregistrée sans un « Oui » ──
let lecteur = null, numero = 0;
const attentes = new Map();
function lireTexte(image, cote) {
  if (!lecteur) {
    lecteur = new Worker('lecture.js');
    lecteur.onmessage = ({ data }) => { const a = attentes.get(data.id); attentes.delete(data.id); if (data.erreur) a?.ko(new Error(data.erreur)); else a?.ok(data.lignes); };
    lecteur.onerror = () => { attentes.forEach((a) => a.ko(new Error('Lecture impossible'))); attentes.clear(); lecteur = null; };
  }
  return new Promise((ok, ko) => { attentes.set(++numero, { ok, ko }); lecteur.postMessage({ id: numero, image, cote }, image ? [image] : []); });
}
const dateLongue = (d) => new Date(d + 'T12:00').toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric' });

/** Rend la date validée (AAAA-MM-JJ), ou null. */
async function photographierDate() {
  let flux = null, clos = false, essai = 0;
  const arreter = () => { flux?.getTracks().forEach((t) => t.stop()); flux = null; };
  const date = await feuille('Photo de la date', html`<div data-zone></div>`, (d, fermer) => {
    d.addEventListener('close', () => { clos = true; });
    const zone = $('[data-zone]', d);
    const montrer = (h) => { zone.innerHTML = html`<div class="pile">${h}</div>`; };
    const taper = (d0 = null) => {
      arreter();
      montrer(html`<form class="pile"><label class="champ">Date écrite sur l'emballage <small>ex. 310127, 31/01 ou 03/2027</small><input name="date" data-date inputmode="numeric" autocomplete="off" placeholder="JJMMAA" value="${jourFr(d0)}"><span class="aide" data-lu></span></label><p class="erreur" role="alert"></p><button class="b fort grand">Valider</button></form>`);
      soumettre(d, fermer, async (f) => { const x = exigerDate(f.get('date')); if (!x) throw new Error('Saisir une date.'); return x; });
      $('input', zone).focus(); $('input', zone).select();
    };
    const resultat = (url, dates) => {
      const avenir = dates.filter((x) => x >= D.auj), choix = avenir.length ? avenir : dates.slice(-1);
      const apercu = html`<img class="apercu" src="${url}" alt="Photo de la date">`;
      const suite = html`<div class="rang"><button type="button" class="b pousse" data-r="reprendre">Reprendre la photo</button><button type="button" class="b pousse" data-r="taper">${choix.length === 1 ? 'Corriger' : 'Taper la date'}</button></div>`;
      if (!choix.length) montrer(html`${apercu}<div class="bandeau rouge" role="alert" style="margin:0">Date illisible.</div><p>Approcher l'appareil, éviter les reflets et garder un seul emballage dans le cadre.</p>${suite}`);
      else if (choix.length > 1) montrer(html`${apercu}<div class="bandeau" role="alert" style="margin:0">Plusieurs dates sur la photo. Laquelle est la date limite de ce produit ?</div>${choix.map((x) => html`<button type="button" class="b grand" data-oui="${x}">${dateLongue(x)}</button>`)}${suite}`);
      else {
        const x = choix[0], j = M.joursEntre(D.auj, x);
        const alerte = j < 0 ? `Attention : cette date est dépassée depuis ${accord(-j, 'jour')}. Bien vérifier sur l'emballage.` : j > 365 * 3 ? 'Date très lointaine. Bien vérifier sur l\'emballage.' : '';
        montrer(html`${apercu}<p class="datelue">${dateLongue(x)}</p>${alerte ? html`<div class="bandeau rouge" role="alert" style="margin:0">${alerte}</div>` : html`<p style="text-align:center">Est-ce bien la date écrite sur l'emballage ?</p>`}
          <button type="button" class="b ${alerte ? '' : 'fort'} grand" data-oui="${x}">${alerte ? 'Oui, la date est bien celle-là' : 'Oui'}</button>${suite}`);
      }
      zone.querySelectorAll('[data-oui]').forEach((b) => { b.onclick = () => fermer(b.dataset.oui); });
      $('[data-r=reprendre]', zone).onclick = demarrer;
      $('[data-r=taper]', zone).onclick = () => taper(choix.length === 1 ? choix[0] : null);
    };
    const analyser = async (source, l, h) => {
      const n = ++essai;
      // Une date de 1100 pixels de large se lit bien ; au-delà, c'est seulement plus lent.
      const k = Math.min(1, 1100 / l), c = document.createElement('canvas');
      c.width = Math.round(l * k); c.height = Math.round(h * k);
      source(c.getContext('2d'), c.width, c.height);
      const url = c.toDataURL('image/jpeg', 0.85);
      montrer(html`<img class="apercu" src="${url}" alt="Photo de la date"><p style="text-align:center" role="status"><b>Lecture de la date…</b></p><button type="button" class="b" data-r="taper">Taper la date</button>`);
      $('[data-r=taper]', zone).onclick = () => { essai++; taper(); };
      try {
        // Rien trouvé : une deuxième tentative, l'image vue plus finement puis plus grossièrement.
        let dates = [];
        for (const cote of [736, 480, 1100]) {
          const lignes = await lireTexte(await createImageBitmap(c), cote);
          if (clos || n !== essai) return;
          dates = M.datesImprimees(lignes.map((x) => x.texte), D.auj);
          if (dates.length) break;
        }
        resultat(url, dates);
      } catch (e) {
        console.warn(e);
        if (clos || n !== essai) return;
        resultat(url, []);
        $('.bandeau', zone).textContent = navigator.onLine ? 'La lecture ne fonctionne pas sur cet appareil. Taper la date.' : "La lecture n'est pas encore installée sur cet appareil : l'utiliser une première fois avec internet.";
      }
    };
    /** Sans accès direct à la caméra : l'appareil photo d'Android. */
    const choisirPhoto = () => {
      const i = document.createElement('input');
      i.type = 'file'; i.accept = 'image/*'; i.capture = 'environment';
      i.onchange = async () => { if (!i.files[0]) return; const b = await createImageBitmap(i.files[0]); analyser((x, l, h) => x.drawImage(b, 0, 0, l, h), b.width, b.height); };
      i.click();
    };
    async function demarrer() {
      montrer(html`<div class="viseur"><video playsinline muted></video><i></i></div><p style="text-align:center">Placer <b>la date</b> dans le cadre, un seul emballage à la fois.</p>
        <button type="button" class="b fort grand" data-r="prendre" disabled>Prendre la photo</button><div class="rang"><button type="button" class="b pousse cache" data-r="lampe" aria-pressed="false">Lampe</button><button type="button" class="b pousse" data-r="taper">Taper la date</button></div>`);
      $('[data-r=taper]', zone).onclick = () => taper();
      try {
        const f = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (clos || !$('video', zone)) { f.getTracks().forEach((t) => t.stop()); return; }
        arreter(); flux = f;
        const v = $('video', zone), piste = f.getVideoTracks()[0], lampe = $('[data-r=lampe]', zone);
        v.srcObject = f; await v.play();
        if (piste.getCapabilities?.().torch) {
          lampe.classList.remove('cache');
          lampe.onclick = async () => { const oui = lampe.getAttribute('aria-pressed') !== 'true'; await piste.applyConstraints({ advanced: [{ torch: oui }] }).catch(() => {}); lampe.setAttribute('aria-pressed', oui); };
        }
        const b = $('[data-r=prendre]', zone);
        b.disabled = false;
        b.onclick = () => {
          // On garde le cadre affiché, avec une petite marge.
          const vue2 = v.getBoundingClientRect(), cadre = $('.viseur i', zone).getBoundingClientRect(), W = v.videoWidth, H = v.videoHeight;
          const e = Math.max(vue2.width / W, vue2.height / H), dx = (W * e - vue2.width) / 2, dy = (H * e - vue2.height) / 2, marge = 0.06 * cadre.width;
          const x = Math.max(0, (cadre.left - vue2.left - marge + dx) / e), y = Math.max(0, (cadre.top - vue2.top - marge + dy) / e);
          const l = Math.min(W - x, (cadre.width + 2 * marge) / e), h = Math.min(H - y, (cadre.height + 2 * marge) / e);
          navigator.vibrate?.(40);
          analyser((ctx, cl, ch) => ctx.drawImage(v, x, y, l, h, 0, 0, cl, ch), l, h);
          arreter();
        };
      } catch {
        if (clos || !$('.viseur', zone)) return;
        montrer(html`<p>La caméra n'est pas accessible directement.</p><button type="button" class="b fort grand" data-r="fichier">Ouvrir l'appareil photo</button><button type="button" class="b" data-r="taper">Taper la date</button>`);
        $('[data-r=fichier]', zone).onclick = choisirPhoto;
        $('[data-r=taper]', zone).onclick = () => taper();
      }
    }
    lireTexte(null).catch(() => {}); // prépare le lecteur pendant qu'on vise
    demarrer();
  });
  clos = true; arreter();
  return typeof date === 'string' ? date : null;
}
// Bouton photo à côté de chaque date, dans une page ou dans une fenêtre.
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-photo]');
  if (!b) return;
  e.preventDefault();
  const champ = $('[data-date]', b.parentElement), x = await photographierDate();
  if (!x || !champ.isConnected) return;
  champ.value = jourFr(x);
  for (const t of ['input', 'change']) champ.dispatchEvent(new Event(t, { bubbles: true }));
});

// ── Accueil ──
const TYPES_MVT = { entree: 'Entrée', sortie: 'Sortie', perte: 'Perte', ajustement: 'Comptage ou correction', transfert: 'Déplacement', vente: 'Vente machine' };
/** Saisie faite sans réseau, avant que les données soient remplacées depuis un autre appareil. */
const ligneSaisie = (x) => {
  const m = x.mvts?.[0], p = m && D.parId.get(m.produitId), q = m && M.arr(Math.abs(x.mvts.filter((y) => y.type === m.type && Math.sign(y.qte) === Math.sign(m.qte)).reduce((t, y) => t + y.qte, 0)));
  return html`<div class="item"><div class="pousse">${m ? html`<b>${TYPES_MVT[m.type]} : ${p ? `${qte(q, p.unite)} ${p.nom}` : 'produit retiré du catalogue'}</b><br><span class="doux">${x.par || 'Non précisé'}, le ${moment(x.le)}. Pas encore envoyé quand le stock a été remplacé.</span>` : x.texte}</div>
    <div class="rang">${p ? html`<button class="b" data-a="reprendreSaisie" data-id="${x.id}">Reprendre</button>` : ''}<button class="b" data-a="ignorerSaisie" data-id="${x.id}">Ignorer</button></div></div>`;
};
function pageAccueil() {
  const lots = D.lots.filter((l) => D.parId.get(l.produitId)?.suivi && !D.parId.get(l.produitId).archive);
  const par = (s) => M.trierFefo(lots.filter((l) => D.statut(l) === s));
  const perimes = par('perime'), ddm = par('ddm'), bientot = par('bientot'), acompleter = par('acompleter');
  const cuisine = lots.filter((l) => M.enCuisine(l) && D.statut(l) !== 'perime').sort((a, b) => a.limite.localeCompare(b.limite));
  const mois = D.mouvements.filter((m) => M.dateLocale(new Date(m.ts)).slice(0, 7) === D.auj.slice(0, 7));
  const pertes = M.valeurPertes(mois);
  const attente = D.bons.filter((b) => b.statut !== 'recu');
  const bas = D.actifs.filter((p) => p.seuil != null && M.totalQte(D.lotsDe(p.id).filter((l) => !M.estPerime(l, D.auj))) < p.seuil);
  const recompter = D.actifs.filter((p) => p.aRecompter);
  const ouverts = D.reliquats.filter((r) => r.statut === 'ouvert');
  const ligneLot = (l, boutons) => {
    const p = D.parId.get(l.produitId);
    return html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="nb">${qte(l.qte, p.unite)}</span> · ${M.enReserve(l) ? D.ou(l) : html`<b>${D.ou(l)}</b>`}</div>${etiquetteDate(l)}<div class="rang">${boutons}</div></div>`;
  };
  const jeter = (l) => html`<button class="b" data-a="jeter" data-id="${l.id}">Sortir en perte</button>`;
  const bloc = (titre, liste, f) => (liste.length ? html`<section><h2>${titre} (${liste.length})</h2><div class="carte">${liste.map(f)}</div></section>` : '');
  // Produits « au comptage » : rappeler l'endroit après 7 jours.
  const aCompter = D.places.filter((x) => lots.some((l) => M.enReserve(l) && l.emplacement === x.id && D.parId.get(l.produitId).comptage)
    && (!D.inventaires[x.id] || M.joursEntre(M.dateLocale(new Date(D.inventaires[x.id].le)), D.auj) >= 7));
  const aRelever = D.frigos.filter((x) => !D.temps.some((t) => t.lieu === x.id && M.dateLocale(new Date(t.le)) === D.auj));
  const recontroler = D.frigos.filter((x) => { const t = D.temps.findLast((y) => y.lieu === x.id); return t && t.etat !== 'ok' && Date.now() - new Date(t.le) < 2 * 864e5; });
  const commander = lignesCommande().filter((x) => !x.passee).length;
  const rien = !D.aVerifier.length && !commander && !aRelever.length && !recontroler.length && !D.restes.length && ![aCompter, cuisine, perimes, ddm, bientot, acompleter, attente, bas, recompter, ouverts].some((x) => x.length);
  return html`${entete('Accueil')}${bandeauSauvegarde()}
    <div class="compteurs">
      <div class="compteur ${perimes.length ? 'rouge' : ''}"><strong>${perimes.length}</strong>Périmés</div>
      <div class="compteur ${bientot.length ? 'orange' : ''}"><strong>${bientot.length}</strong>À consommer bientôt</div>
      <div class="compteur"><strong>${euros(pertes.total)}</strong>Pertes estimées ce mois, HTVA${pertes.sansPrix ? html` <span class="tag alerte">${pertes.sansPrix} sans prix</span>` : ''}</div>
    </div>
    ${!D.actifs.length ? html`<div class="carte pile"><h2>Pour commencer</h2><p>Importer un catalogue, ou créer les premiers produits à la main.</p><div class="rang"><a class="b fort" href="#/echange">Importer un catalogue</a><a class="b" href="#/catalogue">Créer un produit</a></div></div>`
      : rien ? html`<div class="carte vide">Rien à signaler. Tout est en ordre.</div>` : ''}
    ${D.actifs.length > 60 && !D.actifs.some((p) => p.comptage) ? html`<div class="carte rang" style="margin-bottom:14px"><p class="pousse"><b>Moins d'encodage ?</b> Noter les sorties seulement pour ${accord(D.actifs.filter((p) => p.favori).length, 'produit')} importants. Les autres sont suivis au comptage.</p><button class="b" data-a="suiviConseille">Voir</button></div>` : ''}
    ${recontroler.length ? html`<div class="bandeau rouge"><span class="pousse">Température à recontrôler : ${recontroler.map((x) => x.nom).join(', ')}.</span><a class="b" href="#/temperatures">Contrôler</a></div>` : ''}
    ${aRelever.length ? html`<div class="bandeau"><span class="pousse">Températures du jour : ${aRelever.length === D.frigos.length ? 'à relever' : `encore ${accord(aRelever.length, 'appareil')}`}.</span><a class="b" href="#/temperatures">Relever</a></div>` : ''}
    ${bloc('Saisies à vérifier', D.aVerifier, ligneSaisie)}
    ${blocRestes(D.restes, true)}
    ${bloc('Périmés, à retirer', perimes, (l) => ligneLot(l, html`${M.enCuisine(l) ? html`<button class="b" data-a="utilise" data-id="${l.id}">Déjà utilisé</button>` : ''}${jeter(l)}`))}
    ${bloc('En cuisine, à utiliser', cuisine, (l) => ligneLot(l, html`<button class="b fort" data-a="utilise" data-id="${l.id}">Utilisé</button>${jeter(l)}`))}
    ${bloc('À compter cette semaine', aCompter, (x) => html`<div class="item"><div class="pousse"><b>${x.nom}</b></div><a class="b" href="#/zone/${x.id}">Compter</a></div>`)}
    ${bloc('Livraisons à pointer', attente, (b) => html`<div class="item"><div class="pousse"><b>${b.fournisseur}</b><br>${b.numero}${b.date ? ` · ${jourFr(b.date)}` : ''}</div><a class="b fort" href="#/bon/${b.id}">Pointer</a></div>`)}
    ${bloc('À consommer bientôt', bientot, (l) => ligneLot(l, M.enMachine(l) ? html`<a class="b" href="#/machine">Voir</a>` : html`<button class="b" data-a="sortir" data-id="${l.produitId}">Sortir</button>`))}
    ${bloc('DDM dépassée : vérifier avant usage', ddm, (l) => ligneLot(l, html`<button class="b" data-a="garder" data-id="${l.id}">Encore bon</button>${jeter(l)}`))}
    ${bloc('Dates à compléter', acompleter, (l) => ligneLot(l, html`<button class="b" data-a="dater" data-id="${l.id}">Compléter</button>`))}
    ${bloc('Reliquats ouverts', ouverts, (r) => html`<div class="item"><div class="pousse"><b>${r.libelle}</b><br>${qte(r.qteManquante, r.uniteColis)} · ${r.fournisseur}</div><button class="b" data-a="onglet" data-id="reliquats">Traiter</button></div>`)}
    ${commander ? html`<section><div class="carte rang"><p class="pousse"><b>À commander</b> : ${accord(commander, 'produit')}</p><a class="b" href="#/commande">Voir la liste</a></div></section>` : ''}
    ${bloc('À recompter', recompter, (p) => html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="doux">Une sortie a dépassé le stock connu.</span></div><button class="b" data-a="recompter" data-id="${p.id}">Compter</button></div>`)}`;
}

/** « À jour », « 3 saisies en attente »… Toucher pour synchroniser tout de suite. */
function texteSynchro() {
  const { attente, enCours, erreur, derniere } = S.etat;
  const [classe, t] = S.etat.code === 'resource-exhausted' ? ['attente', 'Partage en pause'] : S.etat.refus && S.etat.refus === attente ? ['rouge', `${accord(attente, 'saisie')} refusée${attente > 1 ? 's' : ''} par Google`] : erreur && erreur !== 'horsligne' ? ['rouge', 'Problème de synchronisation']
    : attente ? ['attente', `${accord(attente, 'saisie')} en attente`]
      : erreur ? ['attente', 'Hors ligne'] : !derniere || enCours && !derniere ? ['', 'Synchronisation…'] : ['ok', 'À jour'];
  return html`<span class="point ${classe}"></span>${t}`;
}

function entete(titre, extra = '') {
  return html`<div class="tete"><h1>${titre}</h1><button class="synchro" data-a="synchroniser" data-synchro>${texteSynchro()}</button>${extra}${D.etudiant ? html`<button class="b" data-a="quitterEtudiant">Équipe</button>` : D.modeEtudiant ? html`<button class="b" data-a="revenirEtudiant">Revenir au mode Étudiant</button><button class="b" data-a="qui">${nomActif() || 'Qui es-tu ?'}</button>` : html`<button class="b" data-a="qui">${nomActif() || 'Qui es-tu ?'}</button>`}</div>`;
}

function bandeauSauvegarde() {
  const vide = !D.lots.length && !D.mouvements.length;
  const j = D.derniereSauvegarde ? M.joursEntre(M.dateLocale(new Date(D.derniereSauvegarde)), D.auj) : null;
  // Une copie part chaque jour chez Google : un fichier gardé ailleurs suffit une fois par mois.
  if (vide || (j !== null && j < 30)) return '';
  return html`<div class="bandeau"><span class="pousse">${j === null ? 'Garder aussi une sauvegarde dans Drive, une fois par mois.' : `Dernière sauvegarde dans un fichier : il y a ${accord(j, 'jour')}.`}</span><button class="b" data-a="envoyer">Sauvegarder</button></div>`;
}

// ── Réception ──
function pageReception() {
  const attente = D.bons.filter((b) => b.statut !== 'recu').sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const recus = D.bons.filter((b) => b.statut === 'recu').sort((a, b) => b.recuLe.localeCompare(a.recuLe)).slice(0, 60);
  const ouverts = D.reliquats.filter((r) => r.statut === 'ouvert');
  const onglet = (id, t) => html`<button class="b" data-a="onglet" data-id="${id}" aria-pressed="${vue.onglet === id}">${t}</button>`;
  let corps;
  if (vue.onglet === 'reliquats') corps = blocReliquats(ouverts);
  else if (vue.onglet === 'recus') {
    corps = recus.length ? html`<div class="carte">${recus.map((b) => html`<a class="item" style="color:inherit;text-decoration:none" href="#/bon/${b.id}"><div class="pousse"><b>${b.fournisseur}</b><br>${b.numero}</div><span class="doux">Reçu le ${jourFr(M.dateLocale(new Date(b.recuLe)))} par ${b.recuPar}</span></a>`)}</div>` : html`<p class="vide">Aucune livraison reçue pour le moment.</p>`;
  } else {
    corps = attente.length ? html`<div class="pile">${attente.map((b) => html`<div class="carte rang"><div class="pousse"><h2>${b.fournisseur}</h2>${b.numero}${b.date ? ` · livraison ${jourFr(b.date)}` : ''}<br><span class="doux">${b.lignes.filter((l) => l.statut).length} / ${accord(b.lignes.length, 'ligne')} pointées</span></div>
      <button class="b" data-a="supprimerBon" data-id="${b.id}">Supprimer</button><a class="b fort" href="#/bon/${b.id}">Pointer</a></div>`)}</div>`
      : html`<p class="vide">Aucun bon en attente. Importer le PDF reçu du fournisseur.</p>`;
  }
  return html`${entete('Réception et bons')}<div class="rang" style="margin-bottom:16px"><button class="b fort" data-a="importerBon">Importer des documents</button><button class="b" data-a="collerMail">Coller un mail Cofeo</button><button class="b" data-a="entree">Entrée sans bon</button></div>
    <div class="rang" style="margin-bottom:14px">${onglet('bons', `En attente (${attente.length})`)}${ouverts.length || vue.onglet === 'reliquats' ? onglet('reliquats', `Reliquats (${ouverts.length})`) : ''}${onglet('recus', 'Reçus')}</div>${corps}`;
}

function blocReliquats(ouverts) {
  const clos = D.reliquats.filter((r) => r.statut !== 'ouvert');
  const nb = (s) => clos.filter((r) => r.statut === s).length;
  const valeur = ouverts.reduce((t, r) => t + (r.prixColis ?? 0) * r.qteManquante, 0);
  return html`${ouverts.length ? html`<p style="margin-bottom:10px">Valeur des reliquats ouverts : <b>${euros(valeur)} HTVA</b></p><div class="carte">${ouverts.map((r) => html`<div class="item">
      <div class="pousse"><b>${r.libelle}</b><br>${qte(r.qteManquante, r.uniteColis)} sur ${nf.format(r.qteCommandee)} <span class="tag ${r.motif}">${LIB_LIGNE[r.motif]}</span><br><span class="doux">${r.fournisseur} · ${r.numero} · ${jourFr(r.creeLe)}${r.commentaire ? ` · ${r.commentaire}` : ''}</span></div>
      <div class="rang"><button class="b fort" data-a="relivrer" data-id="${r.id}">Relivré</button><button class="b" data-a="clore" data-id="${r.id}" data-s="credite">Crédité</button><button class="b" data-a="clore" data-id="${r.id}" data-s="abandonne">Abandonné</button></div></div>`)}</div>`
    : html`<p class="vide">Aucun reliquat ouvert.</p>`}
    ${clos.length ? html`<p class="doux" style="margin-top:14px">Déjà clos : ${accord(nb('relivre'), 'relivré')}, ${accord(nb('credite'), 'crédité')}, ${accord(nb('abandonne'), 'abandonné')}.</p>` : ''}`;
}

const LIB_LIGNE = { complet: 'Reçu complet', partiel: 'Partiel', manquant: 'Manquant', refuse: 'Refusé' };

const infosLigne = (l) => {
  const p = D.parId.get(l.produitId), recue = M.qteRecue(l), souci = l.statut ? M.blocageLigne(l, p) : null;
  const perime = recue > 0 && l.date && l.typeDate === 'DLC' && l.date < D.auj;
  return html`${souci ? html`<span class="tag alerte">${souci}</span> ` : ''}
    ${recue > 0 && p?.suivi && l.contenance > 0 ? html`<span class="tag complet">Entre en stock : ${qteColis([{ qte: M.enStock(l), colisTaille: l.contenance }], p)} · ${D.place(l.emplacement || D.defaut(p))?.nom}</span> ` : ''}
    ${recue > 0 && p && !p.suivi ? html`<span class="tag">Non suivi en stock</span> ` : ''}
    ${perime ? html`<span class="tag perime">DLC dépassée : à refuser</span> ` : recue > 0 && p?.suivi !== false && l.typeDate !== 'aucune' ? etiquetteDate({ ...l, verifieLe: null }) : ''}
    ${M.arr(recue) > l.qteCommandee ? html` <span class="tag alerte">Plus que commandé</span>` : ''}`;
};

function carteLigne(l, lecture) {
  const p = D.parId.get(l.produitId);
  const unites = p && pluriel(2, lib(p.unite));
  const bouton = (s, t, c) => html`<button class="b ${c}" data-a="statut" data-id="${l.id}" data-s="${s}" aria-pressed="${l.statut === s}">${t}</button>`;
  const recu = l.statut === 'complet' || l.statut === 'partiel', dates = p?.suivi !== false && l.typeDate !== 'aucune';
  const champ = (nom, titre, v, mode = 'decimal') => html`<label class="champ">${titre}<input data-c="${nom}" data-id="${l.id}" inputmode="${mode}" autocomplete="off" value="${v ?? ''}"></label>`;
  const champDateL = (nom, titre, v, i = '') => html`<label class="champ">${titre} <small>vide = à compléter</small>${saisieDate(html`data-c="${nom}" data-i="${i}" data-id="${l.id}"`, v)}<span class="aide" data-lu></span></label>`;
  const placeL = p?.suivi ? html`<label class="champ">Ranger dans<select data-c="emplacement" data-id="${l.id}">${D.places.map((x) => html`<option value="${x.id}" ${x.id === (l.emplacement || D.defaut(p)) ? 'selected' : ''}>${x.nom}</option>`)}</select></label>` : '';
  const equivaut = p?.suivi && l.contenance > 0 && (l.contenance !== 1 || lib(p.unite) !== l.uniteColis) ? html`<br><span class="doux petit">= ${qte(M.arr(l.qteCommandee * l.contenance), p.unite)}</span>` : '';
  const factureDiff = l.qteFacturee != null && M.arr(l.qteFacturee) !== M.arr(lecture ? M.qteRecue(l) : l.qteCommandee);
  return html`<div class="carte ligne ${l.statut || ''}" id="l-${l.id}"><div class="rang"><div class="pousse"><h3>${p ? p.nom : l.libelle}</h3>
    <span class="doux petit">${[p && l.libelle, l.reference && `réf. ${l.reference}`].filter(Boolean).join(' · ')}</span></div>
    <div style="text-align:right"><b class="nb" style="font-size:1.2rem">${lecture ? `${nf.format(M.arr(M.qteRecue(l)))} / ` : ''}${qte(l.qteCommandee, l.uniteColis)}</b>${equivaut}</div></div>
    ${l.annonce || factureDiff ? html`<div class="rang" style="margin-top:8px"><span class="tag alerte">${factureDiff ? `Facturé : ${qte(l.qteFacturee, l.uniteColis)}` : l.annonce}</span></div>` : ''}
    ${lecture ? html`<div class="rang" style="margin-top:8px"><span class="tag ${l.statut}">${LIB_LIGNE[l.statut]}</span>${M.qteRecue(l) && l.typeDate !== 'aucune' && p?.suivi ? [l, ...(l.autres || [])].map((x) => html`<span class="tag">${l.typeDate} ${jourFr(x.date) || 'à compléter'}</span>`) : ''}${l.lotFournisseur ? html`<span class="tag">Lot ${l.lotFournisseur}</span>` : ''}${l.temperature != null ? html`<span class="tag">${nf.format(l.temperature)} °C</span>` : ''}${l.commentaire}</div>`
    : html`<div class="statuts">${bouton('complet', 'Reçu complet', 'complet')}${bouton('partiel', 'Partiel', 'partiel')}${bouton('manquant', 'Manquant', 'rouge')}${bouton('refuse', 'Refusé', 'rouge')}</div>
      ${l.statut ? html`<div class="details"><div data-infos>${infosLigne(l)}</div>
        ${!p && recu ? html`<div class="bandeau" style="margin:0"><span class="pousse">Produit inconnu du catalogue</span><button class="b" data-a="associer" data-id="${l.id}">Associer ou créer</button></div>` : ''}
        ${recu ? html`<div class="grille">${html`${champ('qteRecue', html`Reçu, en ${pluriel(2, l.uniteColis)}${l.statut === 'partiel' && l.contenance > 1 ? ' entiers' : ''}`, champNb(l.statut === 'complet' ? l.qteCommandee : l.qteRecue))}${l.statut === 'partiel' && l.contenance > 1 && p ? champ('recuDetail', html`Plus, au détail (${unites})`, champNb(l.recuDetail)) : ''}`}
          ${p?.suivi && !l.contenance ? champ('contenance', `Contenu : 1 ${l.uniteColis} = combien de ${unites} ?`, '') : ''}
          ${dates ? champDateL('date', l.typeDate, l.date) : ''}${placeL}</div>
          ${p?.suivi ? html`<label class="coche"><input type="checkbox" data-c="sansDate" data-id="${l.id}" ${l.typeDate === 'aucune' ? 'checked' : ''}>Pas de date nécessaire</label>` : ''}
          ${dates && p ? html`${(l.autres || []).map((a, i) => html`<div class="grille"><label class="champ">Dont (${unites})<input data-c="autreQte" data-i="${i}" data-id="${l.id}" inputmode="decimal" autocomplete="off" value="${champNb(a.qte)}"></label>${champDateL('autreDate', `avec une autre ${l.typeDate}`, a.date, i)}<button class="b" data-a="retirerDate" data-id="${l.id}" data-s="${i}">Retirer</button></div>`)}
            <div><button class="b" data-a="ajouterDate" data-id="${l.id}">+ Une autre date dans cette livraison</button></div>` : ''}` : ''}
        ${l.statut === 'refuse' ? champ('commentaire', 'Raison du refus', l.commentaire, 'text') : ''}
        ${recu ? html`<details><summary>Traçabilité et détails</summary><div class="grille">
          <label class="champ">Type de date<select data-c="typeDate" data-id="${l.id}">${['DLC', 'DDM', 'aucune'].map((t) => html`<option ${t === l.typeDate ? 'selected' : ''}>${t}</option>`)}</select></label>
          ${champ('lotFournisseur', 'N° de lot fournisseur', l.lotFournisseur, 'text')}${champ('temperature', 'Température (°C)', champNb(l.temperature), 'text')}
          ${p?.suivi && l.contenance ? champ('contenance', `1 ${l.uniteColis} = combien de ${unites} ?`, champNb(l.contenance)) : ''}${champ('commentaire', 'Commentaire', l.commentaire, 'text')}
          ${p ? html`<button class="b" data-a="associer" data-id="${l.id}">Changer de produit</button>` : ''}</div></details>` : ''}</div>` : ''}`}</div>`;
}

function pageBon(id) {
  const bon = D.bons.find((b) => b.id === id);
  if (!bon) return html`${entete('Bon introuvable')}<a class="b" href="#/reception">Retour</a>`;
  const lecture = bon.statut === 'recu';
  const restent = bon.lignes.filter((l) => !l.statut).length;
  const soucis = bon.lignes.filter((l) => M.blocageLigne(l, D.parId.get(l.produitId))).length;
  return html`${entete(bon.fournisseur, html`${!lecture && scanPossible ? html`<button class="b fort" data-a="scanBon" data-id="${id}">Scanner un colis</button>` : ''}<a class="b" href="#/reception">Retour</a>`)}
    <p style="margin-bottom:14px">${bon.numero}${bon.facture ? ` · facture ${bon.facture}` : ''}${bon.date ? ` · ${jourFr(bon.date)}` : ''} ${lecture ? html`<span class="tag fait">Reçu par ${bon.recuPar}</span>` : ''}</p>
    ${bon.alerte && !lecture ? html`<div class="bandeau rouge">${bon.alerte}</div>` : ''}
    <div class="pile">${bon.lignes.map((l) => carteLigne(l, lecture))}</div>
    ${lecture ? '' : html`<div class="pied rang">${restent ? html`<button class="b" data-a="toutComplet" data-id="${id}">Le reste est complet (${restent})</button>` : ''}
      <button class="b fort pousse" style="min-height:66px" data-a="cloturer" data-id="${id}" ${soucis ? 'disabled' : ''}>${soucis ? `Encore ${accord(soucis, 'ligne')} à traiter` : 'Clôturer et entrer en stock'}</button></div>`}`;
}

// ── Sortie, perte ──
function grilleProduits(action) {
  const usage = new Map();
  for (const m of D.mouvements) if (m.type === 'sortie' && !m.annule) usage.set(m.produitId, (usage.get(m.produitId) || 0) + 1);
  const f = M.normaliser(vue.filtre), cle = `${action}|${vue.zone}|${vue.regimes}`;
  const lotsAffiches = (p) => (action === 'perdre' ? D.lotsPartout(p.id) : D.lotsDe(p.id));
  const stock = (p) => M.totalQte(lotsAffiches(p));
  const liste = D.actifs.filter((p) => (!vue.zone || p.zone === vue.zone) && (!f || M.normaliser(p.nom).includes(f) || M.aLeCode(p, vue.filtre)) && M.aRegimes(p, vue.regimes) && (action !== 'perdre' || stock(p) > 0) && (action === 'perdre' || action === 'sortir' || stock(p) > 0) && (action !== 'degeler' || p.zone === 'Congélateur'))
    .filter((p) => action !== 'sortir' || f || vue.regimes.length && stock(p) > 0 || (!p.comptage && (stock(p) > 0 || (vue.ordre?.cle === cle && vue.ordre.ids.includes(p.id)))))
    .sort((a, b) => (stock(b) > 0) - (stock(a) > 0) || b.favori - a.favori || (usage.get(b.id) || 0) - (usage.get(a.id) || 0) || a.nom.localeCompare(b.nom, 'fr'));
  // Les tuiles ne changent pas de place pendant qu'on touche l'écran.
  if (vue.ordre?.cle !== cle) { if (!f) vue.ordre = { cle, ids: liste.map((p) => p.id) }; }
  else { const rang = new Map(vue.ordre.ids.map((id, i) => [id, i])); liste.sort((a, b) => (rang.get(a.id) ?? 1e6) - (rang.get(b.id) ?? 1e6)); }
  return liste.length ? html`<div class="tuiles">${liste.map((p) => {
    const tous = lotsAffiches(p), bons = tous.filter((l) => !M.estPerime(l, D.auj));
    const lots = action === 'perdre' ? tous : bons, q = M.totalQte(lots);
    if (action === 'sortir' && q >= p.pas) {
      const fait = groupe?.produitId === p.id && Date.now() < groupe.fin ? groupe.total : 0;
      const entier = M.lotColisEntier(bons, p, D.auj), detail = enColis(bons, p);
      return html`<div class="tuile rapide ${fait ? 'faite' : ''}"><button data-a="sortieRapide" data-id="${p.id}" aria-label="Sortir ${qte(p.pas, p.unite)} de ${p.nom}"><b>${p.nom}</b>${lots[0] ? etiquetteDate(lots[0]) : ''}${bons.length < tous.length ? html`<span class="tag perime">+ des périmés à retirer</span>` : ''}<span class="bas"><span class="q nb">${qte(q, p.unite)}</span><span class="moins nb">−${nf.format(fait || p.pas)}</span></span>${detail ? html`<span class="petit nb">${detail}</span>` : ''}</button>
        <div>${entier ? html`<button class="b" data-a="sortieRapide" data-s="colis" data-id="${p.id}" aria-label="Sortir 1 ${p.nomColis} entier de ${p.nom}">− 1 ${p.nomColis}</button>` : ''}<button class="b" data-a="sortir" data-id="${p.id}">${entier ? `− ${pluriel(2, lib(p.unite))}` : 'Autre quantité'}</button></div></div>`;
    }
    return html`<button class="tuile ${q ? '' : 'zero'}" data-a="${action}" data-id="${p.id}"><b>${p.nom}</b>${lots[0] ? etiquetteDate(lots[0]) : ''}${action !== 'perdre' && bons.length < tous.length ? html`<span class="tag perime">+ des périmés à retirer</span>` : ''}<span class="q nb">${q ? qte(q, p.unite) : 'Épuisé'}</span></button>`;
  })}</div>` : html`<p class="vide">Aucun produit à afficher.</p>`;
}

/** Un appui = une sortie enregistrée. Les appuis rapprochés sur un même produit s'annulent ensemble. */
let groupe = null;
async function sortieRapide(id, colis = false) {
  const p = D.parId.get(id);
  const entier = colis ? M.lotColisEntier(D.lotsDe(id), p, D.auj) : null;
  if (colis && !entier) throw new Error(`Plus de ${p.nomColis} entier. Utiliser « − ${pluriel(2, lib(p.unite))} ».`);
  const n = entier ? M.tailleColis(entier, p) : p.pas;
  const dispo = M.totalQte(D.lotsDe(id).filter((l) => !M.estPerime(l, D.auj)));
  if (dispo < n) { await feuilleSortie(p); return; }
  if (groupe?.produitId !== id || Date.now() > groupe.fin) groupe = { produitId: id, op: M.nouvelId(), total: 0, colis: 0 };
  await M.sortir({ produitId: id, qte: n, par: parLeger(), operationId: groupe.op, lotId: entier?.id || null });
  groupe.total = M.arr(groupe.total + n); groupe.fin = Date.now() + 10e3; if (entier) groupe.colis++;
  const { op, total } = groupe, dont = groupe.colis ? ` (dont ${qte(groupe.colis, p.nomColis)} entier${groupe.colis > 1 ? 's' : ''})` : '';
  dire(`Sorti : ${qte(total, p.unite)} ${p.nom}${dont}`, false, { texte: 'Annuler', faire: () => { groupe = null; executer('annuler' + op, async () => { await M.annulerOperation(op, parLeger()); dire('Sortie annulée'); }); } });
}

function dernieresSaisies(type, garder = () => true) {
  const ops = new Map();
  for (const m of D.mouvements) if (M.dateLocale(new Date(m.ts)) === D.auj) ops.set(m.operationId, [...(ops.get(m.operationId) || []), m]);
  const liste = [...ops.values()].filter((o) => o.some((m) => m.type === type) && garder(o[0])).sort((a, b) => b[0].ts.localeCompare(a[0].ts)).slice(0, 5);
  return liste.length ? html`<section><h2>Dernières saisies du jour</h2><div class="carte">${liste.map((o) => {
    const p = D.parId.get(o[0].produitId), q = -o.filter((m) => m.type === type && m.qte < 0).reduce((t, m) => t + m.qte, 0);
    return html`<div class="item"><div class="pousse"><b>${p.nom}</b> · ${qte(M.arr(q), p.unite)}${type === 'transfert' ? ` · ${o[0].commentaire.toLowerCase()}` : ''}<br><span class="doux">${o[0].par} à ${heure(o[0].ts)}</span></div>${o[0].annule ? html`<span class="tag">Annulé</span>` : html`<button class="b" data-a="annuler" data-id="${o[0].operationId}">Annuler</button>`}</div>`;
  })}</div></section>` : '';
}

const pageMouvement = (titre, action, type, retour = '') => html`${entete(titre, retour ? html`<a class="b" href="#/${retour}">Retour</a>` : '')}
  <div class="rang" style="margin-bottom:12px"><input class="pousse" style="width:auto" type="search" data-filtre="${action}" placeholder="Rechercher un produit" aria-label="Rechercher un produit" value="${vue.filtre}">${scanPossible ? html`<button class="b" data-a="scan" data-id="${action}">Scanner</button>` : ''}</div>
  <div class="rang" style="margin-bottom:14px">${['', ...D.zones].map((z) => html`<button class="b" data-a="zone" data-id="${z}" aria-pressed="${vue.zone === z}">${z || 'Tout'}</button>`)}</div>
  ${['sortir', 'perdre'].includes(action) && !D.etudiant ? filtreRegimes() : ''}
  ${action === 'sortir' && D.actifs.length ? html`<p style="margin-bottom:12px"><b>Un appui = c'est sorti.</b> Appuyer plusieurs fois si besoin. Un produit manque ? Le chercher par son nom.${D.actifs.some((p) => p.comptage) ? ` ${accord(D.actifs.filter((p) => p.comptage).length, 'produit')} suivi${D.actifs.filter((p) => p.comptage).length > 1 ? 's' : ''} au comptage : rien à encoder ici.` : ''}</p>` : ''}
  <div id="grille">${grilleProduits(action)}</div>${type ? dernieresSaisies(type) : ''}`;

/** Quantités déjà sorties en une fois pour ce produit, les plus courantes d'abord. */
function raccourcis(p, etat = null) {
  const ops = new Map(), nb = new Map();
  for (const m of D.mouvements) if ((etat ? m.type === 'transfert' && m.commentaire === etat && m.qte < 0 : m.type === 'sortie') && !m.annule && m.produitId === p.id) ops.set(m.operationId, M.arr((ops.get(m.operationId) || 0) - m.qte));
  for (const q of ops.values()) if (q !== p.pas && q !== p.contenance) nb.set(q, (nb.get(q) || 0) + 1);
  return [...nb].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([q]) => q).sort((a, b) => a - b);
}

function feuilleSortie(p) {
  const lots = D.lotsDe(p.id), bons = lots.filter((l) => !M.estPerime(l, D.auj));
  const dispo = M.totalQte(bons);
  let lotId = null;
  return feuille(p.nom, html`<form class="pile"><p class="nb">En stock : <b>${qteColis(bons, p)}</b></p>
    ${lots.length > bons.length ? html`<div class="bandeau rouge" style="margin:0">Des unités périmées sont en rayon : ne pas les utiliser.</div>` : ''}
    <div class="bandeau info" style="margin:0" data-recap></div>
    ${tagsRegimes(p)}${compteurQte(p.pas, p.unite)}
    <div class="rang">${raccourcis(p).map((q) => html`<button type="button" class="b" data-q="${q}">${nf.format(q)}</button>`)}${M.enColis(bons, p).colis.map((c) => html`<button type="button" class="b pousse" data-q="${c.taille}" data-colis="${bons.find((l) => M.tailleColis(l, p) === c.taille && l.qte >= c.taille).id}">1 ${p.nomColis} entier (${qte(c.taille, p.unite)})</button>`)}</div>
    ${bons.length > 1 ? html`<details><summary>Prendre un autre lot</summary><div class="rang">${bons.map((l) => html`<button type="button" class="b" data-lot="${l.id}" aria-pressed="false">${jourFr(l.date) || 'Sans date'} · ${qte(l.qte, p.unite)} · ${D.ou(l)}</button>`)}</div></details>` : ''}
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand" data-ok>Sortir</button>
    <button type="button" class="b" data-vide>${D.commande[p.id] && !D.commande[p.id].ignore ? 'Déjà signalé : à commander' : 'Signaler : bientôt vide'}</button></form>`, (d, fermer) => {
    $('[data-vide]', d).onclick = async () => { await M.noterCommande([p.id], { par: parLeger(), le: new Date().toISOString(), passee: null, ignore: null }); dire(`${p.nom} : ajouté à la liste de commande`); fermer(true); };
    const maj = () => {
      const q = M.lireNombre($('[name=qte]', d).value) || 0;
      const a = M.allouer(lots, q, { lotId, auj: D.auj });
      const texte = a.prises.map((x) => `${qte(x.qte, p.unite)} ${x.lot.date ? `daté du ${jourFr(x.lot.date)}` : 'sans date connue'} (${D.ou(x.lot)})`).join(', puis ');
      $('[data-recap]', d).textContent = [texte && `Prendre ${texte}.`, a.manque && `${qte(a.manque, p.unite)} de plus que le stock connu.`].filter(Boolean).join(' ') || 'Choisir une quantité.';
      const b = $('[data-ok]', d);
      b.textContent = a.manque && !a.perimes ? `Sortir quand même ${qte(q, p.unite)}` : `Sortir ${qte(q, p.unite)}`;
      b.disabled = !(q > 0) || (a.manque > 0 && a.perimes > 0);
      if (a.manque && a.perimes) $('[data-recap]', d).textContent += ' Sortir d\'abord les périmés en perte.';
    };
    brancherCompteur(d, p.pas, maj); brancherPuces(d); maj();
    const viser = (id) => { lotId = id; d.querySelectorAll('[data-lot]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.lot === lotId)); maj(); };
    // Un colis entier se prend dans le lot qui en contient encore un.
    d.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { $('[name=qte]', d).value = champNb(+b.dataset.q); viser(b.dataset.colis || lotId); }; });
    d.querySelectorAll('[data-lot]').forEach((b) => {
      b.onclick = () => viser(lotId === b.dataset.lot ? null : b.dataset.lot);
    });
    soumettre(d, fermer, async (f) => {
      const q = exigerNombre(f.get('qte'), 'Quantité');
      choisirNom(nomActif());
      await M.sortir({ produitId: p.id, qte: q, par: parLeger(), lotId, forcer: true });
      dire(`Sorti : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
}

function feuillePerte(p, lotInitial) {
  const lots = D.lotsPartout(p.id);
  let lot = lots.find((l) => l.id === lotInitial) || lots[0];
  let motif = D.statut(lot) === 'perime' ? 'perime' : null;
  return feuille(`Perte : ${p.nom}`, html`<form class="pile">
    <div><b>Quel lot ?</b><div class="rang" style="margin-top:6px">${lots.map((l) => html`<button type="button" class="b" data-lot="${l.id}">${D.ou(l)} · ${l.typeDate === 'aucune' ? 'Sans date' : jourFr(l.date) || 'Date à compléter'} · ${qte(l.qte, p.unite)}</button>`)}</div></div>
    ${compteurQte(motif ? lot.qte : Math.min(p.pas, lot.qte), p.unite)}
    <div><b>Motif</b><div class="rang" style="margin-top:6px">${Object.entries(M.MOTIFS_PERTE).map(([k, t]) => html`<button type="button" class="b pousse" data-motif="${k}">${t}</button>`)}</div></div>
    <label class="champ">Commentaire (facultatif)<input name="commentaire" autocomplete="off"></label>
    <p data-valeur></p>${puces()}<p class="erreur" role="alert"></p><button class="b danger grand">Enregistrer la perte</button></form>`, (d, fermer) => {
    const maj = () => {
      const q = M.lireNombre($('[name=qte]', d).value) || 0;
      d.querySelectorAll('[data-lot]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lot === lot.id));
      d.querySelectorAll('[data-motif]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.motif === motif));
      $('[data-valeur]', d).textContent = lot.prixUnitaire == null ? 'Prix inconnu : la perte ne sera pas chiffrée.' : `Valeur ${lot.prixEstime ? 'estimée' : 'selon le bon'} : ${euros(q * lot.prixUnitaire)} HTVA`;
    };
    brancherCompteur(d, p.pas, maj); brancherPuces(d); maj();
    d.querySelectorAll('[data-lot]').forEach((b) => {
      b.onclick = () => { lot = lots.find((l) => l.id === b.dataset.lot); if (D.statut(lot) === 'perime') { motif = 'perime'; $('[name=qte]', d).value = champNb(lot.qte); } maj(); };
    });
    d.querySelectorAll('[data-motif]').forEach((b) => { b.onclick = () => { motif = b.dataset.motif; maj(); }; });
    soumettre(d, fermer, async (f) => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      choisirNom(nomActif());
      const q = exigerNombre(f.get('qte'), 'Quantité');
      await M.perdre({ lotId: lot.id, qte: q, motif, commentaire: f.get('commentaire'), par: nomActif() });
      dire(`Perte enregistrée : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
}

/** Entrée sans bon, ou relivraison d'un reliquat r. */
async function feuilleEntree(p, r = null) {
  const par = await exigerPersonne();
  if (!par) return null;
  const contenance = (r?.produitId === p.id && r.contenance) || p.contenance || (r ? null : 1);
  const colis = r ? r.uniteColis : p.nomColis, scan = infosScan() || {};
  dernierScan = null;
  return feuille(`${r ? 'Relivraison' : 'Entrée'} : ${p.nom}`, html`<form class="pile"><div class="grille">
    <label class="champ">Quantité<input name="qte" inputmode="decimal" value="${r ? champNb(r.qteManquante) : ''}" autofocus></label>
    ${r ? html`<p>${colis}</p>` : html`<label class="champ">Compté en<select name="en"><option value="u">${pluriel(2, lib(p.unite))}</option><option value="c" ${p.contenance > 1 ? 'selected' : ''}>${pluriel(2, colis)}</option></select></label>`}
    ${p.suivi || !r ? html`<label class="champ" data-taille>1 ${colis} = combien de ${pluriel(2, lib(p.unite))} ?<input name="contenance" inputmode="decimal" autocomplete="off" value="${champNb(contenance)}"></label>` : ''}</div>
    <p><b data-total></b></p>
    ${p.suivi ? html`<div class="grille">${choixType(scan.typeDate || p.typeDate)}${champDate({ date: scan.date })}</div><p class="aide">Date inconnue : laisser vide, elle sera rappelée à l'accueil.</p>` : ''}
    ${p.suivi ? choixPlace(D.defaut(p)) : ''}<div class="grille">${r ? '' : html`<label class="champ">Prix HTVA par ${lib(p.unite)}<small>vide = prix du catalogue</small><input name="prix" inputmode="decimal" placeholder="${champNb(p.prixRef == null ? null : M.arr(p.prixRef))}"></label>`}
      <label class="champ">N° de lot<input name="lot" autocomplete="off" value="${scan.lot}"></label><label class="champ">Température (°C)<input name="temp" autocomplete="off"></label></div>
    <p class="erreur" role="alert"></p><button class="b fort grand">Entrer en stock</button></form>`,
  (d, fermer) => {
    const val = (nom) => M.lireNombre($(`[name=${nom}]`, d)?.value) || 0, parColis = () => !!r || $('[name=en]', d).value === 'c';
    const maj = () => {
      $('[data-taille]', d)?.classList.toggle('cache', !parColis());
      $('[data-total]', d).textContent = p.suivi && parColis() && val('qte') > 0 && val('contenance') > 0 ? `${qte(val('qte'), colis)} de ${nf.format(val('contenance'))} = ${qte(M.arr(val('qte') * val('contenance')), p.unite)}` : '';
    };
    d.addEventListener('input', maj); maj();
    soumettre(d, fermer, async (f) => {
    const q = exigerNombre(f.get('qte'), 'Quantité'), enC = !r && f.get('en') === 'c';
    const taille = enC ? exigerNombre(f.get('contenance'), `Contenu d'un ${colis}`) : null;
    if (enC && !(taille > 0)) throw new Error(`Indiquer combien il y a de ${pluriel(2, lib(p.unite))} dans un ${colis}.`);
    const infos = {
      par, produitId: p.id, typeDate: f.get('typeDate') || p.typeDate, date: exigerDate(f.get('date')),
      emplacement: f.get('emplacement'), lotFournisseur: f.get('lot'), temperature: exigerNombre(f.get('temp'), 'Température', true),
    };
    if (r) await M.relivrerReliquat({ ...infos, id: r.id, qteColis: q, contenance: p.suivi ? exigerNombre(f.get('contenance'), 'Contenu du colis') : r.contenance });
    else await M.entrer({ ...infos, qte: enC ? q * taille : q, colisTaille: taille, prixUnitaire: exigerNombre(f.get('prix'), 'Prix', true) });
    dire(`${p.nom} : entrée enregistrée`);
    });
  });
}

const feuilleDate = (l) => feuille(`Date : ${D.parId.get(l.produitId).nom}`, html`<form class="pile">${choixType(l.typeDate)}${champDate(l)}<p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const typeDate = f.get('typeDate'), date = exigerDate(f.get('date'));
    if (typeDate !== 'aucune' && !date) throw new Error('Saisir une date.');
    await M.modifierLot(l.id, { typeDate, date: typeDate === 'aucune' ? null : date, verifieLe: null });
  }));

// ── Stock : consulter, filtrer, exporter ──
const PERIODES = { '': 'Toutes les dates', perime: 'Périmés', bientot: 'À consommer bientôt', 7: 'Sous 7 jours', 30: 'Sous 30 jours', acompleter: 'Date à compléter' };
const TRIS = { date: 'Péremption la plus proche', nom: 'Nom', restant: 'Plus petite quantité restante', part: 'Plus petit % restant' };

function lignesStock() {
  const v = vue.stock;
  const garde = (l) => {
    const p = D.parId.get(l.produitId);
    if (!p?.suivi || p.archive || !M.aRegimes(p, vue.regimes) || (!v.epuises && !(l.qte > 0))) return false;
    if (v.lieu === '@reserve' ? !M.enReserve(l) : v.lieu === '@machine' ? !M.enMachine(l) : v.lieu === '@cuisine' ? !M.enCuisine(l) : v.lieu && (!M.enReserve(l) || l.emplacement !== v.lieu)) return false;
    if (v.fournisseur && l.fournisseur !== v.fournisseur) return false;
    if (!v.periode) return true;
    if (l.typeDate === 'aucune') return false;
    if (v.periode === 'bientot') return D.statut(l) === 'bientot';
    if (v.periode === 'acompleter') return !l.date;
    if (!l.date) return false;
    const j = M.joursEntre(D.auj, l.date);
    return v.periode === 'perime' ? j < 0 : j <= +v.periode;
  };
  const lots = D.tousLots.filter(garde);
  const ligne = (l) => {
    const p = D.parId.get(l.produitId), venuDeReserve = !!l.lotOrigine;
    return { produit: p.nom, colis: M.enReserve(l) ? enColis([l], p) : '', lieu: D.ou(l), commande: l.qteCommandee ?? null, recu: venuDeReserve ? null : l.qteInitiale, restant: l.qte, unite: p.unite, typeDate: l.typeDate, date: l.date, lot: l, fournisseur: l.fournisseur || '', numero: l.lotFournisseur || '', entre: l.entreeLe };
  };
  let r;
  if (v.par === 'lot') r = lots.map(ligne);
  else {
    const parProduit = new Map();
    for (const l of lots) parProduit.set(l.produitId, [...(parProduit.get(l.produitId) || []), l]);
    r = [...parProduit].map(([id, ls]) => {
      const p = D.parId.get(id), origines = new Set(ls.map((l) => l.lotOrigine || l.id));
      const recus = D.tousLots.filter((l) => origines.has(l.id) && !l.lotOrigine);
      const somme = (f) => M.arr(recus.reduce((t, l) => t + (f(l) || 0), 0));
      const premier = M.trierFefo(ls.filter((l) => l.qte > 0))[0] || ls[0];
      return { produit: p.nom, colis: enColis(ls.filter(M.enReserve), p), lieu: [...new Set(ls.map(D.ou))].join(' + '), commande: recus.some((l) => l.qteCommandee != null) ? somme((l) => l.qteCommandee) : null, recu: somme((l) => l.qteInitiale), restant: M.totalQte(ls), unite: p.unite,
        typeDate: premier.typeDate, date: premier.date, lot: premier, fournisseur: [...new Set(ls.map((l) => l.fournisseur).filter(Boolean))].join(', '), numero: '', entre: premier.entreeLe };
    });
  }
  const part = (x) => (x.recu ? x.restant / x.recu : 1);
  const parNom = (a, b) => a.produit.localeCompare(b.produit, 'fr');
  const parDate = (a, b) => (a.date || (a.typeDate === 'aucune' ? '9999-2' : '9999-1')).localeCompare(b.date || (b.typeDate === 'aucune' ? '9999-2' : '9999-1'));
  return r.sort({ date: (a, b) => parDate(a, b) || parNom(a, b), nom: (a, b) => parNom(a, b) || parDate(a, b), restant: (a, b) => a.restant - b.restant || parNom(a, b), part: (a, b) => part(a) - part(b) || parNom(a, b) }[v.tri]);
}

function pageStock() {
  const v = vue.stock, r = lignesStock();
  const choix = (nom, titre, options) => html`<label class="champ">${titre}<select data-v="${nom}">${options.map(([k, t]) => html`<option value="${k}" ${String(k) === String(v[nom]) ? 'selected' : ''}>${t}</option>`)}</select></label>`;
  const fournisseurs = [...new Set(D.tousLots.map((l) => l.fournisseur).filter(Boolean))].sort();
  return html`${entete('Stock')}
    <div class="carte grille sansimpr" style="margin-bottom:14px">${choix('periode', 'Péremption', Object.entries(PERIODES).sort((a, b) => ['', 'perime', 'bientot', '7', '30', 'acompleter'].indexOf(a[0]) - ['', 'perime', 'bientot', '7', '30', 'acompleter'].indexOf(b[0])))}
      ${choix('lieu', 'Où', [['', 'Partout'], ['@reserve', 'Réserve et frigos'], ['@cuisine', 'En cuisine (dégelé, ouvert)'], ['@machine', 'Machine'], ...D.places.map((x) => [x.id, x.nom])])}
      ${fournisseurs.length ? choix('fournisseur', 'Fournisseur', [['', 'Tous'], ...fournisseurs.map((f) => [f, f])]) : ''}
      ${choix('tri', 'Trier par', Object.entries(TRIS))}${choix('par', 'Une ligne par', [['lot', 'Lot (chaque date)'], ['produit', 'Produit']])}
      <label class="coche"><input type="checkbox" data-v="epuises" ${v.epuises ? 'checked' : ''}>Voir aussi les lots épuisés</label></div>
    <div class="sansimpr">${filtreRegimes()}</div>
    <div class="rang sansimpr" style="margin-bottom:14px"><b class="pousse">${accord(r.length, 'ligne')}</b><button class="b fort" data-a="exporterStock">Exporter pour Excel</button><button class="b" data-a="imprimer">Imprimer ou PDF</button></div>
    ${r.length ? html`<div class="carte tableau"><table><thead><tr><th>Produit</th><th>Date limite</th><th class="n">Commandé</th><th class="n">Reçu</th><th class="n">Restant</th><th>Où</th><th class="sansimpr"></th></tr></thead><tbody>${r.map((x) => html`<tr>
      <td><b>${x.produit}</b>${x.fournisseur ? html`<br><span class="doux petit">${x.fournisseur}</span>` : ''}${tagsRegimes(D.parId.get(x.lot.produitId))}</td><td>${x.restant > 0 ? etiquetteDate(x.lot) : html`<span class="tag">Épuisé</span>`}</td>
      <td class="n">${x.commande == null ? '–' : nf.format(x.commande)}</td><td class="n">${x.recu == null ? '–' : nf.format(x.recu)}</td><td class="n"><b>${qte(x.restant, x.unite)}</b>${x.colis ? html`<br><span class="doux petit">${x.colis}</span>` : ''}</td><td>${x.lieu}</td><td class="sansimpr">${v.par === 'lot' ? html`<button class="b" data-a="corriger" data-id="${x.lot.id}">Corriger</button>` : ''}</td></tr>`)}</tbody></table></div>`
    : html`<p class="vide">Aucun stock ne correspond à ces filtres.</p>`}`;
}

// ── Machine à snacks ──
function pageMachine() {
  const produits = D.produits.filter((p) => D.lotsMachine(p.id).length).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return html`${entete('Machine à snacks')}
    <div class="rang" style="margin-bottom:16px"><a class="b fort" href="#/remplir">Remplir la machine</a>${produits.length ? html`<a class="b" href="#/releve">Faire le relevé</a>` : ''}
      <span class="doux">${D.releve ? `Dernier relevé le ${jourFr(M.dateLocale(new Date(D.releve.le)))} par ${D.releve.par} : ${accord(D.releve.vendus, 'vendu')}` : ''}</span></div>
    ${produits.length ? html`<div class="pile">${produits.map((p) => {
      const lots = D.lotsMachine(p.id);
      return html`<div class="carte"><div class="rang"><h2 class="pousse">${p.nom}</h2><b class="nb" style="font-size:1.3rem">${qte(M.totalQte(lots), p.unite)}</b><button class="b" data-a="remplir" data-id="${p.id}">Ajouter</button></div>
        ${lots.map((l) => html`<div class="item" style="margin-top:10px"><div class="pousse"><span class="nb">${qte(l.qte, p.unite)}</span> ${etiquetteDate(l)}</div><button class="b" data-a="retirerMachine" data-id="${l.id}">Remettre en réserve</button><button class="b" data-a="jeter" data-id="${l.id}">Perte</button></div>`)}</div>`;
    })}</div>` : html`<p class="vide">La machine est vide. « Remplir la machine » y met des produits de la réserve, avec leurs dates.</p>`}${dernieresSaisies('transfert', (m) => /machine|réserve/i.test(m.commentaire))}`;
}

// ── En cuisine ──
const PREPARER = {
  degeler: { etat: 'degele', titre: 'Dégeler', conseil: 'Au frigo, à 4 °C maximum. Jamais à température ambiante, sauf le pain.' },
  ouvrir: { etat: 'ouvert', titre: 'Ouvrir', conseil: "Suivre la durée indiquée sur l'emballage." },
};
function pageCuisine() {
  const lots = D.lots.filter(M.enCuisine).sort((a, b) => a.limite.localeCompare(b.limite));
  return html`${entete('En cuisine')}
    <div class="rang" style="margin-bottom:16px">${Object.entries(PREPARER).map(([k, x]) => html`<a class="b fort pousse" style="min-height:66px" href="#/${k}">${x.titre}</a>`)}<button class="b fort pousse" style="min-height:66px" data-a="garderReste">Garder un reste</button></div>
    ${blocRestes(D.restes)}
    ${lots.length ? html`<div class="pile">${lots.map((l) => {
      const p = D.parId.get(l.produitId);
      return html`<div class="carte rang"><div class="pousse"><h2>${p.nom}</h2><span class="nb">${qte(l.qte, p.unite)}</span> ${etiquetteDate(l)}</div>
        <button class="b fort" data-a="utilise" data-id="${l.id}">Utilisé</button><button class="b" data-a="jeter" data-id="${l.id}">Jeté</button></div>`;
    })}</div>` : D.restes.length ? '' : html`<p class="vide">Rien en cours. Choisir Dégeler, Ouvrir ou Garder un reste.</p>`}
    ${dernieresSaisies('transfert', (m) => Object.values(M.ETATS).includes(m.commentaire))}`;
}

function feuillePreparer(p, action, lot = null) {
  const { etat, titre, conseil } = PREPARER[action];
  const lots = lot ? [lot] : D.lotsDe(p.id), dispo = M.totalQte(lots.filter((l) => !M.estPerime(l, D.auj)));
  if (!dispo) throw new Error(`${p.nom} : rien d'utilisable en stock.`);
  const fixe = etat === 'degele' ? p.joursDegele || M.JOURS_DEGELE : etat === 'rechauffe' ? 1 : null;
  return feuille(`${titre} : ${p.nom}`, html`<form class="pile"><p>${lot ? 'Dégelé' : 'En stock'} : <b>${qte(dispo, p.unite)}</b></p>
    ${compteurQte(lot ? lot.qte : Math.min(p.pas, dispo), p.unite)}
    ${lot ? '' : html`<div class="rang">${raccourcis(p, M.ETATS[etat]).map((q) => html`<button type="button" class="b" data-q="${q}">${nf.format(q)}</button>`)}</div>`}
    ${fixe ? '' : html`<label class="champ">À utiliser dans combien de jours ?<input name="jours" inputmode="decimal" autocomplete="off" value="${champNb(p.joursOuvert)}"></label>`}
    <div class="bandeau info" style="margin:0"><span><span data-recap></span><br>${conseil}</span></div>
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand" data-ok>${titre}</button></form>`, (d, fermer) => {
    const jours = () => fixe || M.lireNombre($('[name=jours]', d).value);
    const maj = () => {
      const q = M.lireNombre($('[name=qte]', d).value) || 0, a = M.allouer(lots, q, { auj: D.auj });
      const ou = a.prises.map((x) => `${qte(x.qte, p.unite)} ${x.lot.limite ? 'dégelé' : `${x.lot.date ? `daté du ${jourFr(x.lot.date)}` : 'sans date connue'} (${D.ou(x.lot)})`}`).join(', puis ');
      const limites = jours() > 0 ? a.prises.map((x) => +M.limiteCuisine(etat, jours(), x.lot)) : [];
      $('[data-recap]', d).textContent = a.manque ? `Il n'y a que ${qte(dispo, p.unite)}.` : [ou && `Prendre ${ou}.`, limites.length && `À utiliser avant le ${moment(new Date(Math.min(...limites)).toISOString())}.`].filter(Boolean).join(' ');
      $('[data-ok]', d).disabled = !(q > 0) || a.manque > 0;
    };
    brancherCompteur(d, p.pas, maj); brancherPuces(d); maj();
    d.querySelectorAll('[data-q]').forEach((b) => { b.onclick = () => { $('[name=qte]', d).value = champNb(+b.dataset.q); maj(); }; });
    if (!fixe) $('[name=jours]', d).oninput = maj;
    soumettre(d, fermer, async (f) => {
      const q = exigerNombre(f.get('qte'), 'Quantité'), j = jours();
      if (!(j > 0)) throw new Error("Indiquer dans combien de jours l'utiliser.");
      choisirNom(nomActif());
      await M.preparer({ produitId: p.id, qte: q, etat, jours: j, par: parLeger(), lotId: lot?.id });
      dire(`${M.ETATS[etat]} : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
}

const feuilleUtilise = (l) => {
  const p = D.parId.get(l.produitId);
  return feuille(`Utilisé : ${p.nom}`, html`<form class="pile"><p>En cuisine : <b>${qte(l.qte, p.unite)}</b> ${etiquetteDate(l)}</p>${compteurQte(l.qte, p.unite)}${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Utilisé</button></form>`, (d, fermer) => {
    brancherCompteur(d, p.pas, () => {}); brancherPuces(d);
    soumettre(d, fermer, async (f) => {
      const q = exigerNombre(f.get('qte'), 'Quantité');
      choisirNom(nomActif());
      await M.utiliser({ lotId: l.id, qte: q, par: parLeger() });
      dire(`Utilisé : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
};

const pageReleve = () => html`${entete('Relevé de la machine', html`<a class="b" href="#/machine">Retour</a>`)}
  <p style="margin-bottom:14px">Indiquer ce qui <b>reste</b> dans la machine. La différence est comptée comme vendue. Un produit laissé vide n'est pas modifié.</p>
  <div class="carte">${D.produits.filter((p) => D.lotsMachine(p.id).length).map((p) => html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="doux">Mis dans la machine : ${qte(M.totalQte(D.lotsMachine(p.id)), p.unite)}</span></div>
    <input style="width:120px;text-align:center;font-weight:700" data-reste="${p.id}" inputmode="numeric" autocomplete="off" aria-label="Reste, ${p.nom}"></div>`)}</div>
  <div class="pied"><button class="b fort grand" data-a="validerReleve">Valider le relevé</button></div>`;

function feuilleRemplir(p) {
  const lots = D.lotsDe(p.id), dispo = M.totalQte(lots.filter((l) => !M.estPerime(l, D.auj)));
  if (!dispo) throw new Error(`${p.nom} : rien d'utilisable en réserve.`);
  return feuille(`Vers la machine : ${p.nom}`, html`<form class="pile"><p>En réserve : <b>${qte(dispo, p.unite)}</b> · Déjà dans la machine : <b>${qte(M.totalQte(D.lotsMachine(p.id)), p.unite)}</b></p>
    <div class="bandeau info" style="margin:0" data-recap></div>${compteurQte(1, p.unite)}${puces()}<p class="erreur" role="alert"></p><button class="b fort grand" data-ok>Mettre dans la machine</button></form>`, (d, fermer) => {
    const maj = () => {
      const q = M.lireNombre($('[name=qte]', d).value) || 0, a = M.allouer(lots, q, { auj: D.auj });
      $('[data-recap]', d).textContent = a.manque ? `Il n'y a que ${qte(dispo, p.unite)} en réserve.` : a.prises.length ? `Prendre ${a.prises.map((x) => `${qte(x.qte, p.unite)} ${x.lot.date ? `daté du ${jourFr(x.lot.date)}` : 'sans date connue'} (${D.ou(x.lot)})`).join(', puis ')}. Placer les plus anciens devant.` : 'Choisir une quantité.';
      $('[data-ok]', d).disabled = !(q > 0) || a.manque > 0;
    };
    brancherCompteur(d, 1, maj); brancherPuces(d); maj();
    soumettre(d, fermer, async (f) => {
      const q = exigerNombre(f.get('qte'), 'Quantité');
      choisirNom(nomActif());
      await M.remplirMachine({ produitId: p.id, qte: q, par: parLeger() });
      dire(`Dans la machine : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
}

// ── Inventaire : on choisit un endroit, puis on touche chaque produit ──
function pageInventaire() {
  const ligne = (x) => {
    const faits = Object.keys(D.comptages[x.id] || {}).length, der = D.inventaires[x.id], n = new Set(D.lots.filter((l) => M.enReserve(l) && l.emplacement === x.id).map((l) => l.produitId)).size;
    return html`<div class="carte rang"><div class="pousse"><h2>${x.nom}</h2>${accord(n, 'produit')} en stock · ${faits ? html`<span class="tag bientot">Comptage en cours : ${accord(faits, 'produit')}</span>` : der ? `compté le ${jourFr(M.dateLocale(new Date(der.le)))} par ${der.par}` : 'jamais compté'}</div>
      <a class="b ${faits ? 'fort' : ''}" href="#/zone/${x.id}">${faits ? 'Continuer' : 'Compter'}</a></div>`;
  };
  return html`${entete('Inventaire', html`<a class="b" href="#/catalogue">Catalogue</a>`)}
    <p style="margin-bottom:14px">Choisir un endroit, puis toucher chaque produit présent. Chaque comptage est enregistré tout de suite. Ce qui est dégelé ou ouvert, et les restes, se suivent dans « En cuisine ».</p>
    <div class="pile">${D.places.map(ligne)}</div>`;
}

function pageZone(id) {
  const place = D.place(id);
  if (!place) return html`${entete('Emplacement introuvable')}<a class="b" href="#/inventaire">Retour</a>`;
  const ici = (p) => D.lotsDe(p.id).filter((l) => l.emplacement === id);
  const faits = D.comptages[id] || {};
  const liste = D.actifs.filter((p) => p.zone === place.famille || ici(p).length || faits[p.id])
    .sort((a, b) => !!faits[a.id] - !!faits[b.id] || (ici(b).length > 0) - (ici(a).length > 0) || a.nom.localeCompare(b.nom, 'fr'));
  return html`${entete(place.nom, html`<a class="b" href="#/inventaire">Retour</a>`)}
    <div class="rang" style="margin-bottom:12px"><input class="pousse" style="width:auto" type="search" data-chercher placeholder="Rechercher un produit" aria-label="Rechercher un produit">${scanPossible ? html`<button class="b" data-a="scanCompter" data-id="${id}">Scanner</button>` : ''}<button class="b" data-a="compterAutre" data-id="${id}">+ Autre produit</button></div>
    <div class="pile" style="gap:8px">${liste.map((p) => {
      const lots = ici(p);
      return html`<button class="b compter" data-a="compter" data-id="${p.id}" data-s="${id}" data-nom="${M.normaliser(p.nom)}"><span class="pousse"><b>${p.nom}</b><br><span class="doux petit">${lots.length ? `${qteColis(lots, p)}${lots.length > 1 ? `, ${lots.length} dates` : ''}` : 'Rien ici'}</span></span>${faits[p.id] ? html`<span class="tag fait">Compté</span>` : ''}</button>`;
    })}</div>
    <div class="pied"><button class="b fort grand" data-a="finirZone" data-id="${id}">J'ai fini : ${place.nom}</button></div>`;
}

/** Comptage d'un produit à un endroit : une ligne par date, en colis entiers et à l'unité. */
function feuilleCompter(p, placeId) {
  const lots = D.lotsDe(p.id).filter((l) => l.emplacement === placeId);
  const colis = p.contenance > 1 || p.unite === 'pce', un = pluriel(2, lib(p.unite)), scan = infosScan();
  dernierScan = null;
  const vu = M.signe(D.comptes[`${placeId}|${p.id}`]);
  const rang = (l, neuf = null) => {
    const taille = M.tailleColis(l, p), n = l && taille ? Math.floor(l.qte / taille) : 0;
    return html`<div class="carte rangcompte" data-rang data-lot="${l?.id || ''}" data-connu="${l?.qte ?? ''}"><div class="grille">
      ${colis ? html`<label class="champ">${pluriel(2, p.contenance > 1 ? p.nomColis : 'paquet')} entiers<input name="n" inputmode="decimal" autocomplete="off" value="${n || ''}"></label>
        <label class="champ">de combien ?<input name="t" inputmode="decimal" autocomplete="off" value="${champNb(taille)}"></label>` : ''}
      <label class="champ">${colis ? html`+ ${un}` : `Combien de ${un} ?`}<input name="d" inputmode="decimal" autocomplete="off" value="${l ? champNb(M.arr(l.qte - n * (taille || 0))) : ''}"></label>
      ${p.typeDate === 'aucune' ? '' : html`<label class="champ" data-bloc-date>${l && l.typeDate !== 'aucune' ? l.typeDate : p.typeDate}${saisieDate(html`name="date"`, l ? l.date : neuf?.date)}<span class="aide" data-lu></span></label>`}</div>
      ${p.typeDate === 'aucune' ? '' : html`<label class="coche"><input type="checkbox" name="sans" ${l?.typeDate === 'aucune' ? 'checked' : ''}>Pas de date nécessaire</label>`}
      <p><b data-total></b>${l ? html` <span class="doux">· connu : ${qte(l.qte, p.unite)}</span>` : ''}</p></div>`;
  };
  return feuille(p.nom, html`<form class="pile"><p>${D.place(placeId).nom}. Un paquet entamé se compte à l'unité${p.unite === 'pce' ? '' : ` ou en décimales (0,5 ${lib(p.unite)})`}.</p>
    <div class="pile" data-rangs>${lots.map((l) => rang(l))}${!lots.length || (scan?.date && !lots.some((l) => l.date === scan.date)) ? rang(null, scan) : ''}</div>
    ${p.typeDate === 'aucune' ? '' : html`<div><button type="button" class="b" data-plus>+ Une autre date</button></div>`}
    ${p.zone === 'Entretien' ? '' : html`<div class="rang">${tagsRegimes(p, true)}<button type="button" class="b" data-regimes>Régimes (facultatif)</button></div>`}
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`, (d, fermer) => {
    if ($('[data-regimes]', d)) $('[data-regimes]', d).onclick = () => redemanderPersonne(() => feuilleRegimes(D.parId.get(p.id))).then(charger);
    const val = (r, nom) => {
      const i = $(`[name=${nom}]`, r);
      return i ? exigerNombre(i.value, 'Quantité', true) || 0 : 0;
    };
    const total = (r) => M.arr(val(r, 'n') * val(r, 't') + val(r, 'd'));
    const maj = () => d.querySelectorAll('[data-rang]').forEach((r) => {
      let t = '';
      try { t = `= ${qte(total(r), p.unite)}`; } catch { t = 'Nombre non valide'; }
      $('[data-total]', r).textContent = t;
      if ($('[name=sans]', r)) $('[data-bloc-date]', r).classList.toggle('cache', $('[name=sans]', r).checked);
    });
    d.addEventListener('input', maj); brancherPuces(d); maj();
    const plus = $('[data-plus]', d);
    if (plus) plus.onclick = () => { $('[data-rangs]', d).insertAdjacentHTML('beforeend', rang().t); maj(); $('[data-rang]:last-child input', d).focus(); };
    soumettre(d, fermer, async () => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      const lignes = [], nouveaux = [];
      for (const r of d.querySelectorAll('[data-rang]')) {
        if (val(r, 'n') > 0 && !(val(r, 't') > 0)) throw new Error('Indiquer combien il y en a par paquet.');
        const q = total(r), colisTaille = val(r, 't') > 1 ? val(r, 't') : null, sans = p.typeDate === 'aucune' || $('[name=sans]', r).checked;
        const connu = lots.find((l) => l.id === r.dataset.lot), date = sans ? null : exigerDate($('[name=date]', r).value);
        const typeDate = sans ? 'aucune' : connu && connu.typeDate !== 'aucune' ? connu.typeDate : p.typeDate;
        if (q < 0) throw new Error('Une quantité ne peut pas être négative.');
        if (r.dataset.lot) lignes.push({ lotId: r.dataset.lot, compte: q, theorique: +r.dataset.connu, date, typeDate, colisTaille });
        else nouveaux.push({ qte: q, date, typeDate, colisTaille });
      }
      choisirNom(nomActif());
      const compte = { produitId: p.id, emplacement: placeId, lignes, nouveaux, par: nomActif(), vu };
      // Dernières saisies des autres d'abord, sans faire attendre plus d'une seconde et demie.
      await Promise.race([S.synchroniser(), new Promise((ok) => setTimeout(ok, 1500))]);
      try { await M.compterProduit(compte); }
      catch (e) {
        if (e.code !== 'compte') throw e;
        const mien = M.arr([...lignes.map((l) => l.compte), ...nouveaux.map((n) => n.qte)].reduce((t, q) => t + q, 0)), a = e.avant;
        const choix = await feuille(`${p.nom} : déjà compté`, html`<p><b>${a.par}</b> vient de compter ce produit au même endroit, à ${heure(a.le)}.</p><p>${a.total === mien ? 'Le total est le même, mais pas les dates.' : 'Vos chiffres sont différents. En cas de doute, recompter ensemble.'}</p>
          <button class="b grand" data-r="sien">Garder ${qte(a.total, p.unite)} (${a.par})</button><button class="b grand" data-r="mien">Garder ${qte(mien, p.unite)} (${nomActif() || 'moi'})</button>`, (z, fin) => z.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => fin(b.dataset.r); }));
        if (!choix) throw new Error(`${a.par} vient de compter ce produit. Rien n'est encore enregistré.`);
        if (choix === 'sien') { dire(`${p.nom} : comptage de ${a.par} gardé`); return true; }
        await M.compterProduit({ ...compte, remplacer: true });
      }
      dire(`${p.nom} : compté`);
    });
  });
}

/** Une seule fenêtre pour corriger une erreur sur un lot. */
function feuilleCorriger(l) {
  const p = D.parId.get(l.produitId), machine = !M.enReserve(l);
  return feuille(`Corriger : ${p.nom}`, html`<form class="pile"><p>${D.ou(l)} · en stock : <b>${machine ? qte(l.qte, p.unite) : qteColis([l], p)}</b></p>${compteurQte(l.qte, p.unite)}
    ${l.limite ? html`<div>${etiquetteDate(l)}</div>` : ''}<div class="grille">${l.limite ? '' : html`${choixType(l.typeDate)}${champDate(l)}`}${machine ? '' : choixPlace(l.emplacement)}${!machine && M.tailleColis(l, p) ? html`<label class="champ">1 ${p.nomColis} = combien de ${pluriel(2, lib(p.unite))} ?<input name="taille" inputmode="decimal" autocomplete="off" value="${champNb(M.tailleColis(l, p))}"></label>` : ''}</div>
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer la correction</button>
    <div class="rang">${machine || !(l.qte > 0) ? '' : html`<button type="button" class="b pousse" data-suite="deplacer">Déplacer une partie</button>`}${l.qte > 0 ? html`<button type="button" class="b pousse" data-suite="jeter">Sortir en perte</button>` : ''}</div></form>`, (d, fermer) => {
    brancherCompteur(d, p.pas, () => {}); brancherPuces(d);
    d.querySelectorAll('[data-suite]').forEach((b) => { b.onclick = () => fermer(b.dataset.suite); });
    soumettre(d, fermer, async (f) => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      const typeDate = l.limite ? l.typeDate : f.get('typeDate'), date = l.limite ? l.date : typeDate === 'aucune' ? null : exigerDate(f.get('date'));
      choisirNom(nomActif());
      await M.corrigerLot({ lotId: l.id, qte: exigerNombre(f.get('qte'), 'Quantité'), theorique: l.qte, typeDate, date, ...(machine ? {} : { emplacement: f.get('emplacement') }), ...(f.has('taille') ? { colisTaille: exigerNombre(f.get('taille'), 'Contenu du colis', true) || null } : {}), par: nomActif() });
      dire(`${p.nom} : corrigé`);
    });
  });
}

const feuilleDeplacer = (l) => {
  const p = D.parId.get(l.produitId);
  return feuille(`Déplacer : ${p.nom}`, html`<form class="pile"><p>Depuis : <b>${D.ou(l)}</b></p>${compteurQte(l.qte, p.unite)}${choixPlace(D.places.find((x) => x.id !== l.emplacement)?.id)}
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Déplacer</button></form>`, (d, fermer) => {
    brancherCompteur(d, p.pas, () => {}); brancherPuces(d);
    soumettre(d, fermer, async (f) => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      if (f.get('emplacement') === l.emplacement) throw new Error('Choisir un autre endroit.');
      choisirNom(nomActif());
      await M.deplacerLot({ lotId: l.id, qte: exigerNombre(f.get('qte'), 'Quantité'), emplacement: f.get('emplacement'), par: nomActif() });
      dire(`${p.nom} : déplacé`);
    });
  });
};

// ── Restes de plats ──
function blocRestes(liste, accueil = false) {
  if (!liste.length) return '';
  const maintenant = new Date().toISOString();
  return html`<section><h2>Restes ${accueil ? 'à servir' : 'de plats'} (${liste.length})</h2><div class="carte">${liste.map((r) => html`<div class="item"><div class="pousse"><b>${r.nom}</b>${r.quantite ? ` · ${r.quantite}` : ''}<br><span class="tag ${r.limite < maintenant ? 'perime' : 'bientot'}">${r.limite < maintenant ? 'À jeter : limite dépassée le' : "Jusqu'au"} ${moment(r.limite)}</span> <span class="doux petit">gardé par ${r.par}</span></div>
    <div class="rang">${r.limite < maintenant ? '' : html`<button class="b fort" data-a="resteServi" data-id="${r.id}">Servi</button>`}<button class="b" data-a="resteJete" data-id="${r.id}">Jeté</button></div></div>`)}</div></section>`;
}

const REGLES_RESTE = {
  chaud: ["resté en cuisine, pas servi à table ni sur un buffet froid", "cuit ici aujourd'hui, et jamais réchauffé avant", 'resté bien chaud (60 °C), moins de 2 heures en service', 'refroidi en moins de 2 heures, en petites portions'],
  froid: ['resté en cuisine, pas servi à table ni sur un buffet froid', 'resté au frigo, recouvert'],
};
async function feuilleReste() {
  const connus = [...new Set(D.tousRestes.map((r) => r.nom))].sort((a, b) => a.localeCompare(b, 'fr'));
  let type = 'chaud';
  const r = await feuille('Garder un reste', html`<form class="pile"><label class="champ">Quel plat ?<input name="nom" list="plats" autocomplete="off" required><datalist id="plats">${connus.map((n) => html`<option value="${n}"></option>`)}</datalist></label>
    <label class="champ">Combien ? <small>ex. 6 portions, 1 bac</small><input name="quantite" autocomplete="off"></label>
    <div class="rang">${[['chaud', 'Plat chaud'], ['froid', 'Plat froid']].map(([k, t]) => html`<button type="button" class="b pousse" data-type="${k}">${t}</button>`)}</div>
    <div class="bandeau info" style="margin:0"><div data-regles></div></div>
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Oui, tout est respecté : garder</button><button type="button" class="b" data-non>Non : à jeter</button></form>`, (d, fermer) => {
    const maj = () => {
      d.querySelectorAll('[data-type]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.type === type));
      $('[data-regles]', d).innerHTML = html`<b>À garder seulement si le plat est :</b><ul style="margin:6px 0 8px 18px">${REGLES_RESTE[type].map((x) => html`<li>${x}</li>`)}</ul>À servir avant le <b>${moment(M.limiteReste(type).toISOString())}</b>.`;
    };
    brancherPuces(d); maj();
    d.querySelectorAll('[data-type]').forEach((b) => { b.onclick = () => { type = b.dataset.type; maj(); }; });
    $('[data-non]', d).onclick = () => { dire('À jeter : rien à encoder.'); fermer(); };
    soumettre(d, fermer, async (f) => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      choisirNom(nomActif());
      return M.garderReste({ nom: f.get('nom'), quantite: f.get('quantite'), type, par: nomActif() });
    });
  });
  if (r?.limite) await feuille('Écrire sur la boîte', html`<div class="etiquette"><b>${r.nom}</b><span>Fait le ${jourFr(M.dateLocale(new Date(r.le)))}</span><span>Jusqu'au <b>${moment(r.limite)}</b></span></div><p>${r.type === 'chaud' ? 'Au frigo une fois refroidi, couvert. À réchauffer une seule fois, à 60 °C minimum.' : 'Au frigo, couvert.'}</p><button class="b fort grand" data-ok>C'est fait</button>`, (d, fermer) => { $('[data-ok]', d).onclick = () => fermer(true); });
}

// ── Températures ──
/** Accepte « -18 », « −18 », « 4,5 ». */
const lireTemp = (t) => M.lireNombre(String(t ?? '').trim().replace(/[−–]/g, '-').replace(/\s*°?\s*c?$/i, ''));
const ACTIONS_TEMP = ['Porte ouverte ou dégivrage : recontrôler dans 1 heure', 'Produits déplacés dans un autre appareil', 'Produits jetés', 'Responsable prévenu'];
/** Case vide = pas de relevé ; sur un nouvel emplacement, selon le type. « 18 » pour un surgélateur = −18. */
const maxPlace = (texte, famille, nouveau, nom) => {
  if (!String(texte).trim()) return nouveau ? {} : { temp: false, max: null };
  const n = lireTemp(texte);
  if (n === null || Math.abs(n) > 40) throw new Error(`${nom} : température maximum non valide.`);
  return { temp: true, max: famille === 'Congélateur' && n > 0 ? -n : n };
};
const degres = (t) => `${nf.format(t).replace('-', '−')} °C`;
function pageTemperatures() {
  const mois = [...new Set([D.auj.slice(0, 7), ...D.temps.map((t) => t.cle.slice(5))])].sort().reverse(), m = vue.moisTemps || mois[0];
  const duJour = (x) => D.temps.findLast((t) => t.lieu === x.id && M.dateLocale(new Date(t.le)) === D.auj);
  const releves = D.temps.filter((t) => t.cle === `temp-${m}`), jours = [...new Set(releves.map((t) => M.dateLocale(new Date(t.le))))].sort().reverse();
  const colonnes = [...new Map([...D.frigos.map((x) => [x.id, x.nom]), ...releves.filter((t) => !D.frigos.some((x) => x.id === t.lieu)).map((t) => [t.lieu, t.nom])])];
  return html`${entete('Températures', html`${D.etudiant ? '' : html`<a class="b sansimpr" href="#/plus">Retour</a>`}`)}
    ${D.frigos.length ? html`<form class="carte sansimpr" data-form="temperatures"><p style="margin-bottom:8px">Lire chaque appareil et noter la température. Laisser vide si ce n'est pas fait.</p>
      ${D.frigos.map((x) => { const t = duJour(x), froid = M.maxTemp(x) < 0; return html`<div class="item"><div class="pousse"><b>${x.nom}</b><br><span class="doux petit">Maximum ${degres(M.maxTemp(x))}</span> ${t ? html`<span class="tag ${{ ok: 'fait', orange: 'bientot', rouge: 'perime' }[t.etat]}">${degres(t.t)} à ${heure(t.le)}</span>` : html`<span class="tag">Pas encore relevé</span>`}</div>
        <div class="thermo">${froid ? html`<button type="button" class="b" data-signe="-" aria-label="Changer le signe, ${x.nom}">−</button>` : ''}<input name="t-${x.id}" inputmode="decimal" autocomplete="off" aria-label="Température, ${x.nom}"><span>°C</span></div></div>`; })}
      <button class="b fort grand" style="margin-top:12px">Enregistrer</button></form>` : html`<p class="vide">Aucun appareil à relever. Les choisir dans Réglages.</p>`}
    ${D.etudiant ? '' : html`<section><h2>Registre ${new Date(m + '-15').toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' })}</h2>
      <div class="rang sansimpr" style="margin-bottom:10px">${mois.map((x) => html`<button class="b" data-a="moisTemps" data-id="${x}" aria-pressed="${x === m}">${x.slice(5)}/${x.slice(0, 4)}</button>`)}<button class="b" data-a="exporterTemps">Exporter pour Excel</button><button class="b" data-a="imprimer">Imprimer ou PDF</button></div>
      ${jours.length ? html`<div class="carte tableau"><table><thead><tr><th>Jour</th>${colonnes.map(([, nom]) => html`<th>${nom}</th>`)}<th>Par</th></tr></thead><tbody>${jours.map((j) => { const du = releves.filter((t) => M.dateLocale(new Date(t.le)) === j); return html`<tr><td>${jourFr(j).slice(0, 5)}</td>${colonnes.map(([id]) => html`<td class="nb">${du.filter((t) => t.lieu === id).map((t) => html`<span class="${t.etat === 'ok' ? '' : 'tag perime'}">${degres(t.t)}</span>${t.action ? html`<br><span class="petit">${t.action}${t.note ? ` : ${t.note}` : ''}</span>` : ''} `)}</td>`)}<td>${[...new Set(du.map((t) => t.par))].join(', ')}</td></tr>`; })}</tbody></table></div>` : html`<p class="vide">Aucun relevé ce mois-ci.</p>`}
      <p class="aide">Guide Horeca G-023 : un relevé par jour, à garder 6 mois après la date limite des produits.</p></section>`}`;
}
/** Hors limite : on ne peut pas enregistrer sans dire ce qui a été fait. */
async function noterTemps(f) {
  const releves = [];
  for (const x of D.frigos) {
    const brut = String(f.get(`t-${x.id}`) ?? '').trim();
    if (!brut) continue;
    const signe = $(`[name="t-${x.id}"]`).parentElement.querySelector('[data-signe]')?.dataset.signe, n = lireTemp(brut);
    if (n === null || Math.abs(n) > 60) throw new Error(`${x.nom} : température non valide.`);
    const t = signe === '-' && n > 0 ? -n : n;
    releves.push({ lieu: x.id, nom: x.nom, t, max: M.maxTemp(x), etat: M.etatTemp(x, t) });
  }
  if (!releves.length) throw new Error('Noter au moins une température.');
  if (!(await redemanderPersonne(exigerPersonne))) return false;
  for (const r of releves.filter((x) => x.etat !== 'ok')) {
    const rep = await feuille(`${r.nom} : ${degres(r.t)}`, html`<form class="pile"><div class="bandeau rouge" style="margin:0">Trop chaud : maximum ${degres(r.max)}.${r.etat === 'rouge' ? ' Ne plus utiliser ces produits avant l\'avis du responsable.' : ''}</div>
      <b>Qu'as-tu fait ?</b><div class="pile" style="gap:8px">${ACTIONS_TEMP.map((a) => html`<button type="button" class="b" data-action="${a}">${a}</button>`)}</div><label class="champ">Précision (facultatif)<input name="note" autocomplete="off"></label><p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`, (d, fermer) => {
      let action = null;
      d.querySelectorAll('[data-action]').forEach((b) => { b.onclick = () => { action = b.dataset.action; d.querySelectorAll('[data-action]').forEach((y) => y.setAttribute('aria-pressed', y === b)); }; });
      soumettre(d, fermer, async (g) => { if (!action) throw new Error('Choisir une réponse.'); return { action, note: g.get('note').trim() }; });
    });
    if (!rep) return false;
    Object.assign(r, rep);
  }
  await M.releverTemperatures(releves, nomActif());
  dire(releves.some((x) => x.etat !== 'ok') ? 'Enregistré. Prévenir le responsable.' : 'Températures enregistrées');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-signe]');
  if (b) { b.dataset.signe = b.dataset.signe === '-' ? '+' : '-'; b.textContent = b.dataset.signe === '-' ? '−' : '+'; }
});

// ── Régimes ──
const tagsRegimes = (p, tout = false) => {
  const t = Object.entries(M.REGIMES).map(([k, nom]) => [M.regime(p, k), nom]).filter(([v]) => v === 'oui' || (tout && v));
  return t.length ? html`<div class="regimes">${t.map(([v, nom]) => html`<span class="tag ${v === 'oui' ? 'fait' : ''}">${v === 'oui' ? nom : `${nom} : ${v === 'non' ? 'non' : 'à confirmer'}`}</span>`)}</div>` : '';
};
const filtreRegimes = () => html`<details class="filtreregimes" ${vue.regimes.length ? 'open' : ''}><summary>Régimes${vue.regimes.length ? ` (${vue.regimes.length})` : ''}</summary><div class="rang">${Object.entries(M.REGIMES).map(([k, t]) => html`<button class="b" data-a="filtreRegime" data-id="${k}" aria-pressed="${vue.regimes.includes(k)}">${t}</button>`)}</div>
  ${vue.regimes.length ? html`<div class="bandeau" style="margin:10px 0 0"><span>Seulement les produits confirmés, emballage en main. <b>En cas d'allergie, relire l'emballage du jour.</b></span></div>` : ''}</details>`;
function feuilleRegimes(p) {
  const rep = Object.fromEntries(Object.keys(M.REGIMES).map((k) => [k, p.regimes?.[k]?.v || null]));
  const fournisseurs = [...new Set(p.refs.map((r) => r.fournisseur))];
  return feuille(`Régimes : ${p.nom}`, html`<form class="pile"><p><b>Répondre avec l'emballage en main</b>, jamais d'après le nom. « Peut contenir des traces » = <b>Non</b>. Vegan et halal : seulement si c'est écrit.</p>
    ${fournisseurs.length > 1 ? html`<div><b>Cet emballage vient de</b><div class="rang" style="margin-top:6px">${fournisseurs.map((f) => html`<label class="coche"><input type="checkbox" name="fournisseur" value="${f}">${f}</label>`)}</div></div>` : ''}
    ${Object.entries(M.REGIMES).map(([k, t]) => html`<div class="item" data-k="${k}"><b class="pousse">${t}${M.regime(p, k) === 'aconfirmer' ? html` <span class="tag">à confirmer</span>` : ''}</b><div class="rang">${[['oui', 'Oui'], ['non', 'Non'], ['', '?']].map(([v, n]) => html`<button type="button" class="b" data-v2="${v}" aria-label="${t} : ${n}">${n}</button>`)}</div></div>`)}
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`, (d, fermer) => {
    const touches = new Set();
    const maj = () => d.querySelectorAll('[data-k]').forEach((z) => z.querySelectorAll('[data-v2]').forEach((b) => b.setAttribute('aria-pressed', (rep[z.dataset.k] || '') === b.dataset.v2)));
    brancherPuces(d); maj();
    d.querySelectorAll('[data-v2]').forEach((b) => { b.onclick = () => { const k = b.closest('[data-k]').dataset.k; rep[k] = b.dataset.v2 || null; touches.add(k); maj(); }; });
    soumettre(d, fermer, async (f) => {
      if (!touches.size) throw new Error('Choisir au moins une réponse.');
      if (!nomActif()) throw new Error('Choisir un prénom.');
      choisirNom(nomActif());
      await M.enregistrerRegimes(p.id, Object.fromEntries([...touches].map((k) => [k, rep[k]])), f.getAll('fournisseur'), nomActif());
      dire(`${p.nom} : régimes enregistrés`);
    });
  });
}

// ── À utiliser d'abord ──
function pageDabord() {
  const fin = M.dateLocale(new Date(Date.now() + vue.jours * 864e5));
  const lots = M.trierFefo(D.lots.filter((l) => { const p = D.parId.get(l.produitId); return p?.suivi && !p.archive && !M.enMachine(l) && l.typeDate !== 'aucune' && l.date && l.date <= fin && !M.estPerime(l, D.auj) && D.statut(l) !== 'perime' && M.aRegimes(p, vue.regimes); }));
  const restes = vue.regimes.length ? [] : D.restes.filter((r) => r.limite > new Date().toISOString());
  return html`${entete("À utiliser d'abord", html`<a class="b" href="#/plus">Retour</a>`)}
    <p style="margin-bottom:12px">Pour choisir le menu : ce qui périme bientôt, le plus urgent en haut.</p>
    <div class="rang" style="margin-bottom:12px"><input class="pousse" style="width:auto" type="search" data-chercher placeholder="Rechercher : fromage, quiche…" aria-label="Rechercher un produit">${[3, 7, 14, 30].map((j) => html`<button class="b" data-a="joursDabord" data-id="${j}" aria-pressed="${vue.jours === j}">${j} jours</button>`)}</div>
    ${filtreRegimes()}${blocRestes(restes, true)}
    ${lots.length ? html`<div class="carte">${lots.map((l) => { const p = D.parId.get(l.produitId), j = M.joursEntre(D.auj, l.date); return html`<div class="item" data-nom="${M.normaliser(`${p.nom} ${p.zone}`)}"><div class="pousse"><b>${p.nom}</b> <span class="doux">${j === 0 ? "aujourd'hui" : j === 1 ? 'demain' : `dans ${j} jours`}</span><br><span class="nb">${qteColis([l], p)}</span> · ${D.ou(l)}${tagsRegimes(p)}</div>${etiquetteDate(l)}
      ${M.enCuisine(l) ? html`<button class="b fort" data-a="utilise" data-id="${l.id}">Utilisé</button>` : html`<button class="b" data-a="sortir" data-id="${p.id}">Sortir</button>`}</div>`; })}</div>` : html`<p class="vide">Rien ne périme dans les ${vue.jours} jours.</p>`}`;
}

// ── À commander ──
/** Produits signalés, sous leur minimum, ou épuisés depuis peu. */
function lignesCommande() {
  const r = [];
  for (const p of D.produits.filter((x) => !x.archive)) {
    const c = D.commande[p.id], stock = M.totalQte(D.lotsDe(p.id).filter((l) => !M.estPerime(l, D.auj)));
    const siens = D.tousLots.filter((l) => l.produitId === p.id && M.enReserve(l) && !l.lotOrigine), dernier = siens.reduce((a, l) => (!a || l.entreeLe > a.entreeLe ? l : a), null);
    const livre = c?.passee && dernier?.entreeLe > c.passee, passee = c?.passee && !livre && M.joursEntre(M.dateLocale(new Date(c.passee)), D.auj) <= 14;
    const signale = c?.le && !c.passee && !c.ignore && !(dernier?.entreeLe > c.le);
    const sousMin = p.suivi && p.seuil > 0 && stock < p.seuil, epuise = p.suivi && !stock && dernier && M.joursEntre(M.dateLocale(new Date(dernier.entreeLe)), D.auj) <= 60;
    if (!passee && !signale && (!(sousMin || epuise) || (c?.ignore && M.joursEntre(c.ignore, D.auj) < 7))) continue;
    const choix = [...new Set(p.refs.map((x) => x.fournisseur))], memes = (a, b) => M.normaliser(a) === M.normaliser(b);
    const fournisseur = choix.find((x) => memes(x, c?.fournisseur)) || choix.find((x) => memes(x, dernier?.fournisseur)) || choix[0] || 'Sans fournisseur';
    const ref = p.refs.find((x) => x.fournisseur === fournisseur), taille = ref?.contenance || p.contenance || 1;
    r.push({ p, stock, fournisseur, choix, ref, taille, colis: ref?.uniteColis || p.nomColis, passee: passee ? c.passee : null, n: (livre ? null : c?.qte) ?? Math.max(1, Math.ceil((2 * (p.seuil || 0) - stock) / taille)), raison: signale ? (c.par && c.par !== 'Non précisé' ? `signalé par ${c.par}` : 'signalé') : sousMin ? 'sous le minimum' : 'épuisé' });
  }
  return r.sort((a, b) => a.fournisseur.localeCompare(b.fournisseur, 'fr') || a.p.nom.localeCompare(b.p.nom, 'fr'));
}
const texteCommande = (f) => lignesCommande().filter((x) => !x.passee && x.fournisseur === f && x.n > 0).map((x) => `${x.ref ? `${x.ref.ref} – ` : ''}${x.p.nom} – ${qte(x.n, x.colis)}`).join('\n');
function pageCommande() {
  const tout = lignesCommande(), encours = tout.filter((x) => !x.passee), passees = tout.filter((x) => x.passee);
  return html`${entete('À commander', html`<a class="b" href="#/plus">Retour</a>`)}
    <p style="margin-bottom:12px">Produits signalés, épuisés ou sous leur minimum. Rien n'est commandé d'ici : copier la liste, puis commander comme d'habitude.</p>
    <div class="rang" style="margin-bottom:14px"><button class="b" data-a="ajouterCommande">+ Ajouter un produit</button></div>
    ${encours.length ? [...new Set(encours.map((x) => x.fournisseur))].map((f) => html`<section><h2>${f}</h2><div class="carte">${encours.filter((x) => x.fournisseur === f).map((x) => html`<div class="item"><div class="pousse"><b>${x.p.nom}</b><br><span class="doux">${x.p.suivi ? `Reste ${qte(x.stock, x.p.unite)} · ` : ''}${x.raison}${x.taille > 1 ? ` · 1 ${x.colis} = ${qte(x.taille, x.p.unite)}` : ''}</span></div>
      ${x.choix.length > 1 ? html`<select data-cmd="fournisseur" data-id="${x.p.id}" aria-label="Fournisseur, ${x.p.nom}" style="width:auto">${x.choix.map((y) => html`<option ${y === f ? 'selected' : ''}>${y}</option>`)}</select>` : ''}
      <label class="petitchamp">${pluriel(2, x.colis)}<input data-cmd="qte" data-id="${x.p.id}" inputmode="decimal" value="${champNb(x.n)}"></label>
      ${x.p.suivi ? html`<label class="petitchamp">minimum<input data-cmd="seuil" data-id="${x.p.id}" inputmode="decimal" value="${champNb(x.p.seuil)}" placeholder="–"></label>` : ''}
      <button class="b" data-a="retirerCommande" data-id="${x.p.id}">Pas maintenant</button></div>`)}
      <div class="rang" style="margin-top:12px"><button class="b fort pousse" data-a="copierCommande" data-id="${f}">Copier la liste</button><button class="b pousse" data-a="commandePassee" data-id="${f}">C'est commandé</button></div></div></section>`) : html`<p class="vide">Rien à commander pour le moment.</p>`}
    ${passees.length ? html`<section><h2>Déjà commandé</h2><div class="carte">${passees.map((x) => html`<div class="item"><div class="pousse"><b>${x.p.nom}</b> · ${qte(x.n, x.colis)}<br><span class="doux">${x.fournisseur} · commandé le ${jourFr(M.dateLocale(new Date(x.passee)))}</span></div><button class="b" data-a="retirerCommande" data-id="${x.p.id}">Retirer</button></div>`)}</div></section>` : ''}`;
}

// ── Plus ──
const pagePlus = () => {
  const tuile = (id) => { const [, t, i] = page(id); return html`<a class="b tuileplus" href="#/${id}">${icone(i)}${t}</a>`; };
  return html`${entete('Plus')}<div class="tuiles">${['dabord', 'commande', 'temperatures', 'cuisine', 'perte', ...(D.reglages.sansMachine ? [] : ['machine']), 'echange'].map(tuile)}</div>
    <section><h2>Gestion</h2><div class="rang"><a class="b" href="#/catalogue">Catalogue</a><a class="b" href="#/reglages">Réglages</a>${D.modeEtudiant ? html`<button class="b" data-a="finEtudiant">Retirer le mode Étudiant de cet appareil</button>` : html`<button class="b" data-a="modeEtudiant">Mode Étudiant sur cet appareil</button>`}</div></section>`;
};

// ── Catalogue, réglages, échanges ──
const pageCatalogue = () => html`${entete('Catalogue', html`<button class="b" data-a="suiviConseille">Suivi conseillé</button><button class="b fort" data-a="nouveauProduit">+ Nouveau produit</button>`)}
  <div class="rang" style="margin-bottom:12px"><input class="pousse" type="search" data-chercher placeholder="Rechercher un produit" aria-label="Rechercher un produit"></div>
  <p style="margin-bottom:14px"><b>À chaque sortie</b> : on appuie quand on prend. <b>Au comptage</b> : rien à encoder, l'app déduit la consommation quand on compte. Toucher le bouton pour changer.</p>
  ${D.produits.some((p) => !p.archive) ? html`<div class="carte">${D.produits.filter((p) => !p.archive).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')).map((p) => html`<div class="item" data-nom="${M.normaliser(p.nom)}"><div class="pousse"><b>${p.nom}</b> ${p.suivi ? '' : html`<span class="tag">Non suivi</span>`}<br><span class="doux">${p.zone} · ${lib(p.unite)}${p.contenance ? ` · ${p.nomColis} de ${nf.format(p.contenance)}` : ''}${p.prixRef != null ? ` · ${euros(p.prixRef)}` : ''}</span>${tagsRegimes(p, true)}</div>
    ${p.zone === 'Entretien' ? '' : html`<button class="b" data-a="regimes" data-id="${p.id}">Régimes</button>`}    ${p.suivi ? html`<button class="b" data-a="mode" data-id="${p.id}" aria-pressed="${!!p.comptage}">${p.comptage ? 'Suivi : au comptage' : 'Suivi : à chaque sortie'}</button><button class="b" data-a="lots" data-id="${p.id}">Lots (${D.lotsDe(p.id).length})</button>` : ''}<button class="b" data-a="modifierProduit" data-id="${p.id}">Modifier</button><button class="b" data-a="archiver" data-id="${p.id}">Retirer</button></div>`)}</div>` : html`<p class="vide">Catalogue vide. Importer un fichier depuis Export / Import, ou créer un produit.</p>`}`;

const pageReglages = () => html`${entete('Réglages', html`<a class="b" href="#/catalogue">Catalogue</a>`)}
  <form class="carte pile" data-form="reglages"><label class="champ">Prénoms <small>séparés par une virgule ; « Étudiant » est ajouté d'office</small><input name="prenoms" value="${D.reglages.prenoms.join(', ')}"></label>
    <div><b>Emplacements</b><p class="aide">Vider un nom pour le retirer. Dernière case : température maximum en °C, relevée chaque jour. Vide = pas de relevé.</p><div class="pile" style="gap:8px;margin-top:6px">${[...D.places, { id: '', nom: '', famille: 'Frigo' }].map((x) => html`<div class="rang" style="flex-wrap:nowrap" data-place="${x.id}"><input class="pousse" name="placeNom" aria-label="Nom de l'emplacement" placeholder="Ajouter un emplacement" value="${x.nom}"><select name="placeFamille" aria-label="Type" style="width:180px">${M.FAMILLES.map((f) => html`<option ${f === x.famille ? 'selected' : ''}>${f}</option>`)}</select><input name="placeMax" autocomplete="off" aria-label="Température maximum, ${x.nom || 'nouvel emplacement'}" placeholder="${x.id ? '–' : 'auto'}" style="width:78px;flex:none;text-align:center" value="${x.id && M.aRelever(x) ? champNb(M.maxTemp(x)) : ''}"></div>`)}</div>
      <p class="aide" style="margin-top:8px">Guide Horeca : 7 pour un frigo (4 s'il contient de la volaille crue, de la viande hachée ou des produits dégelés), −18 pour un surgélateur.</p></div>
    <label class="coche"><input type="checkbox" name="machine" ${D.reglages.sansMachine ? '' : 'checked'}>Afficher la machine à snacks</label>
    <div class="grille"><label class="champ">Alerte DLC (jours avant)<input name="joursDLC" inputmode="numeric" value="${D.reglages.joursDLC}"></label><label class="champ">Alerte DDM (jours avant)<input name="joursDDM" inputmode="numeric" value="${D.reglages.joursDDM}"></label></div>
    <label class="champ">Nouveau code PIN <small>laisser vide pour le garder</small><input name="pin" type="password" inputmode="numeric" autocomplete="new-password"></label>
    <button class="b fort">Enregistrer</button></form>
  <section><h2>Après les essais</h2><div class="carte rang"><p class="pousse">Efface lots, mouvements, bons et reliquats. Garde le catalogue et les réglages.</p><button class="b danger" data-a="vider">Remettre le stock à zéro</button></div>
    <div class="carte rang" style="margin-top:12px"><p class="pousse">Efface aussi tous les produits, par exemple pour importer un nouveau catalogue.</p><button class="b danger" data-a="viderTout">Tout effacer, catalogue compris</button></div></section>
  <section><h2>Cet appareil</h2><div class="carte pile"><p>Connecté avec <b>${S.etat.email || '?'}</b>. Dernière synchronisation : <b>${S.etat.derniere ? heure(S.etat.derniere) : 'pas encore'}</b>.${S.etat.erreur && S.etat.erreur !== 'horsligne' ? html` <span class="erreur">${S.etat.erreur}</span>` : ''}</p>
    <div class="rang"><button class="b" data-a="synchroniser">Synchroniser maintenant</button><button class="b danger" data-a="deconnecter">Déconnecter cet appareil</button></div>
    <p class="aide">Déconnecter retire toutes les données de cet appareil. Elles restent sur les autres.</p></div></section>
  <p class="doux" style="margin-top:20px">Version ${VERSION_APP}</p>`;

async function pageEchange() {
  const copie = await E.lireInstantane();
  const j = D.derniereSauvegarde;
  return html`${entete('Export / Import')}
    <section><h2>Sauvegarde complète</h2><div class="carte pile"><p>Dernière sauvegarde : <b>${j ? `${jourFr(M.dateLocale(new Date(j)))} à ${heure(j)}` : 'jamais'}</b></p>
      <div class="rang"><button class="b fort pousse" data-a="envoyer">Envoyer vers Drive ou par mail</button><button class="b pousse" data-a="telecharger">Enregistrer sur cet appareil</button></div>
      <p class="aide">Le stock est déjà partagé entre les appareils. Ce fichier sert de sécurité en plus.</p></div></section>
    <section><h2>Copies automatiques</h2><div class="carte rang"><p class="pousse">Une copie par jour chez Google, les 14 dernières. Pour revenir en arrière après une erreur.</p><button class="b" data-a="copies">Voir les copies</button></div></section>
    <section><h2>Importer</h2><div class="carte rang"><button class="b" data-a="importerBon">Commandes et factures</button><button class="b" data-a="importerCatalogue">Catalogue</button><button class="b" data-a="restaurer">Restaurer une sauvegarde</button>
      ${copie ? html`<button class="b" data-a="annulerRestauration">Revenir à l'état du ${jourFr(M.dateLocale(new Date(copie.creeLe)))} ${heure(copie.creeLe)}</button>` : ''}</div></section>
    <section><h2>Tableaux pour Excel (CSV)</h2><div class="carte rang"><a class="b fort" href="#/stock">Stock, avec filtres</a>${[['mouvements', 'Mouvements'], ['pertes', 'Pertes'], ['reliquats', 'Reliquats'], ['catalogue', 'Catalogue']].map(([k, t]) => html`<button class="b" data-a="csv" data-id="${k}">${t}</button>`)}</div></section>
    <section><h2>Fichiers d'exemple, pour un autre fournisseur</h2><div class="carte rang"><a class="b" href="exemple-catalogue.csv" download>Catalogue CSV</a><a class="b" href="exemple-bon.csv" download>Bon CSV</a><a class="b" href="exemple-bon.json" download>Bon JSON</a></div></section>`;
}

// ── Fichiers ──
const lireFichiers = (plusieurs = false) => new Promise((resolve) => {
  const i = document.createElement('input');
  i.type = 'file'; i.multiple = plusieurs; // pas de filtre : Android masque parfois les .csv et .json
  i.onchange = async () => resolve(await Promise.all([...i.files].map(async (f) => ({ nom: f.name, octets: await f.arrayBuffer() }))));
  i.oncancel = () => resolve([]);
  i.click();
});
const lireFichier = async () => { const [f] = await lireFichiers(); return f ? E.decoder(f.octets) : null; };
function telecharger(texte, nom, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texte], { type }));
  a.download = nom; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
const horodatage = () => `${D.auj}-${new Date().toTimeString().slice(0, 5).replace(':', 'h')}`;

/** Rend les bons contenus dans un fichier, quel que soit son format. */
async function lireDocument({ nom, octets }) {
  const debut = new Uint8Array(octets, 0, Math.min(8, octets.byteLength));
  const lu = debut[0] === 0x25 && debut[1] === 0x50 ? F.analyserPdf(await F.lirePdf(octets), nom)
    : debut[0] === 0xd0 && debut[1] === 0xcf ? F.analyserMail(F.lireMsg(octets)) : null;
  if (!lu) return E.lireBons(E.decoder(octets), D.produits);
  if (lu.info) return lu;
  return [E.construireBon(lu, D.produits)];
}

async function importerDocuments(fichiers) {
  const messages = [], bons = [];
  let ok = 0;
  if (fichiers.length) dire('Lecture en cours…');
  for (const f of fichiers) {
    try {
      const r = await lireDocument(f);
      if (r.info) messages.push(['', f.nom, r.info]); else bons.push(...r);
    } catch (e) { console.warn(e); messages.push(['perime', f.nom, e.message]); }
  }
  // Les commandes d'abord : les factures viennent ensuite les compléter.
  bons.sort((a, b) => (a.origine !== 'commande') - (b.origine !== 'commande') || (a.date || '').localeCompare(b.date || ''));
  for (const bon of bons) {
    const titre = `${bon.fournisseur} ${bon.numero}`;
    try {
      if (bon.origine === 'credit') {
        messages.push(['', titre, `Note de crédit : ${bon.lignes.map((l) => l.libelle).join(', ')}. Rien n'entre en stock.`]);
        continue;
      }
      const connus = await transaction(['bons'], 'readonly', (s) => s('bons').tous());
      const d = M.chercherDoublon(bon, connus);
      if (d?.bloquant) {
        messages.push(['bientot', titre, `Déjà importé (${d.bon.statut === 'recu' ? `reçu le ${jourFr(d.bon.recuLe)}` : 'en attente'}). Pas importé une deuxième fois.`]);
        continue;
      }
      const commande = bon.origine === 'facture' && M.trouverCommande(bon, connus);
      if (commande) {
        const { ecarts, recu } = await M.rapprocherFacture(commande.id, bon);
        messages.push([ecarts.length ? 'bientot' : 'complet', `Facture ${titre}`, ecarts.length
          ? `Complète la commande ${commande.numero}. ${recu ? 'Reçu' : 'Commandé'} et facturé diffèrent : ${ecarts.map((e) => `${e.libelle} (${nf.format(e.attendu)} / ${nf.format(e.facture)})`).join(', ')}.`
          : `Complète la commande ${commande.numero}. Quantités identiques, prix et n° de lot repris.`]);
        continue;
      }
      if (d && !(await confirmer('Livraison peut-être en double', `Le document ${bon.numero} de ${bon.fournisseur} ressemble au ${d.bon.numero} de ${d.bon.fournisseur}${d.bon.date ? ` du ${jourFr(d.bon.date)}` : ''}. L'importer quand même ?`, 'Importer quand même'))) continue;
      bon.lignes = bon.lignes.filter((l) => l.qteCommandee > 0);
      await M.ajouterBon(bon);
      ok++;
      const inconnus = bon.lignes.filter((l) => !l.produitId).length;
      messages.push([bon.alerte ? 'perime' : 'complet', titre, bon.alerte || `${accord(bon.lignes.length, 'ligne')} lue${bon.lignes.length > 1 ? 's' : ''}${bon.origine === 'bon' ? '' : ', total vérifié'}${inconnus ? `. ${accord(inconnus, 'produit')} à associer` : ''}.`]);
    } catch (e) { messages.push(['perime', titre, e.message]); }
  }
  vue.onglet = 'bons';
  if (!messages.length) return;
  if (messages.length === 1 && messages[0][0] === 'complet') dire(`${messages[0][1]} : ${messages[0][2]}`);
  else await feuille('Résultat de l\'import', html`<div>${messages.map(([c, t, m]) => html`<div class="item"><div class="pousse"><span class="tag ${c}">${t}</span><br>${m}</div></div>`)}</div>`);
  if (ok || !bonActif()) location.hash = '#/reception';
}

/** Documents envoyés depuis Gmail ou Drive avec « Partager » (déposés par sw.js). */
async function recevoirPartage() {
  if (!new URLSearchParams(location.search).has('partage')) return false;
  history.replaceState(null, '', location.pathname + '#/reception');
  const cache = await caches.open('partage-recu');
  const fichiers = [];
  for (const cle of await cache.keys()) {
    const rep = await cache.match(cle);
    fichiers.push({ nom: decodeURIComponent(rep.headers.get('X-Nom') || 'document'), octets: await rep.arrayBuffer() });
    await cache.delete(cle);
  }
  if (!fichiers.length) return;
  if (!D.pret) throw new Error("Terminer d'abord la première configuration, puis partager à nouveau.");
  await importerDocuments(fichiers);
}

// ── Actions des boutons ──
const bonActif = () => D.bons.find((b) => location.hash.endsWith(b.id));
const A = {
  qui: async () => { personne = null; await exigerPersonne(); },
  zone: (id) => { vue.zone = id; },
  onglet: (id) => { vue.onglet = id; location.hash = '#/reception'; },
  sortir: (id) => feuilleSortie(D.parId.get(id)),
  perdre: (id) => feuillePerte(D.parId.get(id)),
  jeter: (id) => feuillePerte(D.parId.get(D.lots.find((l) => l.id === id).produitId), id),
  garder: async (id) => { if (await exigerPersonne()) { await M.modifierLot(id, { verifieLe: D.auj }); dire(`Vérifié. Rappel dans ${M.JOURS_REVERIF_DDM} jours.`); } },
  dater: (id) => feuilleDate(D.lots.find((l) => l.id === id)),
  annuler: async (id) => { const par = await exigerPersonne(); if (par) { await M.annulerOperation(id, par); dire('Saisie annulée'); } },
  scan: async (action) => {
    const p = await scanner();
    if (!p) return;
    if (action === 'perdre' && !D.lotsPartout(p.id).length) throw new Error(`${p.nom} : aucun stock.`);
    await A[action](p.id);
  },
  entree: async () => { const p = await choisirProduit({ creation: {} }); if (p) await feuilleEntree(p); },
  importerBon: async () => importerDocuments(await lireFichiers(true)),
  collerMail: async () => {
    const bon = await feuille('Coller un mail Cofeo', html`<form class="pile"><p>Dans le mail « Confirmation de votre commande », tout sélectionner, copier, puis coller ici.</p><textarea name="t" rows="8" aria-label="Texte du mail"></textarea><p class="erreur" role="alert"></p><button class="b fort grand">Lire le mail</button></form>`,
      (d, fermer) => soumettre(d, fermer, async (f) => { const r = F.analyserMail(f.get('t')); if (r.info) throw new Error(r.info); return r; }));
    if (bon?.lignes) await importerDocuments([{ nom: 'Mail Cofeo', octets: new TextEncoder().encode(JSON.stringify(bon)).buffer }]);
  },
  exporterStock: () => {
    const r = lignesStock();
    telecharger(E.ecrireCsv(['Produit', 'Où', 'Date limite', 'Type de date', 'Jours restants', 'Commandé', 'Reçu', 'Restant', '% restant', 'Unité', 'Fournisseur', 'N° de lot', 'Entré le', 'En colis'], r.map((x) => [
      x.produit, x.lieu, x.date ? jourFr(x.date) : x.typeDate === 'aucune' ? '' : 'à compléter', x.typeDate === 'aucune' ? '' : x.typeDate, x.date ? M.joursEntre(D.auj, x.date) : null,
      x.commande, x.recu, x.restant, x.recu ? Math.round((x.restant / x.recu) * 100) : null, lib(x.unite), x.fournisseur, x.numero, jourFr(M.dateLocale(new Date(x.entre))), x.colis])), `stock-${D.auj}.csv`, 'text/csv');
    dire('Tableau enregistré dans Téléchargements');
    return false;
  },
  imprimer: () => { print(); return false; },
  remplir: (id) => feuilleRemplir(D.parId.get(id)),
  degeler: async (id) => { if (await feuillePreparer(D.parId.get(id), 'degeler')) location.hash = '#/cuisine'; },
  ouvrir: async (id) => { if (await feuillePreparer(D.parId.get(id), 'ouvrir')) location.hash = '#/cuisine'; },
  utilise: (id) => feuilleUtilise(D.lots.find((x) => x.id === id)),
  retirerMachine: async (id) => {
    const l = D.lots.find((x) => x.id === id), p = D.parId.get(l.produitId), par = await exigerPersonne();
    if (par) await feuille(`Remettre en réserve : ${p.nom}`, html`<form class="pile">${compteurQte(l.qte, p.unite)}<p class="erreur" role="alert"></p><button class="b fort grand">Remettre en réserve</button></form>`, (d, fermer) => {
      brancherCompteur(d, 1, () => {});
      soumettre(d, fermer, async (f) => { await M.retirerMachine({ lotId: id, qte: exigerNombre(f.get('qte'), 'Quantité'), par }); });
    });
  },
  validerReleve: async () => {
    const c = [...document.querySelectorAll('[data-reste]')].filter((i) => i.value.trim()).map((i) => {
      const reste = M.lireNombre(i.value);
      if (!(reste >= 0)) { i.focus(); throw new Error('Une quantité est illisible.'); }
      return { produitId: i.dataset.reste, reste, theorique: M.totalQte(D.lotsMachine(i.dataset.reste)) };
    });
    if (!c.length) throw new Error('Aucune quantité saisie.');
    const detail = c.map((x) => { const p = D.parId.get(x.produitId), v = M.arr(x.theorique - x.reste); return `${p.nom} : ${v >= 0 ? accord(v, 'vendu') : `${-v} de plus que prévu`}`; }).join(', ');
    if (!(await confirmer('Valider le relevé ?', `${detail}.`))) return false;
    const par = await exigerPersonne();
    if (!par) return false;
    dire(`Relevé enregistré : ${accord(await M.releverMachine(c, par), 'vendu')}`);
    location.hash = '#/machine';
  },
  scanBon: async (bonId) => {
    const lu = await scannerCode();
    if (!lu) return;
    const lignes = [...bonActif().lignes].sort((a, b) => !!a.statut - !!b.statut);
    let l = lignes.find((x) => M.codeNet(x.codeBarre) === lu.code || (D.parId.has(x.produitId) && M.aLeCode(D.parId.get(x.produitId), lu.code)) || (x.reference && x.reference === lu.code));
    if (!l) {
      const id = await feuille('Code inconnu : quel article ?', html`<p>Le code sera retenu pour les prochaines livraisons.</p>${lignes.map((x) => html`<button class="b" style="justify-content:flex-start" data-x="${x.id}">${D.parId.get(x.produitId)?.nom || x.libelle}</button>`)}`,
        (d, fermer) => d.querySelectorAll('[data-x]').forEach((b) => { b.onclick = () => fermer(b.dataset.x); }));
      if (!id) return;
      l = lignes.find((x) => x.id === id);
      if (D.parId.has(l.produitId)) await lierCode(D.parId.get(l.produitId), lu.code);
      else await M.modifierLigne(bonId, id, { codeBarre: lu.code });
    }
    await M.modifierLigne(bonId, l.id, { ...(l.statut ? {} : { statut: 'complet' }), ...(lu.date && !l.date ? { date: lu.date, typeDate: lu.typeDate } : {}), ...(lu.lot && !l.lotFournisseur ? { lotFournisseur: lu.lot } : {}) });
    await afficher();
    document.getElementById('l-' + l.id)?.scrollIntoView({ block: 'center' });
    dire(`${D.parId.get(l.produitId)?.nom || l.libelle}${lu.date ? ` : ${lu.typeDate} ${jourFr(lu.date)} lue` : " : trouvé, pas de date dans ce code"}`);
    return false;
  },
  scanCompter: async (placeId) => { const p = await scanner(); if (p) await feuilleCompter(p, placeId); },
  ajouterDate: (id) => M.modifierLigne(bonActif().id, id, { autres: [...(bonActif().lignes.find((l) => l.id === id).autres || []), { qte: null, date: null }] }),
  retirerDate: (id, b) => M.modifierLigne(bonActif().id, id, { autres: bonActif().lignes.find((l) => l.id === id).autres.filter((_, i) => i !== +b.dataset.s) }),
  supprimerBon: async (id) => { if (await exigerPin() && await confirmer('Supprimer ce bon ?', "Le pointage en cours sera perdu. Le stock n'est pas touché.", 'Supprimer', true)) await M.supprimerBon(id); },
  statut: (id, b) => M.modifierLigne(bonActif().id, id, { statut: b.dataset.s }),
  associer: async (id) => {
    const avant = new Set(D.produits.map((p) => p.id)), nouveaux = { has: (x) => !avant.has(x) };
    const bon = bonActif(), l = bon.lignes.find((x) => x.id === id);
    const p = await choisirProduit({ titre: `Associer « ${l.libelle} »`, tousProduits: true, creation: {
      nom: l.libelle.charAt(0) + l.libelle.slice(1).toLowerCase().replace(/(\d)l\b/g, '$1L'), unite: l.uniteStock || 'pce', nomColis: l.uniteColis, contenance: l.contenanceBon || l.suggestion, ...(l.nonAlimentaire ? { suivi: false, zone: 'Entretien' } : {}),
      typeDate: l.typeDateBon || 'DLC', codesBarres: l.codeBarre ? [l.codeBarre] : [], prixRef: null } });
    if (!p) return;
    const c = M.champsAssociation(l, p, bon.fournisseur);
    if (!c.contenance && nouveaux.has(p.id)) c.contenance = p.contenance || 1;
    await M.modifierLigne(bon.id, id, c);
  },
  toutComplet: async (id) => {
    if (!(await confirmer('Tout le reste est complet ?', 'Les lignes non pointées seront marquées « Reçu complet ».'))) return;
    for (const l of bonActif().lignes.filter((x) => !x.statut)) await M.modifierLigne(id, l.id, { statut: 'complet' });
  },
  cloturer: async (id) => {
    await charger();
    const bon = bonActif();
    const perimes = bon.lignes.filter((l) => M.qteRecue(l) > 0 && l.typeDate === 'DLC' && l.date && l.date < D.auj);
    if (perimes.length && !(await confirmer('DLC dépassée à la réception', `${perimes.map((l) => l.libelle).join(', ')} : marquer plutôt « Refusé ». Entrer en stock quand même ?`, 'Entrer quand même', true))) return;
    const par = await exigerPersonne();
    if (!par) return;
    await M.cloturerReception(id, par, D.defaut);
    const n = bon.lignes.filter((l) => M.arr(l.qteCommandee - M.qteRecue(l)) > 0).length;
    dire(n ? `Livraison en stock, ${accord(n, 'reliquat')} à suivre` : 'Livraison entrée en stock');
    vue.onglet = n ? 'reliquats' : 'bons';
    location.hash = '#/reception';
  },
  relivrer: async (id) => {
    const r = D.reliquats.find((x) => x.id === id);
    const p = D.parId.get(r.produitId) || await choisirProduit({ titre: `Produit pour « ${r.libelle} »`, tousProduits: true, creation: { nom: r.libelle, nomColis: r.uniteColis, contenance: r.contenance } });
    if (p) await feuilleEntree(p, r);
  },
  clore: async (id, b) => { const par = await exigerPersonne(); if (par && await confirmer('Clore ce reliquat ?', b.dataset.s === 'credite' ? 'Le fournisseur a fait une note de crédit ou ne facture pas.' : 'Ni relivraison ni crédit attendu.')) await M.cloreReliquat(id, b.dataset.s, par); },
  compter: (id, b) => feuilleCompter(D.parId.get(id), b.dataset.s),
  compterAutre: async (placeId) => { const p = await choisirProduit({ creation: { zone: D.place(placeId).famille } }); if (p) await feuilleCompter(D.parId.get(p.id), placeId); },
  recompter: (id) => { const p = D.parId.get(id); return feuilleCompter(p, D.lotsDe(id)[0]?.emplacement || D.defaut(p)); },
  corriger: async (id) => {
    const l = D.tousLots.find((x) => x.id === id), suite = await feuilleCorriger(l);
    if (suite === 'deplacer') await feuilleDeplacer(l);
    if (suite === 'jeter') await feuillePerte(D.parId.get(l.produitId), id);
  },
  finirZone: async (id) => {
    const oublies = D.actifs.filter((p) => !(D.comptages[id] || {})[p.id] && D.lotsDe(p.id).some((l) => l.emplacement === id));
    if (oublies.length && !(await confirmer('Des produits ne sont pas comptés', `${oublies.map((p) => p.nom).join(', ')} : leur stock connu sera gardé tel quel.`, 'Terminer quand même'))) return false;
    const par = await exigerPersonne();
    if (!par) return false;
    await M.terminerInventaire(id, par);
    dire(`${D.place(id).nom} : inventaire terminé`);
    location.hash = '#/inventaire';
  },
  regimes: (id) => redemanderPersonne(() => feuilleRegimes(D.parId.get(id))),
  filtreRegime: (id) => { vue.regimes = vue.regimes.includes(id) ? vue.regimes.filter((x) => x !== id) : [...vue.regimes, id]; },
  suiviConseille: async () => {
    const f = D.actifs.filter((p) => p.favori);
    if (!f.length) throw new Error('Cocher d\'abord « En tête des sorties » pour les produits importants.');
    if (await feuille('Suivi conseillé', html`<p><b>${accord(f.length, 'produit')}</b> à encoder à chaque sortie :</p><p class="doux">${f.map((p) => p.nom).join(', ')}.</p><p>Les <b>${D.actifs.length - f.length} autres</b> sont suivis au comptage : rien à encoder, on les compte une fois par semaine.</p><p class="aide">Pour changer la liste : Catalogue, « Modifier », « En tête des sorties ».</p><button class="b fort grand" data-ok>Appliquer</button>`,
      (d, fermer) => { $('[data-ok]', d).onclick = () => fermer('oui'); }) === 'oui') { await M.suiviConseille(); dire('Suivi mis à jour'); }
  },
  garderReste: () => feuilleReste(),
  resteServi: async (id) => {
    const r = D.restes.find((x) => x.id === id);
    if (await confirmer(`Servi : ${r.nom}`, r.type === 'chaud' ? "Réchauffé à 60 °C minimum à cœur, une seule fois. Ce qui n'est pas mangé maintenant se jette." : "Ce qui n'est pas mangé maintenant se jette.", 'Servi')) { await M.finirReste(r.cle, id, 'servi', parLeger()); dire(`${r.nom} : servi`); }
  },
  resteJete: async (id) => {
    const r = D.restes.find((x) => x.id === id);
    if (await confirmer(`Jeter : ${r.nom} ?`, `${r.quantite || 'Tout le reste'} sera noté comme jeté.`, 'Jeté', true)) { await M.finirReste(r.cle, id, 'jete', parLeger()); dire(`${r.nom} : jeté`); }
  },
  moisTemps: (id) => { vue.moisTemps = id; },
  exporterTemps: async () => {
    const m = vue.moisTemps || D.auj.slice(0, 7);
    telecharger(E.ecrireCsv(['date', 'heure', 'appareil', 'temperature', 'maximum', 'etat', 'action', 'par'], D.temps.filter((t) => t.cle === `temp-${m}`).map((t) => [jourFr(M.dateLocale(new Date(t.le))), heure(t.le), t.nom, t.t, t.max, { ok: 'Conforme', orange: 'Trop chaud, tolérance courte', rouge: 'Hors tolérance' }[t.etat], [t.action, t.note].filter(Boolean).join(' : '), t.par])), `temperatures-${m}.csv`, 'text/csv');
  },
  joursDabord: (id) => { vue.jours = +id; },
  copierCommande: async (id) => {
    const t = texteCommande(id);
    try { await navigator.clipboard.writeText(t); dire('Liste copiée : la coller dans un mail ou sur le site'); }
    catch { await feuille('Liste à copier', html`<textarea rows="12" readonly>${t}</textarea>`, (d) => { const z = $('textarea', d); z.focus(); z.select(); }); }
  },
  commandePassee: async (id) => {
    const l = lignesCommande().filter((x) => !x.passee && x.fournisseur === id);
    if (!(await confirmer(`Commande ${id} passée ?`, `${accord(l.length, 'produit')} passe${l.length > 1 ? 'nt' : ''} dans « Déjà commandé » jusqu'à la livraison.`, 'Oui, commandé'))) return;
    for (const x of l) await M.noterCommande([x.p.id], { passee: new Date().toISOString(), qte: x.n, fournisseur: id });
    dire('Commande notée');
  },
  retirerCommande: async (id) => { await M.noterCommande([id], { ignore: D.auj, passee: null }); },
  ajouterCommande: async () => { const p = await choisirProduit({ tousProduits: true }); if (p?.id) await M.noterCommande([p.id], { par: parLeger(), le: new Date().toISOString(), passee: null, ignore: null }); },
  modeEtudiant: async () => {
    if (await confirmer('Mode Étudiant sur cet appareil ?', 'Seulement Sortie, En cuisine, Températures et Perte. L\'équipe entre avec le code PIN, et le mode revient seul après 5 minutes sans activité.', 'Activer')) { await ecrireMeta('modeEtudiant', true); libreJusqua = 0; personne = null; location.hash = '#/sortie'; dire('Mode Étudiant activé'); }
  },
  quitterEtudiant: async () => { if (await exigerPin()) { libreJusqua = Date.now() + LIBRE; location.hash = '#/accueil'; dire('Menu complet. Le mode Étudiant revient après 5 minutes sans activité.'); } },
  revenirEtudiant: () => { libreJusqua = 0; personne = null; location.hash = '#/sortie'; },
  finEtudiant: async () => { if (await exigerPin()) { await ecrireMeta('modeEtudiant', false); dire('Mode Étudiant retiré de cet appareil'); } },
  reprendreSaisie: async (id) => { await S.reprendreSaisie(id); dire('Saisie reprise'); },
  ignorerSaisie: async (id) => { if (await confirmer('Ignorer cette saisie ?', 'Elle ne sera pas ajoutée au stock.', 'Ignorer', true)) await S.ignorerSaisie(id); },
  nouveauProduit: () => formProduit(),
  mode: async (id) => { const p = D.parId.get(id); await M.enregistrerProduit({ ...p, comptage: !p.comptage }, p); },
  modifierProduit: (id) => formProduit(D.parId.get(id)),
  archiver: async (id) => { if (await exigerPin() && await confirmer('Retirer ce produit ?', `${D.parId.get(id).nom} disparaît des écrans. Son historique est conservé.`, 'Retirer', true)) await M.archiverProduit(id); },
  lots: async (id) => {
    const p = D.parId.get(id);
    const lot = await feuille(`Lots : ${p.nom}`, html`${D.lotsDe(id).length ? D.lotsDe(id).map((l) => html`<div class="item"><div class="pousse"><b class="nb">${qteColis([l], p)}</b> ${etiquetteDate(l)}<br><span class="doux">${D.ou(l)} · entré le ${jourFr(M.dateLocale(new Date(l.entreeLe)))}${l.lotFournisseur ? ` · lot ${l.lotFournisseur}` : ''}${l.prixUnitaire != null ? ` · ${euros(l.prixUnitaire)}/${lib(p.unite)}${l.prixEstime ? ' estimé' : ''}` : ''}</span></div><button class="b" data-l="${l.id}">Corriger</button></div>`) : html`<p class="vide">Aucun lot en stock.</p>`}`,
      (d, fermer) => d.querySelectorAll('[data-l]').forEach((b) => { b.onclick = () => fermer(b.dataset.l); }));
    if (lot && lot !== true) await A.corriger(lot);
  },
  envoyer: async () => {
    const fichier = new File([await E.creerSauvegarde()], `stock-mozaik-${horodatage()}.txt`, { type: 'text/plain' }); // Chrome refuse de partager un .json
    if (!navigator.canShare?.({ files: [fichier] })) return A.telecharger();
    try { await navigator.share({ files: [fichier], title: 'Sauvegarde du stock' }); }
    catch (e) { if (e.name === 'AbortError') return; throw new Error("L'envoi n'a pas abouti. Utiliser « Enregistrer sur la tablette »."); }
    await ecrireMeta('derniereSauvegarde', new Date().toISOString());
    dire('Sauvegarde transmise');
  },
  telecharger: async () => {
    telecharger(await E.creerSauvegarde(), `stock-mozaik-${horodatage()}.json`, 'application/json');
    await ecrireMeta('derniereSauvegarde', new Date().toISOString());
    dire('Sauvegarde enregistrée dans Téléchargements');
  },
  csv: async (type) => telecharger(type === 'catalogue' ? E.exporterCatalogue(D.produits) : await E.exporterTableau(type), `${type}-${D.auj}.csv`, 'text/csv'),
  importerCatalogue: async () => {
    const t = await lireFichier();
    if (t) { const r = await E.importerCatalogue(t); dire(`Catalogue : ${accord(r.ajoutes, 'ajout')}, ${accord(r.modifies, 'mise')} à jour`); }
  },
  restaurer: async () => {
    if (D.pret && !(await exigerPin())) return;
    const t = await lireFichier();
    if (!t) return;
    const s = E.lireSauvegarde(t);
    if (await confirmer('Remplacer toutes les données ?', `Sauvegarde du ${new Date(s.creeLe).toLocaleString('fr-BE')} : ${accord(s.donnees.produits.length, 'produit')}, ${accord(s.donnees.mouvements.length, 'mouvement')}. Les données actuelles seront remplacées sur tous les appareils.`, 'Remplacer', true)) {
      await remplacerPartout(() => E.restaurer(s)); location.hash = '#/accueil'; dire('Sauvegarde restaurée');
    }
  },
  annulerRestauration: async () => {
    if (!(await exigerPin()) || !(await confirmer("Revenir à l'état précédent ?", 'Tout ce qui a été encodé depuis sera remplacé, sur tous les appareils.', 'Revenir', true))) return;
    const texte = (await E.lireInstantane()).texte;
    await remplacerPartout(() => E.restaurer(E.lireSauvegarde(texte))); dire('État précédent rétabli');
  },
  vider: async () => { if (await exigerPin() && await confirmer('Remettre le stock à zéro ?', 'Lots, mouvements, bons et reliquats seront effacés sur tous les appareils. Un retour en arrière reste possible dans Export / Import.', 'Tout effacer', true)) { await remplacerPartout(E.viderStock); location.hash = '#/accueil'; dire('Stock remis à zéro'); } },
  viderTout: async () => { if (await exigerPin() && await confirmer('Tout effacer ?', 'Le catalogue, le stock et tout l\'historique seront effacés sur tous les appareils. Un retour en arrière reste possible dans Export / Import.', 'Tout effacer', true)) { await remplacerPartout(E.viderTout); location.hash = '#/echange'; dire('Tout est effacé. Importer le catalogue.'); } },
  synchroniser: async () => { await S.synchroniser(); dire(S.etat.erreur ? (S.etat.erreur === 'horsligne' ? 'Hors ligne : les saisies partiront dès le retour du réseau.' : S.etat.erreur) : 'Tout est à jour', !!S.etat.erreur && S.etat.erreur !== 'horsligne'); },
  deconnecter: async () => {
    if (await confirmer('Déconnecter cet appareil ?', "Les données partagées sont retirées d'ici et restent sur les autres appareils. Il faudra le mot de passe pour revenir.", 'Déconnecter', true)) { await S.deconnecter(); location.hash = '#/accueil'; return false; }
  },
  reessayer: () => S.reessayer(),
  utiliserPartage: async () => {
    if (await confirmer('Utiliser les données partagées ?', `Les données de cet appareil (${accord(S.etat.local.produits, 'produit')}, ${accord(S.etat.local.lots, 'lot')} en stock) seront remplacées. Une copie reste dans Export / Import.`, 'Remplacer')) await S.adopterPartage();
  },
  utiliserIci: async () => {
    const l = S.etat.local;
    if (l.partage && !(await confirmer('Remplacer les données partagées ?', `Tous les appareils recevront le contenu de celui-ci : ${accord(l.produits, 'produit')}, ${accord(l.lots, 'lot')} en stock.`, 'Remplacer partout', true))) return;
    const pin = l.partage ? await S.pinPartage() : null;
    if (pin && !(await exigerPin(pin))) return;
    dire('Envoi en cours…'); await S.publier(); dire('Données partagées');
  },
  copies: async () => {
    const liste = await S.listerCopies();
    const jour = await feuille('Copies automatiques', liste.length ? html`${liste.map((c) => html`<div class="item"><div class="pousse"><b>${jourFr(c.jour)}</b>${c.le ? ` à ${heure(c.le)}` : ''}<br><span class="doux">${accord(c.produits, 'produit')}, ${accord(c.mouvements, 'mouvement')}</span></div><button class="b" data-j="${c.jour}">Revenir à cette copie</button></div>`)}` : html`<p class="vide">Aucune copie pour le moment.</p>`,
      (d, fermer) => d.querySelectorAll('[data-j]').forEach((b) => { b.onclick = () => fermer(b.dataset.j); }));
    const c = liste.find((x) => x.jour === jour);
    if (!c || !(await exigerPin()) || !(await confirmer(`Revenir au ${jourFr(c.jour)} ?`, 'Tout ce qui a été encodé depuis sera remplacé, sur tous les appareils.', 'Revenir', true))) return;
    const s = E.lireSauvegarde(await S.lireCopie(c));
    await remplacerPartout(() => E.restaurer(s)); location.hash = '#/accueil'; dire('Copie rétablie sur tous les appareils');
  },
  majApp: () => { rechargerApres = true; enAttente?.postMessage('activer'); return false; },
};

/** Restaurer ou effacer concerne tous les appareils : il faut internet, et on publie le résultat. */
async function remplacerPartout(action) {
  const d = document.createElement('dialog');
  d.innerHTML = html`<div class="corps"><h2>En cours…</h2><p>Ne pas fermer l'application.</p></div>`;
  d.oncancel = (e) => e.preventDefault();
  document.body.append(d); d.showModal();
  try { await S.remplacerPartout(action); }
  catch (e) { throw new Error(`${e.message} Rien n'a été changé.`); }
  finally { d.remove(); }
}

const decouper = (t) => [...new Set(String(t).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
const FORMS = {
  temperatures: (f) => noterTemps(f),
  connexion: async (f) => { await S.connecter(f.get('email'), f.get('mdp')); navigator.storage?.persist?.(); return false; },
  demarrage: async (f) => {
    const prenoms = decouper(f.get('prenoms')).filter((x) => x !== 'Étudiant');
    if (!prenoms.length) throw new Error('Indiquer au moins un prénom.');
    if (f.get('pin') !== f.get('pin2')) throw new Error('Les deux codes sont différents.');
    await definirPin(f.get('pin'));
    await ecrireMeta('reglages', { ...D.reglages, prenoms });
    navigator.storage?.persist?.();
  },
  pinSeul: async (f) => { if (f.get('pin') !== f.get('pin2')) throw new Error('Les deux codes sont différents.'); await definirPin(f.get('pin')); navigator.storage?.persist?.(); },
  reglages: async (f) => {
    const prenoms = decouper(f.get('prenoms')).filter((x) => x !== 'Étudiant'), joursDLC = M.lireNombre(f.get('joursDLC')), joursDDM = M.lireNombre(f.get('joursDDM'));
    if (!(joursDLC >= 0) || !(joursDDM >= 0)) throw new Error("Vérifier les jours d'alerte.");
    const noms = f.getAll('placeNom'), familles = f.getAll('placeFamille'), ids = [...D.places.map((x) => x.id), ''], maxs = f.getAll('placeMax');
    const emplacements = noms.map((nom, i) => ({ id: ids[i] || M.nouvelId(), nom: nom.trim(), famille: familles[i], ...maxPlace(maxs[i], familles[i], !ids[i], nom) })).filter((x) => x.nom);
    const retire = D.places.find((x) => !emplacements.some((e) => e.id === x.id) && D.lots.some((l) => l.emplacement === x.id));
    if (retire) throw new Error(`« ${retire.nom} » contient encore du stock : le déplacer d'abord.`);
    if (!emplacements.length) throw new Error('Garder au moins un emplacement.');
    if (!(await exigerPin())) return;
    if (f.get('pin')) await definirPin(f.get('pin'));
    await ecrireMeta('reglages', { ...D.reglages, prenoms, emplacements, joursDLC, joursDDM, sansMachine: !f.has('machine') });
    dire('Réglages enregistrés');
  },
};

// ── Démarrage : premier lancement ──
const champsPin = html`<div class="grille"><label class="champ">Code PIN (4 à 8 chiffres)<input name="pin" type="password" inputmode="numeric" autocomplete="new-password" required></label><label class="champ">Le même code<input name="pin2" type="password" inputmode="numeric" autocomplete="new-password" required></label></div>`;
const pageDemarrage = () => html`<main style="margin:0 auto;max-width:720px"><div class="tete"><h1>Stock Mozaïk</h1></div>
  <form class="carte pile" data-form="demarrage"><h2>Première utilisation</h2><label class="champ">Prénoms de l'équipe <small>séparés par une virgule ; « Étudiant » est ajouté d'office</small><input name="prenoms" required autocomplete="off"></label>${champsPin}
    <p class="aide">Le code est demandé seulement pour supprimer, restaurer et changer les réglages.</p><button class="b fort grand">Commencer</button></form>
  <section><div class="carte rang"><p class="pousse">Reprendre plutôt une sauvegarde existante.</p><button class="b" data-a="restaurer">Restaurer une sauvegarde</button></div></section></main>`;
const cadre = (h) => html`<main style="margin:0 auto;max-width:560px"><div class="tete"><h1>Stock Mozaïk</h1></div>${h}</main>`;
const PHASES = {
  attente: () => cadre(html`<p class="vide" role="status">Chargement…</p>`),
  connexion: () => cadre(html`<form class="carte pile" data-form="connexion"><h2>Se connecter</h2>
    <label class="champ">Adresse e-mail du gîte<input name="email" type="email" autocomplete="username" required></label>
    <label class="champ">Mot de passe<input name="mdp" type="password" autocomplete="current-password" required></label>
    <button class="b fort grand">Se connecter</button><p class="aide">À faire une seule fois par appareil. Internet est nécessaire la première fois.</p></form>`),
  horsligne: () => cadre(html`<div class="carte pile"><h2>Première connexion</h2><p>${S.etat.erreur || 'Pas de connexion internet.'}</p><p>Internet est nécessaire pour recevoir le stock une première fois. Ensuite, l'app fonctionne aussi sans réseau.</p><button class="b fort grand" data-a="reessayer">Réessayer</button></div>`),
  choix: () => {
    const l = S.etat.local, ici = `${accord(l.produits, 'produit')} et ${accord(l.lots, 'lot')} en stock`;
    return cadre(l.partage ? html`<div class="carte pile"><h2>Quelles données garder ?</h2><p>Le stock partagé existe déjà, mais cet appareil contient aussi ses propres données : ${ici}.</p>
      <button class="b fort grand" data-a="utiliserPartage">Utiliser le stock partagé</button><p class="aide">Le bon choix dans presque tous les cas.</p><button class="b danger" data-a="utiliserIci">Garder celles de cet appareil, pour tout le monde</button></div>`
      : html`<div class="carte pile"><h2>Partager les données de cet appareil</h2><p>Cet appareil contient ${ici}. Ce sera le point de départ pour tous les autres appareils.</p><button class="b fort grand" data-a="utiliserIci">Partager ces données</button><p class="aide">Si le bon stock est sur un autre appareil, fermer cette page et commencer par l'autre.</p></div>`);
  },
};
const pagePin = () => html`<main style="margin:0 auto;max-width:720px"><form class="carte pile" data-form="pinSeul"><h2>Choisir un code PIN</h2>${champsPin}<button class="b fort grand">Continuer</button></form></main>`;

// ── Rendu ──
let enAttente = null, rechargerApres = false, tour = 0;
const ROUTES = {
  accueil: pageAccueil, reception: pageReception, bon: pageBon, sortie: () => pageMouvement('Sortie', 'sortir', 'sortie'), perte: () => pageMouvement('Perte ou péremption', 'perdre', 'perte'),
  inventaire: pageInventaire, zone: pageZone, stock: pageStock, cuisine: pageCuisine, degeler: () => pageMouvement('Dégeler', 'degeler', null, 'cuisine'), ouvrir: () => pageMouvement('Ouvrir', 'ouvrir', null, 'cuisine'), plus: pagePlus, temperatures: pageTemperatures, dabord: pageDabord, commande: pageCommande, machine: pageMachine, releve: pageReleve, remplir: () => pageMouvement('Remplir la machine', 'remplir', 'transfert'), catalogue: pageCatalogue, reglages: pageReglages, echange: pageEchange,
};
let dernierHash = null;
async function afficher() {
  const n = ++tour;
  await charger();
  const [nom, arg = ''] = location.hash.replace(/^#\//, '').split('/');
  let route = ROUTES[nom] ? nom : 'accueil';
  if (D.etudiant && ![...MENU_ETUDIANT, 'degeler', 'ouvrir'].includes(route)) route = 'sortie';
  let page;
  if (S.etat.phase !== 'pret') page = PHASES[S.etat.phase]();
  else if (!D.pret) page = pageDemarrage();
  else if (!(await lireMeta('pin'))) page = pagePin();
  else {
    const cuisine = D.etudiant ? 'cuisine' : 'plus';
    const menu = { bon: 'reception', zone: 'inventaire', degeler: cuisine, ouvrir: cuisine }[route] || ((D.etudiant ? MENU_ETUDIANT : MENU).includes(route) ? route : 'plus');
    const perimes = D.lots.filter((l) => D.statut(l) === 'perime').length, manque = D.frigos.filter((x) => !D.temps.some((t) => t.lieu === x.id && M.dateLocale(new Date(t.le)) === D.auj)).length;
    page = html`<div class="cadre"><nav aria-label="Menu principal">${(D.etudiant ? MENU_ETUDIANT : MENU).map((x) => PAGES.find((y) => y[0] === x)).map(([id, t, i]) => html`<a href="#/${id}" ${id === menu ? new Brut('aria-current="page"') : ''}>${icone(i)}${t}${id === 'accueil' && perimes ? html`<span class="badge">${perimes}</span>` : id === 'temperatures' && manque ? html`<span class="badge">${manque}</span>` : ''}</a>`)}</nav>
      <main>${enAttente ? html`<div class="bandeau info"><span class="pousse">Nouvelle version disponible.</span><button class="b" data-a="majApp">Mettre à jour</button></div>` : ''}${await ROUTES[route](decodeURIComponent(arg))}</main></div>`;
  }
  const faux = Math.abs(S.etat.ecart || 0);
  if (faux > 5 * 60e3 && S.etat.phase === 'pret') page = new Brut(page.t.replace('<main>', () => `<main><div class="bandeau rouge">L'heure de cet appareil est fausse d'environ ${faux < 90 * 60e3 ? `${Math.round(faux / 60e3)} minutes` : `${Math.round(faux / 36e5)} heures`}. La corriger dans les paramètres de l'appareil : les dates limites en dépendent.</div>`));
  if (D.etudiant && D.aVerifier.length && S.etat.phase === 'pret') page = new Brut(page.t.replace('<main>', () => `<main><div class="bandeau">Des saisies sont à vérifier. Prévenir le responsable.</div>`));
  if (n !== tour) return; // un affichage plus récent est en cours
  const memePage = dernierHash === location.hash, y = scrollY;
  // Garder ouverts les volets « Traçabilité » lors d'un simple rafraîchissement.
  const ouverts = memePage ? [...document.querySelectorAll('#app .ligne:has(details[open])')].map((x) => x.id) : [];
  $('#app').innerHTML = page;
  ouverts.forEach((id) => { const x = document.getElementById(id)?.querySelector('details'); if (x) x.open = true; });
  scrollTo(0, memePage ? y : 0);
  dernierHash = location.hash;
}

// Reçu d'un autre appareil : on redessine, sauf si quelqu'un est en train d'écrire ou dans une fenêtre.
let aRedessiner = false;
const occupe = () => $('dialog') || [...document.querySelectorAll('[data-form=temperatures] input')].some((i) => i.value.trim()) || document.activeElement?.matches('#app input:not([type=checkbox]), #app select, #app textarea');
const redessiner = () => { aRedessiner = true; if (!occupe()) { aRedessiner = false; afficher(); } };
setInterval(() => { if (aRedessiner && !occupe()) redessiner(); }, 1500);

const occupes = new Set();
async function executer(cle, f) {
  if (occupes.has(cle)) return; // double appui
  occupes.add(cle);
  try { if ((await f()) !== false) await afficher(); }
  catch (e) { console.error(e); dire(e.message || 'Une erreur est survenue.', true); }
  finally { occupes.delete(cle); }
}

const app = $('#app');
let file = Promise.resolve();
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (b?.dataset.a === 'sortieRapide') { // chaque appui compte : on les met à la file
    file = file.then(() => sortieRapide(b.dataset.id, b.dataset.s === 'colis')).then(afficher).catch((err) => { console.error(err); dire(err.message, true); });
    return;
  }
  if (b) executer(b.dataset.a + (b.dataset.id || '') + (b.dataset.s || ''), () => A[b.dataset.a](b.dataset.id, b));
});
app.addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; executer(f.dataset.form, () => FORMS[f.dataset.form](new FormData(f))); });
app.addEventListener('input', (e) => {
  if ('chercher' in e.target.dataset) { const f = M.normaliser(e.target.value); document.querySelectorAll('[data-nom]').forEach((b) => b.classList.toggle('cache', !b.dataset.nom.includes(f))); }
  if (e.target.dataset.filtre) { vue.filtre = e.target.value; $('#grille').innerHTML = grilleProduits(e.target.dataset.filtre); }
});
// Lecteur de codes-barres externe : il « tape » le code puis Entrée.
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.dataset.filtre) return;
  const p = D.actifs.find((x) => M.aLeCode(x, e.target.value));
  if (p) { vue.filtre = ''; executer('scan', () => A[e.target.dataset.filtre](p.id)); }
});
// Champs d'une ligne de bon : enregistrés dès qu'on les quitte.
app.addEventListener('change', async (e) => {
  const { c, id } = e.target.dataset, v = e.target.value;
  try {
    if (e.target.dataset.cmd) {
      const n = e.target.dataset.cmd === 'fournisseur' ? null : exigerNombre(v, 'Quantité', true), p = D.parId.get(id);
      if (n < 0) throw new Error('Une quantité ne peut pas être négative.');
      if (e.target.dataset.cmd === 'seuil') await M.enregistrerProduit({ ...p, seuil: n }, p);
      else await M.noterCommande([id], e.target.dataset.cmd === 'qte' ? { qte: n, le: D.commande[id]?.le || new Date().toISOString(), ignore: null } : { fournisseur: v, le: D.commande[id]?.le || new Date().toISOString(), ignore: null });
      await afficher();
      return;
    }
    if (e.target.dataset.v) {
      vue.stock[e.target.dataset.v] = e.target.type === 'checkbox' ? e.target.checked : v;
      await afficher();
    } else if (c === 'sansDate') {
      const l = bonActif().lignes.find((x) => x.id === id), habituel = D.parId.get(l.produitId)?.typeDate;
      await M.modifierLigne(bonActif().id, id, e.target.checked ? { typeDate: 'aucune', date: null, autres: (l.autres || []).map((a) => ({ ...a, date: null })) } : { typeDate: habituel && habituel !== 'aucune' ? habituel : 'DLC' });
      await afficher();
    } else if (c) {
      const bonId = bonActif().id;
      let champs;
      if (c === 'autreQte' || c === 'autreDate') {
        const autres = structuredClone(bonActif().lignes.find((l) => l.id === id).autres || []);
        if (c === 'autreQte') autres[e.target.dataset.i].qte = exigerNombre(v, 'Quantité', true); else autres[e.target.dataset.i].date = exigerDate(v);
        champs = { autres };
      } else champs = { [c]: c === 'date' ? exigerDate(v) : ['qteRecue', 'recuDetail', 'contenance', 'temperature'].includes(c) ? exigerNombre(v, 'Valeur', true) : v };
      if (c === 'typeDate' && v === 'aucune') champs.date = null;
      if (c === 'qteRecue') { // la quantité choisit elle-même « complet », « partiel » ou « manquant »
        const l = bonActif().lignes.find((x) => x.id === id), n = champs.qteRecue;
        if (n === l.qteCommandee && !l.recuDetail) champs.statut = 'complet';
        else champs.statut = n === 0 && !l.recuDetail ? 'manquant' : 'partiel';
      }
      const bon = await M.modifierLigne(bonId, id, champs);
      D.bons = D.bons.map((b) => (b.id === bon.id ? bon : b));
      const carte = document.getElementById('l-' + id), z = carte && $('[data-infos]', carte);
      if (z) z.innerHTML = infosLigne(bon.lignes.find((l) => l.id === id));
      if (champs.statut && carte) {
        carte.className = `carte ligne ${champs.statut}`;
        carte.querySelectorAll('.statuts [data-s]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === champs.statut));
      }
      const reste = bon.lignes.filter((l) => M.blocageLigne(l, D.parId.get(l.produitId))).length, btn = $('[data-a=cloturer]');
      if (btn) { btn.disabled = reste > 0; btn.textContent = reste ? `Encore ${accord(reste, 'ligne')} à traiter` : 'Clôturer et entrer en stock'; }
    }
  } catch (err) { dire(err.message, true); }
});
addEventListener('hashchange', () => { vue.filtre = ''; vue.ordre = null; groupe = null; document.querySelectorAll('dialog').forEach((d) => d.close()); executer('page' + location.hash, () => {}); });
// Au réveil de la tablette, les alertes doivent être celles du jour.
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('dialog') && (D.auj !== M.dateLocale() || D.lots?.some(M.enCuisine) || D.restes?.length) && !location.hash.startsWith('#/bon')) afficher(); });

// ── Hors ligne et mises à jour ──
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (rechargerApres) location.reload(); });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    const signaler = (w) => { if (w && navigator.serviceWorker.controller) { enAttente = w; if (!$('dialog')) afficher(); } };
    signaler(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => { if (w.state === 'installed') signaler(w); }); });
    // Lecture des dates (environ 24 Mo) : gardée une fois pour toutes, sauf en données mobiles.
    navigator.serviceWorker.ready.then((s) => setTimeout(() => { const c = navigator.connection; if (!c?.saveData && c?.type !== 'cellular') s.active.postMessage('lecture'); }, 8000));
    setInterval(() => r.update().catch(() => {}), 6 * 3600e3);
  }).catch(() => {});
}

// Appareil partagé : le mode Étudiant revient tout seul après 5 minutes sans activité.
const LIBRE = 5 * 60e3;
for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => { if (libreJusqua > Date.now()) libreJusqua = Date.now() + LIBRE; }, { passive: true, capture: true });
setInterval(() => {
  if (!D.modeEtudiant || D.etudiant || Date.now() <= libreJusqua) return;
  personne = null;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  location.hash = '#/sortie';
  afficher();
}, 5000);

// Plusieurs onglets ouverts sur le même appareil : ils se préviennent entre eux.
const onglets = 'BroadcastChannel' in window ? new BroadcastChannel('stock-mozaik') : null;
if (onglets) onglets.onmessage = () => redessiner();

let phaseVue = null, partageLu = false;
S.demarrer({
  surReception: () => { onglets?.postMessage(1); redessiner(); },
  surSaisie: () => onglets?.postMessage(1),
  surEtat: () => {
    if (S.etat.phase !== phaseVue) {
      phaseVue = S.etat.phase;
      afficher().then(() => { if (phaseVue === 'pret' && !partageLu) { partageLu = true; executer('partage', recevoirPartage); } });
    }
    const z = $('[data-synchro]');
    if (z) z.innerHTML = texteSynchro();
  },
});
afficher().catch((e) => { console.error(e); app.innerHTML = html`<p class="vide">Impossible d'ouvrir les données locales : ${e.message}</p>`; });
