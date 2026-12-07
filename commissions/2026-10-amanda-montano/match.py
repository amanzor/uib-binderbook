"""Match every October carrier transaction to the binder book and decide the
original agent. Ownership never comes from the carrier statement: it comes only
from who created the policy's first New Business entry in the binder.

  hers      policy number has a New Business entry and the earliest one is Amanda's
  hers-name policy has no New entry under that number, but the same client's
            earliest New entry (matched by full name; same carrier preferred) is Amanda's
  imported  the first New entry carries Amanda's name but was bulk-loaded from the
            Monday.com board, not keyed by her -> not paid, listed for confirmation
  review    Amanda has entries on the policy but no New Business entry -> not paid
"""
import json, re
from collections import Counter
from book import AGENT, keys, toks, same_person, load_binder, is_new, original, keyed_by_agent

c = json.load(open('carriers.json'))
b, idx = load_binder()
T = [t for k in c for t in c[k]]

FAM = [('progressive', 'Progressive'), ('infinity|kemper', 'Kemper / Infinity'), ('geico', 'GEICO'),
       ('ocean', 'Ocean Harbor'), ('united', 'United Auto'), ('amwins', 'Amwins')]


def fam(company):
    for pat, f in FAM:
        if re.search(pat, str(company or ''), re.I):
            return f
    return ''


def full_name_match(a, b_):
    A, B = toks(a), toks(b_)
    return len(A) >= 2 and len(B) >= 2 and (A <= B or B <= A)


all_news = [e for e in b if is_new(e) and e.get('agent')]

import csv
nk = lambda n: ' '.join(sorted(toks(n)))
URIEL = {'864173304', '874159421', '6219229801', '939283178'}
FINAL_NAMES = [r['Client'] for r in csv.DictReader(open('Amanda_First_To_Report_Final.csv'))]
FINAL = {nk(n) for n in FINAL_NAMES}
REASS = {nk(r['Client (binder)']): r['Change Agent On Record to'] for r in csv.DictReader(open('Reassigned_Clients_Agent_On_Record.csv'))}
out, stats = [], Counter()
for t in T:
    es = [e for k in keys(t['policy']) for e in idx.get(k, [])]
    es = list({e['id']: e for e in es}.values())
    if t['carrier'] == 'United Auto':        # base-number collisions: the name must agree
        es = [e for e in es if same_person(t['name'], e.get('customerName'))]
    es.sort(key=lambda e: (e.get('entryDate') or '', e.get('id') or 0))
    t['entries'] = [dict(id=e['id'], date=e.get('entryDate'), type=e.get('policyType'), agent=e.get('agent'),
                         customer=e.get('customerName'), policy=e.get('policyNumber'), premium=e.get('basePremium'),
                         company=e.get('company'), lob=e.get('lineOfBusiness')) for e in es]
    oa, o, how = original(es)
    cls = 'other'
    if o:
        cls = 'hers' if oa == AGENT else 'other'
    else:
        # No New entry under this number: look for the client's New entry by name, same carrier.
        cust = es[-1].get('customerName') if es else t['name']
        strong = len(toks(cust)) >= 2 and all(len(x) >= 3 for x in toks(cust))
        pool = [e for e in all_news if strong and full_name_match(cust, e.get('customerName'))]
        same = [e for e in pool if fam(e.get('company')) == t['carrier']]
        cand = same or pool                  # same carrier first, then the client's first New anywhere
        cand.sort(key=lambda e: (e.get('entryDate') or '9999', e.get('id') or 0))
        if cand:
            o = cand[0]
            t['link_carrier'] = o.get('company')
            cls = 'hers-name' if o['agent'] == AGENT else 'other'
            how = 'client name'
        elif any(e.get('agent') == AGENT for e in es):
            cls = 'review'
        elif not es:
            cls = 'nobinder'
    # Owner decision (final): Amanda is paid renewals only on the clients on the reviewed
    # first-to-report list (Amanda_First_To_Report_Final.csv). Clients the owner moved to
    # Alberto Manzor / Uriel Rendon are excluded. Atias, Piediscalzi, Bryan Rivera and
    # Wilmer Rivera were set to Uriel earlier and stay out. New-business commission on a
    # policy she writes new is paid either way.
    nks = {nk(e.get('customerName')) for e in es} | ({nk(o.get('customerName'))} if o else set())
    nks.discard('')
    in_final = bool(nks & FINAL) or (not es and any(full_name_match(t['name'], n) for n in FINAL_NAMES))
    pk = (keys(t['policy']) or [''])[0]
    reass = [REASS[n] for n in nks if n in REASS]
    if pk in URIEL: reass = ['Uriel Rendon']
    if in_final and not reass:
        cls, how = 'hers', how or 'first-to-report list'
        oa = AGENT
        if o: o = dict(o, agent=AGENT)
    elif cls in ('hers', 'hers-name', 'other') and (reass or o is not None and False):
        t['reassigned'] = reass[0] if reass else 'Alberto Manzor'
        cls = 'other'
    elif cls in ('hers', 'hers-name'):
        t['reassigned'] = 'Alberto Manzor'
        cls = 'other'
    if cls != 'hers':
        amanda_new = [e for e in es if is_new(e) and e.get('agent') == AGENT and keyed_by_agent(e) and (e.get('entryDate') or '') >= '2026-09-01']
        if amanda_new and str(t['tran']).lower().startswith('new'):
            cls, how = 'newbiz', 'new business she wrote'
    t['cls'], t['how'] = cls, how
    t['promo'] = bool(t.get('promo'))
    t['orig'] = dict(id=o['id'], date=o.get('entryDate'), agent=(oa if how in ('Agent On Record', 'First New entry') else o.get('agent')), customer=o.get('customerName'),
                     policy=o.get('policyNumber'), source=o.get('source')) if o else None
    t['name_ok'] = same_person(t['name'], (o or (es[-1] if es else {})).get('customerName')) if t['name'] else None
    stats[cls] += 1
    out.append(t)

print(stats)
for cls in ('hers-name', 'review'):
    print('\n##', cls, round(sum(t['comm'] for t in out if t['cls'] == cls), 2))
    for t in out:
        if t['cls'] == cls:
            o = t['orig'] or {}
            print(f"  {t['carrier'][:9]:9} {t['policy']:14} {t['tran'][:22]:22} {t['comm']:9.2f}  {t['name'][:22]:22} | "
                  f"{o.get('date', '')} {str(o.get('customer', ''))[:24]:24} {o.get('policy', '')} {'' if t['name_ok'] in (True, None) else '  << NAME?'}"
                  + ('' if cls != 'review' else str([(e['date'], e['type'], e['agent']) for e in t['entries']])))
json.dump(out, open('matched.json', 'w'), indent=1, default=str)
