"""Parse the six October 2026 carrier statements into carriers.json.

Whole-agency statements. Each carrier's parsed total is printed against the
figure the carrier prints, so a dropped row shows up immediately.
National General had no October upload when this was run.
"""
import re, json, bisect, subprocess
from pypdf import PdfReader

P = 'oct/pdfs/'


def money(s):
    s = str(s).strip().replace('$', '').replace(',', '')
    neg = s.startswith('(') or s.startswith('-') or s.endswith('-')
    s = s.strip('()-').strip()
    v = float(s) if s not in ('', '.') else 0.0
    return -v if neg else v


def text(f, layout=False):
    cmd = ['pdftotext'] + (['-layout'] if layout else []) + [P + f, '-']
    return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout


def pages(f):
    return [pg.extract_text() for pg in PdfReader(P + f).pages]


out = {}

# ---- Progressive: the layout text keeps each transaction as a block of lines
# ending on the policy-period end date. Each block must hold exactly one amount
# row and exactly one policy number (9 digits personal, 8 digits commercial).
PL = text('05_DetailedStatement20261112.pdf', layout=True).splitlines()
start = next(i for i, l in enumerate(PL) if 'Insured Name' in l) + 1
sig = re.compile(r'(?P<date>\d{2}/\d{2}/\d{4})\s+(?P<gross>-?[\d,]+\.\d{2})\s+-?[\d,]+\.\d{2}\s+-?[\d,]+\.\d{2}\s+'
                 r'(?P<billed>-?[\d,]+\.\d{2})\s+[\d,.-]+\s+(?P<rate>[\d.]+)\s+(?P<gc>-?[\d,]+\.\d{2})\s+(?P<net>-?[\d,]+\.\d{2})')
term = re.compile(r'^\s{0,3}\d\d/\d\d/\d{4}(?!\s*-)')
polre = re.compile(r'^\s{0,3}(\d{8,9})\b')
CODES = ['New Business', 'Renewal', 'Reinstatement', 'Cancel', 'Rewrite', 'Endorsement', 'Adjustment']
prog, cur = [], []
for ln in PL[start:]:
    cur.append(ln)
    if not term.match(ln):
        continue
    blk, cur = cur, []
    ms = [m for l in blk for m in sig.finditer(l)]
    pn = [polre.match(l).group(1) for l in blk if polre.match(l)]
    assert len(ms) == 1 and len(pn) == 1, blk
    m = ms[0]
    body = ' '.join(blk)
    code = next((c for c in CODES if c in body), 'Other')
    if code == 'Endorsement' and re.search(r'\bCredit\b', body):
        code = 'Credit Endorsement'
    name = ' '.join(l[:22].strip() for l in blk if re.match(r'^[A-Z]', l) and not sig.search(l[:0]) and
                    not re.match(r'^(Insured Name|Prod|Agt|Pre)\b', l.strip()) and l[:22].strip() and l[22:28].strip() == '')
    prog.append(dict(carrier='Progressive', policy=pn[0], name=name, tran=code, date=m.group('date'),
                     prem=money(m.group('gross')), rate=round(float(m.group('rate')) * 100, 2), comm=money(m.group('gc'))))
print('Progressive ', len(prog), round(sum(p['comm'] for p in prog), 2), '(printed AGENT TOTAL 31,273.13)')
out['progressive'] = prog

# ---- Kemper / Infinity
kraw = '\n'.join(pages('02_Kemper.pdf')).splitlines()
kj = []
for ln in kraw:
    if re.match(r'^\d+-\d+\s', ln):
        kj.append(ln)
    elif kj and not re.search(r'-?\$?[\d,]+\.\d{2}\s*$', kj[-1]):
        kj[-1] += ' ' + ln.strip()
    else:
        kj.append(ln)
kline = re.compile(r'^(?P<acct>\d+-\d+)\s+(?P<name>.+?)\s+(?P<date>\d{2}/\d{2}/\d{4})\s+(?P<act>\S+)\s+0\.1\s+'
                   r'(?P<prem>-?\$?[\d,]+\.\d{2})\s+\$?[\d,.-]+\s+\$?[\d,.-]+\s+\$?[\d,.-]+\s+(?P<net>-?\$?[\d,]+\.\d{2})\s*$')
kem = []
for ln in kj:
    m = kline.match(ln.strip())
    if m and not m.group('acct').startswith('5517897-'):
        kem.append(dict(carrier='Kemper / Infinity', policy=m.group('acct').split('-')[0], name=m.group('name').strip(),
                        tran=m.group('act'), date=m.group('date'), prem=money(m.group('prem')), rate=10.0,
                        comm=money(m.group('net'))))
print('Kemper      ', len(kem), round(sum(k['comm'] for k in kem), 2), '(printed commission due 3,605.93)')
out['kemper'] = kem

# ---- GEICO (rows wrap over three lines)
L = text('06_Geico_Oct.pdf', layout=True).splitlines()
row = re.compile(r'^\s*(I\d{6})\s+(?:(?P<nm>[A-Za-z][A-Za-z .\'-]+?)\s{2,})?(?P<eff>\d\d/\d\d/\d{4})\s+(?:(?P<code>[A-Za-z]+)\s+)?'
                 r'(?P<td>\d\d/\d\d/\d{4})\s+(?P<prem>\(?\$[\d,]+\.\d\d\)?)\s+(?P<rate>[\d.]+)%\s+(?:[A-D]\s+)?(?:\w+\s+)?'
                 r'(?P<comm>\(?\$[\d,]+\.\d\d\)?)')
section = 'First Year'
gc = []
for i, ln in enumerate(L):
    if 'Renewal Year Commission' in ln:
        section = 'Renewal Year'
    m = row.match(ln)
    if not m:
        continue
    pol, prev = None, ''
    for j in (i - 1, i - 2):
        pm = re.search(r'(\d{10})-', L[j])
        if pm:
            pol, prev = pm.group(1), L[j]
            break
    # insured name wraps over the line above, this line and the line below
    up = re.search(r'\d{10}-\s+\S+(?: \S+)*\s{2,}(\S+(?: \S+)*)', prev)
    dn = re.search(r'^\s*\d{5,}\s+\S+(?: \S+)*\s{2,}(\S+(?: \S+)*)', L[i + 1])
    name = ' '.join(x for x in [up.group(1) if up else '', m.group('nm') or '', dn.group(1) if dn else ''] if x).strip()
    gc.append(dict(carrier='GEICO', policy=pol, name=name, tran=(m.group('code') or 'New') + ' (' + section + ')',
                   date=m.group('eff'), prem=money(m.group('prem')), rate=float(m.group('rate')),
                   comm=money(m.group('comm'))))
print('GEICO       ', len(gc), round(sum(g['comm'] for g in gc), 2), '(printed Commissions 728.59)')
out['geico'] = gc

# ---- Ocean Harbor (Pearl)
oh = []
for ln in text('03_Ocean.pdf', layout=True).splitlines():
    m = re.match(r'^(?P<name>[A-Z].+?,\s*[A-Z].*?)\s+(?P<pol>P\d{12})\s+(?P<eff>\d{2}/\d{2}/\d{4})\s+'
                 r'(?P<act>NEW|REN|CANC|REI|END|UCC|UCR)\s+(?P<rest>.+)$', ln.strip())
    if not m:
        continue
    nums = re.findall(r'-?\(?\$[\d,]+\.\d{2}\)?', m.group('rest'))
    rate = re.search(r'([\d.]+)%', m.group('rest'))
    oh.append(dict(carrier='Ocean Harbor', policy=m.group('pol'), name=m.group('name').strip(), tran=m.group('act'),
                   date=m.group('eff'), prem=money(nums[0]), rate=float(rate.group(1)), comm=money(nums[2])))
print('Ocean Harbor', len(oh), round(sum(x['comm'] for x in oh), 2), '(printed Commission Due 534.29)')
out['ocean'] = oh

# ---- United Auto: commission earned prints with a trailing minus. The 3%
# promotional incentive lines are kept, flagged, and attached to the policy above.
un = []
u_re = re.compile(r'^(?:01\s+(?P<pol>UA[A-Z]\s*-?\s*\d+)\s+)?(?P<date>\d{2}/\d{2}/\d{2})\s+(?P<ren>\*R\s+)?'
                  r'(?P<desc>[A-Z][A-Z ()]+?)\s{2,}(?P<name>.+?)\s+(?P<prem>[\d,]*\.\d{2}-?)\s+'
                  r'(?P<comm>[\d,]*\.\d{2}-?)\s+(?P<due>[\d,]*\.\d{2}-?)\s+(?P<pct>[\d.]+)\s*$')
last = ''
for ln in text('04_United_Oct.PDF', layout=True).splitlines():
    m = u_re.match(ln.strip())
    if not m:
        continue
    promo = 'PROMOTIONAL' in m.group('desc')
    if m.group('pol'):
        last = re.sub(r'\s+', '', m.group('pol'))
    un.append(dict(carrier='United Auto', policy=last, name=m.group('name').strip(),
                   tran=m.group('desc').strip() + (' (renewal)' if m.group('ren') else ''), date=m.group('date'),
                   prem=money(m.group('prem')), rate=float(m.group('pct')), comm=-money(m.group('comm')), promo=promo))
print('United Auto ', len(un), round(sum(u['comm'] for u in un), 2), '(printed current balance 474.64);',
      'excl. promo', round(sum(u['comm'] for u in un if not u['promo']), 2))
out['united'] = un

# ---- Amwins: 10% of net cash collected
aw = []
a_re = re.compile(r'^(?P<agent>\d{6})\s+(?P<pol>\S+)\s+(?P<eff>\d{2}/\d{2}/\d{4})\s+(?P<name>.+?)\s+\$(?P<prem>[\d,]+\.\d{2})\s+'
                  r'\$(?P<gross>[\d,]+\.\d{2})\s+\$(?P<fees>[\d,]+\.\d{2})\s+\$(?P<net>[\d,]+\.\d{2})\s+(?P<type>\w)\s+'
                  r'(?P<pct>\d+)%\s+\$(?P<comm>[\d,]+\.\d{2})')
for ln in text('01_Amwins_Oct.PDF', layout=True).splitlines():
    m = a_re.match(ln.strip())
    if m:
        aw.append(dict(carrier='Amwins', policy=m.group('pol'), name=m.group('name').strip(), tran='Cash collected',
                       date=m.group('eff'), prem=money(m.group('net')), rate=float(m.group('pct')), comm=money(m.group('comm'))))
print('Amwins      ', len(aw), round(sum(a['comm'] for a in aw), 2), '(printed AGENCY TOTAL 53.97)')
out['amwins'] = aw

json.dump(out, open('carriers.json', 'w'), indent=1)
