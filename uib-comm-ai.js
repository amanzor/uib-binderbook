// ============================================================
//  MAX AI · COMMISSION ANALYST (Commission Statements page)
//  ------------------------------------------------------------
//  It sees the whole Commission Statements section:
//   • every calculated statement line, every month, with who it is
//     credited to;
//   • whose Binder Book client each line is (matched here by policy
//     number, else by client name), so it can find an agent's clients
//     that are unassigned or credited to someone else;
//   • the Agent Commissions payouts and the commission rules;
//   • which statement files are uploaded for each month (Documents and
//     each agent's own month), and which months have files but no
//     calculated lines yet.
//  It can propose crediting statement lines to an agent. Nothing changes
//  until an administrator reviews the lines and applies them.
//
//  Cost-efficient design:
//   • All the math (totals, months, carriers, matching, payouts) is done
//     here in the browser — the model never adds up raw rows.
//   • Lines go as compact rows to Claude Haiku 5.5 (the lowest-cost
//     model), and the playbook + data are prompt-cached, so follow-up
//     questions cost a fraction of the first one.
//   • Client names and policy numbers are sent, because matching an
//     agent's clients needs them. No SSNs, addresses or other personal
//     data are: statement lines do not carry them.
// ============================================================
(function () {
    'use strict';
    var MODEL = 'claude-haiku-5-5';
    // The most lines sent in one conversation, newest months first, so a
    // very large book still fits the model's context.
    var MAX_LINES = 4000;
    var history = [], busy = false, snap = null, docsPromise = null, pendingNote = '';
    var lineRefs = {}, proposals = {}, proposalSeq = 0;
    function $(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function r2(n) { return Math.round((+n || 0) * 100) / 100; }
    function money(n) { n = r2(n); return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

    // The same agent names the Agent Commissions dashboard uses (a name that
    // differs from a roster name only in case is that agent).
    function agentFix() {
        return typeof _acNameFix === 'function' ? _acNameFix() : function (n) { return String(n || '').trim(); };
    }

    // ── Binder Book matching (same keys as commissions/*/match_book.py) ──
    function normPol(p) {
        p = String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        var m = /^([A-Z]*)(\d*)$/.exec(p);
        return m && m[2] ? m[1] + m[2].replace(/^0+/, '') : p;
    }
    // National General adds a term after a space, GEICO a number after a
    // dash, and long numbers are sometimes cut to their first ten digits.
    function polKeys(p) {
        p = String(p || '').trim();
        var out = [normPol(p), normPol(p.split(/\s+/)[0]), normPol(p.split('-')[0])];
        var d = p.replace(/\D/g, '');
        if (d.length > 10) out.push(d.slice(0, 10));
        return out.filter(function (k, i) { return k && out.indexOf(k) === i; });
    }
    var STOP = { DE: 1, LA: 1, DEL: 1, JR: 1, SR: 1, II: 1, III: 1, MR: 1, MRS: 1, LLC: 1, INC: 1, THE: 1, AND: 1, CORP: 1, CO: 1, MD: 1, PA: 1 };
    function nameToks(s) {
        return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ')
            .split(/\s+/).filter(function (t) { return t.length > 2 && !STOP[t]; });
    }
    function sameCarrier(a, b) {
        a = String(a || '').toLowerCase(); b = String(b || '').toLowerCase();
        if (!a || !b) return true;
        var a1 = a.split(/\s+/)[0], b1 = b.split(/\s+/)[0];
        return a.indexOf(b1) !== -1 || b.indexOf(a1) !== -1;
    }

    function bookIndex(fix) {
        var byPol = {}, rows = [];
        (typeof allData !== 'undefined' && Array.isArray(allData) ? allData : []).forEach(function (e) {
            if (!e || !e.agent) return;
            var r = { agent: fix(e.agent), date: String(e.entryDate || ''), company: e.company || '', toks: nameToks(e.customerName) };
            rows.push(r);
            polKeys(e.policyNumber).concat(polKeys(e.binderNumber)).forEach(function (k) { (byPol[k] = byPol[k] || []).push(r); });
        });
        return { byPol: byPol, rows: rows };
    }

    // Whose Binder Book client a statement line is: by policy number first
    // (the latest entry wins when a policy changed hands), else by client
    // name with the carrier agreeing, and only when that name points at one
    // agent.
    function bookAgentOf(e, idx) {
        var hits = [];
        polKeys(e.policyNumber).forEach(function (k) { (idx.byPol[k] || []).forEach(function (r) { hits.push(r); }); });
        if (hits.length) {
            hits.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
            return { agent: hits[0].agent, how: 'policy' };
        }
        var t = nameToks(e.clientName || e.customerName);
        if (!t.length) return null;
        var agents = {};
        idx.rows.forEach(function (r) {
            if (!sameCarrier(e.carrier, r.company)) return;
            if (t.every(function (x) { return r.toks.indexOf(x) !== -1; })) agents[r.agent] = 1;
        });
        var names = Object.keys(agents);
        return names.length === 1 ? { agent: names[0], how: 'name' } : null;
    }

    // ── 1. Build the data from the statements already loaded ──
    function buildSnapshot() {
        if (typeof commissionStatements === 'undefined' || typeof csGetCombined !== 'function') return null;
        var fix = agentFix(), idx = bookIndex(fix);
        var months = Array.from(new Set(Object.keys(commissionStatements).map(csMonthOf)));
        months.sort(function (a, b) { return new Date('1 ' + a) - new Date('1 ' + b); });
        var agents = {}, agency = { commission: 0, premium: 0, policies: 0, byMonth: {}, byCarrier: {}, byLine: {} };
        var lines = [], unclaimed = {}, disputed = {}, omitted = [];
        lineRefs = {};
        var n = 0;

        // Lines in the newest months are kept first if there are too many.
        months.slice().reverse().forEach(function (m) {
            if (lines.length >= MAX_LINES) { omitted.push(m); return; }
            csKeysForMonth(m).forEach(function (key) {
                (commissionStatements[key].entries || []).forEach(function (e, i) {
                    if (lines.length >= MAX_LINES) { if (omitted.indexOf(m + ' (in part)') === -1) omitted.push(m + ' (in part)'); return; }
                    var c = r2(e.commission), credited = fix(e.agentMatch || '');
                    var book = bookAgentOf(e, idx);
                    var id = 'L' + (++n);
                    lineRefs[id] = { key: key, idx: i, month: m, policy: String(e.policyNumber || ''), commission: c,
                                     client: e.clientName || e.customerName || '', carrier: e.carrier || '', transaction: e.transaction || '', credited: credited };
                    lines.push([id, m, e.clientName || e.customerName || '', e.policyNumber || '', e.carrier || '', e.transaction || '',
                                c, r2(+e.premium || +e.writtenPremium || +e.basePremium || 0), credited, book ? book.agent : '', book ? book.how : '']);
                    if (book && book.agent !== credited) {
                        var bucket = credited ? disputed : unclaimed;
                        var b = bucket[book.agent] || (bucket[book.agent] = { lines: 0, commission: 0, byPolicyNumber: 0, byNameOnly: 0 });
                        b.lines++; b.commission = r2(b.commission + c); b[book.how === 'policy' ? 'byPolicyNumber' : 'byNameOnly']++;
                    }
                });
            });
        });

        months.forEach(function (m) {
            var st = csGetCombined(m); if (!st) return;
            (st.entries || []).forEach(function (e) {
                var c = +e.commission || 0, p = +e.premium || +e.writtenPremium || +e.basePremium || 0;
                var who = fix(e.agentMatch || '') || 'Unassigned (house)';
                var a = agents[who] || (agents[who] = { commission: 0, premium: 0, policies: 0, byMonth: {}, byCarrier: {}, byLine: {}, byTransaction: {} });
                [a, agency].forEach(function (t) {
                    t.commission += c; t.premium += p; t.policies++;
                    var bm = t.byMonth[m] || (t.byMonth[m] = { commission: 0, premium: 0, policies: 0 }); bm.commission += c; bm.premium += p; bm.policies++;
                    var k = e.carrier || 'Unknown'; t.byCarrier[k] = (t.byCarrier[k] || 0) + c;
                    var l = e.lob || 'Other'; t.byLine[l] = (t.byLine[l] || 0) + c;
                });
                var tx = e.transaction || 'Other'; a.byTransaction[tx] = (a.byTransaction[tx] || 0) + 1;
            });
        });
        function tidy(t) {
            t.commission = r2(t.commission); t.premium = r2(t.premium);
            t.avgRatePct = t.premium ? r2(t.commission / t.premium * 100) : null;
            Object.keys(t.byMonth).forEach(function (m) { var x = t.byMonth[m]; x.commission = r2(x.commission); x.premium = r2(x.premium); });
            ['byCarrier', 'byLine'].forEach(function (k) { Object.keys(t[k]).forEach(function (nm) { t[k][nm] = r2(t[k][nm]); }); });
            return t;
        }
        Object.keys(agents).forEach(function (k) { tidy(agents[k]); });

        // The Agent Commissions dashboard's own figures, month by month.
        var payouts = {}, rules = null;
        if (typeof _acBuildRows === 'function') {
            months.forEach(function (m) {
                payouts[m] = _acBuildRows(m).filter(function (r) { return r.txns.length || r.production.length; }).map(function (r) {
                    if (!r.rule) return { agent: 'Unassigned', earned: r2(r.earned), agentCommission: 0 };
                    var p = { agent: r.name, policiesWritten: r.production.length, earned: r2(r.earned) };
                    if (r.flat) { p.rule = 'flat fees'; p.flatFees = r2(r.beforeCharges); }
                    else { p.rule = r.rule.own ? 'own' : 'agency default'; p.agentPct = r.rule.pct; }
                    if (r.chargesTotal) p.monthlyCharges = r2(r.chargesTotal);
                    p.agentCommission = r2(r.agentComm);
                    return p;
                });
            });
        }
        if (typeof _acCommissionRules === 'function') {
            var c = _acCommissionRules(), own = {};
            Object.keys(c.agents || {}).forEach(function (a) { if (c.agents[a] && c.agents[a].agentPct !== undefined && c.agents[a].agentPct !== '') own[a] = +c.agents[a].agentPct; });
            rules = { agencyDefaultAgentPct: typeof _acDefaultAgentPct === 'function' ? _acDefaultAgentPct(c) : null, ownRules: own };
        }

        return {
            generated: new Date().toISOString().slice(0, 10), months: months, agency: tidy(agency), agents: agents,
            payouts: payouts, rules: rules, agentPay: computePay(months), documents: null,
            unclaimedByAgent: unclaimed, disputedByAgent: disputed,
            lineColumns: ['id', 'month', 'client', 'policy', 'carrier', 'transaction', 'commission', 'premium', 'creditedTo', 'bookAgent', 'bookMatch'],
            lines: lines,
            omittedMonths: omitted
        };
    }

    // Which statement files are uploaded, per month: the Documents page
    // (MonthlyDocs_<year>_<Month>) and each agent's month (AgentStmt_<agent>_<year>_<Month>).
    function loadDocuments() {
        if (typeof SUPABASE_URL === 'undefined' || typeof _SB_HEADERS === 'undefined') return Promise.resolve(null);
        var url = SUPABASE_URL + '/rest/v1/documents?select=client_key,file_name&or=(client_key.like.MonthlyDocs_*,client_key.like.AgentStmt_*)';
        return fetch(url, { headers: _SB_HEADERS }).then(function (r) { return r.ok ? r.json() : null; }).then(function (rows) {
            if (!Array.isArray(rows)) return null;
            var out = {};
            rows.forEach(function (r) {
                var parts = String(r.client_key || '').split('_');
                if (parts.length < 3) return;
                var month = parts[parts.length - 1] + ' ' + parts[parts.length - 2];
                var d = out[month] || (out[month] = { documentsPage: [], agentFiles: {} });
                if (parts[0] === 'MonthlyDocs') d.documentsPage.push(r.file_name);
                else {
                    var agent = parts.slice(1, -2).join('_') || 'Unknown';
                    (d.agentFiles[agent] = d.agentFiles[agent] || []).push(r.file_name);
                }
            });
            return out;
        }).catch(function () { return null; });
    }

    function attachDocuments(s, docs) {
        if (!s || !docs) return;
        Object.keys(docs).forEach(function (m) { docs[m].calculated = s.months.indexOf(m) !== -1; });
        s.documents = docs;
    }

    // ── HR commission rules = source of truth for agent pay ──
    // Read only the rule fields from HR (admins only; never SSNs or anything else).
    var hrRules = null;
    function loadHrRules() {
        var A = window.UIBAuth || {};
        return Promise.resolve(A.ensureFresh ? A.ensureFresh() : null).then(function () {
            return fetch(A.SUPABASE_URL + '/rest/v1/hr_store?select=agent:value->>agentName,first:value->>firstName,last:value->>lastName,from:value->>commissionFrom,payType:value->>payType,rules:value->commissionRules&key=like.emp:*',
                { headers: { apikey: A.SUPABASE_ANON, Authorization: 'Bearer ' + ((A.token && A.token()) || A.SUPABASE_ANON) } });
        }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
            hrRules = {};
            (rows || []).forEach(function (x) { var n = x.agent || ((x.first || '') + ' ' + (x.last || '')).trim(); if (n && Array.isArray(x.rules) && x.rules.length) hrRules[n] = { payType: x.payType, from: x.from || '', rules: x.rules }; });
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
                // Same start month and monthly charges as the app's own pay (My Commissions, Agent Commissions).
                var mk = typeof _monthLabelKey === 'function' ? _monthLabelKey(m) : '';
                if (hrRules[agent].from && mk && mk < hrRules[agent].from) return;
                var st = csGetCombined(m), rows = st ? (st.entries || []).filter(function (e) { return e.agentMatch === agent; }) : [];
                var counts = countsFor(agent, m, rows), lines = [], tot = 0;
                rules.forEach(function (r) {
                    var v = +r.value || 0, tx = r.tx || 'All';
                    // A more specific rule (a named line) takes its rows away from an "All lines" rule.
                    var specific = rules.filter(function (o) { return o !== r && (o.tx === tx || o.tx === 'All') && o.line && o.line !== 'All lines'; });
                    var match = rows.filter(function (e) { return (tx === 'All' || txKind(e.transaction) === tx) && lineHit(r, e.lob) && !((r.line || 'All lines') === 'All lines' && specific.some(function (o) { return lineHit(o, e.lob); })); });
                    var amt = 0, n = 0, base = '';
                    if (r.type === 'Flat $ per month' || tx === 'Licensing fee') {
                        n = 1; amt = v; base = '$' + v + ' per month';
                    } else if (r.type === 'Flat $ per policy') {
                        n = (r.line && r.line !== 'All lines') ? match.length : Math.max(0, (counts[tx] != null ? counts[tx] : match.length) - rows.filter(function (e) { return txKind(e.transaction) === tx && specific.some(function (o) { return lineHit(o, e.lob); }); }).length);
                        amt = n * v; base = n + ' × $' + v;
                    } else {
                        var sum = match.reduce(function (a, e) { return a + (r.type === '% of premium' ? (+e.writtenPremium || +e.basePremium || 0) : (+e.commission || 0)); }, 0);
                        n = match.length; amt = sum * v / 100; base = v + '% of $' + r2(sum) + (r.type === '% of premium' ? ' premium' : ' agency commission') + (n ? '' : ' (no matching statement rows)');
                    }
                    amt = r2(amt); tot += amt;
                    lines.push({ rule: tx + ' · ' + (r.line || 'All lines') + ' · ' + r.type + ' ' + v, count: n, calc: base, amount: amt });
                });
                if (typeof _monthlyChargesFor === 'function') (_monthlyChargesFor(agent, m) || []).forEach(function (c) {
                    var a = r2(+c.amount || 0); if (!a) return;
                    tot -= a; lines.push({ rule: 'Monthly charge · ' + c.label, count: 1, calc: '−$' + a, amount: -a });
                });
                if (tot || rows.length || Object.keys(counts).length) { pay.byMonth[m] = { lines: lines, total: r2(tot) }; pay.total += tot; }
            });
            pay.total = r2(pay.total); out[agent] = pay;
        });
        return out;
    }

    var PLAYBOOK = [
        'You are Max AI, the commission analyst for Universal Insurance Brokers (UIB), a Florida insurance agency.',
        'You get JSON covering the whole Commission Statements section. Treat it as the source of truth; never invent numbers.',
        'Fields:',
        '- agency / agents: totals of every calculated statement line by agent, month, carrier, line of business and transaction type. commission = agency commission dollars; premium = written premium; avgRatePct = commission ÷ premium × 100. "Unassigned (house)" = lines not credited to any agent.',
        '- lines: EVERY calculated statement line, as rows in lineColumns order. creditedTo = the agent the line currently counts for ("" = unassigned). bookAgent = whose Binder Book client it is; bookMatch = "policy" (the policy number is on that agent\'s Binder Book entry: reliable) or "name" (only the client name and carrier match: possible, needs checking).',
        '- unclaimedByAgent: per agent, unassigned lines that are their Binder Book clients. disputedByAgent: lines credited to someone else that are their Binder Book clients.',
        '- payouts: the Agent Commissions dashboard on this screen, per month — earned (commission on the agent\'s lines), agentPct (from the Agency Profile Commission Rules, the same ones the AMS uses), agentCommission (what the dashboard pays the agent). An agent with rule "flat fees" is paid flatFees that month from the flat $ rules on their HR profile, not a %; monthlyCharges (e.g. a licensing fee) has already been taken off agentCommission. rules: the agency default agent % and agents with their own %. Quote these numbers; do not recompute them another way.',
        '- If payouts and agentPay give an agent different pay for a month (e.g. a % rule on the HR profile but a different % in the Agency Profile), show both figures and say the HR profile and the Agency Profile rules disagree; do not silently pick one.',
        '- documents: per month, statement files uploaded on the Documents page (documentsPage) and on each agent\'s month (agentFiles); calculated = whether that month has calculated lines. Files are read into lines with the ✨ AI button on the month. If a month has files but calculated is false, say its lines are not calculated yet and to use ✨ AI on that month. documents is null if the file list could not be loaded.',
        '- omittedMonths: months left out of lines because there were too many; say so if a question needs them.',
        'Crediting lines to an agent ("add these commissions to her statement"):',
        '- You cannot change anything yourself. Propose it, and an administrator reviews each line and applies it.',
        '- Propose with a fenced block, one per agent, listing line ids from lines:',
        '```assign',
        '{"agent":"Exact Agent Name","lines":["L12","L57"],"reason":"one short sentence"}',
        '```',
        '- Propose bookMatch "policy" lines by default. Include "name" lines only when the person asks, and say they are possible matches.',
        '- Before the block, say how many lines, the total commission, and by month. Never say the change is done: the person applies it.',
        'How to answer:',
        '- Lead with the direct answer in one or two sentences, then a short markdown table when comparing agents, months or carriers.',
        '- Show money as $1,234.56. Rank from highest to lowest. Give month-over-month change in $ and %.',
        '- Flag useful things: months with zero activity, sudden drops, low commission rates, carriers concentrated in one agent, a large unassigned amount, agents\' clients that are unassigned or credited to someone else.',
        '- If the data does not contain what is asked (e.g. a month that was not uploaded), say so and say which upload would answer it.',
        '- For a "full report", include: agency totals, ranking of agents, month-by-month trend, top carriers, top lines, and 3 recommended actions.',
        '- "agentPay" is each agent\'s pay already calculated from the commission rules on their HR profile (the source of truth). Each month lists every rule with its calculation (e.g. "12 × $15", "85% of $1,200 agency commission", "$500 per month") and amount; a "Monthly charge" line (e.g. a licensing fee) has been taken off the total. Months before the HR profile\'s "Rules apply from" month are left out. When asked what an agent earned or is owed, use agentPay exactly, show those lines, and state what the agency keeps (agency commission − agent pay). Never invent a rate. If a % rule shows "no matching statement rows", say that statement data is needed for it.',
        '- Be concise. No preamble.'
    ].join('\n');

    function systemPrompt() {
        return [
            { type: 'text', text: PLAYBOOK },
            { type: 'text', text: 'COMMISSION STATEMENTS SECTION (JSON):\n' + JSON.stringify(snap), cache_control: { type: 'ephemeral' } }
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

    // ── 3. Proposals: review the lines, then apply ──
    function knownAgent(name) {
        var fix = agentFix(), n = fix(name);
        var roster = typeof _acRosterNames === 'function' ? _acRosterNames() : [];
        return roster.indexOf(n) !== -1 || Object.keys(lineRefs).some(function (id) { return lineRefs[id].credited === n; }) ? n : '';
    }

    function proposalHtml(p) {
        var agent = knownAgent(p.agent);
        var ids = (Array.isArray(p.lines) ? p.lines : []).filter(function (id, i, a) { return lineRefs[id] && a.indexOf(id) === i; });
        var cid = 'commAnProp' + (++proposalSeq);
        // The card keeps the lines it shows: the data is rebuilt after an
        // apply, and an older card must not point at different lines.
        var refs = {};
        ids.forEach(function (id) { refs[id] = lineRefs[id]; });
        proposals[cid] = { agent: agent, refs: refs, done: false };
        var total = ids.reduce(function (s, id) { return s + lineRefs[id].commission; }, 0);
        var head = '<div style="font-weight:800;color:#92400e;">Proposed: credit ' + ids.length + ' line' + (ids.length === 1 ? '' : 's') +
            ' (' + money(total) + ') to ' + esc(agent || p.agent) + '</div>' +
            (p.reason ? '<div style="font-size:12px;color:#78350f;margin:2px 0 6px;">' + esc(p.reason) + '</div>' : '');
        if (!agent) return '<div style="border:1px solid #fca5a5;background:#fef2f2;border-radius:10px;padding:10px;margin-top:8px;">' + head +
            '<div style="font-size:12px;color:#991b1b;">"' + esc(p.agent) + '" is not an agent on the roster, so this cannot be applied.</div></div>';
        if (!ids.length) return '<div style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-top:8px;">' + head + '<div style="font-size:12px;">No matching lines.</div></div>';
        var th = function (t, r) { return '<th style="text-align:' + (r ? 'right' : 'left') + ';padding:4px 6px;border-bottom:2px solid #fcd34d;white-space:nowrap;">' + t + '</th>'; };
        var td = 'padding:4px 6px;border-bottom:1px solid #fde68a;white-space:nowrap;';
        return '<div id="' + cid + '" style="border:1px solid #fcd34d;background:#fffbeb;border-radius:10px;padding:10px;margin-top:8px;">' + head +
            '<div style="overflow:auto;max-height:260px;"><table style="border-collapse:collapse;font-size:12px;width:100%;"><tr>' +
            th('<input type="checkbox" checked onclick="UIBCommAI.toggleAll(\'' + cid + '\', this.checked)" title="All">') + th('Month') + th('Client') + th('Policy #') + th('Carrier') + th('Transaction') + th('Commission', 1) + th('Now credited to') + '</tr>' +
            ids.map(function (id) {
                var l = lineRefs[id];
                return '<tr><td style="' + td + '"><input type="checkbox" value="' + id + '" checked></td><td style="' + td + '">' + esc(l.month) + '</td><td style="' + td + '">' + esc(l.client) +
                    '</td><td style="' + td + 'font-family:monospace;">' + esc(l.policy) + '</td><td style="' + td + '">' + esc(l.carrier) + '</td><td style="' + td + '">' + esc(l.transaction) +
                    '</td><td style="' + td + 'text-align:right;">' + money(l.commission) + '</td><td style="' + td + '">' + esc(l.credited || 'Unassigned') + '</td></tr>';
            }).join('') + '</table></div>' +
            '<div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap;">' +
            '<button style="background:#92400e;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer;" onclick="UIBCommAI.apply(\'' + cid + '\')">Credit checked lines to ' + esc(agent) + '</button>' +
            '<span class="commAnPropStatus" style="font-size:12px;color:#78350f;">Nothing changes until you apply.</span></div></div>';
    }

    // The answer's text, with each ```assign block turned into a review card.
    function renderAnswer(text) {
        var parts = [], last = 0, re = /```assign\s*([\s\S]*?)```/g, m;
        while ((m = re.exec(text))) {
            parts.push(md(text.slice(last, m.index)));
            var p = null;
            try { p = JSON.parse(m[1]); } catch (e) {}
            parts.push(p && p.agent ? proposalHtml(p) : '<div style="font-size:12px;color:#991b1b;">(A proposal could not be read.)</div>');
            last = re.lastIndex;
        }
        parts.push(md(text.slice(last)));
        return parts.join('');
    }

    function apply(cid) {
        var p = proposals[cid], card = $(cid);
        if (!p || p.done || !card) return;
        var status = card.querySelector('.commAnPropStatus');
        if (typeof isAgentAdmin === 'function' && !isAgentAdmin()) { status.textContent = 'Only an administrator can change who a statement line is credited to.'; return; }
        var ids = Array.prototype.map.call(card.querySelectorAll('td input[type=checkbox]:checked'), function (b) { return b.value; });
        if (!ids.length) { status.textContent = 'Tick at least one line.'; return; }
        var total = ids.reduce(function (s, id) { return s + p.refs[id].commission; }, 0);
        if (!confirm('Credit ' + ids.length + ' statement line' + (ids.length === 1 ? '' : 's') + ' (' + money(total) + ') to ' + p.agent + '?\n\n' +
                     'They will count for ' + p.agent + ' on the Commission Statements screen and in Agent Commissions.')) return;
        var stamp = 'Max AI proposal, applied by ' + ((typeof currentUser !== 'undefined' && currentUser) || 'an administrator') + ' on ' + new Date().toISOString().slice(0, 10);
        var done = 0, changed = 0;
        ids.forEach(function (id) {
            var ref = p.refs[id], st = commissionStatements[ref.key], e = st && st.entries && st.entries[ref.idx];
            // The statement could have been re-imported since: only touch the
            // line if it is still the one that was shown.
            if (!e || String(e.policyNumber || '') !== ref.policy || r2(e.commission) !== ref.commission) { changed++; return; }
            e.agentMatch = p.agent;
            e.agentMatchSource = stamp;
            done++;
        });
        if (done) {
            saveCommissionStatements();
            if ($('commissionStatementsSection') && $('commissionStatementsSection').classList.contains('active') && typeof loadCommissionStatementsList === 'function') loadCommissionStatementsList();
        }
        p.done = true;
        Array.prototype.forEach.call(card.querySelectorAll('input, button'), function (el) { el.disabled = true; });
        status.textContent = '✅ ' + done + ' line' + (done === 1 ? '' : 's') + ' credited to ' + p.agent + '.' +
            (changed ? ' ' + changed + ' skipped: the statement changed since; ask again.' : '');
        // The data changed under the conversation: rebuild it for the next
        // question, and tell the model what was applied.
        snap = null;
        if (done) pendingNote = '[The administrator applied a proposal: ' + done + ' line(s) are now credited to ' + p.agent + '. The data below reflects it.]';
    }

    function say(role, html) {
        var box = $('commAnMsgs'); if (!box) return;
        var d = document.createElement('div');
        d.style.cssText = role === 'user'
            ? 'align-self:flex-end;background:#0f172a;color:#fff;padding:8px 12px;border-radius:12px 12px 2px 12px;max-width:85%;white-space:pre-wrap;'
            : 'align-self:flex-start;background:#fff;border:1px solid #e2e8f0;padding:10px 12px;border-radius:12px 12px 12px 2px;max-width:100%;line-height:1.45;';
        d.innerHTML = html; box.appendChild(d); box.scrollTop = box.scrollHeight; return d;
    }

    // The snapshot is (re)built on open and after an apply; the HR pay rules and
    // the uploaded-file list are read fresh alongside it.
    function ready() {
        if (!snap) {
            var built = snap = buildSnapshot();
            docsPromise = Promise.all([loadDocuments(), loadHrRules()]).then(function (r) { built.agentPay = computePay(built.months); return r[0]; });
        }
        var s = snap;
        return Promise.resolve(docsPromise).then(function (docs) { attachDocuments(s, docs); return s; });
    }

    function ask(q) {
        if (busy || !q) return;
        busy = true;
        ready().then(function (s) {
            if (!s || !s.months.length) { say('assistant', 'No commission statements are loaded yet. Upload a statement first, then ask me again.'); busy = false; return; }
            say('user', esc(q)); var wait = say('assistant', '<i>Max is reading ' + s.lines.length + ' statement lines from ' + s.months.length + ' month(s)…</i>');
            history.push({ role: 'user', content: pendingNote ? pendingNote + '\n\n' + q : q });
            pendingNote = '';
            // The last few turns, starting with a question: the API refuses a
            // conversation that opens with one of Max's own answers.
            var msgs = history.slice(-9);
            if (msgs[0].role !== 'user') msgs = msgs.slice(1);
            var A = window.UIBAuth || {};
            return Promise.resolve(A.ensureFresh ? A.ensureFresh() : null).then(function () {
                return fetch((A.SUPABASE_URL || SUPABASE_URL) + '/functions/v1/claude', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', apikey: A.SUPABASE_ANON, Authorization: 'Bearer ' + ((A.token && A.token()) || A.SUPABASE_ANON) },
                    body: JSON.stringify({ model: MODEL, max_tokens: 4000, system: systemPrompt(), messages: msgs })
                });
            }).then(function (r) { return r.json(); }).then(function (d) {
                if (d.error) throw new Error(d.error.message || JSON.stringify(d.error));
                var text = (d.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('\n').trim() || '(no answer)';
                history.push({ role: 'assistant', content: text });
                wait.innerHTML = renderAnswer(text);
            }).catch(function (e) {
                history.pop(); wait.innerHTML = '⚠️ ' + esc(e.message || e);
            }).then(function () { busy = false; });
        }).catch(function (e) {
            busy = false; say('assistant', '⚠️ Could not read the statements: ' + esc(e.message || e));
        });
    }

    // ── 4. Panel ──
    var QUICK = [
        ['📈 Full report', 'Give me a full commission report for the agency.'],
        ['🏆 Rank agents', 'Rank all agents by commission and premium, with their average commission rate.'],
        ['📅 Month vs month', 'Compare each month to the month before, for the agency and for each agent.'],
        ['🏢 By carrier', 'Which carriers pay us the most, and which agent writes the most with each?'],
        ['🔎 Agents\' missing clients', 'For each agent, find statement lines that are their Binder Book clients but are unassigned or credited to someone else. Show the totals by agent and month, and propose crediting the policy-number matches.'],
        ['📄 Documents', 'Which months have statement files uploaded, and which of them are not calculated into lines yet?'],
        ['💵 Agent pay', 'What does each agent earn per month under their pay rules, with the count × rate breakdown?'],
        ['⚠️ Red flags', 'What problems or red flags do you see in these commissions?']
    ];
    function info(s) {
        var el = $('commAnInfo'); if (!el) return;
        if (!s || !s.months.length) { el.textContent = 'No statements loaded yet.'; return; }
        var n = Object.keys(s.agents).length;
        var files = s.documents ? Object.keys(s.documents).reduce(function (t, m) {
            var d = s.documents[m]; return t + d.documentsPage.length + Object.keys(d.agentFiles).reduce(function (u, a) { return u + d.agentFiles[a].length; }, 0);
        }, 0) : null;
        el.textContent = 'Reading ' + s.months.length + ' month(s) (' + s.months[0] + ' – ' + s.months[s.months.length - 1] + '), ' +
            s.lines.length + ' statement lines, ' + n + ' agent group(s), ' + money(s.agency.commission) + ' total commission' +
            (files === null ? '.' : ', ' + files + ' uploaded statement file' + (files === 1 ? '' : 's') + '.') +
            (s.omittedMonths.length ? ' Oldest months left out: ' + s.omittedMonths.join(', ') + '.' : '') +
            (s.agentPay && Object.keys(s.agentPay).length ? ' HR pay rules loaded for ' + Object.keys(s.agentPay).length + ' agent(s).' : '');
    }
    function open() {
        snap = null; history = []; pendingNote = ''; proposals = {};
        var p = $('commAnPanel');
        if (!p) {
            p = document.createElement('div'); p.id = 'commAnPanel'; p.className = 'uib-ai-card';
            p.style.cssText = 'position:fixed;right:18px;bottom:18px;width:min(620px,calc(100vw - 24px));height:min(720px,calc(100vh - 36px));z-index:10040;display:flex;flex-direction:column;';
            p.innerHTML =
                '<div style="display:flex;align-items:center;gap:8px;"><strong style="flex:1;">📊 Max AI · Commission Analyst</strong><span style="font-size:11px;opacity:.8;">Haiku 5.5</span>' +
                '<button style="background:#fff;border:none;border-radius:8px;padding:2px 9px;cursor:pointer;font-size:16px;" onclick="UIBCommAI.close()" title="Close">×</button></div>' +
                '<div id="commAnInfo" style="font-size:12px;color:#475569;margin-bottom:6px;"></div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' + QUICK.map(function (q, i) { return '<button style="background:#fff;border:1px solid #cbd5e1;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer;" onclick="UIBCommAI.quick(' + i + ')">' + q[0] + '</button>'; }).join('') + '</div>' +
                '<div id="commAnMsgs" style="flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:13px;"></div>' +
                '<div style="display:flex;gap:8px;margin-top:8px;"><textarea id="commAnIn" rows="2" style="flex:1;padding:8px;font:inherit;font-size:13px;resize:none;" placeholder="Ask anything, e.g. Find Amanda Montano\'s clients on every statement and credit them to her" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();UIBCommAI.send();}"></textarea>' +
                '<button style="background:#0f172a;color:#fff;border:none;border-radius:10px;padding:0 16px;font-weight:700;cursor:pointer;" onclick="UIBCommAI.send()">Ask</button></div>';
            document.body.appendChild(p);
        }
        p.style.display = 'flex'; $('commAnMsgs').innerHTML = '';
        info(null);
        ready().then(info);
        say('assistant', 'Hi! I can see every statement line, whose Binder Book client each one is, the agent payouts and the uploaded statement files. I can find an agent\'s clients that are unassigned and propose crediting them; you review and apply. Pick a quick report above or ask me anything.');
        setTimeout(function () { var i = $('commAnIn'); if (i) i.focus(); }, 50);
    }
    window.UIBCommAI = {
        open: open,
        close: function () { var p = $('commAnPanel'); if (p) p.style.display = 'none'; },
        quick: function (i) { ask(QUICK[i][1]); },
        send: function () { var i = $('commAnIn'); var q = i.value.trim(); i.value = ''; ask(q); },
        apply: apply,
        toggleAll: function (cid, on) { var c = $(cid); if (c) Array.prototype.forEach.call(c.querySelectorAll('td input[type=checkbox]'), function (b) { if (!b.disabled) b.checked = on; }); },
        snapshot: buildSnapshot, _loadRules: loadHrRules, _pay: computePay
    };
})();
