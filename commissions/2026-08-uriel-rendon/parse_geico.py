import pdfplumber,json,re
def money(s):
    s=s.replace('$','').replace(',','').strip(); neg=s.startswith('(')
    v=float(s.strip('()')); return -v if neg else v
out=[];section='First Year'
with pdfplumber.open('pdfs/01_Geico_August.pdf') as pdf:
    for pg in pdf.pages:
        txt=pg.extract_text() or ''
        for t in pg.extract_tables():
            for r in t:
                if r[0] and 'Renewal Year' in r[0]: section='Renewal Year'
                if r[0] and 'First Year' in r[0]: section='First Year'
                if r[0] and re.match(r'I\d{6}',r[0]) and r[1] and re.search(r'\d{10}',r[1]):
                    out.append(dict(policy=re.search(r'\d{10}',r[1]).group(),name=' '.join(r[3].split()),eff=r[4],tran=r[5] or '',
                      date=r[6],prem=money(r[7]),rate=float(r[8].strip('%')),comm=money(r[11]),section=section))
print(len(out),round(sum(g['comm'] for g in out),2),'printed 2,396.88')
for s in ('First Year','Renewal Year'): print(s,round(sum(g['comm'] for g in out if g['section']==s),2))
json.dump(out,open('work/geico.json','w'),indent=1)
