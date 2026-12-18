// ============================================================
//  MAX AI ANALYST (chat box on the Commission Statements page)
//  ------------------------------------------------------------
//  One chat box, under the agent/month layout.
//   • Drop carrier commission statements (PDF) on it: each one is
//     read line by line (Sonnet 5.5), checked against the total
//     printed on the statement, and every credit or debit is given
//     to the original agent from the UIB-AMS (uib-comm-match.js).
//   • Ask about the whole Commission Statements section. It sees:
//     - every calculated statement line, every month, with who it is
//       credited to;
//     - whose Binder Book client each line is (matched here by policy
//       number, else by client name), so it can find an agent's clients
//       that are unassigned or credited to someone else;
//     - each agent's pay as the Agent Commissions dashboard works it out
//       (HR profile rules, or the Agency Profile rules), rule by rule;
//     - which statement files are uploaded for each month, and which
//       months have files but no calculated lines yet.
//   • It can propose crediting statement lines to an agent. Nothing
//     changes until an administrator reviews the lines and applies them.
//
//  Cost-efficient design for questions:
//   • All the math (totals, months, carriers, matching, pay) is done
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

        var payouts = buildPayouts(months), rules = null;
        if (typeof _acCommissionRules === 'function') {
            var c = _acCommissionRules(), own = {};
            Object.keys(c.agents || {}).forEach(function (a) { if (c.agents[a] && c.agents[a].agentPct !== undefined && c.agents[a].agentPct !== '') own[a] = +c.agents[a].agentPct; });
            rules = { agencyDefaultAgentPct: typeof _acDefaultAgentPct === 'function' ? _acDefaultAgentPct(c) : null, ownRules: own };
        }

        return {
            generated: new Date().toISOString().slice(0, 10), months: months, agency: tidy(agency), agents: agents,
            payouts: payouts, rules: rules, documents: null,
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

    // ── Agent pay: the Agent Commissions dashboard's own figures ──
    // app.js works out each agent's pay from the commission rules on their HR
    // profile (or, with none, the Agency Profile rules) and the dashboard on
    // this screen shows it; the analyst reads the same rows, so the two agree.
    var SOURCE = { hr: 'HR profile', own: 'Agency Profile own rule (no HR rules)', 'default': 'Agency Profile default (no HR rules)' };
    function buildPayouts(months) {
        var out = {};
        if (typeof _acBuildRows !== 'function') return out;
        months.forEach(function (m) {
            out[m] = _acBuildRows(m).filter(function (r) { return r.txns.length || r.production.length || r.agentComm; }).map(function (r) {
                if (!r.source) return { agent: 'Unassigned', earned: r2(r.earned), agentCommission: 0 };
                var p = { agent: r.name, policiesWritten: r.production.length, earned: r2(r.earned), ruleSource: SOURCE[r.source] };
                if (r.source !== 'hr') p.agentPct = r.rule.pct;
                p.breakdown = r.parts.map(function (x) { return { rule: x.rule, count: x.count, calc: x.calc, amount: r2(x.amount) }; });
                if (r.chargesTotal) p.monthlyCharges = r2(r.chargesTotal);
                p.agentCommission = r2(r.agentComm);
                return p;
            });
        });
        return out;
    }
    // The same figures keyed by agent, for "Calculate <Month> commissions for
    // all agents" and an agent's commission (uib-comm-stmt.js): byMonth[m] =
    // { rule, lines: [{rule, count, calc, amount}], total }.
    function payByAgent(months) {
        var out = {}, payouts = buildPayouts(months || []);
        Object.keys(payouts).forEach(function (m) {
            payouts[m].forEach(function (p) {
                if (p.agent === 'Unassigned') return;
                var a = out[p.agent] || (out[p.agent] = { byMonth: {}, total: 0 });
                a.byMonth[m] = { rule: p.ruleSource === SOURCE.hr ? 'HR pay rules' : p.ruleSource, lines: p.breakdown, total: p.agentCommission };
                a.total = r2(a.total + p.agentCommission);
            });
        });
        return out;
    }
    // The HR rules are loaded by app.js on sign-in and every 10 minutes; load
    // them now only if that has not happened yet.
    function loadHrRules() {
        if (typeof loadHrPayRules !== 'function' || (typeof _hrPayLoaded !== 'undefined' && _hrPayLoaded)) return Promise.resolve(true);
        return Promise.resolve(loadHrPayRules()).catch(function () { return false; });
    }
    function hrAgentCount() {
        return typeof HR_PAY_RULES === 'undefined' ? 0 : Object.keys(HR_PAY_RULES).filter(function (n) { return (HR_PAY_RULES[n].rules || []).length; }).length;
    }

    var PLAYBOOK = [
        'You are Max AI, the commission analyst for Universal Insurance Brokers (UIB), a Florida insurance agency.',
        'You get JSON covering the whole Commission Statements section. Treat it as the source of truth; never invent numbers.',
        'Fields:',
        '- agency / agents: totals of every calculated statement line by agent, month, carrier, line of business and transaction type. commission = agency commission dollars; premium = written premium; avgRatePct = commission ÷ premium × 100. "Unassigned (house)" = lines not credited to any agent.',
        '- lines: EVERY calculated statement line, as rows in lineColumns order. creditedTo = the agent the line currently counts for ("" = unassigned). bookAgent = whose Binder Book client it is; bookMatch = "policy" (the policy number is on that agent\'s Binder Book entry: reliable) or "name" (only the client name and carrier match: possible, needs checking).',
        '- unclaimedByAgent: per agent, unassigned lines that are their Binder Book clients. disputedByAgent: lines credited to someone else that are their Binder Book clients.',
        '- payouts: each agent\'s pay per month, exactly as the Agent Commissions dashboard on this screen pays it. ruleSource "HR profile" = paid on the commission rules on their HR profile (the source of truth for pay); "Agency Profile …" = they have no HR rules for that month, so the Agency Profile Commission Rules apply (agentPct). earned = commission on the agent\'s statement lines. breakdown = one row per rule with its calculation (e.g. "12 × $15.00", "85% of $1,200.00 agency commission", "$500.00 a month") and amount; a "Monthly charge" row (e.g. a licensing fee) has been taken off. agentCommission = what the agent is paid. rules: the Agency Profile default agent % and agents with their own %, used only for agents with no HR rules.',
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
        '- When asked what an agent earned or is owed, use payouts exactly: show the breakdown rows and agentCommission, and state what the agency keeps (agency commission − agent pay). Never invent a rate or recompute pay another way. If an agent is on Agency Profile rules, say they have no commission rules on their HR profile for that month. A % rule with count 0 had no matching statement lines that month.',
        '- You cannot read PDFs or build statements yourself in this answer. If asked to process a month or produce an agent\'s statement, tell the user to type exactly "Run <Month> commissions", "Calculate <Month> commissions for all agents" or "Make <Agent>\'s <Month> statement" — the app does those.',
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

    // The snapshot is (re)built on open and after an apply; the uploaded-file
    // list is read fresh alongside it, and the HR pay rules if they have not
    // loaded yet (payouts are rebuilt once they have).
    function ready() {
        if (!snap) {
            var built = snap = buildSnapshot();
            docsPromise = Promise.all([loadDocuments(), loadHrRules()]).then(function (r) { built.payouts = buildPayouts(built.months); return r[0]; });
        }
        var s = snap;
        return Promise.resolve(docsPromise).then(function (docs) { attachDocuments(s, docs); return s; });
    }

    function ask(q) {
        if (busy || !q) return;
        busy = true;
        snap = null;   // the box stays on the page while statements change under it
        ready().then(function (s) {
            info(s);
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


    // ── 4. Statement reader: PDF → every line, checked against the printed total ──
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

    // ── 5. Chat box (on the Commission Statements page, under the months) ──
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
            (hrAgentCount() ? ' HR pay rules for ' + hrAgentCount() + ' agent(s).' : '');
    }
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var pdfs = [], results = [];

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
            '<div id="commAnInfo" style="font-size:12px;color:#475569;margin-bottom:6px;"></div>' +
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
        say('assistant', 'Hi! Drop this month\'s carrier statements here and I\'ll read them, check the totals and give every line to the original agent from the AMS. ' +
            'Or ask me anything about the saved statements: I can see every statement line, whose Binder Book client each one is, each agent\'s pay and the uploaded statement files. ' +
            'I can find an agent\'s clients that are unassigned and propose crediting them; you review and apply.' +
            '<div style="margin-top:6px;color:#475569;">You can also type: <b>Run November commissions</b> (I read the PDFs already filed under Documents), <b>Calculate November commissions for all agents</b> (everyone, under their own pay rules) or <b>Make Jorge\'s November statement</b> (royalty, expenses, cash owed and net, ready to print).</div>');
    }
    function open() {
        mount(); var b = $('commAnBox'); if (!b) return;
        b.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (!busy) { snap = null; ready().then(info); }   // say what Max reads now
        setTimeout(function () { var i = $('commAnIn'); if (i) i.focus(); }, 300);
    }
    function send() {
        var i = $('commAnIn'), q = (i.value || '').trim(); if (busy) return;
        if (pdfs.length) { i.value = ''; processFiles(q); return; }
        if (!q) return; i.value = '';
        // "Run November commissions" / "Make Jorge's November statement" are done by the app itself.
        if (window.UIBCommStmt && UIBCommStmt.handle(q, { say: say, esc: esc, money: money, runBatch: runBatch, busy: function () { return busy; } })) return;
        ask(q);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
    window.UIBCommAI = {
        open: open, mount: mount,
        // Keep the one chat box (and its conversation) right under the month tiles as the layout is redrawn.
        park: function () { var b = $('commAnBox'), h = $('commAnHost'); if (b && h && b.parentNode !== h) h.appendChild(b); },
        place: function () { mount(); var b = $('commAnBox'), sl = $('commAnSlot'); if (b && sl) sl.appendChild(b); },
        close: function () {},
        reset: function () { history = []; snap = null; pendingNote = ''; proposals = {}; pdfs = []; results = []; showFiles(); var m = $('commAnMsgs'); if (m) { m.innerHTML = ''; hello(); } },
        quick: function (i) { ask(QUICK[i][1]); },
        send: send, save: function (i) { save(i); }, saveAll: saveAll,
        removeFile: function (i) { pdfs.splice(i, 1); showFiles(); },
        apply: apply,
        toggleAll: function (cid, on) { var c = $(cid); if (c) Array.prototype.forEach.call(c.querySelectorAll('td input[type=checkbox]'), function (b) { if (!b.disabled) b.checked = on; }); },
        snapshot: buildSnapshot, _loadRules: loadHrRules, _pay: payByAgent,
        _read: readStatement, _parse: parseReply, _reconcile: reconcile
    };
})();
