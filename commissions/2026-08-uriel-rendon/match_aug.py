import re, json, bisect, subprocess
from collections import defaultdict
def money(s):
    s=str(s).replace('$','').replace(',','').strip(); neg=s.startswith('-') or s.endswith('-') or s.startswith('(')
    v=float(s.strip('()-')); return -v if neg else v
D=lambda s: re.sub(r'\D','',str(s or ''))
txt=subprocess.run(['pdftotext','pdfs/06_Progressive_August.pdf','-'],capture_output=True,text=True).stdout
pt=' '.join(l.strip() for l in txt.splitlines())
sig=re.compile(r'(?P<date>\d{2}/\d{2}/\d{4})\s+(?P<gross>-?[\d,]+\.\d{2})\s+0\.00\s+0\.00\s+(?P<billed>-?[\d,]+\.\d{2})\s+[\d,.-]+\s+(?P<rate>[\d.]+)\s+(?P<gc>-?[\d,]+\.\d{2})\s+(?P<net>-?[\d,]+\.\d{2})')
pols=[(m.start(),m.group()) for m in re.finditer(r'\b\d{9}\b',pt)]; ps=[p[0] for p in pols]
CODES=['New Business','Renewal','Endorsement','Reinstatement','Cancellation','Cancel','Credit','Rewrite','Adjustment','MVRChargeback']
prog=[]
for m in sig.finditer(pt):
    i=bisect.bisect_left(ps,m.start())-1; pol=pols[i][1]
    win=pt[pols[i][0]:m.start()]
    code=next((c for c in CODES if c in win),'')
    if not code: code=next((c for c in CODES if c in pt[m.start()-200:m.start()]),'Other')
    prog.append(dict(carrier='Progressive',policy=pol,tran=code,date=m.group('date'),prem=money(m.group('gross')),rate=float(m.group('rate'))*100,comm=money(m.group('gc'))))
print('Progressive',len(prog),round(sum(p['comm'] for p in prog),2),'printed 19,468.25')
C=json.load(open('work/carriers.json'))
kem=[dict(carrier='Kemper / Infinity',policy=k['policy'],name=k['name'],tran=k['act'],date=k['date'],prem=k['prem'],rate=10.0,comm=k['comm']) for k in C['kemper']]
print('Kemper',len(kem),round(sum(k['comm'] for k in kem),2),'printed 3,596.22')
G=json.load(open('work/geico.json'))
gc=[dict(carrier='GEICO',policy=g['policy'],name=g['name'],tran=(g['tran'] or 'New')+' ('+g['section']+')',date=g['eff'],prem=g['prem'],rate=g['rate'],comm=g['comm']) for g in G]
oh=[dict(carrier='Ocean Harbor',policy=o['policy'],name=o['name'],tran=o['act'],date=o['eff'],prem=o['prem'],rate=o['rate'],comm=o['comm']) for o in C['ocean']]
aw=[dict(carrier='AmWins',policy=a['policy'],name=a['name'],tran='',date=a['eff'],prem=a['prem'],rate=10,comm=a['comm']) for a in C['amwins']]
un=[dict(carrier='United Auto',policy=u['policy'],name=u['name'],tran=u['desc'],date=u['date'],prem=u['prem'],rate=u['rate'],comm=u['comm']) for u in C['united'] if not u['promo']]
allt=prog+kem+gc+oh+aw+un
b=json.load(open('raw_binderData.json'))[0]['value']
U=[e for e in b if e.get('agent')=='Uriel Rendon']
idx=defaultdict(list)
for e in U:
    k=D(e.get('policyNumber'))
    if len(k)>=6: idx[k].append(e)
allidx=defaultdict(set)
for e in b:
    k=D(e.get('policyNumber'))
    if len(k)>=6: allidx[k].add(e.get('agent'))
out=[]
for t in allt:
    k=D(t['policy'])
    if k in idx:
        e=sorted(idx[k],key=lambda e:e.get('entryDate') or '')[-1]
        t.update(binder_id=e['id'],customer=e.get('customerName'),binder_type=e.get('policyType'),binder_date=e.get('entryDate'),
                 binder_premium=e.get('basePremium'),binder_carrier=e.get('company'),others=sorted(a for a in allidx[k] if a and a!='Uriel Rendon'),
                 lob=e.get('lineOfBusiness'),docs=e.get('documentationStatus') or [])
        out.append(t)
print('matched',len(out),round(sum(t['comm'] for t in out),2))
json.dump(out,open('uriel_matched.json','w'),indent=1,default=str)
for t in out: print(f"{t['carrier'][:11]:11} {t['policy']:12} {t['tran'][:22]:22} {t['date']:10} {t['prem']:>9.2f} {t['comm']:>8.2f} | {t['customer'][:26]:26} {t['binder_type']} {t['binder_date']} {t['others']}")
