// ─────────────────────────────────────────────────────────────
// fournisseurs.js : lit les documents tels que les grossistes les envoient.
// Un lecteur par fournisseur. Si un grossiste change sa mise en page,
// c'est ici (et seulement ici) qu'il faut corriger.
// Chaque document lu est contrôlé : somme des lignes = total imprimé.
// ─────────────────────────────────────────────────────────────
import { arr, lireDate, lireNombre, normaliser } from './metier.js';

const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const nb = lireNombre;
const point = (t) => Number(String(t).replace(/[\s,]/g, '')); // nombres écrits 1,234.56

// ── PDF → rangées de texte { y, page, cases: [{ x, t }], texte } ──
export async function lirePdf(octets) {
  const pdfjs = await import('./pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.js', import.meta.url).href;
  const tache = pdfjs.getDocument({ data: new Uint8Array(octets), isEvalSupported: false, verbosity: 0 });
  const doc = await tache.promise;
  const rangees = [];
  for (let page = 1; page <= doc.numPages; page++) {
    const p = await doc.getPage(page);
    const vue = p.getViewport({ scale: 1 }); // tient compte des pages tournées (factures Bidfood)
    const mots = (await p.getTextContent()).items.filter((i) => i.str?.trim()).map((i) => {
      const [, , , , x, y] = pdfjs.Util.transform(vue.transform, i.transform);
      return { x, y, t: i.str.replace(/[ﬀﬁﬂ]/g, (c) => ({ ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl' })[c]).trim() };
    }).sort((a, b) => a.y - b.y || a.x - b.x);
    let r = null;
    for (const m of mots) {
      if (!r || m.y - r.y > 2.5) { r = { y: m.y, page, cases: [] }; rangees.push(r); }
      r.cases.push(m);
    }
  }
  await tache.destroy();
  for (const r of rangees) { r.cases.sort((a, b) => a.x - b.x); r.texte = r.cases.map((c) => c.t).join(' '); }
  return rangees;
}

/** Désignation sur plusieurs rangées, centrée autour de la rangée de la référence. */
const designation = (rangees, r, xMin, xMax, ecart = 8) => rangees
  .filter((q) => q.page === r.page && Math.abs(q.y - r.y) <= ecart && (q === r || !/^\d{3,6}$/.test(q.cases[0].t)))
  .flatMap((q) => q.cases.filter((c) => c.x >= xMin && c.x < xMax).map((c) => c.t)).join(' ');

/** Nombre d'unités deviné dans le nom : « 160x25gr », « 125gx4 », « 12x4x125g ». */
export function contenuDuNom(nom) {
  const n = nom.replace(/,(\d)/g, '.$1');
  const u = '(?:kg|gr?|cl|ml|l)\\b';
  let m = n.match(new RegExp(`(\\d+)\\s?x\\s?(\\d+)\\s?x\\s?[\\d.]+\\s?${u}`, 'i'));
  if (m) return m[1] * m[2];
  if ((m = n.match(new RegExp(`(\\d+)\\s?x\\s?[\\d.]+\\s?${u}`, 'i')))) return +m[1];
  if ((m = [...n.matchAll(/[\d.]+\s?(?:kg|gr?|cl|ml|l)\s?x\s?(\d+)/gi)].at(-1))) return +m[1];
  if ((m = n.match(/(\d+)\s?(?:pi[eè]ces|p|sachets)\b/i))) return +m[1];
  return null;
}

const ligne = (reference, libelle, quantite, unite, total, plus = {}) => ({
  reference, libelle: libelle.replace(/\s+/g, ' ').trim(), quantite_commandee: quantite, unite_colis: unite.toLowerCase(),
  prix_colis_htva: quantite > 0 && total != null ? total / quantite : null, total, suggestion: contenuDuNom(libelle), ...plus,
});

/** Compare la somme lue au total imprimé : détecte une ligne oubliée. */
function controler(bon, totalImprime, tolerance = 0.06) {
  const somme = arr(bon.lignes.reduce((t, l) => t + (l.total || 0), 0));
  if (totalImprime == null || Number.isNaN(totalImprime)) bon.alerte = "Le total du document n'a pas été trouvé : vérifier les lignes.";
  else if (Math.abs(somme - totalImprime) > tolerance) bon.alerte = `Les lignes lues font ${somme} € et le document annonce ${totalImprime} €. Une ligne a peut-être été mal lue.`;
  bon.totalLu = somme;
  return bon;
}

// ── Bidfood : récapitulatif de commande ──
function bidfoodCommande(rangees, tout) {
  const lignes = [];
  for (const r of rangees) {
    const c = r.cases;
    const col = c.find((x) => /^\p{L}+ : [\d.,]+$/u.test(x.t));
    if (!/^\d{3,6}$/.test(c[0].t) || !col) continue;
    const [unite, q] = col.t.split(' : ');
    lignes.push(ligne(c[0].t, designation(rangees, r, c[0].x + 35, col.x - 1), nb(q), unite, nb(c.at(-1).t)));
  }
  return controler({
    fournisseur: 'Bidfood', origine: 'commande', numero: tout.match(/\b(\d{8})\b/)?.[1], date_livraison: lireDate(tout.match(/Date de livraison : ([\d/]+)/)?.[1]), lignes,
  }, nb(tout.match(/HTVA : ([\d.,]+) ?€/)?.[1]));
}

// ── Bidfood : facture. Quantité = Condi. × Car. + Dét., en unités de détail ──
function bidfoodFacture(rangees, tout) {
  const lignes = [];
  let precedente = null;
  for (const r of rangees) {
    const c = r.cases.filter((x) => x.t !== 'FOLD');
    if (/Non fourni/.test(r.texte) && precedente) { precedente.quantite_livree = 0; precedente.annonce = 'Non fourni'; continue; }
    const titre = rangees.find((q) => q.page === r.page && q.cases.some((x) => x.t === 'Condi.'));
    if (!titre || r.y < titre.y || !c.length || !/^\d{3,6}$/.test(c[0].t) || c.length < 4) continue;
    const entete = rangees.filter((q) => q.page === r.page).flatMap((q) => q.cases);
    const xCondi = entete.find((x) => x.t === 'Condi.')?.x, xQte = entete.find((x) => x.t === 'Quantité')?.x, xPoids = entete.find((x) => x.t === 'Poids')?.x;
    if (!xCondi || c[0].x > xCondi) continue;
    const nom = c.filter((x) => x.x > c[0].x && x.x < xCondi - 4).map((x) => x.t).join(' ');
    const condi = nb(c.find((x) => x.x >= xCondi - 4 && /^\d+$/.test(x.t))?.t) || 1;
    const q = nb(c.find((x) => x.x > xQte - 12 && x.x < xPoids && /^\d+,\d\d$/.test(x.t))?.t);
    const montants = c.filter((x) => x.x > xPoids && /^\d[\d.]*,\d\d$/.test(x.t)).map((x) => nb(x.t));
    const trace = c.at(-1).t.match(/^[\dA-Z/]{5,}$/)?.[0] || '';
    const prix = montants[0] ?? null;
    precedente = ligne(c[0].t, nom, q || 0, 'unité', q ? arr(montants[1]) : 0, { condi, lot_fournisseur: trace });
    if (!q) { precedente.quantite_livree = 0; precedente.annonce = 'Non livré'; precedente.prix_colis_htva = prix; }
    lignes.push(precedente);
  }
  const numero = tout.match(/\d\d\/\d\d\/\d\d\s+\d{5}\s+(\d{6})/)?.[1] || tout.match(/\+\+(\d+\/\d+\/\d+)\+\+/)?.[1];
  // Le total HTVA est la dernière base imprimée au pied de la dernière page.
  const montants = rangees.filter((r) => /%/.test(r.texte) || /EURO/.test(r.texte)).flatMap((r) => r.cases.filter((x) => /^\d[\d.]*,\d\d$/.test(x.t)).map((x) => nb(x.t)));
  const somme = arr(lignes.reduce((t, l) => t + (l.total || 0), 0));
  const bon = controler({
    fournisseur: 'Bidfood', origine: /NOTE DE CREDIT/.test(tout) ? 'credit' : 'facture', numero,
    date_livraison: lireDate(tout.match(/EXPEDITION\s*:?\s*([\d/]+)/)?.[1]), lignes,
  }, somme);
  const ttc = Math.max(0, ...montants);
  // TVA alimentaire 6 %, alcools 21 % : le TTC doit tomber entre les deux.
  if (ttc < somme * 1.055 || ttc > somme * 1.215) bon.alerte = `Les lignes lues font ${somme} € HTVA, ce qui ne correspond pas au total du document (${ttc} € TVAC).`;
  return bon;
}

// ── Cegès : commande. Le prix affiché est avant remise, on garde le total ──
function ceges(rangees, tout) {
  const lignes = [];
  for (const r of rangees) {
    const c = r.cases;
    if (!/^\d{6}$/.test(c[0].t) || c.length < 6) continue;
    const n = c.slice(-5).map((x) => point(x.t)); // Q, Q dispo, Prix, Total, TVA
    const xQ = c.at(-5).x, nom = designation(rangees, r, c[0].x + 35, xQ - 5);
    if (/frais de port/i.test(nom)) continue;
    lignes.push(ligne(c[0].t, nom, n[0], 'carton', n[3], n[1] < n[0] ? { annonce: `Disponible : ${n[1]}` } : {}));
  }
  return controler({
    fournisseur: 'Cegès', origine: 'commande', numero: tout.match(/Commande n° ?(\d+)/)?.[1], date_livraison: lireDate(tout.match(/Date de Livraison: ?([\d/]+)/)?.[1]), lignes,
  }, point(tout.match(/Total HTVA ([\d.,]+)/)?.[1]));
}

// ── Choppin : facture de boissons. Vidanges ignorées ──
function choppin(rangees, tout) {
  const lignes = [];
  for (const r of rangees) {
    const m = r.texte.replace(/│/g, '|').replace(/\s*\|\s*/g, '|').match(/^\|(0[A-Z0-9]+)\|(.+?)\|(-?\d+)\|([\d.]+)\|([\d.]+)\|([\d.]+)\|/);
    if (!m) continue;
    const casier = /(\d+)X[\d.]+CL/i.test(m[2]);
    lignes.push(ligne(m[1], m[2].replace(/BE-BIO-\d+/, ''), +m[3], casier ? 'casier' : 'bouteille', point(m[6]), casier ? {} : { suggestion: 1 }));
  }
  const bases = rangees.map((r) => r.texte.replace(/│/g, '|').match(/^\|\s*([\d.]+)\|\s*(6|21|12|0)\|/)).filter(Boolean).map((m) => point(m[1]));
  const t = tout.replace(/│/g, ' ');
  return controler({
    fournisseur: 'Choppin', origine: 'facture', numero: t.match(/rappeler\s+(\d+)/)?.[1], date_livraison: lireDate(t.match(/(\d\d\.\d\d\.20\d\d)/)?.[1]), lignes,
  }, bases.length ? arr(bases.reduce((a, b) => a + b, 0)) : null);
}

// ── Solucious : détails de la commande. La référence est sous la ligne ──
function solucious(rangees, tout, nomFichier) {
  const lignes = [];
  let rayon = '', courante = null;
  for (const r of rangees) {
    const c = r.cases, x0 = c[0].x;
    const promo = r.texte.match(/^PROMO : - ?([\d,.]+) ?%/);
    if (promo && courante) { // la remise n'est déduite que dans le total du document
      courante.total = arr(courante.total * (1 - nb(promo[1]) / 100));
      courante.prix_colis_htva = courante.total / courante.quantite_commandee;
      continue;
    }
    if (c.length === 1 && x0 < 40 && /^(Épicerie|Aliments frais|Surgelés|Boissons|Non-alimentaires|Boulangerie|Non alimentaires)$/i.test(c[0].t)) { rayon = c[0].t; continue; }
    if (/^[A-Z]{2,4}$/.test(c[0].t) && x0 < 40) {
      const iQ = c.findIndex((x) => x.x > 330 && /^\d+([.,]\d+)?$/.test(x.t));
      if (iQ < 0) continue;
      const fin = c.slice(iQ + 1).map((x) => x.t).join(' ');
      const m = fin.match(/€ ([\d.,]+)/g), unite = fin.match(/€ [\d.,]+ (?:\/ )?(\p{L}+)/u)?.[1];
      courante = ligne('', c.slice(1, iQ).map((x) => x.t).join(' '), nb(c[iQ].t), unite || { BTL: 'bouteille', CAN: 'canette', RLX: 'rouleau' }[c[0].t] || 'pièce', nb(m.at(-1).slice(2)), { rayon });
      lignes.push(courante);
    } else if (courante && !courante.reference && /^\d{4,6}$/.test(c[0].t) && x0 < 40) courante.reference = c[0].t;
  }
  const d = tout.match(/Date de livraison : (\d+) (\p{L}+) (\d{4})/u);
  const date = d && `${d[3]}-${String(MOIS.indexOf(normaliser(d[2])) + 1).padStart(2, '0')}-${d[1].padStart(2, '0')}`;
  return controler({
    // Le numéro de commande n'est que dans le nom du fichier.
    fournisseur: 'Solucious', origine: 'commande', numero: nomFichier.match(/(\d{7,8})(?=\D*$)/)?.[1] || `Livraison ${date}`, date_livraison: date, lignes,
  }, nb(tout.match(/produits? : (?:± )?€ ([\d.,]+)/)?.[1]), 0.15);
}

// ── Cofeo : confirmation par mail (fichier Outlook ou texte collé) ──
function cofeo(texte) {
  const jetons = texte.replace(/<https?[^>]*>/g, ' ').split(/[\n\r\t]+/).map((x) => x.trim()).filter(Boolean);
  const lignes = [];
  for (let i = 0; i + 6 < jetons.length; i++) {
    const [ref, nom, prix, condit, q, total, tva] = jetons.slice(i, i + 7);
    if (!/^[A-Z]*\d{3,}$/.test(ref) || !/€$/.test(prix) || !/^\d+$/.test(q) || !/€$/.test(total) || !/%$/.test(tva)) continue;
    const unite = condit.split(/[\s/]/)[0].toLowerCase().replace('boite', 'boîte');
    lignes.push(ligne(ref, nom.split('//')[0], +q, unite, nb(total), { suggestion: /sachet/i.test(unite) ? 1 : contenuDuNom(condit) }));
    i += 6;
  }
  return controler({
    fournisseur: 'Cofeo', origine: 'commande', numero: texte.match(/W-\d+/)?.[0], date_livraison: null, lignes,
  }, nb(jetons[jetons.findIndex((x) => /^Htva$/i.test(x)) - 1]?.replace('Htva', '')), 0.1);
}

const info = (message) => ({ info: message });

/** Reconnaît le document. Rend un bon à importer, ou { info } s'il n'y a rien à entrer. */
export function analyserPdf(rangees, nomFichier = '') {
  const tout = rangees.map((r) => r.texte).join('\n');
  if (!tout.trim()) throw new Error('Ce PDF est une image scannée : il ne contient pas de texte lisible.');
  if (/LOVA ?CROC/i.test(tout)) return info('Facture du traiteur Lova Croc : rien à entrer en stock.');
  if (/BIDFOOD/i.test(tout) && /Camion/.test(tout) && /\bRoll\b/i.test(tout)) return info('Bon de vidanges Bidfood : rien à entrer en stock.');
  if (/REÇU DE LIVRAISON/.test(tout)) return info("Reçu de livraison Solucious : il ne liste que les consignes. Importer plutôt « Détails de la commande ».");
  let bon;
  if (/Récapitulatif de commande/.test(tout)) bon = bidfoodCommande(rangees, tout);
  else if (/bidfood/i.test(tout) && /(FACTURE|NOTE DE CREDIT)/.test(tout)) bon = bidfoodFacture(rangees, tout);
  else if (/ceges\.be/i.test(tout)) bon = ceges(rangees, tout);
  else if (/F A C T U R E/.test(tout) && /Acc\/Ec/.test(tout)) bon = choppin(rangees, tout);
  else if (/Détails de la commande/.test(tout) && /N° de client : BE/.test(tout)) bon = solucious(rangees, tout, nomFichier);
  else throw new Error('Fournisseur non reconnu. Documents lus : Bidfood, Solucious, Cegès, Choppin et mails Cofeo.');
  if (!bon.lignes.length) throw new Error('Document reconnu, mais aucune ligne lue. Sa mise en page a peut-être changé.');
  return bon;
}

export function analyserMail(texte) {
  if (/Cofeo/i.test(texte) || /\bW-\d{6,}/.test(texte)) {
    const bon = cofeo(texte);
    if (bon.lignes.length) return bon;
  }
  if (/solucious/i.test(texte)) return info('Mail Solucious : importer plutôt le PDF « Détails de la commande », pour ne pas compter la livraison deux fois.');
  throw new Error("Mail non reconnu. Pour l'instant, seules les confirmations Cofeo sont lues.");
}

// ── Fichier .msg d'Outlook : on n'en extrait que le texte du message ──
export function lireMsg(octets) {
  const v = new DataView(octets), dec = new TextDecoder('utf-16le');
  const taille = 1 << v.getUint16(30, true), mini = 1 << v.getUint16(32, true), FIN = 0xfffffffa;
  const secteur = (n) => (n + 1) * taille;
  const fat = [];
  for (let i = 0; i < Math.min(109, v.getUint32(44, true)); i++) {
    const s = v.getUint32(76 + 4 * i, true);
    if (s < FIN) for (let j = 0; j < taille / 4; j++) fat.push(v.getUint32(secteur(s) + 4 * j, true));
  }
  const chaine = (debut) => {
    const morceaux = [];
    for (let s = debut; s < FIN && morceaux.length <= fat.length; s = fat[s]) morceaux.push(new Uint8Array(octets, secteur(s), taille));
    const r = new Uint8Array(morceaux.length * taille);
    morceaux.forEach((m, i) => r.set(m, i * taille));
    return r;
  };
  const rep = chaine(v.getUint32(48, true)), rv = new DataView(rep.buffer);
  const entrees = [];
  for (let o = 0; o + 128 <= rep.length; o += 128) {
    const l = rv.getUint16(o + 64, true);
    entrees.push({ nom: l > 2 ? dec.decode(rep.subarray(o, o + l - 2)) : '', debut: rv.getUint32(o + 116, true), long: rv.getUint32(o + 120, true) });
  }
  const corps = entrees.find((e) => e.nom === '__substg1.0_1000001F');
  if (!corps) throw new Error("Ce mail Outlook n'a pas de texte lisible. Utiliser « Coller un mail ».");
  if (corps.long >= v.getUint32(56, true)) return dec.decode(chaine(corps.debut).subarray(0, corps.long));
  const mf = chaine(v.getUint32(60, true)), miniFat = new DataView(mf.buffer), flux = chaine(entrees[0].debut), r = new Uint8Array(corps.long + mini);
  for (let s = corps.debut, o = 0; s < FIN && o < corps.long; s = miniFat.getUint32(4 * s, true), o += mini) r.set(flux.subarray(s * mini, (s + 1) * mini), o);
  return dec.decode(r.subarray(0, corps.long));
}
