// ─────────────────────────────────────────────────────────────
// app.js : l'interface. Elle appelle metier.js et echange.js,
// et n'écrit jamais elle-même dans le stock.
// ─────────────────────────────────────────────────────────────
import { ecrireMeta, lireMeta, mouvementsDepuis, transaction } from './db.js';
import * as M from './metier.js';
import * as E from './echange.js';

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
const pluriel = (n, mot) => (Math.abs(n) < 2 || M.UNITES.includes(mot) || /[sxz]$|^colis$/.test(mot) ? mot : mot + (/eau$/.test(mot) ? 'x' : 's'));
const qte = (n, unite) => `${nf.format(n)} ${pluriel(n, unite)}`;
const champNb = (n) => (n == null ? '' : String(n).replace('.', ','));
const jourFr = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const heure = (iso) => new Date(iso).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' });
const accord = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

const icone = (d) => new Brut(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const PAGES = [
  ['accueil', 'Accueil', '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>'],
  ['reception', 'Réception', '<path d="M2 6h12v11H2zM14 10h4l4 4v3h-8z"/><circle cx="7" cy="18.5" r="2"/><circle cx="18" cy="18.5" r="2"/>'],
  ['sortie', 'Sortie', '<path d="M4 14v6h16v-6M12 15V3M7 8l5-5 5 5"/>'],
  ['perte', 'Perte', '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>'],
  ['inventaire', 'Inventaire', '<path d="M8 4H5v17h14V4h-3M8 2h8v4H8zM8.5 13l2.5 2.5 4.5-5"/>'],
  ['echange', 'Export / Import', '<path d="M7 20V5M3 9l4-4 4 4M17 4v15M13 15l4 4 4-4"/>'],
];

let D = {};             // données lues à chaque affichage
let personne = null;    // { nom, le } : oublié après 5 min d'inactivité
let pinOk = 0;          // heure du dernier code correct
const vue = { filtre: '', zone: '', onglet: 'bons' };
const REGLAGES_DEFAUT = { prenoms: [], zones: M.ZONES_DEFAUT, joursAlerte: 7 };

async function charger() {
  const il30 = new Date(Date.now() - 31 * 864e5).toISOString();
  const [base, mouvements, derniereSauvegarde] = await Promise.all([
    transaction(['produits', 'lots', 'bons', 'reliquats', 'meta'], 'readonly', async (s) => ({
      produits: await s('produits').tous(), lots: await s('lots').tous(), bons: await s('bons').tous(),
      reliquats: await s('reliquats').tous(), reglages: (await s('meta').lire('reglages'))?.valeur,
      inventaires: (await s('meta').lire('inventaires'))?.valeur || {},
    })), mouvementsDepuis(il30), lireMeta('derniereSauvegarde')]);
  D = { ...base, mouvements, derniereSauvegarde, pret: !!base.reglages, auj: M.dateLocale() };
  D.reglages = { ...REGLAGES_DEFAUT, ...base.reglages };
  D.parId = new Map(D.produits.map((p) => [p.id, p]));
  D.actifs = D.produits.filter((p) => !p.archive && p.suivi).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  D.lots = D.lots.filter((l) => l.qte > 0);
  D.lotsDe = (id) => M.trierFefo(D.lots.filter((l) => l.produitId === id));
  D.statut = (l) => M.statutLot(l, D.reglages.joursAlerte, D.auj);
  D.zones = [...new Set([...D.reglages.zones, ...D.actifs.map((p) => p.zone)])];
}

// ── Messages et fenêtres ──
let minuterie;
function dire(message, erreur = false) {
  const t = $('#toast');
  t.textContent = message; t.className = erreur ? 'erreur' : '';
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { t.textContent = ''; }, erreur ? 7000 : 3500);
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
    $('[data-fermer]', d).onclick = () => fermer();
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
  if (personne && Date.now() - personne.le > 5 * 60e3) personne = null;
  return personne?.nom || null;
};
const listeNoms = () => [...D.reglages.prenoms, 'Étudiant'];
const choisirNom = (nom) => { personne = { nom, le: Date.now() }; };
const puces = () => html`<div class="rang" role="group" aria-label="Qui encode ?">${listeNoms().map((n) =>
  html`<button type="button" class="b" data-qui="${n}" aria-pressed="${n === nomActif()}">${n}</button>`)}</div>`;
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
async function exigerPin() {
  if (Date.now() - pinOk < 5 * 60e3) return true;
  return feuille('Code PIN', html`<form class="pile"><p class="doux">Demandé pour les ajustements, imports, suppressions et réglages.</p>
    <input name="pin" type="password" inputmode="numeric" autocomplete="off" aria-label="Code PIN" autofocus>
    <p class="erreur" role="alert"></p><button class="b fort grand">Valider</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const p = await lireMeta('pin');
    if (p.hash !== (await hacher(f.get('pin'), p.sel))) throw new Error('Code incorrect.');
    pinOk = Date.now();
  }));
}

// ── Éléments partagés ──
const LIB_STATUT = { perime: 'Périmé', ddm: 'DDM dépassée', bientot: 'À consommer', acompleter: 'à compléter', ok: '' };
const etiquetteDate = (l) => {
  if (l.typeDate === 'aucune') return html`<span class="tag">Sans date</span>`;
  const s = D.statut(l);
  return html`<span class="tag ${s}">${s === 'perime' ? 'Périmé · ' : ''}${l.typeDate} ${l.date ? jourFr(l.date) : LIB_STATUT.acompleter}</span>`;
};
const champDate = (l = {}, nom = 'date') => html`<label class="champ">Date limite <small>ex. 310127, 31/01 ou 03/2027</small>
  <input name="${nom}" data-date inputmode="numeric" autocomplete="off" value="${jourFr(l.date)}" placeholder="JJMMAA"><span class="aide" data-lu></span></label>`;
const choixType = (v, nom = 'typeDate') => html`<label class="champ">Type de date<select name="${nom}">${[['DLC', 'DLC (à consommer jusqu\'au)'], ['DDM', 'DDM (de préférence avant)'], ['aucune', 'Sans date']]
  .map(([k, t]) => html`<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`)}</select></label>`;
/** Affiche la date comprise pendant la frappe. */
document.addEventListener('input', (e) => {
  if (!e.target.matches?.('[data-date]')) return;
  const d = M.lireDate(e.target.value), z = e.target.parentElement.querySelector('[data-lu]');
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
  <input name="qte" inputmode="decimal" autocomplete="off" aria-label="Quantité en ${unite}" value="${champNb(valeur)}">
  <button type="button" class="b" data-pas="1" aria-label="Plus">+</button></div><p class="aide" style="text-align:center">en ${unite}</p></div>`;
const brancherCompteur = (d, pas, maj) => {
  const i = $('[name=qte]', d);
  d.querySelectorAll('[data-pas]').forEach((b) => {
    b.onclick = () => { i.value = champNb(Math.max(0, M.arr((M.lireNombre(i.value) || 0) + pas * b.dataset.pas))); maj(); };
  });
  i.onfocus = () => i.select();
  i.oninput = maj;
};

/** Choix d'un produit : recherche, scan ou création. */
function choisirProduit({ titre = 'Choisir un produit', creation = null, tousProduits = false } = {}) {
  const liste = (tousProduits ? D.produits.filter((p) => !p.archive) : D.actifs).slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const rendre = (f) => {
    const n = M.normaliser(f);
    const r = liste.filter((p) => !n || M.normaliser(p.nom).includes(n) || p.codesBarres.includes(f.trim()));
    return r.length ? html`${r.map((p) => html`<button type="button" class="b" style="justify-content:flex-start" data-p="${p.id}">${p.nom}<span class="doux petit">${p.zone}${p.suivi ? '' : ' · non suivi'}</span></button>`)}`
      : html`<p class="vide">Aucun produit trouvé.</p>`;
  };
  return feuille(titre, html`<div class="rang"><input class="pousse" type="search" placeholder="Rechercher" aria-label="Rechercher un produit" style="width:auto">
    ${creation ? html`<button class="b fort" data-nouveau>+ Nouveau produit</button>` : ''}</div><div class="pile" data-liste>${rendre('')}</div>`, (d, fermer) => {
    const zone = $('[data-liste]', d);
    $('input', d).oninput = (e) => { zone.innerHTML = rendre(e.target.value); };
    zone.onclick = (e) => { const b = e.target.closest('[data-p]'); if (b) fermer(liste.find((p) => p.id === b.dataset.p)); };
    if (creation) $('[data-nouveau]', d).onclick = async () => { const p = await formProduit(creation); if (p) fermer(p); };
  });
}

function formProduit(init = {}) {
  const p = init.id ? init : M.nouveauProduit({ zone: D.reglages.zones[0], ...init });
  return feuille(init.id ? 'Modifier le produit' : 'Nouveau produit', html`<form class="pile">
    <label class="champ">Nom<input name="nom" required value="${p.nom}" autocomplete="off"></label>
    <div class="grille">
      <label class="champ">Zone<select name="zone">${D.zones.map((z) => html`<option ${z === p.zone ? 'selected' : ''}>${z}</option>`)}</select></label>
      <label class="champ">Unité de stock<select name="unite">${M.UNITES.map((u) => html`<option ${u === p.unite ? 'selected' : ''}>${u}</option>`)}</select></label>
      ${choixType(p.typeDate)}</div>
    <div class="grille">
      <label class="champ">Nom du colis<input name="nomColis" value="${p.nomColis}"></label>
      <label class="champ">Contenu d'un colis<small>en unité de stock</small><input name="contenance" inputmode="decimal" value="${champNb(p.contenance)}"></label>
      <label class="champ">Prix HTVA<small>par unité de stock</small><input name="prixRef" inputmode="decimal" value="${champNb(p.prixRef == null ? null : M.arr(p.prixRef))}"></label></div>
    <div class="grille">
      <label class="champ">Alerte stock bas sous<input name="seuil" inputmode="decimal" value="${champNb(p.seuil)}"></label>
      <label class="champ">Pas des boutons − / +<input name="pas" inputmode="decimal" value="${champNb(p.pas)}"></label>
      <label class="champ">Codes-barres<small>séparés par une virgule</small><input name="codes" inputmode="numeric" value="${p.codesBarres.join(', ')}"></label></div>
    <div class="rang"><label class="coche"><input type="checkbox" name="suivi" ${p.suivi ? 'checked' : ''}>Stock suivi</label>
      <label class="coche"><input type="checkbox" name="favori" ${p.favori ? 'checked' : ''}>En tête des sorties</label></div>
    <p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const nb = (k, nom) => exigerNombre(f.get(k), nom, true);
    const prix = nb('prixRef', 'Prix');
    const maj = {
      ...p, nom: f.get('nom'), zone: f.get('zone'), unite: f.get('unite'), typeDate: f.get('typeDate'),
      nomColis: f.get('nomColis').trim() || 'colis', contenance: nb('contenance', 'Contenu du colis') || null, seuil: nb('seuil', 'Alerte'),
      // Le champ montre un prix arrondi : garder le prix exact s'il n'a pas été touché.
      prixRef: p.prixRef != null && prix === M.arr(p.prixRef) ? p.prixRef : prix, pas: nb('pas', 'Pas') || 1,
      codesBarres: f.get('codes').split(/[\s,;|]+/).filter(Boolean), suivi: f.has('suivi'), favori: f.has('favori'),
    };
    await M.enregistrerProduit(maj);
    await charger();
    return maj;
  }));
}

// ── Scan (facultatif : le bouton n'apparaît que si la tablette le permet) ──
const scanPossible = 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
async function scanner() {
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
  const connu = D.actifs.find((p) => p.codesBarres.includes(code));
  if (connu) return connu;
  const p = await choisirProduit({ titre: `Code ${code} inconnu : à quel produit le lier ?`, creation: { codesBarres: [code] } });
  if (p && !p.codesBarres.includes(code)) { await M.enregistrerProduit({ ...p, codesBarres: [...p.codesBarres, code] }); await charger(); }
  return p;
}

// ── Accueil ──
function pageAccueil() {
  const lots = D.lots.filter((l) => D.parId.get(l.produitId)?.suivi && !D.parId.get(l.produitId).archive);
  const par = (s) => M.trierFefo(lots.filter((l) => D.statut(l) === s));
  const perimes = par('perime'), ddm = par('ddm'), bientot = par('bientot'), acompleter = par('acompleter');
  const mois = D.mouvements.filter((m) => M.dateLocale(new Date(m.ts)).slice(0, 7) === D.auj.slice(0, 7));
  const pertes = M.valeurPertes(mois);
  const attente = D.bons.filter((b) => b.statut !== 'recu');
  const bas = D.actifs.filter((p) => p.seuil != null && M.totalQte(D.lotsDe(p.id).filter((l) => !M.estPerime(l, D.auj))) < p.seuil);
  const recompter = D.actifs.filter((p) => p.aRecompter);
  const ouverts = D.reliquats.filter((r) => r.statut === 'ouvert');
  const ligneLot = (l, boutons) => {
    const p = D.parId.get(l.produitId);
    return html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="nb">${qte(l.qte, p.unite)}</span> · ${p.zone}</div>${etiquetteDate(l)}<div class="rang">${boutons}</div></div>`;
  };
  const jeter = (l) => html`<button class="b" data-a="jeter" data-id="${l.id}">Sortir en perte</button>`;
  const bloc = (titre, liste, f) => (liste.length ? html`<section><h2>${titre} (${liste.length})</h2><div class="carte">${liste.map(f)}</div></section>` : '');
  const rien = ![perimes, ddm, bientot, acompleter, attente, bas, recompter, ouverts].some((x) => x.length);
  return html`${entete('Accueil')}${bandeauSauvegarde()}
    <div class="compteurs">
      <div class="compteur ${perimes.length ? 'rouge' : ''}"><strong>${perimes.length}</strong>Périmés</div>
      <div class="compteur ${bientot.length ? 'orange' : ''}"><strong>${bientot.length}</strong>À consommer sous ${D.reglages.joursAlerte} jours</div>
      <div class="compteur"><strong>${euros(pertes.total)}</strong>Pertes estimées ce mois, HTVA${pertes.sansPrix ? html` <span class="tag alerte">${pertes.sansPrix} sans prix</span>` : ''}</div>
    </div>
    ${!D.actifs.length ? html`<div class="carte pile"><h2>Pour commencer</h2><p>Importer un catalogue, ou créer les premiers produits à la main.</p><div class="rang"><a class="b fort" href="#/echange">Importer un catalogue</a><a class="b" href="#/catalogue">Créer un produit</a></div></div>`
      : rien ? html`<div class="carte vide">Rien à signaler. Tout est en ordre.</div>` : ''}
    ${bloc('Périmés, à retirer', perimes, (l) => ligneLot(l, jeter(l)))}
    ${bloc('Livraisons à pointer', attente, (b) => html`<div class="item"><div class="pousse"><b>${b.fournisseur}</b><br>${b.numero}${b.date ? ` · ${jourFr(b.date)}` : ''}</div><a class="b fort" href="#/bon/${b.id}">Pointer</a></div>`)}
    ${bloc(`À consommer sous ${D.reglages.joursAlerte} jours`, bientot, (l) => ligneLot(l, html`<button class="b" data-a="sortir" data-id="${l.produitId}">Sortir</button>`))}
    ${bloc('DDM dépassée : vérifier avant usage', ddm, (l) => ligneLot(l, html`<button class="b" data-a="garder" data-id="${l.id}">Encore bon</button>${jeter(l)}`))}
    ${bloc('Dates à compléter', acompleter, (l) => ligneLot(l, html`<button class="b" data-a="dater" data-id="${l.id}">Compléter</button>`))}
    ${bloc('Reliquats ouverts', ouverts, (r) => html`<div class="item"><div class="pousse"><b>${r.libelle}</b><br>${qte(r.qteManquante, r.uniteColis)} · ${r.fournisseur}</div><button class="b" data-a="onglet" data-id="reliquats">Traiter</button></div>`)}
    ${bloc('Stock bas', bas, (p) => html`<div class="item"><div class="pousse"><b>${p.nom}</b></div><span class="nb">${qte(M.totalQte(D.lotsDe(p.id).filter((l) => !M.estPerime(l, D.auj))), p.unite)} (seuil ${nf.format(p.seuil)})</span></div>`)}
    ${bloc('À recompter', recompter, (p) => html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="doux">Une sortie a dépassé le stock connu.</span></div><a class="b" href="#/zone/${encodeURIComponent(p.zone)}">Compter</a></div>`)}`;
}

function entete(titre, extra = '') {
  return html`<div class="tete"><h1>${titre}</h1>${extra}<button class="b" data-a="qui">${nomActif() || 'Qui es-tu ?'}</button><a class="b" href="#/reglages">Réglages</a></div>`;
}

function bandeauSauvegarde() {
  const vide = !D.lots.length && !D.mouvements.length;
  const j = D.derniereSauvegarde ? M.joursEntre(M.dateLocale(new Date(D.derniereSauvegarde)), D.auj) : null;
  if (vide || (j !== null && j < 2)) return '';
  return html`<div class="bandeau ${j === null || j >= 7 ? 'rouge' : ''}"><span class="pousse">${j === null ? 'Aucune sauvegarde pour le moment.' : `Dernière sauvegarde : il y a ${accord(j, 'jour')}.`}</span><button class="b" data-a="envoyer">Sauvegarder</button></div>`;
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
      : html`<p class="vide">Aucun bon en attente. Importer un fichier CSV ou JSON.</p>`;
  }
  return html`${entete('Réception et bons')}<div class="rang" style="margin-bottom:16px"><button class="b fort" data-a="importerBon">Importer un bon</button><button class="b" data-a="entree">Entrée sans bon</button></div>
    <div class="rang" style="margin-bottom:14px">${onglet('bons', `En attente (${attente.length})`)}${onglet('reliquats', `Reliquats (${ouverts.length})`)}${onglet('recus', 'Reçus')}</div>${corps}`;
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
    ${recue > 0 && p?.suivi && l.contenance > 0 ? html`<span class="tag complet">Entre en stock : ${qte(M.arr(recue * l.contenance), p.unite)}</span> ` : ''}
    ${recue > 0 && p && !p.suivi ? html`<span class="tag">Non suivi en stock</span> ` : ''}
    ${perime ? html`<span class="tag perime">DLC dépassée : à refuser</span> ` : recue > 0 && p?.suivi !== false && l.typeDate !== 'aucune' ? etiquetteDate({ ...l, verifieLe: null }) : ''}
    ${recue > l.qteCommandee ? html` <span class="tag alerte">Plus que commandé</span>` : ''}`;
};

function carteLigne(l, lecture) {
  const p = D.parId.get(l.produitId);
  const bouton = (s, t, c) => html`<button class="b ${c}" data-a="statut" data-id="${l.id}" data-s="${s}" aria-pressed="${l.statut === s}">${t}</button>`;
  const recu = l.statut === 'complet' || l.statut === 'partiel';
  const champ = (nom, titre, v, mode = 'decimal') => html`<label class="champ">${titre}<input data-c="${nom}" data-id="${l.id}" inputmode="${mode}" autocomplete="off" value="${v ?? ''}"></label>`;
  return html`<div class="carte ligne ${l.statut || ''}" id="l-${l.id}"><div class="rang"><div class="pousse"><h3>${p ? p.nom : l.libelle}</h3>
    <span class="doux petit">${[p && l.libelle, l.reference && `réf. ${l.reference}`].filter(Boolean).join(' · ')}</span></div>
    <b class="nb" style="font-size:1.2rem">${lecture ? `${nf.format(M.qteRecue(l))} / ` : ''}${qte(l.qteCommandee, l.uniteColis)}</b></div>
    ${lecture ? html`<div class="rang" style="margin-top:8px"><span class="tag ${l.statut}">${LIB_LIGNE[l.statut]}</span>${M.qteRecue(l) && l.typeDate !== 'aucune' ? html`<span class="tag">${l.typeDate} ${jourFr(l.date) || 'à compléter'}</span>` : ''}${l.lotFournisseur ? html`<span class="tag">Lot ${l.lotFournisseur}</span>` : ''}${l.temperature != null ? html`<span class="tag">${nf.format(l.temperature)} °C</span>` : ''}${l.commentaire}</div>`
    : html`<div class="statuts">${bouton('complet', 'Reçu complet', 'complet')}${bouton('partiel', 'Partiel', 'partiel')}${bouton('manquant', 'Manquant', 'rouge')}${bouton('refuse', 'Refusé', 'rouge')}</div>
      ${l.statut ? html`<div class="details"><div data-infos>${infosLigne(l)}</div>
        ${!p && recu ? html`<div class="bandeau" style="margin:0"><span class="pousse">Produit inconnu du catalogue</span><button class="b" data-a="associer" data-id="${l.id}">Associer ou créer</button></div>` : ''}
        ${recu ? html`<div class="grille">${l.statut === 'partiel' ? champ('qteRecue', `Quantité reçue (${l.uniteColis})`, champNb(l.qteRecue)) : ''}
          ${p?.suivi !== false ? html`<label class="champ">${l.typeDate === 'DDM' ? 'DDM' : 'DLC'} <small>vide = à compléter</small><input data-c="date" data-date data-id="${l.id}" inputmode="numeric" autocomplete="off" placeholder="JJMMAA" value="${jourFr(l.date)}"><span class="aide" data-lu></span></label>` : ''}
          ${p?.suivi && !l.contenance ? champ('contenance', `Contenu d'un ${l.uniteColis} (${p.unite})`, '') : ''}</div>` : ''}
        ${l.statut === 'refuse' ? champ('commentaire', 'Raison du refus', l.commentaire, 'text') : ''}
        ${recu ? html`<details><summary>Traçabilité et détails</summary><div class="grille">
          <label class="champ">Type de date<select data-c="typeDate" data-id="${l.id}">${['DLC', 'DDM', 'aucune'].map((t) => html`<option ${t === l.typeDate ? 'selected' : ''}>${t}</option>`)}</select></label>
          ${champ('lotFournisseur', 'N° de lot fournisseur', l.lotFournisseur, 'text')}${champ('temperature', 'Température (°C)', champNb(l.temperature), 'text')}
          ${p?.suivi && l.contenance ? champ('contenance', `Contenu d'un ${l.uniteColis} (${p.unite})`, champNb(l.contenance)) : ''}${champ('commentaire', 'Commentaire', l.commentaire, 'text')}
          ${p ? html`<button class="b" data-a="associer" data-id="${l.id}">Changer de produit</button>` : ''}</div></details>` : ''}</div>` : ''}`}</div>`;
}

function pageBon(id) {
  const bon = D.bons.find((b) => b.id === id);
  if (!bon) return html`${entete('Bon introuvable')}<a class="b" href="#/reception">Retour</a>`;
  const lecture = bon.statut === 'recu';
  const restent = bon.lignes.filter((l) => !l.statut).length;
  const soucis = bon.lignes.filter((l) => M.blocageLigne(l, D.parId.get(l.produitId))).length;
  return html`${entete(bon.fournisseur, html`<a class="b" href="#/reception">Retour</a>`)}
    <p style="margin-bottom:14px">${bon.numero}${bon.facture ? ` · facture ${bon.facture}` : ''}${bon.date ? ` · ${jourFr(bon.date)}` : ''} ${lecture ? html`<span class="tag fait">Reçu par ${bon.recuPar}</span>` : ''}</p>
    <div class="pile">${bon.lignes.map((l) => carteLigne(l, lecture))}</div>
    ${lecture ? '' : html`<div class="pied rang">${restent ? html`<button class="b" data-a="toutComplet" data-id="${id}">Le reste est complet (${restent})</button>` : ''}
      <button class="b fort pousse" style="min-height:66px" data-a="cloturer" data-id="${id}" ${soucis ? 'disabled' : ''}>${soucis ? `Encore ${accord(soucis, 'ligne')} à traiter` : 'Clôturer et entrer en stock'}</button></div>`}`;
}

// ── Sortie, perte ──
function grilleProduits(action) {
  const usage = new Map();
  for (const m of D.mouvements) if (m.type === 'sortie' && !m.annule) usage.set(m.produitId, (usage.get(m.produitId) || 0) + 1);
  const f = M.normaliser(vue.filtre);
  const stock = (p) => M.totalQte(D.lotsDe(p.id));
  const liste = D.actifs.filter((p) => (!vue.zone || p.zone === vue.zone) && (!f || M.normaliser(p.nom).includes(f) || p.codesBarres.includes(vue.filtre.trim())) && (action === 'sortir' || stock(p) > 0))
    .sort((a, b) => (stock(b) > 0) - (stock(a) > 0) || b.favori - a.favori || (usage.get(b.id) || 0) - (usage.get(a.id) || 0) || a.nom.localeCompare(b.nom, 'fr'));
  return liste.length ? html`<div class="tuiles">${liste.map((p) => {
    const tous = D.lotsDe(p.id), bons = tous.filter((l) => !M.estPerime(l, D.auj));
    const lots = action === 'sortir' ? bons : tous, q = M.totalQte(lots);
    return html`<button class="tuile ${q ? '' : 'zero'}" data-a="${action}" data-id="${p.id}"><b>${p.nom}</b>${lots[0] ? etiquetteDate(lots[0]) : ''}${action === 'sortir' && bons.length < tous.length ? html`<span class="tag perime">+ des périmés à retirer</span>` : ''}<span class="q nb">${q ? qte(q, p.unite) : 'Épuisé'}</span></button>`;
  })}</div>` : html`<p class="vide">Aucun produit à afficher.</p>`;
}

function dernieresSaisies(type) {
  const ops = new Map();
  for (const m of D.mouvements) if (M.dateLocale(new Date(m.ts)) === D.auj) ops.set(m.operationId, [...(ops.get(m.operationId) || []), m]);
  const liste = [...ops.values()].filter((o) => o.some((m) => m.type === type)).sort((a, b) => b[0].ts.localeCompare(a[0].ts)).slice(0, 5);
  return liste.length ? html`<section><h2>Dernières saisies du jour</h2><div class="carte">${liste.map((o) => {
    const p = D.parId.get(o[0].produitId), q = -o.filter((m) => m.type === type).reduce((t, m) => t + m.qte, 0);
    return html`<div class="item"><div class="pousse"><b>${p.nom}</b> · ${qte(M.arr(q), p.unite)}<br><span class="doux">${o[0].par} à ${heure(o[0].ts)}</span></div>${o[0].annule ? html`<span class="tag">Annulé</span>` : html`<button class="b" data-a="annuler" data-id="${o[0].operationId}">Annuler</button>`}</div>`;
  })}</div></section>` : '';
}

const pageMouvement = (titre, action, type) => html`${entete(titre)}
  <div class="rang" style="margin-bottom:12px"><input class="pousse" style="width:auto" type="search" data-filtre="${action}" placeholder="Rechercher un produit" aria-label="Rechercher un produit" value="${vue.filtre}">${scanPossible ? html`<button class="b" data-a="scan" data-id="${action}">Scanner</button>` : ''}</div>
  <div class="rang" style="margin-bottom:14px">${['', ...D.zones].map((z) => html`<button class="b" data-a="zone" data-id="${z}" aria-pressed="${vue.zone === z}">${z || 'Tout'}</button>`)}</div>
  <div id="grille">${grilleProduits(action)}</div>${dernieresSaisies(type)}`;

function feuilleSortie(p) {
  const lots = D.lotsDe(p.id), bons = lots.filter((l) => !M.estPerime(l, D.auj));
  const dispo = M.totalQte(bons);
  let lotId = null;
  return feuille(p.nom, html`<form class="pile"><p class="nb">En stock : <b>${qte(dispo, p.unite)}</b> · ${p.zone}</p>
    ${lots.length > bons.length ? html`<div class="bandeau rouge" style="margin:0">Des unités périmées sont en rayon : ne pas les utiliser.</div>` : ''}
    <div class="bandeau info" style="margin:0" data-recap></div>
    ${compteurQte(p.pas, p.unite)}
    ${p.contenance > 1 ? html`<button type="button" class="b" data-colis>Un ${p.nomColis} entier (${qte(p.contenance, p.unite)})</button>` : ''}
    ${bons.length > 1 ? html`<details><summary>Prendre un autre lot</summary><div class="rang">${bons.map((l) => html`<button type="button" class="b" data-lot="${l.id}" aria-pressed="false">${jourFr(l.date) || 'Sans date'} · ${qte(l.qte, p.unite)}</button>`)}</div></details>` : ''}
    ${puces()}<p class="erreur" role="alert"></p><button class="b fort grand" data-ok>Sortir</button></form>`, (d, fermer) => {
    const maj = () => {
      const q = M.lireNombre($('[name=qte]', d).value) || 0;
      const a = M.allouer(lots, q, { lotId, auj: D.auj });
      const texte = a.prises.map((x) => `${qte(x.qte, p.unite)} ${x.lot.date ? `daté du ${jourFr(x.lot.date)}` : 'sans date connue'}`).join(', puis ');
      $('[data-recap]', d).textContent = [texte && `Prendre ${texte}.`, a.manque && `${qte(a.manque, p.unite)} de plus que le stock connu.`].filter(Boolean).join(' ') || 'Choisir une quantité.';
      const b = $('[data-ok]', d);
      b.textContent = a.manque && !a.perimes ? `Sortir quand même ${qte(q, p.unite)}` : `Sortir ${qte(q, p.unite)}`;
      b.disabled = !(q > 0) || (a.manque > 0 && a.perimes > 0);
      if (a.manque && a.perimes) $('[data-recap]', d).textContent += ' Sortir d\'abord les périmés en perte.';
    };
    brancherCompteur(d, p.pas, maj); brancherPuces(d); maj();
    const c = $('[data-colis]', d);
    if (c) c.onclick = () => { $('[name=qte]', d).value = champNb(p.contenance); maj(); };
    d.querySelectorAll('[data-lot]').forEach((b) => {
      b.onclick = () => { lotId = lotId === b.dataset.lot ? null : b.dataset.lot; d.querySelectorAll('[data-lot]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.lot === lotId)); maj(); };
    });
    soumettre(d, fermer, async (f) => {
      if (!nomActif()) throw new Error('Choisir un prénom.');
      const q = exigerNombre(f.get('qte'), 'Quantité');
      choisirNom(nomActif());
      await M.sortir({ produitId: p.id, qte: q, par: nomActif(), lotId, forcer: true });
      dire(`Sorti : ${qte(q, p.unite)} ${p.nom}`);
    });
  });
}

function feuillePerte(p, lotInitial) {
  const lots = D.lotsDe(p.id);
  let lot = lots.find((l) => l.id === lotInitial) || lots[0];
  let motif = D.statut(lot) === 'perime' ? 'perime' : null;
  return feuille(`Perte : ${p.nom}`, html`<form class="pile">
    <div><b>Quel lot ?</b><div class="rang" style="margin-top:6px">${lots.map((l) => html`<button type="button" class="b" data-lot="${l.id}">${l.typeDate === 'aucune' ? 'Sans date' : jourFr(l.date) || 'Date à compléter'} · ${qte(l.qte, p.unite)}</button>`)}</div></div>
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
  const colis = r ? r.uniteColis : p.nomColis;
  return feuille(`${r ? 'Relivraison' : 'Entrée'} : ${p.nom}`, html`<form class="pile"><div class="grille">
    <label class="champ">Quantité<input name="qte" inputmode="decimal" value="${r ? champNb(r.qteManquante) : ''}" autofocus></label>
    ${r ? html`<p>${colis}</p>` : html`<label class="champ">Compté en<select name="en"><option value="u">${p.unite}</option>${p.contenance > 1 ? html`<option value="c" selected>${colis} de ${qte(p.contenance, p.unite)}</option>` : ''}</select></label>`}
    ${r && p.suivi ? html`<label class="champ">Contenu d'un ${colis} (${p.unite})<input name="contenance" inputmode="decimal" value="${champNb(contenance)}"></label>` : ''}</div>
    ${p.suivi ? html`<div class="grille">${choixType(p.typeDate)}${champDate()}</div><p class="aide">Date inconnue : laisser vide, elle sera rappelée à l'accueil.</p>` : ''}
    <div class="grille">${r ? '' : html`<label class="champ">Prix HTVA par ${p.unite}<small>vide = prix du catalogue</small><input name="prix" inputmode="decimal" placeholder="${champNb(p.prixRef == null ? null : M.arr(p.prixRef))}"></label>`}
      <label class="champ">N° de lot<input name="lot" autocomplete="off"></label><label class="champ">Température (°C)<input name="temp" autocomplete="off"></label></div>
    <p class="erreur" role="alert"></p><button class="b fort grand">Entrer en stock</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const q = exigerNombre(f.get('qte'), 'Quantité');
    const infos = {
      par, produitId: p.id, typeDate: f.get('typeDate') || p.typeDate, date: exigerDate(f.get('date')),
      lotFournisseur: f.get('lot'), temperature: exigerNombre(f.get('temp'), 'Température', true),
    };
    if (r) await M.relivrerReliquat({ ...infos, id: r.id, qteColis: q, contenance: p.suivi ? exigerNombre(f.get('contenance'), 'Contenu du colis') : r.contenance });
    else await M.entrer({ ...infos, qte: f.get('en') === 'c' ? q * p.contenance : q, prixUnitaire: exigerNombre(f.get('prix'), 'Prix', true) });
    dire(`${p.nom} : entrée enregistrée`);
  }));
}

const feuilleDate = (l) => feuille(`Date : ${D.parId.get(l.produitId).nom}`, html`<form class="pile">${choixType(l.typeDate)}${champDate(l)}<p class="erreur" role="alert"></p><button class="b fort grand">Enregistrer</button></form>`,
  (d, fermer) => soumettre(d, fermer, async (f) => {
    const typeDate = f.get('typeDate'), date = exigerDate(f.get('date'));
    if (typeDate !== 'aucune' && !date) throw new Error('Saisir une date.');
    await M.modifierLot(l.id, { typeDate, date: typeDate === 'aucune' ? null : date, verifieLe: null });
  }));

// ── Inventaire ──
function pageInventaire() {
  const zones = D.zones.map((z) => ({ z, n: D.actifs.filter((p) => p.zone === z).length, der: D.inventaires[z], rec: D.actifs.some((p) => p.zone === z && p.aRecompter) })).filter((x) => x.n);
  const prochaine = [...zones].sort((a, b) => b.rec - a.rec || (a.der?.le || '').localeCompare(b.der?.le || ''))[0];
  return html`${entete('Inventaire et ajustement', html`<a class="b" href="#/catalogue">Catalogue</a>`)}
    <p style="margin-bottom:14px">Compter une zone par semaine suffit pour garder un stock juste.</p>
    <div class="pile">${zones.length ? zones.map((x) => html`<div class="carte rang"><div class="pousse"><h2>${x.z}</h2>${accord(x.n, 'produit')} · ${x.der ? `compté le ${jourFr(x.der.le)} par ${x.der.par}, ${accord(x.der.ecarts, 'écart')}` : 'jamais compté'}</div>
      ${x === prochaine ? html`<span class="tag alerte">À compter en premier</span>` : ''}<a class="b ${x === prochaine ? 'fort' : ''}" href="#/zone/${encodeURIComponent(x.z)}">Compter</a></div>`) : html`<p class="vide">Le catalogue est vide.</p>`}</div>`;
}

let brouillon = null;
async function pageZone(z) {
  brouillon = await lireMeta('brouillonInventaire');
  if (brouillon?.zone !== z || M.dateLocale(new Date(brouillon.le)) !== D.auj) brouillon = { zone: z, le: Date.now(), comptes: {} };
  const liste = D.actifs.filter((p) => p.zone === z);
  return html`${entete(`Compter : ${z}`, html`<a class="b" href="#/inventaire">Retour</a>`)}
    <p style="margin-bottom:14px">Indiquer ce qu'il y a réellement, périmés compris. Un produit laissé vide n'est pas modifié.</p>
    <div class="carte">${liste.map((p) => {
      const t = M.totalQte(D.lotsDe(p.id)), c = brouillon.comptes[p.id];
      return html`<div class="item"><div class="pousse"><b>${p.nom}</b><br><span class="doux nb">Stock connu : ${qte(t, p.unite)}</span></div>
        <button class="b" data-a="juste" data-id="${p.id}">C'est juste</button><input style="width:120px;text-align:center;font-weight:700" data-compte="${p.id}" inputmode="decimal" autocomplete="off" aria-label="Quantité comptée, ${p.nom}" value="${champNb(c?.compte)}"><span style="width:2.2em">${p.unite}</span></div>`;
    })}</div>
    <div class="pied"><button class="b fort grand" data-a="validerZone" data-id="${z}">Valider l'inventaire</button></div>`;
}
const noterCompte = async (id, compte) => {
  if (compte === null) delete brouillon.comptes[id];
  else brouillon.comptes[id] = { compte, theorique: M.totalQte(D.lotsDe(id)) };
  await ecrireMeta('brouillonInventaire', brouillon);
};

// ── Catalogue, réglages, échanges ──
const pageCatalogue = () => html`${entete('Catalogue', html`<button class="b fort" data-a="nouveauProduit">+ Nouveau produit</button>`)}
  ${D.produits.some((p) => !p.archive) ? html`<div class="carte">${D.produits.filter((p) => !p.archive).sort((a, b) => a.nom.localeCompare(b.nom, 'fr')).map((p) => html`<div class="item"><div class="pousse"><b>${p.nom}</b> ${p.suivi ? '' : html`<span class="tag">Non suivi</span>`}<br><span class="doux">${p.zone} · ${p.unite}${p.contenance ? ` · ${p.nomColis} de ${nf.format(p.contenance)}` : ''}${p.prixRef != null ? ` · ${euros(p.prixRef)}` : ''}</span></div>
    ${p.suivi ? html`<button class="b" data-a="lots" data-id="${p.id}">Lots (${D.lotsDe(p.id).length})</button>` : ''}<button class="b" data-a="modifierProduit" data-id="${p.id}">Modifier</button><button class="b" data-a="archiver" data-id="${p.id}">Retirer</button></div>`)}</div>` : html`<p class="vide">Catalogue vide. Importer un fichier depuis Export / Import, ou créer un produit.</p>`}`;

const pageReglages = () => html`${entete('Réglages', html`<a class="b" href="#/catalogue">Catalogue</a>`)}
  <form class="carte pile" data-form="reglages"><label class="champ">Prénoms <small>séparés par une virgule ; « Étudiant » est ajouté d'office</small><input name="prenoms" value="${D.reglages.prenoms.join(', ')}"></label>
    <label class="champ">Zones de rangement <small>séparées par une virgule</small><input name="zones" value="${D.reglages.zones.join(', ')}"></label>
    <label class="champ">Alerte « à consommer » (jours)<input name="jours" inputmode="numeric" value="${D.reglages.joursAlerte}"></label>
    <label class="champ">Nouveau code PIN <small>laisser vide pour le garder</small><input name="pin" type="password" inputmode="numeric" autocomplete="new-password"></label>
    <button class="b fort">Enregistrer</button></form>
  <section><h2>Après les essais</h2><div class="carte rang"><p class="pousse">Efface lots, mouvements, bons et reliquats. Garde le catalogue et les réglages.</p><button class="b danger" data-a="vider">Remettre le stock à zéro</button></div></section>`;

async function pageEchange() {
  const copie = await E.lireInstantane();
  const j = D.derniereSauvegarde;
  return html`${entete('Export / Import')}
    <section><h2>Sauvegarde complète</h2><div class="carte pile"><p>Dernière sauvegarde : <b>${j ? `${jourFr(M.dateLocale(new Date(j)))} à ${heure(j)}` : 'jamais'}</b></p>
      <div class="rang"><button class="b fort pousse" data-a="envoyer">Envoyer vers Drive ou par mail</button><button class="b pousse" data-a="telecharger">Enregistrer sur la tablette</button></div>
      <p class="aide">Une copie gardée seulement sur la tablette est perdue avec elle.</p></div></section>
    <section><h2>Importer</h2><div class="carte rang"><button class="b" data-a="importerBon">Bon de livraison</button><button class="b" data-a="importerCatalogue">Catalogue</button><button class="b" data-a="restaurer">Restaurer une sauvegarde</button>
      ${copie ? html`<button class="b" data-a="annulerRestauration">Revenir à l'état du ${jourFr(M.dateLocale(new Date(copie.creeLe)))} ${heure(copie.creeLe)}</button>` : ''}</div></section>
    <section><h2>Tableaux pour Excel (CSV)</h2><div class="carte rang">${[['stock', 'Stock actuel'], ['mouvements', 'Mouvements'], ['pertes', 'Pertes'], ['reliquats', 'Reliquats'], ['catalogue', 'Catalogue']].map(([k, t]) => html`<button class="b" data-a="csv" data-id="${k}">${t}</button>`)}</div></section>
    <section><h2>Fichiers d'exemple</h2><div class="carte rang"><a class="b" href="exemple-catalogue.csv" download>Catalogue CSV</a><a class="b" href="exemple-bon.csv" download>Bon CSV</a><a class="b" href="exemple-bon.json" download>Bon JSON</a></div></section>`;
}

// ── Fichiers ──
const lireFichier = () => new Promise((resolve) => {
  const i = document.createElement('input');
  i.type = 'file'; // pas de filtre : Android masque parfois les .csv et .json
  i.onchange = async () => resolve(i.files[0] ? E.decoder(await i.files[0].arrayBuffer()) : null);
  i.oncancel = () => resolve(null);
  i.click();
});
function telecharger(texte, nom, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texte], { type }));
  a.download = nom; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
const horodatage = () => `${D.auj}-${new Date().toTimeString().slice(0, 5).replace(':', 'h')}`;

async function importerBons(texte) {
  const bons = E.lireBons(texte, D.produits);
  let ok = 0;
  for (const bon of bons) {
    const connus = await transaction(['bons'], 'readonly', (s) => s('bons').tous());
    const d = M.chercherDoublon(bon, connus);
    if (d?.bloquant) {
      await confirmer('Bon déjà importé', `Le bon ${bon.numero} de ${bon.fournisseur} existe déjà (${d.bon.statut === 'recu' ? `reçu le ${jourFr(d.bon.recuLe)}` : 'en attente'}). Il n'a pas été importé une deuxième fois.`, 'Compris');
      continue;
    }
    if (d && !(await confirmer('Bon peut-être en double', `Le bon ${bon.numero} de ${bon.fournisseur} ressemble au bon ${d.bon.numero} de ${d.bon.fournisseur} : même numéro ou même contenu. L'importer quand même ?`, 'Importer quand même'))) continue;
    await M.ajouterBon(bon);
    ok++;
  }
  vue.onglet = 'bons';
  location.hash = '#/reception';
  if (ok) dire(`${accord(ok, 'bon')} importé${ok > 1 ? 's' : ''}`);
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
    if (action === 'perdre' && !D.lotsDe(p.id).length) throw new Error(`${p.nom} : aucun stock.`);
    await A[action](p.id);
  },
  entree: async () => { const p = await choisirProduit({ creation: {} }); if (p) await feuilleEntree(p); },
  importerBon: async () => { if (await exigerPin()) { const t = await lireFichier(); if (t) await importerBons(t); } },
  supprimerBon: async (id) => { if (await exigerPin() && await confirmer('Supprimer ce bon ?', "Le pointage en cours sera perdu. Le stock n'est pas touché.", 'Supprimer', true)) await M.supprimerBon(id); },
  statut: (id, b) => M.modifierLigne(bonActif().id, id, { statut: b.dataset.s }),
  associer: async (id) => {
    const bon = bonActif(), l = bon.lignes.find((x) => x.id === id);
    const p = await choisirProduit({ titre: `Associer « ${l.libelle} »`, tousProduits: true, creation: {
      nom: l.libelle.charAt(0) + l.libelle.slice(1).toLowerCase().replace(/(\d)l\b/g, '$1L'), unite: l.uniteStock || 'pce', nomColis: l.uniteColis, contenance: l.contenanceBon,
      typeDate: l.typeDateBon || 'DLC', codesBarres: l.codeBarre ? [l.codeBarre] : [], prixRef: l.prixColis != null && l.contenanceBon ? l.prixColis / l.contenanceBon : null } });
    if (p) await M.modifierLigne(bon.id, id, M.champsAssociation(l, p));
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
    await M.cloturerReception(id, par);
    const n = bon.lignes.filter((l) => M.qteRecue(l) < l.qteCommandee).length;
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
  juste: async (id) => { const t = M.totalQte(D.lotsDe(id)); $(`[data-compte="${id}"]`).value = champNb(t); await noterCompte(id, t); return false; },
  validerZone: async (z) => {
    const mauvais = [...document.querySelectorAll('[data-compte]')].filter((i) => i.value.trim() && !(M.lireNombre(i.value) >= 0));
    if (mauvais.length) { mauvais[0].focus(); throw new Error('Une quantité comptée est illisible.'); }
    const c = Object.entries(brouillon.comptes).map(([produitId, x]) => ({ produitId, ...x }));
    if (!c.length) throw new Error("Aucun produit compté.");
    const ecarts = c.filter((x) => x.compte !== x.theorique);
    const detail = ecarts.map((x) => { const p = D.parId.get(x.produitId), d = M.arr(x.compte - x.theorique); return `${p.nom} ${d > 0 ? '+' : ''}${qte(d, p.unite)}`; }).join(', ');
    if (!(await confirmer('Valider le comptage ?', `${accord(c.length, 'produit')} compté${c.length > 1 ? 's' : ''}. ${ecarts.length ? `Ajustements : ${detail}.` : 'Aucun écart.'}`))) return false;
    if (!(await exigerPin())) return false;
    const par = await exigerPersonne();
    if (!par) return false;
    await M.validerInventaire(z, c, par);
    dire('Inventaire enregistré');
    location.hash = '#/inventaire';
  },
  nouveauProduit: () => formProduit(),
  modifierProduit: async (id) => { if (await exigerPin()) await formProduit(D.parId.get(id)); },
  archiver: async (id) => { if (await exigerPin() && await confirmer('Retirer ce produit ?', `${D.parId.get(id).nom} disparaît des écrans. Son historique est conservé.`, 'Retirer', true)) await M.archiverProduit(id); },
  lots: async (id) => {
    const p = D.parId.get(id);
    const lot = await feuille(`Lots : ${p.nom}`, html`${D.lotsDe(id).length ? D.lotsDe(id).map((l) => html`<div class="item"><div class="pousse"><b class="nb">${qte(l.qte, p.unite)}</b> ${etiquetteDate(l)}<br><span class="doux">Entré le ${jourFr(M.dateLocale(new Date(l.entreeLe)))}${l.lotFournisseur ? ` · lot ${l.lotFournisseur}` : ''}${l.prixUnitaire != null ? ` · ${euros(l.prixUnitaire)}/${p.unite}${l.prixEstime ? ' estimé' : ''}` : ''}</span></div><button class="b" data-l="${l.id}">Changer la date</button></div>`) : html`<p class="vide">Aucun lot en stock.</p>`}`,
      (d, fermer) => d.querySelectorAll('[data-l]').forEach((b) => { b.onclick = () => fermer(b.dataset.l); }));
    if (lot && lot !== true) await A.dater(lot);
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
    if (D.pret && !(await exigerPin())) return;
    const t = await lireFichier();
    if (t) { const r = await E.importerCatalogue(t); dire(`Catalogue : ${accord(r.ajoutes, 'ajout')}, ${accord(r.modifies, 'mise')} à jour`); }
  },
  restaurer: async () => {
    if (D.pret && !(await exigerPin())) return;
    const t = await lireFichier();
    if (!t) return;
    const s = E.lireSauvegarde(t);
    if (await confirmer('Remplacer toutes les données ?', `Sauvegarde du ${new Date(s.creeLe).toLocaleString('fr-BE')} : ${accord(s.donnees.produits.length, 'produit')}, ${accord(s.donnees.mouvements.length, 'mouvement')}. Les données actuelles de la tablette seront remplacées.`, 'Remplacer', true)) {
      await E.restaurer(s); location.hash = '#/accueil'; dire('Sauvegarde restaurée');
    }
  },
  annulerRestauration: async () => {
    if (!(await exigerPin()) || !(await confirmer("Revenir à l'état précédent ?", 'Tout ce qui a été encodé depuis sera remplacé.', 'Revenir', true))) return;
    await E.restaurer(E.lireSauvegarde((await E.lireInstantane()).texte)); dire('État précédent rétabli');
  },
  vider: async () => { if (await exigerPin() && await confirmer('Remettre le stock à zéro ?', 'Lots, mouvements, bons et reliquats seront effacés. Un retour en arrière reste possible dans Export / Import.', 'Tout effacer', true)) { await E.viderStock(); location.hash = '#/accueil'; dire('Stock remis à zéro'); } },
  majApp: () => { rechargerApres = true; enAttente?.postMessage('activer'); return false; },
};

const decouper = (t) => [...new Set(String(t).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
const FORMS = {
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
    const zones = decouper(f.get('zones')), prenoms = decouper(f.get('prenoms')).filter((x) => x !== 'Étudiant'), joursAlerte = M.lireNombre(f.get('jours'));
    if (!zones.length || !(joursAlerte >= 0)) throw new Error('Vérifier les zones et le nombre de jours.');
    if (!(await exigerPin())) return;
    if (f.get('pin')) await definirPin(f.get('pin'));
    await ecrireMeta('reglages', { ...D.reglages, prenoms, zones, joursAlerte });
    dire('Réglages enregistrés');
  },
};

// ── Démarrage : premier lancement ──
const champsPin = html`<div class="grille"><label class="champ">Code PIN (4 à 8 chiffres)<input name="pin" type="password" inputmode="numeric" autocomplete="new-password" required></label><label class="champ">Le même code<input name="pin2" type="password" inputmode="numeric" autocomplete="new-password" required></label></div>`;
const pageDemarrage = () => html`<main style="margin:0 auto;max-width:720px"><div class="tete"><h1>Stock Mozaïk</h1></div>
  <form class="carte pile" data-form="demarrage"><h2>Première utilisation</h2><label class="champ">Prénoms de l'équipe <small>séparés par une virgule ; « Étudiant » est ajouté d'office</small><input name="prenoms" required autocomplete="off"></label>${champsPin}
    <p class="aide">Le code évite les erreurs : il est demandé pour les ajustements, imports et suppressions.</p><button class="b fort grand">Commencer</button></form>
  <section><div class="carte rang"><p class="pousse">Nouvelle tablette ? Reprendre une sauvegarde existante.</p><button class="b" data-a="restaurer">Restaurer une sauvegarde</button></div></section></main>`;
const pagePin = () => html`<main style="margin:0 auto;max-width:720px"><form class="carte pile" data-form="pinSeul"><h2>Choisir un code PIN pour cette tablette</h2>${champsPin}<button class="b fort grand">Continuer</button></form></main>`;

// ── Rendu ──
let enAttente = null, rechargerApres = false, tour = 0;
const ROUTES = {
  accueil: pageAccueil, reception: pageReception, bon: pageBon, sortie: () => pageMouvement('Sortie', 'sortir', 'sortie'), perte: () => pageMouvement('Perte ou péremption', 'perdre', 'perte'),
  inventaire: pageInventaire, zone: pageZone, catalogue: pageCatalogue, reglages: pageReglages, echange: pageEchange,
};
let dernierHash = null;
async function afficher() {
  const n = ++tour;
  await charger();
  const [nom, arg = ''] = location.hash.replace(/^#\//, '').split('/');
  const route = ROUTES[nom] ? nom : 'accueil';
  let page;
  if (!D.pret) page = pageDemarrage();
  else if (!(await lireMeta('pin'))) page = pagePin();
  else {
    const menu = { bon: 'reception', zone: 'inventaire', catalogue: 'inventaire' }[route] || route;
    const perimes = D.lots.filter((l) => D.statut(l) === 'perime').length;
    page = html`<div class="cadre"><nav aria-label="Menu principal">${PAGES.map(([id, t, i]) => html`<a href="#/${id}" ${id === menu ? new Brut('aria-current="page"') : ''}>${icone(i)}${t}${id === 'accueil' && perimes ? html`<span class="badge">${perimes}</span>` : ''}</a>`)}</nav>
      <main>${enAttente ? html`<div class="bandeau info"><span class="pousse">Nouvelle version disponible.</span><button class="b" data-a="majApp">Mettre à jour</button></div>` : ''}${await ROUTES[route](decodeURIComponent(arg))}</main></div>`;
  }
  if (n !== tour) return; // un affichage plus récent est en cours
  const memePage = dernierHash === location.hash, y = scrollY;
  // Garder ouverts les volets « Traçabilité » lors d'un simple rafraîchissement.
  const ouverts = memePage ? [...document.querySelectorAll('#app .ligne:has(details[open])')].map((x) => x.id) : [];
  $('#app').innerHTML = page;
  ouverts.forEach((id) => { const x = document.getElementById(id)?.querySelector('details'); if (x) x.open = true; });
  scrollTo(0, memePage ? y : 0);
  dernierHash = location.hash;
}

const occupes = new Set();
async function executer(cle, f) {
  if (occupes.has(cle)) return; // double appui
  occupes.add(cle);
  try { if ((await f()) !== false) await afficher(); }
  catch (e) { console.error(e); dire(e.message || 'Une erreur est survenue.', true); }
  finally { occupes.delete(cle); }
}

const app = $('#app');
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (b) executer(b.dataset.a + (b.dataset.id || '') + (b.dataset.s || ''), () => A[b.dataset.a](b.dataset.id, b));
});
app.addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; executer(f.dataset.form, () => FORMS[f.dataset.form](new FormData(f))); });
app.addEventListener('input', (e) => {
  if (e.target.dataset.filtre) { vue.filtre = e.target.value; $('#grille').innerHTML = grilleProduits(e.target.dataset.filtre); }
});
// Lecteur de codes-barres externe : il « tape » le code puis Entrée.
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.dataset.filtre) return;
  const p = D.actifs.find((x) => x.codesBarres.includes(e.target.value.trim()));
  if (p) { vue.filtre = ''; executer('scan', () => A[e.target.dataset.filtre](p.id)); }
});
// Champs d'une ligne de bon : enregistrés dès qu'on les quitte.
app.addEventListener('change', async (e) => {
  const { c, id, compte } = e.target.dataset, v = e.target.value;
  try {
    if (compte) {
      const n = exigerNombre(v, 'Quantité', true);
      if (n !== null && n < 0) throw new Error('Quantité : nombre non valide.');
      await noterCompte(compte, n);
    } else if (c) {
      const bonId = bonActif().id;
      const valeur = c === 'date' ? exigerDate(v) : ['qteRecue', 'contenance', 'temperature'].includes(c) ? exigerNombre(v, 'Valeur', true) : v;
      const champs = { [c]: valeur };
      if (c === 'typeDate' && v === 'aucune') champs.date = null;
      const bon = await M.modifierLigne(bonId, id, champs);
      D.bons = D.bons.map((b) => (b.id === bon.id ? bon : b));
      const carte = document.getElementById('l-' + id), z = carte && $('[data-infos]', carte);
      if (z) z.innerHTML = infosLigne(bon.lignes.find((l) => l.id === id));
      const reste = bon.lignes.filter((l) => M.blocageLigne(l, D.parId.get(l.produitId))).length, btn = $('[data-a=cloturer]');
      if (btn) { btn.disabled = reste > 0; btn.textContent = reste ? `Encore ${accord(reste, 'ligne')} à traiter` : 'Clôturer et entrer en stock'; }
    }
  } catch (err) { dire(err.message, true); }
});
addEventListener('hashchange', () => { vue.filtre = ''; document.querySelectorAll('dialog').forEach((d) => d.close()); executer('page' + location.hash, () => {}); });
// Au réveil de la tablette, les alertes doivent être celles du jour.
document.addEventListener('visibilitychange', () => { if (!document.hidden && D.auj !== M.dateLocale() && !$('dialog')) afficher(); });

// ── Hors ligne et mises à jour ──
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (rechargerApres) location.reload(); });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    const signaler = (w) => { if (w && navigator.serviceWorker.controller) { enAttente = w; if (!$('dialog')) afficher(); } };
    signaler(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => { if (w.state === 'installed') signaler(w); }); });
    setInterval(() => r.update().catch(() => {}), 6 * 3600e3);
  }).catch(() => {});
}

afficher().catch((e) => { console.error(e); app.innerHTML = html`<p class="vide">Impossible d'ouvrir les données locales : ${e.message}</p>`; });
