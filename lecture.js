// ─────────────────────────────────────────────────────────────
// lecture.js : lit le texte d'une photo, sur l'appareil et sans réseau.
// Tourne à part (« worker ») pour ne pas bloquer l'écran.
// Reçoit une image, rend les lignes de texte. Les dates sont reconnues dans metier.js.
// ─────────────────────────────────────────────────────────────
importScripts('ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('./', self.location.href).href;

// Signes utiles seulement : numéro dans le modèle → caractère.
const SIGNES = new Map(Object.entries({"1":"'","25":"2","26":"0","27":"8","28":"-","29":"7","31":">","32":":","33":"]","34":",","93":"1","94":"3","166":"!","401":"|","402":";","425":"H","466":".","487":"/","488":"*","631":"5","632":"4","721":"(","933":"6","965":")","1033":"s","1034":"u","1105":"[","1109":"9","1217":"S","1218":"Y","1219":"F","1220":"D","1221":"A","1310":"P","1381":"T","1529":"@","1811":"%","1822":"\"","1958":"r","1989":"=","2156":"q","2456":"?","2697":"J","2710":"l","2854":"&","2993":"x","3316":"z","3332":"e","3333":"t","3463":"b","3490":"<","3506":"L","3537":"w","3538":"i","3539":"h","3573":"+","3587":"I","3588":"B","3589":"N","3626":"^","3627":"_","3639":"M","4078":"}","4128":"~","4136":"Z","4244":"C","4245":"o","4381":"E","4389":"f","4428":"\\","4497":"U","4544":"a","4545":"p","4546":"y","4547":"n","4548":"g","4731":"Q","4741":"O","4849":"k","4885":"$","4902":"c","4922":"v","5033":"W","5127":"R","5128":"G","5171":"d","5172":"°","5193":"K","5200":"X","5233":"m","5335":"`","5405":"V","5461":"#","5489":"{","5493":"j","5564":"é","5800":"è","5909":"É","6475":"à"}).map(([k, v]) => [+k, v]));
SIGNES.set(0, '');

let modeles = null;
const charger = () => (modeles ??= Promise.all(['lecture-zones.onnx', 'lecture-texte.onnx'].map((f) => ort.InferenceSession.create(new URL(f, self.location.href).href)))
  .catch((e) => { modeles = null; throw e; }));

const toile = (l, h) => { const c = new OffscreenCanvas(l, h); return [c, c.getContext('2d', { willReadFrequently: true })]; };

/** Pixels → nombres attendus par les modèles (bleu, vert, rouge). */
function tenseur(ctx, l, h, moyenne, ecart, largeur = l) {
  const px = ctx.getImageData(0, 0, l, h).data, t = new Float32Array(3 * h * largeur);
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) t[(c * h + y) * largeur + x] = (px[(y * l + x) * 4 + 2 - c] / 255 - moyenne[c]) / ecart[c];
  return new ort.Tensor('float32', t, [1, 3, h, largeur]);
}

/** Plus petit rectangle, éventuellement incliné, autour d'un groupe de points. */
function rectangle(points) {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const croix = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const demi = (ps) => { const r = []; for (const p of ps) { while (r.length > 1 && croix(r.at(-2), r.at(-1), p) <= 0) r.pop(); r.push(p); } r.pop(); return r; };
  const contour = [...demi(points), ...demi([...points].reverse())];
  let mieux = null;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length], n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!n) continue;
    const ux = (b[0] - a[0]) / n, uy = (b[1] - a[1]) / n;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of contour) { const u = x * ux + y * uy, v = -x * uy + y * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const l = u1 - u0 + 1, h = v1 - v0 + 1;
    if (!mieux || l * h < mieux.l * mieux.h) { const u = (u0 + u1) / 2, v = (v0 + v1) / 2; mieux = { cx: u * ux - v * uy, cy: u * uy + v * ux, l, h, angle: Math.atan2(uy, ux) }; }
  }
  if (!mieux) return null;
  // Largeur = le grand côté ; angle entre -90° et 90°.
  if (mieux.h > mieux.l) [mieux.l, mieux.h, mieux.angle] = [mieux.h, mieux.l, mieux.angle + Math.PI / 2];
  while (mieux.angle > Math.PI / 2) mieux.angle -= Math.PI;
  while (mieux.angle <= -Math.PI / 2) mieux.angle += Math.PI;
  return mieux;
}

/** Où y a-t-il du texte ? */
async function trouverZones(zones, image, cote) {
  const e = cote / Math.min(image.width, image.height), max = (cote > 736 ? 1920 : 1280) / Math.max(image.width, image.height), k = Math.min(e, max);
  const l = Math.max(32, Math.round((image.width * k) / 32) * 32), h = Math.max(32, Math.round((image.height * k) / 32) * 32);
  const [, ctx] = toile(l, h);
  ctx.drawImage(image, 0, 0, l, h);
  const sortie = Object.values(await zones.run({ x: tenseur(ctx, l, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) }))[0].data;
  // Points de texte, un peu épaissis, puis regroupés par contact.
  const plein = new Uint8Array(l * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) if (sortie[y * l + x] > 0.3) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) if (y + j < h && x + i < l) plein[(y + j) * l + x + i] = 1;
  const r = [];
  for (let d = 0; d < plein.length; d++) {
    if (plein[d] !== 1) continue;
    const pile = [d], bords = [];
    let somme = 0, nb = 0;
    plein[d] = 2;
    while (pile.length) {
      const p = pile.pop(), x = p % l, y = (p - x) / l;
      nb++; somme += sortie[p];
      let bord = false;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const nx = x + i, ny = y + j;
        if (nx < 0 || ny < 0 || nx >= l || ny >= h) { bord = true; continue; }
        const q = ny * l + nx;
        if (!plein[q]) bord = true; else if (plein[q] === 1) { plein[q] = 2; pile.push(q); }
      }
      if (bord) bords.push([x, y]);
    }
    if (nb < 12 || somme / nb < 0.4) continue;
    const z = rectangle(bords);
    if (!z || z.h < 3) continue;
    const marge = (z.l * z.h * 1.6) / (2 * (z.l + z.h));
    r.push({ cx: (z.cx * image.width) / l, cy: (z.cy * image.height) / h, l: ((z.l + 2 * marge) * image.width) / l, h: ((z.h + 2 * marge) * image.height) / h, angle: z.angle });
  }
  return r;
}

/** Lit une zone redressée ; retourner = la lire à l'envers. */
async function lireZone(texte, image, z, retourner) {
  const l = Math.min(1200, Math.max(16, Math.round((48 * z.l) / z.h))), largeur = Math.max(320, l);
  const [, ctx] = toile(l, 48);
  ctx.translate(l / 2, 24);
  if (retourner) ctx.rotate(Math.PI);
  ctx.scale(l / z.l, 48 / z.h); ctx.rotate(-z.angle); ctx.translate(-z.cx, -z.cy);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0);
  const s = Object.values(await texte.run({ x: tenseur(ctx, l, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], largeur) }))[0];
  const [, pas, n] = s.dims;
  let t = '', somme = 0, nb = 0, avant = 0;
  for (let i = 0; i < pas; i++) {
    let k = 0, v = -1;
    for (const c of SIGNES.keys()) if (s.data[i * n + c] > v) { v = s.data[i * n + c]; k = c; }
    if (k && k !== avant) { t += SIGNES.get(k); somme += v; nb++; }
    avant = k;
  }
  return { texte: t.trim(), note: nb ? somme / nb : 0 };
}

async function lire(image, cote) {
  const [zones, texte] = await charger();
  const [mx, my] = [image.width / 2, image.height / 2];
  // Les zones proches du centre du cadre d'abord ; au-delà de 30, ce n'est plus la date visée.
  const boites = (await trouverZones(zones, image, cote)).sort((a, b) => Math.hypot(a.cx - mx, a.cy - my) - Math.hypot(b.cx - mx, b.cy - my)).slice(0, 30);
  const vertical = (z) => Math.abs(z.angle) > Math.PI / 4;
  const lignes = [];
  for (const sens of [false, true]) {
    const groupe = boites.filter((z) => vertical(z) === sens);
    if (!groupe.length) continue;
    // Autour de 90°, un même sens peut s'écrire +89° ou -89°.
    const inverse = (z) => sens && z.angle < 0;
    // Tout le texte de même direction est dans le même sens : quelques zones suffisent pour le savoir.
    const essais = [...groupe].filter((z) => z.l / z.h > 2).sort((a, b) => a.l / a.h - b.l / b.h).slice(0, 8), lus = new Map();
    let vote = 0;
    for (const z of essais.length ? essais : groupe.slice(0, 3)) {
      const deux = [await lireZone(texte, image, z, inverse(z)), await lireZone(texte, image, z, !inverse(z))];
      lus.set(z, deux);
      const [p, q] = deux.map((r) => r.note ** 4 * Math.min(r.texte.length, 20));
      vote += p - q;
    }
    const endroit = vote >= 0;
    const choisis = [];
    for (const z of groupe) choisis.push({ z, ...(lus.get(z)?.[endroit ? 0 : 1] || await lireZone(texte, image, z, endroit === inverse(z))) });
    const morceaux = choisis.map(({ z, ...choisi }) => {
      const axe = (sens ? Math.PI / 2 : 0) + (endroit ? 0 : Math.PI);
      const c = Math.cos(axe), s = Math.sin(axe);
      return { ...choisi, u: z.cx * c + z.cy * s, v: -z.cx * s + z.cy * c, l: z.l, h: z.h };
    }).filter((m) => m.texte && m.note > 0.45);
    // Morceaux côte à côte (« 29 », « 12 », « 26 ») : une seule ligne.
    morceaux.sort((x, y) => x.u - y.u);
    const rangees = [];
    for (const m of morceaux) {
      const r = rangees.find((q) => { const p = q.at(-1); return Math.abs(p.v - m.v) < 0.5 * Math.min(p.h, m.h) + 0.05 * Math.abs(m.u - p.u) && m.u - m.l / 2 - (p.u + p.l / 2) < 2.5 * Math.max(p.h, m.h); });
      if (r) r.push(m); else rangees.push([m]);
    }
    for (const r of rangees) lignes.push({ texte: r.map((m) => m.texte).join(' '), note: r.reduce((t, m) => t + m.note, 0) / r.length });
  }
  return lignes;
}

self.onmessage = async ({ data }) => {
  try { self.postMessage({ id: data.id, lignes: data.image ? await lire(data.image, data.cote || 736) : (await charger(), []) }); }
  catch (e) { self.postMessage({ id: data.id, erreur: e.message || String(e) }); }
  finally { data.image?.close?.(); }
};
