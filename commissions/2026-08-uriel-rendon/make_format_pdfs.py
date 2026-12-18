"""Uriel Rendon August 2026 - Detailed (by carrier) and Monthly statements in the office statement layout."""
import json
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, KeepTogether
from reportlab.lib.styles import ParagraphStyle
S=json.load(open('statement.json')); R=S['rows']; T=S['summary']
PERIOD='August 2026'; AGENT='Uriel Rendon'; OFFICE='BOCA RATON OFFICE'
INK=colors.HexColor('#111111'); GREY=colors.HexColor('#666666'); LINE=colors.HexColor('#CCCCCC')
def m(v): return f"(${abs(v):,.2f})" if v<-0.004 else f"${v+0.0:,.2f}"
off=ParagraphStyle('o',fontName='Helvetica-Bold',fontSize=12,leading=13)
ttl=ParagraphStyle('t',fontName='Helvetica-Bold',fontSize=10.5,leading=12)
meta=ParagraphStyle('m',fontName='Helvetica',fontSize=8.5,leading=11)
note=ParagraphStyle('n',fontName='Helvetica',fontSize=7,textColor=GREY,leading=9)
sec=ParagraphStyle('s',fontName='Helvetica-Bold',fontSize=9,spaceBefore=14,spaceAfter=5)
def head(title):
    return [Paragraph(OFFICE,off),Paragraph(title,ttl),Paragraph(f'Period: {PERIOD}',meta),Paragraph(f'Agent: {AGENT}',meta),Spacer(1,8)]
def norm(t):
    t=t.lower()
    for k,v in (('renew','Renewal'),('endors','Endorsement'),('cancel','Cancellation'),('reinst','Reinstatement'),('new','New Business')):
        if k in t: return v
    return t.title() or 'Other'
def ptype(r):
    if r['is_new']: return 'New Business'
    nn=[x for x in r['txns'] if not x['tran'].lower().startswith('new')] or r['txns']
    return norm(max(nn,key=lambda x:abs(x['comm']))['tran'])
def carrier_order(): 
    o=[];[o.append(r['carrier']) for r in R if r['carrier'] not in o]; return sorted(o,key=lambda c:-sum(r['comm'] for r in R if r['carrier']==c))
base=[('FONTSIZE',(0,0),(-1,-1),7.6),('FONTNAME',(0,0),(-1,0),'Helvetica-Bold'),('VALIGN',(0,0),(-1,-1),'MIDDLE'),
      ('TOPPADDING',(0,0),(-1,-1),2.3),('BOTTOMPADDING',(0,0),(-1,-1),2.3),('LEFTPADDING',(0,0),(-1,-1),0)]
# ---------- Detailed
doc=SimpleDocTemplate('Detailed_Commission_Statement_Uriel_Rendon_August_2026.pdf',pagesize=letter,topMargin=0.6*inch,bottomMargin=0.55*inch,
    leftMargin=0.8*inch,rightMargin=0.8*inch,title='Detailed Commission Statement - Uriel Rendon - August 2026')
st=head('Commission Statement — Detail by Carrier')
st.append(Paragraph('All line items on this statement are Uriel Rendon transactions, grouped by carrier. The $10.00 Underwriting Pack fee is shown on each new-business policy and is deducted before the 50/50 split.',note))
st.append(Spacer(1,8))
rows=[['Insured Name','Policy #','Type','Commission','UW Fee','Pos / Neg']]; sty=list(base)+[('LINEBELOW',(0,0),(-1,0),0.8,INK),('ALIGN',(3,0),(4,-1),'RIGHT'),('ALIGN',(5,0),(5,-1),'LEFT'),('LEFTPADDING',(5,0),(5,-1),8)]
for c in carrier_order():
    i=len(rows); rows.append([c.upper(),'','','','','']); sty+=[('FONTNAME',(0,i),(-1,i),'Helvetica-Bold'),('LINEBELOW',(0,i),(-1,i),0.5,LINE),('TOPPADDING',(0,i),(-1,i),6)]
    for r in sorted([r for r in R if r['carrier']==c],key=lambda r:-r['comm']):
        rows.append([r['customer'].upper(),r['policy'],ptype(r),m(r['comm']),m(-r['fee']) if r['fee'] else '–','Negative' if r['comm']<-0.004 else 'Positive'])
t=Table(rows,colWidths=[2.15*inch,1.0*inch,1.05*inch,0.85*inch,0.7*inch,0.75*inch],repeatRows=1); t.setStyle(TableStyle(sty)); st.append(t)
tot=[['Total Gross Commissions',m(T['gross']),'UW fees',m(-T['fees'])]]
tt=Table(tot,colWidths=[2.3*inch,1.0*inch,1.0*inch,1.0*inch]); tt.setStyle(TableStyle(base[1:]+[('FONTNAME',(0,0),(-1,-1),'Helvetica-Bold'),('LINEABOVE',(0,0),(-1,0),0.8,INK),('ALIGN',(1,0),(1,0),'RIGHT'),('ALIGN',(3,0),(3,0),'RIGHT'),('FONTSIZE',(0,0),(-1,-1),8)]))
st+= [Spacer(1,6),tt]; doc.build(st)
# ---------- Monthly
doc=SimpleDocTemplate('Monthly_Commission_Statement_Uriel_Rendon_August_2026.pdf',pagesize=letter,topMargin=0.6*inch,bottomMargin=0.55*inch,
    leftMargin=0.8*inch,rightMargin=0.8*inch,title='Monthly Commission Statement - Uriel Rendon - August 2026')
st=head('Monthly Commission Statement')
st.append(Paragraph('Summary only — the itemized transactions are in the Detailed Commission Statement for August 2026.',note))
def box(data,widths,bold_last=True,right=(1,),hdr=True):
    s=list(base)+[('LINEBELOW',(0,0),(-1,-2),0.4,LINE),('ALIGN',(right[0],0),(-1,-1),'RIGHT')]
    if not hdr: s=[x for x in s if x[0:3]!=('FONTNAME',(0,0),(-1,0))]
    else: s+=[('LINEBELOW',(0,0),(-1,0),0.8,INK)]
    if bold_last: s+=[('FONTNAME',(0,-1),(-1,-1),'Helvetica-Bold'),('LINEABOVE',(0,-1),(-1,-1),0.9,INK)]
    t=Table(data,colWidths=widths); t.setStyle(TableStyle(s)); return t
st.append(Paragraph('COMMISSION SUMMARY BY CARRIER',sec))
bc=S['by_carrier']; d=[['Carrier','New Business','Renewals & Adj.','Total']]
for c in carrier_order(): d.append([c,m(bc[c]['new']),m(bc[c]['other']),m(bc[c]['comm'])])
d.append(['Total Gross Commissions',m(sum(v['new'] for v in bc.values())),m(sum(v['other'] for v in bc.values())),m(T['gross'])])
st.append(box(d,[2.6*inch,1.4*inch,1.4*inch,1.3*inch]))
st.append(Paragraph('50/50 SPLIT & AMOUNT PAYABLE TO URIEL',sec))
d=[['Gross Commissions',m(T['gross'])],[f"Underwriting Pack fees ({T['fee_count']} new-business policies × $10.00)",m(-T['fees'])],['Net Commission to Split',m(T['net'])],
   ['Agency share (50%)',m(-T['agency'])],['Payable to Uriel Rendon (50%)',m(T['uriel'])]]
t=box(d,[4.0*inch,1.3*inch],hdr=False); t.setStyle(TableStyle([('LINEABOVE',(0,2),(-1,2),0.4,INK),('FONTNAME',(0,2),(-1,2),'Helvetica-Bold')])); st.append(t)
st.append(Paragraph('UNDERWRITING PACK FEES — WHO GETS THE $10',sec))
d=[['Goes to','Policies','Amount','Status']]
for k,v in S['alloc'].items():
    if k.startswith('Agency'): s='No pending items — kept by the agency'
    elif k=='Unassigned': k='Held (not worked yet)'; s='Pending items not worked yet — held'
    else: s=f"{v['open']} still open — pay when cleared" if v['open'] else 'Cleared — payable now'
    d.append([k,str(v['count']),m(v['amount']),s])
d.append(['Total',str(T['fee_count']),m(T['fees']),''])
t=box(d,[2.0*inch,0.8*inch,0.9*inch,2.9*inch]); t.setStyle(TableStyle([('ALIGN',(3,0),(3,-1),'LEFT'),('LEFTPADDING',(3,0),(3,-1),14)])); st.append(t)
st.append(Spacer(1,10))
st.append(Paragraph('Basis: August 2026 carrier statements (Progressive, Kemper/Infinity, GEICO) matched to Uriel\'s binder book by policy number. Ocean Harbor, United Auto and AmWins carried no Uriel policies. Rule: $10.00 Underwriting Pack fee on each new-business policy before a 50/50 split; renewals, endorsements and cancellations split 50/50 with no fee.',note))
doc.build(st)
