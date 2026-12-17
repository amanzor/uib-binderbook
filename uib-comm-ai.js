// ============================================================
//  MAX AI ANALYST (chat box on the Commission Statements page)
//  ------------------------------------------------------------
//  One chat box, under the agent/month layout:
//   • Drop carrier commission statements (PDF) on it: each one is
//     read line by line (Sonnet 5.5), checked against the total
//     printed on the statement, and every credit or debit is given
//     to the original agent from the UIB-AMS (uib-comm-match.js).
//   • Ask questions about the saved statements: the math is done
//     here in the browser and only a compact summary goes to
//     Haiku 5.5 (prompt-cached). No SSNs or addresses are sent.
// ============================================================
(function () {
    'use strict';
    var MODEL = 'claude-haiku-5-5';
    var history = [], busy = false, snap = null;
    function $(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function r2(n) { return Math.round((+n || 0) * 100) / 100; }

    // ── 1. Build the summary from the statements already loaded ──
    function buildSnapshot() {
        if (typeof commissionStatements === 'undefined' || typeof csGetCombined !== 'function') return null;
        var months = Array.from(new Set(Object.keys(commissionStatements).map(csMonthOf)));
        months.sort(function (a, b) { return new Date('1 ' + a) - new Date('1 ' + b); });
        var agents = {}, agency = { commission: 0, premium: 0, policies: 0, byMonth: {}, byCarrier: {}, byLine: {} };
        months.forEach(function (m) {
            var st = csGetCombined(m); if (!st) return;
            (st.entries || []).forEach(function (e) {
                var c = +e.commission || 0, p = +e.writtenPremium || +e.basePremium || 0;
                var who = e.agentMatch || 'Unassigned (house)';
                var a = agents[who] || (agents[who] = { commission: 0, premium: 0, policies: 0, byMonth: {}, byCarrier: {}, byLine: {}, byTransaction: {}, top: [] });
                [a, agency].forEach(function (t) {
                    t.commission += c; t.premium += p; t.policies++;
                    var bm = t.byMonth[m] || (t.byMonth[m] = { commission: 0, premium: 0, policies: 0 }); bm.commission += c; bm.premium += p; bm.policies++;
                    var k = e.carrier || 'Unknown'; t.byCarrier[k] = (t.byCarrier[k] || 0) + c;
                    var l = e.lob || 'Other'; t.byLine[l] = (t.byLine[l] || 0) + c;
                });
                var tx = e.transaction || 'Other'; a.byTransaction[tx] = (a.byTransaction[tx] || 0) + 1;
                a.top.push({ month: m, client: e.clientName || '', carrier: e.carrier || '', line: e.lob || '', premium: r2(p), commission: r2(c) });
            });
        });
        function tidy(t) {
            t.commission = r2(t.commission); t.premium = r2(t.premium);
            t.avgRatePct = t.premium ? r2(t.commission / t.premium * 100) : null;
            Object.keys(t.byMonth).forEach(function (m) { var x = t.byMonth[m]; x.commission = r2(x.commission); x.premium = r2(x.premium); });
            ['byCarrier', 'byLine'].forEach(function (k) { Object.keys(t[k]).forEach(function (n) { t[k][n] = r2(t[k][n]); }); });
            if (t.top) { t.top.sort(function (x, y) { return y.commission - x.commission; }); t.top = t.top.slice(0, 5); }
            return t;
        }
        Object.keys(agents).forEach(function (k) { tidy(agents[k]); });
        return { generated: new Date().toISOString().slice(0, 10), months: months, agency: tidy(agency), agents: agents, agentPay: computePay(months) };
    }

    // ── HR commission rules = source of truth for agent pay ──
    // Read only the rule fields from HR (admins only; never SSNs or anything else).
    var hrRules = null;
    function loadHrRules() {
        var A = window.UIBAuth || {};
        return Promise.resolve(A.ensureFresh ? A.ensureFresh() : null).then(function () {
            return fetch(A.SUPABASE_URL + '/rest/v1/hr_store?select=agent:value->>agentName,first:value->>firstName,last:value->>lastName,payType:value->>payType,rules:value->commissionRules&key=like.emp:*',
                { headers: { apikey: A.SUPABASE_ANON, Authorization: 'Bearer ' + ((A.token && A.token()) || A.SUPABASE_ANON) } });
        }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
            hrRules = {};
            (rows || []).forEach(function (x) { var n = x.agent || ((x.first || '') + ' ' + (x.last || '')).trim(); if (n && Array.isArray(x.rules) && x.rules.length) hrRules[n] = { payType: x.payType, rules: x.rules }; });
            return hrRules;
        }).catch(function () { return (hrRules = {}); });
    }
    function txKind(t) {
        t = String(t || '').toLowerCase();
        if (/re-?write|renew a-?b/.test(t)) return 'Rewrite';
        if (/requote/.test(t)) return 'Requote';
        if (/renew/.test(t)) return 'Renewal';
        if (/underwrit/.test(t)) return 'Underwriting';
        if (/^new|new bus|\bnb\b/.test(t)) return 'New business';
        if (/endors|change/.test(t)) return 'Endorsement';
        return 'Other';
    }
    function lineHit(rule, lob) { var L = String(rule.line || 'All lines'); return L === 'All lines' || String(lob || '').toLowerCase().indexOf(L.toLowerCase().split(/[ /]/)[0]) !== -1; }
    // Counts per transaction type for one agent+month: the app's own counters
    // (Binder Book entries, AMS Renewals notes, cleared underwriting) when it has them,
    // else the agent's rows on the uploaded carrier statements.
    function countsFor(agent, m, stRows) {
        var c = {};
        try {
            if (typeof _specialCommissionRows === 'function' && typeof SPECIAL_COMMISSION_RULES !== 'undefined' && SPECIAL_COMMISSION_RULES[agent]) {
                var r = _specialCommissionRows(agent, m) || {};
                (r.rows || []).forEach(function (x) { if (x.monthly) return; var k = txKind(x.label); c[k] = (c[k] || 0) + (+x.count || 0); });
                if (Object.keys(c).length) return c;
            }
        } catch (e) {}
        stRows.forEach(function (e) { var k = txKind(e.transaction); c[k] = (c[k] || 0) + 1; });
        return c;
    }
    function computePay(months) {
        var out = {};
        if (!hrRules || typeof csGetCombined !== 'function') return out;
        Object.keys(hrRules).forEach(function (agent) {
            var rules = hrRules[agent].rules, pay = { payType: hrRules[agent].payType, rules: rules, byMonth: {}, total: 0 };
            (months || []).forEach(function (m) {
                var st = csGetCombined(m), rows = st ? (st.entries || []).filter(function (e) { return e.agentMatch === agent; }) : [];
                var counts = countsFor(agent, m, rows), lines = [], tot = 0;
                rules.forEach(function (r) {
                    var v = +r.value || 0, tx = r.tx || 'All';
                    // A more specific rule (a named line) takes its rows away from an "All lines" rule.
                    var specific = rules.filter(function (o) { return o !== r && (o.tx === tx || o.tx === 'All') && o.line && o.line !== 'All lines'; });
                    var match = rows.filter(function (e) { return (tx === 'All' || txKind(e.transaction) === tx) && lineHit(r, e.lob) && !((r.line || 'All lines') === 'All lines' && specific.some(function (o) { return lineHit(o, e.lob); })); });
                    var amt = 0, n = 0, base = '';
                    if (r.type === 'Flat $ per policy') {
                        n = (r.line && r.line !== 'All lines') ? match.length : Math.max(0, (counts[tx] != null ? counts[tx] : match.length) - rows.filter(function (e) { return txKind(e.transaction) === tx && specific.some(function (o) { return lineHit(o, e.lob); }); }).length);
                        amt = n * v; base = n + ' × $' + v;
                    } else {
                        var sum = match.reduce(function (a, e) { return a + (r.type === '% of premium' ? (+e.writtenPremium || +e.basePremium || 0) : (+e.commission || 0)); }, 0);
                        n = match.length; amt = sum * v / 100; base = v + '% of $' + r2(sum) + (r.type === '% of premium' ? ' premium' : ' agency commission') + (n ? '' : ' (no matching statement rows)');
                    }
                    amt = r2(amt); tot += amt;
                    lines.push({ rule: tx + ' · ' + (r.line || 'All lines') + ' · ' + r.type + ' ' + v, count: n, calc: base, amount: amt });
                });
                if (tot || rows.length || Object.keys(counts).length) { pay.byMonth[m] = { lines: lines, total: r2(tot) }; pay.total += tot; }
            });
            pay.total = r2(pay.total); out[agent] = pay;
        });
        return out;
    }

    var PLAYBOOK = [
        'You are Max AI, the commission analyst for Universal Insurance Brokers (UIB), a Florida insurance agency.',
        'You get a JSON summary of every uploaded carrier commission statement, already totaled by agent, month, carrier, line of business and transaction type. Treat it as the source of truth; never invent numbers.',
        'Fields: commission = agency commission dollars; premium = written premium; avgRatePct = commission ÷ premium × 100; "Unassigned (house)" = statement rows not matched to an agent (house accounts).',
        'How to answer:',
        '- Lead with the direct answer in one or two sentences, then a short markdown table when comparing agents, months or carriers.',
        '- Show money as $1,234.56. Rank from highest to lowest. Give month-over-month change in $ and %.',
        '- Flag useful things: months with zero activity, sudden drops, low commission rates, carriers concentrated in one agent, a large unassigned amount that should be matched to agents.',
        '- If the summary does not contain what is asked (e.g. a month that was not uploaded), say so and say which upload would answer it.',
        '- For a "full report", include: agency totals, ranking of agents, month-by-month trend, top carriers, top lines, and 3 recommended actions.',
        '- "agentPay" is each agent\'s pay already calculated from the commission rules on their HR profile (the source of truth). Each month lists every rule with its calculation (e.g. "12 × $15", "85% of $1,200 agency commission") and amount. When asked what an agent earned or is owed, use agentPay exactly, show those lines, and state what the agency keeps (agency commission − agent pay). Never invent a rate. If a % rule shows "no matching statement rows", say that statement data is needed for it.',
        '- You cannot read PDFs or build statements yourself in this answer. If asked to process a month or produce an agent\'s statement, tell the user to type exactly "Run <Month> commissions", "Calculate <Month> commissions for all agents" or "Make <Agent>\'s <Month> statement" — the app does those.',
        '- Be concise. No preamble.'
    ].join('\n');

    function systemPrompt() {
        return [
            { type: 'text', text: PLAYBOOK },
            { type: 'text', text: 'COMMISSION SUMMARY (JSON):\n' + JSON.stringify(snap), cache_control: { type: 'ephemeral' } }
        ];
    }

    // ── 2. Tiny markdown → HTML (tables, bold, bullets) ──
    function md(t) {
        var lines = esc(t).split('\n'), out = [], i = 0;
        while (i < lines.length) {
            var L = lines[i];
            if (/^\s*\|.*\|\s*$/.test(L) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
                var row = function (s) { return s.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); };
                var h = row(L), body = []; i += 2;
                while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { body.push(row(lines[i])); i++; }
                out.push('<div style="overflow:auto;"><table style="border-collapse:collapse;font-size:12px;margin:6px 0;width:100%;"><tr>' + h.map(function (c) { return '<th style="text-align:left;border-bottom:2px solid #cbd5e1;padding:4px 8px;white-space:nowrap;">' + c + '</th>'; }).join('') + '</tr>' +
                    body.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="border-bottom:1px solid #e2e8f0;padding:4px 8px;white-space:nowrap;">' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>');
                continue;
            }
            out.push(/^\s*[-•*] /.test(L) ? '<div style="padding-left:12px;">• ' + L.replace(/^\s*[-•*] /, '') + '</div>' : /^#+ /.test(L) ? '<div style="font-weight:800;margin-top:6px;">' + L.replace(/^#+ /, '') + '</div>' : (L ? '<div>' + L + '</div>' : '<div style="height:6px;"></div>'));
            i++;
        }
        return out.join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    }

    function say(role, html) {
        var box = $('commAnMsgs'); if (!box) return;
        var d = document.createElement('div');
        d.style.cssText = role === 'user'
            ? 'align-self:flex-end;background:#0f172a;color:#fff;padding:8px 12px;border-radius:12px 12px 2px 12px;max-width:85%;white-space:pre-wrap;'
            : 'align-self:flex-start;background:#fff;border:1px solid #e2e8f0;padding:10px 12px;border-radius:12px 12px 12px 2px;max-width:100%;line-height:1.45;';
        d.innerHTML = html; box.appendChild(d); box.scrollTop = box.scrollHeight; return d;
    }

    function ask(q) {
        if (busy || !q) return;
        snap = buildSnapshot();
        if (!snap || !snap.months.length) { say('assistant', 'No commission statements are loaded yet. Upload a statement first, then ask me again.'); return; }
        busy = true; say('user', esc(q)); var wait = say('assistant', '<i>Max is analyzing ' + snap.months.length + ' month(s) of statements…</i>');
        history.push({ role: 'user', content: q });
        var A = window.UIBAuth || {};
        Promise.resolve(A.ensureFresh ? A.ensureFresh() : null).then(function () {
            return fetch((A.SUPABASE_URL || SUPABASE_URL) + '/functions/v1/claude', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', apikey: A.SUPABASE_ANON, Authorization: 'Bearer ' + ((A.token && A.token()) || A.SUPABASE_ANON) },
                body: JSON.stringify({ model: MODEL, max_tokens: 3000, system: systemPrompt(), messages: history.slice(-8) })
            });
        }).then(function (r) { return r.json(); }).then(function (d) {
            if (d.error) throw new Error(d.error.message || JSON.stringify(d.error));
            var text = (d.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('\n').trim() || '(no answer)';
            history.push({ role: 'assistant', content: text });
            wait.innerHTML = md(text);
        }).catch(function (e) {
            history.pop(); wait.innerHTML = '⚠️ ' + esc(e.message || e);
        }).then(function () { busy = false; });
    }

    // ── 3. Statement reader: PDF → every line, checked against the printed total ──
    // The model only READS the statement (compact rows, so a 300-line statement
    // fits in one answer). The app then checks the rows add up to the total printed
    // on the statement, and assigns every line to the original agent from the
    // UIB-AMS (uib-comm-match.js) — the model never decides who gets a commission.
    var READ_MODEL = 'claude-sonnet-5-5', READ_MAX = 32000;
    var READER = [
        'You read insurance carrier commission statements for Universal Insurance Brokers (UIB) and transcribe them exactly. This is financial work: every line and every cent matters.',
        'Output plain text in exactly this layout and nothing else (no markdown, no commentary):',
        'CARRIER: <carrier name>',
        'PERIOD: <Month YYYY: the month of activity the statement covers, not the day it was printed>',
        'DATE: <statement date, YYYY-MM-DD>',
        'PRINTED_TOTAL: <the net commission total printed on the statement for the period, a plain number; NONE if the statement prints no total>',
        'ROWS:',
        '<client name> | <policy number> | <type> | <premium> | <commission>',
        'END',
        'Rules:',
        '- One row for EVERY printed line that carries a commission amount: new business, renewals, endorsements, cancellations, chargebacks, reinstatements, bonuses and incentives. Never skip, merge or summarize rows; a policy printed on three lines is three rows.',
        '- Fees charged to the agency (MVR, CLUE, underwriting reports) are rows too, with type Fee.',
        '- Do NOT output totals, subtotals, page totals, balance forward, payments, deposits or disbursements.',
        '- Client name exactly as printed (the Insured / Named Insured / Customer / Policyholder column; on some statements the name is on its own line above the policy lines). If a line has no name, use the name printed for the same policy elsewhere; if there is none, repeat the policy number as the name.',
        '- type is one of: New, Renewal, Endorsement, Cancellation, Reinstatement, Bonus, Fee, Other.',
        '- premium and commission are plain numbers, no $ or commas. commission is the amount on THAT line (not a running balance), signed from the agency\'s side: positive = commission the agency earns, negative = commission taken back. Statements print negatives as (12.34), 12.34-, -12.34 or CR. Some statements are written from the carrier\'s side ("due company"), so earned commission prints as a negative there: reverse those signs.',
        '- Before you finish, check that your commission column adds up to PRINTED_TOTAL. If it does not, you missed a line or a sign: fix it.',
        '- Write END on its own line after the last row.'
    ].join('\n');

    function num(v) {
        var s = String(v == null ? '' : v).trim();
        var neg = /^\(.*\)$/.test(s) || /-\s*$/.test(s) || /^\s*-/.test(s) || /CR\s*$/i.test(s);
        var n = parseFloat(s.replace(/[^0-9.]/g, ''));
        return isNaN(n) ? 0 : (neg ? -n : n);
    }
    function parseReply(text) {
        var st = { carrier: '', statementMonth: '', statementDate: '', printedTotal: null, transactions: [], complete: /^\s*END\s*$/m.test(text) };
        String(text || '').split('\n').forEach(function (L) {
            var m;
            if ((m = /^\s*CARRIER:\s*(.+)$/i.exec(L))) st.carrier = m[1].trim();
            else if ((m = /^\s*PERIOD:\s*(.+)$/i.exec(L))) st.statementMonth = m[1].trim();
            else if ((m = /^\s*DATE:\s*(.+)$/i.exec(L))) st.statementDate = m[1].trim();
            else if ((m = /^\s*PRINTED_TOTAL:\s*(.+)$/i.exec(L))) st.printedTotal = /\d/.test(m[1]) ? num(m[1]) : null;
            else if (L.indexOf('|') !== -1) {
                var c = L.split('|').map(function (x) { return x.trim(); });
                if (c.length < 5 || !/\d/.test(c[c.length - 1])) return;      // header or broken row
                var n = c.length;
                st.transactions.push({
                    customerName: c.slice(0, n - 4).join(' ').trim() || c[n - 4], policyNumber: c[n - 4], transactionType: c[n - 3] || 'Other',
                    premium: num(c[n - 2]), commissionAmount: num(c[n - 1]), matchedEntryId: null, matchedAgent: null, matchConfidence: 'none', notes: ''
                });
            }
        });
        return st;
    }
    // Do the rows add up to the total printed on the statement?
    function reconcile(st) {
        var all = 0, noFee = 0;
        st.transactions.forEach(function (t) { all += t.commissionAmount; if (!/fee/i.test(t.transactionType)) noFee += t.commissionAmount; });
        all = r2(all); noFee = r2(noFee);
        var p = st.printedTotal, near = function (a, b) { return Math.abs(a - b) <= 0.05; };
        var out = { sum: all, printed: p, status: 'ok', diff: 0, flipped: false };
        if (p == null) { out.status = 'nototal'; return out; }
        if (near(all, p) || near(noFee, p)) return out;
        if (st.transactions.length && (near(-all, p) || near(-noFee, p))) {      // whole statement read from the carrier's side
            st.transactions.forEach(function (t) { t.commissionAmount = r2(-t.commissionAmount); });
            out.sum = r2(-all); out.flipped = true; return out;
        }
        out.status = 'off'; out.diff = r2(all - p); return out;
    }
    function callReader(messages) {
        if (typeof claudeCallAPI !== 'function') return Promise.reject(new Error('AI connection is not loaded on this page.'));
        return claudeCallAPI(READER, messages, READ_MAX, READ_MODEL);
    }
    function readStatement(pdf) {
        var first = { role: 'user', content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.base64 } },
            { type: 'text', text: 'Read this commission statement (' + pdf.name + ').' }] };
        var text = '';
        function more(msgs, left) {
            return callReader(msgs).then(function (r) {
                text += (text && !/\n$/.test(text) ? '\n' : '') + (r.text || '');
                if (r.stopReason !== 'max_tokens' || left <= 0) return;
                text = text.slice(0, text.lastIndexOf('\n') + 1);            // drop the half-written last row
                return more([first, { role: 'assistant', content: text.replace(/\s+$/, '') },
                    { role: 'user', content: 'You ran out of room. Continue with the row right after the last one you wrote: rows only, same layout, then END.' }], left - 1);
            });
        }
        return more([first], 3).then(function () {
            var st = parseReply(text), chk = reconcile(st);
            if (chk.status !== 'off' || !st.transactions.length) return [st, chk];
            // The rows do not add up to the printed total: have the model re-check once.
            return callReader([first, { role: 'assistant', content: text.replace(/\s+$/, '') },
                { role: 'user', content: 'Your commission column adds up to ' + chk.sum.toFixed(2) + ' but the statement prints ' + chk.printed.toFixed(2) + ' (off by ' + chk.diff.toFixed(2) + '). Re-read the statement: look for a missed or doubled line, a wrong sign, a running balance read as a commission, or a wrong PRINTED_TOTAL. Write the complete corrected answer again in the same layout.' }])
                .then(function (r) {
                    var st2 = parseReply(r.text || ''), chk2 = reconcile(st2);
                    return (chk2.status !== 'off' || Math.abs(chk2.diff) < Math.abs(chk.diff)) && st2.transactions.length ? [st2, chk2] : [st, chk];
                }, function () { return [st, chk]; });
        }).then(function (x) {
            var st = x[0];
            st.carrier = st.carrier || pdf.name.replace(/\.pdf$/i, '');
            st.totalGrossCommission = x[1].sum; st._check = x[1]; st._file = pdf.name;
            if (!st.complete) st._truncated = true;
            if (window.UIBCommMatch) UIBCommMatch.assign(st);
            return st;
        });
    }

    // ── 4. Chat box (on the Commission Statements page, under the months) ──
    var QUICK = [
        ['📈 Full report', 'Give me a full commission report for the agency.'],
        ['🏆 Rank agents', 'Rank all agents by commission and premium, with their average commission rate.'],
        ['📅 Month vs month', 'Compare each month to the month before, for the agency and for each agent.'],
        ['🏢 By carrier', 'Which carriers pay us the most, and which agent writes the most with each?'],
        ['💵 Agent pay', 'What does each agent earn per month under their pay rules, with the count × rate breakdown?'],
        ['⚠️ Red flags', 'What problems or red flags do you see in these commissions?']
    ];
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var pdfs = [], results = [];
    function money(n) { return (n < 0 ? '−$' : '$') + Math.abs(+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

    function addFiles(list) {
        var files = Array.prototype.slice.call(list || []), good = files.filter(function (f) { return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); });
        if (files.length && !good.length) { say('assistant', '⚠️ Please drop PDF commission statements. Other file types are not read here.'); return; }
        var left = good.length;
        good.forEach(function (f) {
            var rd = new FileReader();
            rd.onload = function (e) { pdfs.push({ name: f.name, base64: String(e.target.result).split(',')[1] }); if (--left === 0) showFiles(); };
            rd.readAsDataURL(f);
        });
    }
    function showFiles() {
        var el = $('commAnFiles'); if (!el) return;
        el.style.display = pdfs.length ? 'block' : 'none';
        el.innerHTML = pdfs.length ? '<b>' + pdfs.length + ' statement' + (pdfs.length > 1 ? 's' : '') + ' ready:</b> ' + pdfs.map(function (p, i) {
            return '📎 ' + esc(p.name) + ' <button onclick="UIBCommAI.removeFile(' + i + ')" style="background:none;border:none;color:#475569;cursor:pointer;font-weight:700;">✕</button>';
        }).join(' &nbsp; ') + ' — press <b>Send</b> to read ' + (pdfs.length > 1 ? 'them' : 'it') + '.' : '';
        var b = $('commAnSend'); if (b) b.textContent = pdfs.length ? 'Send' : 'Ask';
    }

    function monthOptions(sel) {
        var out = [], d = new Date(), seen = {};
        for (var i = -1; i < 14; i++) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1), l = MONTHS[x.getMonth()] + ' ' + x.getFullYear(); seen[l] = 1; out.push(l); }
        if (sel && !seen[sel]) out.unshift(sel);
        return out.map(function (l) { return '<option' + (l === sel ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
    }
    function cardHtml(st, i) {
        var c = st._check || {}, tx = st.transactions || [], un = tx.filter(function (t) { return !t.matchedAgent; });
        var agents = Object.keys(st.agentTotals || {}).map(function (a) { return [a, st.agentTotals[a]]; }).sort(function (a, b) { return (b[1].totalCommission || 0) - (a[1].totalCommission || 0); });
        var unSum = un.reduce(function (s, t) { return s + t.commissionAmount; }, 0);
        var check = c.status === 'ok' ? '<span style="color:#15803d;font-weight:700;">✓ Adds up to the statement total ' + money(c.printed) + (c.sum !== c.printed ? ' (fees listed separately)' : '') + '</span>'
            : c.status === 'nototal' ? '<span style="color:#b45309;font-weight:700;">⚠️ No printed total found on this statement — check the total (' + money(c.sum) + ') against the PDF.</span>'
            : '<span style="color:#b91c1c;font-weight:700;">⚠️ Lines add up to ' + money(c.sum) + ' but the statement prints ' + money(c.printed) + ' (off by ' + money(c.diff) + '). Check the PDF before saving.</span>';
        var td = 'padding:3px 8px;border-bottom:1px solid #e2e8f0;';
        var row = function (t) { return '<tr><td style="' + td + '">' + esc(t.customerName) + '</td><td style="' + td + 'font-family:monospace;">' + esc(t.policyNumber) + '</td><td style="' + td + '">' + esc(t.transactionType) + '</td><td style="' + td + 'text-align:right;color:' + (t.commissionAmount < 0 ? '#b91c1c' : '#15803d') + ';">' + money(t.commissionAmount) + '</td><td style="' + td + '">' + (t.matchedAgent ? esc(t.matchedAgent) : '<span style="color:#b45309;">not in the AMS</span>') + '</td></tr>'; };
        var table = function (rows) { return '<div style="overflow:auto;max-height:300px;margin-top:6px;"><table style="border-collapse:collapse;font-size:12px;width:100%;"><tr><th style="' + td + 'text-align:left;">Client</th><th style="' + td + 'text-align:left;">Policy</th><th style="' + td + 'text-align:left;">Type</th><th style="' + td + 'text-align:right;">Commission</th><th style="' + td + 'text-align:left;">Original agent (AMS)</th></tr>' + rows.map(row).join('') + '</table></div>'; };
        return '<div style="font-weight:800;color:#0f172a;">' + esc(st.carrier) + ' <span style="font-weight:500;color:#64748b;">· ' + esc(st._file || '') + '</span></div>' +
            '<div style="font-size:12px;color:#475569;margin:2px 0 6px;">' + tx.length + ' lines · total ' + money(c.sum) + '</div><div style="font-size:12.5px;margin-bottom:6px;">' + check + '</div>' +
            (st._truncated ? '<div style="font-size:12.5px;color:#b91c1c;font-weight:700;margin-bottom:6px;">⚠️ The statement was too long to finish reading. Do not save; split the PDF and send the parts.</div>' : '') +
            '<table style="border-collapse:collapse;font-size:12.5px;width:100%;margin-bottom:4px;">' + agents.map(function (a) { return '<tr><td style="' + td + 'font-weight:600;">' + esc(a[0]) + '</td><td style="' + td + 'text-align:right;color:#64748b;">' + (a[1].transactionCount || 0) + ' lines</td><td style="' + td + 'text-align:right;font-weight:700;">' + money(a[1].totalCommission) + '</td></tr>'; }).join('') +
            (un.length ? '<tr><td style="' + td + 'font-weight:600;color:#b45309;">Not assigned (client not found in the AMS)</td><td style="' + td + 'text-align:right;color:#64748b;">' + un.length + ' lines</td><td style="' + td + 'text-align:right;font-weight:700;">' + money(unSum) + '</td></tr>' : '') + '</table>' +
            (un.length ? '<details><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#b45309;">Show the ' + un.length + ' lines with no agent</summary>' + table(un) + '</details>' : '') +
            '<details><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#334155;">Show all ' + tx.length + ' lines</summary>' + table(tx) + '</details>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px;"><span style="font-size:12px;color:#475569;">Commission month:</span><select id="commAnMonth' + i + '" style="padding:5px 8px;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px;">' + monthOptions(st.statementMonth) + '</select>' +
            '<button id="commAnSave' + i + '" onclick="UIBCommAI.save(' + i + ')" style="background:#15803d;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12.5px;cursor:pointer;">💾 Save statement</button></div>';
    }
    function processFiles(note) {
        var batch = pdfs.splice(0); showFiles();
        say('user', '📎 ' + batch.map(function (p) { return esc(p.name); }).join(', ') + (note ? '\n' + esc(note) : ''));
        return runBatch(batch, {});
    }
    // Read a batch of statements, three at a time. opts.month fixes the commission month;
    // opts.filed = the PDFs are already in Documents, so saving does not file them again.
    function runBatch(batch, opts) {
        busy = true; var first = results.length, next = 0;
        var slots = batch.map(function (pdf) { return say('assistant', '<i>Reading ' + esc(pdf.name) + ' line by line and looking up every client in the AMS…</i>'); });
        function worker() {
            var n = next++; if (n >= batch.length) return Promise.resolve();
            var pdf = batch[n], wait = slots[n];
            return readStatement(pdf).then(function (st) {
                if (!st.transactions.length) { wait.innerHTML = '⚠️ I could not find commission lines in ' + esc(pdf.name) + '. Is it a carrier commission statement?'; return; }
                if (opts.month) st.statementMonth = opts.month;
                st._pdf = opts.filed ? null : pdf; results.push(st); wait.innerHTML = cardHtml(st, results.length - 1);
            }, function (e) { wait.innerHTML = '⚠️ ' + esc(pdf.name) + ': ' + esc(e.message || e); }).then(worker);
        }
        return Promise.all([worker(), worker(), worker()]).then(function () {
            busy = false;
            var got = results.slice(first), ok = got.filter(function (s) { return s._check.status !== 'off' && !s._truncated; });
            if (got.length > 1) {
                var gross = got.reduce(function (t, s) { return t + s._check.sum; }, 0);
                say('assistant', '<b>' + got.length + ' statements read</b> · ' + got.reduce(function (t, s) { return t + s.transactions.length; }, 0) + ' lines · ' + money(gross) + ' total commission. ' +
                    (ok.length === got.length ? 'Every one adds up to its printed total (or prints none).' : '<span style="color:#b91c1c;font-weight:700;">' + (got.length - ok.length) + ' did not add up — check those before saving.</span>') +
                    '<div style="margin-top:8px;"><button onclick="UIBCommAI.saveAll(' + first + ',this)" style="background:#15803d;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12.5px;cursor:pointer;">💾 Save all ' + ok.length + ' that add up</button></div>');
            }
            return got;
        });
    }
    function dupKeys(st) {
        try {
            var word = function (c) { return (String(c || '').toLowerCase().match(/[a-z]{3,}/) || [''])[0]; }, w = word(st.carrier);
            return Object.keys(commissionStatements || {}).filter(function (k) { var o = commissionStatements[k] || {}; return csMonthOf(k) === st.statementMonth && w && word(o.carrier || (o.sheetName || '').replace(/^AI:\s*/, '')) === w; });
        } catch (e) { return []; }
    }
    function save(i, quiet) {
        var st = results[i], btn = $('commAnSave' + i); if (!st || st._saved || typeof claudeAdminApplyStatement !== 'function') return Promise.resolve(false);
        if (st._check && st._check.status === 'off' && (quiet || !confirm('The lines do not add up to the total printed on this statement (off by ' + money(st._check.diff) + ').\n\nSave it anyway?'))) return Promise.resolve(false);
        st.statementMonth = ($('commAnMonth' + i) || {}).value || st.statementMonth;
        // Same carrier already saved for that month (e.g. an earlier, wrong read)? Replace it rather than count it twice.
        var dup = dupKeys(st);
        if (dup.length && (quiet || confirm(st.statementMonth + ' already has a saved ' + st.carrier + ' statement:\n\n' + dup.join('\n') + '\n\nOK = replace it with this one (recommended, so nothing is counted twice).\nCancel = keep both.'))) dup.forEach(function (k) { delete commissionStatements[k]; });
        if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
        // Agency statement: the month picked here decides where it goes, never an agent's tile.
        var keepM = csUploadTargetMonth, keepA = csUploadTargetAgent, keepAlert = window.alert; csUploadTargetMonth = null; csUploadTargetAgent = null;
        _claudeAdminLastPdfs = st._pdf ? [st._pdf] : [];
        if (quiet) window.alert = function () {};
        var copy = JSON.parse(JSON.stringify(st, function (k, v) { return k === '_pdf' ? undefined : v; }));
        return Promise.resolve(claudeAdminApplyStatement(copy)).then(function () {
            st._saved = true; snap = null; if (btn) { btn.textContent = '✓ Saved to ' + st.statementMonth; btn.style.background = '#64748b'; } return true;
        }, function (e) { if (btn) { btn.disabled = false; btn.textContent = '💾 Save statement'; } if (!quiet) keepAlert('Could not save: ' + (e.message || e)); return false; })
            .then(function (r) { window.alert = keepAlert; csUploadTargetMonth = keepM; csUploadTargetAgent = keepA; _claudeAdminLastPdfs = []; return r; });
    }
    function saveAll(first, btn) {
        var idx = []; for (var i = first; i < results.length; i++) if (!results[i]._saved && results[i]._check.status !== 'off' && !results[i]._truncated) idx.push(i);
        var dups = idx.filter(function (i) { results[i].statementMonth = ($('commAnMonth' + i) || {}).value || results[i].statementMonth; return dupKeys(results[i]).length; });
        if (dups.length && !confirm(dups.length + ' of these carriers already have a saved statement for that month. They will be REPLACED with these new ones so nothing is counted twice.\n\nContinue?')) return;
        if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
        var done = 0, chain = Promise.resolve();
        idx.forEach(function (i) { chain = chain.then(function () { return save(i, true); }).then(function (r) { if (r) done++; }); });
        chain.then(function () {
            if (btn) { btn.textContent = '✓ Saved ' + done + ' of ' + idx.length; btn.style.background = '#64748b'; }
            // Straight on to every agent's commission for that month, each under their own pay rules.
            var m = idx.length && results[idx[0]].statementMonth;
            if (done && m && window.UIBCommStmt && UIBCommStmt.all) UIBCommStmt.all(m, { say: say, esc: esc, money: money, runBatch: runBatch, busy: function () { return busy; } });
        });
    }

    function mount() {
        var host = $('commAnHost'); if (!host || $('commAnMsgs')) return;
        host.innerHTML =
            '<div id="commAnBox" style="margin-top:18px;background:#f8fafc;border:2px solid #cbd5e1;border-radius:14px;padding:16px 18px;transition:border-color .15s,background .15s;">' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;"><strong style="flex:1;font-size:15px;color:#0f172a;">📊 Max AI Analyst</strong>' +
            '<button style="background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer;" onclick="UIBCommAI.reset()">+ New chat</button></div>' +
            '<div style="font-size:12.5px;color:#475569;border:1.5px dashed #94a3b8;border-radius:10px;padding:10px 12px;margin-bottom:8px;background:#fff;">📥 <b>Drag and drop carrier commission statements (PDF) anywhere on this box</b>, or use 📎. I read every line, check it adds up to the total printed on the statement, look up every client in the UIB-AMS and give each credit or debit to the original agent. You can also ask me anything about the saved statements.</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' + QUICK.map(function (q, i) { return '<button style="background:#fff;border:1px solid #cbd5e1;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer;" onclick="UIBCommAI.quick(' + i + ')">' + q[0] + '</button>'; }).join('') + '</div>' +
            '<div id="commAnMsgs" style="min-height:140px;max-height:620px;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:10px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;font-size:13px;"></div>' +
            '<div id="commAnFiles" style="display:none;margin-top:8px;padding:8px 12px;background:#e2e8f0;border-radius:8px;font-size:12.5px;color:#0f172a;"></div>' +
            '<div style="display:flex;gap:8px;margin-top:8px;align-items:stretch;">' +
            '<button title="Attach commission statement PDFs" onclick="document.getElementById(\'commAnPick\').click()" style="background:#fff;border:1.5px solid #cbd5e1;border-radius:10px;width:44px;font-size:18px;cursor:pointer;">📎</button>' +
            '<textarea id="commAnIn" rows="2" style="flex:1;padding:8px 10px;font:inherit;font-size:13px;resize:none;border:1.5px solid #cbd5e1;border-radius:10px;" placeholder="Drop statements here, or ask: How did Jorge do in October vs September?" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();UIBCommAI.send();}"></textarea>' +
            '<button id="commAnSend" style="background:#0f172a;color:#fff;border:none;border-radius:10px;padding:0 18px;font-weight:700;cursor:pointer;" onclick="UIBCommAI.send()">Ask</button></div></div>';
        // The file picker lives outside the box so the app-wide drop helper leaves the box to the handlers below.
        var pick = document.createElement('input'); pick.type = 'file'; pick.id = 'commAnPick'; pick.accept = 'application/pdf'; pick.multiple = true; pick.style.display = 'none';
        pick.onchange = function () { addFiles(pick.files); pick.value = ''; };
        document.body.appendChild(pick);
        var box = $('commAnBox'), depth = 0;
        var isFiles = function (e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') !== -1; };
        var lit = function (on) { box.style.borderColor = on ? '#1d4ed8' : '#cbd5e1'; box.style.background = on ? '#dbeafe' : '#f8fafc'; };
        box.addEventListener('dragenter', function (e) { if (!isFiles(e)) return; e.preventDefault(); if (++depth === 1) lit(true); });
        box.addEventListener('dragover', function (e) { if (!isFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
        box.addEventListener('dragleave', function (e) { if (!isFiles(e)) return; if (--depth <= 0) { depth = 0; lit(false); } });
        box.addEventListener('drop', function (e) { if (!isFiles(e)) return; e.preventDefault(); depth = 0; lit(false); addFiles(e.dataTransfer.files); var i = $('commAnIn'); if (i) i.focus(); });
        hello();
    }
    function hello() {
        say('assistant', 'Hi! Drop this month\'s carrier statements here and I\'ll read them, check the totals and give every line to the original agent from the AMS. Or pick a report above and ask me anything about the statements already saved.<div style="margin-top:6px;color:#475569;">You can also type: <b>Run November commissions</b> (I read the PDFs already filed under Documents), <b>Calculate November commissions for all agents</b> (everyone, under their own pay rules) or <b>Make Jorge\'s November statement</b> (royalty, expenses, cash owed and net, ready to print).</div>');
    }
    function open() {
        mount(); var b = $('commAnBox'); if (!b) return;
        b.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(function () { var i = $('commAnIn'); if (i) i.focus(); }, 300);
    }
    function send() {
        var i = $('commAnIn'), q = (i.value || '').trim(); if (busy) return;
        if (pdfs.length) { i.value = ''; processFiles(q); return; }
        if (!q) return; i.value = '';
        // "Run November commissions" / "Make Jorge's November statement" are done by the app itself.
        if (window.UIBCommStmt && UIBCommStmt.handle(q, { say: say, esc: esc, money: money, runBatch: runBatch, busy: function () { return busy; } })) return;
        if (!hrRules) { loadHrRules().then(function () { ask(q); }); return; }
        ask(q);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
    window.UIBCommAI = {
        open: open, mount: mount,
        // Keep the one chat box (and its conversation) right under the month tiles as the layout is redrawn.
        park: function () { var b = $('commAnBox'), h = $('commAnHost'); if (b && h && b.parentNode !== h) h.appendChild(b); },
        place: function () { mount(); var b = $('commAnBox'), sl = $('commAnSlot'); if (b && sl) sl.appendChild(b); },
        close: function () {},
        reset: function () { history = []; snap = null; pdfs = []; results = []; showFiles(); var m = $('commAnMsgs'); if (m) { m.innerHTML = ''; hello(); } },
        quick: function (i) { if (!hrRules) { loadHrRules().then(function () { ask(QUICK[i][1]); }); return; } ask(QUICK[i][1]); },
        send: send, save: function (i) { save(i); }, saveAll: saveAll,
        removeFile: function (i) { pdfs.splice(i, 1); showFiles(); },
        snapshot: buildSnapshot, _loadRules: loadHrRules, _pay: computePay,
        _read: readStatement, _parse: parseReply, _reconcile: reconcile
    };
})();
