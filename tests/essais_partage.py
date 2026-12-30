"""Essais du partage entre appareils : comptages, régimes, restauration, mode Étudiant, code PIN.
Utilise un faux serveur : ne touche ni à Google ni aux données du gîte.
Lancer dans ce dossier : pip install playwright && playwright install chrome && python essais_partage.py
"""
import subprocess,time,json,sys
from playwright.sync_api import sync_playwright
from faux_serveur import Faux
s=subprocess.Popen(['python3','-m','http.server','8165','-d','..'],stdout=-3,stderr=-3);time.sleep(1);ok=0;G=Faux();U='http://localhost:8165/'
def v(c,m):
    global ok
    if c:ok+=1
    else:print('ECHEC',str(m)[:700])
ST='''async()=>{const d=await import('./db.js');const g=n=>d.transaction([n],'readonly',s=>s(n).tous());const P=await g('produits');const nom=i=>P.find(p=>p.id===i)?.nom;
 const o={produits:P.sort((a,b)=>a.id<b.id?-1:1),lots:(await g('lots')).sort((a,b)=>a.id<b.id?-1:1),mouvements:(await g('mouvements')).sort((a,b)=>a.id<b.id?-1:1),bons:(await g('bons')).sort((a,b)=>a.id<b.id?-1:1),reliquats:(await g('reliquats')).sort((a,b)=>a.id<b.id?-1:1),meta:(await g('meta')).filter(m=>!['pinEssais','aVerifier','sauvetage','modeEtudiant','sync','brouillonInventaire'].includes(m.cle))};
 const tri=x=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,tri(x[k])])):Array.isArray(x)?x.map(tri):x;return JSON.stringify(tri(o))}'''
E=[]
with sync_playwright() as p:
    b=p.chromium.launch(channel='chrome')
    def appareil(nom,w=1280):
        cx=b.new_context(viewport={'width':w,'height':800},locale='fr-BE',timezone_id='Europe/Brussels');G.installer(cx,nom);g=cx.new_page();g.set_default_timeout(9000)
        g.on('pageerror',lambda e:E.append(nom+' '+str(e)));g.on('console',lambda m:E.append(nom+' '+m.text[:300]) if m.type=='error' and 'net::' not in m.text and '400' not in m.text else None);g.goto(U);return g
    def entrer(g,mdp='bon'):g.fill('[name=email]','gite@test.be');g.fill('[name=mdp]',mdp);g.click('[data-form=connexion] button')
    sync=lambda *L:[(g.evaluate("import('./sync.js').then(S=>S.synchroniser())"),g.wait_for_timeout(60)) for g in L]
    etat=lambda g:json.loads(g.evaluate(ST))
    stock=lambda g,n:sum(l['qte'] for l in etat(g)['lots'] if l['produitId']==next(p['id'] for p in etat(g)['produits'] if p['nom']==n) and l['qte']>0)
    js=lambda g,c,a=None:g.evaluate('''async a=>{const M=await import('./metier.js'),E=await import('./echange.js'),d=await import('./db.js');const P=await d.transaction(['produits'],'readonly',s=>s('produits').tous());const id=n=>P.find(p=>p.nom===n).id;'''+c+'}',a)
    CAT=open('catalogue-essai.csv',encoding='utf-8-sig').read()
    A=appareil('A');entrer(A);A.locator('[data-form=demarrage]').wait_for();A.fill('[name=prenoms]','Ana, Bob');A.fill('[name=pin]','1234');A.fill('[name=pin2]','1234');A.click('text=Commencer');A.wait_for_selector('nav')
    js(A,"await E.importerCatalogue(a)",CAT);sync(A);B=appareil('B');entrer(B);B.wait_for_selector('nav')
    P=etat(A)['produits'];Y=next(p['nom'] for p in P if p['nom'].startswith('Yaourt nature'));C=next(p['nom'] for p in P if p['nom'].startswith('Cornflakes'));Z=next(p['nom'] for p in P if p['nom'].startswith('Concombre'))
    meta=lambda g:{m['cle']:m['valeur'] for m in g.evaluate("import('./db.js').then(d=>d.transaction(['meta'],'readonly',s=>s('meta').tous()))")}
    go=lambda g,h:(g.evaluate('h=>location.hash=h',h),g.wait_for_timeout(400));dl=lambda g:g.locator('dialog').last;T=lambda g:g.locator('main').inner_text()
    pin=lambda g,c='1234':(dl(g).locator('[name=pin]').fill(c),dl(g).locator('button.grand').click(),g.wait_for_timeout(350))
    def ouvrir(g):go(g,'#/accueil');go(g,'#/zone/gf');g.locator('.compter',has_text=Y).first.click();return dl(g)
    def compter(g,d,n,q):
        if d.locator('[name=n]').count():d.locator('[data-rang]').first.locator('[name=n]').fill('')
        d.locator('[data-rang]').first.locator('[name=d]').fill(q);d.locator('[data-qui='+n+']').click();d.locator('button.grand').click();g.wait_for_timeout(900)
    rec=lambda g,n:next(p for p in etat(g)['produits'] if p['nom']==n)['aRecompter']
    # ── comptage : produit neuf, même chiffre
    a=ouvrir(A);b2=ouvrir(B);compter(A,a,'Ana','8');compter(B,b2,'Bob','8');sync(A,B,A);v((stock(A,Y),stock(B,Y))==(8,8) and not rec(A,Y) and B.locator('dialog').count()==0,('même chiffre',stock(A,Y),stock(B,Y),rec(A,Y)))
    # chiffres différents : garder le sien / le mien
    a=ouvrir(A);b2=ouvrir(B);compter(A,a,'Ana','7');compter(B,b2,'Bob','5');t=dl(B).inner_text();v('Ana' in t and 'déjà compté' in t and 'Garder 7 pièces' in t and 'Garder 5 pièces' in t,t);dl(B).locator('[data-r=sien]').click();B.wait_for_timeout(500);sync(B,A);v((stock(A,Y),stock(B,Y))==(7,7),('sien',stock(A,Y),stock(B,Y)))
    a=ouvrir(A);b2=ouvrir(B);compter(A,a,'Ana','6');compter(B,b2,'Bob','5');dl(B).locator('[data-r=mien]').click();B.wait_for_timeout(700);sync(B,A);v((stock(A,Y),stock(B,Y))==(5,5) and B.locator('dialog').count()==0,('mien',stock(A,Y),stock(B,Y)))
    a=ouvrir(A);b2=ouvrir(B);compter(A,a,'Ana','6');compter(B,b2,'Bob','4');dl(B).locator('[data-fermer]').click();B.wait_for_timeout(300);v('encore enregistré' in dl(B).inner_text(),'fermé');dl(B).locator('[data-fermer]').click();sync(B,A);v(stock(B,Y)==6,stock(B,Y))
    # neuf des deux côtés avec dates différentes, « le mien »
    js(A,"const l=(await d.transaction(['lots'],'readonly',s=>s('lots').tous())).filter(l=>l.produitId===id(a)&&l.qte>0);for(const x of l)await M.corrigerLot({lotId:x.id,qte:0,theorique:x.qte,par:'t',date:null,typeDate:x.typeDate})",Y);sync(A,B)
    a=ouvrir(A);b2=ouvrir(B);a.locator('[name=date]').first.fill('010227');compter(A,a,'Ana','8');b2.locator('[name=date]').first.fill('050227');compter(B,b2,'Bob','9');dl(B).locator('[data-r=mien]').click();B.wait_for_timeout(700);sync(B,A);v(stock(A,Y)==9 and [l['date'] for l in etat(A)['lots'] if l['produitId']==next(p['id'] for p in P if p['nom']==Y) and l['qte']>0]==['2027-02-05'],stock(A,Y))
    # hors ligne tous les deux : à recompter partout, puis un recomptage règle tout
    G.hors={'B'};a=ouvrir(A);b2=ouvrir(B);compter(A,a,'Ana','8');compter(B,b2,'Bob','8');sync(A);v(not rec(A,Y),'pas encore');G.hors=set();sync(B,A,B);v(rec(A,Y) and rec(B,Y),'à recompter');a=ouvrir(A)
    for r in range(a.locator('[data-rang]').count()):
        a.locator('[data-rang]').nth(r).locator('[name=d]').fill('8' if r==0 else '0')
        if a.locator('[data-rang]').nth(r).locator('[name=n]').count():a.locator('[data-rang]').nth(r).locator('[name=n]').fill('')
    a.locator('[data-qui=Ana]').click();a.locator('button.grand').click();A.wait_for_timeout(700);sync(A,B,A,B);A.wait_for_timeout(300);v(stock(A,Y)==8==stock(B,Y) and not rec(A,Y) and not rec(B,Y),('recompté',stock(A,Y),rec(A,Y),rec(B,Y)))
    # ── régimes
    REG=lambda g,k='gluten':js(g,"const p=P.find(p=>p.nom===a[0]);return M.regime(p,a[1])",[C,k]);lu="const p=P.find(p=>p.nom===a[0]);const f=p.refs.map(r=>r.fournisseur);await M.enregistrerRegimes(p.id,a[1],f,a[2])";reg=lambda g,r,q:js(g,lu,[C,r,q])
    reg(A,{'gluten':'oui'},'Ana');sync(A,B);G.hors={'B'};reg(B,{'vegan':'oui'},'Bob');reg(A,{'gluten':'non'},'Ana');sync(A);G.hors=set();sync(B,A,B);v([REG(A),REG(B),REG(A,'vegan')]==['non','non','oui'],('2a',REG(A),REG(B),REG(A,'vegan')))
    reg(A,{'gluten':'oui'},'Ana');sync(A,B);v(REG(B)=='oui','correction voulue acceptée');go(B,'#/accueil');go(B,'#/catalogue');B.locator('[data-chercher]').fill('cornflakes');B.locator('.item:visible',has_text=C).first.locator('[data-a=modifierProduit]').click();reg(A,{'gluten':'non'},'Ana');sync(A,B);dl(B).locator('[name=seuil]').fill('3');dl(B).locator('button.grand').click();B.wait_for_timeout(600);sync(B,A);v([REG(A),REG(B)]==['non','non'] and next(p for p in etat(A)['produits'] if p['nom']==C)['seuil']==3,('2b',REG(A),REG(B)))
    for premier in ('A','B'): # contradiction hors ligne, dans les deux ordres d'envoi
        reg(A,{'gluten':None},'Ana');sync(A,B,A);v(REG(B) is None,REG(B));G.hors={'A','B'};reg(A,{'gluten':'non'},'Ana');reg(B,{'gluten':'oui'},'Bob');G.hors=set();L=(A,B) if premier=='A' else (B,A);sync(*L);sync(*L);sync(*L);v([REG(A),REG(B)]==['non','non'],('non gagne',premier,REG(A),REG(B)))
        C3=None
    reg(B,{'gluten':'oui'},'Bob');sync(B,A,B);v([REG(A),REG(B)]==['oui','oui'],('oui en connaissance',REG(A)))
    # personne redemandée pour les régimes
    go(A,'#/catalogue');A.locator('[data-chercher]').fill('cornflakes');A.locator('.item:visible',has_text=C).first.locator('[data-a=regimes]').click();v(dl(A).locator('[data-qui][aria-pressed=true]').count()==0,'personne présélectionnée');dl(A).locator('[data-fermer]').click()
    # ── mode étudiant et restauration
    js(A,"await M.entrer({produitId:id(a),qte:10,par:'Ana',emplacement:'gf'})",Z);sync(A,B)
    go(B,'#/plus');B.click('[data-a=modeEtudiant]');dl(B).locator('[data-ok]').click();B.wait_for_timeout(700);v('modeEtudiant' not in js(B,"return E.creerSauvegarde()",''),'copie sans mode');sv=js(A,"return E.creerSauvegarde()",'')
    G.hors={'B'};js(B,"await M.entrer({produitId:id(a),qte:7,par:'Étudiant'})",C);js(B,"await M.sortir({produitId:id(a),qte:2,par:'Étudiant'})",Z);js(B,"await M.releverTemperatures([{lieu:'gf',nom:'Grand frigo stock',t:3,max:7,etat:'ok'}],'Étudiant')",'');A.wait_for_timeout(30)
    rempl="const S=await import('./sync.js');try{await S.remplacerPartout(()=>E.restaurer(E.lireSauvegarde(a)));return 'ok'}catch(e){return e.message}"
    v(js(A,rempl,sv)=='ok','restauré');js(B,"await M.sortir({produitId:id(a),qte:1,par:'Étudiant'})",Z);G.hors=set();sync(B,B);B.wait_for_timeout(800);sync(B,A,B)
    k=[x for x in meta(A) if x.startswith('temp-')];v(k and len(meta(A)[k[0]])==1,'température gardée');v((stock(A,Z),stock(B,Z))==(9,9),('sortie après = reprise, avant = à vérifier',stock(A,Z),stock(B,Z)));av=meta(B)['aVerifier'];v(len(av)==2 and stock(B,C)==0,av)
    v(B.locator('nav a').count()==4 and 'à vérifier' in T(B),'tablette toujours étudiante '+str(B.locator('nav a').count()));
    B.click('[data-a=quitterEtudiant]');pin(B);B.wait_for_timeout(500);v(B.locator('nav a').count()==6 and 'Saisies à vérifier (2)' in T(B),T(B)[:300]);B.locator('.item',has_text='Entrée').locator('[data-a=reprendreSaisie]').click();B.wait_for_timeout(600);B.locator('.item',has_text='Sortie').locator('[data-a=ignorerSaisie]').click();dl(B).locator('[data-ok]').click();B.wait_for_timeout(500);sync(B,A);v(stock(A,C)==7 and 'Saisies à vérifier' not in T(B),stock(A,C))
    # retour automatique, sans attendre 5 minutes
    B.clock.install();B.clock.fast_forward(6*60*1000);B.wait_for_timeout(300);B.wait_for_timeout(6000);v(B.locator('nav a').count()==4,'retour auto '+str(B.locator('nav a').count()));B.close();B=appareil('B2');entrer(B);B.wait_for_selector('nav')
    # ── PIN : pause, et demandé à chaque fois
    go(A,'#/reglages');A.click('[data-a=vider]')
    for i in range(5):pin(A,'000%d'%i)
    v('1 minute' in dl(A).inner_text(),dl(A).inner_text());pin(A);v('Attendre encore' in dl(A).inner_text(),'pause');dl(A).locator('[data-fermer]').click();A.reload();A.wait_for_selector('nav');go(A,'#/reglages');A.click('[data-a=vider]');pin(A);v('Attendre encore' in dl(A).inner_text(),'pause gardée après rechargement');dl(A).locator('[data-fermer]').click()
    A.evaluate("import('./db.js').then(d=>d.ecrireMeta('pinEssais',{n:0,jusqua:0}))");A.click('[data-a=vider]');pin(A);v(dl(A).locator('[data-ok]').count()==1,'bon code');dl(A).locator('[data-fermer]').click();A.wait_for_timeout(200);A.click('[data-a=vider]');v(dl(A).locator('[name=pin]').count()==1,'redemandé');dl(A).locator('[data-fermer]').click()
    # ── limite Google pendant une restauration : rien ne change, l'app reste utilisable
    sync(A,B);avant=etat(A);vrai=G.commit;q=[0]
    def limite(W):
        q[0]+=len(W)
        return (429,{'error':{'code':429,'status':'RESOURCE_EXHAUSTED','message':'Quota'}}) if q[0]>0 else vrai(W)
    G.commit=limite;go(A,'#/reglages');A.click('[data-a=viderTout]');pin(A);dl(A).locator('[data-ok]').click();A.wait_for_function("document.querySelector('#toast').textContent.includes('Rien')");v(etat(A)==avant and A.locator('dialog').count()==0,'inchangé après échec');
    js(A,"await M.entrer({produitId:id(a),qte:3,par:'Ana'})",Z);A.evaluate("import('./sync.js').then(S=>S.synchroniser())");A.wait_for_timeout(500);v('Partage en pause' in A.locator('.tete').inner_text(),A.locator('.tete').inner_text());A.reload();A.wait_for_selector('nav');v(stock(A,Z)==stock(B,Z)+3,'utilisable après redémarrage')
    G.commit=vrai;sync(A,B);v(etat(A)==etat(B),'reprise du partage')
    # fermeture au milieu d'une restauration
    js(A,"await E.restaurer(JSON.parse(a))",json.dumps({'format':'stock-mozaik','version':1,'creeLe':'2026-01-01','donnees':{x:[] for x in('produits','lots','mouvements','bons','reliquats','meta')}}));A.reload();A.wait_for_selector('nav');A.wait_for_timeout(500);v(etat(A)['lots']==etat(B)['lots'] and len(etat(A)['produits'])==len(P),'retour à l’état d’avant après coupure')
    # réponse perdue pendant une restauration réussie
    sv=js(A,"return E.creerSauvegarde()",'');js(A,"await M.entrer({produitId:id(a),qte:50,par:'Ana'})",Z);sync(A,B);r=js(A,rempl,sv);sync(A,B,A,B);v(r=='ok' and etat(A)==etat(B) and stock(A,Z)==stock(B,Z),(r,stock(A,Z),stock(B,Z)))
    # deuxième onglet
    D2=A.context.new_page();D2.goto(U);D2.wait_for_selector('nav');go(D2,'#/stock');n0=D2.locator('tbody tr').count();js(A,"await M.entrer({produitId:P[30].id,qte:4,par:'Ana'})",'');D2.wait_for_timeout(2500);v(D2.locator('tbody tr').count()==n0+1,('onglet',n0,D2.locator('tbody tr').count()));D2.close()
    # appareil ancien avec ses propres données : PIN du stock partagé exigé
    G.hors={'V'};
    cx=b.new_context(viewport={'width':1280,'height':800},locale='fr-BE');G.installer(cx,'V2');V=cx.new_page();V.set_default_timeout(9000);V.goto(U);V.locator('[data-form=connexion]').wait_for();js(V,"const p=M.nouveauProduit({nom:'Vieux'});await M.enregistrerProduit(p);await M.entrer({produitId:p.id,qte:1,par:'x'});await d.ecrireMeta('reglages',{prenoms:['x']});await d.ecrireMeta('pin',{sel:'a',hash:'b'})",'');entrer(V);V.locator('[data-a=utiliserIci]').wait_for();V.click('[data-a=utiliserIci]');dl(V).locator('[data-ok]').click();V.wait_for_timeout(500);v(dl(V).locator('[name=pin]').count()==1,'PIN demandé');pin(V,'9999');v('incorrect' in dl(V).inner_text(),'faux pin');dl(V).locator('[data-fermer]').click();V.click('[data-a=utiliserPartage]');dl(V).locator('[data-ok]').click();V.wait_for_selector('nav');v(len(etat(V)['produits'])==len(P),'partagé adopté')
    print('contrôles réussis :',ok,[e[:200] for e in E if 'Firestore' not in e and 'vient de compter' not in e]);b.close()
s.terminate()
