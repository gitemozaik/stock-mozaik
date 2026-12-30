"""Essais de solidité : réponses simultanées, heure fausse, longue absence, saisie refusée, coupure à chaque étape d une restauration.
Même lancement que essais_partage.py. Durée : quelques minutes.
"""
import subprocess,time,json,sys
from playwright.sync_api import sync_playwright
from faux_serveur import Faux
s=subprocess.Popen(['python3','-m','http.server','8172','-d','..'],stdout=-3,stderr=-3);time.sleep(1);ok=0;G=Faux();U='http://localhost:8172/'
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
    js(A,"await E.importerCatalogue(a)",CAT);sync(A);B=appareil('B');entrer(B);B.wait_for_selector('nav');C=appareil('C');entrer(C);C.wait_for_selector('nav')
    P=etat(A)['produits'];nom=lambda d:next(p['nom'] for p in P if p['nom'].startswith(d));Y=nom('Yaourt nature');K=nom('Cornflakes');Z=nom('Concombre')
    meta=lambda g:{m['cle']:m['valeur'] for m in g.evaluate("import('./db.js').then(d=>d.transaction(['meta'],'readonly',s=>s('meta').tous()))")}
    go=lambda g,h:(g.evaluate('h=>location.hash=h',h),g.wait_for_timeout(400));dl=lambda g:g.locator('dialog').last;T=lambda g:g.locator('main').inner_text()
    REG=lambda g:js(g,"const p=P.find(p=>p.nom===a);return M.regime(p,'gluten')",K);rec=lambda g,n:next(p for p in etat(g)['produits'] if p['nom']==n)['aRecompter']
    FIGE="const vrai=Date.prototype.toISOString;Date.prototype.toISOString=()=>'2026-12-29T12:00:00.000Z';try{%s}finally{Date.prototype.toISOString=vrai}"
    dire=lambda g,v2,q,fige=True:js(g,(FIGE if fige else "%s")%"const p=P.find(p=>p.nom===a[0]);await M.enregistrerRegimes(p.id,{gluten:a[1]},p.refs.map(r=>r.fournisseur),a[2])",[K,v2,q])
    # 1 même milliseconde, tous les ordres, trois appareils
    for ordre in ((A,B),(B,A)):
        for avis in (('oui','non'),('non','oui')):
            dire(A,None,'Ana',False);sync(A,B,C);G.hors={'A','B'};dire(A,avis[0],'Ana');dire(B,avis[1],'Bob');G.hors=set();sync(*ordre);sync(*ordre);sync(*ordre);sync(C);v([REG(g) for g in(A,B,C)]==['non']*3,('même milliseconde',avis,[REG(g) for g in(A,B,C)]))
    G.hors={'A','B'};cpt=FIGE%"await M.compterProduit({produitId:id(a[0]),emplacement:'gf',lignes:[],nouveaux:[{qte:8,date:null,typeDate:'DLC'}],par:a[1],vu:null})";js(A,cpt,[Y,'Ana']);js(B,cpt,[Y,'Bob']);G.hors=set();sync(A,B,A,B,C);v(rec(A,Y) and rec(B,Y) and rec(C,Y),'comptages même milliseconde')
    # 2 sortie forcée puis annulation, partagée
    js(A,"await M.entrer({produitId:id(a),qte:3,par:'x',emplacement:'gf'});const op=await M.sortir({produitId:id(a),qte:5,par:'x',forcer:true});await M.annulerOperation(op,'x')",Z);sync(A,B);v((stock(A,Z),stock(B,Z))==(3,3),('forcée',stock(A,Z),stock(B,Z)))
    # 3 heure fausse et restauration
    rempl="const S=await import('./sync.js');try{await S.remplacerPartout(()=>E.restaurer(E.lireSauvegarde(a)));return 'ok'}catch(e){return e.message}"
    for h in (4,-4,0):
        sync(A,B,C);D2=appareil(f'H{h}');D2.close();cx=b.new_context(viewport={'width':1280,'height':800},locale='fr-BE',timezone_id='Europe/Brussels');G.installer(cx,'H');H=cx.new_page();H.set_default_timeout(9000);H.add_init_script(f"(()=>{{const D=Date,d={h}*36e5;window.Date=class extends D{{constructor(...a){{a.length?super(...a):super(D.now()+d)}}static now(){{return D.now()+d}}}}}})()");H.goto(U);entrer(H);H.wait_for_selector('nav');H.wait_for_timeout(1200)
        v(('heure de cet appareil est fausse' in T(H))==(h!=0),('bandeau heure',h,T(H)[:120]));
        if h==4:pass;
        q0=stock(A,Z);sv=js(A,"return E.creerSauvegarde()",'');G.hors={'H'};js(H,"await M.sortir({produitId:id(a),qte:1,par:'x'})",Z);H.wait_for_timeout(50);v(js(A,rempl,sv)=='ok','rest');js(H,"await M.sortir({produitId:id(a),qte:1,par:'y'})",Z);G.hors=set();sync(H,H);H.wait_for_timeout(700);sync(H,A,B)
        n=len(meta(H).get('aVerifier',[]));v((stock(A,Z),n)==((q0,2) if h else (q0-1,1)),('heure',h,'avant',q0,'après',stock(A,Z),'à vérifier',n));cx.close()
    # 4 appareil avec un catalogue mais aucun mouvement : on demande
    cx=b.new_context(viewport={'width':1280,'height':800},locale='fr-BE');G.installer(cx,'V');V=cx.new_page();V.set_default_timeout(9000);V.goto(U);V.locator('[data-form=connexion]').wait_for();js(V,"await E.importerCatalogue(a)",CAT);entrer(V);V.locator('[data-a=utiliserPartage]').wait_for();v(True,'');V.click('[data-a=utiliserPartage]');dl(V).locator('[data-ok]').click();V.wait_for_selector('nav');cx.close()
    # 5 saisie refusée par Google : les autres passent
    vrai=G.commit
    def refuse(W):return (400,{'error':{'code':400,'status':'INVALID_ARGUMENT','message':'Document trop grand'}}) if 'POISON' in json.dumps(W) else vrai(W)
    G.commit=refuse;q0=stock(B,Z);js(A,"const p=P.find(p=>p.nom===a);await M.enregistrerProduit({...p,nom:p.nom+' POISON'},p);await M.sortir({produitId:id(a),qte:1,par:'x'})",Z);sync(A,B);A.wait_for_timeout(300);v(stock(B,Z)==q0-1,('les autres passent',q0,stock(B,Z)));v('refusée par Google' in A.locator('.tete').inner_text(),A.locator('.tete').inner_text());G.commit=vrai;js(A,"const p=P.find(p=>p.nom===a+' POISON');await M.enregistrerProduit({...p,nom:a},p)",Z);sync(A,B);v(etat(A)==etat(B) and 'À jour' in A.locator('.tete').inner_text(),'réparé')
    # 5b B n'est pas averti d'un remplacement et envoie encore dans l'ancienne base : rien ne se perd
    q0=stock(A,Z);sv=js(A,"return E.creerSauvegarde()",'');base0=js(B,"return (await d.lireMeta('sync')).base",'');vr=G.commit
    def sans_avis(W):
        W=[w for w in W if 'base~suivante' not in json.dumps(w)]
        return vr(W) if W else (200,{'writeResults':[{'updateTime':G.ts()}],'commitTime':G.ts()})
    G.commit=sans_avis;v(js(A,rempl,sv)=='ok','remplacé');js(B,"await M.sortir({produitId:id(a),qte:1,par:'y'})",Z);sync(B);v(js(B,"return (await d.lireMeta('sync')).base",'')==base0,'B encore sur l’ancienne');G.commit=vr;B.reload();B.wait_for_selector('nav');B.wait_for_timeout(800);sync(B,A,B);v((stock(A,Z),stock(B,Z))==(q0-1,q0-1) and not meta(B).get('aVerifier'),('ancienne base',q0,stock(A,Z),stock(B,Z)))
    # 6 même relivraison sur deux appareils hors ligne
    js(A,"const p=P.find(p=>p.nom===a);await d.transaction(['reliquats'],'readwrite',s=>s('reliquats').ajouter({id:'R1',bonId:'b1',ligneId:'l0',numero:'1',fournisseur:'F',produitId:p.id,libelle:'x',uniteColis:'carton',contenance:1,prixColis:1,qteCommandee:4,qteManquante:4,statut:'ouvert',suites:[],creeLe:'2026-12-01'}))",Y);sync(A,B);q0=stock(A,Y);G.hors={'A','B'};rl="await M.relivrerReliquat({id:'R1',qteColis:4,produitId:id(a),contenance:1,par:'x',emplacement:'gf'})";js(A,rl,Y);js(B,rl,Y);G.hors=set();sync(A,B,A,B);v((stock(A,Y),stock(B,Y))==(q0+4,q0+4),('relivraison',q0,stock(A,Y),stock(B,Y)))
    # 7 fermer sans enregistrer
    go(A,'#/accueil');go(A,'#/zone/gf');A.locator('.compter',has_text=Y).first.click();dl(A).locator('[name=d]').first.fill('3');dl(A).locator('[data-fermer]').click();v(A.locator('dialog').count()==1 and 'sans enregistrer' in dl(A).inner_text(),'prévenu');A.keyboard.press('Escape');A.wait_for_timeout(200);v(A.locator('dialog').count()==0,'fermé au 2e');A.locator('.compter',has_text=Y).first.click();dl(A).locator('[data-fermer]').click();v(A.locator('dialog').count()==0,'sans saisie : un appui')
    # 8 deux semaines d'absence, trois appareils
    G.hors={'C'};js(C,"for(let i=0;i<4;i++)await M.entrer({produitId:P[30+i].id,qte:2,par:'c'});const p=P[31];await M.enregistrerProduit({...p,seuil:7},p)",'')
    for j in range(14):
        js((A,B)[j%2],"for(let i=0;i<12;i++){const p=P[10+(a*7+i)%30];await M.entrer({produitId:p.id,qte:5,par:'z'});await M.sortir({produitId:p.id,qte:2,par:'z'})}const q=P[31];if(a===5)await M.enregistrerProduit({...q,alerte:9},q);await M.releverTemperatures([{lieu:'gf',nom:'g',t:3,max:7,etat:'ok'}],'z')",j);sync(A,B)
    G.hors=set();sync(C,A,B,C);q=etat(A)['produits'];v(etat(A)==etat(B)==etat(C) and any(p['seuil']==7 and p['alerte']==9 for p in q),'absent deux semaines')
    # 9 coupure à chaque étape d'une restauration : avant ou après l'écriture, avec ou sans redémarrage
    G.docs={k:x for k,x in G.docs.items()};rep=G.rep;compte=[0];N1=[]
    petit=json.loads(js(A,"return E.creerSauvegarde()",''));cible=json.dumps(petit)
    def total(g):return sorted((l['id'],l['qte']) for l in etat(g)['lots'])
    ref=total(A);cas=0;mauvais=[];reouverts=[0]
    for mode,SUITE in(('avant',False),('apres',False),('avant',True),('ferme',True)):
        k=1
        while k<14:
            js(A,"await M.entrer({produitId:P[45].id,qte:1,par:'k'})",'');sync(A,B);vieux=total(A);compte[0]=0;fait=[False]
            def coupe(r,nomd):
                if nomd=='A' and r.request.method!='OPTIONS' and actif[0]:
                    compte[0]+=1
                    if compte[0]==k or (mode!='apres' and SUITE and compte[0]>=k):
                        fait[0]=True
                        if mode=='apres':
                            f=r.fulfill;r.fulfill=lambda **z:None;rep(r,nomd);r.fulfill=f
                        return r.abort('connectionreset')
                return rep(r,nomd)
            actif=[True];G.rep=coupe;res=js(A,rempl,cible);actif[0]=False
            if mode=='ferme':A.reload();A.wait_for_selector('nav');A.wait_for_timeout(300)
            G.rep=rep;sync(A,B,A,B);
            if total(A)!=total(B):js(B,"const S=await import('./sync.js')",'');B.reload();B.wait_for_selector('nav');B.wait_for_timeout(500);reouverts[0]+=1;sync(A,B,A)
            B.wait_for_timeout(50);sync(B,A);a1,b1=total(A),total(B);cas+=1
            if a1!=b1 or a1 not in(ref,vieux) or (res=='ok')!=(a1==ref):mauvais.append((mode,k,res,len(a1),len(b1),a1==ref,b1==ref,a1==vieux,b1==vieux))
            if not fait[0]:break
            k+=1
        N1.append((mode,k))
    print('coupures :',cas,'dont B rouvert',reouverts[0],'cas',N1);v(not mauvais,mauvais)
    print('contrôles réussis :',ok,[e[:160] for e in E if 'Firestore' not in e and '400' not in e]);b.close()
s.terminate()
