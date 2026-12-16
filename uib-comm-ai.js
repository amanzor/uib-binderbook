// ============================================================
//  MAX AI · COMMISSION ANALYST (Commission Statements page)
//  ------------------------------------------------------------
//  Cost-efficient design:
//   • All the math (totals, months, carriers, lines, rates) is done
//     here in the browser — the model never adds up raw rows.
//   • Only a compact summary goes to Claude Haiku 5.5 (the lowest-cost
//     model), and the playbook + summary are prompt-cached, so
//     follow-up questions cost a fraction of the first one.
//   • No SSNs, client addresses or personal data are sent: client
//     names appear only in each agent's top-5 commission list.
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

    // ── Agent pay from the app's own flat-fee calculator (same numbers as My Commissions) ──
    function computePay(months) {
        var out = {};
        try {
            if (typeof SPECIAL_COMMISSION_RULES === 'undefined' || typeof _specialCommissionRows !== 'function') return out;
            Object.keys(SPECIAL_COMMISSION_RULES).forEach(function (agent) {
                var pay = { byMonth: {}, total: 0 };
                (months || []).forEach(function (m) {
                    if (typeof _specialRuleApplies === 'function' && !_specialRuleApplies(agent, m)) return;
                    var r = _specialCommissionRows(agent, m) || {};
                    pay.byMonth[m] = { lines: (r.rows || []).map(function (x) { return { type: x.label, count: x.count, rate: x.rate, perMonth: !!x.monthly, amount: r2(x.amount) }; }), total: r2(r.total) };
                    pay.total += +r.total || 0;
                });
                pay.total = r2(pay.total);
                if (Object.keys(pay.byMonth).length) out[agent] = pay;
            });
        } catch (e) { /* pay is optional */ }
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
        '- "agentPay" is each flat-fee agent\'s pay already calculated by the app (count × rate per type, e.g. New business $15, Rewrite $10, cleared Underwriting $10, Renewal $5). When asked what such an agent earned or is owed, use agentPay exactly and show the count × rate lines. Never invent a rate.',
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
        snap = snap || buildSnapshot();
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

    // ── 3. Panel ──
    var QUICK = [
        ['📈 Full report', 'Give me a full commission report for the agency.'],
        ['🏆 Rank agents', 'Rank all agents by commission and premium, with their average commission rate.'],
        ['📅 Month vs month', 'Compare each month to the month before, for the agency and for each agent.'],
        ['🏢 By carrier', 'Which carriers pay us the most, and which agent writes the most with each?'],
        ['💵 Agent pay', 'What does each agent earn per month under their pay rules, with the count × rate breakdown?'],
        ['⚠️ Red flags', 'What problems or red flags do you see in these commissions?']
    ];
    function open() {
        snap = buildSnapshot(); history = [];
        var p = $('commAnPanel');
        if (!p) {
            p = document.createElement('div'); p.id = 'commAnPanel'; p.className = 'uib-ai-card';
            p.style.cssText = 'position:fixed;right:18px;bottom:18px;width:min(560px,calc(100vw - 24px));height:min(680px,calc(100vh - 36px));z-index:10040;display:flex;flex-direction:column;';
            p.innerHTML =
                '<div style="display:flex;align-items:center;gap:8px;"><strong style="flex:1;">📊 Max AI · Commission Analyst</strong><span style="font-size:11px;opacity:.8;">Haiku 5.5</span>' +
                '<button style="background:#fff;border:none;border-radius:8px;padding:2px 9px;cursor:pointer;font-size:16px;" onclick="UIBCommAI.close()" title="Close">×</button></div>' +
                '<div id="commAnInfo" style="font-size:12px;color:#475569;margin-bottom:6px;"></div>' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' + QUICK.map(function (q, i) { return '<button style="background:#fff;border:1px solid #cbd5e1;border-radius:999px;padding:4px 10px;font-size:12px;cursor:pointer;" onclick="UIBCommAI.quick(' + i + ')">' + q[0] + '</button>'; }).join('') + '</div>' +
                '<div id="commAnMsgs" style="flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-size:13px;"></div>' +
                '<div style="display:flex;gap:8px;margin-top:8px;"><textarea id="commAnIn" rows="2" style="flex:1;padding:8px;font:inherit;font-size:13px;resize:none;" placeholder="Ask anything, e.g. How did Jorge do in October vs September?" onkeydown="if(event.key===\'Enter\'&&!event.shiftKey){event.preventDefault();UIBCommAI.send();}"></textarea>' +
                '<button style="background:#0f172a;color:#fff;border:none;border-radius:10px;padding:0 16px;font-weight:700;cursor:pointer;" onclick="UIBCommAI.send()">Ask</button></div>';
            document.body.appendChild(p);
        }
        p.style.display = 'flex'; $('commAnMsgs').innerHTML = '';
        var n = snap ? Object.keys(snap.agents).length : 0;
        $('commAnInfo').textContent = snap && snap.months.length
            ? 'Reading ' + snap.months.length + ' month(s) (' + snap.months[0] + ' – ' + snap.months[snap.months.length - 1] + '), ' + n + ' agent group(s), $' + snap.agency.commission.toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' total commission.'
            : 'No statements loaded yet.';
        say('assistant', 'Hi! I\'ve totaled every uploaded commission statement by agent, month, carrier and line. Pick a quick report above or ask me anything.');
        setTimeout(function () { var i = $('commAnIn'); if (i) i.focus(); }, 50);
    }
    window.UIBCommAI = {
        open: open,
        close: function () { var p = $('commAnPanel'); if (p) p.style.display = 'none'; },
        quick: function (i) { ask(QUICK[i][1]); },
        send: function () { var i = $('commAnIn'); var q = i.value.trim(); i.value = ''; ask(q); },
        snapshot: buildSnapshot
    };
})();
