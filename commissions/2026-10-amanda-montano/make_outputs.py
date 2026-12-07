import json
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, PageBreak
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_CENTER
import openpyxl
from openpyxl.styles import Font, PatternFill

S = json.load(open('statement.json')); R = S['rows']; T = S['summary']
OUT = 'Amanda_Montano_Commission_Statement_October_2026'
NAVY = colors.HexColor('#1F3864'); LIGHT = colors.HexColor('#D9E1F2'); GREY = colors.HexColor('#555555')
RED = colors.HexColor('#C00000'); AMBER = colors.HexColor('#FFF4D6'); AMBERLINE = colors.HexColor('#C9A227')


def m(v): return f"(${abs(v):,.2f})" if v < -0.004 else f"${v:,.2f}"
def co(s): return 'Kemper / Infinity' if __import__('re').match(r'^\d+k$', str(s or '')) else (s or '')
def d(s): return f"{s[5:7]}/{s[8:10]}/{s[:4]}" if s and len(s) >= 10 else (s or '')


title = ParagraphStyle('t', fontName='Helvetica-Bold', fontSize=15, textColor=NAVY, alignment=TA_CENTER, leading=19, spaceAfter=4)
sub = ParagraphStyle('s', fontName='Helvetica', fontSize=10, textColor=GREY, alignment=TA_CENTER, spaceAfter=10)
sect = ParagraphStyle('h', fontName='Helvetica-Bold', fontSize=10.5, textColor=NAVY, spaceBefore=10, spaceAfter=4)
body = ParagraphStyle('b', fontName='Helvetica', fontSize=8.6, leading=11.5)
note = ParagraphStyle('n', fontName='Helvetica', fontSize=8, textColor=GREY, leading=10.5)
cell = ParagraphStyle('c', fontName='Helvetica', fontSize=7.6, leading=9)
base = [('FONTSIZE', (0, 0), (-1, -1), 8.4), ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white), ('BACKGROUND', (0, 0), (-1, 0), NAVY),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'), ('TOPPADDING', (0, 0), (-1, -1), 2.2), ('BOTTOMPADDING', (0, 0), (-1, -1), 2.2)]

doc = SimpleDocTemplate(OUT + '.pdf', pagesize=letter, topMargin=0.55*inch, bottomMargin=0.5*inch,
                        leftMargin=0.6*inch, rightMargin=0.6*inch,
                        title='Amanda Montano - October 2026 Commission Statement', author='Universal Insurance Brokers')
st = [Paragraph('Commission Statement — Amanda Montano', title),
      Paragraph('October 2026 carrier statements  |  Prepared 12/07/2026', sub)]
rule = Table([[Paragraph('<b>AGENT COMMISSION RULE — AMANDA MONTANO</b>', ParagraphStyle('r', parent=body, textColor=NAVY, fontSize=9.5))],
    [Paragraph('1.&nbsp; <b>Original agent = the binder book / AMS.</b> A policy counts for Amanda only when the binder book / AMS shows '
               '<b>her as the original agent</b>: the Agent On Record stamped when the book was first transferred, or, where none was stamped, '
               'the agent on the first New Business entry. Her renewals, endorsements and cancellations are paid only on those clients.', body)],
    [Paragraph('2.&nbsp; <b>Clients that already had another original agent are not hers.</b> She earns no renewal commission on them, '
               'only new-business commission on policies she writes. The agent printed on a carrier statement is never used.', body)],
    [Paragraph('3.&nbsp; <b>25% split.</b> Amanda is paid 25% of the carrier commission on her policies; the agency keeps 75%. '
               'Chargebacks are split the same way.', body)]],
    colWidths=[7.3*inch])
rule.setStyle(TableStyle([('BOX', (0, 0), (-1, -1), 1, AMBERLINE), ('BACKGROUND', (0, 0), (-1, -1), AMBER),
    ('LEFTPADDING', (0, 0), (-1, -1), 9), ('TOPPADDING', (0, 0), (-1, -1), 2.5), ('BOTTOMPADDING', (0, 0), (-1, -1), 2.5)]))
st += [rule, Paragraph('Summary', sect)]
summ = [['', 'Policies', 'Commission', 'Amanda 25%'],
        ['A.  Original agent on the policy\'s own binder entries (Agent On Record or first New entry)', str(T['a_n']), m(T['a_gross']), m(T['a_amanda'])],
        ['B.  Same client, new policy number — linked by client name to her New Business entry', str(T['b_n']), m(T['b_gross']), m(T['b_amanda'])],
        ['Gross commission on Amanda\'s policies', str(T['policies']), m(T['gross']), ''],
        ['Agency share (75%)', '', m(T['agency']), ''],
        ['PAYABLE TO AMANDA MONTANO (25%)', '', '', m(T['amanda'])]]
t = Table(summ, colWidths=[4.55*inch, 0.65*inch, 1.05*inch, 1.05*inch])
t.setStyle(TableStyle(base + [('ALIGN', (1, 0), (-1, -1), 'RIGHT'), ('LINEABOVE', (0, 3), (-1, 3), 0.6, NAVY),
    ('FONTNAME', (0, 3), (-1, 3), 'Helvetica-Bold'), ('FONTNAME', (0, 5), (-1, 5), 'Helvetica-Bold'), ('FONTSIZE', (0, 5), (-1, 5), 10.5),
    ('FONTSIZE', (0, 1), (0, 2), 7.9),
    ('BACKGROUND', (0, 5), (-1, 5), LIGHT), ('TEXTCOLOR', (0, 5), (-1, 5), NAVY), ('LINEABOVE', (0, 5), (-1, 5), 1.1, NAVY)]))
st.append(t)
st.append(Paragraph('By carrier', sect))
BC = S['by_carrier']
bc = [['Carrier', 'Policies', 'New business', 'Renewals & adj.', 'Commission', 'Amanda 25%']]
for c, v in BC.items():
    bc.append([c, str(v['policies']), m(v['new']), m(v['other']), m(v['comm']), m(v['amanda'])])
bc.append(['Total', str(T['policies']), m(sum(v['new'] for v in BC.values())), m(sum(v['other'] for v in BC.values())), m(T['gross']), m(T['amanda'])])
t = Table(bc, colWidths=[1.9*inch, 0.8*inch, 1.15*inch, 1.25*inch, 1.1*inch, 1.1*inch])
t.setStyle(TableStyle(base + [('ALIGN', (1, 0), (-1, -1), 'RIGHT'), ('FONTNAME', (0, -1), (-1, -1), 'Helvetica-Bold'),
    ('LINEABOVE', (0, -1), (-1, -1), 0.8, NAVY), ('BACKGROUND', (0, -1), (-1, -1), LIGHT)]))
st.append(t)
st.append(Spacer(1, 6))
st.append(Paragraph('"New business" is a policy Amanda wrote in September or October 2026; everything else is a renewal, endorsement or '
    'cancellation on a policy she originally wrote. Commission comes from the six statements uploaded for October 2026 — Progressive '
    '(detailed statement run 11/12/2026), Kemper/Infinity, GEICO, Ocean Harbor, United Auto and Amwins — and each read ties to the total the '
    'carrier prints. No National General statement was uploaded for October, and Ocean Harbor had no policy originally written by Amanda. '
       'United Auto\'s 3% promotional incentive lines are excluded, as on the office statements.', note))

# ---- detail
st.append(PageBreak())
st.append(Paragraph('Detail by Policy — Amanda Montano, October 2026', title))
st.append(Paragraph('"Original entry" is the date Amanda created the New Business entry the policy traces back to.', sub))
hdr = ['Insured', 'Policy #', 'Carrier transactions', 'Original entry', 'Commission', 'Amanda 25%']
cw = [1.75*inch, 1.05*inch, 1.65*inch, 0.95*inch, 0.95*inch, 0.95*inch]
for c in BC:
    rr = [r for r in R if r['carrier'] == c]
    data = [hdr, [c, '', '', '', '', '']]
    sty = base + [('ALIGN', (4, 0), (5, -1), 'RIGHT'), ('FONTSIZE', (0, 1), (-1, -1), 7.6),
                  ('BACKGROUND', (0, 1), (-1, 1), LIGHT), ('FONTNAME', (0, 1), (-1, 1), 'Helvetica-Bold'), ('TEXTCOLOR', (0, 1), (-1, 1), NAVY)]
    for r in sorted(rr, key=lambda r: (r['basis'] != 'hers', r['customer'].lower())):
        j = len(data)
        data.append([Paragraph(r['customer'] + (' *' if r['basis'] != 'hers' else ''), cell), r['policy'], Paragraph(r['trans'], cell),
                     d(r['orig_date']), m(r['comm']), m(r['amanda'])])
        if r['comm'] < 0: sty.append(('TEXTCOLOR', (4, j), (5, j), RED))
    v = BC[c]
    data.append([f'{c} total', '', '', '', m(v['comm']), m(v['amanda'])])
    sty += [('FONTNAME', (0, -1), (-1, -1), 'Helvetica-Bold'), ('LINEABOVE', (0, -1), (-1, -1), 0.6, NAVY)]
    t = Table(data, colWidths=cw, repeatRows=1); t.setStyle(TableStyle(sty)); st += [t, Spacer(1, 8)]
gt = Table([['GRAND TOTAL', '', '', '', m(T['gross']), m(T['amanda'])]], colWidths=cw)
gt.setStyle(TableStyle([('FONTNAME', (0, 0), (-1, -1), 'Helvetica-Bold'), ('FONTSIZE', (0, 0), (-1, -1), 9), ('ALIGN', (4, 0), (5, 0), 'RIGHT'),
    ('BACKGROUND', (0, 0), (-1, -1), LIGHT), ('TEXTCOLOR', (0, 0), (-1, -1), NAVY), ('LINEABOVE', (0, 0), (-1, -1), 1.1, NAVY)]))
st.append(gt)
st.append(Spacer(1, 4))
st.append(Paragraph('* Linked by client name (section B): the policy number on the carrier statement has no New Business entry in the binder, '
    'but the same client\'s first New Business entry is Amanda\'s, under an earlier policy.', note))

B = [r for r in R if r['basis'] != 'hers']
st.append(Paragraph('Section B — linked by client name (please confirm)', sect))
bt = [['Insured', 'Statement policy', 'Amanda\'s original New entry', 'Commission', 'Amanda 25%']]
for r in B:
    bt.append([Paragraph(r['customer'], cell), f"{r['carrier']} {r['policy']}",
               Paragraph(f"{d(r['orig_date'])} — {co(r['orig_carrier'])} {r['orig_policy']}", cell), m(r['comm']), m(r['amanda'])])
bt.append(['Total', '', '', m(T['b_gross']), m(T['b_amanda'])])
t = Table(bt, colWidths=[1.6*inch, 1.75*inch, 2.25*inch, 0.85*inch, 0.85*inch])
t.setStyle(TableStyle(base + [('ALIGN', (3, 0), (-1, -1), 'RIGHT'), ('FONTSIZE', (0, 1), (-1, -1), 7.6),
    ('FONTNAME', (0, -1), (-1, -1), 'Helvetica-Bold'), ('LINEABOVE', (0, -1), (-1, -1), 0.6, NAVY)]))
st.append(t)

# ---- not counted
st.append(PageBreak())
st.append(Paragraph('Not Counted — Original Agent Is Someone Else', title))
NH = S['not_hers']
st.append(Paragraph(f'Amanda has a renewal or other entry on these {len(NH)} policies, but she did not create the first New Business entry.', sub))
nt = [['Insured', 'Policy #', 'Amanda\'s entries', 'Original agent (New entry)', 'Commission']]
for c in dict.fromkeys(n['carrier'] for n in NH):
    nt.append([c, '', '', '', ''])
    for n in [x for x in NH if x['carrier'] == c]:
        oa = (f"{n['orig_agent']} — {d(n['orig_date'])}" + (' (by client name)' if n['how'] == 'client name' else '')) if n['orig_agent'] \
            else 'No New Business entry on file'
        nt.append([Paragraph(n['customer'][:44], cell), n['policy'], Paragraph(n['amanda_entries'], cell), Paragraph(oa, cell), m(n['comm'])])
nt.append(['Total not counted', '', '', '', m(sum(n['comm'] for n in NH))])
sty = base + [('ALIGN', (4, 0), (4, -1), 'RIGHT'), ('FONTSIZE', (0, 1), (-1, -1), 7.6),
              ('FONTNAME', (0, -1), (-1, -1), 'Helvetica-Bold'), ('LINEABOVE', (0, -1), (-1, -1), 0.6, NAVY)]
for j, row in enumerate(nt):
    if j and row[1] == '' and j < len(nt) - 1:
        sty += [('BACKGROUND', (0, j), (-1, j), LIGHT), ('FONTNAME', (0, j), (-1, j), 'Helvetica-Bold'), ('TEXTCOLOR', (0, j), (-1, j), NAVY)]
t = Table(nt, colWidths=[2.1*inch, 1.1*inch, 1.15*inch, 2.1*inch, 0.85*inch], repeatRows=1); t.setStyle(TableStyle(sty)); st.append(t)

st.append(Paragraph('Review items', sect))
nonew = [n for n in NH if not n['orig_agent']]
items = [
 'Rule check: the original agent is read from the binder book / AMS (Agent On Record at transfer, else first New entry); the carrier-printed agent was not used. '
 'Where the two disagree on a policy, Agent On Record wins: Flores (Progressive 880404178), Morales Zequeira (Kemper 10226531201) and Michel Perez '
 '(United UAO-054889204) are Amanda on the first New entry but another agent on record, so they are not counted; Wilmer Rivera (Progressive 939283178) is the '
 'reverse (Alberto on the first New entry, Amanda on record) and is counted (-$4.56).',
 'Please confirm — the AMS client record also shows another agent for: Besner (Progressive 924660858, $868.48; Alberto also listed), Bowman (962703492, $114.30; Jorge also listed), '
 'Linares (Kemper 10264632101, $46.90; Alberto also listed), Piediscalzi (874159421, $0.34; Uriel), Ignacio Mora (879772348, $19.71; AMS shows Alberto but Amanda entered the New policy 09/11/2026). Combined $1,049.73 of commission, $262.43 at 25%.',
 'Section B is included in the amount payable: tied to Amanda by client name rather than by policy number.',
 'Eleanor Weberg (GEICO 6204606682) has four lines that net to $0.00. Cristina Capelo (Progressive, ($240.10)) and Amanda Aidala (Progressive, ($63.80)) are cancellations charged back at 25%.',
 'No original agent on record anywhere (not counted): Mavileivis Trelles (GEICO 6217627857, ($112.20)), Joel R Munoz (United UAD-605975808, $19.42). '
 'Brelendjeenia Janvier (GEICO 6279720822, $118.10 new; 6265465945, ($69.95)) was entered by Amanda as a Rewrite, but Uriel Rendon is the original agent on that client, so it is not counted.',
 'Promotional incentive lines excluded: ' + '; '.join(f"{p['name'].title()} {m(p['comm'])}" for p in S['promo']) + '.',
]
for i in items: st.append(Paragraph('• ' + i, note))
doc.build(st)

# ---- workbook
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Statement'
H = Font(bold=True, color='FFFFFF'); HF = PatternFill('solid', fgColor='1F3864')
MONEY = '$#,##0.00;[Red]($#,##0.00)'
ws.append(['Amanda Montano — October 2026 Commission Statement']); ws['A1'].font = Font(bold=True, size=14)
ws.append(['Rule: original agent — only policies where the binder book / AMS shows Amanda as the original agent (the Agent On Record from the transfer, else the first New entry). '
           'Carrier-printed agent is not used. Amanda 25% / agency 75%.'])
ws.append([])
ws.append(['Carrier', 'Insured', 'Policy #', 'Carrier transactions', 'Basis', 'Original New entry', 'Original policy #', 'Commission', 'Amanda 25%', 'Agency 75%'])
for c in ws[4]: c.font = H; c.fill = HF
first = 5
for r in R:
    n = ws.max_row + 1
    ws.append([r['carrier'], r['customer'], r['policy'], r['trans'], 'Policy number' if r['basis'] == 'hers' else 'Client name',
               d(r['orig_date']), r['orig_policy'], r['comm'], f'=ROUND(H{n}*0.25,2)', f'=H{n}-I{n}'])
last = ws.max_row
ws.append(['TOTAL', '', '', '', '', '', '', f'=SUM(H{first}:H{last})', f'=SUM(I{first}:I{last})', f'=SUM(J{first}:J{last})'])
for c in ws[ws.max_row]: c.font = Font(bold=True)
for row in ws.iter_rows(min_row=first, min_col=8, max_col=10):
    for c in row: c.number_format = MONEY
for col, w in zip('ABCDEFGHIJ', [18, 34, 16, 30, 14, 16, 18, 13, 13, 13]): ws.column_dimensions[col].width = w
ws.freeze_panes = 'A5'

w2 = wb.create_sheet('Transactions')
w2.append(['Carrier', 'Policy #', 'Insured (binder)', 'Name on statement', 'Transaction', 'Date', 'Premium', 'Rate %', 'Commission'])
for c in w2[1]: c.font = H; c.fill = HF
for r in R:
    for x in r['txns']:
        w2.append([r['carrier'], r['policy'], r['customer'], x.get('name', ''), x['tran'], x['date'], x['prem'], round(x['rate'], 2), x['comm']])
for row in w2.iter_rows(min_row=2, min_col=7, max_col=9):
    row[0].number_format = MONEY; row[2].number_format = MONEY
for col, w in zip('ABCDEFGHI', [18, 16, 32, 26, 26, 12, 12, 8, 12]): w2.column_dimensions[col].width = w
w2.freeze_panes = 'A2'

w3 = wb.create_sheet('Not Counted')
w3.append(['Carrier', 'Insured', 'Policy #', "Amanda's entries", 'Original agent', 'Original New entry', 'Found by', 'Commission'])
for c in w3[1]: c.font = H; c.fill = HF
for n in NH:
    w3.append([n['carrier'], n['customer'], n['policy'], n['amanda_entries'], n['orig_agent'] or 'No New Business entry on file',
               d(n['orig_date']), n['how'], n['comm']])
for row in w3.iter_rows(min_row=2, min_col=8, max_col=8): row[0].number_format = MONEY
for col, w in zip('ABCDEFGH', [18, 40, 16, 20, 28, 16, 14, 12]): w3.column_dimensions[col].width = w
w3.freeze_panes = 'A2'

w4 = wb.create_sheet('October Binder')
w4.append(['Entry date', 'Type', 'Carrier', 'Policy #', 'Insured', 'Premium', 'On October statement', 'Counted for Amanda'])
for c in w4[1]: c.font = H; c.fill = HF
for o in S['october']:
    w4.append([d(o['date']), o['type'], o['carrier'], o['policy'], o['customer'], o['premium'],
               'Yes' if o['on_statement'] else 'No', 'Yes' if o['counted'] else 'No'])
for col, w in zip('ABCDEFGH', [12, 10, 32, 16, 32, 11, 20, 20]): w4.column_dimensions[col].width = w
wb.save(OUT + '.xlsx')
print('ok')
