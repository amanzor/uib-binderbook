"""Amanda Montano — October 2026 commission statement.

RULE
  * Original agent: a policy is Amanda's only if SHE keyed its first New
    Business entry into the binder book herself (any date, back to her first
    entry in November 2021). Rows bulk-loaded from the Monday.com board that
    carry her name were not created by her and do not count. Renewals, endorsements and cancellations of those policies follow
    the original agent, whoever entered the later terms. What the carrier
    statement prints as agent / producer is never used.
  * Amanda is paid 25% of the carrier commission on those policies; the
    agency keeps 75%. Chargebacks are split the same way.
  * United Auto's 3% promotional incentive lines are excluded (office booking rule).
"""
import json
from collections import OrderedDict
from book import AGENT, keys, load_binder

SPLIT = 0.25
MONTH = '2026-10'
M = json.load(open('matched.json'))
b, idx = load_binder()

mine = [t for t in M if t['cls'] in ('hers', 'hers-name')]
promo = [t for t in mine if t.get('promo')]
mine = [t for t in mine if not t.get('promo')]

pol = OrderedDict()
for t in mine:
    o = t['orig']
    k = (t['carrier'], keys(t['policy'])[0])
    p = pol.setdefault(k, dict(carrier=t['carrier'], policy=t['policy'], customer=o['customer'], basis=t['cls'],
                               orig_date=o['date'], orig_policy=o['policy'], orig_carrier=t.get('link_carrier', ''),
                               stmt_name=t['name'], txns=[], comm=0.0))
    p['txns'].append({k2: t[k2] for k2 in ('tran', 'date', 'prem', 'rate', 'comm', 'name')})
    p['comm'] = round(p['comm'] + t['comm'], 2)
for p in pol.values():
    p['is_new'] = p['basis'] == 'hers' and (p['orig_date'] or '') >= '2026-09-01'
    p['amanda'] = round(p['comm'] * SPLIT, 2)
    p['agency'] = round(p['comm'] - p['amanda'], 2)
    p['trans'] = ', '.join(dict.fromkeys(x['tran'].split(' (')[0] for x in p['txns']))
rows = list(pol.values())
tot = lambda rr, f: round(sum(r[f] for r in rr), 2)

by_carrier = OrderedDict()
for r in rows:
    c = by_carrier.setdefault(r['carrier'], dict(new=0.0, other=0.0, comm=0.0, amanda=0.0, policies=0))
    c['new' if r['is_new'] else 'other'] += r['comm']
    c['comm'] += r['comm']; c['amanda'] += r['amanda']; c['policies'] += 1
for c in by_carrier.values():
    for f in ('new', 'other', 'comm', 'amanda'):
        c[f] = round(c[f], 2)

A, B = [r for r in rows if r['basis'] == 'hers'], [r for r in rows if r['basis'] == 'hers-name']
summary = dict(gross=tot(rows, 'comm'), amanda=tot(rows, 'amanda'), agency=tot(rows, 'agency'), policies=len(rows),
               txns=len(mine), a_gross=tot(A, 'comm'), a_amanda=tot(A, 'amanda'), a_n=len(A),
               b_gross=tot(B, 'comm'), b_amanda=tot(B, 'amanda'), b_n=len(B),
               new_gross=tot([r for r in rows if r['is_new']], 'comm'), new_n=sum(r['is_new'] for r in rows))

# Not counted: Amanda entered later terms, but the first New Business entry is someone else's (or none exists).
not_hers = OrderedDict()
for t in M:
    if t['cls'] in ('other', 'review') and any(e['agent'] == AGENT for e in t['entries']) and not t.get('promo'):
        o = t['orig'] or {}
        n = not_hers.setdefault((t['carrier'], t['policy']), dict(
            carrier=t['carrier'], policy=t['policy'], customer=t['entries'][-1]['customer'], comm=0.0,
            orig_agent=o.get('agent', ''), orig_date=o.get('date', ''), how=t['how'],
            amanda_entries=', '.join(sorted({e['type'] for e in t['entries'] if e['agent'] == AGENT}))))
        n['comm'] = round(n['comm'] + t['comm'], 2)
not_hers = list(not_hers.values())

# Amanda's October binder entries, and whether each one reached an October statement.
on = {k for t in M for k in keys(t['policy'])}
paid = {k for r in rows for k in keys(r['policy'])}
october = []
for e in sorted(b, key=lambda e: e.get('entryDate') or ''):
    if e.get('agent') == AGENT and (e.get('entryDate') or '').startswith(MONTH):
        ks = set(keys(e.get('policyNumber'), binder=True))
        october.append(dict(date=e['entryDate'], type=e.get('policyType'), carrier=e.get('company'), policy=e.get('policyNumber'),
                            customer=e.get('customerName'), premium=e.get('basePremium'),
                            on_statement=bool(ks & on), counted=bool(ks & paid)))

# Not counted: Amanda's name is on the first New entry only through the Monday.com bulk load.
imported = OrderedDict()
for t in M:
    if t['cls'] == 'imported' and not t.get('promo'):
        o = t['orig']
        n = imported.setdefault((t['carrier'], t['policy']), dict(carrier=t['carrier'], policy=t['policy'], customer=o['customer'],
                                orig_date=o['date'], orig_policy=o['policy'], how=t['how'], comm=0.0))
        n['comm'] = round(n['comm'] + t['comm'], 2)
imported = list(imported.values())
for n in imported:
    n['amanda'] = round(n['comm'] * SPLIT, 2)
summary['imp_n'], summary['imp_gross'], summary['imp_amanda'] = len(imported), tot(imported, 'comm'), tot(imported, 'amanda')

json.dump(dict(rows=rows, summary=summary, by_carrier=by_carrier, promo=promo, not_hers=not_hers, imported=imported, october=october),
          open('statement.json', 'w'), indent=1, default=str)
print(json.dumps(summary, indent=1)); print(json.dumps(by_carrier, indent=1))
print('promo excluded', [(t['name'], t['comm']) for t in promo])
print('not hers', len(not_hers), round(sum(n['comm'] for n in not_hers), 2))
for n in not_hers: print('  ', n)
for o in october: print('  ', o)
