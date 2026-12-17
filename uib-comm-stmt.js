// ============================================================
//  MAX AI ANALYST · month run + agent commission statements
//  ------------------------------------------------------------
//  Two things anyone with access can ask for in the chat box:
//   • "Run November commissions": pulls the carrier PDFs already
//     filed under Documents for that month and reads them all.
//   • "Make Jorge's November statement": builds the agent's
//     statement from the saved lines — gross by carrier, royalty,
//     operating expenses, carrier fees, cash payments owed, net —
//     printable in the house format and saved to the agent's card.
//  All the math is done here, by fixed rules; the model is not asked.
// ============================================================
(function () {
    'use strict';
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var api = null, pending = null, builds = [];
    function $(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function r2(n) { return Math.round((+n || 0) * 100) / 100; }
    function mm(n) { var v = Math.abs(+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return n < -0.004 ? '($' + v + ')' : '$' + v; }

    // ── Terms per agent (royalty, fixed expenses, office rules), remembered ──
    try { if (typeof SYNC_KEYS !== 'undefined' && SYNC_KEYS.indexOf('agentStmtTerms') === -1) SYNC_KEYS.push('agentStmtTerms'); } catch (e) {}
    var DEFAULTS = {
        'Jorge Castro': { office: 'DORAL OFFICE', royaltyPct: 15, expenses: [{ label: '220 License Rent', amount: 500 }, { label: 'Systems', amount: 224 }], unitedRule: true, natgenRule: true }
    };
    function termsStore() { try { return JSON.parse(localStorage.getItem('agentStmtTerms')) || {}; } catch (e) { return {}; } }
    function termsFor(agent) {
        var t = termsStore()[agent] || DEFAULTS[agent] || {};
        return { office: t.office || '', royaltyPct: +t.royaltyPct || 0, expenses: (t.expenses || []).map(function (e) { return { label: e.label, amount: Math.abs(+e.amount || 0) }; }), unitedRule: !!t.unitedRule, natgenRule: !!t.natgenRule };
    }
    function saveTerms(agent, t) { var s = termsStore(); s[agent] = t; localStorage.setItem('agentStmtTerms', JSON.stringify(s)); }

    // ── Reading the request ──
    function savedMonths() { try { return Array.from(new Set(Object.keys(commissionStatements || {}).map(csMonthOf))); } catch (e) { return []; } }
    function parseMonth(q) {
        var m = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?,?\s*(20\d\d)?/i.exec(q);
        if (!m) return null;
        var idx = MONTHS.findIndex(function (x) { return x.toLowerCase().slice(0, 3) === m[1].toLowerCase().slice(0, 3); });
        if (m[1].toLowerCase() === 'may' && !/\bmay\s*(20\d\d)?\s*(commission|statement|pay)|\b(for|in|of)\s+may\b|\bmay\s+20\d\d/i.test(q)) return null;   // "may I…"
        var now = new Date(), y = m[2] ? +m[2] : null;
        if (!y) {
            var have = savedMonths().filter(function (l) { return l.indexOf(MONTHS[idx] + ' ') === 0; }).map(function (l) { return +l.split(' ')[1]; }).sort();
            y = have.length ? have[have.length - 1] : (idx <= now.getMonth() ? now.getFullYear() : now.getFullYear() - 1);
        }
        return MONTHS[idx] + ' ' + y;
    }
    function parseAgent(q) {
        var names = []; try { names = getAllAgents(); } catch (e) {}
        var low = ' ' + q.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ') + ' ', hit = null, score = 0;
        var has = function (w) { return w && (low.indexOf(' ' + w + ' ') !== -1 || low.indexOf(' ' + w + ' s ') !== -1 || low.indexOf(' ' + w + 's ') !== -1); };
        names.forEach(function (n) {
            var p = n.toLowerCase().split(/\s+/), first = p[0], last = p[p.length - 1], s = 0;
            if (low.indexOf(' ' + n.toLowerCase() + ' ') !== -1) s = 3;
            else if (p.length > 1 && has(last)) s = 2;
            else if (has(first) && names.filter(function (o) { return o.toLowerCase().split(/\s+/)[0] === first; }).length === 1) s = 1;
            if (s > score) { score = s; hit = n; }
        });
        return hit;
    }
    function handle(q, a) {
        api = a;
        var month = parseMonth(q), agent = parseAgent(q);
        if (pending && month && !agent && q.split(/\s+/).length <= 4) { var p = pending; pending = null; api.say('user', esc(q)); showStatement(p, month); return true; }
        var stmtWord = /\bstatements?\b/i.test(q), commWord = /\bcommissions?\b/i.test(q);
        var make = /\b(make|create|build|prepare|generate|run|calculate|process|print|draft|give me|i need|show me)\b/i.test(q);
        var everyone = /\b(all|every|each)\s+(the\s+)?agents?\b|\beveryone\b|\beverybody\b|\ball\s+(the\s+)?commissions\b/i.test(q);
        if (everyone && !agent && (stmtWord || commWord || /\bpay\b/i.test(q))) {
            api.say('user', esc(q));
            if (!month) { var sm = savedMonths().sort(function (a, b) { return new Date('1 ' + b) - new Date('1 ' + a); }); month = sm[0]; }
            if (!month) { api.say('assistant', 'No statements are saved yet. Type <b>Run November commissions</b> first.'); return true; }
            showAll(month); return true;
        }
        if (agent && ((stmtWord && make) || (commWord && /\b(make|create|build|prepare|run|calculate)\b/i.test(q)))) {
            api.say('user', esc(q));
            if (!month) { pending = agent; api.say('assistant', 'Which month do you want ' + esc(agent) + '\'s statement for? (for example: November)'); return true; }
            showStatement(agent, month); return true;
        }
        if (!agent && month && (stmtWord || commWord) && /\b(run|process|read|calculate)\b/i.test(q)) { api.say('user', esc(q)); runMonth(month); return true; }
        return false;
    }

    // ── 1. Run a month from the PDFs filed under Documents ──
    function toBase64(blob) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1]); }; r.onerror = no; r.readAsDataURL(blob); }); }
    function runMonth(month) {
        if (api.busy()) { api.say('assistant', 'I am still reading the last batch. Ask me again when it finishes.'); return; }
        var p = month.split(' '), key = 'MonthlyDocs_' + p[1] + '_' + p[0];
        var wait = api.say('assistant', '<i>Looking in Documents for the ' + esc(month) + ' carrier statements…</i>');
        Promise.resolve(binderCloudList(key)).then(function (files) {
            var seen = {};
            files = (files || []).filter(function (f) { if (!/\.pdf$/i.test(f.file_name || '') || seen[f.file_name]) return false; seen[f.file_name] = 1; return true; });
            if (!files.length) { wait.innerHTML = 'There are no PDF statements filed under Documents for ' + esc(month) + '. Drop the carrier statements on this box and I will read them.'; return; }
            wait.innerHTML = 'Found <b>' + files.length + '</b> statement' + (files.length > 1 ? 's' : '') + ' filed under Documents for ' + esc(month) + ': ' + files.map(function (f) { return esc(f.file_name); }).join(', ') + '. Reading them now…';
            return Promise.all(files.map(function (f) {
                return fetch(_binderStorageUrl(f.storage_path), { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY } })
                    .then(function (r) { if (!r.ok) throw new Error('could not open ' + f.file_name); return r.blob(); }).then(toBase64)
                    .then(function (b64) { return { name: f.file_name, base64: b64 }; });
            })).then(function (batch) { return api.runBatch(batch, { month: month, filed: true }); }).then(function () {
                api.say('assistant', 'When you press <b>Save all</b> I will calculate ' + esc(p[0]) + ' for every agent under their own pay rules. You can also ask any time: <b>Calculate ' + esc(p[0]) + ' commissions for all agents</b>, or <b>Make Jorge\'s ' + esc(p[0]) + ' statement</b>.');
            });
        }).catch(function (e) { wait.innerHTML = '⚠️ ' + esc(e.message || e); });
    }

    // ── 2. Build one agent's statement from the saved lines ──
    function compute(agent, month, terms, cash) {
        var st = csGetCombined(month), all = (st && st.entries) || [];
        var mine = all.filter(function (e) { return e.agentMatch === agent; }).map(function (e) {
            return { carrier: e.carrier || 'Unknown', client: e.clientName || e.customerName || '', policy: String(e.policyNumber || ''), type: e.transaction || e.transactionType || '', comm: r2(e.commission) };
        });
        var cancelled = {};
        mine.forEach(function (r) { if (/united/i.test(r.carrier) && /cancel/i.test(r.type)) cancelled[r.policy] = 1; });
        var kept = [], office = [], fees = [];
        mine.forEach(function (r) {
            var fee = /fee|mvr|clue/i.test(r.type);
            if (terms.unitedRule && /united/i.test(r.carrier)) {
                if (cancelled[r.policy]) { r.why = 'Policy cancelled: no commission and no chargeback'; office.push(r); return; }
                if (/bonus|incentive|reinstat/i.test(r.type)) { r.why = 'Incentive / reinstatement kept by the office'; office.push(r); return; }
                if (r.comm < 0) { r.why = 'Chargeback absorbed by the office'; office.push(r); return; }
            }
            if (fee && terms.natgenRule && /national/i.test(r.carrier)) { r.why = 'National General violation / loss charge absorbed by the office'; office.push(r); return; }
            if (fee) { fees.push(r); return; }
            kept.push(r);
        });
        var by = {}, order = [];
        kept.forEach(function (r) { var c = by[r.carrier] || (order.push(r.carrier), by[r.carrier] = { nb: 0, ra: 0, rows: [] }); if (/^new/i.test(r.type)) c.nb += r.comm; else c.ra += r.comm; c.rows.push(r); });
        order.sort(function (a, b) { return (by[b].nb + by[b].ra) - (by[a].nb + by[a].ra); });
        var gross = r2(kept.reduce(function (t, r) { return t + r.comm; }, 0));
        var royalty = -r2(gross * terms.royaltyPct / 100);
        var exp = terms.expenses.map(function (e) { return { label: e.label, amount: -Math.abs(e.amount) }; });
        try { (_monthlyChargesFor(agent, month) || []).forEach(function (c) { if (+c.amount) exp.push({ label: c.label, amount: -Math.abs(+c.amount) }); }); } catch (e) {}
        var feeTotal = r2(fees.reduce(function (t, r) { return t + r.comm; }, 0));
        if (fees.length) exp.push({ label: 'MVRs / UW reports (' + Array.from(new Set(fees.map(function (r) { return r.carrier; }))).join(', ') + ')', amount: feeTotal });
        var cashTotal = r2((cash || []).reduce(function (t, c) { return t + Math.abs(+c.amount || 0); }, 0));
        var expTotal = r2(exp.reduce(function (t, e) { return t + e.amount; }, 0));
        return { agent: agent, month: month, terms: terms, carriers: order, by: by, kept: kept, office: office, fees: fees, gross: gross, royalty: royalty, paid: r2(gross + royalty),
            expenses: exp, expTotal: expTotal, cash: cash || [], cashTotal: cashTotal, net: r2(gross + royalty + expTotal - cashTotal), monthLines: all.length, unassigned: all.filter(function (e) { return !e.agentMatch; }).length };
    }
    function cashToText(cash) { return (cash || []).map(function (c) { return [c.client, c.policy, c.carrier, c.description, c.swept, Math.abs(+c.amount || 0).toFixed(2)].join(' | '); }).join('\n'); }
    function textToCash(t) {
        return String(t || '').split('\n').map(function (L) { return L.split('|').map(function (x) { return x.trim(); }); }).filter(function (c) { return c.length >= 2 && /\d/.test(c[c.length - 1]); })
            .map(function (c) { var n = c.length; return { client: c[0] || '', policy: n > 2 ? c[1] : '', carrier: n > 3 ? c[2] : '', description: n > 4 ? c[3] : '', swept: n > 5 ? c[4] : '', amount: Math.abs(parseFloat(c[n - 1].replace(/[^0-9.]/g, '')) || 0) }; });
    }
    function expToText(list) { return list.map(function (e) { return e.label + ' = ' + Math.abs(e.amount).toFixed(2); }).join('\n'); }
    function textToExp(t) { return String(t || '').split('\n').map(function (L) { var i = L.lastIndexOf('='); return i < 1 ? null : { label: L.slice(0, i).trim(), amount: Math.abs(parseFloat(L.slice(i + 1).replace(/[^0-9.]/g, '')) || 0) }; }).filter(function (e) { return e && e.label; }); }

    function cardHtml(s, n) {
        var td = 'padding:4px 8px;border-bottom:1px solid #e2e8f0;', R = 'text-align:right;';
        var line = function (l, v, bold) { return '<tr><td style="' + td + (bold ? 'font-weight:800;' : '') + '">' + l + '</td><td style="' + td + R + (bold ? 'font-weight:800;' : '') + 'color:' + (v < 0 ? '#b91c1c' : '#0f172a') + ';">' + mm(v) + '</td></tr>'; };
        var inp = 'padding:5px 8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;font-size:12.5px;';
        return '<div style="font-weight:800;color:#0f172a;font-size:14px;">' + esc(s.agent) + ' — ' + esc(s.month) + ' commission statement</div>' +
            '<div style="font-size:12px;color:#475569;margin:2px 0 8px;">' + s.kept.length + ' lines on the statement, from ' + s.monthLines + ' saved for the month' + (s.unassigned ? ' · <span style="color:#b45309;font-weight:700;">' + s.unassigned + ' lines in this month still have no agent</span>' : '') + '</div>' +
            '<table style="border-collapse:collapse;font-size:12.5px;width:100%;margin-bottom:8px;"><tr><th style="' + td + 'text-align:left;">Carrier</th><th style="' + td + R + '">New business</th><th style="' + td + R + '">Renewals &amp; adj.</th><th style="' + td + R + '">Total</th></tr>' +
            s.carriers.map(function (c) { var b = s.by[c]; return '<tr><td style="' + td + '">' + esc(c) + '</td><td style="' + td + R + '">' + mm(b.nb) + '</td><td style="' + td + R + '">' + mm(b.ra) + '</td><td style="' + td + R + 'font-weight:700;">' + mm(b.nb + b.ra) + '</td></tr>'; }).join('') + '</table>' +
            '<table style="border-collapse:collapse;font-size:12.5px;width:100%;max-width:460px;">' + line('Gross commissions', s.gross, true) +
            (s.terms.royaltyPct ? line('Royalty (' + s.terms.royaltyPct + '%)', s.royalty) + line('Paid to ' + esc(s.terms.office ? s.terms.office.replace(/ office$/i, '').replace(/\w\S*/g, function (w) { return w[0] + w.slice(1).toLowerCase(); }) : s.agent), s.paid) : '') +
            s.expenses.map(function (e) { return line(esc(e.label), e.amount); }).join('') +
            (s.cash.length ? line('Cash payments owed (' + s.cash.length + ')', -s.cashTotal) : '') + line('Net to ' + esc(s.agent), s.net, true) + '</table>' +
            (s.office.length ? '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#334155;">' + s.office.length + ' lines kept off the statement by the office rules, net ' + mm(s.office.reduce(function (t, r) { return t + r.comm; }, 0)) + '</summary><div style="font-size:12px;max-height:220px;overflow:auto;">' +
                s.office.map(function (r) { return '<div style="padding:2px 0;border-bottom:1px solid #f1f5f9;">' + esc(r.carrier) + ' · ' + esc(r.client) + ' · ' + esc(r.policy) + ' · ' + esc(r.type) + ' · ' + mm(r.comm) + ' — <i>' + esc(r.why) + '</i></div>'; }).join('') + '</div></details>' : '') +
            '<details style="margin-top:6px;"' + (s.terms.royaltyPct || s.terms.expenses.length ? '' : ' open') + '><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#334155;">Terms for ' + esc(s.agent) + ' (remembered for next month)</summary>' +
            '<div style="display:grid;gap:6px;font-size:12.5px;margin-top:6px;">' +
            '<label>Office name on the statement <input id="csbOffice' + n + '" value="' + esc(s.terms.office) + '" style="' + inp + 'width:200px;"></label>' +
            '<label>Royalty % <input id="csbRoy' + n + '" type="number" step="0.01" value="' + s.terms.royaltyPct + '" style="' + inp + 'width:80px;"></label>' +
            '<label>Monthly expenses, one per line (name = amount)<br><textarea id="csbExp' + n + '" rows="3" style="' + inp + 'width:100%;">' + esc(expToText(s.terms.expenses)) + '</textarea></label>' +
            '<label><input id="csbUni' + n + '" type="checkbox"' + (s.terms.unitedRule ? ' checked' : '') + '> United: office absorbs chargebacks, keeps incentives and reinstatements, and a cancelled policy pays nothing</label>' +
            '<label><input id="csbNat' + n + '" type="checkbox"' + (s.terms.natgenRule ? ' checked' : '') + '> National General: office absorbs violation / loss charges</label></div></details>' +
            '<details style="margin-top:6px;"' + (s.cash.length ? '' : ' open') + '><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#334155;">Cash payments owed this month (from the bank statements)</summary>' +
            '<div style="font-size:12px;color:#64748b;margin:4px 0;">One per line: Client | Policy | Carrier | Description | Date swept | Amount. I cannot see the bank account, so these are typed in.</div>' +
            '<textarea id="csbCash' + n + '" rows="3" style="' + inp + 'width:100%;" placeholder="Claudia Ruiz Lopez | 979651509 | Progressive | Monthly installment | 11/01/2026 | 260.89">' + esc(cashToText(s.cash)) + '</textarea></details>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">' +
            '<button onclick="UIBCommStmt.recalc(' + n + ')" style="background:#fff;border:1.5px solid #cbd5e1;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12.5px;cursor:pointer;">↻ Recalculate</button>' +
            '<button onclick="UIBCommStmt.print(' + n + ')" style="background:#0f172a;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12.5px;cursor:pointer;">🖨 Print / save as PDF</button>' +
            '<button id="csbSave' + n + '" onclick="UIBCommStmt.saveCard(' + n + ')" style="background:#15803d;color:#fff;border:none;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12.5px;cursor:pointer;">💾 Save to ' + esc(s.agent.split(' ')[0]) + '\'s card</button></div>';
    }
    function showStatement(agent, month) {
        var st = null; try { st = csGetCombined(month); } catch (e) {}
        if (!st || !(st.entries || []).length) { api.say('assistant', 'No carrier statements are saved for ' + esc(month) + ' yet. Type <b>Run ' + esc(month.split(' ')[0]) + ' commissions</b> (or drop the PDFs here), save them, and ask me again.'); return; }
        // Agents paid by the rules on their HR profile (flat rates, % rules) get that calculation, not the royalty statement.
        if (!hasTerms(agent) && !arguments[2]) {
            var holder = api.say('assistant', '<i>Calculating…</i>'); holder.style.maxWidth = '100%';
            loadRules().then(function () {
                var hrPay = {}; try { hrPay = UIBCommAI._pay([month]) || {}; } catch (e) {}
                var p = payFor(agent, month, hrPay);
                if (p.pay == null) { holder.remove(); showStatement(agent, month, true); return; }
                var td = 'padding:4px 8px;border-bottom:1px solid #e2e8f0;', rows = (csGetCombined(month).entries || []).filter(function (e) { return e.agentMatch === agent; });
                holder.innerHTML = '<div style="font-weight:800;color:#0f172a;font-size:14px;">' + esc(agent) + ' — ' + esc(month) + ' commission</div>' +
                    '<div style="font-size:12px;color:#475569;margin:2px 0 8px;">' + esc(p.rule) + ' · ' + p.lines + ' statement lines · agency commission ' + mm(p.agency) + '</div>' +
                    '<table style="border-collapse:collapse;font-size:12.5px;width:100%;max-width:520px;">' + p.calc.map(function (c) { return '<tr><td style="' + td + '">' + esc(c[0]) + '</td><td style="' + td + 'text-align:right;">' + mm(c[1]) + '</td></tr>'; }).join('') +
                    '<tr><td style="' + td + 'font-weight:800;">Pay to ' + esc(agent) + '</td><td style="' + td + 'text-align:right;font-weight:800;">' + mm(p.pay) + '</td></tr></table>' +
                    (rows.length ? '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#334155;">Show the ' + rows.length + ' statement lines for ' + esc(agent.split(' ')[0]) + '\'s clients</summary><div style="font-size:12px;max-height:240px;overflow:auto;">' + rows.map(function (e) { return '<div style="padding:2px 0;border-bottom:1px solid #f1f5f9;">' + esc(e.carrier || '') + ' · ' + esc(e.clientName || e.customerName || '') + ' · ' + esc(e.policyNumber || '') + ' · ' + esc(e.transaction || '') + ' · ' + mm(+e.commission || 0) + '</div>'; }).join('') + '</div></details>' : '');
            });
            return;
        }
        var cash = []; try { cash = (alGet(agent, month).summary || {}).cashPaymentsOwed || []; } catch (e) {}
        var s = compute(agent, month, termsFor(agent), cash);
        if (!s.kept.length && !s.fees.length && !s.office.length) { api.say('assistant', 'None of the ' + s.monthLines + ' saved lines for ' + esc(month) + ' belong to ' + esc(agent) + ' in the AMS.'); return; }
        var n = builds.length, el = api.say('assistant', ''); builds.push({ s: s, el: el }); el.style.maxWidth = '100%'; el.innerHTML = cardHtml(s, n);
    }
    function recalc(n) {
        var b = builds[n]; if (!b) return null;
        var t = { office: ($('csbOffice' + n).value || '').trim(), royaltyPct: parseFloat($('csbRoy' + n).value) || 0, expenses: textToExp($('csbExp' + n).value), unitedRule: $('csbUni' + n).checked, natgenRule: $('csbNat' + n).checked };
        saveTerms(b.s.agent, t);
        b.s = compute(b.s.agent, b.s.month, termsFor(b.s.agent), textToCash($('csbCash' + n).value));
        b.el.innerHTML = cardHtml(b.s, n); return b.s;
    }
    function saveCard(n) {
        var s = recalc(n); if (!s) return;
        var rec = alGet(s.agent, s.month), exp = s.expenses.slice();
        if (s.cash.length) exp.push({ label: 'Cash Payments Owed', amount: -s.cashTotal });
        rec.summary = { grossCommissions: s.gross, royalty: s.royalty, expenses: exp, cashPaymentsOwed: s.cash, netToAgent: s.net, source: 'ai', updatedAt: new Date().toISOString() };
        alSave(s.agent, s.month, rec);
        var b = $('csbSave' + n); if (b) { b.textContent = '✓ Saved to ' + s.agent.split(' ')[0] + '\'s ' + s.month + ' card'; b.style.background = '#64748b'; }
    }

    // ── 3. Every agent for a month, each under their own pay rules ──
    //  • Agents with statement terms (royalty, expenses): the statement waterfall above.
    //  • Agents on the flat-fee rule from their HR profile (e.g. $ per new policy, rewrite,
    //    renewal, cleared underwriting, licensing fee): the app's flat-fee statement,
    //    plus any % rules on the same profile.
    //  • Agents with other HR rules (% of agency commission / premium): those rules.
    //  • No rule on file: the agency commission is shown and the pay is left blank.
    function hasTerms(agent) { var t = termsFor(agent); return !!(t.royaltyPct || t.expenses.length); }
    function payFor(agent, month, hrPay) {
        var st = csGetCombined(month), rows = ((st && st.entries) || []).filter(function (e) { return e.agentMatch === agent; });
        var agency = r2(rows.reduce(function (t, e) { return t + (+e.commission || 0); }, 0));
        var out = { agent: agent, lines: rows.length, agency: agency, rule: '', pay: null, calc: [], statement: false };
        if (hasTerms(agent)) {
            var cash = []; try { cash = (alGet(agent, month).summary || {}).cashPaymentsOwed || []; } catch (e) {}
            var s = compute(agent, month, termsFor(agent), cash);
            out.rule = 'Statement: ' + (s.terms.royaltyPct ? s.terms.royaltyPct + '% royalty, ' : '') + 'expenses' + (cash.length ? ', cash owed' : '');
            out.calc.push(['Gross on statement (after office rules)', s.gross]); if (s.royalty) out.calc.push(['Royalty ' + s.terms.royaltyPct + '%', s.royalty]);
            s.expenses.forEach(function (e) { out.calc.push([e.label, e.amount]); }); if (s.cashTotal) out.calc.push(['Cash payments owed', -s.cashTotal]);
            out.pay = s.net; out.statement = true; return out;
        }
        var hr = hrPay && hrPay[agent] && hrPay[agent].byMonth[month];
        // The Agent Commissions dashboard's figure: HR profile rules, else the Agency Profile rules.
        if (hr && hr.rule) { out.rule = hr.rule; hr.lines.forEach(function (l) { out.calc.push([l.calc ? l.rule + ': ' + l.calc : l.rule, l.amount]); }); out.pay = hr.total; return out; }
        var flat = null; try { if (_specialRuleApplies(agent, month)) flat = _specialCommissionRows(agent, month); } catch (e) {}
        var pct = hr ? hr.lines.filter(function (l) { return !/Flat \$ per policy|Licensing fee/i.test(l.rule); }) : [];
        if (flat) {
            out.rule = 'Flat rates (HR profile)'; out.pay = 0;
            flat.rows.forEach(function (r) { out.calc.push([r.label + (r.monthly ? '' : ': ' + r.count + ' × $' + r.rate), r.amount]); out.pay += r.amount; });
            pct.forEach(function (l) { out.calc.push([l.rule + ': ' + l.calc, l.amount]); out.pay += l.amount; });
            out.pay = r2(out.pay); return out;
        }
        if (hr) { out.rule = 'HR pay rules'; hr.lines.forEach(function (l) { out.calc.push([l.rule + ': ' + l.calc, l.amount]); }); out.pay = hr.total; return out; }
        out.rule = 'No pay rule on file'; return out;
    }
    function allHtml(month, list, un, n) {
        var td = 'padding:5px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;', R = 'text-align:right;';
        var agency = r2(list.reduce(function (t, a) { return t + a.agency; }, 0) + un.sum), pay = r2(list.reduce(function (t, a) { return t + (a.pay || 0); }, 0)), noRule = list.filter(function (a) { return a.pay == null && a.lines; });
        return '<div style="font-weight:800;color:#0f172a;font-size:14px;">' + esc(month) + ' — commissions for every agent</div>' +
            '<div style="font-size:12px;color:#475569;margin:2px 0 8px;">Every statement line is matched to the client\'s agent in the UIB-AMS, then the Binder Book. Each agent is paid under their own rules.</div>' +
            '<div style="overflow:auto;"><table style="border-collapse:collapse;font-size:12.5px;width:100%;"><tr><th style="' + td + 'text-align:left;">Agent</th><th style="' + td + R + '">Lines</th><th style="' + td + R + '">Agency commission</th><th style="' + td + 'text-align:left;">Pay rule and calculation</th><th style="' + td + R + '">Agent pay</th><th style="' + td + '"></th></tr>' +
            list.map(function (a) {
                return '<tr><td style="' + td + 'font-weight:700;">' + esc(a.agent) + '</td><td style="' + td + R + '">' + a.lines + '</td><td style="' + td + R + '">' + mm(a.agency) + '</td>' +
                    '<td style="' + td + '">' + (a.pay == null ? '<span style="color:#b45309;font-weight:700;">' + esc(a.rule) + '</span>' : '<details><summary style="cursor:pointer;">' + esc(a.rule) + '</summary>' + a.calc.map(function (c) { return '<div style="display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#475569;padding:1px 0;"><span>' + esc(c[0]) + '</span><span>' + mm(c[1]) + '</span></div>'; }).join('') + '</details>') + '</td>' +
                    '<td style="' + td + R + 'font-weight:800;color:' + (a.pay < 0 ? '#b91c1c' : '#0f172a') + ';">' + (a.pay == null ? '—' : mm(a.pay)) + '</td>' +
                    '<td style="' + td + R + '">' + (a.lines || a.statement ? '<button onclick="UIBCommStmt.open(' + n + ',' + list.indexOf(a) + ')" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:3px 9px;font-size:11.5px;cursor:pointer;white-space:nowrap;">Statement</button>' : '') + '</td></tr>';
            }).join('') +
            (un.count ? '<tr><td style="' + td + 'font-weight:700;color:#b45309;">Not assigned</td><td style="' + td + R + '">' + un.count + '</td><td style="' + td + R + '">' + mm(un.sum) + '</td><td style="' + td + 'color:#b45309;" colspan="3">Client not found in the AMS or the Binder Book — stays with the agency until assigned.</td></tr>' : '') +
            '<tr><td style="' + td + 'font-weight:800;border-top:2px solid #0f172a;">Total</td><td style="' + td + R + 'border-top:2px solid #0f172a;">' + (list.reduce(function (t, a) { return t + a.lines; }, 0) + un.count) + '</td><td style="' + td + R + 'font-weight:800;border-top:2px solid #0f172a;">' + mm(agency) + '</td><td style="' + td + 'border-top:2px solid #0f172a;">Agency keeps ' + mm(r2(agency - pay)) + (noRule.length ? ' (before paying the ' + noRule.length + ' agent' + (noRule.length > 1 ? 's' : '') + ' with no rule)' : '') + '</td><td style="' + td + R + 'font-weight:800;border-top:2px solid #0f172a;">' + mm(pay) + '</td><td style="' + td + 'border-top:2px solid #0f172a;"></td></tr></table></div>' +
            (noRule.length ? '<div style="font-size:12.5px;color:#b45309;margin-top:6px;"><b>No pay rule on file for:</b> ' + noRule.map(function (a) { return esc(a.agent); }).join(', ') + '. Add their commission rules in Human Resources → employee → Job &amp; Pay, then ask me again.</div>' : '') +
            (un.count ? '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:12px;font-weight:700;color:#b45309;">Show the ' + un.count + ' lines with no agent</summary><div style="font-size:12px;max-height:240px;overflow:auto;">' + un.rows.map(function (e) { return '<div style="padding:2px 0;border-bottom:1px solid #f1f5f9;">' + esc(e.carrier || '') + ' · ' + esc(e.clientName || e.customerName || '') + ' · ' + esc(e.policyNumber || '') + ' · ' + mm(+e.commission || 0) + '</div>'; }).join('') + '</div></details>' +
                '<div style="margin-top:8px;"><button onclick="UIBCommStmt.rematch(' + n + ')" style="background:#fff;border:1.5px solid #cbd5e1;border-radius:8px;padding:6px 12px;font-weight:700;font-size:12.5px;cursor:pointer;">↻ Look up the unassigned lines again in the AMS and Binder Book</button></div>' : '');
    }
    var alls = [];
    function buildAll(month, hrPay) {
        var st = csGetCombined(month), entries = (st && st.entries) || [], names = {};
        try { getAllAgents().forEach(function (a) { names[a] = 1; }); } catch (e) {}
        entries.forEach(function (e) { if (e.agentMatch) names[e.agentMatch] = 1; });
        Object.keys(hrPay || {}).forEach(function (a) { names[a] = 1; });
        var list = Object.keys(names).map(function (a) { return payFor(a, month, hrPay); }).filter(function (a) { return a.lines || a.pay; })
            .sort(function (a, b) { return b.agency - a.agency; });
        var unRows = entries.filter(function (e) { return !e.agentMatch; });
        return { list: list, un: { count: unRows.length, sum: r2(unRows.reduce(function (t, e) { return t + (+e.commission || 0); }, 0)), rows: unRows } };
    }
    function loadRules() {
        var a = Promise.resolve(typeof loadHrPayRules === 'function' ? loadHrPayRules() : null).catch(function () {});
        var b = Promise.resolve(window.UIBCommAI && UIBCommAI._loadRules ? UIBCommAI._loadRules() : null).catch(function () {});
        return Promise.all([a, b]);
    }
    function showAll(month, el) {
        if (!api) return;
        var st = null; try { st = csGetCombined(month); } catch (e) {}
        if (!st || !(st.entries || []).length) { api.say('assistant', 'No carrier statements are saved for ' + esc(month) + ' yet. Type <b>Run ' + esc(month.split(' ')[0]) + ' commissions</b> (or drop the PDFs here), save them, and ask me again.'); return; }
        el = el || api.say('assistant', '<i>Calculating ' + esc(month) + ' for every agent…</i>'); el.style.maxWidth = '100%';
        var n = alls.length; alls.push({ month: month, el: el });
        return loadRules().then(function () {
            var hrPay = {}; try { hrPay = UIBCommAI._pay([month]) || {}; } catch (e) {}
            var r = buildAll(month, hrPay); alls[n].list = r.list; el.innerHTML = allHtml(month, r.list, r.un, n);
        });
    }
    // Lines saved with no agent: look them up again (the AMS may have been updated since).
    function rematch(n) {
        var a = alls[n]; if (!a || !window.UIBCommMatch) return;
        UIBCommMatch.rebuild(); var fixed = 0;
        csKeysForMonth(a.month).forEach(function (k) {
            var s = commissionStatements[k], touched = false;
            (s.entries || []).forEach(function (e) {
                if (e.agentMatch) return;
                var hit = UIBCommMatch.lookup(e.clientName || e.customerName || '', e.policyNumber || '');
                if (hit && hit.agent) { e.agentMatch = hit.agent; e.matchConfidence = hit.confidence || 'medium'; e.notes = hit.note || e.notes || ''; fixed++; touched = true; }
            });
            if (touched) { var t = {}; (s.entries || []).forEach(function (e) { if (!e.agentMatch) return; var x = t[e.agentMatch] || (t[e.agentMatch] = { transactionCount: 0, totalCommission: 0 }); x.transactionCount++; x.totalCommission = r2(x.totalCommission + (+e.commission || 0)); }); s.agentTotals = t; }
        });
        if (fixed && typeof saveCommissionStatements === 'function') saveCommissionStatements();
        api.say('assistant', fixed ? '<b>' + fixed + '</b> line' + (fixed > 1 ? 's' : '') + ' now ha' + (fixed > 1 ? 've' : 's') + ' an agent. Recalculating…' : 'Still no match for those clients. Add them (or their agent) in the AMS and try again.');
        if (fixed) showAll(a.month);
    }

    // ── Printable statement (house format: summary page, then detail by carrier, then cash detail) ──
    function printHtml(s) {
        var head = function (title) { return '<table class="hd"><tr><td><div class="o">' + esc(s.terms.office || 'UNIVERSAL INSURANCE BROKERS') + '</div><div class="t">' + title + '</div><div>' + esc(s.month) + '</div><div>Agent: ' + esc(s.agent) + '</div></td><td style="text-align:right;">' + (logoData ? '<img src="' + logoData + '" style="height:70px;">' : '') + '</td></tr></table>'; };
        var tot = function (l, v) { return '<tr class="b"><td>' + l + '</td><td class="r">' + mm(v) + '</td></tr>'; }, row = function (l, v) { return '<tr><td>' + l + '</td><td class="r">' + mm(v) + '</td></tr>'; };
        var paidTo = s.terms.office ? s.terms.office.replace(/ office$/i, '').replace(/\w\S*/g, function (w) { return w[0] + w.slice(1).toLowerCase(); }) : s.agent;
        var h = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(s.agent + ' ' + s.month + ' Commission Statement') + '</title><style>' +
            'body{font-family:Helvetica,Arial,sans-serif;font-size:11px;color:#111;margin:28px;}table{border-collapse:collapse;width:100%;}td,th{padding:4px 6px;border-bottom:1px solid #ddd;text-align:left;}th{background:#0d1f3c;color:#fff;font-size:10px;}' +
            '.r{text-align:right;}.b td{font-weight:700;border-top:1.5px solid #111;}.hd td{border:none;vertical-align:top;}.o{font-size:11px;font-weight:700;color:#555;letter-spacing:1px;}.t{font-size:17px;font-weight:800;margin:2px 0;}' +
            'h2{font-size:11px;letter-spacing:.8px;color:#0d1f3c;margin:16px 0 5px;}.n{width:55%;}.pb{page-break-before:always;}.neg{color:#b91c1c;}@media print{body{margin:10mm;}}</style></head><body>';
        h += head('MONTHLY COMMISSION STATEMENT') + '<h2>COMMISSION SUMMARY BY CARRIER</h2><table><tr><th>Carrier</th><th class="r">New Business</th><th class="r">Renewals &amp; Adj.</th><th class="r">Total</th></tr>' +
            s.carriers.map(function (c) { var b = s.by[c]; return '<tr><td>' + esc(c) + '</td><td class="r">' + mm(b.nb) + '</td><td class="r">' + mm(b.ra) + '</td><td class="r">' + mm(b.nb + b.ra) + '</td></tr>'; }).join('') +
            '<tr class="b"><td>Total</td><td class="r">' + mm(s.kept.reduce(function (t, r) { return t + (/^new/i.test(r.type) ? r.comm : 0); }, 0)) + '</td><td class="r">' + mm(s.kept.reduce(function (t, r) { return t + (/^new/i.test(r.type) ? 0 : r.comm); }, 0)) + '</td><td class="r">' + mm(s.gross) + '</td></tr></table>';
        if (s.terms.royaltyPct) h += '<h2>ROYALTY &amp; AMOUNT PAID TO ' + esc(paidTo.toUpperCase()) + '</h2><table class="n">' + row('Gross Commissions', s.gross) + row('Royalty (' + s.terms.royaltyPct + '%)', s.royalty) + tot('Paid to ' + esc(paidTo), s.paid) + '</table>';
        if (s.expenses.length || s.cash.length) h += '<h2>OPERATING EXPENSES</h2><table class="n">' + s.expenses.map(function (e) { return row(esc(e.label), e.amount); }).join('') + (s.cash.length ? row('Cash Payments Owed', -s.cashTotal) : '') + tot('Total Expenses', s.expTotal - s.cashTotal) + '</table>';
        if (s.cash.length) h += '<h2>CASH PAYMENTS OWED — DETAIL</h2><table><tr><th>Client</th><th>Policy #</th><th>Carrier</th><th>Description</th><th>Swept</th><th class="r">Amount</th></tr>' +
            s.cash.map(function (c) { return '<tr><td>' + esc(c.client) + '</td><td>' + esc(c.policy) + '</td><td>' + esc(c.carrier) + '</td><td>' + esc(c.description) + '</td><td>' + esc(c.swept) + '</td><td class="r">' + mm(c.amount) + '</td></tr>'; }).join('') + '<tr class="b"><td colspan="5">Total</td><td class="r">' + mm(s.cashTotal) + '</td></tr></table>';
        h += '<h2>NET</h2><table class="n">' + tot('Net to ' + esc(paidTo), s.net) + '</table>';
        h += '<div class="pb"></div>' + head('DETAILED COMMISSION STATEMENT');
        s.carriers.forEach(function (c) {
            var b = s.by[c];
            h += '<h2>' + esc(c.toUpperCase()) + '</h2><table><tr><th>Insured Name</th><th>Policy #</th><th>Type</th><th class="r">Commission</th></tr>' +
                b.rows.map(function (r) { return '<tr><td>' + esc(r.client) + '</td><td>' + esc(r.policy) + '</td><td>' + esc(r.type) + '</td><td class="r' + (r.comm < 0 ? ' neg' : '') + '">' + mm(r.comm) + '</td></tr>'; }).join('') +
                '<tr class="b"><td colspan="3">' + esc(c) + ' total (' + b.rows.length + ' lines)</td><td class="r">' + mm(b.nb + b.ra) + '</td></tr></table>';
        });
        if (s.fees.length) h += '<h2>MVRS / UW REPORTS CHARGED BY THE CARRIER</h2><table><tr><th>Insured Name</th><th>Policy #</th><th>Carrier</th><th class="r">Amount</th></tr>' + s.fees.map(function (r) { return '<tr><td>' + esc(r.client) + '</td><td>' + esc(r.policy) + '</td><td>' + esc(r.carrier) + '</td><td class="r neg">' + mm(r.comm) + '</td></tr>'; }).join('') + '</table>';
        return h + '</body></html>';
    }
    var logoData = null;   // the logo travels inside the page, so the print window never waits on a download
    function loadLogo() {
        if (logoData !== null) return Promise.resolve(logoData);
        return fetch('uib-logo.png').then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (b) {
            return new Promise(function (ok) { var f = new FileReader(); f.onload = function () { ok(logoData = String(f.result)); }; f.onerror = function () { ok(logoData = ''); }; f.readAsDataURL(b); });
        }).catch(function () { return (logoData = ''); });
    }
    function print(n) {
        var s = recalc(n); if (!s) return;
        var w = window.open('', '_blank'); if (!w) { alert('Allow pop-ups for this site to print the statement.'); return; }
        loadLogo().then(function () {
            w.document.write(printHtml(s)); w.document.close();
            setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 400);
        });
    }

    window.UIBCommStmt = { handle: handle, recalc: recalc, print: print, saveCard: saveCard, all: function (month, a) { if (a) api = a; return showAll(month); }, rematch: rematch,
        open: function (n, i) { var a = alls[n]; if (a && a.list[i]) showStatement(a.list[i].agent, a.month); }, _all: buildAll, _payFor: payFor, _compute: compute, _html: printHtml, _month: parseMonth, _agent: parseAgent };
})();
