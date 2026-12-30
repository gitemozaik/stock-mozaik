// ─────────────────────────────────────────────────────────────
// nuage.js : le seul fichier qui parle à Google (Firebase).
// Aucune règle métier. Cette configuration n'est pas un secret :
// ce sont le mot de passe et les règles Firestore qui protègent les données.
// Ne jamais écrire le mot de passe ici.
//
// Rangement dans Firestore :
//   gite/etat                    { base } : quelle base est utilisée
//   bases/{base}/objets/{objet}  { s: table, i: id, d: données, x: supprimé, maj }
//   copies/{jour}                copies automatiques, découpées en morceaux
// ─────────────────────────────────────────────────────────────
import * as F from './firebase.min.js';

const CONFIG = {
  apiKey: 'AIzaSyC7d-V7N-tIq_-ZON5-HNpj8ay9lBUQ4XM',
  authDomain: 'stock-mozaik.firebaseapp.com',
  projectId: 'stock-mozaik',
  storageBucket: 'stock-mozaik.firebasestorage.app',
  messagingSenderId: '193502350895',
  appId: '1:193502350895:web:44201b6f9e12e3a70800da',
};
const app = F.initializeApp(CONFIG);
const auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence] });
const db = F.getFirestore(app);
const PAR_LOT = 200;

const MESSAGES = {
  'auth/invalid-credential': 'Adresse ou mot de passe incorrect.', 'auth/wrong-password': 'Adresse ou mot de passe incorrect.', 'auth/user-not-found': 'Adresse ou mot de passe incorrect.', 'auth/invalid-email': 'Adresse e-mail non valide.',
  'auth/too-many-requests': "Trop d'essais. Attendre quelques minutes.", 'auth/network-request-failed': 'Pas de connexion internet.', 'auth/user-disabled': 'Ce compte est désactivé.',
  'permission-denied': "Ce compte n'a pas accès aux données du gîte.", unavailable: 'Pas de connexion internet.', 'resource-exhausted': 'La limite gratuite de Google est atteinte pour aujourd\'hui. Le partage reprendra tout seul le matin, vers 9 h.',
};
export const expliquer = (e) => MESSAGES[e?.code] || e?.message || 'Erreur inconnue.';
const traduire = (p) => p.catch((e) => {
  // Coupure réseau : selon le navigateur, Google la signale de plusieurs façons.
  if (e?.code === 'unknown' || e?.code === 'auth/network-request-failed' || e instanceof TypeError || !navigator.onLine) e = { code: 'unavailable' };
  throw Object.assign(new Error(expliquer(e)), { code: e?.code });
});
/** Google ne répond pas : on abandonne, la file d'envoi réessaiera. */
const limiter = (p, ms = 25000) => traduire(Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(Object.assign(new Error(), { code: 'unavailable' })), ms))]));

// ── Compte ──
export const surveiller = (f) => F.onAuthStateChanged(auth, (u) => f(u ? { email: u.email } : null));
export const connecter = (email, mdp) => limiter(F.signInWithEmailAndPassword(auth, email.trim(), mdp));
export const deconnecter = () => F.signOut(auth);

// ── Base utilisée ──
const ETAT = () => F.doc(db, 'gite', 'etat');
export const lireEtat = async () => { const d = (await limiter(F.getDoc(ETAT()))).data(); return { base: d?.base || null, depuis: d?.depuis?.toDate?.().toISOString() || '' }; };
export const lireBase = async () => (await lireEtat()).base;
/** Écart entre l'heure de Google et celle de cet appareil, en millisecondes. */
export async function ecartHeure() {
  const ref = F.doc(db, 'gite', 'heure'), avant = Date.now();
  await limiter(F.setDoc(ref, { t: F.serverTimestamp() }));
  const milieu = (avant + Date.now()) / 2;
  return (await limiter(F.getDoc(ref))).data().t.toMillis() - milieu;
}
/** Change de base, seulement si personne ne l'a fait entre-temps. */
export const choisirBase = (base, attendue) => limiter(F.runTransaction(db, async (t) => {
  const actuelle = (await t.get(ETAT())).data()?.base || null;
  if (actuelle === base) return; // déjà fait : la première réponse s'est perdue
  if (actuelle !== attendue) throw Object.assign(new Error('Un autre appareil vient de changer les données. Réessayer.'), { code: 'conflit' });
  t.set(ETAT(), { base, depuis: F.serverTimestamp() });
}));

// ── Objets ──
const objets = (base) => F.collection(db, 'bases', base, 'objets');
/** Un seul objet partagé, par exemple le code PIN. */
export const lireObjet = async (base, cle) => (await limiter(F.getDoc(F.doc(objets(base), encodeURIComponent(cle))))).data()?.d || null;
const cheminDe = (cle) => new F.FieldPath('d', ...cle);
/** envois : [{ cle, s, i, supprime, entier, champs: [[chemin, valeur]] }]. valeur undefined = champ retiré. */
export async function envoyer(base, envois) {
  for (let k = 0; k < envois.length; k += PAR_LOT) {
    const lot = F.writeBatch(db);
    for (const e of envois.slice(k, k + PAR_LOT)) {
      const ref = F.doc(objets(base), encodeURIComponent(e.cle)), tete = { s: e.s, i: e.i, x: !!e.supprime, maj: F.serverTimestamp() };
      if (e.supprime) lot.set(ref, tete);
      else if (e.entier) lot.set(ref, { ...tete, d: e.entier });
      else {
        const d = {}, chemins = ['s', 'i', 'x', 'maj'];
        for (const [chemin, valeur] of e.champs) {
          let o = d;
          chemin.slice(0, -1).forEach((c) => { o = o[c] ??= {}; });
          o[chemin.at(-1)] = valeur === undefined ? F.deleteField() : valeur;
          chemins.push(cheminDe(chemin));
        }
        lot.set(ref, { ...tete, d }, { mergeFields: chemins });
      }
    }
    await limiter(lot.commit(), 60000);
  }
}
/** Ce qui a changé depuis le curseur. Appelle recevoir() page par page ; rend le nouveau curseur. */
export async function recevoir(base, curseur, traiter) {
  let dernier = null, fin = curseur;
  for (;;) {
    const r = (await limiter(F.getDocs(F.query(objets(base), ...(curseur ? [F.where('maj', '>', new F.Timestamp(curseur.s, curseur.n))] : []), F.orderBy('maj'), ...(dernier ? [F.startAfter(dernier)] : []), F.limit(300))), 60000)).docs;
    if (r.length) {
      dernier = r.at(-1);
      const m = dernier.data().maj;
      fin = { s: m.seconds, n: m.nanoseconds };
      await traiter(r.map((x) => { const { s, i, d, x: supprime } = x.data(); return { s, i, d: d || {}, supprime }; }));
    }
    if (r.length < 300) return fin;
  }
}

// ── Copies automatiques ──
const copies = () => F.collection(db, 'copies');
const TAILLE = 300000;
export const copieExiste = async (jour) => (await limiter(F.getDoc(F.doc(copies(), jour)))).exists();
export async function deposerCopie(jour, texte, infos) {
  const lettre = Math.random().toString(36).slice(2, 8), nb = Math.ceil(texte.length / TAILLE);
  for (let n = 0; n < nb; n++) await limiter(F.setDoc(F.doc(copies(), jour, 'morceaux', `${lettre}-${n}`), { t: texte.slice(n * TAILLE, (n + 1) * TAILLE) }), 60000);
  await limiter(F.setDoc(F.doc(copies(), jour), { ...infos, lettre, nb, le: F.serverTimestamp() }));
}
export const listerCopies = async () => (await limiter(F.getDocs(F.query(copies(), F.orderBy('le', 'desc'), F.limit(60))))).docs.map((x) => ({ jour: x.id, ...x.data(), le: x.data().le?.toDate?.().toISOString() }));
export async function lireCopie({ jour, lettre, nb }) {
  const t = [];
  for (let n = 0; n < nb; n++) t.push((await limiter(F.getDoc(F.doc(copies(), jour, 'morceaux', `${lettre}-${n}`)), 60000)).data().t);
  return t.join('');
}
export async function supprimerCopie({ jour, lettre, nb }) {
  for (let n = 0; n < nb; n++) await limiter(F.deleteDoc(F.doc(copies(), jour, 'morceaux', `${lettre}-${n}`)));
  await limiter(F.deleteDoc(F.doc(copies(), jour)));
}
