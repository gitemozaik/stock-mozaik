"""Faux Firestore REST + connexion, partagé entre plusieurs navigateurs. Reproduit commit (masque, transformations, conditions), runQuery, batchGet, transactions."""
import json,time,base64,re,threading,urllib.parse
class Faux:
    def __init__(s): s.docs={};s.t=time.time();s.stats={'lus':0,'ecrits':0,'requetes':0};s.hors=set();s.perdre=0;s.bizarre=[];s.lock=threading.Lock();s.mdp='bon'
    def ts(s):
        s.t=max(time.time(),s.t+0.000002);f='%.6f'%s.t;return time.strftime('%Y-%m-%dT%H:%M:%S',time.gmtime(int(f.split('.')[0])))+'.'+f.split('.')[1]+'Z'
    def installer(s,cx,nom):
        cx.route('**://*.googleapis.com/**',lambda r:s.rep(r,nom))
    def rep(s,r,nom):
        q=r.request;u=q.url;H={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}
        out=lambda c,b:r.fulfill(status=c,headers=H,content_type='application/json',body=json.dumps(b))
        if nom in s.hors:return r.abort('internetdisconnected')
        if q.method=='OPTIONS':return out(200,{})
        s.stats['requetes']+=1
        body=(q.post_data_buffer or b'').decode('utf-8')
        if 'signInWithPassword' in u:
            if json.loads(body)['password']!=s.mdp:return out(400,{'error':{'code':400,'message':'INVALID_LOGIN_CREDENTIALS'}})
            return out(200,{'idToken':s.jeton(),'refreshToken':'r','expiresIn':'3600','localId':'U1','email':'gite@test.be'})
        if 'accounts:lookup' in u:return out(200,{'users':[{'localId':'U1','email':'gite@test.be','lastLoginAt':'1','createdAt':'1'}]})
        if 'securetoken' in u:return out(200,{'id_token':s.jeton(),'access_token':s.jeton(),'refresh_token':'r','expires_in':'3600','user_id':'U1'})
        if not q.headers.get('authorization'):return out(403,{'error':{'code':403,'status':'PERMISSION_DENIED','message':'no'}})
        b=json.loads(body) if body else {};act=u.split('?')[0].rsplit(':',1)[-1];racine=re.search(r'v1/(projects/[^:?]+?/documents)',urllib.parse.unquote(u))[1]
        parent=urllib.parse.unquote(re.search(r'v1/([^?]+):\w+$',u.split('?')[0])[1])
        if True:
            if act=='beginTransaction':return out(200,{'transaction':'dHg='})
            if act=='rollback':return out(200,{})
            if act=='batchGet':
                n=s.ts();s.stats['lus']+=len(b['documents']);return out(200,[({'found':s.vue(d)} if d in s.docs else {'missing':d})|{'readTime':n} for d in b['documents']])
            if act=='runQuery':return out(200,s.requete(parent,b['structuredQuery']))
            if act=='commit':
                res=s.commit(b['writes'])
                if s.perdre>0:s.perdre-=1;return r.abort('connectionreset')   # écrit chez Google, réponse perdue
                return out(*res)
        s.bizarre.append(u);out(500,{'error':{'code':500,'status':'INTERNAL','message':'?'}})
    def jeton(s):return '.'.join(base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=') for x in({'alg':'none'},{'sub':'U1','user_id':'U1','exp':int(time.time())+3600,'iat':int(time.time())}))+'.x'
    def vue(s,n):return {'name':n,'fields':s.docs[n]['f'],'createTime':s.docs[n]['c'],'updateTime':s.docs[n]['u']}
    def requete(s,parent,q):
        col=q['from'][0]['collectionId'];L=[n for n in s.docs if n.rsplit('/',1)[0]==parent+'/'+col]
        ob=[o for o in q.get('orderBy',[]) if o['field']['fieldPath']!='__name__'];ch=ob[0]['field']['fieldPath'] if ob else None;desc=ob and ob[0].get('direction')=='DESCENDING'
        val=lambda n:list(s.docs[n]['f'][ch].values())[0] if ch else ''
        if ch:L=[n for n in L if ch in s.docs[n]['f']]
        w=q.get('where')
        if w:
            f=w.get('fieldFilter') or w['compositeFilter']['filters'][0]['fieldFilter'];assert f['op']=='GREATER_THAN',f
            norm=lambda t:re.sub(r'(\.\d+)?Z$',lambda m:((m[1] or '.')+'000000000')[:10]+'Z',t)
            seuil=norm(f['value']['timestampValue']);L=[n for n in L if norm(val(n))>seuil]
        L.sort(key=lambda n:(val(n),n),reverse=bool(desc))
        if q.get('startAt'):
            v=q['startAt']['values'];assert q['startAt'].get('before') is not True,'startAfter';k=(list(v[0].values())[0],v[1]['referenceValue']);L=[n for n in L if (val(n),n)>k]
        lim=q.get('limit');lim=lim if isinstance(lim,int) else (lim or {}).get('value');L=L[:lim] if lim else L;s.stats['lus']+=max(1,len(L));n=s.ts()
        return [{'document':s.vue(x),'readTime':n} for x in L] or [{'readTime':n}]
    def commit(s,W):
        n=s.ts()
        assert len(W)<=500
        for w in W:
            if 'delete' in w:s.docs.pop(w['delete'],None);s.stats['ecrits']+=1;continue
            if 'verify' in w:continue
            d=w['update'];nom=d['name'];f=d.get('fields',{});m=w.get('updateMask');s.stats['ecrits']+=1
            s.verif(f)
            vieux=s.docs.get(nom)
            if m is None:nv=f
            else:
                nv=json.loads(json.dumps(vieux['f'])) if vieux else {}
                for p in m.get('fieldPaths',[]):
                    seg=[x[1:-1].replace('\\`','`') if x[0]=='`' else x for x in re.findall(r'`(?:[^`\\]|\\.)*`|[^.]+',p)];src=f;ok=True
                    for i,k in enumerate(seg):
                        if k in src:
                            v=src[k];src=v.get('mapValue',{}).get('fields',{}) if i<len(seg)-1 else v
                        else:ok=False;break
                    c=nv
                    for k in seg[:-1]:c=c.setdefault(k,{'mapValue':{'fields':{}}})
                    # descendre dans les cartes
                    c=nv
                    for k in seg[:-1]:
                        if 'mapValue' not in c.get(k,{}):c[k]={'mapValue':{'fields':{}}}
                        c=c[k]['mapValue'].setdefault('fields',{})
                    if ok:c[seg[-1]]=src
                    else:c.pop(seg[-1],None)
            for t in w.get('updateTransforms',[]):assert t['setToServerValue']=='REQUEST_TIME';nv[t['fieldPath']]={'timestampValue':n}
            s.docs[nom]={'f':nv,'c':vieux['c'] if vieux else n,'u':n}
        return 200,{'writeResults':[{'updateTime':n} for _ in W],'commitTime':n}
    def verif(s,f):
        def rec(v,dans=False):
            if 'arrayValue' in v:
                assert not dans,'tableau dans un tableau';[rec(x,True) for x in v['arrayValue'].get('values',[])]
            if 'mapValue' in v:[rec(x) for x in v['mapValue'].get('fields',{}).values()]
        for v in f.values():rec(v)
