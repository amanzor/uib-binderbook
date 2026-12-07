"""Shared helpers: policy-number keys and the original-agent lookup."""
import re, json
from datetime import datetime, timezone
from collections import defaultdict

AGENT = 'Amanda Montano'


def keys(pol, binder=False):
    """Comparable keys for a policy number. Carriers add a term suffix on some
    numbers, so those are compared on the base number."""
    s = re.sub(r'[^A-Z0-9]', '', str(pol or '').upper())
    if not s:
        return []
    m = re.match(r'^(UA[A-Z])(\d+)$', s)
    if m:                                   # United: UAx + number, renewals add a 2-digit term
        n = int(m.group(2))
        return [f'{m.group(1)}{n}'] + ([f'{m.group(1)}{n // 100}'] if n >= 10 ** 5 else [])
    if re.match(r'^P\d{12}$', s):           # Ocean Harbor: last 2 digits are the term
        return [s[:11]]
    if re.match(r'^[15]0\d{9}$', s):        # Kemper / Infinity: last 2 digits are the term
        return [s[:9]]
    m = re.match(r'^[A-Z]{1,3}(\d{8,10})$', s)
    if m and binder:                        # e.g. Progressive "MC974784640" prints as 974784640
        return [s, m.group(1).lstrip('0')]
    if s.isdigit():
        s = s.lstrip('0')
        return [s] if len(s) >= 6 else []
    return [s] if len(s) >= 6 else []


STOP = {'LLC', 'INC', 'CORP', 'AND', 'THE', 'DE', 'LA', 'DEL', 'JR', 'SR'}


def toks(name):
    return {t for t in re.findall(r'[A-Z]+', str(name or '').upper()) if len(t) > 1 and t not in STOP}


def same_person(a, b):
    """Loose name agreement: carriers truncate and reorder, so one shared word
    of 4+ letters (or a shared prefix) is enough to confirm a policy-number hit."""
    A, B = toks(a), toks(b)
    for x in A:
        for y in B:
            n = min(len(x), len(y))
            if n >= 4 and x[:n] == y[:n]:
                return True
    return False


def load_binder():
    b = json.load(open('raw_binderData.json'))[0]['value']
    idx = defaultdict(list)
    for e in b:
        for k in keys(e.get('policyNumber'), binder=True):
            idx[k].append(e)
    return b, idx


def is_new(e):
    return str(e.get('policyType') or '').strip().lower() == 'new'


def keyed_by_agent(e):
    """True when the entry was keyed into the Binder Book by the agent at the
    time of sale: its id is the save timestamp and falls on the entry date.
    Rows bulk-loaded from the Monday.com board (ids 17621000xxxxx, stamped
    8:00 AM) and other batch imports carry an agent name but were not created
    by that agent, so they do not prove who wrote the business."""
    try:
        ts = datetime.fromtimestamp(int(e['id']) / 1000, timezone.utc)
        ed = datetime.strptime(e.get('entryDate') or '', '%Y-%m-%d').replace(tzinfo=timezone.utc)
    except (ValueError, TypeError, OverflowError):
        return False
    return abs((ts - ed).total_seconds()) <= 2 * 86400


def original(entries):
    """Original agent of a policy, honoring what the binder / AMS recorded when
    the book was first transferred:
      1. the Agent On Record stamped on the policy's imported rows
         (the agent on the client's first entry at transfer), else
      2. the agent on the policy's earliest New Business entry.
    Returns (agent, entry, basis)."""
    es = sorted(entries, key=lambda e: (e.get('entryDate') or '9999', e.get('id') or 0))
    for e in es:
        if e.get('agentOnRecord'):
            return e['agentOnRecord'], e, 'Agent On Record'
    news = [e for e in es if is_new(e) and e.get('agent')]
    if news:
        return news[0]['agent'], news[0], 'First New entry'
    return None, None, ''
