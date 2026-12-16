"""Flat-fee statements for Amanda Montano (rule from the owner, 12/16/2026):
New business $15, Rewrite $10, Underwriting cleared $10, Renewals and requotes $5 each,
plus a $500 licensing fee per month that is deducted from Jorge Castro's statement.
Renewals/requotes are the interactions Amanda recorded on the AMS Renewals page; a policy
renewed twice in a month (two binder entries, same policy #) is paid once."""
import openpyxl
from openpyxl.styles import Font, PatternFill
from data import *
RATE = dict(new=15, rewrite=10, uw=10, renewal=5, requote=5); LIC = 500
def month(rows, m, i=0): return [r for r in rows if r[0].startswith(m)]
def stmt(m):
    ren = month(RENEWED, m); seen, paid, dup = set(), [], []
    for r in ren:
        k = r[2] or (r[1], r[0])
        (dup if k in seen else paid).append(r); seen.add(k)
    return dict(new=NEW.get(m, []), rewrite=REWRITE.get(m, []), renewal=paid, dup=dup, requote=month(REQUOTE, m), uw=month(UW, m))
def money(v): return f"${v:,.2f}"
out = {}
for m in ('2026-11', '2026-12'):
    s = stmt(m); lines = [('New business', len(s['new']), RATE['new']), ('Rewrite', len(s['rewrite']), RATE['rewrite']),
        ('Underwriting cleared', len(s['uw']), RATE['uw']), ('Renewals (AMS Renewals)', len(s['renewal']), RATE['renewal']),
        ('Requotes (AMS Renewals)', len(s['requote']), RATE['requote'])]
    flat = sum(n * r for _, n, r in lines); out[m] = (s, lines, flat, flat + LIC)
    print(m, [(a, n, n * r) for a, n, r in lines], 'flat', flat, 'total', flat + LIC, 'dup', len(s['dup']))
H = Font(bold=True, color='FFFFFF'); HF = PatternFill('solid', fgColor='1F3864')
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Summary'
ws.append(['Amanda Montano — flat-fee commission statement']); ws['A1'].font = Font(bold=True, size=14)
ws.append(['Rule: New business $15 · Rewrite $10 · Underwriting cleared $10 · Renewals and requotes $5 · $500 licensing fee (deducted from Jorge Castro\'s statement)'])
ws.append([])
ws.append(['Line', 'November 2026', '', '', 'December 2026 (to 12/16)', '', ''])
ws.append(['', 'Count', 'Rate', 'Amount', 'Count', 'Rate', 'Amount'])
for c in ws[4] + ws[5]: c.font = H; c.fill = HF
names = ['New business', 'Rewrite', 'Underwriting cleared', 'Renewals (AMS Renewals)', 'Requotes (AMS Renewals)']
for i, nme in enumerate(names):
    n = ws.max_row + 1
    a = out['2026-11'][1][i]; b = out['2026-12'][1][i]
    ws.append([nme, a[1], a[2], f'=B{n}*C{n}', b[1], b[2], f'=E{n}*F{n}'])
n0, n1 = 6, ws.max_row
ws.append(['Flat fees', '', '', f'=SUM(D{n0}:D{n1})', '', '', f'=SUM(G{n0}:G{n1})'])
ws.append(['Licensing fee (charged to Jorge Castro)', 1, LIC, f'=B{ws.max_row+1}*C{ws.max_row+1}', 1, LIC, f'=E{ws.max_row+1}*F{ws.max_row+1}'])
ws.append(['TOTAL PAYABLE TO AMANDA', '', '', f'=D{ws.max_row-1}+D{ws.max_row}', '', '', f'=G{ws.max_row-1}+G{ws.max_row}'])
for c in ws[ws.max_row]: c.font = Font(bold=True)
for row in ws.iter_rows(min_row=6, min_col=3, max_col=7):
    for c in row:
        if c.column_letter in 'CDFG': c.number_format = '$#,##0.00'
for col, w in zip('ABCDEFG', [42, 10, 10, 14, 24, 10, 14]): ws.column_dimensions[col].width = w
for m, title in (('2026-11', 'November detail'), ('2026-12', 'December detail')):
    s = out[m][0]; w = wb.create_sheet(title)
    w.append(['Line', 'Date', 'Client', 'Policy #', 'Carrier', 'Agent on the policy', 'Fee']); [setattr(c, 'font', H) or setattr(c, 'fill', HF) for c in w[1]]
    for r in s['new']: w.append(['New business', r[0], r[1], r[3], r[2], 'Amanda Montano', RATE['new']])
    for r in s['rewrite']: w.append(['Rewrite', r[0], r[1], r[3], r[2], 'Amanda Montano', RATE['rewrite']])
    for r in s['uw']: w.append(['Underwriting cleared', r[0], r[1], r[2], '', r[3], RATE['uw']])
    for r in s['renewal']: w.append(['Renewal', r[0], r[1], r[2], r[3], r[4], RATE['renewal']])
    for r in s['requote']: w.append(['Requote', r[0], r[1], r[2], r[3], r[4], RATE['requote']])
    for r in s['dup']: w.append(['Renewal — NOT PAID (same policy already counted)', r[0], r[1], r[2], r[3], r[4], 0])
    w.append(['Licensing fee', '', 'Paid by Jorge Castro (deducted from his statement)', '', '', '', LIC])
    for col, wd in zip('ABCDEFG', [44, 12, 46, 16, 16, 18, 8]): w.column_dimensions[col].width = wd
    w.freeze_panes = 'A2'
wb.save('Amanda_Montano_Flat_Fee_Statement_Nov_Dec_2026.xlsx')
