// ============================================================
//  COMMISSION AGENT MATCHER  (Binder Book + AMS, shared)
//  ------------------------------------------------------------
//  Decides which agent a commission statement line belongs to. The AI
//  only READS the statement; the agent is assigned here, the same way
//  for every carrier and every month:
//
//   1. Policy number  -> Binder Book entry (gives the client's full
//      name; carrier statements truncate or abbreviate names).
//   2. Client name    -> UIB-AMS client. The AMS agent on record is
//      the original agent and wins.
//   3. No AMS agent   -> the agent on the Binder Book entry.
//   4. Nothing certain -> left unmatched for a person to decide.
//
//  A credit or a debit follows the same rule: it goes to whoever the
//  original agent is. Nothing is guessed: two different clients with
//  the same name under different agents is "ambiguous", not a match.
// ============================================================
(function () {
    'use strict';

    // A producer name used on the Doral book that is not an agent of record.
    var BOOK_ALIASES = { 'eduardo': 'Jorge Castro' };
    var COMPANY_NOISE = { LLC: 1, INC: 1, CORP: 1, CORPORATION: 1, CO: 1, LTD: 1, PA: 1, THE: 1, AND: 1, OF: 1 };

    function norm(s) {
        return String(s == null ? '' : s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
            .replace(/-/g, ' ').replace(/[^A-Za-z ]/g, ' ').toUpperCase().split(/\s+/)
            .filter(function (t) { return t.length >= 2; });
    }
    // Carriers cut names short ("RODR" for RODRIGUEZ): a 4+ letter prefix counts.
    function pm(a, b) {
        if (a === b) return true;
        var n = Math.min(a.length, b.length);
        return n >= 4 && a.slice(0, n) === b.slice(0, n);
    }
    function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
    function readJson(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }

    // ── Agent names: one spelling per agent ──────────────────────
    function roster() {
        var names = {};
        function add(n) { n = String(n || '').trim(); if (n && n !== 'Admin') names[n.toLowerCase()] = n; }
        try { Object.keys(readJson('agentMasterData') || {}).forEach(add); } catch (e) {}
        try { var k = (window.UIBAuth && UIBAuth.KNOWN_AGENTS) || {}; Object.keys(k).forEach(function (e) { add(k[e]); }); } catch (e) {}
        return names;
    }
    function editDistance(a, b) {
        var m = a.length, n = b.length, d = [], i, j;
        for (i = 0; i <= m; i++) { d[i] = [i]; }
        for (j = 0; j <= n; j++) { d[0][j] = j; }
        for (i = 1; i <= m; i++) for (j = 1; j <= n; j++)
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        return d[m][n];
    }
    function canonAgent(name, known) {
        var n = String(name || '').trim();
        if (!n || n === 'Admin') return '';
        var low = n.toLowerCase();
        if (BOOK_ALIASES[low]) return BOOK_ALIASES[low];
        if (known[low]) return known[low];
        // "Lazaro Reigosa" -> "Lazaro Reigoza": a typo of a roster name is that agent.
        var best = '';
        Object.keys(known).forEach(function (k) { if (!best && editDistance(k, low) <= 2 && k.split(' ')[0] === low.split(' ')[0]) best = known[k]; });
        return best || n;
    }

    // ── Indexes over the Binder Book and the AMS ─────────────────
    var cache = null;
    function binderEntries() {
        if (typeof allData !== 'undefined' && Array.isArray(allData) && allData.length) return allData;
        if (typeof amsGetBinderData === 'function') { try { var d = amsGetBinderData(); if (Array.isArray(d)) return d; } catch (e) {} }
        var raw = readJson('binderData'); if (raw && !Array.isArray(raw)) raw = raw.value;
        return Array.isArray(raw) ? raw : [];
    }
    function amsClients() {
        var c = null;
        if (typeof amsGetClientData === 'function') { try { c = amsGetClientData(); } catch (e) {} }
        if (!c) c = readJson('amsClientData');
        if (!c) return [];
        return Array.isArray(c) ? c : Object.keys(c).map(function (k) { return c[k]; });
    }
    function freqOf(pool) {
        var f = {};
        pool.forEach(function (p) { var seen = {}; p.toks.forEach(function (t) { if (!seen[t]) { seen[t] = 1; f[t] = (f[t] || 0) + 1; } }); });
        return f;
    }
    // Reading and indexing both books takes a moment, so it is done once per
    // statement (assign() forces it) and reused for a minute by single lookups.
    function build(force) {
        if (cache && !force && Date.now() - cache.at < 60000) return cache;
        var book = binderEntries(), ams = amsClients();
        var stamp = book.length + ':' + ams.length;
        var known = roster(), byPol = {}, bNames = [], aNames = [];
        book.forEach(function (e) {
            if (!e || typeof e !== 'object') return;
            var agent = canonAgent(e.agent, known), nm = e.customerName || '';
            ['policyNumber', 'binderNumber'].forEach(function (f) { var d = digits(e[f]); if (d.length >= 8 && !byPol[d]) byPol[d] = { name: nm, agent: agent, id: e.id }; });
            var t = norm(nm); if (t.length >= 2) bNames.push({ toks: t, name: nm, agent: agent, id: e.id });
        });
        ams.forEach(function (r) {
            if (!r || typeof r !== 'object' || r._deleted || r.mergedInto) return;
            var agent = canonAgent(r.assignedAgent, known);
            var seen = {};
            [[r.firstName, r.lastName].filter(Boolean).join(' '), r.name, r.companyName, r.dba].forEach(function (nm) {
                var t = norm(nm), key = t.join(' ');
                if (t.length >= 1 && !seen[key]) { seen[key] = 1; aNames.push({ toks: t, name: String(nm).trim(), agent: agent, company: !(r.firstName || r.lastName) }); }
            });
        });
        cache = { at: Date.now(), stamp: stamp, byPol: byPol, polKeys: Object.keys(byPol), bNames: bNames, aNames: aNames, bFreq: freqOf(bNames), aFreq: freqOf(aNames),
                  bIdx: indexOf(bNames), aIdx: indexOf(aNames), counts: { binder: book.length, ams: ams.length } };
        return cache;
    }
    // token prefix -> the names containing it, so a lookup scans a handful of
    // names instead of the whole book. Two tokens can only match (see pm) when
    // they are equal or share their first four letters.
    function keyOf(t) { return t.length >= 4 ? t.slice(0, 4) : t; }
    function indexOf(pool) {
        var ix = {};
        pool.forEach(function (p) { var seen = {}; p.toks.forEach(function (t) { var k = keyOf(t); if (!seen[k]) { seen[k] = 1; (ix[k] = ix[k] || []).push(p); } }); });
        return ix;
    }
    function shortlist(idx, tok) { return idx[keyOf(tok)] || []; }

    // ── Name matching ────────────────────────────────────────────
    // Carriers print names three ways: "GIVEN [M] SURNAME", "SURNAME, GIVEN"
    // and "SURNAME G." — try each reading of the statement's name.
    function readings(name) {
        var raw = String(name || '').trim(), toks = norm(raw), out = [];
        if (!toks.length) return out;
        if (raw.indexOf(',') !== -1) {
            var parts = raw.split(','), sur = norm(parts[0]), g = norm(parts.slice(1).join(' '));
            out.push({ sur: sur, giv: g[0] || '', init: (g[0] || '').charAt(0), all: toks });
            return out;
        }
        var words = raw.split(/\s+/), last = (words[words.length - 1] || '').replace(/\./g, '');
        if (last.length === 1 && words.length >= 2) out.push({ sur: toks, giv: '', init: last.toUpperCase(), initialOnly: true });   // "OLIVERA M."
        if (toks.length >= 2) {
            out.push({ sur: toks.slice(1), giv: toks[0], init: toks[0].charAt(0) });                  // given first
            if (toks.length > 2) out.push({ sur: [toks[toks.length - 1]], giv: toks[0], init: toks[0].charAt(0), loose: true });   // given ... last surname
            out.push({ sur: [toks[0]], giv: toks[1], init: toks[1].charAt(0) });                      // surname first
        }
        out.forEach(function (r) { r.all = toks; });
        return out;
    }
    // Every candidate that matches one reading, with a score and whether it is strong.
    // A second surname that disagrees means a different person: "HECTOR
    // RODRIGUEZ RA…" is not "Hector Rodriguez Cuetara". Left-over words on
    // BOTH sides, none of which line up, is a contradiction. The last word on
    // a statement may be cut to two letters, so it may match by prefix.
    function contradicts(all, cand) {
        var used = {}, left = [];
        all.forEach(function (t, ti) {
            var hit = -1;
            for (var i = 0; i < cand.length; i++) {
                if (used[i]) continue;
                if (pm(t, cand[i]) || (ti === all.length - 1 && t.length >= 2 && cand[i].indexOf(t) === 0)) { hit = i; break; }
            }
            if (hit < 0) left.push(t); else used[hit] = 1;
        });
        return left.length > 0 && cand.some(function (_, i) { return !used[i]; });
    }
    function candidates(idx, freq, rd) {
        var res = [], pool = rd.sur.length ? shortlist(idx, rd.sur[0]) : [];
        for (var p = 0; p < pool.length; p++) {
            var c = pool[p], used = {}, ok = true, mlen = 0, s, i, hit;
            for (s = 0; s < rd.sur.length && ok; s++) {
                hit = -1;
                for (i = 0; i < c.toks.length; i++) if (!used[i] && pm(rd.sur[s], c.toks[i])) { hit = i; break; }
                if (hit < 0) ok = false; else { used[hit] = 1; mlen += Math.min(rd.sur[s].length, c.toks[hit].length); }
            }
            if (!ok) continue;
            var rest = c.toks.filter(function (_, ix) { return !used[ix]; }), g;
            if (rd.giv) g = rest.some(function (t) { return pm(rd.giv, t); }) ? 2 : (rest.some(function (t) { return t.charAt(0) === rd.giv.charAt(0); }) ? 1 : 0);
            else if (rd.init) g = rest.some(function (t) { return t.charAt(0) === rd.init; }) ? 1 : 0;
            else g = 1;
            if ((rd.giv || rd.init) && g === 0) continue;
            if (rd.all && contradicts(rd.all, c.toks)) continue;
            var rare = Math.min.apply(null, rd.sur.map(function (t) { return freq[t] || 1; }));
            var strong;
            if (rd.loose) strong = g === 2 && rare <= 3;                                   // skipped a middle name: only a rare surname
            else if (rd.initialOnly) strong = (rd.sur.length > 1 && g >= 1) || (g >= 1 && rare <= 3 && mlen >= 6);   // "SURNAME I."
            else strong = g === 2 || (rd.sur.length > 1 && g >= 1);                        // a full given name must match
            res.push({ c: c, score: mlen + g * 3 + (rd.sur.length > 1 ? 3 : 0), strong: strong });
        }
        return res;
    }
    function companyMatch(idx, name) {
        var toks = norm(name).filter(function (t) { return !COMPANY_NOISE[t]; });
        if (toks.length < 2) return [];
        return shortlist(idx, toks[0]).filter(function (c) {
            if (!c.company) return false;
            var ct = c.toks.filter(function (t) { return !COMPANY_NOISE[t]; });
            if (ct.length < 2) return false;
            return toks.every(function (t) { return ct.some(function (u) { return pm(t, u); }); }) &&
                   ct.every(function (t) { return toks.some(function (u) { return pm(t, u); }); });
        }).map(function (c) { return { c: c, score: 20, strong: true }; });
    }
    // Best strong match for a name. Several strong matches naming different
    // agents is ambiguous: no agent is taken from it.
    function matchName(idx, freq, name) {
        var all = companyMatch(idx, name);
        readings(name).forEach(function (rd) { all = all.concat(candidates(idx, freq, rd)); });
        var strong = all.filter(function (x) { return x.strong; });
        if (!strong.length) return all.length ? { weak: all.sort(function (a, b) { return b.score - a.score; })[0].c } : null;
        var top = Math.max.apply(null, strong.map(function (x) { return x.score; }));
        var best = strong.filter(function (x) { return x.score === top; });
        var agents = {}; best.forEach(function (x) { if (x.c.agent) agents[x.c.agent] = 1; });
        var list = Object.keys(agents);
        if (list.length > 1) return { ambiguous: list, name: best[0].c.name };
        var withAgent = best.filter(function (x) { return x.c.agent; })[0] || best[0];
        return { hit: withAgent.c };
    }

    function findPolicy(ix, policy) {
        var parts = String(policy || '').split(/[\s\-\/]+/).concat([String(policy || '')]), i, k, d;
        var cands = [];
        parts.forEach(function (p) { d = digits(p); if (d.length >= 8 && cands.indexOf(d) === -1) cands.push(d); });
        for (i = 0; i < cands.length; i++) if (ix.byPol[cands[i]]) return ix.byPol[cands[i]];
        // Same number written with a prefix/suffix or a term number on one side.
        for (i = 0; i < cands.length; i++) {
            d = cands[i];
            for (k = 0; k < ix.polKeys.length; k++) {
                var key = ix.polKeys[k];
                if (Math.abs(key.length - d.length) <= 2 && (key.indexOf(d) !== -1 || d.indexOf(key) !== -1)) return ix.byPol[key];
            }
        }
        return null;
    }

    // ── One line -> its agent ────────────────────────────────────
    function lookup(name, policy) {
        var ix = build(), b = findPolicy(ix, policy), i, m;
        var tryNames = []; if (b && b.name) tryNames.push(b.name); if (name) tryNames.push(name);
        var amsAmbiguous = null;
        for (i = 0; i < tryNames.length; i++) {
            m = matchName(ix.aIdx, ix.aFreq, tryNames[i]);
            if (m && m.hit && m.hit.agent) {
                var note = 'AMS agent on record: ' + m.hit.agent + ' (' + m.hit.name + ')';
                if (b && b.agent && b.agent !== m.hit.agent) note += ' · Binder Book entry says ' + b.agent;
                return { agent: m.hit.agent, confidence: b ? 'high' : 'medium', source: 'AMS', note: note, entryId: b ? b.id : null };
            }
            if (m && m.ambiguous && !amsAmbiguous) amsAmbiguous = m;
        }
        if (b && b.agent) return { agent: b.agent, confidence: 'high', source: 'Binder Book', note: 'Policy found in the Binder Book under ' + b.agent + ' (' + b.name + '); the AMS has no agent on record for this client', entryId: b.id };
        if (amsAmbiguous) return { agent: null, confidence: 'none', source: '', note: 'Ambiguous: the AMS has clients named "' + amsAmbiguous.name + '" under ' + amsAmbiguous.ambiguous.join(' and ') + ' — assign by hand', entryId: null };
        if (name) {
            m = matchName(ix.bIdx, ix.bFreq, name);
            if (m && m.hit && m.hit.agent) return { agent: m.hit.agent, confidence: 'medium', source: 'Binder Book', note: 'Name found in the Binder Book under ' + m.hit.agent + ' (' + m.hit.name + '); not in the AMS with an agent', entryId: m.hit.id || null };
            if (m && m.ambiguous) return { agent: null, confidence: 'none', source: '', note: 'Ambiguous: Binder Book entries named "' + m.name + '" under ' + m.ambiguous.join(' and ') + ' — assign by hand', entryId: null };
        }
        return { agent: null, confidence: 'none', source: '', note: 'Not found in the AMS or the Binder Book — assign by hand', entryId: b ? b.id : null };
    }

    // ── A parsed statement -> every line assigned, totals rebuilt ──
    function assign(stmt) {
        var stats = { total: 0, ams: 0, binder: 0, unmatched: 0 };
        if (!stmt || !Array.isArray(stmt.transactions)) return stats;
        build(true);   // always assign from the books as they are right now
        var totals = {};
        stmt.transactions.forEach(function (t) {
            var r = lookup(t.customerName || t.clientName || '', t.policyNumber || '');
            t.matchedAgent = r.agent || null;
            t.matchConfidence = r.confidence;
            if (r.entryId != null) t.matchedEntryId = r.entryId;
            t.notes = r.note;
            stats.total++;
            if (!r.agent) stats.unmatched++; else if (r.source === 'AMS') stats.ams++; else stats.binder++;
            if (r.agent) {
                var a = totals[r.agent] || (totals[r.agent] = { transactionCount: 0, totalCommission: 0 });
                a.transactionCount++; a.totalCommission = Math.round((a.totalCommission + (parseFloat(t.commissionAmount) || 0)) * 100) / 100;
            }
        });
        stmt.agentTotals = totals;
        stmt._agentMatch = stats;
        return stats;
    }

    window.UIBCommMatch = { assign: assign, lookup: lookup, rebuild: function () { return build(true).counts; } };
})();
