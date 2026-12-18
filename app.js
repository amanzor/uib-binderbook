// ============================================================
// SUPABASE CLOUD SYNC  (primary data store — replaced Google Drive)
// ============================================================
const SUPABASE_URL = ((window.UIB_CONFIG || {}).SUPABASE_URL || 'https://jgjmobktucyimupelfxd.supabase.co');
const SUPABASE_ANON_KEY = (window.UIB_CONFIG || {}).SUPABASE_ANON || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impnam1vYmt0dWN5aW11cGVsZnhkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5NDAxMDYsImV4cCI6MjA5ODUxNjEwNn0.5vClAeHl-Cgo6QH4IW3oDHKQn_DKB3DZef9bN9IP0XQ';
const SYNC_KEYS = ['binderData', 'agentMasterData', 'commissionData', 'carrierMasterData', 'prospectData', 'verificationLogs', 'commissionStatements', 'underwritingData', 'healthData', 'healthCarrierData', 'agencyProfile'];

const _SB_HEADERS = {
    'apikey': SUPABASE_ANON_KEY,
    'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
    'Content-Type': 'application/json'
};

// ============================================================
//  APP VERSION GUARD  — stop a stale device from wiping data
//  ------------------------------------------------------------
//  A tab left open from before a deploy keeps running the OLD app.js
//  in memory. Older builds pushed the whole binderData array over the
//  cloud instead of merging — so that stale tab silently deleted
//  entries other PCs had just saved ("this is how transactions kept
//  vanishing"). This guard makes such a tab notice a newer build in
//  the cloud, REFUSE to write until it updates, and reload itself to
//  pick up the current code.
//
//  DEPLOY RULE: bump APP_BUILD *and* the `?v=` on <script src="app.js">
//  in every HTML page together, so a forced reload actually fetches
//  the new file. APP_BUILD must be a monotonically increasing integer
//  (yyyymmdd, plus a trailing digit if you ship twice in a day).
// ============================================================
const APP_BUILD = 202612184;

let _appOutdated = false;
// Check for a newer published build as soon as any page opens, so a phone
// holding an old copy updates itself even before anyone signs in.
setTimeout(() => { try { enforceAppVersion(); } catch (e) {} }, 1500);          // true once we KNOW the cloud has a newer build
let _versionEnforcing = false;     // guards against overlapping checks

// Read the latest build the fleet has advertised.
//   { ok:false }            → cloud unreachable (never gate writes on this)
//   { ok:true, build:null } → reached, but no build advertised yet
//   { ok:true, build:<n> }  → the fleet's latest advertised build
async function _cloudAppBuild() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=value&key=eq.appBuild`, { headers: _SB_HEADERS });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const rows = await res.json();
        if (!rows.length || rows[0].value == null) return { ok: true, build: null };
        const n = parseInt(rows[0].value, 10);
        return { ok: true, build: Number.isFinite(n) ? n : null };
    } catch (e) {
        return { ok: false, build: null }; // offline / not ready — "unknown", not "outdated"
    }
}

// Advertise this build as the fleet's latest (only ever raises the number).
async function _publishAppBuild() {
    // Only the live site may advertise its build: preview deployments of
    // unmerged branches share this database and would mark everyone outdated.
    if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol) &&
        location.hostname !== 'uib-binderbook.vercel.app') return;
    try {
        await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
            method: 'POST',
            headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates' }),
            body: JSON.stringify([{ key: 'appBuild', value: APP_BUILD, updated_at: new Date().toISOString() }])
        });
    } catch (e) { /* best effort */ }
}

// Called at load and on every sync tick. When the cloud build is newer than
// ours, gate all cloud writes and force a one-time cache-busting reload so
// this device picks up the current code instead of clobbering the fleet.
async function enforceAppVersion() {
    if (_versionEnforcing) return;
    _versionEnforcing = true;
    try {
        const { ok, build: cloudBuild } = await _cloudAppBuild();
        if (!ok) return;                           // cloud unreachable — leave state as-is
        if (cloudBuild != null && cloudBuild > APP_BUILD) {
            _appOutdated = true;                    // stop writes immediately
            _showOutdatedBanner();
            // Reload once per target build so we never loop if the cache is
            // stubborn (bad proxy, offline). If a reload didn't lift us to the
            // required build, we keep writes gated and leave the banner up.
            const already = sessionStorage.getItem('uibReloadedForBuild');
            if (already === null || parseInt(already, 10) < cloudBuild) {
                sessionStorage.setItem('uibReloadedForBuild', String(cloudBuild));
                // A plain reload re-uses the cached page: GitHub Pages serves
                // index.html and app.js with max-age=600, so the "updated"
                // page still pointed at the old app.js and this device stayed
                // gated for up to 10 minutes after every deploy. Changing the
                // page URL's query string forces the CDN and the browser to
                // fetch the current index.html, whose ?v= tag then pulls the
                // current app.js.
                setTimeout(() => {
                    try {
                        const u = new URL(location.href);
                        u.searchParams.set('build', String(cloudBuild));
                        location.replace(u.toString());
                    } catch (e) { try { location.reload(); } catch (e2) {} }
                }, 1500);
            }
            return;
        }
        // We're current (or ahead). Clear any prior gating and make sure the
        // fleet's advertised build is at least ours (also seeds it the first
        // time, when no build has been advertised yet).
        _appOutdated = false;
        _hideOutdatedBanner();
        if (cloudBuild == null || cloudBuild < APP_BUILD) await _publishAppBuild();
    } finally {
        _versionEnforcing = false;
    }
}

function _showOutdatedBanner() {
    if (document.getElementById('uibOutdatedBanner')) return;
    const el = document.createElement('div');
    el.id = 'uibOutdatedBanner';
    el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;' +
        'background:#b91c1c;color:#fff;padding:12px 16px;text-align:center;' +
        'font:600 14px system-ui,Arial,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3);';
    el.textContent = 'A newer version of the Binder Book is available. Updating this device… ' +
        'If this message stays, press Ctrl+Shift+R (Cmd+Shift+R on Mac) to refresh.';
    (document.body || document.documentElement).appendChild(el);
}

function _hideOutdatedBanner() {
    const el = document.getElementById('uibOutdatedBanner');
    if (el) el.remove();
}

// Cloud freshness stamps — the updated_at we last saw for each key. A sync
// cycle asks for stamps alone first (a few hundred bytes for every key) and
// only downloads a key's value when its stamp moved, instead of re-pulling
// multi-MB blobs that haven't changed. This was the app's single biggest
// source of Supabase Disk IO. Stamps are compared for INEQUALITY only, never
// ordered, so clock skew between devices cannot corrupt the decision.
function _stampKey(key) { return 'uibCloudStamp_' + key; }
function _seenStamp(key) { return localStorage.getItem(_stampKey(key)); }
function _rememberStamp(key, stamp) {
    if (stamp) { try { _origSetItem(_stampKey(key), stamp); } catch (e) {} }
}

async function driveGetStamps(keys) {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=key,updated_at&key=in.(${encodeURIComponent(keys.join(','))})`, { headers: _SB_HEADERS });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const rows = await res.json();
        const map = {};
        rows.forEach(r => { if (r && r.key) map[r.key] = r.updated_at || null; });
        return { ok: true, stamps: map };
    } catch (e) {
        console.warn('Cloud stamp check failed:', e);
        return { ok: false, stamps: {} };
    }
}

// Same names/contracts as the old Drive functions — every caller keeps working.
// Returns { ok, value }. ok:false means the read FAILED (offline, timeout,
// database down) — which is NOT the same as ok:true with value:null ("this key
// doesn't exist yet"). Callers that write back MUST distinguish the two: during
// an outage, treating a failed read as an empty cloud pushes this device's
// local copy over everyone else's entries.
async function driveGetResult(key) {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=value,updated_at&key=eq.${encodeURIComponent(key)}`, { headers: _SB_HEADERS });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const rows = await res.json();
        if (rows.length) _rememberStamp(key, rows[0].updated_at);
        return { ok: true, value: rows.length && rows[0].value !== null ? rows[0].value : null };
    } catch (e) {
        console.warn(`Cloud read failed for ${key}:`, e);
        _noteCloudAuthFailure(e);
        return { ok: false, value: null };
    }
}
// After the database lockdown a request without a valid sign-in is refused
// (401/403). Say so once, so an agent knows the entry is waiting on this
// device rather than assuming it reached the book.
let _cloudAuthWarned = false;
function _noteCloudAuthFailure(e) {
    if (_cloudAuthWarned || !/HTTP 40[13]/.test(String(e && e.message))) return;
    _cloudAuthWarned = true;
    try { alert('Your sign-in has ended, so this device cannot reach the cloud book right now.\n\nYour work is kept on this device and uploads automatically the next time you sign in here.'); } catch (err) {}
}

async function driveGet(key) {
    const r = await driveGetResult(key);
    return r.value;
}

// Track locally-made changes the cloud hasn't confirmed yet. If a write is
// cut off (page navigation, flaky network), the flag survives in localStorage
// and syncFromDrive() PUSHES the local copy instead of pulling the stale
// cloud copy over it — which used to delete just-saved entries.
let _driveSeq = 0;
// When a device has no room to store the whole book (iPhone Safari allows
// each site far less than the book needs), the current book is kept here
// and handed to every reader of localStorage 'binderData' instead of the
// stale or empty copy on the device.
let _binderMemStr = null;
{
    const _origGetItem = localStorage.getItem.bind(localStorage);
    localStorage.getItem = function (key) {
        if (key === 'binderData' && _binderMemStr !== null) return _binderMemStr;
        return _origGetItem(key);
    };
}
let _binderLocalOk = true;   // false when this device had no room to store the book
function _dirtyKey(key) { return 'uibDirty_' + key; }

// ── Merge-based sync for binder entries ──────────────────────────────
// binderData used to sync as one whole-array blob: every save pushed the
// device's entire local copy and every pull replaced local with cloud.
// The entry pages only sync at page load, so an agent spending minutes on
// a form pushed a stale array on Save — wiping every entry anyone else
// (typically a transaction) had saved in the meantime. Entries now MERGE
// by id on both push and pull, and intentional deletions travel as
// tombstones in 'binderDeletedIds' so they don't resurrect.
const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

function _binderTombstones() {
    try { return JSON.parse(localStorage.getItem('binderDeletedIds')) || []; }
    catch (e) { return []; }
}

function _mergeTombstones(a, b) {
    const now = Date.now();
    const byId = new Map();
    [].concat(a || [], b || []).forEach(t => {
        if (t && t.id != null && now - (t.ts || 0) < TOMBSTONE_RETENTION_MS) {
            const prev = byId.get(t.id);
            if (!prev || (t.ts || 0) > (prev.ts || 0)) byId.set(t.id, t);
        }
    });
    return [...byId.values()];
}

// Record intentional deletions so a merge doesn't bring the entries back.
function binderMarkDeleted(ids) {
    const now = Date.now();
    const list = _binderTombstones();
    const have = new Set(list.map(t => t.id));
    (Array.isArray(ids) ? ids : [ids]).forEach(id => {
        if (id != null && !have.has(id)) list.push({ id, ts: now });
    });
    const pruned = list.filter(t => now - (t.ts || 0) < TOMBSTONE_RETENTION_MS);
    _origSetItem('binderDeletedIds', JSON.stringify(pruned));
    driveSet('binderDeletedIds', pruned);
}

// Best-effort local write for cloud-merged keys: a full device must not
// stop the cloud write, so quota errors are swallowed here (and only here).
function _lsMirror(key, str) {
    try { _origSetItem(key, str); if (key === 'binderData') _binderMemStr = null; return true; }
    catch (e) {
        if (typeof _isQuotaError === 'function' && _isQuotaError(e)) {
            console.warn(`localStorage full — ${key} kept in cloud only`);
            if (key === 'binderData') _binderMemStr = str;   // every reader still sees the current book
            return false;
        }
        throw e;
    }
}

// ── Verification-log merge + tombstones (same idea as binder entries) ──
function _vlTombstones() {
    try { return JSON.parse(localStorage.getItem('verificationLogsDeleted')) || []; }
    catch (e) { return []; }
}
async function _vlSyncTombstones() {
    const local = _vlTombstones();
    try {
        const cloud = await driveGet('verificationLogsDeleted');
        const merged = _mergeTombstones(local, Array.isArray(cloud) ? cloud : []);
        _lsMirror('verificationLogsDeleted', JSON.stringify(merged));
        return merged;
    } catch (e) { return local; }
}
// Cloud entries first, then local ones overlay by id (local edits win);
// tombstoned ids are dropped.
function _mergeVerificationLogs(local, cloud, tombs) {
    const dead = new Set((tombs || []).map(t => t.id));
    const byId = new Map();
    (cloud || []).forEach(l => { if (l && l.id != null && !dead.has(l.id)) byId.set(l.id, l); });
    (local || []).forEach(l => { if (l && l.id != null && !dead.has(l.id)) byId.set(l.id, l); });
    return [...byId.values()];
}
function vlMarkDeleted(id) {
    const now = Date.now();
    const list = _vlTombstones();
    if (id != null && !list.some(t => t.id === id)) list.push({ id, ts: now });
    const pruned = list.filter(t => now - (t.ts || 0) < TOMBSTONE_RETENTION_MS);
    _lsMirror('verificationLogsDeleted', JSON.stringify(pruned));
    driveSet('verificationLogsDeleted', pruned);
}

// Entries always get id = Date.now() at save; very old imports may lack
// one, so fall back to a stable content signature for those.
function _entryMergeKey(e) {
    return e.id != null ? 'i' + e.id
        : 's' + [e.customerName, e.policyNumber, e.entryDate, e.timestamp].join('|');
}

// Union of both arrays keyed by entry id. For the same id, the copy with
// the newer updatedAt wins (edits stamp it); on a tie, local wins.
// Tombstoned ids are dropped from the result.
function mergeBinderData(localArr, cloudArr, tombstones) {
    const dead = new Set((tombstones || _binderTombstones()).map(t => t.id));
    const byKey = new Map();
    const put = e => {
        if (!e || typeof e !== 'object') return;
        if (e.id != null && dead.has(e.id)) return;
        const k = _entryMergeKey(e);
        const prev = byKey.get(k);
        if (!prev || (e.updatedAt || 0) >= (prev.updatedAt || 0)) byKey.set(k, e);
    };
    (Array.isArray(cloudArr) ? cloudArr : []).forEach(put);
    (Array.isArray(localArr) ? localArr : []).forEach(put);
    const merged = [...byKey.values()].sort((x, y) => (x.id || 0) - (y.id || 0));
    // Enforce the carrier/LOB rule on every merge so corrections propagate to
    // and from the cloud, not just on the device that first loaded the data.
    normalizeRestrictedCarrierLOBs(merged);
    reassignAdminEntries(merged);
    return merged;
}

// Policies logged from the shared "Admin" login are Alberto Manzor's book.
const ADMIN_RECORDS_AGENT = 'Alberto Manzor';
function recordAgentFor(user) {
    return user === 'Admin' ? ADMIN_RECORDS_AGENT : (user || '');
}

// Move any entry still filed under "Admin" to ADMIN_RECORDS_AGENT. Runs on
// every merge, stamping updatedAt so the change wins on other devices.
// Idempotent — once moved, an entry no longer matches.
function reassignAdminEntries(entries) {
    if (!Array.isArray(entries)) return 0;
    let moved = 0;
    entries.forEach(e => {
        if (!e) return;
        let hit = false;
        if (e.agent === 'Admin') { e.agent = ADMIN_RECORDS_AGENT; hit = true; }
        if (e.secondAgent === 'Admin') { e.secondAgent = ADMIN_RECORDS_AGENT; hit = true; }
        if (hit) { e.updatedAt = Date.now(); moved++; }
    });
    return moved;
}

// Same rule for AMS client records (assignedAgent). Reads the cloud copy
// fresh so only the matching clients change and nothing else is overwritten.
async function reassignAdminClients() {
    if (_appOutdated) return;
    const res = await driveGetResult('amsClientData');
    if (!res.ok || !res.value || typeof res.value !== 'object' || Array.isArray(res.value)) return;
    const contacts = res.value;
    const now = new Date().toISOString();
    let moved = 0;
    Object.values(contacts).forEach(c => {
        if (c && c.assignedAgent === 'Admin') { c.assignedAgent = ADMIN_RECORDS_AGENT; c.updatedAt = now; moved++; }
    });
    if (!moved) return;
    _lsMirror('amsClientData', JSON.stringify(contacts));
    await driveSet('amsClientData', contacts);
}

// Infinity and Kemper do not write Homeowners policies. Any entry pairing one
// of those carriers with a Homeowner line of business is a data-entry error.
function isRestrictedHomeownerCarrier(company) {
    return /infinity|kemper/i.test(company || '');
}

// Rewrite the Line of Business to "Personal Auto" for any Infinity/Kemper entry
// still marked as a Homeowner product. Mutates in place; returns the number of
// entries changed. Idempotent — once corrected, an entry no longer matches.
function normalizeRestrictedCarrierLOBs(entries) {
    if (!Array.isArray(entries)) return 0;
    let fixed = 0;
    entries.forEach(e => {
        if (e && isRestrictedHomeownerCarrier(e.company) && isHomeownerLOB(e.lineOfBusiness)) {
            e.lineOfBusiness = 'Personal Auto';
            e.updatedAt = Date.now();
            fixed++;
        }
    });
    return fixed;
}

// Pull cloud tombstones, union with local, persist locally. Returns the
// merged list so callers can pass it straight into mergeBinderData.
// When the caller already has fresh stamps showing the cloud copy hasn't
// moved since we last pulled it, the local list IS the cloud list — skip
// the network round trip.
async function _syncTombstones(stamps) {
    if (stamps && stamps['binderDeletedIds'] &&
        stamps['binderDeletedIds'] === _seenStamp('binderDeletedIds')) {
        return _binderTombstones();
    }
    const cloud = await driveGet('binderDeletedIds');
    const merged = _mergeTombstones(_binderTombstones(), Array.isArray(cloud) ? cloud : []);
    _origSetItem('binderDeletedIds', JSON.stringify(merged));
    return merged;
}

async function driveSet(key, value) {
    // This device is running stale code that the cloud has superseded. Refuse
    // to publish anything — an old build merges/writes destructively and would
    // clobber entries newer builds saved. The dirty flag below stays set, so
    // the write is retried automatically after the forced reload lands us on
    // the current code.
    if (_appOutdated) {
        try { _origSetItem(_dirtyKey(key), (++_driveSeq) + '.' + Date.now()); } catch (e) {}
        console.warn(`Skipping cloud write for ${key} — this device is running an outdated version.`);
        return false;
    }
    const seq = (++_driveSeq) + '.' + Date.now();
    try { _origSetItem(_dirtyKey(key), seq); } catch (e) {}
    try {
        // Never overwrite the cloud's entries or tombstones with a plain
        // blob — merge first, so a stale page can't delete other agents'
        // recent saves.
        if (key === 'binderData') {
            const tombs = await _syncTombstones().catch(() => _binderTombstones());
            const cloudRes = await driveGetResult('binderData');
            // Cloud unreachable: merging against an empty array and writing back
            // would wipe every entry that only exists in the cloud. Bail out —
            // the dirty flag set above keeps the local copy queued for retry.
            if (!cloudRes.ok) {
                console.warn('Skipping binderData cloud write — cloud read failed; will retry on the next sync.');
                return false;
            }
            const cloudArr = Array.isArray(cloudRes.value) ? cloudRes.value : [];
            value = mergeBinderData(Array.isArray(value) ? value : [], cloudRes.value, tombs);
            // LAST-RESORT SHRINK GUARD. A merge can only ever ADD entries, so a
            // result smaller than the cloud copy means something upstream is
            // wrong — a caller passing a partial array, a bad merge, a bug. That
            // is precisely how a whole book of business gets replaced by a
            // handful of records. Refuse the write; never publish the shrink.
            // Deliberate bulk deletes travel as tombstones, which are excluded
            // from the comparison below so genuine deletions still work.
            const deadIds = new Set((tombs || []).map(t => t.id));
            const cloudLive = cloudArr.filter(e => !(e && e.id != null && deadIds.has(e.id))).length;
            if (cloudLive > 0 && value.length < cloudLive) {
                const lost = cloudLive - value.length;
                console.error(`BLOCKED binderData write: would drop ${lost} of ${cloudLive} cloud entries.`);
                try {
                    _origSetItem('uibBlockedShrink', JSON.stringify({
                        at: new Date().toISOString(), cloudLive, wouldWrite: value.length, lost
                    }));
                } catch (e) {}
                if (typeof alert === 'function') {
                    alert(`⚠️ Cloud save BLOCKED to protect your data.\n\n` +
                          `The save would have reduced the book from ${cloudLive} to ${value.length} policies ` +
                          `(${lost} lost). Nothing was written — your cloud data is untouched.\n\n` +
                          `Reload the page. If this repeats, tell your admin before entering more data.`);
                }
                return false;
            }
            // The local mirror is best-effort: on a device whose storage is
            // full this throws, and the cloud write below must still happen —
            // it is the whole point of the quota fallback in saveEntry().
            _lsMirror('binderData', JSON.stringify(value));
            if (typeof allData !== 'undefined' && Array.isArray(allData)) allData = value;
        } else if (key === 'binderDeletedIds') {
            const cloudRes = await driveGetResult('binderDeletedIds');
            if (!cloudRes.ok) return false; // same reasoning — retry later
            value = _mergeTombstones(Array.isArray(value) ? value : [], Array.isArray(cloudRes.value) ? cloudRes.value : []);
            _lsMirror('binderDeletedIds', JSON.stringify(value));
        } else if (key === 'verificationLogs') {
            // Signed compliance logs must never be lost to last-writer-wins:
            // two locations saving at the same time, or a device whose full
            // storage could only push its new log to the cloud. Merge by id;
            // deletions travel as tombstones so they don't resurrect.
            const cloudRes = await driveGetResult('verificationLogs');
            if (!cloudRes.ok) return false;
            const dead = await _vlSyncTombstones();
            value = _mergeVerificationLogs(Array.isArray(value) ? value : [], Array.isArray(cloudRes.value) ? cloudRes.value : [], dead);
            _lsMirror('verificationLogs', JSON.stringify(value));
        } else if (key === 'verificationLogsDeleted') {
            const cloudRes = await driveGetResult('verificationLogsDeleted');
            if (!cloudRes.ok) return false;
            value = _mergeTombstones(Array.isArray(value) ? value : [], Array.isArray(cloudRes.value) ? cloudRes.value : []);
            _lsMirror('verificationLogsDeleted', JSON.stringify(value));
        }
        const wroteAt = new Date().toISOString();
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
            method: 'POST',
            headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates' }),
            body: JSON.stringify([{ key, value, updated_at: wroteAt }])
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        // Confirmed — clear the flag unless a newer local write happened meanwhile.
        if (localStorage.getItem(_dirtyKey(key)) === seq) localStorage.removeItem(_dirtyKey(key));
        // Remember our own write's stamp so the next sync cycle doesn't
        // re-download a blob we just uploaded. If another device wins the row
        // after us, its different stamp forces a normal pull-and-merge.
        _rememberStamp(key, wroteAt);
        return true;
    } catch (e) {
        console.warn(`Cloud write failed for ${key}:`, e);
        _noteCloudAuthFailure(e);
        return false;
    }
}

// Keys that should never be overwritten by a Drive pull.
const DRIVE_PULL_SKIP = new Set([]);

async function syncFromDrive() {
    // Version gate first: if a newer build exists, this stops writes and
    // triggers a reload. Never sync (and risk a destructive push) while stale.
    await enforceAppVersion();
    if (_appOutdated) return;
    const banner = document.getElementById('syncBanner');
    if (banner) banner.style.display = 'flex';
    // One tiny stamp query decides which keys actually need downloading.
    // In the steady state (nothing changed anywhere) this is the sync's ONLY
    // network request — no multi-MB blobs.
    const stampRes = await driveGetStamps(SYNC_KEYS.concat(['binderDeletedIds']));
    // Cloud unreachable — every read below would fail the same way. Leave all
    // local copies (and dirty flags) untouched and try again next cycle.
    if (!stampRes.ok) {
        if (banner) banner.style.display = 'none';
        return;
    }
    const stamps = stampRes.stamps;
    // A key is "unchanged" when the cloud row still carries the stamp we saw
    // on our last pull AND we actually hold a local copy to keep using.
    const unchanged = key => stamps[key] && stamps[key] === _seenStamp(key) &&
                             localStorage.getItem(key) !== null;
    // Tombstones first, so the entry merge below knows about deletions
    // made on other devices.
    let tombs;
    try { tombs = await _syncTombstones(stamps); } catch (e) { tombs = _binderTombstones(); }
    for (const key of SYNC_KEYS) {
        if (DRIVE_PULL_SKIP.has(key)) continue; // preserve local credentials

        // Entries merge with the cloud copy instead of replacing local.
        // If the merge recovered entries the cloud lost (another device
        // pushed a stale array before this deploy) — or local has changes
        // the cloud never confirmed — push the merged copy back up.
        if (key === 'binderData') {
            // Cloud copy unmoved since our last pull and nothing local is
            // waiting to upload — the books already agree; skip the download.
            if (unchanged('binderData') && localStorage.getItem(_dirtyKey('binderData')) === null) continue;
            const cloudRes = await driveGetResult('binderData');
            // Cloud unreachable — leave the local copy untouched and try again
            // next cycle. Pushing local now would overwrite the cloud book.
            if (!cloudRes.ok) continue;
            const cloud = cloudRes.value;
            let local = [];
            try { local = JSON.parse(localStorage.getItem('binderData')) || []; } catch (e) {}
            const merged = mergeBinderData(local, cloud, tombs);
            _binderLocalOk = _lsMirror('binderData', JSON.stringify(merged));
            if (typeof allData !== 'undefined') allData = merged;
            const cloudStr = JSON.stringify(Array.isArray(cloud) ? cloud : []);
            if (localStorage.getItem(_dirtyKey('binderData')) !== null || cloudStr !== JSON.stringify(merged)) {
                await driveSet('binderData', merged);
            }
            continue;
        }

        // This key has local changes the cloud never confirmed (interrupted
        // save, dropped connection). Pulling now would overwrite — i.e.
        // DELETE — that local work with the older cloud copy. Push local up
        // instead; the flag clears on success, or we retry next sync.
        if (localStorage.getItem(_dirtyKey(key)) !== null) {
            const localRaw = localStorage.getItem(key);
            if (localRaw !== null) {
                try { await driveSet(key, JSON.parse(localRaw)); } catch (e) { /* keep dirty; retry next sync */ }
                continue;
            }
            localStorage.removeItem(_dirtyKey(key));
        }

        if (unchanged(key)) continue; // cloud copy unmoved — local is current

        const data = await driveGet(key);
        if (data !== null) {
            // The agent roster must never be erased by an empty cloud copy: a
            // device that knows the agents publishes them instead. (An empty
            // cloud roster is how sign-in matching broke for every other device.)
            if (key === 'agentMasterData' && data && typeof data === 'object' && !Object.keys(data).length) {
                let local = {}; try { local = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) {}
                if (Object.keys(local).length) { await driveSet(key, local); continue; }
            }
            // bypass override to avoid write-back loop; a full device must not
            // abort the rest of the sync
            _lsMirror(key, JSON.stringify(data));
        }
    }
    await reassignAdminClients().catch(e => console.warn('Admin client reassignment skipped:', e));
    if (banner) banner.style.display = 'none';
}

async function syncToDrive(key, value) {
    await driveSet(key, value);
}

// Wrap localStorage.setItem to auto-sync to Drive
const _origSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function(key, value) {
    if (key === 'binderData') {
        try { _origSetItem(key, value); _binderMemStr = null; }
        catch (e) { if (typeof _isQuotaError === 'function' && _isQuotaError(e)) { _binderMemStr = value; try { driveSet(key, JSON.parse(value)); } catch (err) {} } throw e; }
        try { driveSet(key, JSON.parse(value)); } catch (e) {}
        return;
    }
    _origSetItem(key, value);
    if (SYNC_KEYS.includes(key)) {
        try { driveSet(key, JSON.parse(value)); } catch(e) {}
    }
};

// Auto-poll the cloud and refresh the current view.
//
// This poll is the app's single biggest source of Supabase Disk IO — each
// tick reads every sync key, on every open tab, all day. To cut that cost
// WITHOUT changing behaviour:
//   • the interval is 60s (was 30s) — half the steady-state reads;
//   • polling is SKIPPED while the tab is hidden/backgrounded, so idle tabs
//     generate no IO at all;
//   • when a tab becomes visible again it syncs immediately, so returning to
//     the app still shows fresh data right away.
function startAutoSync() {
    const POLL_MS        = 60000;   // was 30000
    const REFOCUS_MIN_MS = 15000;   // skip the on-focus sync if we just synced
    let _lastSyncAt = 0;
    let _syncing    = false;

    async function doSync() {
        if (_syncing || document.hidden) return; // never overlap; never poll a hidden tab
        _syncing = true;
        try {
            await syncFromDrive();
            _lastSyncAt = Date.now();

            // Reload allData and carrierMasterData from localStorage after sync
            // Only take the book from device storage when it fits there; on a
            // full device the in-memory copy from the sync is the current one.
            const freshData = _binderLocalOk ? JSON.parse(localStorage.getItem('binderData')) : null;
            const freshCarriers = JSON.parse(localStorage.getItem('carrierMasterData'));
            if (freshData) allData = freshData;
            if (freshCarriers) { carrierMasterData = freshCarriers; refreshAllCarrierDropdowns(); }
            initializeCommissionStatements(); // keep the in-memory copy current too

            // Refresh whichever view is currently active. The dashboard tables
            // exist only on index.html; the standalone entry pages have none.
            if (document.getElementById('agentTable')) {
                if (currentRole === 'admin') loadAdminDashboard();
                else if (currentRole === 'agent') loadAgentData();
            }
            if (document.getElementById('commissionStatementsSection')?.classList.contains('active')) {
                loadCommissionStatementsList();
            }

            // Flash the sync indicator briefly
            const banner = document.getElementById('syncBanner');
            if (banner) {
                banner.style.display = 'flex';
                setTimeout(() => { banner.style.display = 'none'; }, 1500);
            }
        } finally {
            _syncing = false;
        }
    }

    setInterval(doSync, POLL_MS);

    // Sync the moment the user returns to a backgrounded tab (unless we synced
    // very recently), so pausing while hidden never leaves them on stale data.
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - _lastSyncAt > REFOCUS_MIN_MS) doSync();
    });
}
// ============================================================

// Data Management
let currentUser = null;
let currentRole = null;
let allData = JSON.parse(localStorage.getItem('binderData')) || [];
// One-time correction of any Infinity/Kemper entries mislabeled as Homeowners.
if (normalizeRestrictedCarrierLOBs(allData) > 0) {
    try { localStorage.setItem('binderData', JSON.stringify(allData)); } catch (e) {}
}
let carrierMasterData = JSON.parse(localStorage.getItem('carrierMasterData')) || {};

// ── Eastern Time helpers ──────────────────────────────────────
const _ET = 'America/New_York';

// Returns "YYYY-MM-DD" in ET  (used for date inputs)
function getEasternDateString() {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: _ET }).formatToParts(new Date());
    const get = t => p.find(x => x.type === t).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
}

// Returns "05/18/2026, 9:47 PM ET"  (stored with each entry)
function getEasternTimestamp() {
    const p = new Intl.DateTimeFormat('en-US', {
        timeZone: _ET,
        month: '2-digit', day: '2-digit', year: 'numeric',
        hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true
    }).formatToParts(new Date());
    const get = t => p.find(x => x.type === t).value;
    return `${get('month')}/${get('day')}/${get('year')}, ${get('hour')}:${get('minute')}:${get('second')} ${get('dayPeriod')} ET`;
}

// Returns "May 2026" in ET
function getEasternMonthYear() {
    const p = new Intl.DateTimeFormat('en-US', {
        timeZone: _ET, month: 'long', year: 'numeric'
    }).formatToParts(new Date());
    const get = t => p.find(x => x.type === t).value;
    return `${get('month')} ${get('year')}`;
}

// Returns the 4-digit year in ET
function getEasternYear() {
    return parseInt(new Intl.DateTimeFormat('en-CA', { timeZone: _ET }).formatToParts(new Date()).find(x => x.type === 'year').value, 10);
}

// Returns "05/18/2026  9:47 PM ET"  (shown in readonly fields)
function getEasternDateTimeDisplay() {
    const p = new Intl.DateTimeFormat('en-US', {
        timeZone: _ET,
        month: '2-digit', day: '2-digit', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hour12: true
    }).formatToParts(new Date());
    const get = t => p.find(x => x.type === t).value;
    return `${get('month')}/${get('day')}/${get('year')}  ${get('hour')}:${get('minute')} ${get('dayPeriod')} ET`;
}

// ── All Lines of Business — matches the policy entry dropdown ─
const ALL_LOBS = [
    "BOP", "Boat", "Builders Risk", "Business Owner", "Classic Collectors",
    "Commercial Auto", "Commercial Property", "Excess Liability", "Flood",
    "Garage Keepers", "General Liability", "Home Owners DP1", "Home Owners DP2",
    "Home Owners DP3", "Home Owners H3", "Home Owners H4", "Home Owners H6",
    "Home Owners H8", "Inland Marine", "Motorcycle/ATV", "Personal Auto",
    "Professional Liability", "Surety Bond", "Trucking", "Umbrella", "Workers Comp"
];

let _lobSelectCounter = 0;

function createLobMultiSelectHTML(selectedLobs = []) {
    const selected = Array.isArray(selectedLobs) ? selectedLobs : (selectedLobs ? [selectedLobs] : []);
    const id = 'lobms_' + (++_lobSelectCounter);
    const allChecked = selected.length === ALL_LOBS.length;
    const checkboxes = ALL_LOBS.map(lob => {
        const checked = selected.includes(lob) ? 'checked' : '';
        return `<label><input type="checkbox" value="${lob}" ${checked} onchange="updateLobBtn('${id}')"> ${lob}</label>`;
    }).join('');
    const btnLabel = selected.length === 0 ? 'Select LOB(s)' :
                     selected.length === ALL_LOBS.length ? 'All LOBs' :
                     selected.length === 1 ? selected[0] :
                     selected.length + ' selected';
    return `<div class="lob-multiselect" id="${id}">
        <button type="button" class="lob-multiselect-btn" onclick="toggleLobDropdown('${id}')">${btnLabel} ▾</button>
        <div class="lob-dropdown">
            <label style="border-bottom:1px solid #ddd; font-weight:600; background:#f5f5f5;">
                <input type="checkbox" id="${id}_all" ${allChecked ? 'checked' : ''} onchange="toggleLobSelectAll('${id}')"> Select All
            </label>
            ${checkboxes}
        </div>
    </div>`;
}

// Helper: find a LOB dropdown by its container id, whether in DOM or teleported to body
function _findLobDropdown(id) {
    return document.querySelector(`.lob-dropdown[data-lob-id="${id}"]`)
        || document.getElementById(id)?.querySelector('.lob-dropdown');
}

// Helper: return a teleported dropdown back to its source container
function _returnLobDropdown(d) {
    const srcId = d.dataset.lobId;
    if (srcId && d.parentNode === document.body) {
        const src = document.getElementById(srcId);
        if (src) src.appendChild(d);
    }
    d.classList.remove('open');
}

function toggleLobDropdown(id) {
    const container = document.getElementById(id);
    const btn = container.querySelector('.lob-multiselect-btn');
    const dropdown = _findLobDropdown(id);
    const isOpen = dropdown.classList.contains('open');

    // Close all open dropdowns and return them to their source containers
    document.querySelectorAll('.lob-dropdown.open').forEach(d => _returnLobDropdown(d));

    if (!isOpen) {
        // Tag and teleport to <body> so position:fixed is relative to the viewport,
        // not any transformed ancestor (e.g. animated modal-content)
        dropdown.dataset.lobId = id;
        if (dropdown.parentNode !== document.body) {
            document.body.appendChild(dropdown);
        }

        const rect = btn.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const dropH = 240;

        dropdown.style.position = 'fixed';
        dropdown.style.left  = rect.left + 'px';
        dropdown.style.width = Math.max(rect.width, 220) + 'px';

        if (spaceBelow >= dropH || spaceBelow >= 120) {
            dropdown.style.top    = (rect.bottom + 2) + 'px';
            dropdown.style.bottom = 'auto';
        } else {
            dropdown.style.bottom = (window.innerHeight - rect.top + 2) + 'px';
            dropdown.style.top    = 'auto';
        }

        dropdown.classList.add('open');
    }
}

function toggleLobSelectAll(id) {
    const dropdown = _findLobDropdown(id);
    if (!dropdown) return;
    const selectAllCb = document.getElementById(id + '_all');
    dropdown.querySelectorAll('input[type=checkbox]:not(#' + id + '_all)').forEach(cb => {
        cb.checked = selectAllCb.checked;
    });
    updateLobBtn(id);
}

function updateLobBtn(id) {
    const container = document.getElementById(id);
    const dropdown = _findLobDropdown(id);
    if (!container || !dropdown) return;
    const allCbs = Array.from(dropdown.querySelectorAll('input[type=checkbox]:not(#' + id + '_all)'));
    const checked = allCbs.filter(cb => cb.checked).map(cb => cb.value);
    const selectAllCb = document.getElementById(id + '_all');
    if (selectAllCb) selectAllCb.checked = checked.length === ALL_LOBS.length;
    const btn = container.querySelector('.lob-multiselect-btn');
    if (btn) btn.textContent = checked.length === 0               ? 'Select LOB(s) ▾' :
                               checked.length === ALL_LOBS.length ? 'All LOBs ▾' :
                               checked.length === 1               ? checked[0] + ' ▾' :
                               checked.length + ' selected ▾';
}

function getLobSelections(rowEl) {
    const multiselect = rowEl.querySelector('.lob-multiselect');
    if (!multiselect) return [];
    const dropdown = _findLobDropdown(multiselect.id);
    if (!dropdown) return [];
    return Array.from(dropdown.querySelectorAll('input[type=checkbox]:checked'))
        .filter(cb => !cb.id.endsWith('_all'))
        .map(cb => cb.value);
}

// Close LOB dropdowns when clicking outside
document.addEventListener('click', (e) => {
    if (!e.target.closest('.lob-multiselect') && !e.target.closest('.lob-dropdown')) {
        document.querySelectorAll('.lob-dropdown.open').forEach(d => _returnLobDropdown(d));
    }
});

const SHEET_HEADERS = [
    'id','agent','customerName','source','policyType','lineOfBusiness','company','mga',
    'down','agencyFee','basePremium','agencyCommission','agentCommissionShare',
    'totalPremium','paymentType','paymentMethod2','policyNumber','binderNumber',
    'entryDate','effDate','term','timestamp','status'
];

// Loads binder data from Supabase (formerly from a Google Sheet).
// Only overwrites local data when the cloud actually has records.
async function loadFromSheet() {
    try {
        // Merge the cloud copy with local instead of replacing either side —
        // local entries the cloud never confirmed survive, and cloud entries
        // saved by other agents arrive, without one overwriting the other.
        const tombs = await _syncTombstones().catch(() => _binderTombstones());
        const cloud = await driveGet('binderData');
        let local = [];
        try { local = JSON.parse(localStorage.getItem('binderData')) || []; } catch (e) {}
        const merged = mergeBinderData(local, cloud, tombs);
        allData = merged;
        // A phone without room for the whole book (iPhone Safari's storage is
        // small) must still show it: keep the merged copy in memory either way.
        _binderLocalOk = _lsMirror('binderData', JSON.stringify(merged));
        const cloudStr = JSON.stringify(Array.isArray(cloud) ? cloud : []);
        if (localStorage.getItem(_dirtyKey('binderData')) !== null || cloudStr !== JSON.stringify(merged)) {
            await driveSet('binderData', merged);
        }
    } catch (e) {
        console.warn('Cloud load failed, using local data:', e);
        try { allData = JSON.parse(localStorage.getItem('binderData')) || []; } catch (_) {}
    }
}

// No-op: saves now flow to Supabase automatically via driveSet /
// the cloud auto-sync layer. Kept so existing callers don't break.
async function syncToSheet(action, payload) { /* retired Google Sheets sync */ }

const AGENTS = ['Alberto Manzor', 'Randy Diaz', 'Amanda Montano', 'Uriel Rendon', 'Jorge Castro', 'Lazaro Reigoza'];

// Office location auto-assigned per agent when an entry form is opened.
// Agents not listed here default to Hialeah Office.
const AGENT_DEFAULT_LOCATION = {
    'Jorge Castro': 'Homestead Location',
    'Uriel Rendon': 'Boca Raton'
};
function getAgentDefaultLocation(agent) {
    return AGENT_DEFAULT_LOCATION[agent] || 'Hialeah Office';
}

// One-time rename migration: the "Franchise" office is now "Homestead
// Location". Idempotent — only rewrites entries still on the old name, and
// persists through the localStorage.setItem override so the cloud copy is
// updated too. Safe to call on every load.
function migrateLocationNames() {
    try {
        const data = JSON.parse(localStorage.getItem('binderData')) || [];
        let changed = 0;
        data.forEach(e => {
            if (e && e.location === 'Franchise') { e.location = 'Homestead Location'; changed++; }
        });
        // Expirations worked out from the wrong term (see UIBTerm).
        if (window.UIBTerm) changed += window.UIBTerm.fixList(data);
        if (changed > 0) {
            localStorage.setItem('binderData', JSON.stringify(data));
            allData = data;
        }
        return changed;
    } catch (e) { return 0; }
}

function getAllAgents() {
    // Every agent the app knows: the built-in roster, the Agent Management
    // profiles and the sign-in records -- the same people the Agent
    // Management screen lists. Agent dropdowns everywhere use this.
    //
    // This used to return the Agent Management profiles ALONE whenever at
    // least one existed, falling back to the built-in roster only while there
    // were none. So saving the first full profile (one new agent) silently
    // dropped every other agent from every dropdown. Names scraped from old
    // binder entries are still left out on purpose.
    const names = new Set();
    const add = (n) => { n = String(n == null ? '' : n).trim(); if (n && n !== 'Admin') names.add(n); };
    AGENTS.forEach(add);
    try { Object.values((window.UIBAuth && UIBAuth.KNOWN_AGENTS) || {}).forEach(add); } catch (e) {}
    try { Object.keys(JSON.parse(localStorage.getItem('agentMasterData')) || {}).forEach(add); } catch (e) {}
    try { Object.keys(JSON.parse(localStorage.getItem('agentCredentials')) || {}).forEach(add); } catch (e) {}
    return [...names].sort();
}

// An agent's email: their Agent Management profile first, then the sign-in
// record on this device, then the built-in email list. Most agents have no
// full profile, so reading the profile alone leaves them without an email.
function _agentEmailFor(name) {
    const pick = (obj) => String(((obj || {})[name] || {}).email || '').trim().toLowerCase();
    let em = '';
    try { em = pick(JSON.parse(localStorage.getItem('agentMasterData'))); } catch (e) {}
    if (!em) { try { em = pick(JSON.parse(localStorage.getItem('agentCredentials'))); } catch (e) {} }
    if (!em) {
        const known = (window.UIBAuth && UIBAuth.KNOWN_AGENTS) || {};
        em = Object.keys(known).find(e => known[e] === name) || '';
    }
    return em;
}

// Refill an "All Agents" filter from the shared agent list, keeping the
// current choice. For the filters whose options were typed into the page.
function _fillAgentFilter(id) {
    const sel = document.getElementById(id); if (!sel) return;
    const agents = getAllAgents();
    const have = Array.from(sel.options).slice(1).map(o => o.value);
    if (have.length === agents.length && have.every((v, i) => v === agents[i])) return;
    const cur = sel.value;
    sel.innerHTML = '';
    const all = document.createElement('option'); all.value = ''; all.textContent = 'All Agents'; sel.appendChild(all);
    agents.forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = a; sel.appendChild(o); });
    sel.value = agents.includes(cur) ? cur : '';
}

// Initialize credentials — structure: { "Agent Name": { email, password } }
function initializeCredentials() {
    let credentials = JSON.parse(localStorage.getItem('agentCredentials'));

    // Start with empty object if nothing stored yet
    if (!credentials || typeof credentials !== 'object') {
        credentials = {};
    }

    let changed = false;

    // Per-entry migration: fix any individual entry still stored as a plain string
    // — does NOT touch entries that are already in {email, password} format
    Object.keys(credentials).forEach(agent => {
        if (typeof credentials[agent] === 'string') {
            credentials[agent] = { email: '', password: credentials[agent] };
            changed = true;
        }
    });

    // Logins live in Supabase Auth now. Any password still stored here
    // from the old scheme is wiped so it cannot be read on this device.
    Object.keys(credentials).forEach(agent => {
        if (credentials[agent] && credentials[agent].password) { credentials[agent].password = ''; changed = true; }
    });

    // Persist only if something actually changed; use _origSetItem to bypass
    // the Drive-push proxy so we don't push during cold init
    if (changed) {
        _origSetItem('agentCredentials', JSON.stringify(credentials));
    }

    return credentials;
}

// ── Agent Email Login ──────────────────────────────────────────
// Remembered sign-in email. Saved in a cookie as well as localStorage:
// on an iPhone whose site storage is full (the book is large) the
// localStorage write fails, and Safari also clears localStorage for sites
// not visited in 7 days. A failed save must never stop the sign-in.
function _rememberEmail(key, email) {
    try { if (email) localStorage.setItem(key, email); else localStorage.removeItem(key); } catch (e) {}
    try {
        document.cookie = email
            ? key + '=' + encodeURIComponent(email) + '; max-age=' + (400 * 24 * 3600) + '; path=/; SameSite=Lax; Secure'
            : key + '=; max-age=0; path=/; SameSite=Lax; Secure';
    } catch (e) {}
}
function _recalledEmail(key) {
    let v = '';
    try { v = localStorage.getItem(key) || ''; } catch (e) {}
    if (!v) { const m = document.cookie.match(new RegExp('(?:^|; )' + key + '=([^;]*)')); if (m) { try { v = decodeURIComponent(m[1]); } catch (e) {} } }
    return v;
}
// Put the remembered email back in the sign-in box (page load and logout).
function prefillRememberedEmail() {
    const saved = _recalledEmail('rememberedAgentEmail');
    const emailField = document.getElementById('agentLoginEmail');
    const rememberBox = document.getElementById('rememberAgentEmail');
    if (!emailField) return;
    if (saved && !emailField.value) emailField.value = saved;
    if (rememberBox) rememberBox.checked = !!saved;
}
document.addEventListener('DOMContentLoaded', () => setTimeout(prefillRememberedEmail, 0));
window.addEventListener('pageshow', () => setTimeout(prefillRememberedEmail, 0));

function openAgentEmailLogin() {
    // Login form is now inline on loginSection — just ensure it's visible and focused
    showSection('loginSection');
    const saved = _recalledEmail('rememberedAgentEmail');
    const emailField = document.getElementById('agentLoginEmail');
    const passField  = document.getElementById('agentLoginPassword');
    const errEl      = document.getElementById('agentLoginError');
    const rememberBox = document.getElementById('rememberAgentEmail');
    if (emailField) emailField.value = saved;
    if (passField)  passField.value  = '';
    if (errEl)      errEl.style.display = 'none';
    if (rememberBox) rememberBox.checked = !!saved;
    setTimeout(() => {
        if (saved) { passField?.focus(); } else { emailField?.focus(); }
    }, 80);
}

function closeAgentEmailLogin() {
    // No-op — login form is now inline, not a modal
}

function togglePasswordVisibility(inputId, btn) {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    const showing = inp.type === 'text';
    inp.type = showing ? 'password' : 'text';
    const icon = btn.querySelector('i[data-lucide]');
    if (icon) { icon.setAttribute('data-lucide', showing ? 'eye' : 'eye-off'); lucide.createIcons(); }
}

function submitAgentEmailLogin(e) {
    e.preventDefault();
    const email    = document.getElementById('agentLoginEmail').value.trim().toLowerCase();
    const password = document.getElementById('agentLoginPassword').value;
    const errEl    = document.getElementById('agentLoginError');
    const btn      = document.getElementById('loginSignInBtn');
    const showErr  = (msg) => { errEl.textContent = msg; errEl.style.display = 'block'; };
    if (!window.UIBAuth || !window.UIBMfa) { showErr('Sign-in is unavailable: the sign-in scripts did not load.'); return; }
    errEl.style.display = 'none';
    if (btn) { btn.disabled = true; btn.dataset.orig = btn.innerHTML; btn.textContent = 'Signing in…'; }

    UIBMfa.signIn(email, password, document.getElementById('agentEmailLoginForm')).then((user) => {
        const remember = document.getElementById('rememberAgentEmail')?.checked;
        _rememberEmail('rememberedAgentEmail', remember ? email : '');
        document.getElementById('agentLoginPassword').value = '';
        // An administrator whose email is on an agent record lands on their own
        // agent dashboard (with admin visibility); the Admin Access button is
        // the way into the admin console.
        if (user.role === 'admin' && (!user.name || user.name === 'Admin')) { enterAdmin(); return; }
        // The name on the account must be a real agent in Agent Management;
        // otherwise entries would be filed under a name nobody can see.
        // Never lock an agent out over the name: use the roster / built-in
        // email match when there is one, otherwise continue as they are.
        if (!getAllAgents().includes(user.name)) {
            const byEmail = _agentNameForEmail(user.email);
            if (byEmail) { user.name = byEmail; UIBAuth.adoptName(byEmail); }
        }
        showAgentSection(user.name);
        loadFromSheet().then(() => {
            loadAgentData();
            populateAgentFilter();
            generateBinderNumber();
        });
    }).catch((err) => {
        const m = String(err && err.message || '');
        showErr(/invalid login credentials/i.test(m) ? 'Incorrect email or password. Please try again.' : m || 'Sign-in failed. Please try again.');
    }).finally(() => {
        if (btn) { btn.disabled = false; btn.innerHTML = btn.dataset.orig || 'Sign In'; refreshIcons(); }
    });
}

// Forgot password: Supabase emails a reset link to the address on the account.
function sendPasswordReset() {
    const email = (document.getElementById('agentLoginEmail')?.value || '').trim().toLowerCase();
    const errEl = document.getElementById('agentLoginError');
    if (!email) { errEl.textContent = 'Type your email address first, then press Forgot password.'; errEl.style.display = 'block'; return; }
    UIBAuth.resetPasswordEmail(email).then(() => {
        errEl.style.background = '#ecfdf5'; errEl.style.color = '#065f46'; errEl.style.borderColor = '#6ee7b7';
        errEl.textContent = 'If that address has an account, a reset link is on its way.'; errEl.style.display = 'block';
    }).catch((err) => { errEl.textContent = err.message || 'Could not send the reset email.'; errEl.style.display = 'block'; });
}

// Signed-in user changes their own password (user menu).
async function changeMyPassword() {
    if (!window.UIBAuth || !UIBAuth.isSignedIn()) { alert('Sign in first.'); return; }
    const p1 = prompt('New password (at least 10 characters):');
    if (p1 == null) return;
    if (p1.length < 10) { alert('Use at least 10 characters.'); return; }
    const p2 = prompt('Type the new password again:');
    if (p1 !== p2) { alert('The passwords do not match.'); return; }
    try { await UIBAuth.changePassword(p1); alert('Password changed.'); }
    catch (e) { alert('Could not change password: ' + (e.message || e)); }
}

function enterAdmin() {
    currentUser = 'Admin';
    currentRole = 'admin';
    try { sessionStorage.setItem('uibCurrentUser', 'Admin'); } catch (e) {}
    closeAdminLoginModal();
    showSection('adminSection');
    loadFromSheet().then(() => loadAdminDashboard());
}

// ── Credential Manager (Admin) ─────────────────────────────────
function openCredentialManager() {
    // Close any open modals
    document.getElementById('agentManagementModal')?.classList.remove('active');
    document.getElementById('credentialManagerModal')?.classList.remove('active');
    // Navigate to the credentials page section
    showSection('credentialsSection');
    renderCredentialListPage();
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateSection(document.getElementById('credentialsSection'));
}

function closeCredentialManager() {
    // Legacy — now just goes back to admin
    showSection('adminSection');
    refreshIcons();
}

function renderCredentialList() {
    const container = document.getElementById('credentialList');
    if (!container) return;
    container.innerHTML = `<div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:16px 18px;color:#3730a3;font-size:14px;line-height:1.5;">
        <b>Logins are managed in Supabase Auth.</b> Agent accounts, passwords and admin rights are created and reset in the
        Supabase dashboard (Authentication ▸ Users) or with <code>scripts/create_auth_users.mjs</code>. Passwords are never stored in the app.
        Each agent can change their own password from the user menu.</div>`;
}

// ── Login accounts (Supabase Auth), managed through the admin-users function ──
const ADMIN_USERS_FN = SUPABASE_URL + '/functions/v1/admin-users';
const ADMIN_USERS_MISSING = 'The admin-users function is not deployed yet. In Supabase ▸ Edge Functions, deploy supabase/functions/admin-users/index.ts as "admin-users".';
async function _adminUsers(action, extra) {
    // A function that is not deployed fails the browser's CORS preflight
    // (Supabase answers it with a 404), so it surfaces as a network error,
    // not as a readable 404 response.
    let res;
    try {
        res = await fetch(ADMIN_USERS_FN, {
            method: 'POST',
            headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ action }, extra || {}))
        });
    } catch (e) {
        throw new Error(navigator.onLine === false ? 'You are offline.' : 'Could not reach the admin-users function. ' + ADMIN_USERS_MISSING);
    }
    let data = null; try { data = await res.json(); } catch (e) {}
    if (res.status === 404) throw new Error(ADMIN_USERS_MISSING);
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
}
const _esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CRED_LEVELS = [['executive', 'Executive Admin'], ['admin', 'Admin'], ['agent', 'User']];
let _credCanEdit = false;
async function renderCredentialListPage() {
    const container = document.getElementById('credentialListPage');
    if (!container) return;
    container.innerHTML = '<div style="color:var(--gray-500);font-size:14px;padding:12px 0;">Loading users…</div>';
    let users = [], me = {};
    try { const r = await _adminUsers('list'); users = r.users || []; me = r.me || {}; }
    catch (e) {
        container.innerHTML = `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:16px 18px;color:#991b1b;font-size:14px;line-height:1.5;"><b>Could not load users.</b> ${_esc(e.message || e)}</div>`;
        return;
    }
    // Only Executive Admins change anything; Admins see the list read-only.
    _credCanEdit = !!me.canEdit;
    const addBtn = document.getElementById('credAddUserBtn');
    if (addBtn) addBtn.style.display = _credCanEdit ? '' : 'none';
    const agents = getAllAgents();
    const master = (() => { try { return JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) { return {}; } })();
    const byEmail = {}; Object.keys(master).forEach((n) => { const em = (master[n] && master[n].email || '').toLowerCase(); if (em) byEmail[em] = n; });
    // Compare on each agent's known email (profile, sign-in record or built-in
    // list), not the profile alone: most agents have no full profile, and an
    // empty email would flag every one of them as having no login.
    const missing = agents.filter((n) => { const em = _agentEmailFor(n); return !users.some((u) => (em && String(u.email).toLowerCase() === em) || u.agent_name === n || _agentNameForEmail(u.email) === n); });
    const fmt = (iso) => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
    const rank = { executive: 0, admin: 1, agent: 2 };
    users.sort((a, b) => (rank[a.role] - rank[b.role]) || String(a.agent_name || a.email).localeCompare(String(b.agent_name || b.email)));
    const badge = (lv) => { const t = { executive: ['#ede9fe', '#5b21b6'], admin: ['#dbeafe', '#1e40af'], agent: ['#f1f5f9', '#475569'] }[lv] || ['#f1f5f9', '#475569'];
        return `<span style="background:${t[0]};color:${t[1]};border-radius:999px;padding:3px 10px;font-size:11.5px;font-weight:700;white-space:nowrap;">${(CRED_LEVELS.find((l) => l[0] === lv) || [0, 'User'])[1]}</span>`; };
    const sel = 'padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;';
    const isMe = (u) => String(u.email).toLowerCase() === String(me.email || '').toLowerCase();
    const rows = users.map((u) => {
        const linked = u.agent_name || byEmail[String(u.email).toLowerCase()] || _agentNameForEmail(u.email) || '';
        const nameCell = _credCanEdit
            ? `<input value="${_esc(linked)}" list="credAgentNames" placeholder="Full name" onchange="credSetName('${_esc(u.id)}', this.value)" style="${sel}width:170px;">`
            : `<span style="font-weight:600;">${_esc(linked || '—')}</span>`;
        const roleCell = _credCanEdit && !isMe(u)
            ? `<select onchange="credSetRole('${_esc(u.id)}', this.value, '${_esc(u.email)}')" style="${sel}">${CRED_LEVELS.map(([v, l]) => `<option value="${v}"${u.role === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`
            : badge(u.role) + (isMe(u) ? ' <span style="font-size:11px;color:var(--gray-400);">(you)</span>' : '');
        const actions = _credCanEdit ? `
                <button class="btn-primary btn-sm" onclick="credSetPassword('${_esc(u.id)}','${_esc(u.email)}')">Reset password</button>
                ${u.mfa ? `<button class="btn-secondary btn-sm" onclick="credClearMfa('${_esc(u.id)}','${_esc(u.email)}')">Clear 2-step</button>` : ''}
                ${isMe(u) ? '' : `<button class="btn-danger btn-sm" onclick="credDelete('${_esc(u.id)}','${_esc(u.email)}')">Remove</button>`}`
            : '<span style="font-size:12px;color:var(--gray-400);">View only</span>';
        return `<tr>
            <td>${nameCell}</td>
            <td style="font-weight:600;">${_esc(u.email)}${u.confirmed ? '' : ' <span style="font-size:11px;color:#b45309;font-weight:700;">(unconfirmed)</span>'}</td>
            <td>${roleCell}</td>
            <td style="font-size:12px;color:var(--gray-500);">${fmt(u.last_sign_in_at)}</td>
            <td style="font-size:12px;">${u.mfa ? '<span style="color:#166534;font-weight:700;">✓ on</span>' : '<span style="color:#b45309;">not set up</span>'}</td>
            <td style="white-space:nowrap;">${actions}</td></tr>`;
    }).join('');
    let mfaOn = false; try { mfaOn = await UIBAuth.getMfaRequired(); } catch (e) {}
    container.innerHTML = `
        <datalist id="credAgentNames">${agents.map((n) => `<option value="${_esc(n)}">`).join('')}</datalist>
        ${_credCanEdit ? '' : '<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:10px 16px;color:#1e40af;font-size:13px;margin-bottom:14px;"><b>View only.</b> Only Executive Admins can add users or change roles and passwords.</div>'}
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:${mfaOn ? '#ecfdf5' : '#f3f4f6'};border:1px solid ${mfaOn ? '#6ee7b7' : '#d1d5db'};border-radius:12px;padding:12px 16px;margin-bottom:14px;">
            <div style="font-size:13px;"><b>2-step verification: ${mfaOn ? 'ON' : 'OFF'}</b><div style="color:var(--gray-500);margin-top:2px;">${mfaOn ? 'Every sign-in needs a 6-digit code from an authenticator app. Accounts without one set it up at their next sign-in.' : 'Sign-in is email + password only. Turn on when everyone is ready; agents set up an authenticator app at their next sign-in.'}</div></div>
            ${_credCanEdit ? `<button class="${mfaOn ? 'btn-danger' : 'btn-success'} btn-sm" onclick="credToggleMfa(${mfaOn ? 'false' : 'true'})">${mfaOn ? 'Turn off' : 'Turn on'}</button>` : ''}
        </div>
        ${missing.length && _credCanEdit ? `<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:12px;padding:12px 16px;color:#92400e;font-size:13px;margin-bottom:14px;"><b>No login yet:</b> ${missing.map(_esc).join(', ')}. Press <b>Add User</b> to create one.</div>` : ''}
        <div class="table-container" style="overflow-x:auto;"><table style="width:100%;min-width:980px;">
            <thead><tr><th>Name</th><th>Email (login)</th><th>Role</th><th>Last sign-in</th><th>2-step</th><th>Actions</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="6" class="no-data">No users yet. Press Add User.</td></tr>'}</tbody>
        </table></div>
        <p style="font-size:12px;color:var(--gray-500);margin-top:12px;">Roles: <b>Executive Admin</b> — everything, including managing users. <b>Admin</b> — admin screens, view users. <b>User</b> — their own work. A role change applies the next time that person opens or refreshes the app. Passwords are never shown or stored in the app.</p>`;
    refreshIcons();
}
async function credSetName(id, name) { try { await _adminUsers('setName', { id, agent_name: String(name || '').trim() }); } catch (e) { alert(e.message || e); renderCredentialListPage(); } }
async function credToggleMfa(on) {
    if (!confirm(on ? 'Turn ON 2-step verification for every account? From the next sign-in, each person scans a QR code with an authenticator app and enters a 6-digit code.' : 'Turn OFF 2-step verification? Sign-in goes back to email + password only.')) return;
    try { await UIBAuth.setMfaRequired(on); if (window.UIBAudit) UIBAudit.log('mfa_setting', on ? 'on' : 'off'); renderCredentialListPage(); }
    catch (e) { alert(e.message || e); }
}
async function credSetRole(id, role, email) {
    const label = (CRED_LEVELS.find((l) => l[0] === role) || [0, 'User'])[1];
    if (!confirm('Make ' + (email || 'this user') + ' a ' + label + '?')) { renderCredentialListPage(); return; }
    try { await _adminUsers('setRole', { id, role }); if (window.UIBAudit) UIBAudit.log('cred_set_role', role, { id }); renderCredentialListPage(); }
    catch (e) { alert(e.message || e); renderCredentialListPage(); }
}
async function credSetPassword(id, email) {
    const p1 = prompt('New password for ' + email + ' (at least 10 characters):'); if (p1 == null) return;
    if (p1.length < 10) { alert('Use at least 10 characters.'); return; }
    try { await _adminUsers('setPassword', { id, password: p1 }); if (window.UIBAudit) UIBAudit.log('cred_reset_password', email); alert('Password set. Give it to the agent; they can change it after signing in.'); }
    catch (e) { alert(e.message || e); }
}
async function credClearMfa(id, email) {
    if (!confirm('Clear 2-step verification for ' + email + '? They will set up a new authenticator on their next sign-in.')) return;
    try { await _adminUsers('clearMfa', { id }); renderCredentialListPage(); } catch (e) { alert(e.message || e); }
}
async function credDelete(id, email) {
    if (!confirm('Remove the login for ' + email + '? Their entries stay in the book; only the sign-in is removed.')) return;
    if (prompt('Type REMOVE to confirm removing ' + email + '.') !== 'REMOVE') return;
    try { await _adminUsers('delete', { id }); if (window.UIBAudit) UIBAudit.log('cred_delete', email); renderCredentialListPage(); } catch (e) { alert(e.message || e); }
}

function autoSaveCredential(agent) {
    const key   = agent.replace(/\s+/g, '_');
    const email = document.getElementById(`page_cred_email_${key}`)?.value.trim() || '';
    const pass  = document.getElementById(`page_cred_pass_${key}`)?.value.trim() || '';

    const credentials = JSON.parse(localStorage.getItem('agentCredentials')) || {};
    credentials[agent] = { email, password: pass };
    localStorage.setItem('agentCredentials', JSON.stringify(credentials));
    driveSet('agentCredentials', credentials);

    // Flash the ✓ Saved indicator
    const status = document.getElementById(`cred_status_${key}`);
    if (status) {
        status.style.opacity = '1';
        clearTimeout(status._hideTimer);
        status._hideTimer = setTimeout(() => { status.style.opacity = '0'; }, 2000);
    }
}

function openAddCredentialModal() {
    const m = document.getElementById('addCredentialModal');
    m.classList.add('active');
    // Agent picker from the roster; email prefills from the agent's record.
    const sel = document.getElementById('newCredAgent');
    const master = (() => { try { return JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) { return {}; } })();
    const dl = document.getElementById('newCredAgentList');
    if (dl) dl.innerHTML = getAllAgents().map((n) => `<option value="${_esc(n)}">`).join('');
    sel.value = '';
    sel.oninput = () => { const em = (typeof _agentEmailFor === 'function') ? _agentEmailFor(sel.value) : ((master[sel.value] || {}).email || ''); if (em) document.getElementById('newCredEmail').value = em; };
    const rs = document.getElementById('newCredRole'); if (rs) rs.value = 'agent';
    document.getElementById('newCredEmail').value = '';
    document.getElementById('newCredPassword').value = '';
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    refreshIcons();
}

function closeAddCredentialModal() {
    document.getElementById('addCredentialModal').classList.remove('active');
}

async function submitAddCredential(e) {
    e.preventDefault();
    const agent = document.getElementById('newCredAgent').value.trim();
    const email = document.getElementById('newCredEmail').value.trim().toLowerCase();
    const pass  = document.getElementById('newCredPassword').value;
    const role  = document.getElementById('newCredRole') ? document.getElementById('newCredRole').value : 'agent';
    if (!agent || !email || !pass) { alert('Fill in the name, email and password.'); return; }
    if (pass.length < 10) { alert('Use a password of at least 10 characters.'); return; }
    const btn = e.target.querySelector('button[type="submit"]'); if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }
    try {
        await _adminUsers('create', { email, password: pass, agent_name: agent, role });
        if (window.UIBAudit) UIBAudit.log('cred_create', email, { agent, role });
        // Keep the roster's email in step so the match works everywhere.
        try { const master = JSON.parse(localStorage.getItem('agentMasterData')) || {}; if (master[agent] && master[agent].email !== email) { master[agent].email = email; localStorage.setItem('agentMasterData', JSON.stringify(master)); } } catch (err) {}
        closeAddCredentialModal();
        renderCredentialListPage();
        alert('User created for ' + agent + '. Give them the email and password; they can change the password after signing in.');
    } catch (err) { alert(err.message || err); }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="save"></i> Save'; refreshIcons(); } }
}

function saveAgentCredential(agent) {
    const key   = agent.replace(/\s+/g, '_');
    const email = document.getElementById(`cred_email_${key}`)?.value.trim() || '';
    const pass  = document.getElementById(`cred_pass_${key}`)?.value.trim() || '';

    if (!email || !pass) {
        alert('Please enter both email and password.');
        return;
    }

    const credentials = JSON.parse(localStorage.getItem('agentCredentials')) || {};
    credentials[agent] = { email, password: pass };
    localStorage.setItem('agentCredentials', JSON.stringify(credentials));
    driveSet('agentCredentials', credentials);
    alert(`✓ Credentials saved for ${agent}`);
}

// Render all <i data-lucide> tags into SVGs (call after any DOM update)
function refreshIcons() {
    if (window.lucide) window.lucide.createIcons();
}

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    initializeCommissionData();
    initializeCarrierData();
    binderInitDB(); // IndexedDB for AMS file system (shared with ams.html)
    refreshAllCarrierDropdowns();
    initializeAgentData();
    initializeCommissionStatements();
    setTodayDate();

    // Storage meter. The book is saved plain first and compressed in the
    // background a few seconds later (storage-codec.js), so a reading taken
    // at page load can say 100%+ for a browser that is really ~10% full.
    // Measure once the compression has had time to run, re-measure whenever
    // it finishes or every minute, and take the warning down when it clears.
    let _compactedLogs = false;
    function _updateStorageWarning() {
        try {
            // Measure what is actually on disk: storage-codec.js keeps the big
            // keys compressed, so getItem() lengths would overstate usage.
            let chars = 0;
            if (window.uibStorageCodec) chars = window.uibStorageCodec.usageChars();
            else for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); chars += k.length + (localStorage.getItem(k) || '').length; }
            if (window.uibStorageCodec && window.uibStorageCodec.busy()) return;   // a compression is still running; it re-checks when done
            if (chars > 4200000 && !_compactedLogs && typeof compactVerificationLogs === 'function') {
                _compactedLogs = true;
                compactVerificationLogs().then(did => { if (did) console.info('Compacted verification-log signatures to free browser storage.'); });
            }
            // Never let a full browser fail silently again: past 80% of Chrome's
            // 5M-character cap, say so on screen until it is back under.
            let el = document.getElementById('uibStorageWarn');
            if (chars > 4000000) {
                if (!el) {
                    el = document.createElement('div');
                    el.id = 'uibStorageWarn';
                    el.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:2147483646;background:#b45309;color:#fff;padding:10px 16px;text-align:center;font:600 13px system-ui,Arial,sans-serif;box-shadow:0 -2px 10px rgba(0,0,0,.3);';
                    (document.body || document.documentElement).appendChild(el);
                }
                el.textContent = `⚠️ This browser's storage for the Binder Book is ${Math.round(chars / 50000)}% full (${(chars / 1e6).toFixed(2)}M of 5M). Saves will start failing at 100% — please tell your admin.`;
            } else if (el) {
                el.remove();
            }
        } catch (e) {}
    }
    window.addEventListener('uibstoragesettled', _updateStorageWarning);
    setTimeout(_updateStorageWarning, 8000);
    setInterval(_updateStorageWarning, 60000);

    // Agency Commission = Carrier Rate % × Base Premium (auto, readonly)
    // Agent Commission  = (Agency Fee + Agency Commission) × 50% (auto, readonly)
    // Wired for both Personal (no suffix) and Commercial ("Com" suffix) —
    // the Commercial fields simply don't exist on pages without them.
    ['basePremium', 'company', 'lineOfBusiness', 'paymentType', 'policyType'].forEach(id => {
        document.getElementById(id)?.addEventListener('input',  () => autoCalculateCommission());
        document.getElementById(id)?.addEventListener('change', () => autoCalculateCommission());
        document.getElementById(id + 'Com')?.addEventListener('input',  () => autoCalculateCommission('Com'));
        document.getElementById(id + 'Com')?.addEventListener('change', () => autoCalculateCommission('Com'));
    });
    document.getElementById('agencyFee')?.addEventListener('input',  () => calculateAgentCommission());
    document.getElementById('agencyFee')?.addEventListener('change', () => calculateAgentCommission());
    document.getElementById('agencyFeeCom')?.addEventListener('input',  () => calculateAgentCommission('Com'));
    document.getElementById('agencyFeeCom')?.addEventListener('change', () => calculateAgentCommission('Com'));

    refreshIcons();

    if (window.UIBMotion) {
        UIBMotion.animateHeader();
        UIBMotion.addRippleToButtons();
    }

    // Pull credentials from Drive before login — 4 s timeout so a slow/dead
    // Drive never leaves the button permanently disabled.
    initializeCredentials();
    initializeAgentButtons();
    if (window.UIBMotion) UIBMotion.animateAgentCards();

    // If the agent is returning from a standalone entry page (or navigated
    // within this session), skip the login screen and restore their dashboard.
    if (typeof restoreSessionFromStorage === 'function') restoreSessionFromStorage();

    (async () => {
        const loginBtn = document.getElementById('loginSignInBtn');
        const btnOrigHTML = loginBtn ? loginBtn.innerHTML : '';
        if (loginBtn) { loginBtn.disabled = true; loginBtn.innerHTML = 'Loading…'; }

        // Logins are checked by Supabase Auth; nothing to download first.

        if (loginBtn) { loginBtn.disabled = false; loginBtn.innerHTML = btnOrigHTML; refreshIcons(); }

        // Continue syncing all other data in background
        syncFromDrive().then(() => { migrateLocationNames(); refreshIcons(); runDailyCloudBackup(); });
        startAutoSync();
        // Anything saved to this browser only (cloud was unreachable at the
        // time) goes up now, so it is visible on every device.
        if (document.getElementById('agentTable')) {
            setTimeout(() => { binderPushLocalFilesToCloud().catch(() => {}); }, 8000);
        }
    })();
});

function calculateAgentCommission(suffix = '') {
    const fee        = parseFloat(document.getElementById('agencyFee' + suffix)?.value) || 0;
    const commission = parseFloat(document.getElementById('agencyCommission' + suffix)?.value) || 0;
    const total      = fee + commission;
    const hasSecond  = !!(document.getElementById('secondAgent' + suffix)?.value);

    const agentRate   = hasSecond ? 0.25 : 0.50;
    const agentShare  = parseFloat((total * agentRate).toFixed(2));

    const agentField = document.getElementById('agentCommission' + suffix);
    if (agentField) agentField.value = agentShare > 0 ? agentShare : '';

    const label = document.getElementById('agentCommissionLabel' + suffix);
    if (label) label.textContent = hasSecond
        ? '🔒 (Fee + Commission) × 25%'
        : '🔒 (Fee + Commission) × 50%';

    const secondField = document.getElementById('secondAgentCommission' + suffix);
    const secondGroup = document.getElementById('secondAgentCommissionGroup' + suffix);
    if (hasSecond) {
        const secondShare = parseFloat((total * 0.25).toFixed(2));
        if (secondField) secondField.value = secondShare > 0 ? secondShare : '';
        if (secondGroup) secondGroup.style.display = '';
    } else {
        if (secondField) secondField.value = '';
        if (secondGroup) secondGroup.style.display = 'none';
    }
}

function populate2ndAgentDropdown(selectId, selectedValue) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const agents = getAllAgents();
    sel.innerHTML = '<option value="">— None —</option>' +
        agents.map(a => `<option value="${a}"${a === selectedValue ? ' selected' : ''}>${a}</option>`).join('');
}

function autoCalculateCommission(suffix = '') {
    const basePremium = parseFloat(document.getElementById('basePremium' + suffix)?.value) || 0;
    const carrier     = document.getElementById('company' + suffix)?.value;
    const lob         = document.getElementById('lineOfBusiness' + suffix)?.value;
    const paymentType = document.getElementById('paymentType' + suffix)?.value;
    const policyType  = document.getElementById('policyType' + suffix)?.value;
    const breakdown   = document.getElementById('commissionBreakdown' + suffix);
    const commField   = document.getElementById('agencyCommission' + suffix);

    if (basePremium <= 0 || !carrier || !lob || !paymentType) {
        if (commField) commField.value = '';
        if (breakdown) { breakdown.style.display = 'none'; breakdown.textContent = ''; }
        calculateAgentCommission(suffix);
        return;
    }

    const rate = getCommissionRate(carrier, lob, paymentType, policyType);

    if (rate > 0) {
        const agencyComm = parseFloat((basePremium * (rate / 100)).toFixed(2));
        if (commField) commField.value = agencyComm;

        if (breakdown) {
            breakdown.innerHTML = `🔒 $${basePremium.toLocaleString()} × ${rate}% = <strong>$${agencyComm.toLocaleString()}</strong>`;
            breakdown.style.display = 'block';
        }
    } else {
        if (commField) commField.value = '';
        if (breakdown) {
            breakdown.innerHTML = `⚠️ No commission rule found for this carrier / LOB / payment type`;
            breakdown.style.display = 'block';
            breakdown.style.color = '#92400e';
            breakdown.style.background = '#fef3c7';
        }
    }

    calculateAgentCommission(suffix);
}

function getInitials(name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
}

function initializeAgentButtons() {
    const agentList = document.getElementById('agentList');
    if (!agentList) return;
    agentList.innerHTML = '';

    getAllAgents().forEach(agent => {
        const btn = document.createElement('button');
        btn.className = 'agent-btn';
        btn.innerHTML = `
            <div class="agent-avatar">${getInitials(agent)}</div>
            <span>${agent}</span>
        `;
        btn.onclick = () => showAgentLoginModal(agent);
        agentList.appendChild(btn);
    });
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateAgentCards();
}

function showAgentLoginModal(agent) {
    // Navigate to login section and pre-fill the agent's username
    const credentials = JSON.parse(localStorage.getItem('agentCredentials')) || {};
    const cred = credentials[agent] || {};
    const username = cred.email || agent.toLowerCase();
    showSection('loginSection');
    const emailField = document.getElementById('agentLoginEmail');
    const passField  = document.getElementById('agentLoginPassword');
    const errEl      = document.getElementById('agentLoginError');
    if (emailField) emailField.value = username;
    if (passField)  passField.value  = '';
    if (errEl)      errEl.style.display = 'none';
    refreshIcons();
    setTimeout(() => passField?.focus(), 120);
}

function closeAgentLoginModal() {
    document.getElementById('agentLoginModal').classList.remove('active');
}

document.getElementById('agentLoginForm')?.addEventListener('submit', (e) => {
    // Legacy modal: logins now go through the email form on the login screen.
    e.preventDefault();
    closeAgentLoginModal();
    showSection('loginSection');
    document.getElementById('agentLoginEmail')?.focus();
});

function showAgentSection(agent) {
    currentUser = agent;
    currentRole = 'agent';
    // Per-tab marker only; the real session is the Supabase Auth token in
    // sessionStorage (see uib-auth.js). Nothing about the login persists on
    // the device after the tab closes or 30 idle minutes pass.
    try { sessionStorage.setItem('uibCurrentUser', agent); localStorage.removeItem('uibCurrentUser'); } catch (e) {}
    showSection('agentSection');
    {
        const role = (window.UIBAuth && UIBAuth.level && UIBAuth.level() !== 'user') ? UIBAuth.levelLabel() : 'Agent';
        const safe = String(agent).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        document.getElementById('userDisplay').innerHTML = `${safe} <span style="font-size:11px;font-weight:700;background:#dbeafe;color:#1e40af;border-radius:999px;padding:2px 9px;vertical-align:middle;margin-left:6px;">${role}</span>`;
        const av = document.getElementById('agentCardAvatar');
        if (av) av.textContent = String(agent).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
        const sub = document.getElementById('agentCardSub');
        if (sub) { const em = (window.UIBAuth && UIBAuth.user && UIBAuth.user() && UIBAuth.user().email) || ''; sub.textContent = (em ? em + ' · ' : '') + new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
    }
    document.getElementById('agentForm').reset();
    populate2ndAgentDropdown('secondAgent', '');
    setTodayDate();
    generateBinderNumber();
}

// Payments to Carriers — Payment Issue Date defaults to Date Collected + 20
// days. Track the last value we auto-computed so we don't clobber it once
// the agent has manually edited it themselves.
let _lastAutoCarrierIssueDate = '';

function carrierPaymentDateCollectedChanged(suffix = '') {
    const dateCollected = document.getElementById('carrierPaymentDateCollected' + suffix)?.value;
    const issueInput = document.getElementById('carrierPaymentIssueDate' + suffix);
    if (!dateCollected || !issueInput) return;
    if (!issueInput.value || issueInput.value === _lastAutoCarrierIssueDate) {
        const d = new Date(dateCollected + 'T12:00:00');
        d.setDate(d.getDate() + 20);
        const iso = d.toISOString().slice(0, 10);
        issueInput.value = iso;
        _lastAutoCarrierIssueDate = iso;
    }
}

function carrierPaymentIssueDateEdited() {
    // Once the agent types their own date, stop auto-overwriting it.
    _lastAutoCarrierIssueDate = '__manual__';
}

// Live-format a phone input as (XXX) XXX-XXXX while the agent types.
function formatPhoneInput(el) {
    const digits = el.value.replace(/\D/g, '').slice(0, 10);
    let formatted = digits;
    if (digits.length > 6)      formatted = `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`;
    else if (digits.length > 3) formatted = `(${digits.slice(0,3)}) ${digits.slice(3)}`;
    else if (digits.length > 0) formatted = `(${digits}`;
    el.value = formatted;
}

// New Transaction Entry — Personal Lines vs Commercial Lines toggle.
// Commercial Lines is a fully independent copy of every field (own ids,
// suffixed "Com") so the two can be filled out separately. _selectedLineType
// tracks which section is showing/active; saveEntry() reads from that
// section's ids and stores the choice on the entry as lineType.
let _selectedLineType = 'personal';

function selectLineType(type) {
    const personalBtn      = document.getElementById('lineTypeBtnPersonal');
    const commercialBtn    = document.getElementById('lineTypeBtnCommercial');
    const personalFields   = document.getElementById('personalLinesFields');
    const commercialFields = document.getElementById('commercialLinesFields');
    if (!personalBtn || !commercialBtn) return;

    const isPersonal = type === 'personal';
    _selectedLineType = type;

    if (personalFields)   personalFields.style.display   = isPersonal ? '' : 'none';
    if (commercialFields) commercialFields.style.display = isPersonal ? 'none' : '';

    // Disable the hidden section's inputs so its (empty) required fields don't
    // block the form from submitting — native validation and form submission
    // both skip disabled controls. The visible section is re-enabled.
    _setSectionControlsDisabled(personalFields,   !isPersonal);
    _setSectionControlsDisabled(commercialFields,  isPersonal);

    personalBtn.style.background = isPersonal ? 'linear-gradient(135deg,#eff6ff,#dbeafe)' : '#fff';
    personalBtn.style.borderColor = isPersonal ? '#93c5fd' : '#e2e8f0';
    personalBtn.style.color = isPersonal ? '#1e40af' : '#64748b';

    commercialBtn.style.background = isPersonal ? '#fff' : 'linear-gradient(135deg,#fff7ed,#ffedd5)';
    commercialBtn.style.borderColor = isPersonal ? '#e2e8f0' : '#fdba74';
    commercialBtn.style.color = isPersonal ? '#64748b' : '#9a3412';
}

// Enable/disable every form control inside a Line-of-Business section.
// Used to keep the hidden section out of native form validation.
function _setSectionControlsDisabled(container, disabled) {
    if (!container) return;
    container.querySelectorAll('input, select, textarea').forEach(el => { el.disabled = disabled; });
}

// Returns the id suffix for whichever Line of Business section is
// currently active ('Com' for Commercial, '' for Personal).
function _lineTypeSuffix() {
    return (typeof _selectedLineType !== 'undefined' && _selectedLineType === 'commercial') ? 'Com' : '';
}

function setTodayDate(suffix = '') {
    // Capture the exact moment the form is opened in Eastern Time
    const dateStr    = getEasternDateString();      // YYYY-MM-DD — for filtering/grouping
    const displayStr = getEasternDateTimeDisplay();  // "05/22/2026  2:30 PM ET" — shown to agent

    // Hidden field keeps YYYY-MM-DD so all month/year filtering still works
    const hidden = document.getElementById('entryDate' + suffix);
    if (hidden) hidden.value = dateStr;

    // Visible read-only field shows full date + time so agent sees exact open timestamp
    const display = document.getElementById('entryDateDisplay' + suffix);
    if (display) display.value = displayStr;
}

function generateBinderNumber(suffix = '') {
    if (!currentUser) return;

    const year = getEasternYear();
    const agentInitials = currentUser.split(' ').map(n => n[0]).join('').toUpperCase();

    // Count entries for this agent in this year
    const agentEntries = allData.filter(d =>
        d.agent === currentUser &&
        d.entryDate.startsWith(year.toString())
    );

    const count = agentEntries.length + 1;
    const binderNumber = `${agentInitials}-${year}-${String(count).padStart(3, '0')}`;

    const binderField = document.getElementById('binderNumber' + suffix);
    if (binderField) {
        binderField.value = binderNumber;
    }
}

// Admin Login
function showAdminLogin() {
    const modal = document.getElementById('adminLoginModal');
    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);
    document.getElementById('adminPassword').focus();
}

function closeAdminLoginModal() {
    document.getElementById('adminLoginModal').classList.remove('active');
    document.getElementById('adminPassword').value = '';
}

document.getElementById('adminLoginForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email    = (document.getElementById('adminEmail')?.value || '').trim().toLowerCase();
    const password = document.getElementById('adminPassword').value;
    if (!window.UIBAuth) { alert('Sign-in is unavailable: uib-auth.js did not load.'); return; }
    UIBMfa.signIn(email, password, document.getElementById('adminLoginForm')).then((user) => {
        document.getElementById('adminPassword').value = '';
        if (user.role !== 'admin') {
            UIBAuth.signOut();
            alert('This account is not an administrator.');
            return;
        }
        enterAdmin();
    }).catch((err) => {
        alert(/invalid login credentials/i.test(String(err.message)) ? 'Incorrect email or password' : (err.message || 'Sign-in failed'));
        document.getElementById('adminPassword').value = '';
        document.getElementById('adminPassword').focus();
    });
});

function logout() {
    currentUser = null;
    currentRole = null;
    if (window.UIBAuth) UIBAuth.signOut();
    // Clear the session markers so we don't auto-restore straight back in.
    try { sessionStorage.removeItem('uibCurrentUser'); } catch (e) {}
    try { localStorage.removeItem('uibCurrentUser'); } catch (e) {}
    showSection('loginSection');
    initializeAgentButtons();
    prefillRememberedEmail();
}

// When the agent returns to the main app after saving on the standalone entry
// page, the browser may restore this page from the back/forward cache — in that
// case scripts don't re-run, so the dashboard/session wouldn't refresh. Force a
// clean reload on a bfcache restore so init + session restore run normally.
window.addEventListener('pageshow', (e) => {
    if (e.persisted && document.getElementById('agentTable')) {
        window.location.reload();
    }
});

// If the agent already authenticated earlier this browser session (e.g. before
// going to the standalone Daily Sales / Transaction entry page), land them back
// on their dashboard instead of the login screen. sessionStorage is per-session
// and is already trusted by the entry pages, so no re-login is required. Returns
// true if a session was restored. Only runs on the main app (index.html).
function restoreSessionFromStorage() {
    // Guard: only run on the main app. The standalone entry pages load app.js
    // too and ship EMPTY stub #loginSection/#agentSection divs, so check for a
    // real dashboard element (#agentTable) that only exists on index.html.
    if (!document.getElementById('loginSection') || !document.getElementById('agentTable')) return false;

    // Only a live Supabase Auth session counts. The old localStorage marker
    // is ignored (and cleared) so a shared device never opens signed in.
    try { localStorage.removeItem('uibCurrentUser'); } catch (e) {}
    const authUser = (window.UIBAuth && UIBAuth.user()) || null;
    if (!authUser) { try { sessionStorage.removeItem('uibCurrentUser'); } catch (e) {} return false; }
    // Keep whichever view this tab was in (agent dashboard or admin console).
    let savedUser = null; try { savedUser = sessionStorage.getItem('uibCurrentUser'); } catch (e) {}
    if (!savedUser) savedUser = (authUser.role === 'admin' && (!authUser.name || authUser.name === 'Admin')) ? 'Admin' : authUser.name;
    try { sessionStorage.setItem('uibCurrentUser', savedUser); } catch (e) {}

    if (savedUser === 'Admin') {
        currentUser = 'Admin';
        currentRole = 'admin';
        showSection('adminSection');
        if (typeof loadFromSheet === 'function') {
            loadFromSheet().then(() => { loadAdminDashboard(); runDailyCloudBackup(); });
        } else if (typeof loadAdminDashboard === 'function') {
            loadAdminDashboard();
        }
        return true;
    }

    // Only restore a recognized agent; a login linked to an unknown name is
    // ended so it cannot reach the entry pages either.
    const agents = (typeof getAllAgents === 'function') ? getAllAgents() : (typeof AGENTS !== 'undefined' ? AGENTS : []);
    if (!agents.includes(savedUser)) {
        const byEmail = _agentNameForEmail(authUser.email);
        if (byEmail) { savedUser = byEmail; UIBAuth.adoptName(byEmail); } else if (!savedUser) return false;
    }

    showAgentSection(savedUser);
    if (typeof loadFromSheet === 'function') {
        loadFromSheet().then(() => {
            loadAgentData();
            populateAgentFilter();
            generateBinderNumber();
            runDailyCloudBackup();
        });
    } else {
        loadAgentData();
        populateAgentFilter();
        generateBinderNumber();
    }
    return true;
}

// UI Navigation
let _ackChecked = false;
function showSection(sectionId) {
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    const el = document.getElementById(sectionId);
    el.classList.add('active');
    // Yearly confidentiality & security acknowledgment (GLBA training record).
    if (sectionId !== 'loginSection' && !_ackChecked && window.UIBAudit && window.UIBAuth && UIBAuth.isSignedIn()) { _ackChecked = true; UIBAudit.requireAck(); }
    if (window.UIBMotion) {
        UIBMotion.animateSection(el);
        UIBMotion.animateUserInfoBar(el);
        UIBMotion.addRippleToButtons();
    }
}

// Form Handling
document.getElementById('agentForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveEntry();
});

// When the Save button is pressed but a required field is empty, the browser
// silently blocks submission (only a small native bubble on the first field),
// which reads as "the Save button doesn't work." Surface a clear message that
// names the missing field(s) and jumps to the first one.
(function wireAgentFormValidationFeedback() {
    const form = document.getElementById('agentForm');
    if (!form) return;
    const labelFor = el => {
        const fg = el.closest('.form-group');
        const lbl = fg ? fg.querySelector('label') : null;
        return ((lbl && lbl.textContent) || el.getAttribute('placeholder') || el.id || 'a field')
            .replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    };
    form.addEventListener('invalid', (e) => {
        // Suppress the default per-field bubble; we show one combined message.
        e.preventDefault();
        // The 'invalid' event fires once per invalid control — act only once.
        if (form._invalidHandling) return;
        form._invalidHandling = true;
        setTimeout(() => { form._invalidHandling = false; }, 50);

        const invalids = [...form.querySelectorAll(':invalid')].filter(el => el.offsetParent !== null);
        const first = invalids[0];
        if (!first) return;
        const names = [...new Set(invalids.map(labelFor))];
        if (typeof claudeShowToast === 'function') {
            claudeShowToast('⚠ Please fill in required field' + (names.length > 1 ? 's' : '') +
                ': ' + names.join(', '), 'warn');
        }
        first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); }
        first.style.transition = 'box-shadow .3s, border-color .3s';
        first.style.boxShadow = '0 0 0 3px rgba(220,38,38,.28)';
        first.style.borderColor = '#dc2626';
        setTimeout(() => { first.style.boxShadow = ''; first.style.borderColor = ''; }, 4000);
    }, true);
})();

document.getElementById('editForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    updateEntry();
});

function toTitleCase(str) {
    if (!str) return str;
    return str.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

// Clears the required-highlight on the Documentation Status section as soon
// as the agent checks at least one box.
function docStatusUpdate() {
    ['docStatusSection', 'docStatusSectionCom'].forEach(id => {
        const section = document.getElementById(id);
        if (!section) return;
        const anyChecked = section.querySelectorAll('.doc-status-cb:checked').length > 0;
        const box = section.firstElementChild;
        if (box && anyChecked) box.style.boxShadow = '';
    });
}

async function saveEntry() {
    // Personal Lines and Commercial Lines are two fully independent sets of
    // fields (Commercial's ids all carry a "Com" suffix) — read from
    // whichever one is currently selected/visible.
    const sfx = typeof _lineTypeSuffix === 'function' ? _lineTypeSuffix() : '';
    const gid = id => document.getElementById(id + sfx);

    // Documentation Status — required on the daily-sales entry form. Personal
    // and Commercial each have their own section (Commercial adds a free-text
    // "Other"). Enforced only when the active section is present and visible;
    // forms without it (e.g. the main binder-book entry form) skip it.
    let documentationStatus = [];
    const _docSection = document.getElementById('docStatusSection' + sfx);
    if (_docSection && _docSection.offsetParent !== null) {
        const _checked = [..._docSection.querySelectorAll('.doc-status-cb:checked')].map(cb => cb.value);
        const _otherEl = _docSection.querySelector('.doc-status-other');
        const _warn = msg => {
            if (typeof claudeShowToast === 'function') claudeShowToast('⚠ ' + msg, 'warn');
            else alert(msg);
        };
        const _flash = el => {
            if (!el) return;
            _docSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.style.transition = 'box-shadow .3s, border-color .3s';
            el.style.boxShadow = '0 0 0 3px rgba(220,38,38,.28)';
            setTimeout(() => { el.style.boxShadow = ''; }, 4000);
        };
        documentationStatus = _checked.filter(v => v !== 'Other');
        if (_checked.includes('Other')) {
            const _otherText = _otherEl ? _otherEl.value.trim() : '';
            if (!_otherText) {
                _warn('Please describe the "Other" documentation item.');
                _flash(_otherEl || _docSection.firstElementChild);
                return;
            }
            documentationStatus.push('Other: ' + _otherText);
        }
        if (documentationStatus.length === 0) {
            _warn('Please select at least one item under Documentation Status.');
            _flash(_docSection.firstElementChild);
            return;
        }
    }

    const entry = {
        id: Date.now(),
        agent: recordAgentFor(currentUser),
        customerName: toTitleCase(gid('customerName').value),
        documentationStatus,
        contactName: toTitleCase(gid('contactName').value),
        source: gid('source').value,
        referredBy: toTitleCase(gid('referredBy').value),
        giftCard: !!(gid('giftCard') && gid('giftCard').checked),
        customerPhone: gid('customerPhone')?.value || '',
        customerEmail: gid('customerEmail')?.value || '',
        policyType: gid('policyType').value,
        lineOfBusiness: gid('lineOfBusiness').value,
        company: gid('company').value,
        mga: gid('mga').value,
        premiumFinance: gid('premiumFinance')?.value || '',
        down: parseFloat(gid('down').value) || 0,
        agencyFee: parseFloat(gid('agencyFee').value) || 0,
        basePremium: parseFloat(gid('basePremium').value),
        agencyCommission: parseFloat(gid('agencyCommission').value) || 0,
        totalPremium: parseFloat(gid('totalPremium').value),
        paymentType: gid('paymentType').value,
        paymentMethod2: gid('paymentMethod2').value,
        policyNumber: gid('policyNumber').value,
        binderNumber: gid('binderNumber').value,
        entryDate: gid('entryDate').value,
        entryDateDisplay: gid('entryDateDisplay')?.value || '',
        effDate: gid('effDate').value,
        term: gid('term').value,
        location: document.getElementById('salesLocationSelect')?.value || _selectedSalesLocation || '',
        lineType: typeof _selectedLineType !== 'undefined' ? _selectedLineType : 'personal',
        carrierPaymentTotal: parseFloat(gid('carrierPaymentTotal')?.value) || 0,
        carrierPaymentDateCollected: gid('carrierPaymentDateCollected')?.value || '',
        carrierPaymentIssueDate: gid('carrierPaymentIssueDate')?.value || '',
        drivers: collectDriverRows(sfx),
        vehicles: collectVehicleRows(sfx),
        timestamp: getEasternTimestamp(),
        secondAgent: gid('secondAgent')?.value || ''
    };
    const hasSecond = !!entry.secondAgent;
    const commBase  = entry.agencyFee + entry.agencyCommission;
    entry.agentCommissionShare     = parseFloat((commBase * (hasSecond ? 0.25 : 0.50)).toFixed(2));
    entry.secondAgentCommission    = hasSecond ? parseFloat((commBase * 0.25).toFixed(2)) : 0;

    // Homeowner policies capture the insured property instead of drivers/vehicles.
    // Property fields live in the personal-lines section (no id suffix).
    if (isHomeownerLOB(entry.lineOfBusiness)) {
        const propVal = id => (document.getElementById(id)?.value || '').trim();
        entry.propertyAddress   = propVal('propertyAddress');
        entry.propertyUnit      = propVal('propertyUnit');
        entry.propertyCity      = propVal('propertyCity');
        entry.propertyState     = propVal('propertyState').toUpperCase();
        entry.propertyZip       = propVal('propertyZip');
        entry.propertyYearBuilt = propVal('propertyYearBuilt');
        entry.drivers  = [];
        entry.vehicles = [];
    }

    // Infinity and Kemper do not write Homeowners policies.
    if (isRestrictedHomeownerCarrier(entry.company) && isHomeownerLOB(entry.lineOfBusiness)) {
        alert(`⚠️ ${entry.company} does not write Homeowners policies. Please choose a different carrier or a non-Homeowners Line of Business.`);
        return;
    }

    // Duplicate guard — block if same agent + customer + policy# + company + date already exists
    const isDupe = allData.some(d =>
        d.agent === entry.agent &&
        d.customerName === entry.customerName &&
        d.policyNumber === entry.policyNumber &&
        d.company === entry.company &&
        d.entryDate === entry.entryDate
    );
    if (isDupe) {
        alert('⚠️ Duplicate entry detected — an entry with the same customer, policy #, company, and date already exists. Entry was not saved.');
        return;
    }

    // Same policy # already in the book (any agent) — almost always a duplicate.
    const _pn = v => String(v || '').replace(/[^0-9a-z]/gi, '').toUpperCase();
    const samePol = _pn(entry.policyNumber) && allData.find(d => _pn(d.policyNumber) === _pn(entry.policyNumber) && (d.company || '').toLowerCase() === (entry.company || '').toLowerCase() && !/^rewrite|renew a-?b/i.test(entry.policyType || ''));
    if (samePol && !/renew/i.test(entry.policyType || '') &&
        !confirm(`⚠️ Policy #${entry.policyNumber} (${entry.company}) is already in the book for ${samePol.customerName} under ${samePol.agent || 'another agent'} (entered ${samePol.entryDate || '—'}).\n\nThis looks like a DUPLICATE. Save it anyway?`)) return;

    // Rewrite / Renew A-B of a client already on file (possibly under another
    // agent): link it to the old policy and cancel the old one so the client
    // does not end up with two active policies for the same coverage.
    if (/^rewrite|renew a-?b/i.test(entry.policyType || '')) {
        const old = _findPolicyBeingRewritten(entry);
        if (old && confirm(`${entry.customerName} already has an active ${old.lineOfBusiness || ''} policy:\n\n${old.company || '—'} #${old.policyNumber || '—'} · agent ${old.agent || '—'} · exp ${old.expirationDate || '—'}\n\nIs this ${entry.company} policy replacing it?\nOK = mark the old policy Cancelled (Rewritten with Another Carrier) effective ${entry.effDate || 'today'}.\nCancel = keep both.`)) {
            const eff = entry.effDate || new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
            const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
            old.cancellationDate = eff;
            old.cancelReason     = 'Rewritten with Another Carrier';
            old.cancelNotes      = `Rewritten to ${entry.company}${entry.policyNumber ? ' #' + entry.policyNumber : ''} by ${entry.agent}`;
            old.policyStatus     = eff > today ? 'Pending Cancellation' : 'Cancelled';
            old.memos = [...(Array.isArray(old.memos) ? old.memos : []), { at: new Date().toISOString(), by: currentUser || entry.agent,
                text: `${eff > today ? 'Cancellation scheduled' : 'Policy cancelled'} effective ${eff} — rewritten to ${entry.company} by ${entry.agent}` }];
            old.updatedAt = Date.now();
            entry.rewrittenFromId = old.id;
            entry.rewrittenFromAgent = old.agent || '';
            // Rewrites stay with the client's original agent; the person who
            // processed it is kept as reportedBy (counts toward flat processing fees).
            if (old.agent && old.agent !== entry.agent) { entry.reportedBy = entry.agent; entry.agent = old.agent; }
            entry.renewalOfPolicy = old.policyNumber || '';
            try { vaultEntry(old); } catch (e) {}
        }
    }

    allData.push(entry);
    vaultEntry(entry);   // own cloud backup of this entry, independent of the book sync
    // The wrapped setItem stores locally THEN pushes to the cloud. When this
    // browser is out of room the local write throws and the push never ran —
    // the entry was simply lost and the Save button looked broken. Free room
    // and retry; failing that, push to the cloud directly and say so.
    let storedLocally = _lsSetSafe('binderData', JSON.stringify(allData));
    if (!storedLocally) {
        await compactVerificationLogs();
        // The auto-sync may have reloaded allData from storage during that
        // await — make sure the new entry is still in it before retrying.
        if (!allData.some(d => d.id === entry.id)) allData.push(entry);
        storedLocally = _lsSetSafe('binderData', JSON.stringify(allData));
    }
    if (!storedLocally) {
        let cloudOk = false;
        try { cloudOk = await driveSet('binderData', allData); } catch (err) { cloudOk = false; }
        if (!cloudOk) {
            allData = allData.filter(d => d.id !== entry.id);
            alert('❌ Entry NOT saved: this browser\'s storage is full and the cloud could not be reached.\n\nPlease tell your admin right away — browser storage for the Binder Book is at its limit.');
            return;
        }
        alert('⚠️ Saved to the cloud, but this browser\'s storage is full so the entry may not appear on this device until storage is freed.\n\nPlease tell your admin: browser storage for the Binder Book is at its limit.');
    }

    // Auto-sync this entry's contact info to AMS (drivers, vehicles, agent, etc.)
    syncEntryToAMS(entry);

    // Calculate and store commission based on base premium
    const premium     = entry.basePremium;
    const carrier     = entry.company;
    const lob         = entry.lineOfBusiness;
    const paymentType = entry.paymentType || 'Monthly Paid';
    const policyType  = entry.policyType  || 'New';
    const agent       = entry.agent;

    const rate = getCommissionRate(carrier, lob, paymentType, policyType);

    if (rate > 0) {
        const commission = calculateCommission(premium, rate, entry.agencyFee || 0);
        const month = new Date(entry.entryDate + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
        const carrierType = paymentType === 'Monthly Paid' ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers';

        // Load current commission data
        let commData = JSON.parse(localStorage.getItem('commissionData')) || {};

        // Initialize structures if needed
        if (!commData[agent]) {
            commData[agent] = {
                monthlyPaidCommissionCarriers: {},
                grossPaidCarriers: {}
            };
        }

        if (!commData[agent][carrierType]) {
            commData[agent][carrierType] = {};
        }

        if (!commData[agent][carrierType][carrier]) {
            commData[agent][carrierType][carrier] = {};
        }

        // Accumulate into same carrier/month bucket (multiple policies → sum)
        const existing = commData[agent][carrierType][carrier][month];
        if (existing) {
            existing.amount   = parseFloat((existing.amount + commission).toFixed(2));
            existing.premium  = parseFloat((existing.premium + premium).toFixed(2));
            // Merge LOB label if different
            if (existing.lob && existing.lob !== lob && !existing.lob.includes(lob)) {
                existing.lob = existing.lob + ', ' + lob;
            }
        } else {
            commData[agent][carrierType][carrier][month] = {
                amount:  commission,
                lob:     lob,
                rate:    rate,
                premium: premium
            };
        }

        // Save updated commission data (non-fatal if this browser is out of
        // room — the entry itself is what matters; commissions recompute).
        if (!_lsSetSafe('commissionData', JSON.stringify(commData))) {
            try { driveSet('commissionData', commData); } catch (e) {}
        }
        commissionData = commData;
    }

    // Save any pending files attached from the new entry form. Keep the
    // promise: the standalone page must WAIT for these uploads before
    // navigating away — navigation aborts in-flight uploads, which is how
    // attached PDFs were getting lost.
    let pendingFilesSave = Promise.resolve();
    const hasAttachments = _pendingEntryFiles.length > 0;   // read before the async save clears the queue
    if (hasAttachments) {
        pendingFilesSave = binderSavePendingFiles(entry.customerName, entry.id);
    }

    // Everything below is cosmetic cleanup. It must never block the redirect
    // back to the dashboard — a throw here strands the agent on the entry
    // page with the entry already saved.
    try {
    showSuccess();
    document.getElementById('agentForm').reset();
    if (typeof selectLineType === 'function' && document.getElementById('lineTypeBtnPersonal')) selectLineType('personal');
    if (typeof onBinderLobChange === 'function') onBinderLobChange();
    ['', 'Com'].forEach(sfx => {
        const agentCommEl = document.getElementById('agentCommission' + sfx);
        if (agentCommEl) agentCommEl.value = '';
        const secondCommEl = document.getElementById('secondAgentCommission' + sfx);
        if (secondCommEl) secondCommEl.value = '';
        const secondGroup = document.getElementById('secondAgentCommissionGroup' + sfx);
        if (secondGroup) secondGroup.style.display = 'none';
        const agentCommLabel = document.getElementById('agentCommissionLabel' + sfx);
        if (agentCommLabel) agentCommLabel.textContent = '🔒 (Fee + Commission) × 50%';
        populate2ndAgentDropdown('secondAgent' + sfx, '');
        // Hide auto-calc breakdown labels
        const rateLabel = document.getElementById('commissionRateLabel' + sfx);
        const breakdownEl = document.getElementById('commissionBreakdown' + sfx);
        if (rateLabel) { rateLabel.style.display = 'none'; rateLabel.textContent = ''; }
        if (breakdownEl) { breakdownEl.style.display = 'none'; breakdownEl.textContent = ''; }
    });

    } catch (e) { console.warn('Post-save form cleanup failed (entry was saved):', e); }

    // Detect standalone entry pages (daily sales / transaction) vs main app
    // modal. Both standalone pages must wait for persistence and return to
    // the dashboard — falling through to the modal branch re-renders
    // dashboard tables that don't exist on those pages and throws.
    // The path check covers ./dailysalesentry and ./dailysalesentry.html; the
    // #agentTable check is the fallback — that dashboard table exists only on
    // index.html, so its absence means we're on a standalone entry page no
    // matter what path it was served from.
    const isStandalonePage = window.location.pathname.includes('dailysalesentry')
        || window.location.pathname.includes('transactionentry')
        || !document.getElementById('agentTable');

    if (isStandalonePage) {
        // Finish persisting BEFORE leaving the page: navigating away aborts
        // in-flight uploads and cloud writes, which lost attached PDFs and
        // let the next cloud pull erase the just-saved entry. Wait for the
        // attachment uploads and the entry's cloud push, then go back to the
        // dashboard. A time cap keeps a dead network from stranding the
        // agent — anything unfinished stays flagged dirty and the next sync
        // pushes it instead of pulling over it.
        try { sessionStorage.setItem('uibCurrentUser', currentUser || ''); } catch (e) {}

        const saveBtn = document.querySelector('#agentForm button[type="submit"]');
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = hasAttachments ? '☁️ Saving — uploading documents…' : '☁️ Saving…';
        }

        const persistAll = Promise.all([
            pendingFilesSave.catch(e => console.warn('Attachment save failed:', e)),
            driveSet('binderData', allData),
            // In-memory copy: if the local write above failed on a full device,
            // localStorage still holds the OLD commissions.
            driveSet('commissionData', (typeof commissionData !== 'undefined' && commissionData) ? commissionData : JSON.parse(localStorage.getItem('commissionData') || '{}'))
        ]);
        // Cap the wait so a slow network can't strand the agent here. With
        // attachments we allow longer, because navigating away aborts an
        // in-flight upload and the file would be lost. Without attachments the
        // entry is already in localStorage and flagged dirty, so the next sync
        // pushes it — no reason to make the agent wait.
        const cap = new Promise(res => setTimeout(res, hasAttachments ? 25000 : 6000));
        const goHome = () => { window.location.href = './'; };
        // .catch() as well as .then(): the agent must land on the dashboard
        // even if a cloud write rejects.
        Promise.race([persistAll, cap]).then(goHome).catch(goHome);
        return;
    }

    closeDailySalesModal();
    setTodayDate();
    loadAgentData();

    if (typeof triggerGoogleDriveSync === 'function') triggerGoogleDriveSync();
}

// ── Daily Verification Log ────────────────────────────────────
const _vlSigPads = {};

let _vlSelectedDealer = '';

// localStorage on this origin sits at Chrome's per-origin cap (the binder
// book alone is ~7.6 MB). A plain setItem then throws QuotaExceededError,
// which used to abort saveVerificationLog/saveEntry silently — the button
// "did nothing". Write through this instead and let callers react.
function _isQuotaError(e) {
    return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
}
function _lsSetSafe(key, value) {
    try { localStorage.setItem(key, value); return true; }
    catch (e) { if (_isQuotaError(e)) { console.warn(`localStorage full — could not store ${key}`); return false; } throw e; }
}

// Signatures were stored as PNG (~19 KB each); WebP at q0.8 is ~8.5 KB and
// looks identical on the printed form. Browsers that can't encode WebP
// (older Safari) return a PNG from toDataURL, which is still fine.
function _sigDataUrl(canvas) {
    try { const w = canvas.toDataURL('image/webp', 0.8); if (w.startsWith('data:image/webp')) return w; } catch (e) {}
    return canvas.toDataURL('image/png');
}

// One-time re-encode of existing PNG signatures to WebP. Frees ~60% of the
// verificationLogs key — the only large key that can actually be shrunk.
async function compactVerificationLogs() {
    let logs;
    try { logs = JSON.parse(localStorage.getItem('verificationLogs')) || []; } catch (e) { return false; }
    const reencode = src => new Promise(res => {
        if (!src || !src.startsWith('data:image/png')) return res(src);
        const img = new Image();
        img.onload = () => {
            try {
                const c = document.createElement('canvas');
                c.width = img.width; c.height = img.height;
                c.getContext('2d').drawImage(img, 0, 0);
                const out = _sigDataUrl(c);
                res(out.length < src.length ? out : src);
            } catch (e) { res(src); }
        };
        img.onerror = () => res(src);
        img.src = src;
    });
    const smaller = new Map(); // id -> {customerSig, agentSig}
    for (const l of logs) {
        const c = await reencode(l.customerSig), a = await reencode(l.agentSig);
        if (c !== l.customerSig || a !== l.agentSig) smaller.set(l.id, { customerSig: c, agentSig: a });
    }
    if (!smaller.size) return false;
    // Re-read right before writing: the image decodes above take a moment,
    // and a log saved/deleted meanwhile must not be reverted by a stale copy.
    let fresh;
    try { fresh = JSON.parse(localStorage.getItem('verificationLogs')) || []; } catch (e) { return false; }
    fresh.forEach(l => { const s = smaller.get(l.id); if (s) { l.customerSig = s.customerSig; l.agentSig = s.agentSig; } });
    // _origSetItem: the wrapped setItem would push the whole key to the cloud
    // on every device that runs this; the content is the same signatures, so
    // let the next real save carry it up.
    try { _origSetItem('verificationLogs', JSON.stringify(fresh)); } catch (e) { return false; }
    return true;
}

function openDailyVerificationModal() {
    const m = document.getElementById('dealerSelectModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
}

function selectDealerAndOpenLog(dealerName) {
    _vlSelectedDealer = dealerName;

    // Close dealer picker
    document.getElementById('dealerSelectModal').classList.remove('active');

    // Set dealer name everywhere in the form
    document.getElementById('vl_dealerDisplay').textContent = dealerName;
    document.querySelectorAll('#dailyVerificationModal .vl-dealer').forEach(el => {
        el.textContent = dealerName;
    });

    // Set today's date and show date+time display
    document.getElementById('vl_date').value = getEasternDateString();
    const dtDisplay = document.getElementById('vl_dateTimeDisplay');
    if (dtDisplay) dtDisplay.textContent = '🕐 ' + getEasternDateTimeDisplay();

    // Populate agent dropdown
    const sel = document.getElementById('vl_agent');
    sel.innerHTML = '<option value="">Select Agent</option>' +
        getAllAgents().map(a => `<option value="${a}">${a}</option>`).join('');

    document.getElementById('verificationSuccessMsg').style.display = 'none';
    const vlModal = document.getElementById('dailyVerificationModal');
    vlModal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(vlModal);

    // Init signature pads after modal is visible
    setTimeout(() => {
        initSignaturePad('vl_customerSigCanvas');
        initSignaturePad('vl_agentSigCanvas');
    }, 100);

    // Sync agent name when dropdown changes
    document.getElementById('vl_agent').onchange = function() {
        document.getElementById('vl_verifiedBy').value = this.value;
    };
}

function _vlUnlock() {
    window._vlSaving = false;
    const b = document.querySelector('#verificationForm button[type="submit"]');
    if (b) b.disabled = false;
}

function closeDailyVerificationModal() {
    document.getElementById('dailyVerificationModal').classList.remove('active');
    resetVerificationForm();
}

function resetVerificationForm() {
    _vlUnlock();
    document.getElementById('verificationForm').reset();
    clearSignaturePad('vl_customerSigCanvas');
    clearSignaturePad('vl_agentSigCanvas');
    document.getElementById('vl_verifiedBy').value = '';
    document.getElementById('vl_date').value = getEasternDateString();
    const dtDisplay = document.getElementById('vl_dateTimeDisplay');
    if (dtDisplay) dtDisplay.textContent = '🕐 ' + getEasternDateTimeDisplay();
}

function initSignaturePad(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#003399';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let drawing = false;

    function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const src = e.touches ? e.touches[0] : e;
        return {
            x: (src.clientX - rect.left) * scaleX,
            y: (src.clientY - rect.top)  * scaleY
        };
    }

    function start(e) { e.preventDefault(); drawing = true; const p = getPos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); }
    function move(e)  { e.preventDefault(); if (!drawing) return; const p = getPos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); }
    function stop()   { drawing = false; }

    // Remove old listeners before re-adding
    const clone = canvas.cloneNode(true);
    canvas.parentNode.replaceChild(clone, canvas);
    const c = document.getElementById(canvasId);
    const cx = c.getContext('2d');
    cx.strokeStyle = '#003399'; cx.lineWidth = 2; cx.lineCap = 'round'; cx.lineJoin = 'round';

    function getPos2(e) {
        const rect = c.getBoundingClientRect();
        const scaleX = c.width / rect.width;
        const scaleY = c.height / rect.height;
        const src = e.touches ? e.touches[0] : e;
        return { x: (src.clientX - rect.left) * scaleX, y: (src.clientY - rect.top) * scaleY };
    }
    let d = false;
    c.addEventListener('mousedown',  e => { d = true; const p = getPos2(e); cx.beginPath(); cx.moveTo(p.x, p.y); });
    c.addEventListener('mousemove',  e => { if (!d) return; const p = getPos2(e); cx.lineTo(p.x, p.y); cx.stroke(); });
    c.addEventListener('mouseup',    () => d = false);
    c.addEventListener('mouseleave', () => d = false);
    c.addEventListener('touchstart', e => { e.preventDefault(); d = true; const p = getPos2(e); cx.beginPath(); cx.moveTo(p.x, p.y); }, { passive: false });
    c.addEventListener('touchmove',  e => { e.preventDefault(); if (!d) return; const p = getPos2(e); cx.lineTo(p.x, p.y); cx.stroke(); }, { passive: false });
    c.addEventListener('touchend',   () => d = false);
}

function clearSignaturePad(canvasId) {
    const c = document.getElementById(canvasId);
    if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
}

function isCanvasBlank(canvasId) {
    const c = document.getElementById(canvasId);
    if (!c) return true;
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return !data.some(v => v !== 0);
}

async function saveVerificationLog(e) {
    e.preventDefault();

    if (isCanvasBlank('vl_customerSigCanvas')) {
        alert('Please provide the customer signature.');
        return;
    }
    if (isCanvasBlank('vl_agentSigCanvas')) {
        alert('Please provide the agent/CSR signature.');
        return;
    }

    // Everything below awaits (compaction, network) — block a second click
    // from saving and downloading the same log twice.
    // Stays locked after a SUCCESSFUL save too (the modal closes itself 2.5s
    // later) — the happy path is synchronous, so a flag released at the end
    // of this function would not stop a second click from saving twice.
    if (window._vlSaving) return;
    window._vlSaving = true;
    const vlSubmitBtn = document.querySelector('#verificationForm button[type="submit"]');
    if (vlSubmitBtn) vlSubmitBtn.disabled = true;
    const vlDone = _vlUnlock;

    const date          = document.getElementById('vl_date').value;
    const agent         = document.getElementById('vl_agent').value;
    const customerName  = document.getElementById('vl_customerName').value.trim();
    const ack           = document.querySelector('input[name="vl_ack"]:checked')?.value;
    const permission    = document.querySelector('input[name="vl_permission"]:checked')?.value;
    const agentConfirm  = document.querySelector('input[name="vl_agentConfirm"]:checked')?.value;
    const customerSig   = _sigDataUrl(document.getElementById('vl_customerSigCanvas'));
    const agentSig      = _sigDataUrl(document.getElementById('vl_agentSigCanvas'));

    const entry = {
        id:            'VL-' + Date.now(),
        date,
        dealer:        _vlSelectedDealer,
        customerName,
        agent,
        acknowledged:  ack,
        permissionToFollowUp: permission,
        agentConfirmed: agentConfirm,
        customerSig,
        agentSig,
        timestamp:     getEasternTimestamp()
    };

    // Hand the agent the signed form FIRST — it must never depend on whether
    // this browser still has room to store the log.
    downloadVerificationForm(entry);

    const readLogs = () => { try { return JSON.parse(localStorage.getItem('verificationLogs')) || []; } catch (e) { return []; } };
    let logs = readLogs();
    logs.push(entry);
    let stored = _lsSetSafe('verificationLogs', JSON.stringify(logs));
    if (!stored) {
        // Storage full: shrink the existing PNG signatures to WebP and retry.
        await compactVerificationLogs();
        logs = readLogs();
        if (!logs.some(l => l.id === entry.id)) logs.push(entry);
        stored = _lsSetSafe('verificationLogs', JSON.stringify(logs));
    }
    if (!stored) {
        // Still no room locally — send it straight to the cloud (the shared
        // source of truth the admin dashboard reads) and say so plainly.
        let cloudOk = false;
        try { cloudOk = await driveSet('verificationLogs', logs); } catch (err) { cloudOk = false; }
        // driveSet remembers its own stamp so the next sync skips a
        // re-download. This device does NOT hold the log, so forget the
        // stamp: once storage frees up, the next sync pulls it back down.
        if (cloudOk) { try { localStorage.removeItem(_stampKey('verificationLogs')); } catch (err) {} }
        alert(cloudOk
            ? '⚠️ This browser\'s storage is full, so the log could not be kept on this device — but it WAS saved to the cloud and the form was downloaded.\n\nPlease tell your admin: browser storage for the Binder Book is at its limit.'
            : '❌ Could not save the verification log: this browser\'s storage is full and the cloud could not be reached.\n\nThe signed form was downloaded — keep that file. Please tell your admin right away.');
        if (!cloudOk) { vlDone(); return; }
    }

    document.getElementById('verificationSuccessMsg').style.display = 'block';
    setTimeout(() => {
        document.getElementById('verificationSuccessMsg').style.display = 'none';
        closeDailyVerificationModal();
    }, 2500);

    // Refresh list if logs section is open
    if (document.getElementById('verificationLogsSection')?.classList.contains('active')) {
        renderVerificationLogsDashboard();
        renderVerificationLogsTable();
    }
}

function downloadVerificationForm(entry) {
    const formatted = new Date(entry.date + 'T12:00:00').toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric' });
    const dealer = entry.dealer || 'Dealer';
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Verification Log - ${entry.customerName} - ${entry.date}</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: Arial, sans-serif; font-size: 13px; color: #222; padding: 40px; max-width: 720px; margin: 0 auto; }
  .logo-area { text-align:center; margin-bottom:28px; }
  .logo-area h1 { font-size:20px; color:#003399; letter-spacing:1px; }
  .logo-area p  { font-size:11px; color:#555; margin-top:4px; }
  h2 { font-size:14px; text-align:center; text-transform:uppercase; letter-spacing:1px; margin-bottom:16px; color:#003399; border-bottom:2px solid #003399; padding-bottom:6px; }
  .section { border:1px solid #ccc; border-radius:6px; padding:20px; margin-bottom:24px; }
  .legal { font-size:12.5px; line-height:1.75; text-align:justify; }
  .legal p { margin-bottom:10px; }
  .field-row { display:flex; gap:40px; margin-top:20px; flex-wrap:wrap; }
  .field { flex:1; min-width:200px; }
  .field label { font-size:12px; font-weight:bold; display:block; margin-bottom:4px; }
  .field .line { border-bottom:1px solid #333; height:24px; }
  .sig-img { max-width:100%; height:60px; border-bottom:1px solid #333; display:block; }
  .yn { font-size:13px; margin-top:12px; }
  .yn span { display:inline-block; width:90px; border-bottom:1px solid #333; margin-right:16px; text-align:center; padding-bottom:2px; }
  .meta { text-align:right; font-size:11px; color:#777; margin-bottom:20px; }
  @media print { body { padding:20px; } }
</style>
</head>
<body>
<div class="logo-area">
  <h1>Universal Insurance Brokers</h1>
  <p>Licensed Insurance Agency — State of Florida</p>
</div>
<p class="meta">Dealer: ${dealer} &nbsp;|&nbsp; Date: ${formatted} &nbsp;|&nbsp; Agent/CSR: ${entry.agent} &nbsp;|&nbsp; Entry ID: ${entry.id}</p>

<!-- Form 1 -->
<div class="section">
  <h2>Notice and Customer Acknowledgement Form</h2>
  <div class="legal">
    <p><strong>${dealer}</strong> and <strong>Universal Insurance Brokers</strong> wish to inform you that there is no affiliation or other connection between <strong>Universal Insurance Brokers</strong> and <strong>${dealer}</strong>. <strong>${dealer}</strong> leases floor space to <strong>Universal Insurance Brokers</strong>, which is an independently owned and operated, licensed insurance agency doing business in the State of Florida. The purpose of <strong>Universal Insurance Brokers</strong> is to help their clients with their insurance transfer or provide options if none exists. Representatives of <strong>Universal Insurance Brokers</strong> are not employees or agents of and have no affiliation or connection with <strong>${dealer}</strong>.</p>
    <p><strong>${dealer}</strong> does not require any of its customers to obtain insurance coverage from <strong>Universal Insurance Brokers</strong>, or any other particular insurer, agent, or broker. <strong>${dealer}</strong> does not negotiate any insurance policy through <strong>Universal Insurance Brokers</strong>, or any other insurer, agent, or broker. The choice of a particular insurer, agent, or broker, and the negotiation of any insurance policy, is entirely for you, the Customer, to make.</p>
    <p><strong>${dealer}</strong> does not receive any fee, commission, royalty, percentage, or similar payment from any revenue that <strong>Universal Insurance Brokers</strong> earns from the sale or servicing of any insurance policy or any other insurance product.</p>
  </div>
  <div class="field-row">
    <div class="field"><label>Customer Name</label><div class="line" style="padding-top:4px;">${entry.customerName}</div></div>
    <div class="field"><label>Customer Acknowledges</label><div class="line" style="padding-top:4px;">${entry.acknowledged}</div></div>
  </div>
  <div class="field-row">
    <div class="field"><label>Customer Signature</label><img src="${entry.customerSig}" class="sig-img" alt="Customer Signature"></div>
  </div>
</div>

<!-- Form 2 -->
<div class="section">
  <h2>Permission Form</h2>
  <div class="legal">
    <p>"I consent and agree that <strong>Universal Insurance Brokers</strong> (and its affiliates, agents and assigns) may contact me by telephone at any telephone number associated with my account that I provide now or in the future, including cellular phones, wireless telephone numbers or any other wireless devices, regardless of whether I incur charges as a result. I expressly consent and agree to <strong>Universal Insurance Brokers</strong> and its affiliates, agents and assigns, contacting me by the following methods including, but not limited to, any telephone dialing system, sending text messages or e-mails using any e-mail address I provide now or in the future, using manual calling methods, pre-recorded/artificial voice messages and/or use of an automatic dialing device or system, as applicable. I understand that my consent is not a condition of purchase."</p>
  </div>
  <p class="yn" style="margin-top:16px;"><strong>Permission to follow up:</strong> &nbsp; ${entry.permissionToFollowUp === 'Yes' ? '<span>✓ Yes</span>' : '<span>Yes</span>'} ${entry.permissionToFollowUp === 'No' ? '<span>✓ No</span>' : '<span>No</span>'}</p>
  <div class="field-row" style="margin-top:20px;">
    <div class="field"><label>Customer Name</label><div class="line" style="padding-top:4px;">${entry.customerName}</div></div>
  </div>
  <div class="field-row">
    <div class="field"><label>Customer Signature</label><img src="${entry.customerSig}" class="sig-img" alt="Customer Signature"></div>
  </div>
  <div class="field-row">
    <div class="field"><label>Verified By</label><div class="line" style="padding-top:4px;">${entry.agent}</div></div>
    <div class="field"><label>Agent/CSR Signature Dated</label><div class="line" style="padding-top:4px;">${formatted}</div></div>
  </div>
  <div class="field-row">
    <div class="field"><label>Agent / CSR Signature</label><img src="${entry.agentSig}" class="sig-img" alt="Agent Signature"></div>
  </div>
  <p class="yn" style="margin-top:16px;"><strong>Agent/CSR confirms forms presented:</strong> &nbsp; ${entry.agentConfirmed === 'Yes' ? '<span>✓ Yes</span>' : '<span>Yes</span>'} ${entry.agentConfirmed === 'No' ? '<span>✓ No</span>' : '<span>No</span>'}</p>
</div>

<script>window.onload = () => window.print();<\/script>
</body></html>`;

    const blob = new Blob([html], { type: 'text/html' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `VerificationLog-${String(entry.customerName || 'Customer').replace(/[^\w.-]+/g, '-')}-${entry.date}.html`;
    a.style.display = 'none';
    // Firefox/Safari ignore click() on an anchor that isn't in the document.
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 5000);
}

// ── New Prospect ──────────────────────────────────────────────
function openLeadEntryModal() {
    const m = document.getElementById('leadEntryModal');
    m.classList.add('active');
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
function closeLeadEntryModal() {
    document.getElementById('leadEntryModal').classList.remove('active');
}

function openNewProspectModal() {
    const m = document.getElementById('newProspectModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    // Set today's date + time (ET)
    document.getElementById('prospectDateAdded').value = getEasternDateTimeDisplay();

    // Populate Source and Referred By dropdowns
    populateSourceDropdown('prospectSource', '');
    populateProspectReferralDropdown('');

    // Build agent multi-select checkboxes
    const agents = getAllAgents();
    const box = document.getElementById('prospectAgentCheckboxes');
    if (box) {
        box.innerHTML = agents.map(a => `
            <label style="display:flex;align-items:center;gap:10px;padding:9px 14px;cursor:pointer;font-size:14px;color:#374151;border-bottom:1px solid #f3f4f6;" onmouseover="this.style.background='#f9fafb'" onmouseout="this.style.background=''">
                <input type="checkbox" class="prospect-agent-cb" value="${a}" onchange="prospectAgentUpdateDisplay()" style="width:15px;height:15px;accent-color:#1d4ed8;cursor:pointer;">
                ${a}
            </label>`).join('');
    }
    // Reset state
    document.getElementById('prospectAgentSelectAll').checked = false;
    prospectAgentUpdateDisplay();

    _prospectResetNotice();
}

// Clear the banner back to its default green "saved" look, so an amber
// mail-failure notice from a previous save doesn't linger on reopen.
function _prospectResetNotice() {
    const msg = document.getElementById('prospectSuccessMsg');
    if (!msg) return;
    clearTimeout(_prospectNoticeTimer);
    msg.style.display = 'none';
    msg.style.background = '#d1fae5';
    msg.style.color = '#065f46';
    msg.textContent = '✓ Prospect saved successfully!';
}

function closeNewProspectModal() {
    document.getElementById('newProspectModal').classList.remove('active');
    document.getElementById('prospectForm').reset();
    document.getElementById('prospectNewSourceRow').style.display   = 'none';
    document.getElementById('prospectNewReferralRow').style.display = 'none';
    document.getElementById('prospectAgentDropdown').style.display  = 'none';
    document.querySelectorAll('.prospect-agent-cb').forEach(cb => cb.checked = false);
    document.getElementById('prospectAgentSelectAll').checked = false;
    prospectAgentUpdateDisplay();
    _prospectResetNotice();
}

// ── New-prospect agent notification ──────────────────────────────
// Saving a prospect emails the form details to the agent(s) assigned on
// it. The browser sends assigned agent NAMES only; the Edge Function
// looks the addresses up in the agent roster itself, so this endpoint
// can never be used to mail an address that is not a registered agent.
// Deploy supabase/functions/prospect-notify/index.ts as "prospect-notify".
const PROSPECT_NOTIFY_FN = SUPABASE_URL + '/functions/v1/prospect-notify';

async function notifyProspectAgents(prospect, agents) {
    if (!agents || !agents.length) {
        return { ok: false, text: '✓ Prospect saved. No agent was assigned, so no email was sent.' };
    }
    try {
        // An undeployed function fails the CORS preflight, so it shows up as a network error.
        const res = await fetch(PROSPECT_NOTIFY_FN, {
            method: 'POST',
            headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ prospect: prospect, agents: agents, submittedBy: currentUser || '' })
        }).catch(() => {
            throw new Error(navigator.onLine === false ? 'you are offline' : 'could not reach the prospect-notify function (it is likely not deployed in Supabase yet)');
        });
        let data = null; try { data = await res.json(); } catch (err) {}
        if (res.status === 404) throw new Error('the prospect-notify function is not deployed in Supabase yet');
        if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || ('HTTP ' + res.status));
        const who = (data.notified && data.notified.length) ? data.notified.join(', ') : (data.to || []).join(', ');
        let text = '✓ Prospect saved and emailed to ' + who + '.';
        if (data.missing && data.missing.length) {
            text += ' No email address on file for ' + data.missing.join(', ') + '.';
        }
        return { ok: true, text: text };
    } catch (err) {
        return { ok: false, text: '✓ Prospect saved — but the agent email did not send: ' + (err.message || err) };
    }
}

// Show the outcome in the modal's banner: green when the mail went out,
// amber when it did not. The prospect itself is already saved either way.
function _prospectShowNotice(note) {
    const msg = document.getElementById('prospectSuccessMsg');
    if (!msg) return;
    msg.textContent = note.text;
    msg.style.background = note.ok ? '#d1fae5' : '#fef3c7';
    msg.style.color      = note.ok ? '#065f46' : '#92400e';
    msg.style.display    = 'block';
    clearTimeout(_prospectNoticeTimer);
    _prospectNoticeTimer = setTimeout(() => { msg.style.display = 'none'; }, note.ok ? 5000 : 10000);
}
let _prospectNoticeTimer = null;

function saveProspect(e) {
    e.preventDefault();
    // Captured before the form is reset below — the email needs these names.
    const assignedAgents = prospectAgentGetSelected();
    const pv = id => (document.getElementById(id)?.value || '').trim();
    const prospect = {
        id:          'PROS-' + Date.now(),
        firstName:   document.getElementById('prospectFirstName').value.trim(),
        lastName:    document.getElementById('prospectLastName').value.trim(),
        phone:       document.getElementById('prospectPhone').value.trim(),
        email:       document.getElementById('prospectEmail').value.trim(),
        lob:         document.getElementById('prospectLOB').value,
        source:      document.getElementById('prospectSource').value,
        referredBy:  document.getElementById('prospectReferredBy').value.trim(),
        agent:       assignedAgents.join(', '),
        followUpDate:document.getElementById('prospectFollowUpDate').value,
        dateAdded:   getEasternDateTimeDisplay(),
        notes:       document.getElementById('prospectNotes').value.trim(),
        status:      'Open',
        phone2:      pv('prospectPhone2'),
        dob:         pv('prospectDob'),
        businessName:pv('prospectBusinessName'),
        address:     pv('prospectAddress'),
        city:        pv('prospectCity'),
        state:       pv('prospectState').toUpperCase(),
        zip:         pv('prospectZip'),
        currentCarrier:      pv('prospectCurrentCarrier'),
        currentPolicyNumber: pv('prospectCurrentPolicy'),
        currentPremium:      parseFloat(pv('prospectCurrentPremium')) || 0,
        policyExpiration:    pv('prospectPolicyExpiration'),
        quotedPremium:       parseFloat(pv('prospectQuotedPremium')) || 0,
        leadGenerator:       pv('prospectLeadGenerator')
    };

    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    prospects.push(prospect);
    localStorage.setItem('prospectData', JSON.stringify(prospects));
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();

    document.getElementById('prospectForm').reset();
    document.getElementById('prospectDateAdded').value = getEasternDateTimeDisplay();
    document.querySelectorAll('.prospect-agent-cb').forEach(cb => cb.checked = false);
    document.getElementById('prospectAgentSelectAll').checked = false;
    prospectAgentUpdateDisplay();
    _prospectShowNotice({ ok: true, text: assignedAgents.length ? '✓ Prospect saved — emailing ' + assignedAgents.join(', ') + '…' : '✓ Prospect saved successfully!' });

    // Never block the save on the mail: report the outcome when it lands.
    notifyProspectAgents(prospect, assignedAgents).then(_prospectShowNotice);

    // Refresh list if prospects section is open
    if (document.getElementById('prospectsSection')?.classList.contains('active')) {
        renderProspectsDashboard();
        renderProspectsTable();
    }
}

// ── Prospects List Section ─────────────────────────────────────
function showProspectsSection() {
    showSection('prospectsSection');
    // Everything on show counts as read — clears the red bubble on the card.
    _seenMark('Prospects', _openProspectsForUser().map(pr => pr.id));
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();
    renderProspectsDashboard();
    renderProspectsTable();
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateSection(document.getElementById('prospectsSection'));
}

// ── Underwriting queue ───────────────────────────────────────
// Every reported client (binder entry) whose Documentation Status has any
// pending item (anything other than "Clean") flows into this queue
// automatically. Agents log each contact attempt and mark each pending item
// satisfied; once all are satisfied the client shows as CLEAR. The per-item
// "satisfied" flags and the contact log live in `underwritingData` (synced),
// keyed by entry id, so the derived list always tracks the live binder book.
const UW_STORE_KEY = 'underwritingData';
let _uwFilter = 'open';
let _uwLine = 'all';                // 'all' | 'personal' | 'commercial'
const _uwJustCleared = new Set();   // ids satisfied this view — kept visible (green) in Open until tab switch/reopen

function uwGetStore() {
    try { return JSON.parse(localStorage.getItem(UW_STORE_KEY)) || {}; }
    catch (e) { return {}; }
}
// Undo history for this page: a snapshot of the store before each change,
// kept in memory for this visit (up to 25 steps).
const _uwUndoStack = [];
function uwSaveStore(store, label) {
    const before = localStorage.getItem(UW_STORE_KEY) || '{}';
    _uwUndoStack.push({ label: label || 'last change', before });
    if (_uwUndoStack.length > 25) _uwUndoStack.shift();
    // The wrapped setItem mirrors this to the cloud (key is in SYNC_KEYS).
    localStorage.setItem(UW_STORE_KEY, JSON.stringify(store));
    uwUpdateUndoButton();
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();
}
function uwUpdateUndoButton() {
    const btn = document.getElementById('uwUndoBtn');
    if (!btn) return;
    const last = _uwUndoStack[_uwUndoStack.length - 1];
    btn.disabled = !last;
    btn.title = last ? 'Undo: ' + last.label : 'Nothing to undo';
    const lbl = document.getElementById('uwUndoLabel');
    if (lbl) lbl.textContent = last ? 'Undo ' + last.label : 'Undo';
}
function uwUndo() {
    const last = _uwUndoStack.pop();
    if (!last) return;
    localStorage.setItem(UW_STORE_KEY, last.before);
    _uwJustCleared.clear();
    uwUpdateUndoButton();
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();
    renderUnderwriting();
}
function uwEsc(s) {
    return (typeof _claudeEsc === 'function') ? _claudeEsc(s) : String(s == null ? '' : s);
}
function uwFmtWhen(ts) {
    if (!ts) return '';
    try {
        const d = new Date(ts);
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
               ' ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    } catch (e) { return String(ts); }
}

// Pending items on an entry = its Documentation Status minus the "Clean" flag.
function uwPendingItems(entry) {
    const ds = Array.isArray(entry && entry.documentationStatus) ? entry.documentationStatus : [];
    return ds.filter(x => x && x !== 'Clean');
}

// Build the working list from the live binder book + the resolution store.
function uwBuildList() {
    const data = JSON.parse(localStorage.getItem('binderData')) || [];
    const store = uwGetStore();
    const list = [];
    data.forEach(entry => {
        const pending = uwPendingItems(entry);
        if (!pending.length) return;
        const rec = store[entry.id] || {};
        const satis = rec.items || {};
        const outstanding = pending.filter(i => !(satis[i] && satis[i].satisfied));
        list.push({
            entry, pending, outstanding,
            cleared: outstanding.length === 0,
            contacts: rec.contacts || [],
            items: satis,
            clearedBy: rec.clearedBy || '',
            clearedAt: rec.clearedAt || null
        });
    });
    return list;
}

// Who/when cleared a client. Prefers the explicitly recorded clearedBy/At,
// falling back to the most recently satisfied item (covers older records).
function uwClearedBy(r) {
    if (r.clearedBy) return r.clearedBy;
    let best = '', at = -1;
    Object.values(r.items || {}).forEach(v => {
        if (v && v.satisfied && (v.at || 0) > at) { at = v.at || 0; best = v.by || ''; }
    });
    return best;
}
function uwClearedAt(r) {
    if (r.clearedAt) return r.clearedAt;
    let at = null;
    Object.values(r.items || {}).forEach(v => {
        if (v && v.satisfied && (v.at || 0) > (at || 0)) at = v.at;
    });
    return at;
}

function showUnderwritingSection() {
    uwUpdateUndoButton();
    showSection('underwritingSection');
    // Everything on show counts as read — clears the red bubble on the card.
    _seenMark('UW', _openUnderwritingForUser().map(r => r.entry.id));
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();
    _uwJustCleared.clear();
    const data = JSON.parse(localStorage.getItem('binderData')) || [];
    const agents = getAllAgents();
    const sel = document.getElementById('uwAgentFilter');
    if (sel) {
        const cur = sel.value;
        sel.innerHTML = '<option value="">All Agents</option>' +
            agents.map(a => `<option value="${uwEsc(a)}"${a === cur ? ' selected' : ''}>${uwEsc(a)}</option>`).join('');
    }
    renderUnderwriting();
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateSection(document.getElementById('underwritingSection'));
}

function uwSetFilter(f) {
    _uwFilter = f;
    _uwJustCleared.clear();
    ['open', 'cleared', 'all'].forEach(x => {
        const t = document.getElementById('uwTab_' + x);
        if (t) t.className = 'uw-tab' + (x === f ? ' uw-tab-active' : '');
    });
    renderUnderwriting();
}

function uwSetLine(line) {
    _uwLine = line;
    ['all', 'personal', 'commercial'].forEach(x => {
        const t = document.getElementById('uwLine_' + x);
        if (t) t.className = 'uw-line-tab' + (x === line ? ' uw-line-tab-active' : '');
    });
    renderUnderwriting();
}

function uwStatCard(label, val, color) {
    return `<div style="background:#fff;border:1px solid var(--gray-200);border-radius:10px;padding:12px 14px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#64748b;">${label}</div>
        <div style="font-size:22px;font-weight:800;color:${color};margin-top:2px;">${val}</div>
    </div>`;
}

// Build the currently-shown Underwriting list, honoring the Line toggle,
// status tab, agent filter and search. Returns { scoped, list }.
function uwFilteredList() {
    const all = uwBuildList();
    const scoped = (_uwLine === 'all') ? all : all.filter(r =>
        ((r.entry.lineType || 'personal') === 'commercial') === (_uwLine === 'commercial'));

    let list = scoped.slice();
    if (_uwFilter === 'open')    list = list.filter(r => !r.cleared || _uwJustCleared.has(r.entry.id));
    if (_uwFilter === 'cleared') list = list.filter(r => r.cleared);

    const agentF = document.getElementById('uwAgentFilter')?.value || '';
    if (agentF) list = list.filter(r => r.entry.agent === agentF);

    const q = (document.getElementById('uwSearch')?.value || '').trim().toLowerCase();
    if (q) list = list.filter(r => {
        const e = r.entry;
        return [e.customerName, e.company, e.policyNumber, e.binderNumber, e.agent, e.lineOfBusiness]
            .some(v => (v || '').toString().toLowerCase().includes(q));
    });

    list.sort((a, b) =>
        (b.outstanding.length - a.outstanding.length) ||
        ((b.entry.entryDate || '').localeCompare(a.entry.entryDate || '')));

    return { scoped, list };
}

function renderUnderwriting() {
    const container = document.getElementById('underwritingList');
    if (!container) return;

    const { scoped, list } = uwFilteredList();

    // Stats reflect the selected line, but not the status filter/search.
    const openCount      = scoped.filter(r => !r.cleared).length;
    const clearedCount   = scoped.filter(r => r.cleared).length;
    const outstandingCnt = scoped.reduce((s, r) => s + r.outstanding.length, 0);
    const statsRow = document.getElementById('uw_statsRow');
    if (statsRow) statsRow.innerHTML =
        uwStatCard('Clients Pending', openCount, '#dc2626') +
        uwStatCard('Outstanding Items', outstandingCnt, '#ea580c') +
        uwStatCard('Cleared', clearedCount, '#16a34a') +
        uwStatCard('Total Reported', scoped.length, '#1d4ed8');

    const countEl = document.getElementById('uwCount');
    if (!list.length) {
        container.innerHTML = `<div style="text-align:center;padding:40px;color:var(--gray-400);border:1px dashed var(--gray-200);border-radius:12px;">${_uwFilter === 'cleared' ? 'No cleared clients yet.' : 'No pending documentation right now. 🎉'}</div>`;
        if (countEl) countEl.textContent = '';
        refreshIcons();
        return;
    }

    container.innerHTML = list.map(uwCardHtml).join('');
    if (countEl) countEl.textContent = `${list.length} client${list.length !== 1 ? 's' : ''} shown`;
    refreshIcons();
}

// Open the printable "Cleared Report" — only clients that have been cleared,
// with the agent who cleared each, and an interactive filter section.
function uwGenerateReport() {
    const esc = uwEsc;
    const cleared = uwBuildList().filter(r => r.cleared);

    const isoDay = (ts) => {
        if (!ts) return '';
        const d = new Date(ts);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    // Agent options = distinct "cleared by" values.
    const agents = [...new Set(cleared.map(r => uwClearedBy(r)).filter(Boolean))].sort();
    const agentOptions = agents.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');

    const clientsHtml = cleared.length ? cleared.map(r => {
        const e = r.entry;
        const by = uwClearedBy(r);
        const at = uwClearedAt(r);
        const line = (e.lineType === 'commercial') ? 'Commercial' : 'Personal';
        const items = r.pending.map(item => {
            const info = r.items[item];
            const meta = info && info.at
                ? ` <span class="muted">(${esc(uwFmtWhen(info.at))}${info.by ? ' by ' + esc(info.by) : ''})</span>` : '';
            return `<li class="done">☑ ${esc(item)}${meta}</li>`;
        }).join('') || '<li class="muted">No documentation items.</li>';
        const contacts = (r.contacts && r.contacts.length)
            ? r.contacts.slice().reverse().map(c =>
                `<li>${uwTypeLabel(c.type)} — ${esc(uwFmtWhen(c.at))}${c.by ? ' · ' + esc(c.by) : ''}${c.note ? ' — ' + esc(c.note) : ''}</li>`).join('')
            : '<li class="muted">No contact logged.</li>';
        return `<div class="client" data-name="${esc((e.customerName || '').toLowerCase())}" data-agent="${esc(by)}" data-line="${line}" data-cleared="${isoDay(at)}" data-fee="10">
            <div class="chead"><span class="cname">${esc(e.customerName || '—')}</span>
                <span class="badge clear">✓ CLEAR</span></div>
            <div class="clearedby">✓ Cleared by ${esc(by || '—')}${at ? ' · ' + esc(uwFmtWhen(at)) : ''}</div>
            <div class="fee">💵 Clearance fee: $10.00 to ${esc(by || '—')}</div>
            <div class="cmeta">${esc(e.agent || '—')} · ${line} · ${esc(e.lineOfBusiness || '—')} · ${esc(e.company || '—')}${e.policyNumber ? ' · Policy ' + esc(e.policyNumber) : ''}${e.entryDate ? ' · ' + esc(formatDate(e.entryDate)) : ''}</div>
            <div class="sec"><div class="sec-t">Documentation Status</div><ul>${items}</ul></div>
            <div class="sec"><div class="sec-t">Contact Log</div><ul>${contacts}</ul></div>
        </div>`;
    }).join('') : '<p class="muted">No cleared clients yet.</p>';

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Cleared Report</title><style>
        :root{--blue:#1d4ed8;--navy:#0d1f3c;--green:#16a34a;--gray-200:#e2e8f0;}
        *{box-sizing:border-box;}
        body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#0f172a;margin:0;background:#f1f5f9;padding:20px;}
        .wrap{max-width:1000px;margin:0 auto;}
        .toolbar{display:flex;gap:8px;margin:0 0 14px;}
        .btn{border:none;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:6px;}
        .btn.back{background:linear-gradient(to right,#c8d5e3,#dde6f0,#f1f5f9);color:#334155;border:1px solid var(--gray-200);}
        .btn.print{background:linear-gradient(to right,#0f2a78,#1d4ed8,#2563eb);color:#fff;}
        .banner{background:linear-gradient(135deg,#166534 0%,#16a34a 100%);color:#fff;padding:16px 22px;border-radius:12px 12px 0 0;box-shadow:0 4px 14px rgba(22,163,74,.22);display:flex;align-items:center;gap:12px;}
        .banner .btitle{font-size:18px;font-weight:800;letter-spacing:-.3px;margin:0;}
        .banner .bsub{font-size:12px;opacity:.9;margin:2px 0 0;}
        .panel{border:1px solid var(--gray-200);border-top:none;border-radius:0 0 12px 12px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.06);margin:0 0 16px;overflow:hidden;}
        .filters{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;padding:14px 18px;background:#fff;border-bottom:1px solid var(--gray-200);}
        .filters .fld{display:flex;flex-direction:column;font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.4px;}
        .filters input,.filters select{margin-top:3px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;font-family:inherit;text-transform:none;font-weight:400;color:#0f172a;background:#fff;}
        .filters .clr{align-self:flex-end;background:#e2e8f0;color:#334155;border:none;padding:8px 14px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;}
        #fCount{font-size:12px;color:#64748b;padding:12px 18px 2px;margin:0;font-weight:600;}
        .list{padding:6px 18px 18px;}
        .client{border:1px solid #bbf7d0;border-left:5px solid #16a34a;border-radius:12px;padding:14px 16px;margin:10px 0 0;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.06);page-break-inside:avoid;}
        .chead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
        .cname{font-size:15px;font-weight:800;color:#0d1f3c;}
        .badge{border-radius:999px;padding:3px 12px;font-size:11px;font-weight:800;letter-spacing:.3px;}
        .badge.clear{background:#dcfce7;color:#166534;}
        .clearedby{font-size:12px;color:#166534;font-weight:700;margin-top:3px;}
        .fee{font-size:12px;color:#166534;font-weight:700;margin-top:2px;}
        .fee-wrap{padding:14px 18px;border-bottom:1px solid var(--gray-200);background:#f0fdf4;}
        .fee-title{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.5px;color:#166534;margin-bottom:8px;}
        .fee-month{margin-bottom:10px;}
        .fee-month-h{font-size:13px;font-weight:800;color:#166534;margin-bottom:4px;}
        .fee-table{width:100%;border-collapse:collapse;font-size:12px;}
        .fee-table th{text-align:left;color:#64748b;font-weight:700;border-bottom:1px solid #d1fae5;padding:4px 6px;}
        .fee-table td{padding:4px 6px;border-bottom:1px solid #ecfdf5;color:#334155;}
        .fee-grand{margin-top:8px;font-size:15px;font-weight:800;color:#166534;text-align:right;}
        .cmeta{color:#64748b;font-size:12px;margin-top:2px;}
        .sec{margin-top:8px;}
        .sec-t{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.5px;color:#334155;}
        ul{margin:4px 0 0;padding-left:18px;font-size:13px;color:#475569;}
        li.done{color:#166534;}
        .muted{color:#94a3b8;}
        @media print{body{background:#fff;padding:0;}.toolbar,.filters{display:none !important;}.banner{box-shadow:none;}.panel{box-shadow:none;border:none;}}
    </style></head><body><div class="wrap">
        <div class="toolbar">
            <button class="btn back" onclick="window.close()">← Back</button>
            <button class="btn print" onclick="window.print()">🖨 Print</button>
        </div>
        <div class="banner">
            <span style="font-size:22px;">✅</span>
            <div>
                <p class="btitle">Cleared Report</p>
                <p class="bsub">Clients with all documentation satisfied · Generated ${esc(uwFmtWhen(Date.now()))}${currentUser ? ' by ' + esc(currentUser) : ''}</p>
            </div>
        </div>
        <div class="panel">
        <div class="filters">
            <label class="fld">Search<input id="fName" placeholder="Client name…" oninput="applyF()"></label>
            <label class="fld">Cleared by<select id="fAgent" onchange="applyF()"><option value="">All agents</option>${agentOptions}</select></label>
            <label class="fld">Line<select id="fLine" onchange="applyF()"><option value="">All lines</option><option value="Personal">Personal</option><option value="Commercial">Commercial</option></select></label>
            <label class="fld">Cleared from<input type="date" id="fFrom" onchange="applyF()"></label>
            <label class="fld">Cleared to<input type="date" id="fTo" onchange="applyF()"></label>
            <button class="clr" onclick="clearF()">Clear filters</button>
        </div>
        <div class="fee-wrap">
            <div class="fee-title">💵 Clearance Fees — $10 per cleared client</div>
            <div id="feeSummary"></div>
        </div>
        <p id="fCount"></p>
        <div class="list">${clientsHtml}</div>
        </div>
        <script>
        function applyF(){
            var name=(document.getElementById('fName').value||'').toLowerCase();
            var ag=document.getElementById('fAgent').value;
            var ln=document.getElementById('fLine').value;
            var from=document.getElementById('fFrom').value;
            var to=document.getElementById('fTo').value;
            var cards=document.querySelectorAll('.client'), shown=0;
            cards.forEach(function(c){
                var ok=true, d=c.getAttribute('data-cleared');
                if(name && c.getAttribute('data-name').indexOf(name)<0) ok=false;
                if(ag && c.getAttribute('data-agent')!==ag) ok=false;
                if(ln && c.getAttribute('data-line')!==ln) ok=false;
                if(from && (!d || d<from)) ok=false;
                if(to && (!d || d>to)) ok=false;
                c.style.display= ok ? '' : 'none';
                if(ok) shown++;
            });
            var el=document.getElementById('fCount');
            if(el) el.textContent = shown + ' cleared client' + (shown!==1?'s':'');
            computeFees();
        }
        function computeFees(){
            var mn=['January','February','March','April','May','June','July','August','September','October','November','December'];
            var cards=document.querySelectorAll('.client'), months={}, grand=0;
            cards.forEach(function(c){
                if(c.style.display==='none') return;
                var d=c.getAttribute('data-cleared'), m=d?d.slice(0,7):'Unknown';
                var ag=c.getAttribute('data-agent')||'—';
                if(!months[m]) months[m]={};
                months[m][ag]=(months[m][ag]||0)+1;
                grand+=10;
            });
            function mlabel(m){ if(m==='Unknown') return 'Unknown date'; var p=m.split('-'); return mn[parseInt(p[1],10)-1]+' '+p[0]; }
            var keys=Object.keys(months).sort().reverse(), html='';
            if(!keys.length){ html='<div class="muted">No cleared clients to bill.</div>'; }
            keys.forEach(function(m){
                var agents=months[m], sub=0, rows='';
                Object.keys(agents).sort().forEach(function(ag){
                    var cnt=agents[ag], amt=cnt*10; sub+=amt;
                    rows+='<tr><td>'+ag+'</td><td style="text-align:center;">'+cnt+'</td><td style="text-align:right;">$'+amt.toFixed(2)+'</td></tr>';
                });
                html+='<div class="fee-month"><div class="fee-month-h">'+mlabel(m)+' — <strong>$'+sub.toFixed(2)+'</strong></div>'+
                      '<table class="fee-table"><thead><tr><th>Agent</th><th style="text-align:center;">Cleared</th><th style="text-align:right;">Fee ($10 ea.)</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
            });
            html+='<div class="fee-grand">Total to be paid: $'+grand.toFixed(2)+'</div>';
            var el=document.getElementById('feeSummary'); if(el) el.innerHTML=html;
        }
        function clearF(){ ['fName','fAgent','fLine','fFrom','fTo'].forEach(function(id){var el=document.getElementById(id); if(el) el.value='';}); applyF(); }
        applyF();
        <\/script>
    </div></body></html>`;

    const w = window.open('', '_blank');
    if (!w) { alert('Please allow pop-ups to open the report.'); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
}

function uwCardHtml(r) {
    const e = r.entry;
    const dateStr = e.entryDate ? formatDate(e.entryDate) : '';

    const chips = r.pending.map((item, idx) => {
        const done = !!(r.items[item] && r.items[item].satisfied);
        const bg  = done ? '#dcfce7' : '#fee2e2';
        const col = done ? '#166534' : '#991b1b';
        const bdr = done ? '#86efac' : '#fca5a5';
        const tip = done && r.items[item].at
            ? ` title="Satisfied ${uwEsc(uwFmtWhen(r.items[item].at))}${r.items[item].by ? ' by ' + uwEsc(r.items[item].by) : ''} — tap to reopen"`
            : ' title="Tap to mark satisfied"';
        return `<button type="button" onclick="uwToggleItem(${e.id}, ${idx})"${tip}
            style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:${col};border:1px solid ${bdr};border-radius:999px;padding:4px 12px;font-size:12px;font-weight:700;cursor:pointer;${done ? 'text-decoration:line-through;opacity:.85;' : ''}">${done ? '✓ ' : ''}${uwEsc(item)}</button>`;
    }).join(' ');

    const lastContact = r.contacts.length ? r.contacts[r.contacts.length - 1] : null;
    const contactsHtml = r.contacts.length
        ? r.contacts.map((c, i) => ({ c, i })).reverse().map(({ c, i }) =>
            `<div style="font-size:12px;color:#475569;padding:4px 0;border-top:1px dashed #e5e7eb;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                <span>${uwTypeLabel(c.type)} ${uwEsc(uwFmtWhen(c.at))}${c.by ? ' · ' + uwEsc(c.by) : ''}${c.note ? ' — ' + uwEsc(c.note) : ''}</span>
                <button onclick="uwDeleteContact(${e.id}, ${i})" title="Remove this contact log" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:13px;line-height:1;padding:2px 6px;flex-shrink:0;">✕</button>
            </div>`).join('')
        : `<div style="font-size:12px;color:#94a3b8;font-style:italic;">No contact logged yet.</div>`;

    const badge = r.cleared
        ? `<span style="background:#dcfce7;color:#166534;border-radius:999px;padding:3px 12px;font-size:11px;font-weight:800;letter-spacing:.3px;vertical-align:middle;">✓ CLEAR</span>`
        : `<span style="background:#fee2e2;color:#991b1b;border-radius:999px;padding:3px 12px;font-size:11px;font-weight:800;letter-spacing:.3px;vertical-align:middle;">${r.outstanding.length} PENDING</span>`;

    return `<div style="border:1px solid ${r.cleared ? '#bbf7d0' : '#fecaca'};border-left:5px solid ${r.cleared ? '#16a34a' : '#dc2626'};border-radius:12px;padding:14px 16px;margin-bottom:12px;background:#fff;box-shadow:var(--shadow-sm);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div style="min-width:0;">
                <div style="font-size:15px;font-weight:800;color:#0d1f3c;">${uwEsc(e.customerName || '—')} ${badge}</div>
                <div style="font-size:12px;color:#64748b;margin-top:3px;">
                    ${uwEsc(e.agent || '—')} · ${uwEsc(e.lineOfBusiness || '—')} · ${uwEsc(e.company || '—')}${e.policyNumber ? ' · Policy ' + uwEsc(e.policyNumber) : ''}${dateStr ? ' · ' + dateStr : ''}${e.customerPhone ? ' · 📱 ' + uwEsc(e.customerPhone) : ''}
                </div>
                ${r.cleared && uwClearedBy(r) ? `<div style="font-size:11px;color:#166534;font-weight:700;margin-top:2px;">✓ Cleared by ${uwEsc(uwClearedBy(r))}${uwClearedAt(r) ? ' · ' + uwEsc(uwFmtWhen(uwClearedAt(r))) : ''}</div>` : ''}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${r.cleared
                    ? `<button class="btn-secondary btn-sm" onclick="uwReopen(${e.id})"><i data-lucide="rotate-ccw"></i> Reopen</button>`
                    : `<button class="btn-success btn-sm" onclick="uwSatisfyAll(${e.id})"><i data-lucide="check-check"></i> Mark All Satisfied</button>`}
            </div>
        </div>
        <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;">${chips}</div>
        <div style="margin-top:6px;font-size:11px;color:#94a3b8;">Tap an item to mark it satisfied (tap again to reopen).</div>
        <div style="margin-top:12px;border-top:1px dashed #e5e7eb;padding-top:10px;">
            <div style="font-size:12px;font-weight:800;color:#334155;margin-bottom:6px;">📞 Contact Log${r.contacts.length ? ` (${r.contacts.length})` : ''}${lastContact ? ` · last ${uwEsc(uwFmtWhen(lastContact.at))}` : ''}</div>
            <div style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap;">
                <select id="uwType_${e.id}" title="Type of contact" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;font-family:inherit;background:#fff;">
                    <option value="Call">📞 Call</option>
                    <option value="Text">💬 Text</option>
                    <option value="Voicemail">📩 Voicemail</option>
                    <option value="Email">✉️ Email</option>
                </select>
                <textarea id="uwNote_${e.id}" rows="2" placeholder="Notes about this interaction — what was discussed, what's still needed…" style="flex:1;min-width:200px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;font-family:inherit;resize:vertical;"></textarea>
                <button class="btn-primary btn-sm" onclick="uwLogContact(${e.id})" style="white-space:nowrap;"><i data-lucide="phone-call"></i> Log Contact</button>
            </div>
            <div style="margin-top:5px;font-size:11px;color:#94a3b8;">Will be logged as <strong style="color:#475569;">${uwEsc(currentUser || 'this agent')}</strong> at the current time.</div>
            <div style="margin-top:8px;">${contactsHtml}</div>
        </div>
    </div>`;
}

function uwToggleItem(entryId, idx) {
    const data = JSON.parse(localStorage.getItem('binderData')) || [];
    const entry = data.find(d => d.id === entryId);
    if (!entry) return;
    const item = uwPendingItems(entry)[idx];
    if (!item) return;
    const store = uwGetStore();
    const rec = store[entryId] || (store[entryId] = { items: {}, contacts: [] });
    if (!rec.items) rec.items = {};
    if (rec.items[item] && rec.items[item].satisfied) {
        delete rec.items[item];
    } else {
        rec.items[item] = { satisfied: true, at: Date.now(), by: currentUser || '' };
    }
    // Record who cleared it when this toggle completes the set; clear it if reopened.
    const pending = uwPendingItems(entry);
    const nowCleared = pending.length > 0 && pending.every(i => rec.items[i] && rec.items[i].satisfied);
    if (nowCleared) {
        rec.clearedBy = currentUser || '';
        if (!rec.clearedAt) rec.clearedAt = Date.now();
        _uwJustCleared.add(entryId);
    } else {
        delete rec.clearedBy; delete rec.clearedAt;
        _uwJustCleared.delete(entryId);
    }
    uwSaveStore(store, (rec.items[item] ? 'marking "' : 'reopening "') + item + '" for ' + (entry.customerName || 'client'));
    renderUnderwriting();
}

function uwSatisfyAll(entryId) {
    const data = JSON.parse(localStorage.getItem('binderData')) || [];
    const entry = data.find(d => d.id === entryId);
    if (!entry) return;
    const store = uwGetStore();
    const rec = store[entryId] || (store[entryId] = { items: {}, contacts: [] });
    if (!rec.items) rec.items = {};
    uwPendingItems(entry).forEach(item => {
        rec.items[item] = { satisfied: true, at: Date.now(), by: currentUser || '' };
    });
    rec.clearedBy = currentUser || '';
    rec.clearedAt = Date.now();
    uwSaveStore(store, 'Mark All Satisfied for ' + (entry.customerName || 'client'));
    _uwJustCleared.add(entryId); // keep it visible with its green border in Open
    renderUnderwriting();
}

function uwReopen(entryId) {
    const store = uwGetStore();
    if (store[entryId]) {
        store[entryId].items = {};
        delete store[entryId].clearedBy;
        delete store[entryId].clearedAt;
        uwSaveStore(store, 'reopen');
    }
    _uwJustCleared.delete(entryId);
    renderUnderwriting();
}

// Icon + name for a logged contact's type (defaults to Call for old records).
function uwTypeLabel(type) {
    const icons = { Call: '📞', Text: '💬', Voicemail: '📩', Email: '✉️' };
    const t = type || 'Call';
    return `${icons[t] || '📞'} ${uwEsc(t)}`;
}

function uwDeleteContact(entryId, idx) {
    const store = uwGetStore();
    const rec = store[entryId];
    if (!rec || !Array.isArray(rec.contacts)) return;
    if (idx < 0 || idx >= rec.contacts.length) return;
    if (!confirm('Remove this contact log entry?')) return;
    rec.contacts.splice(idx, 1);
    uwSaveStore(store, 'contact log removal');
    renderUnderwriting();
}

function uwLogContact(entryId) {
    // Record the interaction with a timestamp (stamped the moment the agent
    // clicks), the contact type, plus whatever notes were typed in.
    const noteEl = document.getElementById('uwNote_' + entryId);
    const typeEl = document.getElementById('uwType_' + entryId);
    const note = noteEl ? noteEl.value.trim() : '';
    const type = typeEl ? typeEl.value : 'Call';
    // Always attribute the contact to the agent who is signed in.
    const by = currentUser || '';
    const store = uwGetStore();
    const rec = store[entryId] || (store[entryId] = { items: {}, contacts: [] });
    if (!rec.contacts) rec.contacts = [];
    rec.contacts.push({ at: Date.now(), by, type, note });
    uwSaveStore(store, 'contact log');
    if (noteEl) noteEl.value = '';
    renderUnderwriting();
}

function renderProspectsDashboard() {
    const all = (JSON.parse(localStorage.getItem('prospectData')) || []).filter(p => p && p.status !== 'Removed');

    // Populate agent filter from the shared agent list
    const agentSel = document.getElementById('pdash_agentFilter');
    if (agentSel) {
        const current = agentSel.value;
        const agents = getAllAgents();
        agentSel.innerHTML = '<option value="" style="color:#111;">All Agents</option>' +
            agents.map(a => `<option value="${a}" style="color:#111;"${a === current ? ' selected' : ''}>${a}</option>`).join('');
    }
    const agentF = agentSel?.value || '';

    const prospects = agentF ? all.filter(p => (p.agent || '') === agentF) : all;
    const total = prospects.length;

    const STATUSES = ['Open', 'Contacted', 'Quoted', 'Closed', 'Lost'];
    const statusColors = {
        Open:'#3b82f6', Contacted:'#eab308', Quoted:'#8b5cf6', Closed:'#16a34a', Lost:'#ef4444'
    };
    const byStatus = { Open:0, Contacted:0, Quoted:0, Closed:0, Lost:0 };
    prospects.forEach(p => { const s = p.status || 'Open'; byStatus[s] = (byStatus[s] || 0) + 1; });

    const won     = byStatus.Closed;
    const lost    = byStatus.Lost;
    const active  = total - won - lost;
    const decided = won + lost;
    const convRate = decided > 0 ? Math.round((won / decided) * 100) : 0;

    // Follow-up buckets (only for prospects still in play)
    const today = getEasternDateString();
    const weekEnd = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() + 7); return d.toISOString().slice(0, 10); })();
    let overdue = 0, dueToday = 0, dueWeek = 0;
    prospects.forEach(p => {
        if (!p.followUpDate || p.status === 'Closed' || p.status === 'Lost') return;
        if (p.followUpDate < today) overdue++;
        else if (p.followUpDate === today) dueToday++;
        else if (p.followUpDate <= weekEnd) dueWeek++;
    });

    // Sub line
    const sub = document.getElementById('pdash_sub');
    if (sub) sub.textContent = `${total} prospect${total !== 1 ? 's' : ''}${agentF ? ' · ' + agentF : ''} · ${active} active`;

    // Stat cards
    const card = (label, value, bg, border, color) =>
        `<div style="background:${bg};border:1px solid ${border};border-radius:10px;padding:12px 14px;">
            <div style="font-size:10px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">${label}</div>
            <div style="font-size:22px;font-weight:800;color:#0f172a;">${value}</div>
        </div>`;
    const statsRow = document.getElementById('pdash_statsRow');
    if (statsRow) statsRow.innerHTML =
        card('Total Prospects', total, '#eff6ff', '#bfdbfe', '#1e40af') +
        card('Active', active, '#f5f3ff', '#ddd6fe', '#6d28d9') +
        card('Won (Closed)', won, '#f0fdf4', '#bbf7d0', '#166534') +
        card('Lost', lost, '#fef2f2', '#fecaca', '#991b1b') +
        card('Conversion Rate', convRate + '%', '#fff7ed', '#fed7aa', '#9a3412') +
        card('Follow-ups Overdue', overdue, overdue > 0 ? '#fef2f2' : '#f8fafc', overdue > 0 ? '#fecaca' : '#e2e8f0', overdue > 0 ? '#991b1b' : '#64748b');

    // Follow-up alert banner
    const fu = document.getElementById('pdash_followups');
    if (fu) {
        if (overdue + dueToday + dueWeek > 0) {
            const chip = (n, txt, bg, col) => n > 0
                ? `<span style="display:inline-flex;align-items:center;gap:5px;background:${bg};color:${col};padding:5px 12px;border-radius:20px;font-size:12px;font-weight:700;">${n} ${txt}</span>`
                : '';
            fu.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 0;border-bottom:1px solid var(--gray-200);">
                <span style="font-size:12px;font-weight:700;color:#334155;">📞 Follow-ups:</span>
                ${chip(overdue, 'overdue', '#fee2e2', '#991b1b')}
                ${chip(dueToday, 'due today', '#fef9c3', '#854d0e')}
                ${chip(dueWeek, 'this week', '#dbeafe', '#1e40af')}
            </div>`;
        } else {
            fu.innerHTML = '';
        }
    }

    // Horizontal bar helper
    const barBlock = (rows, colorFn) => {
        if (!rows.length) return '<div style="font-size:13px;color:#94a3b8;font-style:italic;">No data</div>';
        const max = Math.max(...rows.map(r => r.count), 1);
        return rows.map(r => {
            const pct = Math.round((r.count / max) * 100);
            const c = colorFn ? colorFn(r.label) : '#1d4ed8';
            return `<div class="prod-bar-row" style="margin-bottom:8px;">
                <div class="prod-bar-label" style="width:110px;">${r.label}</div>
                <div class="prod-bar-track" style="height:26px;">
                    <div class="prod-bar-fill" style="width:${Math.max(pct, 4)}%;background:${c};">
                        <span style="font-size:12px;font-weight:700;color:#fff;">${r.count}</span>
                    </div>
                </div>
            </div>`;
        }).join('');
    };

    // Pipeline by status (fixed order)
    const pipeline = document.getElementById('pdash_pipeline');
    if (pipeline) pipeline.innerHTML = barBlock(
        STATUSES.map(s => ({ label: s, count: byStatus[s] })),
        (lbl) => statusColors[lbl] || '#1d4ed8'
    );

    // Group helper
    const groupCounts = (field) => {
        const g = {};
        prospects.forEach(p => { const k = (p[field] || '').trim() || '—'; g[k] = (g[k] || 0) + 1; });
        return Object.entries(g).map(([label, count]) => ({ label, count }))
            .sort((a, b) => b.count - a.count).slice(0, 8);
    };

    const byAgent = document.getElementById('pdash_byAgent');
    if (byAgent) byAgent.innerHTML = barBlock(groupCounts('agent'), () => '#0d9488');

    const bySource = document.getElementById('pdash_bySource');
    if (bySource) bySource.innerHTML = barBlock(groupCounts('source'), () => '#7c3aed');

    const byLOB = document.getElementById('pdash_byLOB');
    if (byLOB) byLOB.innerHTML = barBlock(groupCounts('lob'), () => '#d97706');

    if (typeof refreshIcons === 'function') refreshIcons();
}

// On Daily Sales Entry: if we arrived from a prospect marked Sold, prefill
// the customer fields and show a banner so the entry validates that sale.
function salesCheckProspectSale() {
    let sale = null;
    try { sale = JSON.parse(sessionStorage.getItem('uibProspectSale') || 'null'); } catch (e) { sale = null; }
    if (!sale) return;
    try { sessionStorage.removeItem('uibProspectSale'); } catch (e) {}
    const set = (id, v) => { const el = document.getElementById(id); if (el && v && !el.value) el.value = v; };
    set('customerName', sale.name);
    set('customerPhone', sale.phone);
    set('customerEmail', sale.email);
    set('referredBy', sale.referredBy);
    const src = document.getElementById('source');
    if (src && sale.source && [...src.options].some(o => o.value === sale.source)) src.value = sale.source;
    const form = document.getElementById('agentForm');
    if (form && !document.getElementById('prospectSaleBanner')) {
        const b = document.createElement('div');
        b.id = 'prospectSaleBanner';
        b.style.cssText = 'margin:0 0 16px;padding:12px 16px;border-radius:12px;background:linear-gradient(135deg,#ecfdf5,#d1fae5);border:1.5px solid #6ee7b7;color:#065f46;font-weight:600;font-size:14px;display:flex;align-items:center;gap:10px;';
        b.innerHTML = `💰 Validating sale for prospect <strong>${(sale.name || '').replace(/</g, '&lt;')}</strong> — complete and save this entry to record the policy.`;
        form.parentNode.insertBefore(b, form);
    }
    const nameEl = document.getElementById('customerName');
    if (nameEl) nameEl.focus();
}

// ── Prospect outcomes: Sold / Lost ───────────────────────────────
function _prospectSave(prospects) {
    localStorage.setItem('prospectData', JSON.stringify(prospects));
    if (typeof renderNavMonthStats === 'function') renderNavMonthStats();
}
function _prospectFullName(p) { return `${p.firstName || ''} ${p.lastName || ''}`.trim(); }

// Sold: the prospect leaves the active list (status Closed) and the agent is
// taken to Daily Sales Entry, prefilled, to record the policy that validates
// the sale.
function prospectMarkSold(id) {
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    const name = _prospectFullName(p) || 'this prospect';
    if (!confirm(`Mark ${name} as SOLD?\n\nThe prospect will be removed from the active list and you will be asked to create the Daily Sales Entry that validates the sale.`)) return;
    p.status = 'Closed';
    p.soldAt = new Date().toISOString();
    p.soldBy = currentUser || '';
    _prospectSave(prospects);
    _prospectCloseInAMS(p);
    if (typeof renderProspectsDashboard === 'function') renderProspectsDashboard();
    renderProspectsTable();

    if (confirm(`Create the Daily Sales Entry for ${name} now to validate the sale?`)) {
        try {
            sessionStorage.setItem('uibProspectSale', JSON.stringify({
                prospectId: p.id, name, phone: p.phone || '', email: p.email || '',
                lob: p.lob || '', source: p.source || '', referredBy: p.referredBy || '', agent: p.agent || ''
            }));
        } catch (e) {}
        sessionStorage.setItem('uibCurrentUser', currentUser || '');
        window.location.href = './dailysalesentry';
    }
}

// A sold prospect leaves the AMS prospect report: its client record, when
// it has one, is marked Closed there.
function _prospectCloseInAMS(p) {
    try {
        const key = amsClientKeyFromName(_prospectFullName(p));
        const contacts = JSON.parse(localStorage.getItem('amsClientData')) || {};
        const rec = contacts[key];
        if (!rec || !rec.prospectStatus || rec.prospectStatus === 'Closed') return;
        rec.prospectStatus = 'Closed';
        rec.prospectClosedAt = new Date().toISOString();
        rec.updatedAt = rec.prospectClosedAt;
        localStorage.setItem('amsClientData', JSON.stringify(contacts));
        if (typeof driveSet === 'function') driveSet('amsClientData', contacts);
    } catch (e) { console.warn('Could not close the prospect in the AMS', e); }
}

// Lost: status Lost, and the client's info is archived in the AMS as an
// "Inactive Prospect" so the history is kept.
function prospectMarkLost(id) {
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    const name = _prospectFullName(p) || 'this prospect';
    if (!confirm(`Mark ${name} as LOST?\n\nThe prospect will be archived into the AMS as an Inactive Prospect.`)) return;
    p.status = 'Lost';
    p.lostAt = new Date().toISOString();
    p.lostBy = currentUser || '';
    _prospectSave(prospects);
    archiveProspectToAMS(p);
    if (typeof renderProspectsDashboard === 'function') renderProspectsDashboard();
    renderProspectsTable();
}

// ── Take the Lead ────────────────────────────────────────────────
// Any signed-in agent can claim a still-active prospect from the list.
// The claimer becomes the assigned agent; whoever held it before is kept
// in previousAgent so the handover stays on the record.
function _prospectAgentList(p) {
    return String((p && p.agent) || '').split(',').map(s => s.trim()).filter(Boolean);
}
function _prospectIsMine(p, who) {
    const me = String(who || '').trim().toLowerCase();
    return !!me && _prospectAgentList(p).some(a => a.toLowerCase() === me);
}

function prospectTakeLead(id) {
    const me = (currentUser || '').trim();
    if (!me) { alert('Sign in first — the lead is assigned to whoever takes it.'); return; }

    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    if (p.status === 'Closed' || p.status === 'Lost') { alert('This prospect is already closed.'); return; }

    const name    = _prospectFullName(p) || 'this prospect';
    const holders = _prospectAgentList(p).filter(a => a.toLowerCase() !== me.toLowerCase());
    if (_prospectIsMine(p, me) && !holders.length) { alert(`${name} is already assigned to you.`); return; }

    const who = holders.length ? holders.join(', ') : '';
    if (!confirm(`Take the lead on ${name}?\n\n${who ? `Currently assigned to ${who}. You will replace them as the assigned agent.` : 'It has no assigned agent. You will become the assigned agent.'}`)) return;

    if (who) p.previousAgent = who;
    p.agent   = me;
    p.takenBy = me;
    p.takenAt = new Date().toISOString();

    _prospectSave(prospects);
    if (typeof renderProspectsDashboard === 'function') renderProspectsDashboard();
    renderProspectsTable();

    // Straight into the checklist of what is still needed from the client.
    prospectOpenPending(id);
}

// ── Pending items on a prospect ──────────────────────────────────
// What the agent is still waiting on from the client. Opens by itself
// right after a lead is taken, and from the 📋 button on any row.
const PROSPECT_PENDING_ITEMS = [
    '4 Point Inspection',
    'Wind Mitigation Inspection',
    "Driver's License (DL)",
    'VIN Number',
    'Prior Dec Page',
    'Other'
];
let _prospectPendingId = null;

function _prospectPendingList(p) {
    return Array.isArray(p && p.pendingItems) ? p.pendingItems : [];
}

function prospectOpenPending(id) {
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    _prospectPendingId = id;

    const chosen = _prospectPendingList(p);
    document.getElementById('prospectPendingWho').textContent =
        `${_prospectFullName(p) || 'This prospect'}${p.agent ? ' · ' + p.agent : ''}`;

    document.getElementById('prospectPendingList').innerHTML = PROSPECT_PENDING_ITEMS.map((item, i) => `
        <label style="display:flex;align-items:center;gap:11px;padding:11px 14px;cursor:pointer;font-size:14px;color:#374151;background:${i % 2 ? '#fafafa' : '#fff'};"
               onmouseover="this.style.background='#f3f4f6'" onmouseout="this.style.background='${i % 2 ? '#fafafa' : '#fff'}'">
            <input type="checkbox" class="prospect-pending-cb" value="${_esc(item)}" ${chosen.includes(item) ? 'checked' : ''}
                   ${item === 'Other' ? 'onchange="prospectPendingOtherToggle()"' : ''}
                   style="width:16px;height:16px;accent-color:#7c3aed;cursor:pointer;">
            ${_esc(item)}
        </label>`).join('') + `
        <div id="prospectPendingOtherRow" style="display:${chosen.includes('Other') ? 'block' : 'none'};padding:10px 14px;background:#faf5ff;border-top:1px solid #e9d5ff;">
            <input type="text" id="prospectPendingOther" placeholder="What else is outstanding?" value="${_esc(p.pendingOther || '')}"
                   style="width:100%;padding:8px 10px;border:1px solid #d8b4fe;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>`;

    document.getElementById('prospectPendingNote').value = p.pendingNote || '';
    const m = document.getElementById('prospectPendingModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    refreshIcons();
}

function prospectPendingOtherToggle() {
    const on  = [...document.querySelectorAll('.prospect-pending-cb')].some(cb => cb.value === 'Other' && cb.checked);
    const row = document.getElementById('prospectPendingOtherRow');
    if (row) row.style.display = on ? 'block' : 'none';
    if (on) document.getElementById('prospectPendingOther')?.focus();
}

function prospectClosePending() {
    document.getElementById('prospectPendingModal').classList.remove('active');
    _prospectPendingId = null;
}

function prospectSavePending() {
    if (!_prospectPendingId) return prospectClosePending();
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === _prospectPendingId);
    if (!p) return prospectClosePending();

    const items = [...document.querySelectorAll('.prospect-pending-cb:checked')].map(cb => cb.value);
    const other = (document.getElementById('prospectPendingOther')?.value || '').trim();
    p.pendingItems     = items;
    p.pendingOther     = items.includes('Other') ? other : '';
    p.pendingNote      = (document.getElementById('prospectPendingNote').value || '').trim();
    p.pendingUpdatedAt = new Date().toISOString();
    p.pendingUpdatedBy = currentUser || '';

    _prospectSave(prospects);
    prospectClosePending();
    if (typeof renderProspectsDashboard === 'function') renderProspectsDashboard();
    renderProspectsTable();
}

function archiveProspectToAMS(p) {
    const name = _prospectFullName(p);
    const key = amsClientKeyFromName(name);
    if (!key) return;
    try {
        const contacts = JSON.parse(localStorage.getItem('amsClientData')) || {};
        const existing = contacts[key] || {};
        const now = new Date().toISOString();
        const when = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const notes = Array.isArray(existing.notes) ? existing.notes.slice() : [];
        const noteText = `Lost prospect archived ${when} by ${currentUser || 'agent'}` +
            (p.lob ? ` · Interested in: ${p.lob}` : '') +
            (p.followUpDate ? ` · Follow-up was: ${p.followUpDate}` : '') +
            (p.notes ? ` · Notes: ${p.notes}` : '');
        notes.push({ text: noteText, author: currentUser || '', date: now });
        contacts[key] = {
            ...existing,
            firstName:      existing.firstName     || p.firstName || '',
            lastName:       existing.lastName      || p.lastName  || '',
            phone1:         existing.phone1        || p.phone     || '',
            phone2:         existing.phone2        || p.phone2    || '',
            email:          existing.email         || p.email     || '',
            dob:            existing.dob           || p.dob       || '',
            address:        existing.address       || p.address   || '',
            city:           existing.city          || p.city      || '',
            state:          existing.state         || p.state     || '',
            zip:            existing.zip           || p.zip       || '',
            assignedAgent:  existing.assignedAgent || p.agent     || '',
            referral:       existing.referral      || p.referredBy || '',
            referralSource: existing.referralSource|| p.source    || '',
            // Only a client with no policies on file becomes an Inactive Prospect.
            clientStatus:   (existing.clientStatus && /active/i.test(existing.clientStatus) && !/inactive/i.test(existing.clientStatus))
                                ? existing.clientStatus : 'Inactive Prospect',
            prospectId:     p.id,
            prospectStatus: 'Lost',
            prospectLostAt: now,
            notes,
            updatedAt: now,
            createdAt: existing.createdAt || now,
            createdBy: existing.createdBy || (currentUser || '')
        };
        localStorage.setItem('amsClientData', JSON.stringify(contacts));
        if (typeof driveSet === 'function') driveSet('amsClientData', contacts);
    } catch (e) {
        console.warn('Could not archive prospect into AMS', e);
    }
}

// ── Report a prospect for removal ────────────────────────────────
// Anyone can flag a prospect that should not be on the list (a duplicate,
// a wrong number, someone who asked not to be contacted). The request
// sits on the record until an Executive Admin removes it or keeps it.
// Executive Admins see a banner on Prospects and a red count on the
// Prospects button until every report is handled.
function _prospectIsExec() { return !!(window.UIBAuth && UIBAuth.isExecutive && UIBAuth.isExecutive()); }
function _prospectReported(list) { return (list || []).filter(p => p && p.removalRequest && p.status !== 'Removed'); }

function prospectReport(id) {
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    const name = _prospectFullName(p) || p.businessName || 'this prospect';
    const reason = prompt(`Report ${name} for removal from the list.\n\nWhy should it be removed? (e.g. duplicate, wrong number, not interested, already a client)`);
    if (reason === null) return;
    if (!reason.trim()) { alert('Please give a short reason so the Executive Admins know why.'); return; }
    p.removalRequest = { by: currentUser || '', at: new Date().toISOString(), reason: reason.trim() };
    p.updatedAt = Date.now();
    _prospectSave(prospects);
    if (window.UIBAudit) try { UIBAudit.log('prospect_reported', name, { id, reason: reason.trim() }); } catch (e) {}
    renderProspectsTable();
    alert(`Reported. The Executive Admins will see ${name} in their removal list.`);
}

function prospectApproveRemoval(id) {
    if (!_prospectIsExec()) { alert('Only Executive Admins can remove prospects.'); return; }
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    const name = _prospectFullName(p) || p.businessName || 'this prospect';
    if (!confirm(`Remove ${name} from the prospect list?\n\nReported by ${p.removalRequest?.by || '—'}: ${p.removalRequest?.reason || ''}`)) return;
    p.status = 'Removed';
    p.removedBy = currentUser || '';
    p.removedAt = new Date().toISOString();
    p.updatedAt = Date.now();
    _prospectSave(prospects);
    if (window.UIBAudit) try { UIBAudit.log('prospect_removed', name, { id }); } catch (e) {}
    if (typeof renderProspectsDashboard === 'function') renderProspectsDashboard();
    renderProspectsTable();
}

function prospectDismissReport(id) {
    if (!_prospectIsExec()) return;
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const p = prospects.find(x => x.id === id);
    if (!p) return;
    p.reportDismissed = Object.assign({}, p.removalRequest, { keptBy: currentUser || '', keptAt: new Date().toISOString() });
    delete p.removalRequest;
    p.updatedAt = Date.now();
    _prospectSave(prospects);
    if (window.UIBAudit) try { UIBAudit.log('prospect_report_kept', _prospectFullName(p), { id }); } catch (e) {}
    renderProspectsTable();
}

function prospectShowReported() {
    const f = document.getElementById('prospectFilterStatus'); if (f) f.value = 'all';
    const s = document.getElementById('prospectSearch'); if (s) s.value = '';
    const a = document.getElementById('prospectFilterAgent'); if (a) a.value = '';
    renderProspectsTable();
    setTimeout(() => document.querySelector('#prospectsTableBody tr[style*="fff5f5"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
}

function _prospectRenderReportBanner(prospects) {
    const reported = _prospectIsExec() ? _prospectReported(prospects) : [];
    const tbody = document.getElementById('prospectsTableBody');
    const table = tbody && tbody.closest('table');
    const host  = table && (table.parentElement || table);
    let el = document.getElementById('prospectReportBanner');
    if (!reported.length) { if (el) el.remove(); _prospectUpdateReportBadges(0); return; }
    if (!el && host) {
        el = document.createElement('div');
        el.id = 'prospectReportBanner';
        host.parentElement.insertBefore(el, host);
    }
    if (el) el.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px 16px;margin:0 0 12px;color:#991b1b;font-size:13px;">
        <div><b>🚩 ${reported.length} prospect${reported.length !== 1 ? 's' : ''} reported for removal.</b>
        <span style="color:#b45309;">${reported.slice(0, 4).map(p => _esc(_prospectFullName(p) || p.businessName || '—')).join(', ')}${reported.length > 4 ? '…' : ''}</span></div>
        <button class="btn-danger btn-sm" onclick="prospectShowReported()">Review</button></div>`;
    _prospectUpdateReportBadges(reported.length);
}

// A red count on every Prospects button, for Executive Admins only.
function _prospectUpdateReportBadges(n) {
    if (n === undefined) {
        let list = []; try { list = JSON.parse(localStorage.getItem('prospectData')) || []; } catch (e) {}
        n = _prospectIsExec() ? _prospectReported(list).length : 0;
    }
    document.querySelectorAll('button[onclick^="showProspectsSection"]').forEach(b => {
        let badge = b.querySelector('.prospect-report-badge');
        if (!n) { if (badge) badge.remove(); return; }
        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'prospect-report-badge';
            badge.style.cssText = 'margin-left:6px;background:#dc2626;color:#fff;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:800;';
            b.appendChild(badge);
        }
        badge.textContent = n;
        badge.title = n + ' prospect' + (n !== 1 ? 's' : '') + ' reported for removal';
    });
}
setInterval(() => { try { _prospectUpdateReportBadges(); } catch (e) {} }, 30000);
document.addEventListener('DOMContentLoaded', () => setTimeout(() => { try { _prospectUpdateReportBadges(); } catch (e) {} }, 4000));

function renderProspectsTable() {
    _fillAgentFilter('prospectFilterAgent');
    const prospects = JSON.parse(localStorage.getItem('prospectData')) || [];
    const search    = (document.getElementById('prospectSearch')?.value || '').toLowerCase();
    const agentF    = document.getElementById('prospectFilterAgent')?.value || '';
    const statusF   = document.getElementById('prospectFilterStatus')?.value || '';

    const filtered = prospects.filter(p => {
        const name = `${p.firstName} ${p.lastName}`.toLowerCase();
        const matchSearch = !search ||
            name.includes(search) ||
            [p.phone, p.phone2, p.email, p.lob, p.businessName, p.address, p.city, p.zip,
             p.currentCarrier, p.currentPolicyNumber, p.notes]
                .some(v => String(v || '').toLowerCase().includes(search));
        const matchAgent  = !agentF  || p.agent === agentF;
        const st = p.status || 'Open';
        if (st === 'Removed') return false;          // removed by an Executive Admin after a report
        const matchStatus = statusF === 'all' ? true
            : statusF ? st === statusF
            : (st !== 'Closed' && st !== 'Lost');   // default view: still-active prospects
        return matchSearch && matchAgent && matchStatus;
    });

    // Sort newest first
    filtered.sort((a, b) => b.id.localeCompare(a.id));

    const tbody = document.getElementById('prospectsTableBody');
    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--gray-400);padding:32px;">No prospects found.</td></tr>';
        document.getElementById('prospectCount').textContent = '';
        _prospectRenderReportBanner(prospects);
        return;
    }

    const statusColors = {
        'Open':      'background:#eff6ff;color:#1d4ed8;',
        'Contacted': 'background:#fef9c3;color:#854d0e;',
        'Quoted':    'background:#f0fdf4;color:#166534;',
        'Closed':    'background:#d1fae5;color:#065f46;',
        'Lost':      'background:#fef2f2;color:#991b1b;'
    };

    tbody.innerHTML = filtered.map(p => {
        const fullName  = `${p.firstName || ''} ${p.lastName || ''}`.trim();
        const sStyle    = statusColors[p.status] || '';
        const followUp  = p.followUpDate ? new Date(p.followUpDate + 'T00:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—';
        // Outstanding paperwork, shown as chips under the client's name.
        const pending      = _prospectPendingList(p);
        const pendingCount = pending.length;
        const pendingChips = pending.map(it => {
            const label = it === 'Other' ? (p.pendingOther ? `Other: ${p.pendingOther}` : 'Other') : it;
            return `<span style="display:inline-block;margin:2px 3px 0 0;padding:2px 7px;border-radius:20px;font-size:10px;font-weight:700;background:#f5f3ff;color:#5b21b6;border:1px solid #ddd6fe;">${_esc(label)}</span>`;
        }).join('');
        // The rest of what is known about them, one quiet line under the name.
        const where   = [p.address, p.city, [p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
        const current = [p.currentCarrier, p.currentPolicyNumber ? `#${p.currentPolicyNumber}` : '',
                         p.policyExpiration ? `exp ${p.policyExpiration}` : '',
                         p.currentPremium ? `$${Number(p.currentPremium).toLocaleString('en-US')}` : ''].filter(Boolean).join(' · ');
        const detail  = [p.businessName && p.businessName !== fullName ? `🏢 ${_esc(p.businessName)}` : '', where ? `📍 ${_esc(where)}` : '',
                         current ? `🛡 ${_esc(current)}` : '',
                         p.quotedPremium ? `💬 quoted $${Number(p.quotedPremium).toLocaleString('en-US')}` : '',
                         p.dob ? `🎂 ${_esc(p.dob)}` : '']
                        .filter(Boolean).map(t => `<div style="font-size:11px;font-weight:400;color:var(--gray-500);margin-top:2px;">${t}</div>`).join('');
        const rr = p.removalRequest;
        const reportTag = rr ? `<div style="margin-top:4px;font-weight:400;"><span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:10.5px;font-weight:700;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;" title="${_esc(rr.reason || '')}">🚩 Reported by ${_esc(rr.by || '—')}${rr.reason ? ': ' + _esc(rr.reason.length > 60 ? rr.reason.slice(0, 60) + '…' : rr.reason) : ''}</span></div>` : '';
        const reportBtns = rr
            ? (_prospectIsExec() ? `<button class="btn-danger btn-sm" onclick="prospectApproveRemoval('${p.id}')" title="Remove this prospect from the list">🗑 Remove</button>
                <button class="btn-sm" onclick="prospectDismissReport('${p.id}')" title="Keep it on the list and clear the report" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;">↩ Keep</button>` : '')
            : `<button class="btn-sm" onclick="prospectReport('${p.id}')" title="Ask an Executive Admin to remove this prospect from the list" style="background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;">🚩 Report</button>`;
        return `<tr${rr ? ' style="background:#fff5f5;"' : ''}>
            <td style="font-weight:600;">${fullName}${detail}${pendingChips ? `<div style="margin-top:3px;font-weight:400;">${pendingChips}</div>` : ''}${reportTag}</td>
            <td>${p.phone || '—'}${p.phone2 ? `<div style="font-size:11px;color:var(--gray-500);">${_esc(p.phone2)}</div>` : ''}</td>
            <td>${p.email || '—'}</td>
            <td>${p.lob || '—'}</td>
            <td>${p.source || '—'}</td>
            <td>${p.agent || '—'}${p.previousAgent ? `<div style="font-size:11px;color:var(--gray-500);">took over from ${p.previousAgent}</div>` : ''}</td>
            <td>${followUp}</td>
            <td><span style="padding:2px 10px;border-radius:20px;font-size:12px;font-weight:600;${sStyle}">${p.status || 'Open'}</span></td>
            <td style="font-size:12px;color:var(--gray-500);">${p.dateAdded || '—'}</td>
            <td style="max-width:200px;font-size:12px;color:var(--gray-600);" title="${_esc(p.notes || '')}">${p.notes ? _esc(p.notes.length > 90 ? p.notes.slice(0, 90) + '…' : p.notes) : '—'}</td>
            <td style="white-space:nowrap;">
                ${(p.status === 'Closed' || p.status === 'Lost') ? `<span style="font-size:12px;color:var(--gray-500);">${p.status === 'Closed' ? '✅ Sold' : '📁 Archived'}</span>` : `
                ${_prospectIsMine(p, currentUser) && _prospectAgentList(p).length === 1
                    ? `<span title="You are the assigned agent" style="display:inline-block;padding:3px 9px;border-radius:20px;font-size:11px;font-weight:700;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;">🙋 Yours</span>`
                    : `<button class="btn-sm" onclick="prospectTakeLead('${p.id}')" title="Assign this lead to yourself" style="background:linear-gradient(to right,#6d28d9,#7c3aed);color:#fff;border:none;">🙋 Take the Lead</button>`}
                <button class="btn-sm" onclick="prospectOpenPending('${p.id}')" title="What is still outstanding from this client" style="background:#f5f3ff;color:#5b21b6;border:1px solid #ddd6fe;">📋 Items${pendingCount ? ` (${pendingCount})` : ''}</button>
                <button class="btn-success btn-sm" onclick="prospectMarkSold('${p.id}')" title="Mark as sold and create the Daily Sales Entry">💰 Sold</button>
                <button class="btn-danger btn-sm" onclick="prospectMarkLost('${p.id}')" title="Mark as lost and archive into AMS as an Inactive Prospect">✖ Lost</button>`}
                ${reportBtns}
            </td>
        </tr>`;
    }).join('');

    document.getElementById('prospectCount').textContent =
        `Showing ${filtered.length} of ${prospects.length} prospect${prospects.length !== 1 ? 's' : ''}`;
    _prospectRenderReportBanner(prospects);

    if (window.UIBMotion) UIBMotion.animateTableRows(tbody);
}

// ── Verification Logs Section ──────────────────────────────────
// Values are stored as "Yes"/"No" (matches the New Log form and the
// downloaded PDF form). Always compare case-insensitively.
function _vlIsYes(val) { return String(val || '').toLowerCase() === 'yes'; }

function showVerificationLogsSection() {
    showSection('verificationLogsSection');
    renderVerificationLogsDashboard();
    renderVerificationLogsTable();
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateSection(document.getElementById('verificationLogsSection'));
}

function renderVerificationLogsDashboard() {
    const all = JSON.parse(localStorage.getItem('verificationLogs')) || [];

    // Populate agent filter from the shared agent list
    const agentSel = document.getElementById('vldash_agentFilter');
    if (agentSel) {
        const current = agentSel.value;
        const agents = getAllAgents();
        agentSel.innerHTML = '<option value="" style="color:#111;">All Agents</option>' +
            agents.map(a => `<option value="${a}" style="color:#111;"${a === current ? ' selected' : ''}>${a}</option>`).join('');
    }
    const agentF = agentSel?.value || '';

    const logs = agentF ? all.filter(l => (l.agent || '') === agentF) : all;
    const total = logs.length;

    const today   = getEasternDateString();
    const weekAgo = (() => { const d = new Date(today + 'T00:00:00'); d.setDate(d.getDate() - 6); return d.toISOString().slice(0, 10); })();

    const todayCount = logs.filter(l => l.date === today).length;
    const weekCount  = logs.filter(l => l.date >= weekAgo && l.date <= today).length;

    const yesRate = (field) => {
        if (!total) return 0;
        const yes = logs.filter(l => _vlIsYes(l[field])).length;
        return Math.round((yes / total) * 100);
    };
    const ackRate  = yesRate('acknowledged');
    const permRate = yesRate('permissionToFollowUp');
    const confRate = yesRate('agentConfirmed');

    // Sub line
    const sub = document.getElementById('vldash_sub');
    if (sub) sub.textContent = `${total} log${total !== 1 ? 's' : ''}${agentF ? ' · ' + agentF : ''} · ${weekCount} this week`;

    // Stat cards
    const card = (label, value, bg, border, color) =>
        `<div style="background:${bg};border:1px solid ${border};border-radius:10px;padding:12px 14px;">
            <div style="font-size:10px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">${label}</div>
            <div style="font-size:22px;font-weight:800;color:#0f172a;">${value}</div>
        </div>`;
    const statsRow = document.getElementById('vldash_statsRow');
    if (statsRow) statsRow.innerHTML =
        card('Total Logs', total, '#f5f3ff', '#ddd6fe', '#6d28d9') +
        card('Today', todayCount, '#eff6ff', '#bfdbfe', '#1e40af') +
        card('This Week', weekCount, '#f0fdf4', '#bbf7d0', '#166534') +
        card('Acknowledged', ackRate + '%', ackRate === 100 ? '#f0fdf4' : '#fff7ed', ackRate === 100 ? '#bbf7d0' : '#fed7aa', ackRate === 100 ? '#166534' : '#9a3412') +
        card('Permission to Follow Up', permRate + '%', permRate === 100 ? '#f0fdf4' : '#fff7ed', permRate === 100 ? '#bbf7d0' : '#fed7aa', permRate === 100 ? '#166534' : '#9a3412') +
        card('Agent Confirmed', confRate + '%', confRate === 100 ? '#f0fdf4' : '#fff7ed', confRate === 100 ? '#bbf7d0' : '#fed7aa', confRate === 100 ? '#166534' : '#9a3412');

    // Horizontal bar helper (same style as Prospects Dashboard)
    const barBlock = (rows, colorFn) => {
        if (!rows.length) return '<div style="font-size:13px;color:#94a3b8;font-style:italic;">No data</div>';
        const max = Math.max(...rows.map(r => r.count), 1);
        return rows.map(r => {
            const pct = Math.round((r.count / max) * 100);
            const c = colorFn ? colorFn(r.label) : '#7c3aed';
            return `<div class="prod-bar-row" style="margin-bottom:8px;">
                <div class="prod-bar-label" style="width:110px;">${r.label}</div>
                <div class="prod-bar-track" style="height:26px;">
                    <div class="prod-bar-fill" style="width:${Math.max(pct, 4)}%;background:${c};">
                        <span style="font-size:12px;font-weight:700;color:#fff;">${r.count}</span>
                    </div>
                </div>
            </div>`;
        }).join('');
    };

    // Compliance rates as bars (out of 100%)
    const compliance = document.getElementById('vldash_compliance');
    if (compliance) compliance.innerHTML = barBlock([
        { label: 'Acknowledged', count: ackRate },
        { label: 'Permission', count: permRate },
        { label: 'Confirmed', count: confRate }
    ], (lbl) => ({ 'Acknowledged':'#3b82f6', 'Permission':'#8b5cf6', 'Confirmed':'#16a34a' }[lbl] || '#7c3aed'));

    // Last 7 days trend
    const trendDays = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date(today + 'T00:00:00');
        d.setDate(d.getDate() - i);
        const iso = d.toISOString().slice(0, 10);
        const label = d.toLocaleDateString('en-US', { weekday: 'short' });
        trendDays.push({ label, count: logs.filter(l => l.date === iso).length });
    }
    const trend = document.getElementById('vldash_trend');
    if (trend) trend.innerHTML = barBlock(trendDays, () => '#6d28d9');

    // Group helper
    const groupCounts = (field) => {
        const g = {};
        logs.forEach(l => { const k = (l[field] || '').trim() || '—'; g[k] = (g[k] || 0) + 1; });
        return Object.entries(g).map(([label, count]) => ({ label, count }))
            .sort((a, b) => b.count - a.count).slice(0, 8);
    };

    const byAgent = document.getElementById('vldash_byAgent');
    if (byAgent) byAgent.innerHTML = barBlock(groupCounts('agent'), () => '#0d9488');

    const byDealer = document.getElementById('vldash_byDealer');
    if (byDealer) byDealer.innerHTML = barBlock(groupCounts('dealer'), () => '#d97706');

    if (typeof refreshIcons === 'function') refreshIcons();
}

function renderVerificationLogsTable() {
    _fillAgentFilter('vlFilterAgent');
    const logs    = JSON.parse(localStorage.getItem('verificationLogs')) || [];
    const search  = (document.getElementById('vlSearch')?.value || '').toLowerCase();
    const agentF  = document.getElementById('vlFilterAgent')?.value || '';
    const dealerF = document.getElementById('vlFilterDealer')?.value || '';

    const filtered = logs.filter(l => {
        const matchSearch = !search || (l.customerName || '').toLowerCase().includes(search);
        const matchAgent  = !agentF  || l.agent === agentF;
        const matchDealer = !dealerF || l.dealer === dealerF;
        return matchSearch && matchAgent && matchDealer;
    });

    // Sort newest first
    filtered.sort((a, b) => b.id.localeCompare(a.id));

    const tbody = document.getElementById('vlTableBody');
    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--gray-400);padding:32px;">No verification logs found.</td></tr>';
        document.getElementById('vlCount').textContent = '';
        return;
    }

    const yesStyle = 'background:#d1fae5;color:#065f46;';
    const noStyle  = 'background:#fef2f2;color:#991b1b;';
    // Deleting a verification log is restricted to the agent admins
    // (Alberto Manzor / Randy Diaz) — everyone else only edits/downloads.
    const canDelete = isAgentAdmin();

    tbody.innerHTML = filtered.map(l => {
        const ackStyle  = _vlIsYes(l.acknowledged)   ? yesStyle : noStyle;
        const permStyle = _vlIsYes(l.permissionToFollowUp) ? yesStyle : noStyle;
        const confStyle = _vlIsYes(l.agentConfirmed) ? yesStyle : noStyle;
        const badge = (val, style) =>
            `<span style="padding:2px 10px;border-radius:20px;font-size:12px;font-weight:600;${style}">${_vlIsYes(val) ? 'Yes' : 'No'}</span>`;
        return `<tr>
            <td>${l.date || '—'}</td>
            <td>${l.agent || '—'}</td>
            <td style="font-weight:600;">${l.customerName || '—'}</td>
            <td>${l.dealer || '—'}</td>
            <td>${badge(l.acknowledged, ackStyle)}</td>
            <td>${badge(l.permissionToFollowUp, permStyle)}</td>
            <td>${badge(l.agentConfirmed, confStyle)}</td>
            <td style="font-size:12px;color:var(--gray-500);">${l.timestamp || '—'}</td>
            <td style="white-space:nowrap;">
                <div style="display:flex;gap:4px;">
                    <button class="btn-sm btn-purple" onclick="openEditVerificationPermissionsModal('${l.id}')" title="Edit permissions"><i data-lucide="pencil"></i> Edit</button>
                    <button class="btn-sm btn-secondary" onclick="redownloadVerificationLog('${l.id}')" title="Download"><i data-lucide="download"></i></button>
                    ${canDelete ? `<button class="btn-sm btn-danger" onclick="deleteVerificationLog('${l.id}')" title="Delete log"><i data-lucide="trash-2"></i></button>` : ''}
                </div>
            </td>
        </tr>`;
    }).join('');

    document.getElementById('vlCount').textContent =
        `Showing ${filtered.length} of ${logs.length} log${logs.length !== 1 ? 's' : ''}`;

    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateTableRows(tbody);
}

// Delete a verification log. Restricted to the agent admins — the button is
// only rendered for them, and this re-checks so a stale page or a console
// call can't delete on another agent's login.
function deleteVerificationLog(id) {
    if (!isAgentAdmin()) {
        alert('Only Alberto Manzor and Randy Diaz can delete verification logs.');
        return;
    }
    const logs  = JSON.parse(localStorage.getItem('verificationLogs')) || [];
    const entry = logs.find(l => l.id === id);
    if (!entry) return;

    const who = `${entry.customerName || 'this customer'}${entry.dealer ? ' — ' + entry.dealer : ''}${entry.date ? ' (' + entry.date + ')' : ''}`;
    if (!confirm(`Delete the verification log for ${who}?\n\nThis removes it for everyone and cannot be undone.`)) return;

    vlMarkDeleted(id); // tombstone first, so the merge on push drops it everywhere
    const remaining = logs.filter(l => l.id !== id);
    localStorage.setItem('verificationLogs', JSON.stringify(remaining));

    renderVerificationLogsDashboard();
    renderVerificationLogsTable();
}

function redownloadVerificationLog(id) {
    const logs  = JSON.parse(localStorage.getItem('verificationLogs')) || [];
    const entry = logs.find(l => l.id === id);
    if (entry) downloadVerificationForm(entry);
}

// ── Edit Verification Log permissions ──────────────────────────
let _editingVerificationLogId = null;

function openEditVerificationPermissionsModal(id) {
    const logs  = JSON.parse(localStorage.getItem('verificationLogs')) || [];
    const entry = logs.find(l => l.id === id);
    if (!entry) return;
    _editingVerificationLogId = id;

    document.getElementById('evp_customerName').textContent = entry.customerName || '—';
    document.getElementById('evp_dealer').textContent = entry.dealer || '—';
    document.getElementById('evp_date').textContent = entry.date || '—';

    const setRadio = (name, val) => {
        const el = document.querySelector(`input[name="${name}"][value="${_vlIsYes(val) ? 'Yes' : 'No'}"]`);
        if (el) el.checked = true;
    };
    setRadio('evp_ack',  entry.acknowledged);
    setRadio('evp_perm', entry.permissionToFollowUp);
    setRadio('evp_conf', entry.agentConfirmed);

    const m = document.getElementById('editVerificationPermissionsModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
}

function closeEditVerificationPermissionsModal() {
    document.getElementById('editVerificationPermissionsModal').classList.remove('active');
    _editingVerificationLogId = null;
}

function saveEditVerificationPermissions() {
    if (!_editingVerificationLogId) return;
    const logs = JSON.parse(localStorage.getItem('verificationLogs')) || [];
    const entry = logs.find(l => l.id === _editingVerificationLogId);
    if (!entry) return;

    entry.acknowledged          = document.querySelector('input[name="evp_ack"]:checked')?.value  || 'No';
    entry.permissionToFollowUp  = document.querySelector('input[name="evp_perm"]:checked')?.value || 'No';
    entry.agentConfirmed        = document.querySelector('input[name="evp_conf"]:checked')?.value || 'No';
    entry.editedAt = getEasternTimestamp();

    localStorage.setItem('verificationLogs', JSON.stringify(logs));
    closeEditVerificationPermissionsModal();
    renderVerificationLogsDashboard();
    renderVerificationLogsTable();
}

// ── Daily Sales Entry Modal ────────────────────────────────────
let _selectedSalesLocation = '';
// Tracks which select id should auto-select the carrier name after a carrier save
let _carrierFormAutoSelect = null;

function openDailySalesModal() {
    _selectedSalesLocation = '';
    const locSel = document.getElementById('salesLocationSelect');
    if (locSel) locSel.value = '';
    setTodayDate();
    generateBinderNumber();
    refreshAllCarrierDropdowns();
    populateSourceDropdown('source', '');
    populateMGADropdown('mga', '');
    resetDriversVehicles();
    const m = document.getElementById('dailySalesModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    setTimeout(() => locSel?.focus(), 120);
}

function selectLocationAndOpenSales(location) {
    // Legacy — no longer used but kept for safety
    _selectedSalesLocation = location;
}

function closeDailySalesModal() {
    document.getElementById('dailySalesModal').classList.remove('active');
    _selectedSalesLocation = '';
    const locSel = document.getElementById('salesLocationSelect');
    if (locSel) locSel.value = '';
    clientLookupClear();
    // Clear any pending files that weren't saved
    _pendingEntryFiles = [];
    binderUpdateAttachButton();
    // Clear auto-calculated commission display
    const comm = document.getElementById('agencyCommission');
    const agent = document.getElementById('agentCommission');
    const label = document.getElementById('commissionRateLabel');
    const breakdown = document.getElementById('commissionBreakdown');
    if (comm) comm.value = '';
    if (agent) agent.value = '';
    if (label) { label.style.display = 'none'; label.textContent = ''; }
    if (breakdown) { breakdown.style.display = 'none'; breakdown.textContent = ''; }
}

// ── Source Dropdown Management ───────────────────────────────────────────────
const DEFAULT_SOURCES = ['Referral','Walk-In','Online','Phone','Repeat Client','Social Media','Agent Referral','Other'];

function getCustomSources() {
    try { return JSON.parse(localStorage.getItem('customSources')) || []; } catch(e) { return []; }
}

function saveCustomSources(arr) {
    localStorage.setItem('customSources', JSON.stringify(arr));
}

function populateSourceDropdown(selectId, selectedValue) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const all = [...DEFAULT_SOURCES, ...getCustomSources().filter(s => !DEFAULT_SOURCES.includes(s))];
    sel.innerHTML = '<option value="">Select Source</option>' +
        all.map(s => `<option value="${s}"${s===selectedValue?' selected':''}>${s}</option>`).join('') +
        '<option value="__add_new__">＋ Add New Source…</option>';
}

function sourceDropdownChanged(sel) {
    if (sel.value === '__add_new__') {
        sel.value = '';
        // Derive suffix from the select's own id (e.g. "sourceCom" -> "Com")
        // so the same handler works for both Personal and Commercial Lines.
        const suffix = sel.id.startsWith('source') ? sel.id.slice('source'.length) : '';
        openAddSourceModal(suffix);
    }
}

// ── Edit Modal: Source + Referral ＋ buttons ──────────────────

function editSourceDropdownChanged(sel) {
    if (sel.value === '__add_new__') {
        sel.value = '';
        openEditAddSourceModal();
    }
}

function openEditAddSourceModal() {
    const row = document.getElementById('editNewSourceRow');
    const inp = document.getElementById('editNewSourceInput');
    if (row) { row.style.display = 'block'; }
    if (inp) { inp.value = ''; inp.focus(); }
}

function cancelEditNewSource() {
    const row = document.getElementById('editNewSourceRow');
    if (row) row.style.display = 'none';
}

function saveEditNewSource() {
    const inp = document.getElementById('editNewSourceInput');
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }
    const customs = getCustomSources();
    const all = [...DEFAULT_SOURCES, ...customs];
    if (!all.map(s => s.toLowerCase()).includes(val.toLowerCase())) {
        customs.push(val);
        saveCustomSources(customs);
    }
    populateSourceDropdown('editSource', val);
    cancelEditNewSource();
}

function openEditAddReferralModal() {
    const row = document.getElementById('editNewReferralRow');
    const inp = document.getElementById('editNewReferralInput');
    if (row) { row.style.display = 'block'; }
    if (inp) { inp.value = ''; inp.focus(); }
}

function cancelEditNewReferral() {
    const row = document.getElementById('editNewReferralRow');
    if (row) row.style.display = 'none';
}

function saveEditNewReferral() {
    const inp = document.getElementById('editNewReferralInput');
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }
    const customs = getCustomReferrals();
    if (!customs.map(r => r.toLowerCase()).includes(val.toLowerCase())) {
        customs.push(val);
        saveCustomReferrals(customs);
    }
    populateEditReferralDropdown(val);
    cancelEditNewReferral();
}

function populateEditReferralDropdown(selectedValue) {
    const sel = document.getElementById('editReferredBy');
    if (!sel) return;
    const customs = getCustomReferrals();
    sel.innerHTML = '<option value="">— None —</option>' +
        customs.map(r => `<option value="${r}"${r === selectedValue ? ' selected' : ''}>${r}</option>`).join('');
}

function openAddSourceModal(suffix = '') {
    const row = document.getElementById('newSourceRow' + suffix);
    const inp = document.getElementById('newSourceInput' + suffix);
    if (row) { row.style.display = 'block'; }
    if (inp) { inp.value = ''; inp.focus(); }
}

function cancelNewSource(suffix = '') {
    const row = document.getElementById('newSourceRow' + suffix);
    if (row) row.style.display = 'none';
}

function saveNewSource(suffix = '') {
    const inp = document.getElementById('newSourceInput' + suffix);
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }

    const customs = getCustomSources();
    const all = [...DEFAULT_SOURCES, ...customs];
    if (all.map(s => s.toLowerCase()).includes(val.toLowerCase())) {
        // Already exists — just select it
        populateSourceDropdown('source' + suffix, val);
        document.getElementById('source' + suffix).value = val;
        cancelNewSource(suffix);
        return;
    }

    customs.push(val);
    saveCustomSources(customs);
    populateSourceDropdown('source' + suffix, val);
    document.getElementById('source' + suffix).value = val;
    cancelNewSource(suffix);
}

// ── MGA (Managing General Agency) — "+ Add" button next to the MGA field ──
const DEFAULT_MGAS = ['5Star','ACI-Ascendant','All Risk','Appalachian','Bass Underwriters','FastComp','Hiscox-London','Hull&Co','London Underwriters','MJ Kelly','Phyladelphia','SCU','Security Underwriters','Shelly Middle Brooks','Surety One','Tapco'];

function getCustomMGAs() {
    try { return JSON.parse(localStorage.getItem('customMGAs')) || []; } catch(e) { return []; }
}

function saveCustomMGAs(arr) {
    localStorage.setItem('customMGAs', JSON.stringify(arr));
}

function populateMGADropdown(selectId, selectedValue) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const all = [...DEFAULT_MGAS, ...getCustomMGAs().filter(m => !DEFAULT_MGAS.includes(m))];
    sel.innerHTML = '<option value="">Select MGA (Optional)</option>' +
        all.map(m => `<option value="${m}"${m === selectedValue ? ' selected' : ''}>${m}</option>`).join('');
}

// Every MGA <select> that can exist on a page — refreshed together so a
// newly-added MGA shows up everywhere, not just in the field that opened it.
const MGA_SELECT_IDS = ['mga', 'mgaCom', 'editMga'];

let _mgaFormAutoSelect = null;

// Bring a pop-up in front of whatever window is already open.
function _bringModalToFront(m) { if (m && m.parentNode === document.body) document.body.appendChild(m); else if (m) document.body.appendChild(m); m.style.zIndex = '10050'; }

// 'carrier' or 'mga' — the full carrier form doubles as the MGA form so both
// collect the same fields (name, phones, emails, commission rules).
let _carrierFormMode = 'carrier';

function _setCarrierFormMode(mode) {
    _carrierFormMode = mode;
    const lbl = document.querySelector('label[for="carrierName"]') ||
        (document.getElementById('carrierName') && document.getElementById('carrierName').closest('.form-group')?.querySelector('label'));
    if (lbl) lbl.textContent = mode === 'mga' ? 'MGA Name *' : 'Carrier Name *';
    const h = document.querySelector('#addEditCarrierModal form h4');
    if (h) h.textContent = mode === 'mga' ? 'MGA Information' : 'Carrier Information';
}

function openAddMgaModal(targetSelectId) {
    _mgaFormAutoSelect = targetSelectId || null;
    const full = document.getElementById('addEditCarrierModal');
    if (full) {
        _carrierFormAutoSelect = null;
        document.getElementById('carrierForm').reset();
        document.getElementById('commissionRulesTable').innerHTML = '<tr><td colspan="5" class="no-data" style="text-align: center;">No commission rules yet. Click "Add Rule" to add one.</td></tr>';
        _setCarrierFormMode('mga');
        document.getElementById('carrierFormTitle').textContent = 'Add New MGA';
        _bringModalToFront(full);
        full.classList.add('active');
        if (window.UIBMotion) UIBMotion.animateModalOpen(full);
        setTimeout(() => document.getElementById('carrierName')?.focus(), 80);
        return;
    }
    const inp = document.getElementById('modalMgaInput');
    if (inp) inp.value = '';
    const m = document.getElementById('addMgaModal');
    if (!m) return;
    _bringModalToFront(m);
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    setTimeout(() => inp?.focus(), 80);
}

function closeAddMgaModal() {
    const m = document.getElementById('addMgaModal');
    if (m) m.classList.remove('active');
}

function saveModalMga() {
    const inp = document.getElementById('modalMgaInput');
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }

    const customs = getCustomMGAs();
    const all = [...DEFAULT_MGAS, ...customs];
    if (!all.map(m => m.toLowerCase()).includes(val.toLowerCase())) {
        customs.push(val);
        saveCustomMGAs(customs);
    }

    const target = _mgaFormAutoSelect;
    MGA_SELECT_IDS.forEach(id => {
        const sel = document.getElementById(id);
        if (!sel) return;
        populateMGADropdown(id, id === target ? val : sel.value);
    });

    closeAddMgaModal();
}

// ── Client Lookup Search ──────────────────────────────────────────────────────
function clientLookupSearch(query) {
    const clearBtn = document.getElementById('clientLookupClear');
    const resultsDiv = document.getElementById('clientLookupResults');
    if (!resultsDiv) return;

    if (clearBtn) clearBtn.style.display = query ? 'block' : 'none';

    const q = query.trim().toLowerCase();
    if (q.length < 2) {
        resultsDiv.innerHTML = '';
        return;
    }

    // Search allData for matching customer names
    const matches = {};
    (allData || []).forEach(e => {
        const name = (e.customerName || '').trim();
        if (!name) return;
        if (name.toLowerCase().includes(q)) {
            if (!matches[name]) matches[name] = [];
            matches[name].push(e);
        }
    });

    const names = Object.keys(matches);

    if (names.length === 0) {
        resultsDiv.innerHTML = `
            <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:7px;font-size:13px;color:#166534;">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                <span><strong>No existing client found</strong> — this appears to be a new client. Go ahead!</span>
            </div>`;
        return;
    }

    const rows = names.slice(0, 8).map(name => {
        const entries = matches[name];
        const latest  = entries.sort((a,b) => (b.entryDate||'').localeCompare(a.entryDate||''))[0];
        const count   = entries.length;
        const carrier = latest.company || '—';
        const lob     = latest.lineOfBusiness || '—';
        const date    = latest.entryDate ? latest.entryDate.slice(0,10) : '—';
        const agent   = latest.agent || '—';
        const safeName = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `
            <div onclick="clientLookupSelect('${safeName}')"
                style="display:flex;align-items:center;justify-content:space-between;padding:9px 13px;border-radius:7px;border:1px solid #e2e8f0;background:#fff;cursor:pointer;margin-bottom:5px;transition:background .12s;"
                onmouseover="this.style.background='#eff6ff'" onmouseout="this.style.background='#fff'">
                <div style="flex:1;min-width:0;">
                    <div style="font-size:13px;font-weight:700;color:#1e293b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${name}</div>
                    <div style="font-size:11px;color:#64748b;margin-top:2px;">${lob} · ${carrier} · Last: ${date} · Agent: ${agent}</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;margin-left:10px;">
                    <span style="background:#fef3c7;color:#92400e;font-size:11px;font-weight:700;padding:2px 8px;border-radius:20px;">${count} ${count===1?'policy':'policies'}</span>
                    <span style="background:linear-gradient(to right,#1d4ed8,#2563eb);color:#fff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:6px;">Select</span>
                </div>
            </div>`;
    }).join('');

    const more = names.length > 8 ? `<div style="font-size:11px;color:#94a3b8;text-align:center;padding:4px;">…and ${names.length - 8} more results</div>` : '';

    resultsDiv.innerHTML = `
        <div style="font-size:11px;font-weight:600;color:#0369a1;margin-bottom:5px;padding:0 2px;">
            ⚠️ ${names.length} existing client${names.length>1?'s':''} found — select to auto-fill, or continue typing a new name
        </div>
        ${rows}${more}`;
}

function clientLookupSelect(name) {
    const input = document.getElementById('customerName');
    if (input) {
        input.value = name;
        input.dispatchEvent(new Event('input'));
        // Highlight the field briefly
        input.style.transition = 'box-shadow .3s';
        input.style.boxShadow = '0 0 0 3px rgba(29,78,216,.35)';
        setTimeout(() => input.style.boxShadow = '', 1200);
    }
    // Show returning-client badge in results
    const resultsDiv = document.getElementById('clientLookupResults');
    if (resultsDiv) {
        resultsDiv.innerHTML = `
            <div style="display:flex;align-items:center;gap:8px;padding:9px 12px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:7px;font-size:13px;color:#1d4ed8;">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                <span><strong>Returning client:</strong> "${name}" — Customer Name field has been filled in.</span>
            </div>`;
    }
    const clearBtn = document.getElementById('clientLookupInput');
    if (clearBtn) clearBtn.value = name;
}

// ── Agent Portal Universal Search ────────────────────────────

let _agentSearchTimer = null;

function agentGlobalSearchRun(query) {
    const clearBtn = document.getElementById('agentGlobalSearchClearBtn');
    const results  = document.getElementById('agentGlobalSearchResults');
    if (clearBtn) clearBtn.style.display = query ? 'block' : 'none';
    if (!results) return;

    clearTimeout(_agentSearchTimer);
    const q = query.trim().toLowerCase();

    if (q.length < 2) {
        results.innerHTML = '';
        return;
    }

    _agentSearchTimer = setTimeout(() => {
        const matches = (allData || []).filter(e => {
            return (e.customerName   || '').toLowerCase().includes(q) ||
                   (e.company        || '').toLowerCase().includes(q) ||
                   (e.policyNumber   || '').toLowerCase().includes(q) ||
                   (e.binderNumber   || '').toLowerCase().includes(q) ||
                   (e.lineOfBusiness || '').toLowerCase().includes(q) ||
                   (e.agent          || '').toLowerCase().includes(q) ||
                   (e.location       || '').toLowerCase().includes(q) ||
                   (e.policyType     || '').toLowerCase().includes(q) ||
                   (e.source         || '').toLowerCase().includes(q);
        }).sort((a, b) => (b.entryDate || '').localeCompare(a.entryDate || ''));

        if (matches.length === 0) {
            results.innerHTML = `<div style="padding:12px 14px;background:#fff;border-radius:8px;font-size:13px;color:#64748b;border:1px solid #e5e7eb;">No entries found for "<strong>${q}</strong>"</div>`;
            return;
        }

        const shown = matches.slice(0, 50);
        const rows  = shown.map(e => `
            <tr style="font-size:13px;">
                <td style="white-space:nowrap;color:#64748b;">${formatDate(e.entryDate)}</td>
                <td style="font-weight:600;color:#1e293b;">${e.customerName || '—'}</td>
                <td><span style="background:#eff6ff;color:#1d4ed8;padding:2px 7px;border-radius:10px;font-size:11px;font-weight:700;">${e.agent || '—'}</span></td>
                <td style="color:#374151;">${e.policyType || '—'}</td>
                <td style="color:#374151;">${e.lineOfBusiness || '—'}</td>
                <td style="font-weight:600;">${e.company || '—'}</td>
                <td style="font-family:monospace;font-size:12px;">${e.policyNumber || '—'}</td>
                <td style="font-weight:700;color:#0d1f3c;">$${parseFloat(e.totalPremium || 0).toFixed(2)}</td>
                <td style="color:#64748b;font-size:12px;">${e.location || '—'}</td>
            </tr>`).join('');

        const more = matches.length > 50 ? `<div style="padding:8px 14px;font-size:12px;color:#94a3b8;text-align:center;">Showing 50 of ${matches.length} results — refine your search for more</div>` : '';

        results.innerHTML = `
            <div style="font-size:12px;font-weight:600;color:#0369a1;margin-bottom:8px;padding:0 2px;">
                ${matches.length} result${matches.length !== 1 ? 's' : ''} found
            </div>
            <div style="overflow-x:auto;border-radius:10px;border:1px solid #e5e7eb;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.06);">
                <table style="width:100%;border-collapse:collapse;min-width:700px;">
                    <thead>
                        <tr style="background:#f8fafc;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.4px;">
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Date</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Customer</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Agent</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Type</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">LOB</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Carrier</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Policy #</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Premium</th>
                            <th style="padding:8px 12px;text-align:left;border-bottom:1px solid #e5e7eb;">Location</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows}
                    </tbody>
                </table>
            </div>
            ${more}`;
    }, 200);
}

function agentGlobalSearchClear() {
    const inp  = document.getElementById('agentGlobalSearch');
    const btn  = document.getElementById('agentGlobalSearchClearBtn');
    const res  = document.getElementById('agentGlobalSearchResults');
    if (inp) inp.value = '';
    if (btn) btn.style.display = 'none';
    if (res) res.innerHTML = '';
}

// ── Customer Name Autocomplete (BinderBook + AMS) ─────────────

let _cnDropdownIndex = -1;

function customerNameAutocomplete(query, suffix = '') {
    const dd = document.getElementById('customerNameDropdown' + suffix);
    if (!dd) return;
    const q = query.trim().toLowerCase();
    if (q.length < 2) { dd.style.display = 'none'; return; }

    // --- BinderBook matches ---
    const bbMatches = {};
    (allData || []).forEach(e => {
        const name = (e.customerName || '').trim();
        if (name.toLowerCase().includes(q)) {
            if (!bbMatches[name]) bbMatches[name] = [];
            bbMatches[name].push(e);
        }
    });

    // --- AMS matches ---
    const amsContacts = JSON.parse(localStorage.getItem('amsClientData') || '{}');
    const amsMatches  = {};
    Object.entries(amsContacts).forEach(([key, contact]) => {
        const name = contact.name || contact.displayName || key;
        if (name.toLowerCase().includes(q)) {
            amsMatches[name] = contact;
        }
    });

    // Merge: start with BinderBook names, add AMS-only names
    const allNames = new Map();
    Object.keys(bbMatches).forEach(n => allNames.set(n, { bb: bbMatches[n], ams: null }));
    Object.keys(amsMatches).forEach(n => {
        const key = n;
        if (allNames.has(key)) { allNames.get(key).ams = amsMatches[n]; }
        else allNames.set(key, { bb: null, ams: amsMatches[n] });
    });

    if (allNames.size === 0) { dd.style.display = 'none'; return; }

    _cnDropdownIndex = -1;
    const items = [...allNames.entries()].slice(0, 10);
    dd.innerHTML = items.map(([name, src], i) => {
        const bbCount  = src.bb ? src.bb.length : 0;
        const latest   = src.bb ? src.bb.sort((a,b)=>(b.entryDate||'').localeCompare(a.entryDate||''))[0] : null;
        const lob      = latest?.lineOfBusiness || '';
        const agent    = latest?.agent || '';
        const badges   = [];
        if (bbCount > 0) badges.push(`<span style="background:#dbeafe;color:#1d4ed8;font-size:11px;font-weight:700;padding:1px 7px;border-radius:10px;">📋 ${bbCount} ${bbCount===1?'policy':'policies'}</span>`);
        if (src.ams)     badges.push(`<span style="background:#dcfce7;color:#166534;font-size:11px;font-weight:700;padding:1px 7px;border-radius:10px;">🏢 AMS</span>`);
        const sub = [lob, agent].filter(Boolean).join(' · ');
        return `<div class="cn-dd-item" data-name="${name.replace(/"/g,'&quot;')}" data-index="${i}"
            onclick="customerNameSelect('${name.replace(/'/g,"\\'")}','${suffix}') "
            onmouseenter="customerNameDropdownHighlight(${i},'${suffix}')"
            style="padding:10px 14px;cursor:pointer;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <div style="min-width:0;">
                <div style="font-size:14px;font-weight:700;color:#1e293b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${name}</div>
                ${sub ? `<div style="font-size:11px;color:#64748b;margin-top:1px;">${sub}</div>` : ''}
            </div>
            <div style="display:flex;gap:5px;flex-shrink:0;">${badges.join('')}</div>
        </div>`;
    }).join('');

    dd.style.display = 'block';
}

function customerNameSelect(name, suffix = '') {
    const inp = document.getElementById('customerName' + suffix);
    if (inp) { inp.value = name; inp.dispatchEvent(new Event('input')); }
    customerNameDropdownHide(suffix);
    // Also sync the existing lookup bar
    const lu = document.getElementById('clientLookupInput');
    if (lu) { lu.value = name; clientLookupSearch(name); }
}

function customerNameDropdownHide(suffix = '') {
    const dd = document.getElementById('customerNameDropdown' + suffix);
    if (dd) dd.style.display = 'none';
    _cnDropdownIndex = -1;
}

function customerNameDropdownHighlight(index, suffix = '') {
    _cnDropdownIndex = index;
    document.querySelectorAll('#customerNameDropdown' + suffix + ' .cn-dd-item').forEach((el, i) => {
        el.style.background = i === index ? '#eff6ff' : '';
    });
}

function customerNameDropdownKeyNav(e, suffix = '') {
    const items = document.querySelectorAll('#customerNameDropdown' + suffix + ' .cn-dd-item');
    if (!items.length) return;
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        _cnDropdownIndex = Math.min(_cnDropdownIndex + 1, items.length - 1);
        customerNameDropdownHighlight(_cnDropdownIndex, suffix);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        _cnDropdownIndex = Math.max(_cnDropdownIndex - 1, 0);
        customerNameDropdownHighlight(_cnDropdownIndex, suffix);
    } else if (e.key === 'Enter' && _cnDropdownIndex >= 0) {
        e.preventDefault();
        const name = items[_cnDropdownIndex]?.dataset?.name;
        if (name) customerNameSelect(name, suffix);
    } else if (e.key === 'Escape') {
        customerNameDropdownHide(suffix);
    }
}

function clientLookupClear() {
    const inp = document.getElementById('clientLookupInput');
    const res = document.getElementById('clientLookupResults');
    const btn = document.getElementById('clientLookupClear');
    if (inp) inp.value = '';
    if (res) res.innerHTML = '';
    if (btn) btn.style.display = 'none';
}

function showSuccess() {
    const msg = document.getElementById('successMessage');
    if (window.UIBMotion) {
        msg.classList.add('show');
        UIBMotion.animateSuccess(msg);
    } else {
        msg.classList.add('show');
        setTimeout(() => msg.classList.remove('show'), 3000);
    }
}

// Agent Data Display

// Default the "Your Submissions" table to a single month at a time —
// the most recent month that has entries for the logged-in agent, or
// the current calendar month if they have none yet.
function _agentDefaultMonth() {
    const entries = _binderBookEntries().filter(d => d.agent === currentUser && d.entryDate);
    if (!entries.length) {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
    const latest = entries.reduce((max, e) => e.entryDate > max ? e.entryDate : max, entries[0].entryDate);
    return latest.slice(0, 7);
}

// Agent admins: log in as regular agents but can view EVERY agent's
// submissions (extra Agent filter + Agent column). Editing and deleting
// still applies only to their own entries.
const AGENT_ADMINS = ['Alberto Manzor', 'Randy Diaz', 'Amanda Montano', 'Lazaro Reigoza'];
// Agent-admins see every agent's entries: the named list, plus any account
// Supabase marks as an administrator.
function isAgentAdmin() {
    // Signed in: the "See every agent's commissions" permission decides.
    if (window.UIBAuth && UIBAuth.can && UIBAuth.user()) return UIBAuth.can('allCommissions');
    return AGENT_ADMINS.includes(currentUser);
}

// The entries the current user is allowed to SEE (before UI filters).
// Renewal transactions live in the AMS (Renewals → Renewed, filed under the
// month each one renewed), not in the Binder Book. The entries stay in the
// shared book — the AMS reads them from there and commissions still count
// them — the Binder Book's tables, stats and exports just leave them out.
// "Renew A-B" is a rewrite with a new carrier and stays in the Binder Book.
function isAmsRenewalEntry(d) {
    return String((d && d.policyType) || '').trim().toLowerCase() === 'renewal';
}
function _binderBookEntries() {
    return allData.filter(d => !isAmsRenewalEntry(d));
}

function _agentVisibleEntries() {
    const book = _binderBookEntries();
    return isAgentAdmin() ? book : book.filter(d => d.agent === currentUser);
}

// Renewals stay out of the Binder Book's tables, but picking Type → Renewal
// lists them on purpose, so an entry that was typed "Renewal" by mistake can
// be found here and corrected with Edit (it then returns to the normal list).
function _agentRenewalEntries() {
    const renewals = allData.filter(isAmsRenewalEntry);
    return isAgentAdmin() ? renewals : renewals.filter(d => d.agent === currentUser);
}

function loadAgentData() {
    const monthInput = document.getElementById('agentFilter');
    if (monthInput && !monthInput.value) monthInput.value = _agentDefaultMonth();

    // Reveal + populate the Agent dropdown for agent admins
    const grp = document.getElementById('agentAgentFilterGroup');
    if (grp) grp.style.display = isAgentAdmin() ? '' : 'none';
    if (isAgentAdmin()) {
        const sel = document.getElementById('agentAgentFilter');
        if (sel) {
            const current = sel.value;
            const agents = getAllAgents();
            sel.innerHTML = '<option value="">All Agents</option>' +
                agents.map(a => `<option value="${a.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">${a.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</option>`).join('');
            if (agents.includes(current)) sel.value = current;
        }
    }
    const agentColHeader = document.getElementById('agentColHeader');
    if (agentColHeader) agentColHeader.style.display = isAgentAdmin() ? '' : 'none';

    populateAgentFilterOptions();
    applyAgentFilters();
    renderNavMonthStats();
    _restoreAgentSubmissionsState();
    apdInit();
}

// "Your Submissions" starts collapsed; the heading button expands it and the
// choice is remembered per browser.
function toggleAgentSubmissions(force) {
    const body = document.getElementById('agentSubmissionsBody');
    const btn = document.getElementById('agentSubmissionsToggle');
    if (!body || !btn) return;
    const open = typeof force === 'boolean' ? force : body.style.display === 'none';
    body.style.display = open ? '' : 'none';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const hint = document.getElementById('agentSubmissionsHint');
    if (hint) hint.textContent = open ? 'Hide' : 'Show';
    try { localStorage.setItem('uibSubmissionsOpen', open ? '1' : '0'); } catch (e) {}
}
function _restoreAgentSubmissionsState() {
    let open = false;
    try { open = localStorage.getItem('uibSubmissionsOpen') === '1'; } catch (e) {}
    toggleAgentSubmissions(open);
}

// ── "New since you last looked" markers ──────────────────────────
// Which prospect / underwriting rows this agent has already seen. Purely a
// per-device, per-agent read marker, so it is written with _origSetItem to
// stay out of the shared cloud store.
function _seenKey(kind) { return 'uibSeen' + kind + '_' + ((currentUser || '').trim().toLowerCase() || 'anon'); }
function _seenGet(kind) {
    try { const v = JSON.parse(localStorage.getItem(_seenKey(kind))); return new Set(Array.isArray(v) ? v : []); }
    catch (e) { return new Set(); }
}
function _seenMark(kind, ids) {
    try {
        const set = _seenGet(kind);
        (ids || []).forEach(id => set.add(String(id)));
        // Keep the marker from growing without bound on a long-lived device.
        const keep = [...set].slice(-2000);
        _origSetItem(_seenKey(kind), JSON.stringify(keep));
    } catch (e) {}
}

// Still-open prospects this agent can see (admins: the whole office).
function _openProspectsForUser() {
    let all = [];
    try { all = JSON.parse(localStorage.getItem('prospectData')) || []; } catch (e) { return []; }
    const me = (currentUser || '').trim().toLowerCase();
    const seesAll = isAgentAdmin();
    return all.filter(pr => {
        const st = pr.status || 'Open';
        if (st === 'Closed' || st === 'Lost') return false;
        if (seesAll) return true;
        return String(pr.agent || '').split(',').map(a => a.trim().toLowerCase()).includes(me);
    });
}

// New policies still in underwriting that this agent can see.
function _openUnderwritingForUser() {
    try {
        const seesAll = isAgentAdmin();
        return uwBuildList().filter(r =>
            !r.cleared &&
            /^new/i.test(r.entry.policyType || '') &&
            (seesAll || r.entry.agent === currentUser));
    } catch (e) { return []; }
}

// Current-month cards in the agent nav bar: this agent's own policies, premium,
// agency commission and agent commission for the current calendar month (ET).
function renderNavMonthStats() {
    const host = document.getElementById('navMonthStats');
    if (!host || !currentUser) return;
    const { month, year } = _currentMonthYearET();
    const monthLabel = `${month} ${year}`;
    const mine = allData.filter(d => d.agent === currentUser).filter(d => _entryMonth(d) === monthLabel);
    // Policies / Premium Sold count Binder Book sales only; renewals are in
    // the AMS. The commission cards still include them — that money is real.
    const sold = mine.filter(d => !isAmsRenewalEntry(d));
    const premium = sold.reduce((sum, d) => sum + (parseFloat(d.totalPremium) || 0), 0);
    const agencyFees = mine.reduce((sum, d) => sum + (parseFloat(d.agencyFee) || 0), 0);
    const agencyComm = mine.reduce((sum, d) => sum + (parseFloat(d.agencyCommission) || 0), 0);
    const special = _specialCommissionRows(currentUser, monthLabel);
    const agentComm = special ? special.total : mine.reduce((sum, d) => sum + (parseFloat(d.agentCommissionShare) || 0), 0);
    // New policies still in underwriting (any month): outstanding pending items.
    // Agent admins see the whole office, everyone else their own — the same
    // rule the prospects card and getVisibleData() use.
    const uwRows = _openUnderwritingForUser();
    const uwPending = uwRows.length;
    // Still-open prospects (not Closed or Lost), scoped the same way, so the
    // card always agrees with the Prospects section it opens.
    const prospectRows = _openProspectsForUser();
    const prospectsPending = prospectRows.length;
    // Red bubble: how many of those arrived since this agent last opened the
    // section. Clicking a card marks everything in it as seen.
    const seenP = _seenGet('Prospects');
    const seenU = _seenGet('UW');
    const newProspects = prospectRows.filter(pr => !seenP.has(String(pr.id))).length;
    const newUW = uwRows.filter(r => !seenU.has(String(r.entry.id))).length;
    const badge = n => n > 0 ? `<span class="nav-stat-badge" title="${n} new since you last looked">${n > 99 ? '99+' : n}</span>` : '';
    const $m = v => '$' + (v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    host.innerHTML = `
        <div class="nav-stats-title"><i data-lucide="calendar-days"></i> ${monthLabel}</div>
        <div class="nav-stat-card"><h4>Policies</h4><div class="number">${sold.length}</div></div>
        <div class="nav-stat-card"><h4>Premium Sold</h4><div class="number">${$m(premium)}</div></div>
        <div class="nav-stat-card"><h4>Agency Fees</h4><div class="number">${$m(agencyFees)}</div></div>
        <div class="nav-stat-card"><h4>Agency Commission</h4><div class="number">${$m(agencyComm)}</div></div>
        <div class="nav-stat-card"><h4>Agent Commission</h4><div class="number">${$m(agentComm)}</div></div>
        <div class="nav-stat-card nav-stat-uw" role="button" tabindex="0" title="Open Underwriting" onclick="showUnderwritingSection()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();showUnderwritingSection();}">${badge(newUW)}<h4>UW Pending</h4><div class="number">${uwPending}</div></div>
        <div class="nav-stat-card nav-stat-prospects" role="button" tabindex="0" title="Open Prospects" onclick="showProspectsSection()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();showProspectsSection();}">${badge(newProspects)}<h4>Prospects Pending</h4><div class="number">${prospectsPending}</div></div>`;
    if (window.refreshIcons) refreshIcons();
}

// Fill the LOB and Carrier dropdowns from this agent's own entries,
// preserving the current selection across data refreshes.
function populateAgentFilterOptions() {
    const mine = _agentVisibleEntries();
    const fill = (id, values, allLabel) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const current = sel.value;
        const opts = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
        sel.innerHTML = `<option value="">${allLabel}</option>` +
            opts.map(v => `<option value="${String(v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}">${String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;')}</option>`).join('');
        if (opts.includes(current)) sel.value = current;
    };
    fill('agentLobFilter',     mine.map(d => d.lineOfBusiness), 'All LOBs');
    fill('agentCarrierFilter', mine.map(d => d.company),        'All Carriers');
}

// One unified filter pass — every control funnels through here.
// A From/To date range, when set, takes precedence over the Month filter.
function applyAgentFilters() {
    const val   = id => document.getElementById(id)?.value || '';
    const month = val('agentFilter');
    const from  = val('agentFromDate');
    const to    = val('agentToDate');
    const type  = val('agentTypeFilter');
    const lob   = val('agentLobFilter');
    const carrier = val('agentCarrierFilter');
    const payType = val('agentPayTypeFilter');
    const pMin  = parseFloat(val('agentPremiumMin'));
    const pMax  = parseFloat(val('agentPremiumMax'));
    const query = val('agentSubmissionSearch').trim().toLowerCase();
    const agentPick = isAgentAdmin() ? val('agentAgentFilter') : '';

    const renewalView = type === 'Renewal';
    const base = renewalView ? _agentRenewalEntries() : _agentVisibleEntries();
    let entries = base;
    if (agentPick) entries = entries.filter(d => d.agent === agentPick);
    if (from || to) {
        if (from) entries = entries.filter(d => d.entryDate && d.entryDate >= from);
        if (to)   entries = entries.filter(d => d.entryDate && d.entryDate <= to);
    } else if (month) {
        entries = entries.filter(d => d.entryDate && d.entryDate.startsWith(month));
    }
    if (type && !renewalView) entries = entries.filter(d => d.policyType === type);
    if (lob)     entries = entries.filter(d => d.lineOfBusiness === lob);
    if (carrier) entries = entries.filter(d => d.company === carrier);
    if (payType) entries = entries.filter(d => d.paymentType === payType);
    if (!isNaN(pMin)) entries = entries.filter(d => (parseFloat(d.totalPremium) || 0) >= pMin);
    if (!isNaN(pMax)) entries = entries.filter(d => (parseFloat(d.totalPremium) || 0) <= pMax);
    if (query) {
        entries = entries.filter(d => {
            const haystack = [
                d.customerName, d.contactName, d.company, d.mga,
                d.policyNumber, d.binderNumber, d.lineOfBusiness,
                d.policyType, d.location, d.entryDateDisplay
            ].filter(Boolean).join(' ').toLowerCase();
            return haystack.includes(query);
        });
    }

    const countEl = document.getElementById('agentFilterCount');
    if (countEl) {
        const total = base.length;
        const sum = entries.reduce((s, d) => s + (parseFloat(d.totalPremium) || 0), 0);
        const scopeNote = isAgentAdmin() ? (agentPick ? ` · viewing ${agentPick}` : ' · viewing all agents') : '';
        countEl.textContent = `${entries.length} of ${total} entries · $${sum.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})} total premium${scopeNote}${renewalView ? ' · renewal entries (normally listed in the AMS) — use Edit to correct the type' : ''}`;
    }

    renderAgentTable(entries);
}

function renderAgentTable(entries) {
    const tbody = document.getElementById('agentTable');
    const selectAll = document.getElementById('agentSelectAll');
    if (selectAll) selectAll.checked = false;
    _updateBulkDeleteBar();

    const admin = isAgentAdmin();
    const cols = admin ? 11 : 10;
    if (entries.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${cols}" class="no-data">No entries yet</td></tr>`;
        return;
    }

    tbody.innerHTML = entries.map(entry => {
        // Agents can edit/delete their own entries; the agent admins
        // (Alberto Manzor / Randy Diaz) can edit/delete any agent's entry.
        const canModify = entry.agent === currentUser || admin;
        return `
        <tr>
            <td style="text-align:center;">${canModify ? `<input type="checkbox" class="agent-row-cb" value="${entry.id}" onchange="_updateBulkDeleteBar()">` : ''}</td>
            <td>${formatDate(entry.entryDate)}</td>
            ${admin ? `<td>${String(entry.agent || '—').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</td>` : ''}
            <td>${amsCustomerCell(entry.customerName)}</td>
            <td>${entry.policyType}</td>
            <td>${entry.lineOfBusiness}</td>
            <td>${entry.company}</td>
            <td>${entry.mga || '—'}</td>
            <td>${entry.policyNumber || '-'}</td>
            <td>$${entry.totalPremium.toFixed(2)}</td>
            <td style="white-space:nowrap;">
                ${canModify ? `<button class="btn-primary btn-sm" onclick="openEditModal(${entry.id})" style="margin-right:2px;"><i data-lucide="pencil"></i> Edit</button>` : ''}
                <button class="btn-success btn-sm" onclick="binderOpenFileModal(${entry.id}, this.dataset.customer)" data-customer="${String(entry.customerName || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" data-binder-file-btn="${entry.id}" title="Manage Files" style="margin-right:2px;background:#059669;"><i data-lucide="folder-open"></i></button>
                ${canModify ? `<button class="btn-danger btn-sm" onclick="deleteEntry(${entry.id})"><i data-lucide="trash-2"></i> Delete</button>` : ''}
            </td>
        </tr>`;
    }).join('');
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateTableRows(document.getElementById('agentTable'));
}

function toggleSelectAllAgent(masterCb) {
    document.querySelectorAll('.agent-row-cb').forEach(cb => cb.checked = masterCb.checked);
    _updateBulkDeleteBar();
}

function _updateBulkDeleteBar() {
    const checked = document.querySelectorAll('.agent-row-cb:checked');
    const bar = document.getElementById('bulkDeleteBar');
    const count = document.getElementById('bulkSelectedCount');
    if (!bar) return;
    const rb = document.getElementById('bulkReassignBtn');
    if (rb) rb.style.display = _canReassignEntries() ? '' : 'none';
    if (checked.length > 0) {
        bar.style.display = 'flex';
        if (count) count.textContent = checked.length;
    } else {
        bar.style.display = 'none';
    }
}

function bulkDeleteSelected() {
    const checked = document.querySelectorAll('.agent-row-cb:checked');
    const ids = [...checked].map(cb => parseInt(cb.value));
    if (ids.length === 0) return;
    if (!confirm(`Are you sure you want to delete ${ids.length} selected entr${ids.length === 1 ? 'y' : 'ies'}? This cannot be undone.`)) return;

    binderMarkDeleted(ids);
    allData = allData.filter(d => !ids.includes(d.id));
    localStorage.setItem('binderData', JSON.stringify(allData));
    loadAgentData();
    if (typeof triggerGoogleDriveSync === 'function') triggerGoogleDriveSync();
}

// Move the selected entries to another agent (Executive Admins only).
function bulkReassignSelected() {
    if (!_canReassignEntries()) { alert('Only Executive Admins can reassign entries.'); return; }
    const ids = [...document.querySelectorAll('.agent-row-cb:checked')].map(cb => String(cb.value));
    if (!ids.length) return;
    const agents = getAllAgents();
    const pick = prompt(`Reassign ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'} to which agent?\n\n` +
        agents.map((a, i) => `${i + 1}. ${a}`).join('\n') + '\n\nType the number or the full name:');
    if (pick === null) return;
    const t = pick.trim();
    const to = /^\d+$/.test(t) ? agents[parseInt(t, 10) - 1] : agents.find(a => a.toLowerCase() === t.toLowerCase());
    if (!to) { alert('No agent matches "' + t + '".'); return; }
    if (!confirm(`Move ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'} to ${to}?`)) return;
    let moved = 0;
    allData.forEach(e => {
        if (!ids.includes(String(e.id)) || e.agent === to) return;
        const from = e.agent || '';
        e.agent = to;
        e.updatedAt = Date.now();
        if (typeof vaultEntry === 'function') vaultEntry(e);
        if (window.UIBAudit) UIBAudit.log('reassign_entry', e.customerName || '', { id: e.id, policyNumber: e.policyNumber || '', from, to });
        if (typeof syncEntryToAMS === 'function') { try { syncEntryToAMS(e); } catch (err) {} }
        moved++;
    });
    localStorage.setItem('binderData', JSON.stringify(allData));
    bulkClearSelection();
    if (currentRole === 'agent') loadAgentData(); else loadAdminDashboard();
    alert(`${moved} entr${moved === 1 ? 'y' : 'ies'} moved to ${to}.`);
}

function bulkClearSelection() {
    document.querySelectorAll('.agent-row-cb').forEach(cb => cb.checked = false);
    const selectAll = document.getElementById('agentSelectAll');
    if (selectAll) selectAll.checked = false;
    _updateBulkDeleteBar();
}

// Legacy entry points — everything funnels through applyAgentFilters now.
function filterAgentData() {
    const monthInput = document.getElementById('agentFilter');
    if (monthInput && !monthInput.value) monthInput.value = _agentDefaultMonth();
    applyAgentFilters();
}

function resetAgentFilter() {
    document.getElementById('agentFilter').value = _agentDefaultMonth();
    ['agentFromDate','agentToDate','agentTypeFilter','agentLobFilter','agentCarrierFilter',
     'agentPayTypeFilter','agentPremiumMin','agentPremiumMax','agentSubmissionSearch'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    applyAgentFilters();
}

function searchAgentSubmissions() {
    applyAgentFilters();
}

// Admin Dashboard
function loadAdminDashboard() {
    _ensureRosterPublished();
    populateAgentFilter();
    _adminDefaultMonth();
    renderAdminStats();
    renderCharts();
    renderAdminTable(getFilteredData());
}

// Default the admin "All Entries" table to the current calendar month
// (agents stay unfiltered — "All Agents") so it doesn't dump every
// entry ever recorded onto the page.
function _adminDefaultMonth() {
    const monthInput = document.getElementById('monthFilter');
    if (monthInput && !monthInput.value) {
        const now = new Date();
        monthInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
}

function populateAgentFilter() {
    const select = document.getElementById('adminAgentFilter');
    if (!select) return;

    // The shared agent list (same people as Agent Management).
    const allAgents = getAllAgents();

    select.innerHTML = '<option value="">All Agents</option>';
    allAgents.forEach(agent => {
        const option = document.createElement('option');
        option.value = agent;
        option.textContent = agent;
        select.appendChild(option);
    });
}

function renderAdminStats() {
    const filteredData = getFilteredData();

    const stats = {
        totalPremium: filteredData.reduce((sum, d) => sum + d.totalPremium, 0),
        totalEntries: filteredData.length,
        totalAgents: new Set(filteredData.map(d => d.agent)).size,
        avgPremium: filteredData.length > 0 ? filteredData.reduce((sum, d) => sum + d.totalPremium, 0) / filteredData.length : 0
    };

    const statsGrid = document.getElementById('statsGrid');
    statsGrid.innerHTML = `
        <div class="stat-card">
            <h4>Total Premium Revenue</h4>
            <div class="number">$${stats.totalPremium.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</div>
        </div>
        <div class="stat-card">
            <h4>Total Entries</h4>
            <div class="number">${stats.totalEntries}</div>
        </div>
        <div class="stat-card">
            <h4>Active Agents</h4>
            <div class="number">${stats.totalAgents}</div>
        </div>
        <div class="stat-card">
            <h4>Average Premium</h4>
            <div class="number">$${stats.avgPremium.toFixed(2)}</div>
        </div>
    `;
    if (window.UIBMotion) UIBMotion.animateStatCards();
}

function renderCharts() {
    const filteredData = getFilteredData();

    // Agent Chart
    const agentData = {};
    filteredData.forEach(d => {
        agentData[d.agent] = (agentData[d.agent] || 0) + d.totalPremium;
    });

    const agentChart = document.getElementById('agentChart');
    const agentMax = Math.max(...Object.values(agentData)) || 1;
    agentChart.innerHTML = Object.entries(agentData)
        .map(([agent, total]) => {
            const pct = ((total / agentMax) * 100).toFixed(1) + '%';
            return `
            <div style="margin-bottom: 20px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
                    <strong>${agent}</strong>
                    <span>$${total.toFixed(2)}</span>
                </div>
                <div style="background: var(--gray-200); border-radius: 6px; height: 24px; overflow: hidden;">
                    <div data-chart-bar="${pct}" style="background: linear-gradient(90deg, var(--blue) 0%, var(--blue-light) 100%); height: 100%; border-radius: 6px; width: 0%;">
                    </div>
                </div>
            </div>`;
        }).join('');
    if (window.UIBMotion) UIBMotion.animateChartBars(agentChart);

    // Business Chart
    const businessData = {};
    filteredData.forEach(d => {
        businessData[d.lineOfBusiness] = (businessData[d.lineOfBusiness] || 0) + d.totalPremium;
    });

    const businessChart = document.getElementById('businessChart');
    const bizMax = Math.max(...Object.values(businessData)) || 1;
    businessChart.innerHTML = Object.entries(businessData)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([business, total]) => {
            const pct = ((total / bizMax) * 100).toFixed(1) + '%';
            return `
            <div style="margin-bottom: 20px;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
                    <strong>${business}</strong>
                    <span>$${total.toFixed(2)}</span>
                </div>
                <div style="background: var(--gray-200); border-radius: 6px; height: 24px; overflow: hidden;">
                    <div data-chart-bar="${pct}" style="background: linear-gradient(90deg, var(--purple) 0%, var(--blue-light) 100%); height: 100%; border-radius: 6px; width: 0%;">
                    </div>
                </div>
            </div>`;
        }).join('');
    if (window.UIBMotion) UIBMotion.animateChartBars(businessChart);
}

function renderAdminTable(entries) {
    const tbody   = document.getElementById('adminTable');
    const sortBy  = document.getElementById('adminSortBy')?.value || 'entryDate';
    const showEff = sortBy === 'effDate';

    if (entries.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${showEff ? 13 : 12}" class="no-data">No data available</td></tr>`;
        return;
    }

    tbody.innerHTML = entries.map(entry => {
        const primaryDate = showEff
            ? formatDate(entry.effDate || entry.entryDate)
            : formatDate(entry.entryDate);
        const secondaryDate = showEff
            ? `<td style="color:var(--gray-400);font-size:12px;">${formatDate(entry.entryDate)}</td>`
            : '';

        return `
        <tr>
            <td><strong>${entry.agent}</strong></td>
            <td>${primaryDate}</td>
            ${secondaryDate}
            <td>${entry.customerName}</td>
            <td>${entry.policyType}</td>
            <td>${entry.lineOfBusiness}</td>
            <td>${entry.company}</td>
            <td>${entry.mga || '-'}</td>
            <td>${entry.policyNumber || '-'}</td>
            <td>${entry.binderNumber}</td>
            <td>$${entry.totalPremium.toFixed(2)}</td>
            <td style="white-space:nowrap;">
                <button class="btn-primary btn-sm" onclick="openEditModal(${entry.id})" style="margin-right:2px;"><i data-lucide="pencil"></i> Edit</button>
                <button class="btn-success btn-sm" onclick="binderOpenFileModal(${entry.id}, this.dataset.customer)" data-customer="${String(entry.customerName || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" data-binder-file-btn="${entry.id}" title="Manage Files" style="margin-right:2px;background:#059669;"><i data-lucide="folder-open"></i></button>
                <button class="btn-danger btn-sm" onclick="deleteEntry(${entry.id})"><i data-lucide="trash-2"></i> Delete</button>
            </td>
        </tr>`;
    }).join('');
    refreshIcons();
    if (window.UIBMotion) UIBMotion.animateTableRows(document.getElementById('adminTable'));
}

function filterAdminData() {
    const data = getFilteredData();
    renderAdminTable(data);
    renderAdminStats();
    renderCharts();
}

function resetAdminFilter() {
    document.getElementById('adminAgentFilter').value = '';
    document.getElementById('monthFilter').value       = '';
    const sb = document.getElementById('adminSortBy');
    const sd = document.getElementById('adminSortDir');
    if (sb) sb.value = 'entryDate';
    if (sd) sd.value = 'desc';
    const hdr  = document.getElementById('adminDateColHeader');
    const hdr2 = document.getElementById('adminDateColHeader2');
    if (hdr)  hdr.textContent       = 'Date Entered';
    if (hdr2) hdr2.style.display    = 'none';
    loadAdminDashboard();
}

function getFilteredData() {
    const agent   = document.getElementById('adminAgentFilter')?.value || '';
    const month   = document.getElementById('monthFilter')?.value  || '';
    const sortBy  = document.getElementById('adminSortBy')?.value  || 'entryDate';
    const sortDir = document.getElementById('adminSortDir')?.value || 'desc';

    let filtered = _binderBookEntries();

    if (agent) filtered = filtered.filter(d => d.agent === agent);

    if (month) {
        // Filter against whichever date field is selected for sorting
        filtered = filtered.filter(d => {
            const dateField = sortBy === 'effDate' ? (d.effDate || d.entryDate) : d.entryDate;
            return dateField && dateField.startsWith(month);
        });
    }

    // Sort by selected date field
    filtered = [...filtered].sort((a, b) => {
        const da = new Date((sortBy === 'effDate' ? (a.effDate || a.entryDate) : a.entryDate) || '1970-01-01');
        const db = new Date((sortBy === 'effDate' ? (b.effDate || b.entryDate) : b.entryDate) || '1970-01-01');
        return sortDir === 'asc' ? da - db : db - da;
    });

    // Update column header label to reflect active sort field
    const hdr  = document.getElementById('adminDateColHeader');
    const hdr2 = document.getElementById('adminDateColHeader2');
    if (hdr) {
        if (sortBy === 'effDate') {
            hdr.textContent  = 'Eff. Date';
            if (hdr2) hdr2.style.display = 'table-cell';
        } else {
            hdr.textContent  = 'Date Entered';
            if (hdr2) hdr2.style.display = 'none';
        }
    }

    return filtered;
}

// Edit & Delete
let editingId = null;

function openEditModal(id) {
    editingId = id;
    const entry = allData.find(d => d.id === id);
    if (!entry) return;
    refreshAllCarrierDropdowns(); // ensure options are current before setting value
    populateSourceDropdown('editSource', entry.source || '');
    populateEditReferralDropdown(entry.referredBy || '');
    { const gc = document.getElementById('editGiftCard'); if (gc) gc.checked = !!entry.giftCard; }
    cancelEditNewSource();
    cancelEditNewReferral();
    document.getElementById('editCustomerName').value = entry.customerName || '';
    // Office location is editable after the fact; keep an unknown legacy value selectable.
    const editLoc = document.getElementById('editLocation');
    if (editLoc) {
        const loc = entry.location || '';
        if (loc && ![...editLoc.options].some(o => o.value === loc)) editLoc.add(new Option(loc, loc));
        editLoc.value = loc;
    }
    document.getElementById('editSource').value = entry.source || '';
    document.getElementById('editPolicyType').value = entry.policyType || '';
    document.getElementById('editLineOfBusiness').value = entry.lineOfBusiness || '';
    document.getElementById('editCompany').value = entry.company || '';
    populateMGADropdown('editMga', entry.mga || '');
    const editPremFin = document.getElementById('editPremiumFinance');
    if (editPremFin) editPremFin.value = entry.premiumFinance || '';
    document.getElementById('editDown').value = entry.down || '';
    document.getElementById('editAgencyFee').value = entry.agencyFee || '';
    document.getElementById('editBasePremium').value = entry.basePremium || '';
    document.getElementById('editTotalPremium').value = entry.totalPremium || '';
    document.getElementById('editPaymentMethod').value = entry.paymentMethod || '';
    document.getElementById('editPaymentMethod2').value = entry.paymentMethod2 || '';
    document.getElementById('editPolicyNumber').value = entry.policyNumber || '';
    document.getElementById('editEntryDate').value = entry.entryDate || '';
    document.getElementById('editEffDate').value = entry.effDate || '';
    document.getElementById('editTerm').value = entry.term || '';
    document.getElementById('editAgencyCommission').value = entry.agencyCommission || '';
    document.getElementById('editPaymentType').value = entry.paymentType || '';
    renderEditDocStatus(entry);
    populate2ndAgentDropdown('editSecondAgent', entry.secondAgent || '');
    _setupEditAgentReassign(entry);
    document.getElementById('editModal').classList.add('active');
}

// ── Reassign a submission (master admin only) ─────────────────
const MASTER_ADMIN_EMAIL = 'admin@universalinsurancebroker.com';
function _isMasterAdmin() {
    const u = window.UIBAuth && UIBAuth.user();
    return !!(u && String(u.email || '').toLowerCase() === MASTER_ADMIN_EMAIL);
}
// Reassigning an entry's agent: Executive Admins only (and the master admin login).
function _canReassignEntries() {
    return _isMasterAdmin() || !!(window.UIBAuth && UIBAuth.isExecutive && UIBAuth.isExecutive());
}
function _setupEditAgentReassign(entry) {
    const grp = document.getElementById('editAgentGroup');
    const sel = document.getElementById('editAgent');
    if (!grp || !sel) return;
    if (!_canReassignEntries()) { grp.style.display = 'none'; sel.innerHTML = ''; return; }
    const agents = getAllAgents().slice();
    const cur = entry.agent || '';
    if (cur && !agents.includes(cur)) agents.unshift(cur);
    const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    sel.innerHTML = agents.map(a => `<option value="${esc(a)}"${a === cur ? ' selected' : ''}>${esc(a)}${a === cur ? ' (current)' : ''}</option>`).join('');
    grp.style.display = '';
}

// The Documentation Status items available on a binder entry depend on its
// Line of Business. Kept in sync with the daily sales entry form's lists.
const DOC_STATUS_PERSONAL = ['Pending Auto Pay Signature', 'E-Signature', 'Proof of Prior', 'Proof of Garaging', 'Proof of Grades', 'Proof of Homeowners', 'Telematics Enrollment', 'Paperless Enrollment', 'Photos/Inspections', 'Clean', 'Other'];
const DOC_STATUS_COMMERCIAL = ['Binder', 'Carrier Invoice', 'Dec Pages AMS Upload', 'Proof of Active CGL', 'E-Signature', 'Proof of Prior', 'Proof of Active WC', 'Telematic Enrollments', 'Premium Finance Set Up', 'Invoice to be paid', 'Clean', 'Other'];

function docStatusListFor(entry) {
    return (entry && entry.lineType === 'commercial') ? DOC_STATUS_COMMERCIAL : DOC_STATUS_PERSONAL;
}

// Render the Documentation Status checkboxes into the Edit Policy modal,
// pre-checking whatever the entry already carries. Available for every
// binder entry, so pending items can be added by editing the transaction.
function renderEditDocStatus(entry) {
    const container = document.getElementById('editDocStatus');
    if (!container) return;
    const list = docStatusListFor(entry);
    const current = Array.isArray(entry.documentationStatus) ? entry.documentationStatus : [];
    const currentSet = new Set(current);
    const otherItem = current.find(x => /^Other:/i.test(x)) || (currentSet.has('Other') ? 'Other' : '');
    const otherText = otherItem ? otherItem.replace(/^Other:\s*/i, '').replace(/^Other$/i, '') : '';

    container.innerHTML = list.map(item => {
        if (item === 'Other') {
            return `<div style="grid-column:1/-1;display:flex;align-items:center;gap:8px;background:#fff;border:1px solid #fecaca;border-radius:8px;padding:8px 10px;">
                <label style="display:flex;align-items:center;gap:6px;margin:0;font-size:13px;font-weight:600;color:#374151;cursor:pointer;white-space:nowrap;">
                    <input type="checkbox" class="edit-doc-cb" value="Other" ${otherItem ? 'checked' : ''} style="width:15px;height:15px;accent-color:#dc2626;cursor:pointer;"> Other</label>
                <input type="text" id="editDocOther" placeholder="Describe the other item…" value="${_claudeEsc(otherText)}" style="flex:1;min-width:120px;padding:6px 9px;border:1px solid #fecaca;border-radius:6px;font-size:13px;">
            </div>`;
        }
        const accent = item === 'Clean' ? '#16a34a' : '#dc2626';
        return `<label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#374151;cursor:pointer;background:#fff;border:1px solid #fecaca;border-radius:8px;padding:8px 10px;">
            <input type="checkbox" class="edit-doc-cb" value="${_claudeEsc(item)}" ${currentSet.has(item) ? 'checked' : ''} style="width:15px;height:15px;accent-color:${accent};cursor:pointer;"> ${_claudeEsc(item)}</label>`;
    }).join('');
}

// Collect the Documentation Status selections from the Edit Policy modal.
function collectEditDocStatus() {
    const container = document.getElementById('editDocStatus');
    if (!container) return [];
    const checked = [...container.querySelectorAll('.edit-doc-cb:checked')].map(cb => cb.value);
    const result = checked.filter(v => v !== 'Other');
    if (checked.includes('Other')) {
        const t = (document.getElementById('editDocOther')?.value || '').trim();
        result.push(t ? 'Other: ' + t : 'Other');
    }
    return result;
}

function closeModal() {
    document.getElementById('editModal').classList.remove('active');
    editingId = null;
}

function updateEntry() {
    const entry = allData.find(d => d.id === editingId);
    if (!entry) return;
    // Validate the carrier/LOB rule before mutating the entry.
    const _newLob     = document.getElementById('editLineOfBusiness').value;
    const _newCompany = toTitleCase(document.getElementById('editCompany').value);
    if (isRestrictedHomeownerCarrier(_newCompany) && isHomeownerLOB(_newLob)) {
        alert(`⚠️ ${_newCompany} does not write Homeowners policies. Please choose a different carrier or a non-Homeowners Line of Business.`);
        return;
    }
    entry.customerName = toTitleCase(document.getElementById('editCustomerName').value);
    entry.location = document.getElementById('editLocation')?.value || entry.location || '';
    entry.source = document.getElementById('editSource').value;
    entry.referredBy = toTitleCase(document.getElementById('editReferredBy').value);
    { const gc = document.getElementById('editGiftCard'); if (gc) entry.giftCard = gc.checked; }
    entry.policyType = document.getElementById('editPolicyType').value;
    entry.lineOfBusiness = document.getElementById('editLineOfBusiness').value;
    entry.company = toTitleCase(document.getElementById('editCompany').value);
    entry.mga = toTitleCase(document.getElementById('editMga').value);
    entry.premiumFinance = document.getElementById('editPremiumFinance')?.value || '';
    entry.down = parseFloat(document.getElementById('editDown').value) || 0;
    entry.agencyFee = parseFloat(document.getElementById('editAgencyFee').value) || 0;
    entry.basePremium = parseFloat(document.getElementById('editBasePremium').value) || 0;
    entry.totalPremium = parseFloat(document.getElementById('editTotalPremium').value) || 0;
    entry.paymentMethod = document.getElementById('editPaymentMethod').value;
    entry.paymentMethod2 = document.getElementById('editPaymentMethod2').value;
    entry.policyNumber = document.getElementById('editPolicyNumber').value;
    entry.entryDate = document.getElementById('editEntryDate').value;
    entry.effDate = document.getElementById('editEffDate').value;
    entry.term = document.getElementById('editTerm').value;
    entry.agencyCommission = parseFloat(document.getElementById('editAgencyCommission').value) || 0;
    entry.paymentType = document.getElementById('editPaymentType').value;
    entry.documentationStatus = collectEditDocStatus();
    entry.secondAgent = document.getElementById('editSecondAgent')?.value || '';
    // Reassignment is accepted only from Executive Admins.
    const _newAgent = document.getElementById('editAgent')?.value || '';
    if (_canReassignEntries() && _newAgent && _newAgent !== entry.agent) {
        const _fromAgent = entry.agent || '';
        entry.agent = _newAgent;
        if (window.UIBAudit) UIBAudit.log('reassign_entry', entry.customerName || '', { id: entry.id, policyNumber: entry.policyNumber || '', from: _fromAgent, to: _newAgent });
    }
    const _hasSecond = !!entry.secondAgent;
    const _commBase  = entry.agencyFee + entry.agencyCommission;
    entry.agentCommissionShare  = parseFloat((_commBase * (_hasSecond ? 0.25 : 0.50)).toFixed(2));
    entry.secondAgentCommission = _hasSecond ? parseFloat((_commBase * 0.25).toFixed(2)) : 0;
    entry.updatedAt = Date.now(); // newer revision wins the cross-device merge
    { const _ed = allData.find(d => String(d.id) === String(editingId)); if (_ed) vaultEntry(_ed); }
    localStorage.setItem('binderData', JSON.stringify(allData));
    // Re-sync to AMS so any contact/source/agent changes propagate
    if (typeof syncEntryToAMS === 'function') syncEntryToAMS(entry);
    closeModal();
    if (currentRole === 'agent') loadAgentData(); else loadAdminDashboard();
}

function deleteEntry(id) {
    if (confirm('Are you sure you want to delete this entry?')) {
        binderMarkDeleted(id);
        allData = allData.filter(d => d.id !== id);
        localStorage.setItem('binderData', JSON.stringify(allData));
        if (currentRole === 'agent') {
            loadAgentData();
        } else {
            loadAdminDashboard();
        }
    }
}

// Export Functions
function exportAgentData() {
    if (isAgentAdmin()) {
        const pick = document.getElementById('agentAgentFilter')?.value || '';
        const book = _binderBookEntries();
        const entries = pick ? book.filter(d => d.agent === pick) : book;
        exportToCSV(entries, `${pick || 'all_agents'}_sales.csv`);
        return;
    }
    const entries = _binderBookEntries().filter(d => d.agent === currentUser);
    exportToCSV(entries, `${currentUser}_sales.csv`);
}

function exportAllData() {
    exportToCSV(allData, 'all_sales.csv');
}

function exportToCSV(entries, filename) {
    if (entries.length === 0) {
        alert('No data to export');
        return;
    }

    const headers = ['Agent', 'Date', 'Customer', 'Source', 'Policy Type', 'Line of Business', 'Company', 'Down', 'Agency Fee', 'Base Premium', 'Agency Commission', 'Total Premium', 'Payment Method', 'Second Payment Method', 'Commission Type', 'Policy #', 'Binder #', 'Term', 'Status'];

    const rows = entries.map(e => [
        e.agent,
        e.entryDate,
        e.customerName,
        e.source || '',
        e.policyType,
        e.lineOfBusiness,
        e.company,
        e.down,
        e.agencyFee || 0,
        e.basePremium,
        e.agencyCommission || 0,
        e.totalPremium,
        e.paymentMethod || '',
        e.paymentMethod2 || '',
        e.paymentType,
        e.policyNumber,
        e.binderNumber,
        e.term,
        e.status
    ]);

    const csv = [headers, ...rows].map(r => r.map(cell => `"${cell}"`).join(',')).join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
}

function exportToExcel() {
    exportAllData();
}

// Utility Functions
function formatDate(dateStr) {
    if (!dateStr) return '—';
    // Append T12:00:00 so YYYY-MM-DD strings are parsed as local noon, not UTC
    // midnight — prevents the date appearing one day earlier in ET/other western zones
    const safe = dateStr.includes('T') ? dateStr : dateStr + 'T12:00:00';
    return new Date(safe).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function clearAllData() {
    if (confirm('⚠️ This will permanently delete ALL data! Are you sure?')) {
        if (confirm('Are you REALLY sure? This cannot be undone!')) {
            binderMarkDeleted(allData.map(e => e.id));
            allData = [];
            localStorage.setItem('binderData', JSON.stringify(allData));
            loadAdminDashboard();
            alert('All data cleared');
        }
    }
}

function clearAllEntries() {
    if (confirm('⚠️ This will permanently delete ALL agent entries! Are you sure?')) {
        if (confirm('Are you REALLY sure? This cannot be undone!')) {
            // Clear the allData (policy entries for all agents)
            allData = {};
            localStorage.setItem('allData', JSON.stringify(allData));
            loadAdminDashboard();
            alert('All agent entries cleared');
        }
    }
}

// Commission Data Management
let commissionData = {};

function initializeCommissionData() {
    // Only seed if nothing is stored yet — never overwrite real data
    if (!localStorage.getItem('commissionData')) {
        _origSetItem('commissionData', JSON.stringify({}));
    }
    commissionData = JSON.parse(localStorage.getItem('commissionData')) || {};
}

function loadCommissionData() {
    const stored = localStorage.getItem('commissionData');
    if (stored) {
        return JSON.parse(stored);
    }
    return commissionData;
}

// Default 10 % catch-all rules applied to every carrier with no rules
const DEFAULT_COMMISSION_RULES = [
    { lineOfBusiness: ALL_LOBS, paymentType: 'Monthly Paid', newRate: 10, renewRate: 10 },
    { lineOfBusiness: ALL_LOBS, paymentType: 'Gross Paid',   newRate: 10, renewRate: 10 }
];

function initializeCarrierData() {
    const defaultCarriers = [
        "AIG", "Admiral", "AmWins", "American Tradition", "Ascendant", "Atunne", "Avatar",
        "Bristol West", "Brit Global", "Citizens", "Edison", "FedNat", "Florida Penninsula",
        "Foremost Star", "Gainsco", "Granada", "Grundy", "Guard", "Hagerty", "Heritage",
        "Hiscox", "Hudson", "Imperial Flood", "Infinity", "Johnson&Johnson", "Kemper Insurance",
        "Mercury", "Monarch", "Mount Vernon Fire", "NICO", "National General", "Next Insurance",
        "Ocean Harbor", "Peoples Trust", "ProPronto", "Progressive", "Responssive Auto",
        "Scottdale", "Southern Oak", "State National", "Swifft", "TYPTAP", "The Hearth",
        "Tokio Marine", "UPC", "USLI", "United Auto", "United Specialty", "Universal North",
        "Universal P&C", "Windhaven", "Wright Flood"
    ];

    const stored = localStorage.getItem('carrierMasterData');
    let carrierData = stored ? JSON.parse(stored) : {};

    let updated = false;

    // Seed any missing default carriers
    defaultCarriers.forEach(name => {
        if (!carrierData[name]) {
            carrierData[name] = {
                carrierName:   name,
                phoneNumbers:  ["", "", ""],
                emails:        { underwriting: "", general: "", miscellaneous: "" },
                commissionRules: JSON.parse(JSON.stringify(DEFAULT_COMMISSION_RULES))
            };
            updated = true;
        }
    });

    // Migration: fill 10 % default rules into any carrier that still has none
    Object.keys(carrierData).forEach(name => {
        if (!carrierData[name].commissionRules || carrierData[name].commissionRules.length === 0) {
            carrierData[name].commissionRules = JSON.parse(JSON.stringify(DEFAULT_COMMISSION_RULES));
            updated = true;
        }
    });

    carrierMasterData = carrierData;
    if (!stored) {
        // Fresh browser or origin: keep the seed local only. The first sync
        // pulls the fleet's real carrier list over it; publishing the stock
        // list from here would replace every custom carrier and rule.
        _origSetItem('carrierMasterData', JSON.stringify(carrierData));
    } else if (updated) {
        _origSetItem('carrierMasterData', JSON.stringify(carrierData));
        driveSet('carrierMasterData', carrierData);
    }
}

// ── Carrier Dropdown Sync ────────────────────────────────────────────────────
// Rebuilds every carrier <select> across the whole app from carrierMasterData.
// Call this after any carrier add / edit / delete.
function refreshAllCarrierDropdowns() {
    const carriers = Object.keys(carrierMasterData || {}).sort();
    const targets = [
        { id: 'company',         placeholder: 'Select Company' },
        { id: 'companyCom',      placeholder: 'Select Company' },
        { id: 'editCompany',     placeholder: 'Select Company' },
        { id: 'uicManualCarrier', placeholder: '— Select Carrier —' },
    ];
    targets.forEach(({ id, placeholder }) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const prev = sel.value;
        sel.innerHTML = `<option value="">${placeholder}</option>` +
            carriers.map(c => `<option value="${c}"${c === prev ? ' selected' : ''}>${c}</option>`).join('');
    });
}

// Quick-add carrier from the Manual Entry form "+" button
function uicQuickAddCarrier() {
    const name = prompt('Enter new carrier name:');
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
    if (carriers[trimmed]) {
        alert(`"${trimmed}" already exists in the carrier list.`);
        return;
    }
    carriers[trimmed] = {
        carrierName:     trimmed,
        phoneNumbers:    ['', '', ''],
        emails:          { underwriting: '', general: '', miscellaneous: '' },
        commissionRules: JSON.parse(JSON.stringify(DEFAULT_COMMISSION_RULES))
    };
    localStorage.setItem('carrierMasterData', JSON.stringify(carriers));
    carrierMasterData = carriers;
    refreshAllCarrierDropdowns();
    // Auto-select the new carrier in the manual entry form
    const sel = document.getElementById('uicManualCarrier');
    if (sel) { sel.value = trimmed; uicAutoCalcManualCommission(); }
}

// Password Management
function showPasswordManagement() {
    document.getElementById('passwordManagementModal').classList.add('active');
    loadPasswordManagementTable();
}

function closePasswordManagementModal() {
    document.getElementById('passwordManagementModal').classList.remove('active');
}

function loadPasswordManagementTable() {
    const container = document.getElementById('passwordTable');
    if (!container) return;
    container.innerHTML = `<div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:12px;padding:16px 18px;color:#3730a3;font-size:14px;line-height:1.5;">
        <b>Logins are managed in Supabase Auth.</b> Agent accounts, passwords and admin rights are created and reset in the
        Supabase dashboard (Authentication ▸ Users) or with <code>scripts/create_auth_users.mjs</code>. Passwords are never stored in the app.
        Each agent can change their own password from the user menu.</div>`;
}

function updateAgentPassword(agent) {
    const newPassword = document.getElementById(`pwd_${agent}`)?.value?.trim();
    if (!newPassword) {
        alert('Password cannot be empty');
        return;
    }

    const credentials = JSON.parse(localStorage.getItem('agentCredentials')) || {};
    const existing    = credentials[agent];

    // Preserve email from stored record — never blank it out
    let email = '';
    if (typeof existing === 'object' && existing !== null) {
        email = existing.email || '';
    }

    // Also check the credential list page inputs in case the admin has typed
    // a new email there but hasn't saved yet
    const key = agent.replace(/\s+/g, '_');
    const pageEmailInput = document.getElementById(`page_cred_email_${key}`);
    if (pageEmailInput && pageEmailInput.value.trim()) {
        email = pageEmailInput.value.trim();
    }

    credentials[agent] = { email, password: newPassword };
    localStorage.setItem('agentCredentials', JSON.stringify(credentials));
    alert(`Password updated for ${agent}`);
    loadPasswordManagementTable();
}

// Carrier Management Functions
function showCarrierManagement() {
    const m = document.getElementById('carrierManagementModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    loadCarrierList();
}

function closeCarrierManagement() {
    document.getElementById('carrierManagementModal').classList.remove('active');
}

function loadCarrierList() {
    const tbody = document.getElementById('carrierListTable');
    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
    const carrierNames = Object.keys(carriers).sort();

    if (carrierNames.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="no-data">No carriers added yet</td></tr>';
        return;
    }

    tbody.innerHTML = carrierNames.map(name => {
        const carrier = carriers[name];
        const rulesCount = carrier.commissionRules ? carrier.commissionRules.length : 0;
        return `<tr>
            <td><strong>${name}</strong></td>
            <td>${carrier.phoneNumbers && carrier.phoneNumbers[0] ? carrier.phoneNumbers[0] : '-'}</td>
            <td>${carrier.emails && carrier.emails.general ? carrier.emails.general : '-'}</td>
            <td>${rulesCount} rule(s)</td>
            <td>
                <button class="btn-secondary" onclick="editCarrier('${name}')" style="padding: 5px 10px; font-size: 12px; margin-right: 5px;"><i data-lucide="pencil"></i> Edit</button>
                <button class="btn-danger" onclick="deleteCarrier('${name}')" style="padding: 5px 10px; font-size: 12px;"><i data-lucide="trash-2"></i> Delete</button>
            </td>
        </tr>`;
    }).join('');
    refreshIcons();
}

function openAddCarrierModal(targetSelectId) {
    // Remember which dropdown should auto-select the new carrier after save
    _carrierFormAutoSelect = targetSelectId || null;

    // The Daily Sales / Transaction entry pages ship a simplified carrier
    // modal (#addCarrierModal, a single default-rate input); the admin page
    // ships the full #addEditCarrierModal (per-LOB commission-rules table).
    // Open whichever one this page actually has.
    const fullModal = document.getElementById('addEditCarrierModal');
    if (!fullModal) {
        openSimpleAddCarrierModal();
        return;
    }

    _setCarrierFormMode('carrier');
    _bringModalToFront(fullModal);
    document.getElementById('carrierFormTitle').textContent = 'Add New Carrier';
    document.getElementById('carrierForm').reset();
    document.getElementById('commissionRulesTable').innerHTML = '<tr><td colspan="5" class="no-data" style="text-align: center;">No commission rules yet. Click "Add Rule" to add one.</td></tr>';
    fullModal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(fullModal);
    document.getElementById('carrierName').focus();
}

// ── Simplified quick-add carrier modal (entry pages) ─────────────────────
// Lets an agent add a missing carrier mid-entry without leaving the form.
// The admin "Carrier Management" page handles detailed per-LOB rates.
function openSimpleAddCarrierModal() {
    const modal = document.getElementById('addCarrierModal');
    if (!modal) return;
    const form = document.getElementById('carrierForm');
    if (form) form.reset();

    // Populate the rate box with a single default-rate input (applies to all
    // lines of business, matching the app's DEFAULT_COMMISSION_RULES shape).
    const box = document.getElementById('carrierLobRates');
    if (box) {
        box.innerHTML =
            '<input type="number" id="carrierDefaultRate" step="0.1" min="0" value="10" ' +
            'style="width:100%;padding:7px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:14px;box-sizing:border-box;">' +
            '<div style="font-size:11px;color:#64748b;margin-top:4px;">Applies to all lines of business for New &amp; Renewal. ' +
            'You can fine-tune per-LOB rates later in Carrier Management.</div>';
    }

    _bringModalToFront(modal);
    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);
    const nameEl = document.getElementById('carrierName');
    if (nameEl) setTimeout(() => nameEl.focus(), 100);
}

function closeAddCarrierModal() {
    const modal = document.getElementById('addCarrierModal');
    if (modal) modal.classList.remove('active');
}

// Save handler wired to the simplified entry-page modal's form onsubmit.
function saveCarrier(event) {
    if (event) event.preventDefault();
    const carrierName = (document.getElementById('carrierName')?.value || '').trim();
    if (!carrierName) {
        alert('Carrier name is required');
        return;
    }

    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};

    // Case-insensitive duplicate guard — if it already exists, just select it.
    const existingKey = Object.keys(carriers).find(k => k.toLowerCase() === carrierName.toLowerCase());
    if (existingKey) {
        closeAddCarrierModal();
        refreshAllCarrierDropdowns();
        if (_carrierFormAutoSelect) {
            const sel = document.getElementById(_carrierFormAutoSelect);
            if (sel) sel.value = existingKey;
            _carrierFormAutoSelect = null;
        }
        alert(`Carrier "${existingKey}" already exists — selected it for you.`);
        return;
    }

    const rate = parseFloat(document.getElementById('carrierDefaultRate')?.value);
    const rateVal = isNaN(rate) ? 10 : rate;
    carriers[carrierName] = {
        carrierName:  carrierName,
        phoneNumbers: ['', '', ''],
        emails:       { underwriting: '', general: '', miscellaneous: '' },
        commissionRules: [
            { lineOfBusiness: ALL_LOBS, paymentType: 'Monthly Paid', newRate: rateVal, renewRate: rateVal },
            { lineOfBusiness: ALL_LOBS, paymentType: 'Gross Paid',   newRate: rateVal, renewRate: rateVal }
        ]
    };

    localStorage.setItem('carrierMasterData', JSON.stringify(carriers));
    carrierMasterData = carriers;
    if (typeof driveSet === 'function') driveSet('carrierMasterData', carriers);

    closeAddCarrierModal();
    refreshAllCarrierDropdowns();

    // Auto-select the new carrier in the dropdown that opened this modal
    if (_carrierFormAutoSelect) {
        const sel = document.getElementById(_carrierFormAutoSelect);
        if (sel) sel.value = carrierName;
        _carrierFormAutoSelect = null;
    }
}

function closeAddEditCarrierModal() {
    document.getElementById('addEditCarrierModal').classList.remove('active');
    _setCarrierFormMode('carrier');
}

function editCarrier(carrierName) {
    _setCarrierFormMode('carrier');
    _carrierFormAutoSelect = null; // editing existing — no auto-select needed
    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
    const carrier = carriers[carrierName];

    if (!carrier) {
        alert('Carrier not found');
        return;
    }

    document.getElementById('carrierFormTitle').textContent = `Edit Carrier - ${carrierName}`;
    document.getElementById('carrierName').value = carrierName;
    document.getElementById('carrierPhone1').value = carrier.phoneNumbers && carrier.phoneNumbers[0] ? carrier.phoneNumbers[0] : '';
    document.getElementById('carrierPhone2').value = carrier.phoneNumbers && carrier.phoneNumbers[1] ? carrier.phoneNumbers[1] : '';
    document.getElementById('carrierPhone3').value = carrier.phoneNumbers && carrier.phoneNumbers[2] ? carrier.phoneNumbers[2] : '';
    document.getElementById('carrierEmailUnderwriting').value = carrier.emails && carrier.emails.underwriting ? carrier.emails.underwriting : '';
    document.getElementById('carrierEmailGeneral').value = carrier.emails && carrier.emails.general ? carrier.emails.general : '';
    document.getElementById('carrierEmailMiscellaneous').value = carrier.emails && carrier.emails.miscellaneous ? carrier.emails.miscellaneous : '';

    // Load commission rules
    const rulesTable = document.getElementById('commissionRulesTable');
    if (carrier.commissionRules && carrier.commissionRules.length > 0) {
        rulesTable.innerHTML = '';
        carrier.commissionRules.forEach((rule) => {
            const lobs = Array.isArray(rule.lineOfBusiness) ? rule.lineOfBusiness : (rule.lineOfBusiness ? [rule.lineOfBusiness] : []);
            const row = document.createElement('tr');
            row.innerHTML = `
                <td style="padding:6px 8px; vertical-align:middle;">${createLobMultiSelectHTML(lobs)}</td>
                <td style="padding:6px 8px; vertical-align:middle;">
                    <select style="width:100%; padding:5px 8px; font-size:13px; box-sizing:border-box;">
                        <option value="Monthly Paid" ${rule.paymentType === 'Monthly Paid' ? 'selected' : ''}>Monthly Paid</option>
                        <option value="Gross Paid" ${rule.paymentType === 'Gross Paid' ? 'selected' : ''}>Gross Paid</option>
                    </select>
                </td>
                <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><input type="number" step="0.1" value="${rule.newRate ?? rule.commissionRate ?? ''}" placeholder="0.0" style="width:100%; padding:5px; font-size:13px; text-align:center; box-sizing:border-box;" /></td>
                <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><input type="number" step="0.1" value="${rule.renewRate ?? ''}" placeholder="0.0" style="width:100%; padding:5px; font-size:13px; text-align:center; box-sizing:border-box;" /></td>
                <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><button type="button" class="btn-danger" onclick="removeCommissionRuleRow(this)" style="padding:4px 8px; font-size:12px;">❌</button></td>
            `;
            rulesTable.appendChild(row);
        });
    } else {
        rulesTable.innerHTML = '<tr><td colspan="5" class="no-data" style="text-align: center;">No commission rules yet. Click "Add Rule" to add one.</td></tr>';
    }

    document.getElementById('addEditCarrierModal').classList.add('active');
}

function deleteCarrier(carrierName) {
    if (confirm(`Are you sure you want to delete "${carrierName}" and all its commission rules?`)) {
        const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
        delete carriers[carrierName];
        carrierMasterData = carriers;
        localStorage.setItem('carrierMasterData', JSON.stringify(carriers));
        loadCarrierList();
        refreshAllCarrierDropdowns();
        alert(`Carrier "${carrierName}" deleted successfully`);
    }
}

// Commission Rules Management
function addCommissionRuleRow() {
    const rulesTable = document.getElementById('commissionRulesTable');
    const isEmpty = rulesTable.querySelector('td[colspan]');
    if (isEmpty) rulesTable.innerHTML = '';

    const newRow = document.createElement('tr');
    newRow.innerHTML = `
        <td style="padding:6px 8px; vertical-align:middle;">${createLobMultiSelectHTML([])}</td>
        <td style="padding:6px 8px; vertical-align:middle;">
            <select style="width:100%; padding:5px 8px; font-size:13px; box-sizing:border-box;">
                <option value="">Select Type</option>
                <option value="Monthly Paid">Monthly Paid</option>
                <option value="Gross Paid">Gross Paid</option>
            </select>
        </td>
        <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><input type="number" step="0.1" placeholder="0.0" style="width:100%; padding:5px; font-size:13px; text-align:center; box-sizing:border-box;" /></td>
        <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><input type="number" step="0.1" placeholder="0.0" style="width:100%; padding:5px; font-size:13px; text-align:center; box-sizing:border-box;" /></td>
        <td style="padding:6px 8px; vertical-align:middle; text-align:center;"><button type="button" class="btn-danger" onclick="removeCommissionRuleRow(this)" style="padding:4px 8px; font-size:12px;">❌</button></td>
    `;

    rulesTable.appendChild(newRow);
}

function removeCommissionRuleRow(button) {
    const rulesTable = document.getElementById('commissionRulesTable');
    button.parentElement.parentElement.remove();

    if (rulesTable.children.length === 0) {
        rulesTable.innerHTML = '<tr><td colspan="5" class="no-data" style="text-align: center;">No commission rules yet. Click "Add Rule" to add one.</td></tr>';
    }
}

// Form Submission for Carrier (admin "Carrier Management" modal only).
// The entry pages share the #carrierForm id but use the simplified modal,
// which is handled by saveCarrier() via its inline onsubmit — so bail out
// here when the full commission-rules table isn't on the page.
document.getElementById('carrierForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!document.getElementById('commissionRulesTable')) return;

    const carrierName = document.getElementById('carrierName').value.trim();
    if (!carrierName) {
        alert('Carrier name is required');
        return;
    }

    // Collect commission rules from table rows
    const rulesTable = document.getElementById('commissionRulesTable');
    const rules = [];

    rulesTable.querySelectorAll('tr').forEach(row => {
        const cells = row.querySelectorAll('td');
        if (cells.length < 5) return; // skip empty-state row
        const lobs        = getLobSelections(row);
        const paymentType = cells[1].querySelector('select')?.value;
        const newRate     = parseFloat(cells[2].querySelector('input')?.value);
        const renewRate   = parseFloat(cells[3].querySelector('input')?.value);

        if (lobs.length > 0 && paymentType && (!isNaN(newRate) || !isNaN(renewRate))) {
            rules.push({
                lineOfBusiness: lobs,
                paymentType:    paymentType,
                newRate:        isNaN(newRate)   ? null : newRate,
                renewRate:      isNaN(renewRate) ? null : renewRate
            });
        }
    });

    // Create carrier object
    const carrier = {
        carrierName: carrierName,
        phoneNumbers: [
            document.getElementById('carrierPhone1').value || '',
            document.getElementById('carrierPhone2').value || '',
            document.getElementById('carrierPhone3').value || ''
        ],
        emails: {
            underwriting: document.getElementById('carrierEmailUnderwriting').value || '',
            general: document.getElementById('carrierEmailGeneral').value || '',
            miscellaneous: document.getElementById('carrierEmailMiscellaneous').value || ''
        },
        commissionRules: rules
    };

    if (_carrierFormMode === 'mga') {
        const mgaName = carrierName;
        const mgas = JSON.parse(localStorage.getItem('mgaMasterData') || '{}') || {};
        mgas[mgaName] = Object.assign({}, carrier, { mgaName: mgaName, updatedAt: new Date().toISOString() });
        delete mgas[mgaName].carrierName;
        localStorage.setItem('mgaMasterData', JSON.stringify(mgas));
        const customs = getCustomMGAs();
        if (![...DEFAULT_MGAS, ...customs].some(m => m.toLowerCase() === mgaName.toLowerCase())) { customs.push(mgaName); saveCustomMGAs(customs); }
        const target = _mgaFormAutoSelect;
        MGA_SELECT_IDS.forEach(id => {
            const sel = document.getElementById(id);
            if (!sel) return;
            const keep = sel.value;
            populateMGADropdown(id, id === target ? mgaName : keep);
        });
        _mgaFormAutoSelect = null;
        closeAddEditCarrierModal();
        alert(`MGA "${mgaName}" saved successfully!`);
        return;
    }

    // Save to localStorage
    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
    carriers[carrierName] = carrier;
    localStorage.setItem('carrierMasterData', JSON.stringify(carriers));

    // Update global variable
    carrierMasterData = carriers;

    closeAddEditCarrierModal();
    loadCarrierList();
    refreshAllCarrierDropdowns();

    // Auto-select the new/edited carrier in the dropdown that triggered this modal
    if (_carrierFormAutoSelect) {
        const sel = document.getElementById(_carrierFormAutoSelect);
        if (sel) sel.value = carrierName;
        _carrierFormAutoSelect = null;
    }

    alert(`Carrier "${carrierName}" saved successfully!`);

    // Trigger recalculation of commissions for existing policies
    recalculateAllCommissions();
});

// ===========================
// AGENT MANAGEMENT FUNCTIONS
// ===========================

// Initialize agent data in localStorage
function initializeAgentData() {
    // Seed through the non-pushing writer: a fresh browser or origin must
    // never publish an empty {} over the fleet's agent records.
    if (!localStorage.getItem('agentMasterData')) {
        _origSetItem('agentMasterData', JSON.stringify({}));
    }
}

// The roster must live in the cloud for sign-in matching and for every other
// device. If this device knows agents the cloud copy does not, publish the
// union (this device's records win). Safe to call on every admin load.
let _rosterPublishing = false;
async function _ensureRosterPublished() {
    if (_rosterPublishing) return; _rosterPublishing = true;
    try {
        let local = {}; try { local = JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) {}
        const names = Object.keys(local).filter(n => local[n] && typeof local[n] === 'object');
        if (!names.length) return;
        const r = await driveGetResult('agentMasterData'); if (!r.ok) return;
        const cloud = (r.value && typeof r.value === 'object' && !Array.isArray(r.value)) ? r.value : {};
        const behind = names.some(n => !cloud[n] || (local[n].email && cloud[n].email !== local[n].email));
        if (!behind) return;
        const merged = Object.assign({}, cloud, local);
        await driveSet('agentMasterData', merged);
        console.log('Agent roster published to the cloud (' + Object.keys(merged).length + ' agents).');
    } catch (e) { console.warn('Roster publish skipped:', e); }
    finally { _rosterPublishing = false; }
}

function _agentNameForEmail(email) {
    const e = String(email || '').trim().toLowerCase(); if (!e) return '';
    let master = {}; try { master = JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (err) {}
    return Object.keys(master).find(n => String((master[n] || {}).email || '').trim().toLowerCase() === e) || ((window.UIBAuth && UIBAuth.KNOWN_AGENTS) || {})[e] || '';
}

// Show Agent Management Modal
function showAgentManagement() {
    const m = document.getElementById('agentManagementModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    loadAgentList();
}

// Close Agent Management Modal
function closeAgentManagement() {
    document.getElementById('agentManagementModal').classList.remove('active');
}

// Load and display agent list. Lists every stored agent — those with a full
// master record AND those that exist only as login credentials — so any of
// them can be edited or deleted here.
function loadAgentList() {
    const agents = JSON.parse(localStorage.getItem('agentMasterData')) || {};
    let creds = {};
    try { creds = JSON.parse(localStorage.getItem('agentCredentials')) || {}; } catch (e) {}
    // Same list every agent dropdown uses (built-in roster + profiles + sign-ins),
    // so an agent with no full profile still shows here with an "Add details" button.
    const names = [...new Set([...getAllAgents(), ...Object.keys(agents), ...Object.keys(creds)])].sort();
    const tbody = document.getElementById('agentListTable');

    if (names.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="no-data">No agents added yet</td></tr>';
        return;
    }

    let tableHTML = '';
    names.forEach(agentName => {
        const agentData = agents[agentName] || {};
        const hasProfile = !!agents[agentName];
        const email = agentData.email || (creds[agentName] && creds[agentName].email) || _agentEmailFor(agentName) || '-';
        const licenses = agentData.licenses ? agentData.licenses.join(', ') : '-';
        tableHTML += `<tr>
            <td>${escHtml(agentData.name || agentName)}${hasProfile ? '' : ' <span style="font-size:10px;font-weight:700;background:#fef3c7;color:#92400e;border-radius:999px;padding:1px 7px;">details missing</span>'}</td>
            <td>${email}</td>
            <td>${agentData.phone || '-'}</td>
            <td>${licenses}</td>
            <td>
                <button class="btn-primary btn-sm" data-agent="${escHtml(agentName)}" data-email="${escHtml(email === '-' ? '' : email)}" onclick="editAgent(this.dataset.agent, this.dataset.email)"><i data-lucide="pencil"></i> ${hasProfile ? 'Edit' : 'Add details'}</button>
                <button class="btn-danger btn-sm" data-agent="${escHtml(agentName)}" data-email="${escHtml(email === '-' ? '' : email)}" onclick="deleteAgent(this.dataset.agent, this.dataset.email)"><i data-lucide="trash-2"></i> Delete</button>
            </td>
        </tr>`;
    });

    tbody.innerHTML = tableHTML;
    refreshIcons();
}

// Open Add Agent Modal
function openAddAgentModal() {
    document.getElementById('agentFormTitle').textContent = 'Add New Agent';
    document.getElementById('manageAgentForm').reset();
    document.getElementById('manageAgentForm').dataset.editingAgent = '';
    const lb = document.getElementById('agentLoginBlock'); if (lb) lb.style.display = '';
    document.querySelectorAll('.licenseCheckbox').forEach(cb => cb.checked = false);
    document.getElementById('docStatusMessage').innerHTML = '';
    document.getElementById('addEditAgentModal').classList.add('active');
}

// Close Add/Edit Agent Modal
function closeAddEditAgentModal() {
    document.getElementById('addEditAgentModal').classList.remove('active');
}

// Find an agent by email first (names drift between the roster, the
// sign-in records and Supabase), then by name. An agent that exists only as
// a sign-in record gets a starter profile built from its name and email.
// Returns { key, agent, inMaster } or null.
function _findAgentForEdit(agentName, email) {
    let agents = {}, creds = {};
    try { agents = JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) {}
    try { creds = JSON.parse(localStorage.getItem('agentCredentials')) || {}; } catch (e) {}
    const em = String(email || (creds[agentName] && creds[agentName].email) || (typeof _agentEmailFor === 'function' ? _agentEmailFor(agentName) : '') || '').trim().toLowerCase();
    const byEmail = em && Object.keys(agents).find(n => String((agents[n] || {}).email || '').trim().toLowerCase() === em);
    const key = byEmail || (agents[agentName] ? agentName : '');
    if (key) return { key, agent: agents[key], inMaster: true };
    if (agentName && (creds[agentName] || em)) {
        return { key: agentName, agent: { name: agentName, email: em || '' }, inMaster: false };
    }
    return null;
}

// Edit Agent - Load existing data into form
function editAgent(agentName, email) {
    const found = _findAgentForEdit(agentName, email);

    if (!found) {
        alert('Agent not found');
        return;
    }
    const agent = found.agent;
    agentName = found.key;

    document.getElementById('agentFormTitle').textContent = `Edit Agent: ${agent.name}`;
    const lb = document.getElementById('agentLoginBlock'); if (lb) lb.style.display = 'none';
    document.getElementById('agentName').value = agent.name || '';
    document.getElementById('agentAddress').value = agent.address || '';
    document.getElementById('agentDOB').value = agent.dob || '';
    document.getElementById('agentEmail').value = agent.email || '';
    document.getElementById('agentPhone').value = agent.phone || '';

    // Set selected licenses
    document.querySelectorAll('.licenseCheckbox').forEach(cb => {
        cb.checked = agent.licenses && agent.licenses.includes(cb.value);
    });

    // Show current documentation status
    if (agent.documentationPath) {
        document.getElementById('docStatusMessage').innerHTML =
            `<span style="color: green;">✓ Documentation uploaded: ${agent.documentationFileName}</span>`;
    } else {
        document.getElementById('docStatusMessage').innerHTML = '';
    }

    document.getElementById('manageAgentForm').dataset.editingAgent = agentName;
    document.getElementById('addEditAgentModal').classList.add('active');
}

// Delete Agent
function deleteAgent(agentName, email) {
    if (!confirm(`Are you sure you want to delete agent "${agentName}"?`)) {
        return;
    }

    const agents = JSON.parse(localStorage.getItem('agentMasterData')) || {};
    const found = _findAgentForEdit(agentName, email);
    if (found && found.inMaster) delete agents[found.key];
    delete agents[agentName];
    localStorage.setItem('agentMasterData', JSON.stringify(agents));
    // Also remove their login credentials, otherwise the agent keeps showing
    // up in login/agent dropdowns (getAllAgents unions the credentials keys).
    try {
        const creds = JSON.parse(localStorage.getItem('agentCredentials')) || {};
        if (creds[agentName]) {
            delete creds[agentName];
            localStorage.setItem('agentCredentials', JSON.stringify(creds));
        }
    } catch (e) {}
    loadAgentList();
    alert(`Agent "${agentName}" deleted successfully!`);
}

// Handle agent form submission
document.getElementById('manageAgentForm')?.addEventListener('submit', (e) => {
    e.preventDefault();

    const agentName = document.getElementById('agentName').value.trim();
    const address = document.getElementById('agentAddress').value.trim();
    const dob = document.getElementById('agentDOB').value;
    const email = document.getElementById('agentEmail').value.trim();
    const phone = document.getElementById('agentPhone').value.trim();
    const docFile = document.getElementById('agentDocumentation').files[0];

    // Get selected licenses
    const selectedLicenses = Array.from(document.querySelectorAll('.licenseCheckbox:checked')).map(cb => cb.value);

    if (!agentName || !address || !dob || !email || !phone || selectedLicenses.length === 0) {
        alert('Please fill in all required fields and select at least one license type');
        return;
    }

    // Get existing agents data
    const agents = JSON.parse(localStorage.getItem('agentMasterData')) || {};
    const isEditing = e.target.dataset.editingAgent;

    // Handle documentation upload
    let documentationPath = '';
    let documentationFileName = '';

    if (docFile) {
        // For now, store file metadata (in production, you'd upload to server)
        documentationFileName = docFile.name;
        documentationPath = `docs/${agentName}/${docFile.name}`;
        console.log(`File would be uploaded: ${documentationPath}`);
    } else if (isEditing && agents[isEditing] && agents[isEditing].documentationPath) {
        // Keep existing documentation if not replacing
        documentationPath = agents[isEditing].documentationPath;
        documentationFileName = agents[isEditing].documentationFileName;
    }

    // Create/update agent object
    const agentData = {
        name: agentName,
        address: address,
        dob: dob,
        email: email,
        phone: phone,
        licenses: selectedLicenses,
        documentationPath: documentationPath,
        documentationFileName: documentationFileName,
        createdAt: isEditing ? (agents[isEditing]?.createdAt || getEasternTimestamp()) : getEasternTimestamp(),
        updatedAt: getEasternTimestamp()
    };

    // If editing, remove old entry and use new name
    if (isEditing && isEditing !== agentName) {
        delete agents[isEditing];
    }

    const loginPassword = isEditing ? '' : (document.getElementById('agentNewLoginPassword')?.value || '');
    const loginRole = document.getElementById('agentNewLoginRole')?.value === 'admin' ? 'admin' : 'agent';
    if (!isEditing && loginPassword && loginPassword.length < 10) { alert('The temporary login password needs at least 10 characters.'); return; }

    // Save agent
    agents[agentName] = agentData;
    localStorage.setItem('agentMasterData', JSON.stringify(agents));

    // New agent: create the sign-in at the same time, linked to this exact
    // name, so the roster and the login can never disagree.
    if (!isEditing && loginPassword) {
        const btn = e.target.querySelector('button[type="submit"]'); if (btn) { btn.disabled = true; btn.textContent = 'Creating login…'; }
        _adminUsers('create', { email: email.toLowerCase(), password: loginPassword, agent_name: agentName, role: loginRole })
            .then(() => { if (window.UIBAudit) UIBAudit.log('cred_create', email.toLowerCase(), { agent: agentName, role: loginRole }); alert(`Agent "${agentName}" saved and their login created.\n\nEmail: ${email}\nTemporary password: the one you typed. They can change it with the Password button after signing in.`); })
            .catch(err => alert(`Agent "${agentName}" was saved, but the login could not be created: ${err.message || err}\n\nYou can create it later from Manage Users.`))
            .finally(() => { if (btn) { btn.disabled = false; btn.textContent = '💾 Save Agent'; } closeAddEditAgentModal(); loadAgentList(); });
        return;
    }

    alert(`Agent "${agentName}" saved successfully!`);
    closeAddEditAgentModal();
    loadAgentList();
});

// Commission Calculation Functions
function getCommissionRate(carrierName, lob, paymentType, policyType) {
    const carriers = JSON.parse(localStorage.getItem('carrierMasterData')) || {};
    const carrier = carriers[carrierName];

    if (!carrier || !carrier.commissionRules) {
        return 0;
    }

    const rule = carrier.commissionRules.find(r => {
        const rLobs = Array.isArray(r.lineOfBusiness) ? r.lineOfBusiness : [r.lineOfBusiness];
        return rLobs.includes(lob) && r.paymentType === paymentType;
    });

    if (!rule) return 0;

    // Determine if this is a renewal based on policyType
    const isRenewal = policyType === 'Renewal' || policyType === 'Renew A-B';

    if (isRenewal) {
        // Use renewRate if set, fallback to newRate, then legacy commissionRate
        return rule.renewRate ?? rule.newRate ?? rule.commissionRate ?? 0;
    } else {
        // New / Rewrite — use newRate, fallback to legacy commissionRate
        return rule.newRate ?? rule.commissionRate ?? 0;
    }
}

function calculateCommission(premium, rate, agencyFee = 0) {
    // Commission = (Base Premium × Carrier Rate% + Agency Fee) × 0.5
    return parseFloat(((premium * (rate / 100) + agencyFee) * 0.5).toFixed(2));
}

function getMonthYear() {
    return getEasternMonthYear();
}

// ── Agent Payment Type Patch ──────────────────────────────────────────────────
function setAgentPaymentType(agentName, paymentType) {
    const total   = allData.length;
    const matches = allData.filter(e => e.agent === agentName).length;
    if (matches === 0) { alert(`No entries found for agent: ${agentName}`); return; }

    if (!confirm(
        `Set ALL ${matches.toLocaleString()} entries for "${agentName}" to ${paymentType}?\n\n` +
        `Commissions will be recalculated after the update.\n\nClick OK to proceed.`
    )) return;

    allData = allData.map(e => {
        if (e.agent !== agentName) return e;
        const premium  = parseFloat(e.basePremium || e.totalPremium) || 0;
        const agencyFee= parseFloat(e.agencyFee) || 0;
        const rate     = getCommissionRate(e.company, e.lineOfBusiness, paymentType, e.policyType || 'New');
        const agencyComm  = rate > 0 ? parseFloat((premium * (rate / 100)).toFixed(2)) : (e.agencyCommission || 0);
        const agentShare  = parseFloat(((agencyFee + agencyComm) * 0.5).toFixed(2));
        return { ...e, paymentType, agencyCommission: agencyComm, agentCommissionShare: agentShare, updatedAt: Date.now() };
    });

    localStorage.setItem('binderData', JSON.stringify(allData));
    driveSet('binderData', allData);
    recalculateAllCommissions();

    if (typeof loadAdminData === 'function') loadAdminData();
    if (typeof apdInit       === 'function') apdInit();

    alert(`✅ Done! ${matches.toLocaleString()} entries for "${agentName}" updated to ${paymentType}.`);
}

// ── Retroactive Commission Recalculation ─────────────────────────────────────
async function recalculateAllBinderCommissions() {
    const total = allData.length;
    if (!confirm(
        `Recalculate commissions for ALL ${total.toLocaleString()} entries?\n\n` +
        `• Agency Commission = Carrier Rule % × Base Premium\n` +
        `• Agent Commission  = (Agency Fee + Agency Commission) × 50%\n` +
        `• Entries with no matching carrier rule will be skipped\n\n` +
        `Click OK to proceed.`
    )) return;

    let updated = 0, skipped = 0;

    const newData = allData.map(e => {
        const premium     = parseFloat(e.basePremium || e.totalPremium) || 0;
        const carrier     = e.company      || '';
        const lob         = e.lineOfBusiness || '';
        const paymentType = e.paymentType  || 'Monthly Paid';
        const policyType  = e.policyType   || 'New';
        const agencyFee   = parseFloat(e.agencyFee) || 0;

        if (premium <= 0 || !carrier || !lob || !paymentType) { skipped++; return e; }

        const rate = getCommissionRate(carrier, lob, paymentType, policyType);
        if (rate <= 0) { skipped++; return e; }

        const agencyComm  = parseFloat((premium * (rate / 100)).toFixed(2));
        const agentShare  = parseFloat(((agencyFee + agencyComm) * 0.5).toFixed(2));
        updated++;
        return { ...e, agencyCommission: agencyComm, agentCommissionShare: agentShare, updatedAt: Date.now() };
    });

    allData = newData;
    localStorage.setItem('binderData', JSON.stringify(newData));
    driveSet('binderData', newData);

    // Also rebuild commissionData dashboard store
    recalculateAllCommissions();

    // Refresh views
    if (typeof loadAdminData      === 'function') loadAdminData();
    if (typeof loadAgentData      === 'function') loadAgentData();
    if (typeof apdInit            === 'function') apdInit();

    alert(
        `✅ Recalculation complete!\n\n` +
        `• ${updated.toLocaleString()} entries updated\n` +
        `• ${skipped.toLocaleString()} entries skipped (no matching carrier rule)\n` +
        `• Total entries: ${total.toLocaleString()}`
    );
}

function recalculateAllCommissions() {
    const allPolicies = JSON.parse(localStorage.getItem('binderData')) || [];

    // Rebuild from scratch — start with an empty slate
    let newCommissionData = {};

    allPolicies.forEach(policy => {
        const agent       = policy.agent;
        const carrier     = policy.company;
        const lob         = policy.lineOfBusiness;
        // Use basePremium (same field as savePolicyEntry) — fall back to totalPremium for legacy records
        const premium     = parseFloat(policy.basePremium || policy.totalPremium) || 0;
        const paymentType = policy.paymentType || 'Monthly Paid';
        const policyType  = policy.policyType  || 'New';
        const month       = policy.entryDate
            ? new Date(policy.entryDate + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' })
            : getMonthYear();

        if (!agent || !carrier || !lob || premium <= 0) return;

        const agencyFee   = parseFloat(policy.agencyFee) || 0;
        const rate = getCommissionRate(carrier, lob, paymentType, policyType);
        if (rate <= 0) return;

        const commission  = calculateCommission(premium, rate, agencyFee);
        const carrierType = paymentType === 'Monthly Paid' ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers';

        // Build nested structure
        if (!newCommissionData[agent])                          newCommissionData[agent] = { monthlyPaidCommissionCarriers: {}, grossPaidCarriers: {} };
        if (!newCommissionData[agent][carrierType])             newCommissionData[agent][carrierType] = {};
        if (!newCommissionData[agent][carrierType][carrier])    newCommissionData[agent][carrierType][carrier] = {};

        // Accumulate — multiple policies same carrier/month add together
        const existing = newCommissionData[agent][carrierType][carrier][month];
        if (existing) {
            existing.amount  = parseFloat((existing.amount + commission).toFixed(2));
            existing.premium = parseFloat((existing.premium + premium).toFixed(2));
            if (existing.lob && existing.lob !== lob && !existing.lob.includes(lob)) {
                existing.lob = existing.lob + ', ' + lob;
            }
        } else {
            newCommissionData[agent][carrierType][carrier][month] = { amount: commission, lob, rate, premium };
        }
    });

    // Persist and refresh any open dashboard
    commissionData = newCommissionData;
    localStorage.setItem('commissionData', JSON.stringify(newCommissionData));

    // Refresh dashboard if it's open
    const dashModal = document.getElementById('commissionDashboardModal');
    if (dashModal && dashModal.classList.contains('active')) {
        displayAllCommissions(newCommissionData);
    }
}

// Commission Dashboard Functions
function showCommissionDashboard() {
    const m = document.getElementById('commissionDashboardModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    loadCommissionDashboard();
}

function closeCommissionDashboard() {
    document.getElementById('commissionDashboardModal').classList.remove('active');
}

function clearAllCommissions() {
    if (confirm('⚠️ This will permanently delete ALL commission entries for all agents. Are you sure?')) {
        if (confirm('Are you REALLY sure? This cannot be undone!')) {
            commissionData = {};
            localStorage.setItem('commissionData', JSON.stringify({}));
            allData = allData.map(e => ({ ...e, agentCommissionShare: 0, updatedAt: Date.now() }));
            localStorage.setItem('binderData', JSON.stringify(allData));
            // Also wipe Google Drive so old data doesn't sync back
            driveSet('commissionData', {});
            driveSet('binderData', allData);
            loadCommissionDashboard();
            alert('✅ All commission entries have been cleared.');
        }
    }
}

function loadCommissionDashboard() {
    const commissions = loadCommissionData();

    // Populate agent filter from master list + commission data
    const filterSelect = document.getElementById('commissionAgentFilter');
    const commissionAgents = Object.keys(commissions);
    const allAgentNames = [...new Set([...getAllAgents(), ...commissionAgents])].sort();

    filterSelect.innerHTML = '<option value="">All Agents</option>';
    allAgentNames.forEach(agent => {
        const option = document.createElement('option');
        option.value = agent;
        option.textContent = agent;
        filterSelect.appendChild(option);
    });

    displayAllCommissions(commissions);
    refreshIcons();
}

function displayAllCommissions(commissions) {
    const filterAgent = document.getElementById('commissionAgentFilter')?.value || '';

    let allCommissions = [];
    let agentTotals = {};

    // Collect all commissions from both carrier types
    for (const agent in commissions) {
        if (filterAgent && agent !== filterAgent) continue;

        if (!agentTotals[agent]) agentTotals[agent] = 0;

        const agentData = commissions[agent];
        const monthlyPaidCarriers = agentData.monthlyPaidCommissionCarriers || {};
        const grossPaidCarriers = agentData.grossPaidCarriers || {};

        // Process monthly paid commission carriers
        Object.entries(monthlyPaidCarriers).forEach(([carrier, months]) => {
            Object.entries(months).forEach(([month, entry]) => {
                const amount = typeof entry === 'object' ? entry.amount : entry;
                const lob = typeof entry === 'object' ? entry.lob : '-';
                const rate = typeof entry === 'object' ? entry.rate : 0;
                const premium = typeof entry === 'object' ? entry.premium : 0;
                allCommissions.push({
                    agent,
                    carrier,
                    lob,
                    month,
                    amount,
                    rate,
                    premium,
                    type: '📅 Monthly Paid',
                    agentTotal: 0
                });
                agentTotals[agent] += amount;
            });
        });

        // Process gross paid carriers
        Object.entries(grossPaidCarriers).forEach(([carrier, months]) => {
            Object.entries(months).forEach(([month, entry]) => {
                const amount = typeof entry === 'object' ? entry.amount : entry;
                const lob = typeof entry === 'object' ? entry.lob : '-';
                const rate = typeof entry === 'object' ? entry.rate : 0;
                const premium = typeof entry === 'object' ? entry.premium : 0;
                allCommissions.push({
                    agent,
                    carrier,
                    lob,
                    month,
                    amount,
                    rate,
                    premium,
                    type: '💰 Gross Paid',
                    agentTotal: 0
                });
                agentTotals[agent] += amount;
            });
        });
    }

    // Also collect agent commission share rows
    const filterAgentForShares = filterAgent;
    getAllAgents().forEach(agent => {   // every agent, not only the built-in six
        if (filterAgentForShares && agent !== filterAgentForShares) return;
        const shares = getAgentCommissionShares(agent);
        Object.entries(shares).forEach(([month, data]) => {
            if (!agentTotals[agent]) agentTotals[agent] = 0;
            allCommissions.push({
                agent,
                carrier: 'Agent Commission',
                lob: `${data.count} polic${data.count === 1 ? 'y' : 'ies'}`,
                month,
                amount: data.total,
                rate: 50,
                premium: data.combinedTotal,
                type: '🤝 Agent Share',
                agentTotal: 0,
                isAgentShare: true
            });
            agentTotals[agent] = (agentTotals[agent] || 0) + data.total;
        });
    });

    allCommissions = allCommissions.map(c => ({ ...c, agentTotal: agentTotals[c.agent] }));

    const totalCommissions = allCommissions.reduce((sum, c) => sum + c.amount, 0);
    const avgCommission = allCommissions.length > 0 ? totalCommissions / allCommissions.length : 0;
    const activeAgents = Object.keys(agentTotals).length;

    document.getElementById('totalCommissions').textContent = `$${totalCommissions.toFixed(2)}`;
    document.getElementById('avgCommission').textContent = `$${avgCommission.toFixed(2)}`;
    document.getElementById('activeCommissionAgents').textContent = activeAgents;

    const tbody = document.getElementById('commissionTable');
    if (allCommissions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="no-data">No commission data available</td></tr>';
        return;
    }

    tbody.innerHTML = allCommissions.map(c => {
        const commissionDisplay = c.premium > 0 && c.rate > 0
            ? `($${c.premium.toFixed(2)}×${c.rate}%)×50%=$${c.amount.toFixed(2)}`
            : `$${c.amount.toFixed(2)}`;
        const deleteBtn = c.isAgentShare
            ? `<button class="btn-danger btn-sm" onclick="deleteAgentShareByMonth('${c.agent}','${c.month}')"><i data-lucide="trash-2"></i> Delete</button>`
            : `<button class="btn-danger btn-sm" onclick="deleteCommissionEntry('${c.agent}','${c.type.includes('Monthly') ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers'}','${c.carrier}','${c.month}')"><i data-lucide="trash-2"></i> Delete</button>`;
        return `<tr>
            <td><strong>${c.agent}</strong></td>
            <td>${c.type}</td>
            <td>${c.carrier}</td>
            <td>${c.lob}</td>
            <td>${c.month}</td>
            <td style="font-family: monospace; font-size: 0.95em;">${commissionDisplay}</td>
            <td>$${c.agentTotal.toFixed(2)}</td>
            <td>${deleteBtn}</td>
        </tr>`;
    }).join('');
    refreshIcons();
}

function deleteCommissionEntry(agent, carrierType, carrier, month) {
    if (!confirm(`Delete commission entry for ${agent} — ${carrier} (${month})?`)) return;
    const commData = JSON.parse(localStorage.getItem('commissionData')) || {};
    if (commData[agent]?.[carrierType]?.[carrier]?.[month]) {
        delete commData[agent][carrierType][carrier][month];
        if (Object.keys(commData[agent][carrierType][carrier]).length === 0)
            delete commData[agent][carrierType][carrier];
    }
    commissionData = commData;
    localStorage.setItem('commissionData', JSON.stringify(commData));
    displayAllCommissions(commData);
}

function deleteAgentShareByMonth(agent, month) {
    if (!confirm(`Delete agent commission share for ${agent} — ${month}?`)) return;
    allData = allData.map(e => {
        const entryMonth = new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
        if (e.agent === agent && entryMonth === month) return { ...e, agentCommissionShare: 0, updatedAt: Date.now() };
        return e;
    });
    localStorage.setItem('binderData', JSON.stringify(allData));
    displayAllCommissions(loadCommissionData());
}

function filterCommissions() {
    const commissions = loadCommissionData();
    displayAllCommissions(commissions);
}

function resetCommissionFilter() {
    document.getElementById('commissionAgentFilter').value = '';
    const commissions = loadCommissionData();
    displayAllCommissions(commissions);
}

// ── Universal Ins Commissions (public page) ────────────────────
let uicActiveYear = '';   // '' = All Years

function showUniversalInsCommissions() {
    showSection('universalInsCommissionsSection');
    uicActiveYear = '';
    _uicUpdateYearButtons();
    loadUniversalInsCommissions();
    if (window.UIBMotion) {
        UIBMotion.animateUserInfoBar(document.getElementById('universalInsCommissionsSection'));
        UIBMotion.animateStatCards();
    }
    refreshIcons();
}

function setUICYear(year) {
    // Toggle off if same year clicked again
    uicActiveYear = (uicActiveYear === year) ? '' : year;
    _uicUpdateYearButtons();
    // Reset month dropdown so months from other years don't linger
    const m = document.getElementById('uicMonthFilter');
    if (m) { m.innerHTML = '<option value="">All Months</option>'; }
    loadUniversalInsCommissions();
}

function _uicUpdateYearButtons() {
    ['2023','2024','2025','2026'].forEach(y => {
        const btn = document.getElementById('uicYear' + y);
        if (!btn) return;
        const active = uicActiveYear === y;
        btn.style.background    = active ? 'var(--primary)' : '';
        btn.style.color         = active ? '#fff' : '';
        btn.style.borderColor   = active ? 'var(--primary)' : '';
        btn.style.boxShadow     = active ? '0 0 0 2px rgba(59,130,246,0.25)' : '';
    });
}

function loadUniversalInsCommissions() {
    const commissions = loadCommissionData();
    const filterAgent = document.getElementById('uicAgentFilter')?.value || '';
    const filterMonth = document.getElementById('uicMonthFilter')?.value || '';
    const filterYear  = uicActiveYear;

    // Collect all rows
    let rows = [];
    let allAgents   = new Set();
    let allMonths   = new Set();
    let allCarriers = new Set();
    let totalAll = 0, totalMonthly = 0, totalGross = 0;

    for (const agent in commissions) {
        allAgents.add(agent);
        const agentData = commissions[agent];

        const processBucket = (bucket, typeLabel) => {
            Object.entries(bucket || {}).forEach(([carrier, months]) => {
                allCarriers.add(carrier);
                Object.entries(months).forEach(([month, entry]) => {
                    allMonths.add(month);
                    const amount  = typeof entry === 'object' ? (entry.amount  || 0) : (entry || 0);
                    const lob     = typeof entry === 'object' ? (entry.lob     || '-') : '-';
                    const rate    = typeof entry === 'object' ? (entry.rate    || 0)  : 0;
                    const premium = typeof entry === 'object' ? (entry.premium || 0)  : 0;
                    rows.push({ agent, type: typeLabel, carrier, lob, month, amount, rate, premium });
                    totalAll += amount;
                    if (typeLabel === '📅 Monthly Paid') totalMonthly += amount;
                    else totalGross += amount;
                });
            });
        };

        processBucket(agentData.monthlyPaidCommissionCarriers, '📅 Monthly Paid');
        processBucket(agentData.grossPaidCarriers, '💰 Gross Paid');
    }

    // Populate agent dropdown (rebuild each time so it reflects current data)
    const agentSel = document.getElementById('uicAgentFilter');
    if (agentSel) {
        const prev = agentSel.value;
        agentSel.innerHTML = '<option value="">All Agents</option>';
        getAllAgents().forEach(a => {
            const o = document.createElement('option'); o.value = a; o.textContent = a;
            if (a === prev) o.selected = true;
            agentSel.appendChild(o);
        });
    }

    // Populate month dropdown — scoped to selected year
    const monthSel = document.getElementById('uicMonthFilter');
    if (monthSel) {
        const prev = monthSel.value;
        monthSel.innerHTML = '<option value="">All Months</option>';
        const monthsForYear = filterYear
            ? [...allMonths].filter(m => m.endsWith(filterYear))
            : [...allMonths];
        monthsForYear.sort().forEach(m => {
            const o = document.createElement('option'); o.value = m; o.textContent = m;
            if (m === prev) o.selected = true;
            monthSel.appendChild(o);
        });
    }

    // Apply filters
    if (filterYear)  rows = rows.filter(r => r.month.endsWith(filterYear));
    if (filterAgent) rows = rows.filter(r => r.agent === filterAgent);
    if (filterMonth) rows = rows.filter(r => r.month === filterMonth);

    // Recalculate totals after filter
    totalAll = 0; totalMonthly = 0; totalGross = 0;
    rows.forEach(r => {
        totalAll += r.amount;
        if (r.type === '📅 Monthly Paid') totalMonthly += r.amount;
        else totalGross += r.amount;
    });

    // Update stat cards
    document.getElementById('uicTotalCommissions').textContent = '$' + totalAll.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById('uicMonthlyPaid').textContent     = '$' + totalMonthly.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById('uicGrossPaid').textContent       = '$' + totalGross.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById('uicAgentCount').textContent      = [...new Set(rows.map(r => r.agent))].length;
    document.getElementById('uicCarrierCount').textContent    = [...new Set(rows.map(r => r.carrier))].length;

    // Render table
    const tbody = document.getElementById('uicTableBody');
    if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--gray-400);padding:32px;">No commission data found.</td></tr>';
        document.getElementById('uicRowCount').textContent = '';
        return;
    }

    // Sort: agent → month → carrier
    rows.sort((a, b) => a.agent.localeCompare(b.agent) || a.month.localeCompare(b.month) || a.carrier.localeCompare(b.carrier));

    tbody.innerHTML = rows.map((r, i) => {
        const carrierTypeKey = r.type.includes('Monthly') ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers';
        const breakdown = r.rate > 0
            ? `<span style="font-size:11px;color:var(--gray-400);display:block;">$${r.premium.toLocaleString('en-US',{minimumFractionDigits:2})} × ${r.rate}%</span>`
            : '';
        const bg = i % 2 === 0 ? '' : 'background:#f9fafb;';
        return `<tr data-agent="${encodeURIComponent(r.agent)}" data-carriertype="${carrierTypeKey}" data-carrier="${encodeURIComponent(r.carrier)}" data-month="${encodeURIComponent(r.month)}" style="${bg}border-bottom:1px solid var(--gray-100);">
            <td style="padding:10px 12px;font-weight:600;">${r.agent}</td>
            <td style="padding:10px 12px;font-size:13px;">${r.type}</td>
            <td style="padding:10px 12px;">${r.carrier}</td>
            <td style="padding:10px 12px;font-size:13px;color:var(--gray-500);">${r.lob}</td>
            <td style="padding:10px 12px;font-size:13px;color:var(--gray-500);">${r.month}</td>
            <td style="padding:10px 12px;text-align:right;font-weight:700;color:#059669;">
                $${r.amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
                ${breakdown}
            </td>
            <td style="padding:8px 10px;text-align:center;">
                <button onclick="uicOpenCommEdit(this)"
                    style="padding:4px 10px;background:linear-gradient(to right,#1539a8,#2563eb);color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;font-weight:600;"
                    title="Edit this entry">✏️ Edit</button>
            </td>
        </tr>`;
    }).join('');

    document.getElementById('uicRowCount').textContent = `Showing ${rows.length} record${rows.length !== 1 ? 's' : ''}`;
}

function resetUICFilters() {
    uicActiveYear = '';
    _uicUpdateYearButtons();
    const a = document.getElementById('uicAgentFilter');
    const m = document.getElementById('uicMonthFilter');
    if (a) a.value = '';
    if (m) m.value = '';
    loadUniversalInsCommissions();
}

// ── UIC Commission Row Editing ─────────────────────────────────
function uicOpenCommEdit(btn) {
    const tr = btn.closest('tr');
    const agent       = decodeURIComponent(tr.dataset.agent);
    const carrierType = tr.dataset.carriertype;
    const carrier     = decodeURIComponent(tr.dataset.carrier);
    const month       = decodeURIComponent(tr.dataset.month);

    const commData = JSON.parse(localStorage.getItem('commissionData')) || {};
    const raw = commData[agent]?.[carrierType]?.[carrier]?.[month];
    if (raw === undefined) return;

    const entry   = typeof raw === 'object' ? raw : { amount: raw };
    const amount  = entry.amount  ?? 0;
    const lob     = entry.lob     ?? '';
    const rate    = entry.rate    ?? '';
    const premium = entry.premium ?? '';

    tr.style.background = '#fffbeb';
    const s = 'font-size:12px;padding:4px 6px;border:1px solid #d1d5db;border-radius:4px;box-sizing:border-box;';
    const isMonthly = carrierType === 'monthlyPaidCommissionCarriers';

    tr.innerHTML = `
        <td style="padding:6px 10px;font-weight:600;font-size:13px;white-space:nowrap;">${agent}</td>
        <td style="padding:4px 6px;">
            <select id="uicCE_type" style="${s}width:138px;">
                <option value="monthlyPaidCommissionCarriers" ${isMonthly?'selected':''}>📅 Monthly Paid</option>
                <option value="grossPaidCarriers"             ${!isMonthly?'selected':''}>💰 Gross Paid</option>
            </select>
        </td>
        <td style="padding:4px 6px;"><input id="uicCE_carrier" type="text" value="${carrier.replace(/"/g,'&quot;')}" style="${s}width:130px;"></td>
        <td style="padding:4px 6px;"><input id="uicCE_lob"     type="text" value="${lob.replace(/"/g,'&quot;')}"     style="${s}width:120px;"></td>
        <td style="padding:4px 6px;"><input id="uicCE_month"   type="text" value="${month}"                          style="${s}width:110px;"></td>
        <td style="padding:4px 6px;">
            <div style="display:flex;flex-direction:column;gap:4px;">
                <div style="display:flex;align-items:center;gap:5px;">
                    <span style="font-size:11px;color:var(--gray-500);width:42px;">$ comm</span>
                    <input id="uicCE_amount" type="number" step="0.01" value="${amount}"  style="${s}width:90px;background:#f0fdf4;font-weight:700;color:#166534;text-align:right;">
                </div>
                <div style="display:flex;align-items:center;gap:5px;">
                    <span style="font-size:11px;color:var(--gray-500);width:42px;">$ prem</span>
                    <input id="uicCE_prem"   type="number" step="0.01" value="${premium}" style="${s}width:90px;text-align:right;">
                </div>
                <div style="display:flex;align-items:center;gap:5px;">
                    <span style="font-size:11px;color:var(--gray-500);width:42px;">rate %</span>
                    <input id="uicCE_rate"   type="number" step="0.01" value="${rate}"    style="${s}width:90px;text-align:right;" placeholder="e.g. 10">
                </div>
            </div>
        </td>
        <td style="padding:4px 8px;text-align:center;vertical-align:middle;">
            <div style="display:flex;flex-direction:column;gap:4px;align-items:center;">
                <button onclick="uicSaveCommEdit(this)"
                    style="padding:5px 12px;background:linear-gradient(to right,#047857,#10b981);color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;font-weight:700;width:80px;">✓ Save</button>
                <button onclick="loadUniversalInsCommissions()"
                    style="padding:5px 12px;background:linear-gradient(to right,#475569,#94a3b8);color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;width:80px;">✗ Cancel</button>
                <button onclick="uicDeleteCommEntry(this)"
                    style="padding:5px 12px;background:linear-gradient(to right,#7f1010,#ef4444);color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:12px;width:80px;">🗑 Delete</button>
            </div>
        </td>`;
}

function uicSaveCommEdit(btn) {
    const tr          = btn.closest('tr');
    const oldAgent    = decodeURIComponent(tr.dataset.agent);
    const oldCT       = tr.dataset.carriertype;
    const oldCarrier  = decodeURIComponent(tr.dataset.carrier);
    const oldMonth    = decodeURIComponent(tr.dataset.month);

    const g = id => document.getElementById(id);
    const newCT      = g('uicCE_type')?.value    || oldCT;
    const newCarrier = (g('uicCE_carrier')?.value || '').trim() || oldCarrier;
    const newLOB     = (g('uicCE_lob')?.value    || '').trim();
    const newMonth   = (g('uicCE_month')?.value  || '').trim()  || oldMonth;
    const newAmount  = parseFloat(g('uicCE_amount')?.value) || 0;
    const newPrem    = parseFloat(g('uicCE_prem')?.value)   || 0;
    const newRate    = parseFloat(g('uicCE_rate')?.value)   || 0;

    let cd = JSON.parse(localStorage.getItem('commissionData')) || {};

    // Remove old entry, clean up empty containers
    if (cd[oldAgent]?.[oldCT]?.[oldCarrier]) {
        delete cd[oldAgent][oldCT][oldCarrier][oldMonth];
        if (!Object.keys(cd[oldAgent][oldCT][oldCarrier]).length) delete cd[oldAgent][oldCT][oldCarrier];
        if (!Object.keys(cd[oldAgent][oldCT] || {}).length)       delete cd[oldAgent][oldCT];
    }

    // Write new entry
    cd[oldAgent]                      ??= {};
    cd[oldAgent][newCT]               ??= {};
    cd[oldAgent][newCT][newCarrier]   ??= {};
    cd[oldAgent][newCT][newCarrier][newMonth] = {
        amount: newAmount, lob: newLOB, rate: newRate, premium: newPrem
    };

    localStorage.setItem('commissionData', JSON.stringify(cd));
    commissionData = cd;
    loadUniversalInsCommissions();
}

function uicDeleteCommEntry(btn) {
    const tr         = btn.closest('tr');
    const agent      = decodeURIComponent(tr.dataset.agent);
    const carrierType= tr.dataset.carriertype;
    const carrier    = decodeURIComponent(tr.dataset.carrier);
    const month      = decodeURIComponent(tr.dataset.month);

    if (!confirm(`Delete commission entry?\n\nAgent: ${agent}\nCarrier: ${carrier}\nMonth: ${month}\n\nThis cannot be undone.`)) return;

    let cd = JSON.parse(localStorage.getItem('commissionData')) || {};
    if (cd[agent]?.[carrierType]?.[carrier]) {
        delete cd[agent][carrierType][carrier][month];
        if (!Object.keys(cd[agent][carrierType][carrier]).length) delete cd[agent][carrierType][carrier];
        if (!Object.keys(cd[agent][carrierType] || {}).length)    delete cd[agent][carrierType];
        if (!Object.keys(cd[agent] || {}).length)                 delete cd[agent];
    }
    localStorage.setItem('commissionData', JSON.stringify(cd));
    commissionData = cd;
    loadUniversalInsCommissions();
}

// ── UIC Entry Picker ───────────────────────────────────────────
let _uicPickerEntries = [];
let _uicPickerSource  = 'binder';   // 'binder' | 'excel' | 'manual'
let _uicExcelWorkbook = null;

function uicSetSource(src) {
    _uicPickerSource = src;

    // Tab underline highlight
    ['binder','excel','manual'].forEach(s => {
        const btn = document.getElementById('uicSrc' + s.charAt(0).toUpperCase() + s.slice(1) + 'Btn');
        if (!btn) return;
        const active = s === src;
        btn.style.borderBottomColor = active ? 'var(--primary)' : 'transparent';
        btn.style.color             = active ? 'var(--primary)' : 'var(--gray-500)';
        btn.style.fontWeight        = active ? '700' : '600';
    });

    // Panel visibility
    const show = id => { const el = document.getElementById(id); if (el) el.style.display = 'flex'; };
    const hide = id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; };
    const showBlock = id => { const el = document.getElementById(id); if (el) el.style.display = 'block'; };

    hide('uicBinderFilters'); hide('uicExcelControls');
    hide('uicManualPanel');   hide('uicPickerTableWrap');

    const addBtn    = document.getElementById('uicAddSelectedBtn');
    const saveBtn   = document.getElementById('uicSaveManualBtn');
    const selCount  = document.getElementById('uicPickerSelCount');

    if (src === 'binder') {
        show('uicBinderFilters'); showBlock('uicPickerTableWrap');
        if (addBtn)  addBtn.style.display  = '';
        if (saveBtn) saveBtn.style.display = 'none';
        if (selCount) selCount.style.display = '';
        filterUICEntryList();
    } else if (src === 'excel') {
        showBlock('uicExcelControls'); showBlock('uicPickerTableWrap');
        if (addBtn)  addBtn.style.display  = '';
        if (saveBtn) saveBtn.style.display = 'none';
        if (selCount) selCount.style.display = '';
        // If no file yet, show placeholder
        if (!_uicExcelWorkbook) {
            const tbody = document.getElementById('uicPickerTableBody');
            if (tbody) tbody.innerHTML = '<tr><td colspan="14" style="text-align:center;padding:40px;color:var(--gray-400);">Upload an Excel file above to load entries.</td></tr>';
            if (selCount) selCount.textContent = '0 entries selected';
        }
    } else if (src === 'manual') {
        showBlock('uicManualPanel');
        if (addBtn)  addBtn.style.display  = 'none';
        if (saveBtn) saveBtn.style.display = '';
        if (selCount) selCount.style.display = 'none';
    }

    refreshIcons();
}

function openUICEntryPicker() {
    const modal = document.getElementById('uicEntryPickerModal');
    if (!modal) return;

    // Build agent list from binder data
    const binderAgents = getAllAgents();

    // Populate binder agent filter
    const agentSel = document.getElementById('uicPickerAgentFilter');
    if (agentSel) {
        agentSel.innerHTML = '<option value="">All Agents</option>';
        binderAgents.forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = a; agentSel.appendChild(o); });
    }

    // Populate Excel agent-assign dropdown
    const excelAgentSel = document.getElementById('uicExcelAgentAssign');
    if (excelAgentSel) {
        excelAgentSel.innerHTML = '<option value="">— Select Agent —</option>';
        binderAgents.forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = a; excelAgentSel.appendChild(o); });
    }

    // Reset binder filters
    const search = document.getElementById('uicPickerSearch');
    if (search) search.value = '';
    const yearSel = document.getElementById('uicPickerYearFilter');
    if (yearSel) yearSel.value = '';

    // Reset Excel state
    _uicExcelWorkbook = null;
    const sheetRow = document.getElementById('uicExcelSheetRow');
    if (sheetRow) sheetRow.style.display = 'none';
    const fname = document.getElementById('uicExcelFileName');
    if (fname) { fname.textContent = ''; fname.style.display = 'none'; }
    const fileInput = document.getElementById('uicExcelFileInput');
    if (fileInput) fileInput.value = '';

    // Populate manual entry dropdowns
    const manualAgentSel = document.getElementById('uicManualAgent');
    if (manualAgentSel) {
        manualAgentSel.innerHTML = '<option value="">— Select Agent —</option>';
        binderAgents.forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = a; manualAgentSel.appendChild(o); });
    }
    const manualLOBSel = document.getElementById('uicManualLOB');
    if (manualLOBSel) {
        manualLOBSel.innerHTML = '<option value="">— Select LOB —</option>';
        ALL_LOBS.forEach(l => { const o = document.createElement('option'); o.value = l; o.textContent = l; manualLOBSel.appendChild(o); });
    }
    // Carrier select — delegated to refreshAllCarrierDropdowns() for consistency
    refreshAllCarrierDropdowns();

    // Reset manual form
    ['uicManualAgentName','uicManualCSRName','uicManualDealerLocation',
     'uicManualClientName','uicManualDownPmt','uicManualAgencyFee','uicManualBasePrem','uicManualWrittenPrem','uicManualPolicyNum','uicManualRate','uicManualCommission']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.value = ''; if (el.dataset) el.dataset.manualOverride = ''; }
        });
    const manualStatus   = document.getElementById('uicManualStatus');
    if (manualStatus) manualStatus.value = 'Active';
    const manualTxn      = document.getElementById('uicManualTransaction');
    if (manualTxn) manualTxn.value = 'New';
    const manualPmtType  = document.getElementById('uicManualPaymentType');
    if (manualPmtType) manualPmtType.value = '';
    const manualCommType = document.getElementById('uicManualCommType');
    if (manualCommType) manualCommType.value = '';
    const manualTerm     = document.getElementById('uicManualTerm');
    if (manualTerm) manualTerm.value = '';
    const rateNote = document.getElementById('uicManualRateNote');
    if (rateNote) rateNote.textContent = '';

    // Start on binder tab
    _uicPickerSource = 'binder';
    const selectAll = document.getElementById('uicPickerSelectAll');
    if (selectAll) selectAll.checked = false;

    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);
    uicSetSource('binder');
    refreshIcons();
}

function closeUICEntryPicker() {
    document.getElementById('uicEntryPickerModal')?.classList.remove('active');
}

// ── Manual entry helpers ──────────────────────────────────────

// Auto-update Written Premium = Base Premium + Agency Fee
function uicUpdateWrittenPrem() {
    const base = parseFloat(document.getElementById('uicManualBasePrem')?.value) || 0;
    const fee  = parseFloat(document.getElementById('uicManualAgencyFee')?.value) || 0;
    const wp   = document.getElementById('uicManualWrittenPrem');
    if (wp) wp.value = (base + fee > 0) ? (base + fee).toFixed(2) : '';
}

// Auto-convert decimal rate (e.g. 0.10 entered from spreadsheet) → percentage (10)
function uicNormalizeRate() {
    const field = document.getElementById('uicManualRate');
    if (!field) return;
    const v = parseFloat(field.value);
    if (!isNaN(v) && v > 0 && v < 1) {
        // User typed a decimal like 0.10 — convert to percentage
        field.value = parseFloat((v * 100).toFixed(4));
        field.dataset.manualOverride = '1';
        uicManualCalcFromRate();
    }
}

function uicAutoCalcManualCommission() {
    const carrier     = document.getElementById('uicManualCarrier')?.value    || '';
    const lob         = document.getElementById('uicManualLOB')?.value        || '';
    const commType    = document.getElementById('uicManualCommType')?.value   || '';  // Monthly Paid / Gross Paid
    const transaction = document.getElementById('uicManualTransaction')?.value || 'New';
    const basePrem    = parseFloat(document.getElementById('uicManualBasePrem')?.value) || 0;

    const rateNote    = document.getElementById('uicManualRateNote');
    const rateField   = document.getElementById('uicManualRate');
    const commField   = document.getElementById('uicManualCommission');

    if (!carrier || !lob || !commType || basePrem <= 0) {
        if (rateNote) rateNote.textContent = '';
        return;
    }

    const isRenewal = transaction === 'Renewal' || transaction === 'Rewrite';
    // Use Commission Type (Monthly Paid / Gross Paid) for carrier rule lookup
    const rate = getCommissionRate(carrier, lob, commType, isRenewal ? 'Renewal' : 'New');

    if (rate > 0) {
        if (rateField && !rateField.dataset.manualOverride) {
            rateField.value = rate;
        }
        const usedRate = parseFloat(rateField?.value) || rate;
        // Direct carrier commission: Base Premium × Rate% (no agency split factor here)
        const commission = parseFloat((basePrem * (usedRate / 100)).toFixed(2));
        if (commField) commField.value = commission.toFixed(2);
        if (rateNote) rateNote.textContent = `— auto (${rate}%)`;
    } else {
        if (rateNote) rateNote.textContent = '— no rule found';
    }
}

function uicManualCalcFromRate() {
    const rateField = document.getElementById('uicManualRate');
    const commField = document.getElementById('uicManualCommission');
    if (!rateField || !commField) return;
    // Mark as manually overridden so auto-calc won't overwrite it
    rateField.dataset.manualOverride = rateField.value ? '1' : '';
    const rate     = parseFloat(rateField.value) || 0;
    const basePrem = parseFloat(document.getElementById('uicManualBasePrem')?.value) || 0;
    if (rate > 0 && basePrem > 0) {
        // Direct calculation: Base × Rate% (carrier statement formula)
        commField.value = parseFloat((basePrem * (rate / 100)).toFixed(2));
    }
}

function uicSaveManualEntry() {
    const agent          = document.getElementById('uicManualAgent')?.value           || '';
    const agentName      = document.getElementById('uicManualAgentName')?.value.trim()  || '';
    const csrName        = document.getElementById('uicManualCSRName')?.value.trim()    || '';
    const dealerLocation = document.getElementById('uicManualDealerLocation')?.value.trim() || '';
    const clientName     = document.getElementById('uicManualClientName')?.value.trim() || '';
    const carrier        = document.getElementById('uicManualCarrier')?.value           || '';
    const lob            = document.getElementById('uicManualLOB')?.value               || '';
    const commType       = document.getElementById('uicManualCommType')?.value          || '';  // Monthly Paid / Gross Paid
    const paymentType    = document.getElementById('uicManualPaymentType')?.value       || '';  // EFT / Recurring / Direct
    const commission  = parseFloat(document.getElementById('uicManualCommission')?.value);
    const rate        = parseFloat(document.getElementById('uicManualRate')?.value)       || 0;
    const basePrem    = parseFloat(document.getElementById('uicManualBasePrem')?.value)   || 0;
    const agencyFee   = parseFloat(document.getElementById('uicManualAgencyFee')?.value)  || 0;
    const writtenPrem = parseFloat(document.getElementById('uicManualWrittenPrem')?.value)|| 0;
    const downPmt     = parseFloat(document.getElementById('uicManualDownPmt')?.value)    || 0;
    const term        = document.getElementById('uicManualTerm')?.value         || '';
    const policyNum   = document.getElementById('uicManualPolicyNum')?.value.trim() || '';
    const status      = document.getElementById('uicManualStatus')?.value       || '';
    const transaction = document.getElementById('uicManualTransaction')?.value  || '';

    // Validate required fields
    if (!agent)      { alert('Please select an Agent.');           return; }
    if (!clientName) { alert('Please enter a Client Name.');       return; }
    if (!carrier)    { alert('Please select a Carrier.');          return; }
    if (!lob)        { alert('Please select a Line of Business.'); return; }
    if (!commType)   { alert('Please select a Commission Type (Monthly Paid or Gross Paid).'); return; }
    if (isNaN(commission)) { alert('Please enter a Commission amount.'); return; }

    const month       = getMonthYear();
    const carrierType = commType === 'Monthly Paid' ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers';

    let commData = JSON.parse(localStorage.getItem('commissionData')) || {};
    if (!commData[agent])                         commData[agent] = { monthlyPaidCommissionCarriers: {}, grossPaidCarriers: {} };
    if (!commData[agent][carrierType])            commData[agent][carrierType] = {};
    if (!commData[agent][carrierType][carrier])   commData[agent][carrierType][carrier] = {};

    const existing = commData[agent][carrierType][carrier][month];
    if (existing) {
        existing.amount  = parseFloat((existing.amount  + commission).toFixed(2));
        existing.premium = parseFloat((existing.premium + basePrem).toFixed(2));
        if (lob && existing.lob !== lob && !existing.lob.includes(lob)) existing.lob += ', ' + lob;
    } else {
        commData[agent][carrierType][carrier][month] = {
            amount: commission, lob, rate, premium: basePrem,
            agencyFee, writtenPrem, downPmt, term, policyNum,
            status, transaction, paymentType, clientName,
            agentName, csrName, dealerLocation
        };
    }

    localStorage.setItem('commissionData', JSON.stringify(commData));
    commissionData = commData;

    closeUICEntryPicker();
    loadUniversalInsCommissions();
    alert(`✅ Commission entry saved for ${clientName} — ${carrier} — $${commission.toFixed(2)}`);
}

// ── Excel upload path ─────────────────────────────────────────
function uicHandleExcelDrop(event) {
    event.preventDefault();
    const dz = document.getElementById('uicExcelDropZone');
    if (dz) dz.style.borderColor = 'var(--gray-200)';
    const file = event.dataTransfer?.files[0];
    if (file) _uicReadExcelFile(file);
}

function uicHandleExcelFile(event) {
    const file = event.target.files[0];
    if (file) _uicReadExcelFile(file);
    event.target.value = '';
}

function _uicReadExcelFile(file) {
    if (!window.XLSX) { alert('Excel library not loaded. Please refresh and try again.'); return; }
    const fname = document.getElementById('uicExcelFileName');
    if (fname) { fname.textContent = '📄 ' + file.name; fname.style.display = 'block'; }

    const reader = new FileReader();
    reader.onload = (e) => {
        _uicExcelWorkbook = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });

        // Populate sheet selector
        const sheetSel = document.getElementById('uicExcelSheetSelect');
        if (sheetSel) {
            sheetSel.innerHTML = _uicExcelWorkbook.SheetNames.map(n => `<option value="${n}">${n}</option>`).join('');
        }

        const sheetRow = document.getElementById('uicExcelSheetRow');
        if (sheetRow) sheetRow.style.display = 'flex';

        // Auto-load first sheet
        uicLoadExcelSheet();
    };
    reader.readAsArrayBuffer(file);
}

function uicLoadExcelSheet() {
    if (!_uicExcelWorkbook) return;

    const sheetName = document.getElementById('uicExcelSheetSelect')?.value;
    const agent     = document.getElementById('uicExcelAgentAssign')?.value || '';

    if (!sheetName) return;

    const ws   = _uicExcelWorkbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
    const parsed = csParseSheetRows(rows);

    // Normalise Excel rate: stored as decimal (0.10) → convert to % (10)
    // If already > 1 it's already a percentage — leave it.
    const toPercent = r => r > 0 && r <= 1 ? parseFloat((r * 100).toFixed(4)) : r;

    // Map parsed entries → picker entry shape
    _uicPickerEntries = parsed.entries.map(entry => ({
        customerName:       entry.clientName   || '',
        status:             entry.status       || '',
        policyType:         entry.transaction  || 'New',
        lineOfBusiness:     entry.lob          || '',
        company:            entry.carrier      || '',
        down:               entry.downPayment  || 0,
        paymentType:        entry.paymentType  || '',
        basePremium:        entry.basePremium  || 0,
        totalPremium:       entry.writtenPremium || 0,
        term:               entry.term         || '',
        policyNumber:       entry.policyNumber || '',
        agent:              agent,
        entryDate:          '',
        _sourceRate:        toPercent(entry.rate),
        _sourceCommission:  entry.commission,
        _fromExcel:         true
    }));

    const countEl = document.getElementById('uicExcelEntryCount');
    if (countEl) countEl.textContent = `${_uicPickerEntries.length} entr${_uicPickerEntries.length !== 1 ? 'ies' : 'y'} loaded`;

    const selectAll = document.getElementById('uicPickerSelectAll');
    if (selectAll) selectAll.checked = false;
    _renderUICPickerTable();
}

function filterUICEntryList() {
    const search    = (document.getElementById('uicPickerSearch')?.value || '').toLowerCase();
    const agentF    = document.getElementById('uicPickerAgentFilter')?.value || '';
    const yearF     = document.getElementById('uicPickerYearFilter')?.value  || '';

    const all = JSON.parse(localStorage.getItem('binderData')) || [];

    _uicPickerEntries = all.filter(e => {
        if (agentF && e.agent !== agentF) return false;
        if (yearF  && e.entryDate && !e.entryDate.startsWith(yearF)) return false;
        if (search) {
            const haystack = [e.customerName, e.company, e.policyNumber, e.lineOfBusiness, e.agent].join(' ').toLowerCase();
            if (!haystack.includes(search)) return false;
        }
        return true;
    });

    // Reset select-all checkbox
    const selectAll = document.getElementById('uicPickerSelectAll');
    if (selectAll) selectAll.checked = false;

    _renderUICPickerTable();
}

function _renderUICPickerTable() {
    const tbody = document.getElementById('uicPickerTableBody');
    if (!tbody) return;

    if (!_uicPickerEntries.length) {
        tbody.innerHTML = '<tr><td colspan="15" style="text-align:center;padding:32px;color:var(--gray-400);">No entries match your search.</td></tr>';
        document.getElementById('uicPickerSelCount').textContent = '0 entries selected';
        return;
    }

    // Transaction label: match April 26 tab values
    const txnLabel = pt => {
        if (!pt) return '-';
        const p = pt.toLowerCase();
        if (p.includes('renew')) return 'Renewal';
        if (p.includes('rewrite')) return 'Rewrite';
        if (p.includes('end'))   return 'End';
        if (p.includes('canc'))  return 'Canc';
        return 'New';
    };

    // Status label: Active / Renewed / —
    const statusLabel = pt => {
        if (!pt) return '-';
        const p = pt.toLowerCase();
        if (p.includes('renew')) return 'Renewed';
        if (p.includes('end') || p.includes('canc')) return '-';
        return 'Active';
    };

    tbody.innerHTML = _uicPickerEntries.map((e, idx) => {
        const basePrem    = parseFloat(e.basePremium)   || 0;
        const writtenPrem = parseFloat(e.totalPremium)  || basePrem;
        const downPmt     = parseFloat(e.down)          || 0;

        // For Excel entries use the sheet's own rate/commission; for binder entries calculate
        const rate       = e._fromExcel ? (e._sourceRate || 0)       : getCommissionRate(e.company, e.lineOfBusiness, e.paymentType || 'Monthly Paid', e.policyType || 'New');
        const commission = e._fromExcel ? (e._sourceCommission != null ? e._sourceCommission : null) : (rate > 0 ? calculateCommission(basePrem, rate) : null);

        const commCell = commission != null
            ? `<span style="color:#059669;font-weight:700;">$${parseFloat(commission).toFixed(2)}</span>` + (e._fromExcel ? '<span style="font-size:10px;color:var(--gray-400);display:block;">from Excel</span>' : '')
            : `<span style="color:var(--gray-400);">—</span>`;
        const rateCell = rate > 0
            ? `${rate}%`
            : `<span style="color:var(--gray-400);">—</span>`;

        const fmt = n => n > 0 ? '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
        const bg  = idx % 2 === 0 ? '' : 'background:#f9fafb;';

        const editedBadge = (e._editCommission != null || e._editRate != null)
            ? `<span style="font-size:9px;background:#fef3c7;color:#92400e;border-radius:3px;padding:1px 4px;display:block;margin-top:2px;">edited</span>` : '';

        return `<tr data-row-idx="${idx}" style="${bg}border-bottom:1px solid var(--gray-100);">
            <td style="padding:7px 10px;text-align:center;">
                <input type="checkbox" class="uic-pick-cb" data-idx="${idx}"
                    onchange="_uicUpdateSelCount()"
                    style="width:15px;height:15px;accent-color:var(--primary);cursor:pointer;">
            </td>
            <td style="padding:7px 10px;font-weight:500;max-width:160px;overflow:hidden;text-overflow:ellipsis;">${e.customerName || '-'}</td>
            <td style="padding:7px 10px;color:var(--gray-500);">${statusLabel(e.policyType)}</td>
            <td style="padding:7px 10px;">${txnLabel(e.policyType)}</td>
            <td style="padding:7px 10px;color:var(--gray-500);">${e.lineOfBusiness || '-'}</td>
            <td style="padding:7px 10px;">${e.company || '-'}</td>
            <td style="padding:7px 10px;text-align:right;">${downPmt > 0 ? fmt(downPmt) : '—'}</td>
            <td style="padding:7px 10px;">${e.paymentType || '-'}</td>
            <td style="padding:7px 10px;text-align:right;">${fmt(basePrem)}</td>
            <td style="padding:7px 10px;text-align:right;">${fmt(writtenPrem)}</td>
            <td style="padding:7px 10px;text-align:center;">${e.term || '—'}</td>
            <td style="padding:7px 10px;color:var(--gray-500);">${e.policyNumber || '-'}</td>
            <td style="padding:7px 10px;text-align:center;">${rateCell}${editedBadge}</td>
            <td style="padding:7px 10px;text-align:right;">${commCell}${editedBadge}</td>
            <td style="padding:7px 10px;text-align:center;">
                <button onclick="uicOpenRowEdit(${idx})"
                    style="padding:3px 8px;background:linear-gradient(to right,#1539a8,#2563eb);color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:11px;font-weight:600;display:inline-flex;align-items:center;gap:3px;"
                    title="Edit this entry">✏️ Edit</button>
            </td>
        </tr>`;
    }).join('');

    document.getElementById('uicPickerSelCount').textContent = '0 entries selected';
}

function _uicUpdateSelCount() {
    const count = document.querySelectorAll('.uic-pick-cb:checked').length;
    document.getElementById('uicPickerSelCount').textContent =
        count === 0 ? '0 entries selected' : `${count} entr${count === 1 ? 'y' : 'ies'} selected`;
}

function uicOpenRowEdit(idx) {
    const e = _uicPickerEntries[idx];
    if (!e) return;

    // Preserve checkbox checked state
    const wasChecked = document.querySelector(`.uic-pick-cb[data-idx="${idx}"]`)?.checked || false;

    const targetRow = document.querySelector(`#uicPickerTableBody tr[data-row-idx="${idx}"]`);
    if (!targetRow) return;

    const s = 'font-size:11px;padding:3px 5px;border:1px solid #d1d5db;border-radius:3px;box-sizing:border-box;';
    const txnOpts  = ['New','Renewal','Rewrite','End','Canc']
        .map(v => `<option value="${v}" ${e.policyType===v?'selected':''}>${v}</option>`).join('');
    const pmtOpts  = ['Monthly Paid','Gross Paid','EFT','Direct Billing','ACH to Agency','CC-Company']
        .map(v => `<option value="${v}" ${e.paymentType===v?'selected':''}>${v}</option>`).join('');
    const termOpts = ['6','12']
        .map(v => `<option value="${v}" ${String(e.term)===v?'selected':''}>${v}</option>`).join('');

    targetRow.style.background = '#fffbeb';
    targetRow.innerHTML = `
        <td style="padding:5px 8px;text-align:center;">
            <input type="checkbox" class="uic-pick-cb" data-idx="${idx}" onchange="_uicUpdateSelCount()"
                ${wasChecked ? 'checked' : ''} style="width:15px;height:15px;accent-color:var(--primary);cursor:pointer;">
        </td>
        <td style="padding:5px 6px;font-weight:500;font-size:11px;max-width:140px;overflow:hidden;text-overflow:ellipsis;">${e.customerName || '-'}</td>
        <td style="padding:3px 4px;">
            <select id="uicEdit_status_${idx}" style="${s}width:76px;">
                <option value="Active"   ${(e.status||'Active')==='Active'?'selected':''}>Active</option>
                <option value="Renewed"  ${e.status==='Renewed'?'selected':''}>Renewed</option>
                <option value="-"        ${e.status==='-'?'selected':''}>-</option>
            </select>
        </td>
        <td style="padding:3px 4px;"><select id="uicEdit_txn_${idx}" style="${s}width:82px;">${txnOpts}</select></td>
        <td style="padding:3px 4px;"><input id="uicEdit_lob_${idx}" type="text" value="${(e.lineOfBusiness||'').replace(/"/g,'&quot;')}" style="${s}width:108px;"></td>
        <td style="padding:3px 4px;"><input id="uicEdit_carrier_${idx}" type="text" value="${(e.company||'').replace(/"/g,'&quot;')}" style="${s}width:108px;"></td>
        <td style="padding:3px 4px;text-align:right;"><input id="uicEdit_down_${idx}" type="number" step="0.01" value="${parseFloat(e.down)||0}" style="${s}width:68px;text-align:right;"></td>
        <td style="padding:3px 4px;"><select id="uicEdit_pmt_${idx}" style="${s}width:102px;">${pmtOpts}</select></td>
        <td style="padding:3px 4px;text-align:right;"><input id="uicEdit_base_${idx}" type="number" step="0.01" value="${parseFloat(e.basePremium)||0}" style="${s}width:74px;text-align:right;"></td>
        <td style="padding:3px 4px;text-align:right;"><input id="uicEdit_written_${idx}" type="number" step="0.01" value="${parseFloat(e.totalPremium||e.basePremium)||0}" style="${s}width:74px;text-align:right;"></td>
        <td style="padding:3px 4px;text-align:center;"><select id="uicEdit_term_${idx}" style="${s}width:48px;">${termOpts}</select></td>
        <td style="padding:3px 4px;"><input id="uicEdit_policy_${idx}" type="text" value="${(e.policyNumber||'').replace(/"/g,'&quot;')}" style="${s}width:96px;"></td>
        <td style="padding:3px 4px;text-align:center;">
            <input id="uicEdit_rate_${idx}" type="number" step="0.01" value="${e._editRate != null ? e._editRate : ''}" placeholder="%" style="${s}width:52px;text-align:center;">
        </td>
        <td style="padding:3px 4px;text-align:right;">
            <input id="uicEdit_comm_${idx}" type="number" step="0.01" value="${e._editCommission != null ? e._editCommission : ''}" placeholder="$" style="${s}width:72px;background:#f0fdf4;font-weight:600;text-align:right;">
        </td>
        <td style="padding:3px 6px;text-align:center;">
            <div style="display:flex;gap:3px;justify-content:center;">
                <button onclick="uicSaveRowEdit(${idx})"
                    style="padding:3px 8px;background:linear-gradient(to right,#047857,#10b981);color:#fff;border:none;border-radius:3px;cursor:pointer;font-size:11px;font-weight:700;"
                    title="Save changes">✓</button>
                <button onclick="_renderUICPickerTable()"
                    style="padding:3px 8px;background:linear-gradient(to right,#475569,#94a3b8);color:#fff;border:none;border-radius:3px;cursor:pointer;font-size:11px;"
                    title="Cancel">✗</button>
            </div>
        </td>`;
}

function uicSaveRowEdit(idx) {
    const e = _uicPickerEntries[idx];
    if (!e) return;
    const g = id => document.getElementById(id);

    e.status         = g(`uicEdit_status_${idx}`)?.value        || e.status;
    e.policyType     = g(`uicEdit_txn_${idx}`)?.value           || e.policyType;
    e.lineOfBusiness = (g(`uicEdit_lob_${idx}`)?.value || '').trim()     || e.lineOfBusiness;
    e.company        = (g(`uicEdit_carrier_${idx}`)?.value || '').trim() || e.company;
    e.down           = parseFloat(g(`uicEdit_down_${idx}`)?.value)  || 0;
    e.paymentType    = g(`uicEdit_pmt_${idx}`)?.value           || e.paymentType;
    e.basePremium    = parseFloat(g(`uicEdit_base_${idx}`)?.value)   || e.basePremium;
    e.totalPremium   = parseFloat(g(`uicEdit_written_${idx}`)?.value)|| e.totalPremium;
    e.term           = g(`uicEdit_term_${idx}`)?.value          || e.term;
    e.policyNumber   = (g(`uicEdit_policy_${idx}`)?.value || '').trim();

    const rv = parseFloat(g(`uicEdit_rate_${idx}`)?.value);
    const cv = parseFloat(g(`uicEdit_comm_${idx}`)?.value);
    if (!isNaN(rv) && rv > 0) e._editRate = rv; else delete e._editRate;
    if (!isNaN(cv) && cv > 0) e._editCommission = cv; else delete e._editCommission;

    _renderUICPickerTable();
}

function toggleUICSelectAll(checked) {
    document.querySelectorAll('.uic-pick-cb').forEach(cb => { cb.checked = checked; });
    _uicUpdateSelCount();
}

function addSelectedUICEntries() {
    const checked = [...document.querySelectorAll('.uic-pick-cb:checked')];
    if (!checked.length) { alert('Please select at least one entry.'); return; }

    // If Excel source and no agent assigned, warn
    if (_uicPickerSource === 'excel') {
        const agentAssign = document.getElementById('uicExcelAgentAssign')?.value || '';
        if (!agentAssign) { alert('Please select an agent to assign these commissions to before adding.'); return; }
    }

    let commData = JSON.parse(localStorage.getItem('commissionData')) || {};
    let added = 0, skipped = 0;

    checked.forEach(cb => {
        const idx  = parseInt(cb.dataset.idx, 10);
        const e    = _uicPickerEntries[idx];
        if (!e) return;

        const premium     = parseFloat(e.basePremium) || 0;
        const carrier     = e.company;
        const lob         = e.lineOfBusiness;
        const paymentType = e.paymentType || 'Monthly Paid';
        const policyType  = e.policyType  || 'New';
        const agent       = e.agent || (document.getElementById('uicExcelAgentAssign')?.value || '');
        const month       = e.entryDate
            ? new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' })
            : getMonthYear();

        if (!agent || !carrier) { skipped++; return; }

        // Commission & rate: manual edit > Excel values > carrier rules
        let commission, rate;
        if (e._editCommission != null && e._editCommission > 0) {
            commission = e._editCommission;
            rate       = e._editRate || 0;
        } else if (e._fromExcel && e._sourceCommission != null) {
            commission = parseFloat(e._sourceCommission);
            rate       = e._sourceRate || 0;
        } else {
            rate = getCommissionRate(carrier, lob, paymentType, policyType);
            if (rate <= 0 || premium <= 0) { skipped++; return; }
            commission = calculateCommission(premium, rate);
        }

        if (isNaN(commission) || commission <= 0) { skipped++; return; }

        const carrierType = paymentType === 'Monthly Paid' ? 'monthlyPaidCommissionCarriers' : 'grossPaidCarriers';

        if (!commData[agent])                         commData[agent] = { monthlyPaidCommissionCarriers: {}, grossPaidCarriers: {} };
        if (!commData[agent][carrierType])            commData[agent][carrierType] = {};
        if (!commData[agent][carrierType][carrier])   commData[agent][carrierType][carrier] = {};

        const existing = commData[agent][carrierType][carrier][month];
        if (existing) {
            existing.amount  = parseFloat((existing.amount  + commission).toFixed(2));
            existing.premium = parseFloat((existing.premium + (premium || 0)).toFixed(2));
            if (lob && existing.lob !== lob && !existing.lob.includes(lob))
                existing.lob = existing.lob + ', ' + lob;
        } else {
            commData[agent][carrierType][carrier][month] = {
                amount:  parseFloat(commission.toFixed(2)),
                lob:     lob || '',
                rate:    rate,
                premium: premium || 0
            };
        }
        added++;
    });

    localStorage.setItem('commissionData', JSON.stringify(commData));
    commissionData = commData;

    closeUICEntryPicker();
    loadUniversalInsCommissions();

    const msg = added > 0
        ? `✅ Added ${added} entr${added === 1 ? 'y' : 'ies'} to commissions.` + (skipped > 0 ? ` (${skipped} skipped)` : '')
        : `⚠️ No entries added — check that entries have a carrier and commission value.`;
    alert(msg);
}

// Agent Commission Functions
// ── My Commissions: the month dashboard for one agent ─────────
// Agents see only themselves; administrators pick any agent. Same
// dashboard as Commission Statements (calculated statements + the
// statement summary / disbursements ledger), read-only here.
let _myComm = { agent: null, year: null, month: null, prevAgent: undefined };

function showAgentCommissions() {
    document.getElementById('agentCommissionModal').classList.add('active');
    if (typeof initializeCommissionStatements === 'function') initializeCommissionStatements();
    const admin = typeof isAgentAdmin === 'function' && isAgentAdmin();
    _myComm.prevAgent = csViewAgent;
    if (!_myComm.agent || !admin) _myComm.agent = admin ? (getAllAgents()[0] || currentUser) : currentUser;
    _myComm.month = null;
    renderMyCommissions();
}

function closeAgentCommissions() {
    document.getElementById('agentCommissionModal').classList.remove('active');
    if (_myComm.prevAgent !== undefined) csViewAgent = _myComm.prevAgent;
    window._csDashReadOnly = false;
}

function _myCommMonths(agent) {
    const out = {};
    const { list } = _csAgentsAcrossMonths();
    const a = list.find(x => x.agent === agent);
    if (a) Object.keys(a.months).forEach(m => { out[m] = { total: a.months[m].total, count: a.months[m].count }; });
    const led = (function () { try { return JSON.parse(localStorage.getItem('agentLedger')) || {}; } catch (e) { return {}; } })();
    Object.keys(led).forEach(k => {
        const i = k.indexOf('|'); if (i < 0 || k.slice(0, i) !== agent) return;
        const m = k.slice(i + 1), sm = led[k] && led[k].summary;
        if (!out[m]) out[m] = { total: sm ? Number(sm.netToAgent) || 0 : 0, count: 0, net: true };
    });
    // Flat-fee agent: months on the flat rule show the flat statement total.
    if (SPECIAL_COMMISSION_RULES[agent]) {
        CS_MONTH_NAMES.forEach(mn => {
            const years = new Set(Object.keys(out).map(_csYearOf).filter(Boolean)); years.add(new Date().getFullYear());
            years.forEach(y => {
                const label = mn + ' ' + y;
                if (!_specialRuleApplies(agent, label)) return;
                const r = _specialCommissionRows(agent, label);
                if (r.total) out[label] = { total: r.total, count: r.rows.filter(x => !x.monthly).reduce((t, x) => t + x.count, 0) };
                else delete out[label];
            });
        });
    }
    return out;
}

function renderMyCommissions() {
    const box = document.getElementById('myCommView');
    if (!box) return;
    const admin = typeof isAgentAdmin === 'function' && isAgentAdmin();
    const agent = _myComm.agent;
    const months = _myCommMonths(agent);
    const years = [...new Set(Object.keys(months).map(_csYearOf).filter(Boolean))].sort((a, b) => b - a);
    if (!years.length) years.push(new Date().getFullYear());
    if (!_myComm.year || !years.includes(_myComm.year)) _myComm.year = years[0];
    const esc = _claudeEsc;
    const agentSel = admin
        ? `<select onchange="_myComm.agent=this.value;_myComm.month=null;renderMyCommissions()" style="padding:8px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;font-weight:700;color:#0d1f3c;">
            ${getAllAgents().map(n => `<option value="${esc(n)}" ${n === agent ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
        : `<strong style="font-size:16px;color:#0d1f3c;">${esc(agent || '')}</strong>`;
    const tiles = CS_MONTH_NAMES.map(mn => {
        const label = mn + ' ' + _myComm.year, d = months[label], on = label === _myComm.month;
        return `<div onclick="_myComm.month='${label}';renderMyCommissions()" style="padding:14px 10px;border-radius:12px;cursor:pointer;text-align:center;
                border:2px ${d || on ? 'solid' : 'dashed'} ${on ? '#1d4ed8' : '#e2e8f0'};background:${on ? 'linear-gradient(135deg,#0d1f3c,#1d4ed8)' : '#fff'};
                color:${on ? '#fff' : (d ? '#0d1f3c' : '#94a3b8')};font-weight:700;font-size:13.5px;">📅 ${mn}
            ${d ? `<span style="display:block;margin-top:4px;font-size:12px;font-weight:700;color:${on ? '#a7f3d0' : (d.total >= 0 ? '#059669' : '#dc2626')};">${_csMoney(Math.abs(d.total))}${d.total < 0 ? ' cr' : ''}</span>
                   <span style="display:block;font-size:10.5px;color:${on ? 'rgba(255,255,255,.75)' : '#94a3b8'};">${d.net ? 'net from statement' : d.count + ' transactions'}</span>`
                : `<span style="display:block;margin-top:4px;font-size:11px;font-weight:600;">no statement</span>`}</div>`;
    }).join('');
    box.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            ${agentSel}
            <span style="margin-left:auto;display:flex;gap:6px;">${years.map(y => `<button class="btn-sm ${y === _myComm.year ? 'btn-primary' : 'btn-secondary'}" onclick="_myComm.year=${y};_myComm.month=null;renderMyCommissions()">${y}</button>`).join('')}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">${tiles}</div>
        ${_myComm.month ? '<div id="myCommDash"></div>' : '<p style="text-align:center;color:#94a3b8;margin-top:24px;font-size:13px;">Pick a month to see its dashboard.</p>'}`;
    if (_myComm.month) {
        csViewAgent = agent;
        window._csDashReadOnly = true;
        csRenderAgentDash(_myComm.month, 'myCommDash');
        if (!admin) box.querySelectorAll('#myCommDash button').forEach(b => { if (/disbursement|🗑|Delete/i.test(b.textContent + b.title)) b.remove(); });
    }
}

function getAgentCommissionShares(agentName) {
    const entries = allData.filter(d => d.agent === agentName && d.agentCommissionShare > 0);
    const byMonth = {};
    entries.forEach(e => {
        const month = new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
        if (!byMonth[month]) byMonth[month] = { total: 0, agencyFeeTotal: 0, agencyCommissionTotal: 0, combinedTotal: 0, count: 0 };
        byMonth[month].total += e.agentCommissionShare;
        byMonth[month].agencyFeeTotal += e.agencyFee || 0;
        byMonth[month].agencyCommissionTotal += e.agencyCommission || 0;
        byMonth[month].combinedTotal += (e.agencyFee || 0) + (e.agencyCommission || 0);
        byMonth[month].count++;
    });
    return byMonth;
}

// ── Commission Detail Sort State ──
let _commDetailSortField = 'date';
let _commDetailSortDir   = 'desc';

// "My Commissions" defaults to the current calendar month and new business
// only, but the Month / Transaction Type / Agent (admins) filters can change
// that. The selected values are read here so the screen view, CSV export and
// PDF export all stay in sync through this one function.
function _currentMonthYearET() {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: _ET, month: 'long', year: 'numeric' }).formatToParts(new Date());
    return { month: p.find(x => x.type === 'month').value, year: p.find(x => x.type === 'year').value };
}

// Who can view another agent's statement (full admins + agent-admins).
function _canViewOtherAgentComm() {
    return currentRole === 'admin' || (typeof isAgentAdmin === 'function' && isAgentAdmin());
}
// The agent whose statement is being viewed (self by default; admins may pick another).
function _viewedCommAgent() {
    const sel = document.getElementById('commFilterAgent');
    if (sel && sel.value && _canViewOtherAgentComm()) return sel.value;
    return currentUser;
}
// Selected month label, e.g. "September 2026" (defaults to current month).
function _selectedCommMonthLabel() {
    const sel = document.getElementById('commFilterMonth');
    if (sel && sel.value) return sel.value;
    const { month, year } = _currentMonthYearET();
    return `${month} ${year}`;
}
// Selected transaction type. '' = all; 'New' = any New Business; else exact match.
function _selectedCommType() {
    const sel = document.getElementById('commFilterType');
    return sel ? sel.value : 'New';
}
function _commTypeMatches(policyType) {
    const type = _selectedCommType();
    const pt = (policyType || '').trim();
    if (!type) return true;
    if (type === 'New') return /^new/i.test(pt);
    return pt.toLowerCase() === type.toLowerCase();
}
function _commTypeLabel() {
    const type = _selectedCommType();
    if (!type) return 'All Transaction Types';
    if (type === 'New') return 'New Business Only';
    return type;
}

function _getAgentPolicyEntries(agent) {
    const monthLabel = _selectedCommMonthLabel();
    return allData.filter(d =>
        d.agent === agent &&
        _commTypeMatches(d.policyType) &&
        _entryMonth(d) === monthLabel
    );
}

const _MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function _entryMonth(e) {
    // Fast path for YYYY-MM-DD (every entry the app writes): same "October 2026"
    // text as toLocaleDateString, without its cost on 5,000+ entries per render.
    const d = e && e.entryDate;
    const m = typeof d === 'string' && /^(\d{4})-(\d{2})/.exec(d);
    if (m) { const i = +m[2] - 1; if (i >= 0 && i < 12) return _MONTH_NAMES[i] + ' ' + m[1]; }
    try {
        return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { year:'numeric', month:'long' });
    } catch(_) { return ''; }
}

function loadAgentCommissionData() {
    // ── Agent filter (admins can view another agent's statement) ──
    const agentWrap = document.getElementById('commFilterAgentWrap');
    const agentSel  = document.getElementById('commFilterAgent');
    if (agentWrap && agentSel) {
        if (_canViewOtherAgentComm()) {
            agentWrap.style.display = 'flex';
            const roster = (typeof getAllAgents === 'function') ? getAllAgents() : [];
            const prevA = agentSel.value || currentUser;
            agentSel.innerHTML = roster.map(a =>
                `<option value="${a}"${a === prevA ? ' selected' : ''}>${a === currentUser ? a + ' (you)' : a}</option>`).join('');
            if (![...agentSel.options].some(o => o.value === prevA) && currentUser) agentSel.value = currentUser;
        } else {
            agentWrap.style.display = 'none';
        }
    }

    const agent = _viewedCommAgent();

    // ── Month filter — options come from this agent's entries (all types) ──
    const monthSel = document.getElementById('commFilterMonth');
    if (monthSel) {
        const { month: cM, year: cY } = _currentMonthYearET();
        const currentLabel = `${cM} ${cY}`;
        const monthsSet = new Set([currentLabel]);
        allData.forEach(d => { if (d.agent === agent) { const m = _entryMonth(d); if (m) monthsSet.add(m); } });
        // Sort by actual date, newest first.
        const _mval = (label) => { const [n, y] = label.split(' '); const d = new Date(`${n} 1, ${y}`); return isNaN(d) ? 0 : d.getTime(); };
        const months = [...monthsSet].sort((a, b) => _mval(b) - _mval(a));
        const prevM = monthSel.value && months.includes(monthSel.value) ? monthSel.value : currentLabel;
        monthSel.innerHTML = months.map(m => `<option value="${m}"${m === prevM ? ' selected' : ''}>${m}</option>`).join('');
    }

    const entries = _getAgentPolicyEntries(agent);
    const commissions = loadCommissionData();
    const agentData = commissions[agent] || { monthlyPaidCommissionCarriers:{}, grossPaidCarriers:{} };
    const monthlyPaidCarriers = agentData.monthlyPaidCommissionCarriers || {};
    const grossPaidCarriers   = agentData.grossPaidCarriers || {};

    // Selected period + type (from the filters above).
    const selMonthLabel = _selectedCommMonthLabel();
    const [fMonth, fYear] = selMonthLabel.split(' ');
    const periodLabel = document.getElementById('commPeriodLabel');
    if (periodLabel) periodLabel.textContent = `📅 ${selMonthLabel} · ${_commTypeLabel()}${agent !== currentUser ? ' · ' + agent : ''}`;

    // ── Populate dynamic filter dropdowns (Carrier / LOB only) ──
    const allCarriers = new Set(), allLOBs = new Set();
    entries.forEach(e => {
        if (e.company) allCarriers.add(e.company);
        if (e.lineOfBusiness) allLOBs.add(e.lineOfBusiness);
    });

    const _populateSelect = (id, items, sorter) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const cur = sel.value;
        const sorted = [...items].sort(sorter || ((a,b) => a.localeCompare(b)));
        const firstOpt = sel.options[0]?.textContent || 'All';
        sel.innerHTML = `<option value="">${firstOpt}</option>` +
            sorted.map(v => `<option value="${v}" ${v === cur ? 'selected' : ''}>${v}</option>`).join('');
    };
    _populateSelect('commFilterCarrier',  allCarriers);
    _populateSelect('commFilterLOB',      allLOBs);

    // ── Read active filters ──
    const fCarrier = document.getElementById('commFilterCarrier')?.value || '';
    const fLOB     = document.getElementById('commFilterLOB')?.value     || '';

    // Still used to scope the Summary tab's carrier-level ledger (commissionData),
    // which is a separate data source without a policyType to filter on.
    const monthMatches = (monthKey) => {
        const [mName, mYear] = monthKey.split(' ');
        return mName === fMonth && mYear === fYear;
    };

    const entryMatches = (e) => {
        if (fCarrier && e.company !== fCarrier) return false;
        if (fLOB && e.lineOfBusiness !== fLOB) return false;
        return true;
    };

    // ── Filtered policy entries (for detail view + stats) ──
    const filtered = entries.filter(entryMatches);

    // ── Stats from actual policy entries ──
    let totalAgencyComm = 0, totalAgentShare = 0, totalPolicies = filtered.length;
    filtered.forEach(e => {
        totalAgencyComm += e.agencyCommission || 0;
        totalAgentShare += e.agentCommissionShare || 0;
    });
    const grandTotal = totalAgencyComm + totalAgentShare;

    const el = (id) => document.getElementById(id);
    el('agentTotalCommissions').textContent = `$${grandTotal.toFixed(2)}`;
    el('agentCommissionCount').textContent  = totalPolicies;
    el('agentAvgCommission').textContent    = `$${(totalPolicies > 0 ? grandTotal / totalPolicies : 0).toFixed(2)}`;
    if (el('agentAgencyCommTotal')) el('agentAgencyCommTotal').textContent = `$${totalAgencyComm.toFixed(2)}`;
    if (el('agentShareTotal'))      el('agentShareTotal').textContent      = `$${totalAgentShare.toFixed(2)}`;

    // ── Summary tab (carrier-level aggregated view) ──
    const filterCarriers = (carriers) => {
        const result = {};
        Object.entries(carriers).forEach(([carrier, months]) => {
            if (fCarrier && carrier !== fCarrier) return;
            const fm = Object.fromEntries(
                Object.entries(months).filter(([month, entry]) => {
                    if (!monthMatches(month)) return false;
                    if (fLOB) {
                        const lob = typeof entry === 'object' ? entry.lob : '';
                        if (!lob.includes(fLOB)) return false;
                    }
                    return true;
                })
            );
            if (Object.keys(fm).length > 0) result[carrier] = fm;
        });
        return result;
    };

    const filteredMonthly = filterCarriers(monthlyPaidCarriers);
    const filteredGross   = filterCarriers(grossPaidCarriers);
    const agentShares     = getAgentCommissionShares(agent);
    const filteredShares  = Object.fromEntries(
        Object.entries(agentShares).filter(([month]) => monthMatches(month))
    );

    const summaryTbody = el('agentCommissionTable');
    const hasCarrierData = Object.keys(filteredMonthly).length > 0 || Object.keys(filteredGross).length > 0;
    const hasShareData   = Object.keys(filteredShares).length > 0;

    // Build per-carrier/month policy count lookup from filtered entries
    const _policyCount = {};
    filtered.forEach(e => {
        const m = _entryMonth(e);
        const key = (e.company||'unknown') + '||' + m;
        _policyCount[key] = (_policyCount[key] || 0) + 1;
    });

    const $m = (v) => v ? `$${parseFloat(v).toFixed(2)}` : '-';

    if (!hasCarrierData && !hasShareData) {
        summaryTbody.innerHTML = '<tr><td colspan="10" class="no-data">No commission data for this month yet</td></tr>';
    } else {
        let html = '';
        let gtPremium = 0, gtFee = 0, gtAgencyComm = 0, gtAgentShare = 0, gtPolicies = 0;

        const renderCarrierRows = (carriers, header, color, commType) => {
            if (Object.keys(carriers).length === 0) return;
            html += `<tr style="background-color:${color};font-weight:bold;"><td colspan="10">${header}</td></tr>`;
            Object.entries(carriers).forEach(([carrier, months]) => {
                Object.entries(months).forEach(([month, entry], idx) => {
                    const amount  = typeof entry === 'object' ? entry.amount  : entry;
                    const lob     = typeof entry === 'object' ? entry.lob     : '-';
                    const rate    = typeof entry === 'object' ? entry.rate    : 0;
                    const premium = typeof entry === 'object' ? entry.premium : 0;
                    const fee     = typeof entry === 'object' ? (entry.fee || 0) : 0;
                    const agentSh = amount;
                    const pCount  = _policyCount[carrier + '||' + month] || '-';
                    if (typeof pCount === 'number') gtPolicies += pCount;
                    gtPremium += premium; gtAgencyComm += amount; gtFee += fee; gtAgentShare += agentSh;
                    html += `<tr>
                        <td>${idx === 0 ? carrier : ''}</td>
                        <td style="font-size:12px;">${lob}</td>
                        <td style="white-space:nowrap;">${month}</td>
                        <td style="text-align:center;">${pCount}</td>
                        <td style="font-family:monospace;font-size:12px;">${$m(premium)}</td>
                        <td style="font-size:12px;color:#059669;font-weight:600;">${rate > 0 ? rate + '%' : '-'}</td>
                        <td style="font-family:monospace;font-size:12px;">${$m(fee)}</td>
                        <td style="font-family:monospace;font-size:12px;font-weight:700;color:#166534;">${$m(amount)}</td>
                        <td style="font-family:monospace;font-size:12px;font-weight:700;color:#1d4ed8;">${$m(agentSh)}</td>
                        <td style="font-size:11px;color:${commType === 'Gross' ? '#7c3aed' : '#1d4ed8'};font-weight:700;">${commType === 'Gross' ? '🔥 Gross' : '📅 Monthly'}</td>
                    </tr>`;
                });
            });
        };
        renderCarrierRows(filteredMonthly, '📅 Monthly Paid Commission Carriers', '#e3f2fd', 'Monthly');
        renderCarrierRows(filteredGross,   '💰 Gross Paid Carriers', '#f3e5f5', 'Gross');
        if (hasShareData) {
            html += `<tr style="background-color:#e8f5e9;font-weight:bold;"><td colspan="10">🤝 Agent Commission (50% of Fee + Commission)</td></tr>`;
            Object.entries(filteredShares).forEach(([month, data]) => {
                gtPolicies += data.count; gtFee += data.agencyFeeTotal; gtAgencyComm += data.agencyCommissionTotal; gtAgentShare += data.total;
                html += `<tr>
                    <td>Agent Share</td>
                    <td>—</td>
                    <td style="white-space:nowrap;">${month}</td>
                    <td style="text-align:center;">${data.count}</td>
                    <td style="font-family:monospace;font-size:12px;">—</td>
                    <td style="font-size:12px;">50%</td>
                    <td style="font-family:monospace;font-size:12px;">${$m(data.agencyFeeTotal)}</td>
                    <td style="font-family:monospace;font-size:12px;font-weight:700;color:#166534;">${$m(data.agencyCommissionTotal)}</td>
                    <td style="font-family:monospace;font-size:12px;font-weight:700;color:#1d4ed8;">${$m(data.total)}</td>
                    <td style="font-size:11px;color:#059669;font-weight:700;">🤝 Agent</td>
                </tr>`;
            });
        }
        // Grand totals row
        html += `<tr style="background:#0d1f3c;color:#fff;font-weight:700;">
            <td colspan="3" style="color:#fff;">GRAND TOTAL</td>
            <td style="text-align:center;color:#fff;">${gtPolicies}</td>
            <td style="font-family:monospace;color:#fff;">${$m(gtPremium)}</td>
            <td style="color:#fff;">—</td>
            <td style="font-family:monospace;color:#fff;">${$m(gtFee)}</td>
            <td style="font-family:monospace;color:#4ade80;">${$m(gtAgencyComm)}</td>
            <td style="font-family:monospace;color:#60a5fa;">${$m(gtAgentShare)}</td>
            <td style="color:#fff;">—</td>
        </tr>`;
        summaryTbody.innerHTML = html;
    }

    // ── Detail tab (per-policy rows) ──
    _renderCommDetailTable(filtered);

    // ── Special flat-rate commission rule (e.g. Amanda) ──
    renderSpecialCommissionPanel(agent);

    // Agents with a flat-rate special rule use ONLY that panel — hide the
    // standard percentage-based section and its (percentage-oriented) filters.
    const hasSpecial = !!SPECIAL_COMMISSION_RULES[agent];
    const stdSection = document.getElementById('standardCommissionSection');
    const stdFilters = document.getElementById('standardCommFilters');
    if (stdSection) stdSection.style.display = hasSpecial ? 'none' : '';
    if (stdFilters) stdFilters.style.display = hasSpecial ? 'none' : 'contents';
}

// ── Special per-agent flat-rate commission rules ─────────────────────────────
// Some agents are paid a flat dollar amount per transaction instead of the
// percentage-based agency/agent split. Scoped to the current month (ET),
// matching the rest of the My Commissions view.
// Flat-fee commission rules — built from each employee's HR profile
// (Human Resources → employee → Job & Pay → Commission rules). Nothing is
// hard-coded: whatever an admin enters there is what is paid here.
//   Flat $ rules counted here: New business, Rewrite (incl. Renew A-B),
//   Underwriting (cleared items), Renewal / Requote (AMS Renewals notes),
//   Licensing fee (a fixed amount per month).
//   % rules (of agency commission / premium) need carrier statements and are
//   calculated by Max AI Analyst on Commission Statements.
// "Rules apply from" on the HR profile sets the first month (YYYY-MM).
const SPECIAL_COMMISSION_RULES = {};
// Every employee's commission rules as HR has them, all types, for the Agent
// Commissions dashboard on Commission Statements: { name: { from, payType, rules } }.
const HR_PAY_RULES = {};
const _HR_FLAT_MATCH = {
    'New business': { kind: 'policy', label: 'New Business', match: pt => /^new/i.test((pt || '').trim()) },
    'Rewrite':      { kind: 'policy', label: 'Rewrites',     match: pt => /^rewrite/i.test((pt || '').trim()) || (pt || '').trim().toLowerCase() === 'renew a-b' },
    'Underwriting': { kind: 'uw',     label: 'Cleared Underwriting' },
    'Renewal':      { kind: 'memo',   label: 'Renewals (AMS Renewals)', note: 'renewals completed on the AMS Renewals page', match: t => /^renewed effective/i.test(t) },
    'Requote':      { kind: 'memo',   label: 'Requotes (AMS Renewals)', note: 'requotes logged on the AMS Renewals page',    match: t => /requote/i.test(t) && !/^renewed effective/i.test(t) },
    'Licensing fee':{ kind: 'monthly',label: 'Licensing fee' }
};
function _applyHrPayRules(rows) {
    Object.keys(SPECIAL_COMMISSION_RULES).forEach(k => delete SPECIAL_COMMISSION_RULES[k]);
    Object.keys(HR_PAY_RULES).forEach(k => delete HR_PAY_RULES[k]);
    (rows || []).forEach(x => {
        const agent = x.agent || ((x.first || '') + ' ' + (x.last || '')).trim();
        const rules = Array.isArray(x.rules) ? x.rules : [];
        if (agent && rules.length) HR_PAY_RULES[agent] = { from: x.from || '', payType: x.payType || '', rules };
        const flat = rules.filter(r => r && (r.type === 'Flat $ per policy' || r.tx === 'Licensing fee') && _HR_FLAT_MATCH[r.tx] && (!r.line || r.line === 'All lines') && Number(r.value));
        if (!agent || !flat.length) return;
        const rule = { label: agent.split(' ')[0] + "'s Commission Rule", from: x.from || '', policyItems: [], memoItems: [], monthlyItems: [], underwriting: null };
        flat.forEach(r => {
            const m = _HR_FLAT_MATCH[r.tx], v = Number(r.value);
            if (m.kind === 'policy') rule.policyItems.push({ label: m.label, rate: v, match: m.match });
            else if (m.kind === 'memo') rule.memoItems.push({ label: m.label, rate: v, note: r.note || m.note, match: m.match });
            else if (m.kind === 'uw') rule.underwriting = { label: m.label, rate: v };
            else if (m.kind === 'monthly') rule.monthlyItems.push({ label: m.label, amount: v, note: r.note || '' });
        });
        SPECIAL_COMMISSION_RULES[agent] = rule;
    });
}
let _hrPayLoaded = false;
async function loadHrPayRules() {
    try {
        const A = window.UIBAuth; if (!A || !A.isSignedIn || !A.isSignedIn()) return false;
        if (A.ensureFresh) await A.ensureFresh();
        // Only the pay-rule fields are read (admins see everyone, agents only themselves).
        const res = await fetch(SUPABASE_URL + '/rest/v1/hr_store?select=agent:value->>agentName,first:value->>firstName,last:value->>lastName,from:value->>commissionFrom,payType:value->>payType,rules:value->commissionRules&key=like.emp:*',
            { headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + (A.token() || SUPABASE_ANON_KEY) } });
        if (!res.ok) return false;
        _applyHrPayRules(await res.json());
        _hrPayLoaded = true;
        // Refresh whatever commission view is open so it uses the new rules.
        try { if (document.getElementById('commissionStatementsSection')?.classList.contains('active') && typeof loadCommissionStatementsList === 'function') loadCommissionStatementsList(); } catch (e) {}
        return true;
    } catch (e) { return false; }
}
// Load once signed in, and again every 10 minutes so HR edits show up.
(function () {
    let tries = 0;
    const t = setInterval(() => { if (_hrPayLoaded || ++tries > 120) { clearInterval(t); return; } loadHrPayRules(); }, 5000);
    setInterval(() => { if (_hrPayLoaded) loadHrPayRules(); }, 10 * 60 * 1000);
})();

// Fixed monthly charges taken off an agent's statement.
const SPECIAL_MONTHLY_CHARGES = {
    // Amount follows the "Licensing fee" rule on Amanda's HR profile (no rule = no charge).
    'Jorge Castro': [{ label: 'Licensing fee paid to Amanda Montano', get amount() { const r = SPECIAL_COMMISSION_RULES['Amanda Montano']; const f = r && (r.monthlyItems || []).find(i => i.label === 'Licensing fee'); return f ? f.amount : 0; }, from: '2026-11' }]
};

function _tsMonthLabelET(ts) {
    try {
        const p = new Intl.DateTimeFormat('en-US', { timeZone: _ET, month: 'long', year: 'numeric' }).formatToParts(new Date(ts));
        return `${p.find(x => x.type === 'month').value} ${p.find(x => x.type === 'year').value}`;
    } catch (e) { return ''; }
}

// Flat per-item totals for an agent on a special rule, for one month label.
// Shared by the My Commissions panel and the dashboard month cards.
function _specialCommissionRows(agent, monthLabel) {
    const rule = SPECIAL_COMMISSION_RULES[agent];
    if (!rule) return null;
    // Their own entries plus rewrites they processed for another agent's client.
    const agentEntries = allData.filter(d => (d.agent === agent || d.reportedBy === agent) && _entryMonth(d) === monthLabel);
    const rows = [];
    let total = 0;

    rule.policyItems.forEach(item => {
        const count = agentEntries.filter(e => item.match(e.policyType)).length;
        const amount = count * item.rate;
        total += amount;
        rows.push({ label: item.label, count, rate: item.rate, amount });
    });

    // AMS Renewals interactions: notes this agent wrote on policies in the month.
    // Deduped per item by policy number (or entry id) so a renewal is paid once.
    (rule.memoItems || []).forEach(item => {
        const seen = new Set();
        allData.forEach(e => {
            if (!Array.isArray(e.memos)) return;
            e.memos.forEach(m => {
                if (!m || m.by !== agent || !m.at || _tsMonthLabelET(m.at) !== monthLabel) return;
                if (!item.match(String(m.text || ''))) return;
                const pol = String(e.policyNumber || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
                seen.add(pol || (e.id != null ? 'id' + e.id : JSON.stringify([e.customerName, m.at])));
            });
        });
        const amount = seen.size * item.rate;
        total += amount;
        rows.push({ label: item.label, count: seen.size, rate: item.rate, amount, note: item.note });
    });

    // Cleared underwriting: clients this agent cleared in the current month.
    if (rule.underwriting) {
        let uwCount = 0;
        try {
            uwCount = uwBuildList().filter(r =>
                r.cleared &&
                uwClearedBy(r) === agent &&
                _tsMonthLabelET(uwClearedAt(r)) === monthLabel
            ).length;
        } catch (e) { uwCount = 0; }
        const amount = uwCount * rule.underwriting.rate;
        total += amount;
        rows.push({ label: rule.underwriting.label, count: uwCount, rate: rule.underwriting.rate, amount });
    }

    // Fixed monthly amounts (e.g. the licensing fee).
    (rule.monthlyItems || []).forEach(item => {
        total += item.amount;
        rows.push({ label: item.label, count: 1, rate: item.amount, amount: item.amount, note: item.note, monthly: true });
    });

    return { rows, total };
}

// "November 2026" -> "2026-11" (empty when the label is not a month).
function _monthLabelKey(label) {
    const p = String(label || '').split(' '), i = CS_MONTH_NAMES.indexOf(p[0]);
    return i < 0 || !p[1] ? '' : p[1] + '-' + String(i + 1).padStart(2, '0');
}
// Is this agent paid on the flat-fee rule in this month?
function _specialRuleApplies(agent, monthLabel) {
    const rule = SPECIAL_COMMISSION_RULES[agent], k = _monthLabelKey(monthLabel);
    return !!rule && !!k && (!rule.from || k >= rule.from);
}
// Fixed monthly charges that apply to this agent in this month.
function _monthlyChargesFor(agent, monthLabel) {
    const k = _monthLabelKey(monthLabel);
    return (SPECIAL_MONTHLY_CHARGES[agent] || []).filter(c => k && (!c.from || k >= c.from));
}
function _monthlyChargesHtml(agent, monthLabel) {
    const charges = _monthlyChargesFor(agent, monthLabel);
    if (!charges.length) return '';
    const money = v => `$${(v || 0).toFixed(2)}`;
    return `<div style="margin-top:16px;background:#fef2f2;border:1.5px solid #fca5a5;border-radius:14px;padding:14px 18px;">
        <div style="font-size:14px;font-weight:800;color:#991b1b;margin-bottom:6px;">Monthly charges deducted from this statement — ${monthLabel}</div>
        ${charges.map(c => `<div style="display:flex;justify-content:space-between;font-size:13px;color:#7f1d1d;"><span>${c.label}</span><b style="font-family:monospace;">(${money(c.amount)})</b></div>`).join('')}
    </div>`;
}
// The flat-fee statement box for one agent and month.
function _specialCommissionHtml(agent, monthLabel) {
    const rule = SPECIAL_COMMISSION_RULES[agent];
    const { rows, total } = _specialCommissionRows(agent, monthLabel);

    const $ = v => `$${(v || 0).toFixed(2)}`;
    const rowsHtml = rows.map(r => `
        <tr>
            <td style="padding:10px 14px;font-weight:600;color:#3730a3;">${r.label}${r.note ? `<div style="font-weight:400;font-size:11px;color:#64748b;margin-top:2px;">${r.note}</div>` : ''}</td>
            <td style="padding:10px 14px;text-align:center;color:#475569;">${r.count}</td>
            <td style="padding:10px 14px;text-align:center;color:#475569;">$${r.rate.toFixed(2)} ${r.monthly ? 'per month' : 'each'}</td>
            <td style="padding:10px 14px;text-align:right;font-weight:700;font-family:monospace;color:#166534;">${$(r.amount)}</td>
        </tr>`).join('');

    return `
        <div style="background:linear-gradient(135deg,#eef2ff,#e0e7ff);border:1.5px solid #a5b4fc;border-radius:14px;padding:18px 20px;box-shadow:0 1px 3px rgba(0,0,0,.06);">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap;">
                <span style="font-size:16px;font-weight:800;color:#3730a3;">⭐ ${rule.label}</span>
                <span style="font-size:12px;color:#4338ca;background:#c7d2fe;font-weight:700;padding:2px 10px;border-radius:10px;">📅 ${monthLabel}</span>
            </div>
            <div style="font-size:12px;color:#4338ca;margin-bottom:12px;">Flat per-transaction rate for this month.</div>
            <div style="overflow-x:auto;background:#fff;border:1px solid #c7d2fe;border-radius:10px;">
                <table style="width:100%;border-collapse:collapse;font-size:13px;">
                    <thead>
                        <tr style="background:#eef2ff;">
                            <th style="padding:10px 14px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#4338ca;">Type</th>
                            <th style="padding:10px 14px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#4338ca;">Count</th>
                            <th style="padding:10px 14px;text-align:center;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#4338ca;">Rate</th>
                            <th style="padding:10px 14px;text-align:right;font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#4338ca;">Amount</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                    <tfoot>
                        <tr style="background:linear-gradient(135deg,#4f46e5,#4338ca);">
                            <td colspan="3" style="padding:12px 14px;font-weight:800;color:#fff;">TOTAL</td>
                            <td style="padding:12px 14px;text-align:right;font-weight:800;font-family:monospace;color:#fff;font-size:15px;">${$(total)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
}

function renderSpecialCommissionPanel(agent) {
    const panel = document.getElementById('specialCommissionPanel');
    if (!panel) return;
    const rule = SPECIAL_COMMISSION_RULES[agent];
    if (!rule && _monthlyChargesFor(agent, _selectedCommMonthLabel()).length) {
        // Percentage-based agent with a fixed monthly charge: show it above the statement.
        panel.innerHTML = _monthlyChargesHtml(agent, _selectedCommMonthLabel());
        panel.style.display = 'block';
        return;
    }
    if (!rule) { panel.style.display = 'none'; panel.innerHTML = ''; return; }

    // Follows the selected Month filter (defaults to the current month).
    const monthLabel = _selectedCommMonthLabel();

    panel.innerHTML = _specialCommissionHtml(agent, monthLabel);
    panel.style.display = 'block';
    if (window.refreshIcons) refreshIcons();
}

function _renderCommDetailTable(filtered) {
    const sortField = _commDetailSortField;
    const sortDir   = _commDetailSortDir;

    const sorted = [...filtered].sort((a, b) => {
        let va, vb;
        switch (sortField) {
            case 'date':       va = a.entryDate || ''; vb = b.entryDate || ''; break;
            case 'carrier':    va = (a.company||'').toLowerCase(); vb = (b.company||'').toLowerCase(); break;
            case 'premium':    va = a.basePremium || 0; vb = b.basePremium || 0; break;
            case 'agencyComm': va = a.agencyCommission || 0; vb = b.agencyCommission || 0; break;
            case 'agentShare': va = a.agentCommissionShare || 0; vb = b.agentCommissionShare || 0; break;
            default:           va = a.entryDate || ''; vb = b.entryDate || '';
        }
        if (typeof va === 'string') {
            const cmp = va.localeCompare(vb);
            return sortDir === 'asc' ? cmp : -cmp;
        }
        return sortDir === 'asc' ? va - vb : vb - va;
    });

    const detailTbody = document.getElementById('agentCommDetailTable');
    if (!detailTbody) return;

    if (sorted.length === 0) {
        detailTbody.innerHTML = '<tr><td colspan="12" class="no-data">No transactions for this selection</td></tr>';
        return;
    }

    const fmt = (v) => v ? `$${parseFloat(v).toFixed(2)}` : '-';
    const rate = (e) => {
        if (!e.company || !e.lineOfBusiness || !e.paymentType || !e.policyType) return '-';
        const r = getCommissionRate(e.company, e.lineOfBusiness, e.paymentType, e.policyType);
        return r > 0 ? `${r}%` : '-';
    };

    let html = '';
    sorted.forEach(e => {
        const dateDisplay = e.entryDate ? new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' }) : '-';
        const typeColor = e.paymentType === 'Gross Paid' ? '#7c3aed' : '#1d4ed8';
        const typeIcon  = e.paymentType === 'Gross Paid' ? '🔥' : '📅';
        html += `<tr>
            <td style="white-space:nowrap;font-size:12px;">${dateDisplay}</td>
            <td style="font-weight:600;" title="${e.customerName||''}">${e.customerName || '-'}</td>
            <td style="font-size:12px;">${e.company || '-'}</td>
            <td style="font-size:12px;">${e.lineOfBusiness || '-'}</td>
            <td style="font-size:12px;">${e.policyType || '-'}</td>
            <td style="font-size:11px;color:#64748b;font-family:monospace;">${e.binderNumber || '-'}</td>
            <td style="font-family:monospace;font-size:12px;">${fmt(e.basePremium)}</td>
            <td style="font-size:12px;color:#059669;font-weight:600;">${rate(e)}</td>
            <td style="font-family:monospace;font-size:12px;font-weight:700;color:#166534;">${fmt(e.agencyCommission)}</td>
            <td style="font-family:monospace;font-size:12px;">${fmt(e.agencyFee)}</td>
            <td style="font-family:monospace;font-size:12px;font-weight:700;color:#1d4ed8;">${fmt(e.agentCommissionShare)}</td>
            <td style="font-size:11px;color:${typeColor};font-weight:700;white-space:nowrap;">${typeIcon} ${e.paymentType || '-'}</td>
        </tr>`;
    });

    // Totals row
    let tPremium = 0, tAgencyComm = 0, tFee = 0, tAgentShare = 0;
    sorted.forEach(e => {
        tPremium    += e.basePremium || 0;
        tAgencyComm += e.agencyCommission || 0;
        tFee        += e.agencyFee || 0;
        tAgentShare += e.agentCommissionShare || 0;
    });
    html += `<tr style="background:#0d1f3c;color:#fff;font-weight:700;">
        <td colspan="6" style="color:#fff;">TOTAL (${sorted.length} policies)</td>
        <td style="font-family:monospace;color:#fff;">${fmt(tPremium)}</td>
        <td style="color:#fff;">—</td>
        <td style="font-family:monospace;color:#4ade80;">${fmt(tAgencyComm)}</td>
        <td style="font-family:monospace;color:#fff;">${fmt(tFee)}</td>
        <td style="font-family:monospace;color:#60a5fa;">${fmt(tAgentShare)}</td>
        <td style="color:#fff;">—</td>
    </tr>`;

    detailTbody.innerHTML = html;
}

function commSortDetail(field) {
    if (_commDetailSortField === field) {
        _commDetailSortDir = _commDetailSortDir === 'asc' ? 'desc' : 'asc';
    } else {
        _commDetailSortField = field;
        _commDetailSortDir = 'desc';
    }
    loadAgentCommissionData();
}

function switchCommTab(tab) {
    const summary = document.getElementById('commViewSummary');
    const detail  = document.getElementById('commViewDetail');
    const btnS    = document.getElementById('commTabSummary');
    const btnD    = document.getElementById('commTabDetail');
    if (!summary || !detail) return;

    if (tab === 'detail') {
        summary.style.display = 'none';
        detail.style.display  = 'block';
        if (btnS) { btnS.style.background = 'transparent'; btnS.style.color = '#64748b'; btnS.style.boxShadow = 'none'; }
        if (btnD) { btnD.style.background = '#fff'; btnD.style.color = '#1d4ed8'; btnD.style.boxShadow = '0 1px 3px rgba(0,0,0,.1)'; }
    } else {
        summary.style.display = 'block';
        detail.style.display  = 'none';
        if (btnS) { btnS.style.background = '#fff'; btnS.style.color = '#1d4ed8'; btnS.style.boxShadow = '0 1px 3px rgba(0,0,0,.1)'; }
        if (btnD) { btnD.style.background = 'transparent'; btnD.style.color = '#64748b'; btnD.style.boxShadow = 'none'; }
    }
}

function clearCommissionFilters() {
    ['commFilterCarrier','commFilterLOB'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    // Reset month to the current month and type back to New Business.
    const { month, year } = _currentMonthYearET();
    const monthSel = document.getElementById('commFilterMonth');
    if (monthSel) monthSel.value = `${month} ${year}`;
    const typeSel = document.getElementById('commFilterType');
    if (typeSel) typeSel.value = 'New';
    const agentSel = document.getElementById('commFilterAgent');
    if (agentSel && currentUser) agentSel.value = currentUser;
    const sort = document.getElementById('commSortBy');
    if (sort) sort.value = 'date-desc';
    _commDetailSortField = 'date';
    _commDetailSortDir   = 'desc';
    loadAgentCommissionData();
}

function exportAgentCommissions() {
    const agent = _viewedCommAgent();
    const entries = _getAgentPolicyEntries(agent);
    const selMonthLabel = _selectedCommMonthLabel();

    let csvLines = [
        `Commission Statement - ${agent}`,
        `Period: ${selMonthLabel} — ${_commTypeLabel()}`,
        `Generated: ${getEasternDateTimeDisplay()}`,
        '',
        'Date,Customer,Carrier,LOB,Policy Type,Binder #,Base Premium,Agency Commission,Agency Fee,Agent Share (50%),Commission Type'
    ];

    let totalAgencyComm = 0, totalAgentShare = 0;
    entries.sort((a,b) => (a.entryDate||'').localeCompare(b.entryDate||'')).forEach(e => {
        const date = e.entryDate ? new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US') : '';
        const esc = (v) => `"${(v||'').replace(/"/g,'""')}"`;
        csvLines.push([
            date, esc(e.customerName), esc(e.company), esc(e.lineOfBusiness),
            e.policyType, e.binderNumber,
            (e.basePremium||0).toFixed(2), (e.agencyCommission||0).toFixed(2),
            (e.agencyFee||0).toFixed(2), (e.agentCommissionShare||0).toFixed(2),
            e.paymentType
        ].join(','));
        totalAgencyComm += e.agencyCommission || 0;
        totalAgentShare += e.agentCommissionShare || 0;
    });

    csvLines.push('');
    csvLines.push(`TOTAL AGENCY COMMISSION,$${totalAgencyComm.toFixed(2)}`);
    csvLines.push(`TOTAL AGENT SHARE,$${totalAgentShare.toFixed(2)}`);
    csvLines.push(`GRAND TOTAL,$${(totalAgencyComm + totalAgentShare).toFixed(2)}`);

    const csv = csvLines.join('\n');
    const blob = new Blob([csv], { type:'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${agent}_commissions_${getEasternDateString()}.csv`;
    a.click();
}

function exportAgentCommissionsPDF() {
    const agent = _viewedCommAgent();
    const entries = _getAgentPolicyEntries(agent);
    const sorted = [...entries].sort((a,b) => (a.entryDate||'').localeCompare(b.entryDate||''));
    const fmt = (v) => v ? `$${parseFloat(v).toFixed(2)}` : '-';
    const selMonthLabel = _selectedCommMonthLabel();

    let totalAgencyComm = 0, totalAgentShare = 0, totalPremium = 0, totalFee = 0;
    sorted.forEach(e => {
        totalAgencyComm += e.agencyCommission || 0;
        totalAgentShare += e.agentCommissionShare || 0;
        totalPremium    += e.basePremium || 0;
        totalFee        += e.agencyFee || 0;
    });

    const rows = sorted.map(e => {
        const date = e.entryDate ? new Date(e.entryDate + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '-';
        return `<tr>
            <td>${date}</td><td>${e.customerName||'-'}</td><td>${e.company||'-'}</td>
            <td>${e.lineOfBusiness||'-'}</td><td>${e.policyType||'-'}</td>
            <td>${fmt(e.basePremium)}</td><td>${fmt(e.agencyCommission)}</td>
            <td>${fmt(e.agencyFee)}</td><td style="font-weight:700;">${fmt(e.agentCommissionShare)}</td>
            <td>${e.paymentType||'-'}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html><html><head><title>Commission Statement — ${agent}</title>
    <style>
        body{font-family:'Segoe UI',system-ui,sans-serif;margin:24px;color:#1e293b;font-size:11px;}
        h2{color:#0d1f3c;margin-bottom:4px;}
        .meta{color:#64748b;font-size:12px;margin-bottom:20px;}
        table{width:100%;border-collapse:collapse;margin-bottom:20px;}
        th{background:#0d1f3c;color:#fff;padding:8px 6px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.3px;}
        td{padding:6px;border-bottom:1px solid #e2e8f0;font-size:11px;}
        tr:nth-child(even){background:#f8fafc;}
        .totals{background:#0d1f3c;color:#fff;font-weight:700;}
        .totals td{border:none;padding:8px 6px;}
        .summary{display:flex;gap:20px;margin-bottom:20px;}
        .sbox{background:#f1f5f9;border:1px solid #e2e8f0;border-radius:8px;padding:12px 16px;flex:1;text-align:center;}
        .sbox .lbl{font-size:10px;text-transform:uppercase;color:#64748b;letter-spacing:.5px;}
        .sbox .val{font-size:18px;font-weight:800;color:#0d1f3c;margin-top:4px;}
        @media print { body{margin:12px;} }
    </style>
    <script>window.onload = () => window.print();<\/script>
    </head><body>
    <h2>Commission Statement — ${agent}</h2>
    <div class="meta">${selMonthLabel} &middot; ${_commTypeLabel()} &middot; Generated: ${getEasternDateTimeDisplay()} &middot; ${sorted.length} policies</div>
    <div class="summary">
        <div class="sbox"><div class="lbl">Total Commissions</div><div class="val">${fmt(totalAgencyComm + totalAgentShare)}</div></div>
        <div class="sbox"><div class="lbl">Agency Commission</div><div class="val">${fmt(totalAgencyComm)}</div></div>
        <div class="sbox"><div class="lbl">Agent Share (50%)</div><div class="val">${fmt(totalAgentShare)}</div></div>
        <div class="sbox"><div class="lbl">Policies</div><div class="val">${sorted.length}</div></div>
    </div>
    <table>
        <thead><tr><th>Date</th><th>Customer</th><th>Carrier</th><th>LOB</th><th>Type</th><th>Premium</th><th>Agency Comm</th><th>Fee</th><th>Agent Share</th><th>Comm Type</th></tr></thead>
        <tbody>${rows}
        <tr class="totals">
            <td colspan="5">TOTAL</td>
            <td>${fmt(totalPremium)}</td><td>${fmt(totalAgencyComm)}</td><td>${fmt(totalFee)}</td><td>${fmt(totalAgentShare)}</td><td>—</td>
        </tr></tbody>
    </table></body></html>`;

    const w = window.open('', '_blank');
    w.document.write(html);
    w.document.close();
}

// ================================================================
// COMMISSION STATEMENTS — Excel Upload & Management
// ================================================================
let commissionStatements = {};
let csCurrentMonthKey = null;
let csCurrentWorkbook = null;
let csParsedPreview = null;

function initializeCommissionStatements() {
    const stored = localStorage.getItem('commissionStatements');
    commissionStatements = stored ? JSON.parse(stored) : {};
    normalizeCommissionStatements();
}

// AI-saved statements used to store the insured under `customerName` while
// the manual spreadsheet path (and every renderer/export) uses `clientName`
// — so "(AI)" statements showed blank names. Normalize in place, covering
// statements saved before this fix. Idempotent; runs on every load/sync.
function normalizeCommissionStatements() {
    let changed = false;
    Object.values(commissionStatements || {}).forEach(stmt => {
        ((stmt && stmt.entries) || []).forEach(e => {
            if (!e) return;
            if (!e.clientName && e.customerName) { e.clientName = e.customerName; changed = true; }
            if (e.transaction === undefined) { e.transaction = e.transactionType || ''; changed = true; }
        });
    });
    if (changed) saveCommissionStatements();
    return changed;
}

// Renderer-side safety net for statements synced from a device that
// hasn't normalized yet.
function _csClientName(e) {
    return (e && (e.clientName || e.customerName)) || '';
}

function saveCommissionStatements() {
    localStorage.setItem('commissionStatements', JSON.stringify(commissionStatements));
    driveSet('commissionStatements', commissionStatements);
}

// ── Navigation ────────────────────────────────────────────────
function showCommissionStatements() {
    csUploadTargetMonth = null; csUploadTargetAgent = null;   // back on the page: a month tile sets it again
    // Re-read from localStorage every time the section opens — the in-memory
    // copy is only set once at page load, before the background cloud sync
    // finishes, so without this a fresh statement synced from Supabase would
    // never show up until a perfectly-timed full page reload.
    initializeCommissionStatements();
    showSection('commissionStatementsSection');
    loadCommissionStatementsList();
    _acPullRules().then(changed => { if (changed && csCurrentMonthKey) renderAgentCommissions(csCurrentMonthKey); });
    if (window.UIBMotion) UIBMotion.animateStatCards();
    refreshIcons();
}

// ── Upload Modal ──────────────────────────────────────────────
// Month a statement is being uploaded to, when opened from a month tile
// ("July 2026"); null when opened from the header button (the sheet name or
// the PDF decides the month, as before).
let csUploadTargetMonth = null;
let csUploadTargetAgent = null;   // agent whose month folder keeps the original files
let csUploadSourceFile = null;    // the Excel file being imported, to keep a copy

function openCommissionUploadModal(targetMonth) {
    csUploadTargetMonth = typeof targetMonth === 'string' ? targetMonth : null;
    csUploadTargetAgent = csUploadTargetMonth && csViewAgent && csViewAgent !== '__ALL__' ? csViewAgent : null;
    csResetUpload();
    const tgt = document.getElementById('csUploadTarget');
    if (tgt) {
        tgt.style.display = csUploadTargetMonth ? 'block' : 'none';
        tgt.innerHTML = csUploadTargetMonth ? `📅 Uploading to <strong>${_claudeEsc(csUploadTargetMonth)}</strong>. Whatever you upload here is filed under this month.` : '';
    }
    const m = document.getElementById('commissionUploadModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    refreshIcons();
}

function closeCommissionUploadModal() {
    document.getElementById('commissionUploadModal').classList.remove('active');
}

function csResetUpload() {
    document.getElementById('csStep1').style.display = 'block';
    document.getElementById('csStep2').style.display = 'none';
    document.getElementById('csFileStatus').textContent = '';
    const inp = document.getElementById('csFileInput');
    if (inp) inp.value = '';
    const importBtn = document.getElementById('csImportBtn');
    if (importBtn) { importBtn.disabled = true; importBtn.style.opacity = '0.5'; }
    csCurrentWorkbook = null;
    csParsedPreview = null;
}

function handleCSFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    csUploadSourceFile = file;

    const statusEl = document.getElementById('csFileStatus');
    statusEl.innerHTML = '⏳ Parsing file…';

    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            if (!window.XLSX) {
                statusEl.innerHTML = '❌ SheetJS not loaded — please refresh and try again.';
                return;
            }
            const data = new Uint8Array(e.target.result);
            csCurrentWorkbook = XLSX.read(data, { type: 'array' });

            // Populate sheet selector (skip reconciliation / annual sheets)
            const sheetSel = document.getElementById('csSheetSelect');
            sheetSel.innerHTML = '<option value="">-- Select a month --</option>';
            const skip = ['reconcil', 'summary', 'annual', '2023 comm', '2024 comm', '2025 comm'];
            csCurrentWorkbook.SheetNames.forEach(name => {
                if (!skip.some(s => name.toLowerCase().includes(s))) {
                    const opt = document.createElement('option');
                    opt.value = name;
                    opt.textContent = csNormalizeSheetName(name);
                    sheetSel.appendChild(opt);
                }
            });

            document.getElementById('csStep1').style.display = 'none';
            document.getElementById('csStep2').style.display = 'block';
            document.getElementById('csPreviewArea').style.display = 'none';
            statusEl.innerHTML = `✅ <strong>${_claudeEsc(file.name)}</strong> loaded — ${csCurrentWorkbook.SheetNames.length} sheets found.`;
        } catch (err) {
            statusEl.innerHTML = '❌ Could not read file: ' + err.message;
        }
    };
    reader.readAsArrayBuffer(file);
}

// ── Drag-and-drop onto the upload box ───────────────────────
// An Excel statement goes through the normal sheet picker; carrier PDFs
// are handed to the AI processor on the Documents page.
function _csDropZoneOn(on) {
    const z = document.getElementById('csDropZone');
    if (!z) return;
    z.style.borderColor = on ? '#1d4ed8' : 'var(--gray-200)';
    z.style.background = on ? '#eff6ff' : 'var(--gray-50)';
}
function csDragOver(e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; _csDropZoneOn(true); }
function csDragLeave(e) {
    e.preventDefault();
    // Only unlight when the drag actually leaves the listening surface, not
    // when it moves between its children (the modal is one big drop surface).
    if (e.currentTarget && e.currentTarget.contains && e.currentTarget.contains(e.relatedTarget)) return;
    _csDropZoneOn(false);
}
function csDrop(e) {
    e.preventDefault();
    _csDropZoneOn(false);
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (!files.length) return;
    const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const sheet = files.find(f => /\.(xlsx|xls)$/i.test(f.name));
    const pdfs = files.filter(isPdf);
    if (sheet) { handleCSFileSelect({ target: { files: [sheet] } }); return; }
    if (pdfs.length) { csSendPdfsToAi(pdfs); return; }
    document.getElementById('csFileStatus').innerHTML = '❌ Drop an Excel file (.xlsx) or carrier PDF statements.';
}

function csPickPdfs(input) {
    const pdfs = Array.from(input.files || []);
    input.value = '';
    if (pdfs.length) csSendPdfsToAi(pdfs);
}

function csSendPdfsToAi(pdfs) {
    closeCommissionUploadModal();
    // From an agent's month tile the PDFs are that AGENT's statements: they go
    // to the Agent Statement AI, which credits every transaction to that agent.
    // The agency statement processor (Documents section) is only for the
    // agency-wide carrier statements and is NOT used for agent months.
    if (csUploadTargetAgent) {
        openAgentAiModal(csUploadTargetAgent, csUploadTargetMonth, pdfs);
        return;
    }
    showMonthlyDocuments();
    claudeAdminHandlePdfUpload({ target: { files: pdfs } });
    const box = document.getElementById('claudeAdminSection');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (csUploadTargetMonth && typeof claudeShowToast === 'function')
        claudeShowToast('📅 These PDFs will be filed under ' + csUploadTargetMonth + ' — press Process.', 'info');
}

// ── Agent Statement AI ────────────────────────────────────────
// Processes statements that belong to ONE agent (opened from that agent's
// month tile). Every transaction is credited to that agent — no BinderBook
// agent matching — and it is completely separate from the agency statement
// AI processor in the Documents section.
// Stronger model for reading statement PDFs (accuracy matters more than cost here).
const AGENT_AI_MODEL = 'claude-sonnet-5-5';
// Carrier named in a file name, e.g. "National Nov.pdf" → National General.
const _AGENT_AI_CARRIERS = [
    [/national\s*gen|natgen|\bnational\b/i, 'National General'], [/bristol/i, 'Bristol West'], [/geico/i, 'GEICO'],
    [/progressive/i, 'Progressive'], [/kemper|infinity/i, 'Kemper'], [/ocean\s*harbor|\bocean\b/i, 'Ocean Harbor'],
    [/united/i, 'United'], [/amwins/i, 'AmWins'], [/citizens/i, 'Citizens'], [/safeco/i, 'Safeco'], [/travelers/i, 'Travelers'],
    [/direct\s*general/i, 'Direct General'], [/first\s*acceptance/i, 'First Acceptance'], [/assurance\s*america/i, 'Assurance America']
];
function _agentAiCarrierFromName(name) {
    const n = String(name || '').replace(/\.pdf$/i, '');
    if (/mvr/i.test(n) && /national/i.test(n)) return 'National General';
    for (const [re, c] of _AGENT_AI_CARRIERS) if (re.test(n)) return c;
    return '';
}
let _agentAi = { agent: null, month: null, pdfs: [], statements: [], busy: false, uploaded: false };

function openAgentAiModal(agent, month, files) {
    _agentAi = { agent, month, pdfs: [], statements: [], busy: false, uploaded: false };
    const title = document.getElementById('agentAiTitle');
    if (title) title.textContent = `${agent} — ${month}`;
    const note = document.getElementById('agentAiNote');
    if (note) note.innerHTML = `These are <strong>${_claudeEsc(agent)}</strong>'s own statements for <strong>${_claudeEsc(month)}</strong>. ` +
        `Every transaction found will be credited to ${_claudeEsc(agent)} and saved under ${_claudeEsc(month)}.`;
    const res = document.getElementById('agentAiResults');
    if (res) res.innerHTML = '';
    agentAiRenderFiles();
    const m = document.getElementById('agentAiModal');
    m.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(m);
    if (files && files.length) _agentAiAddFiles(files);
    refreshIcons();
}

function closeAgentAiModal() {
    document.getElementById('agentAiModal').classList.remove('active');
}

function _agentAiAddFiles(fileList) {
    const pdfs = Array.from(fileList || []).filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { alert('Please add PDF files only.'); return; }
    pdfs.forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            _agentAi.pdfs.push({ name: file.name, base64: e.target.result.split(',')[1] });
            agentAiRenderFiles();
        };
        reader.readAsDataURL(file);
    });
}

// Pull the PDFs already stored for this agent + month (Documents) into the processor.
async function agentAiAddFromDocs() {
    const [mn, yr] = String(_agentAi.month || '').split(' ');
    const key = 'AgentStmt_' + (_agentAi.agent || '') + '_' + yr + '_' + mn;
    const btn = document.getElementById('agentAiDocsBtn'); if (btn) { btn.disabled = true; btn.textContent = '📂 Loading…'; }
    try {
        const files = (await binderCloudList(key)).filter(f => /\.pdf$/i.test(f.file_name || ''));
        if (!files.length) { alert('No PDFs are stored in Documents for ' + _agentAi.agent + ' — ' + _agentAi.month + '.'); return; }
        let added = 0;
        for (const f of files) {
            if (_agentAi.pdfs.some(p => p.name === f.file_name)) continue;
            const r = await fetch(_binderStorageUrl(f.storage_path), { headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY } });
            if (!r.ok) continue;
            const buf = new Uint8Array(await r.arrayBuffer()); let bin = '';
            for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
            _agentAi.pdfs.push({ name: f.file_name, base64: btoa(bin) }); added++;
        }
        agentAiRenderFiles();
        if (!added) alert('Those PDFs are already in the list.');
    } finally { if (btn) { btn.disabled = false; btn.textContent = '📂 Add from Documents'; } }
}

function agentAiPickPdfs(input) {
    _agentAiAddFiles(input.files);
    input.value = '';
}

function agentAiDragOver(e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
function agentAiDrop(e) {
    e.preventDefault();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length) _agentAiAddFiles(files);
}

function agentAiRemovePdf(idx) {
    _agentAi.pdfs.splice(idx, 1);
    agentAiRenderFiles();
}

function agentAiRenderFiles() {
    const box = document.getElementById('agentAiFiles');
    if (!box) return;
    if (!_agentAi.pdfs.length) { box.innerHTML = '<span style="color:var(--gray-400);font-size:13px;">No PDFs attached yet.</span>'; }
    else box.innerHTML = _agentAi.pdfs.map((p, i) =>
        `<span style="display:inline-flex;align-items:center;gap:6px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;border-radius:999px;padding:4px 10px;font-size:12px;margin:2px 4px 2px 0;">📄 ${_claudeEsc(p.name)}
         <button onclick="agentAiRemovePdf(${i})" style="border:none;background:none;color:#dc2626;cursor:pointer;font-weight:700;">✕</button></span>`).join('');
    const btn = document.getElementById('agentAiProcessBtn');
    if (btn) btn.disabled = _agentAi.busy || !_agentAi.pdfs.length;
}

function agentAiBuildSystemPrompt() {
    const a = _agentAi.agent, m = _agentAi.month;
    return `You are the AI commission processor for UIB BinderBook (Universal Insurance Brokers).

AGENT STATEMENT MODE:
The admin uploaded commission statement PDF(s) that belong ENTIRELY to one agent: ${a}, for the period ${m}. These are that agent's own statements, not agency-wide statements. EVERY transaction on them belongs to ${a} — never assign a transaction to any other agent, and do not try to match agents from other data.

Your job:
1. Identify each carrier covered and the statement period.
2. Extract EVERY transaction line item (don't skip any). Every line item MUST include the insured/client name; never leave customerName empty. Use the policy number, transaction type and commission amount printed on the statement.
3. A "Monthly Commission Statement" PDF is a summary (carrier totals, royalty, expenses) — use it only to verify your totals. Extract the line items from the "Detail by Carrier" statement. Do not output transactions from a summary page that would duplicate the detail lines.
4. Verify: your transactions per carrier should add up to that carrier's printed total.

After a brief 2-3 sentence summary, output ONE \`\`\`json block PER CARRIER (as the last thing in your response), in this exact shape:

\`\`\`json
{
  "carrier": "string (carrier name)",
  "statementMonth": "${m}",
  "statementDate": "YYYY-MM-DD",
  "totalGrossCommission": number,
  "transactions": [
    {
      "customerName": "string (REQUIRED, never empty)",
      "policyNumber": "string",
      "transactionType": "string (New Business | Renewal | Endorsement | Cancellation | Payment | Adjustment | Other)",
      "premium": number,
      "commissionAmount": number,
      "matchedEntryId": null,
      "matchedAgent": "${a}",
      "matchConfidence": "high",
      "notes": ""
    }
  ],
  "agentTotals": { "${a}": { "transactionCount": number, "totalCommission": number } }
}
\`\`\`

5. If any PDF carries the statement SUMMARY (gross commissions, royalty, operating expenses such as rent / systems / MVRs, "Cash Payments Owed" detail, net amount), ALSO output exactly one extra \`\`\`json block with that summary — amounts exactly as printed, deductions as NEGATIVE numbers:

\`\`\`json
{
  "type": "agentStatementSummary",
  "statementMonth": "${m}",
  "grossCommissions": number,
  "royalty": number,
  "expenses": [ { "label": "string (e.g. 220 License Rent, Systems, MVRs)", "amount": number } ],
  "cashPaymentsOwed": [ { "client": "string", "policy": "string", "carrier": "string", "description": "string", "swept": "string (date)", "amount": number } ],
  "netToAgent": number,
  "disbursements": [ { "amount": number, "date": "YYYY-MM-DD", "method": "string (check / deposit / Zelle...)", "reference": "string" } ]
}
\`\`\`

"disbursements" are payments the statement shows as already PAID OUT to ${a} (a disbursement, payout, draw or payment-to-agent line). Use [] when the statement shows none — do not invent one, and do not count expenses or cash sweeps as disbursements.

6. ALWAYS output one more \`\`\`json block saying what kind of document this PDF is:

\`\`\`json
{ "type": "statementKind", "kind": "agent" | "carrier", "reason": "one short sentence" }
\`\`\`

"agent": a statement prepared BY THE AGENCY for one agent (it names the agent, e.g. "Agent: ${a}", and lists only that agent's clients, often grouped by carrier with royalty/expenses).
"carrier": a statement issued BY AN INSURANCE CARRIER to the agency (carrier letterhead, agency or producer code, "Producer Statement", "Agent Commission Summary", "Direct Billing Statement", MVR report, several writing agents) — it covers the whole agency's clients, not one agent's. Decide from the document itself, not from these instructions.`;
}

// ── Safeguard: carrier statements must not be credited to one agent ──
// The Agent Statement AI credits every line to the agent whose month it was
// opened from. That is right for a statement the agency prepared for that
// agent, and wrong for a carrier's agency-wide statement, where the same
// lines belong to several agents. Two independent checks: what the model
// says the PDF is, and which lines the Binder Book books under another agent.
const _AGENT_AI_ALIASES = { 'eduardo': 'jorge castro' };   // book name -> agent of record
function _agentAiNormAgent(n) { const s = String(n || '').trim().toLowerCase(); return _AGENT_AI_ALIASES[s] || s; }
function _agentAiDigits(s) { return String(s || '').replace(/\D/g, ''); }
function _agentAiNameKey(s) { return String(s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' '); }
function _agentAiFindConflicts(statements, agent) {
    const book = (typeof allData !== 'undefined' && Array.isArray(allData)) ? allData : [];
    const byPol = {}, byName = {};
    book.forEach(e => {
        if (!e || !e.agent) return;
        const d = _agentAiDigits(e.policyNumber); if (d.length >= 8 && !byPol[d]) byPol[d] = e;
        const k = _agentAiNameKey(e.customerName); if (k && !byName[k]) byName[k] = e;
    });
    const me = _agentAiNormAgent(agent), out = [];
    statements.forEach(st => (st.transactions || []).forEach(t => {
        const d = _agentAiDigits(t.policyNumber);
        let hit = null;
        if (window.UIBCommMatch) { const r = UIBCommMatch.lookup(t.customerName || '', t.policyNumber || ''); if (r.agent) hit = { agent: r.agent }; }
        else hit = (d.length >= 8 && byPol[d]) || byName[_agentAiNameKey(t.customerName)];
        if (hit && _agentAiNormAgent(hit.agent) !== me)
            out.push({ client: t.customerName || '', policy: t.policyNumber || '', carrier: st.carrier || '', owner: hit.agent, amount: parseFloat(t.commissionAmount) || 0 });
    }));
    return out;
}
function _agentAiBuildGuard(texts, statements, agent) {
    const carrierFiles = [];
    (texts || []).forEach(t => {
        if (!t) return;
        const re = /```json\s*([\s\S]*?)(?:```|$)/g; let m;
        while ((m = re.exec(t.text)) !== null) {
            try { const o = JSON.parse(m[1].trim()); if (o && o.type === 'statementKind' && String(o.kind).toLowerCase() === 'carrier') { carrierFiles.push({ name: t.name, reason: String(o.reason || '') }); break; } } catch (e) { /* not this block */ }
        }
    });
    const conflicts = _agentAiFindConflicts(statements, agent);
    const lines = statements.reduce((n, st) => n + (st.transactions || []).length, 0);
    const blocking = carrierFiles.length > 0 || conflicts.length >= Math.max(3, Math.ceil(lines * 0.15));
    return { carrierFiles, conflicts, lines, blocking, cleared: false };
}
function agentAiGuardOverride() {
    const g = _agentAi.guard; if (!g) return;
    if (!confirm(`Credit ALL ${g.lines} transactions to ${_agentAi.agent}?\n\n` +
        (g.conflicts.length ? `${g.conflicts.length} of them are booked under another agent in the Binder Book.\n\n` : '') +
        'Only continue if these statements were prepared for this one agent.')) return;
    g.cleared = true;
    if (window.UIBAudit) UIBAudit.log('agent_statement_guard_overridden', _agentAi.agent, { month: _agentAi.month, lines: g.lines, conflicts: g.conflicts.length, carrierFiles: g.carrierFiles.map(f => f.name) });
    agentAiRenderResults('', false);
}
// Hand the same PDFs to the agency processor, which matches each line to its own agent.
function agentAiSendToAgency() {
    const pdfs = _agentAi.pdfs.slice(), month = _agentAi.month;
    closeAgentAiModal();
    csUploadTargetAgent = null; csUploadTargetMonth = month;
    showMonthlyDocuments();
    pdfs.forEach(p => _claudeAdminPendingPdfs.push({ name: p.name, base64: p.base64 }));
    claudeAdminRefreshPreview();
    const box = document.getElementById('claudeAdminSection');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof claudeShowToast === 'function') claudeShowToast('📅 Attached to the agency Commission Processor for ' + month + ' — press Process.', 'info');
}

async function agentAiProcess() {
    if (_agentAi.busy || !_agentAi.pdfs.length) return;
    _agentAi.busy = true;
    const btn = document.getElementById('agentAiProcessBtn');
    if (btn) { btn.disabled = true; btn.textContent = '✨ Reading statements…'; }
    const res = document.getElementById('agentAiResults');
    if (res) res.innerHTML = `<p style="font-size:13px;color:var(--gray-500);">✨ Reading ${_agentAi.pdfs.length} statement PDF${_agentAi.pdfs.length > 1 ? 's' : ''} for ${_claudeEsc(_agentAi.agent)}…</p>`;
    try {
        // One request per PDF: no more cut-off answers on a big month, and each
        // statement is read on its own so carriers can't bleed into each other.
        const pdfs = _agentAi.pdfs.slice();
        let doneN = 0, anyCut = false;
        const texts = new Array(pdfs.length);
        const one = async (pdf, i) => {
            const hint = _agentAiCarrierFromName(pdf.name);
            const content = [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.base64 } },
                { type: 'text', text: `File name: "${pdf.name}".` + (hint ? ` This file is the ${hint} statement — use "${hint}" as the carrier name.` : '') +
                    ` Process this commission statement for ${_agentAi.agent} (${_agentAi.month}). Extract every transaction.` }];
            const reply = await claudeCallAPI(agentAiBuildSystemPrompt(), [{ role: 'user', content }], 32000, AGENT_AI_MODEL);
            if (reply.stopReason === 'max_tokens') anyCut = true;
            texts[i] = { text: reply.text || '', hint, cut: reply.stopReason === 'max_tokens', name: pdf.name };
            doneN++;
            if (res) res.innerHTML = `<p style="font-size:13px;color:var(--gray-500);">✨ Read ${doneN} of ${pdfs.length} statement PDFs for ${_claudeEsc(_agentAi.agent)}…</p>`;
        };
        // Three at a time keeps it fast without hitting rate limits.
        let next = 0; const failures = [];
        await Promise.all([0, 1, 2].map(async () => { while (next < pdfs.length) { const i = next++; try { await one(pdfs[i], i); } catch (e) { failures.push(pdfs[i].name + ': ' + e.message); } } }));
        const statements = [];
        texts.forEach(t => {
            if (!t) return;
            claudeAdminParseAllStatements(t.text).forEach(st => {
                if (t.hint) st.carrier = t.hint;          // the file name wins over a program name printed inside
                st._sourceFile = t.name; if (t.cut) st._truncated = true;
                statements.push(st);
            });
        });
        const text = texts.filter(Boolean).map(t => t.text).join('\n\n');
        const reply = { stopReason: anyCut ? 'max_tokens' : 'end_turn' };
        if (failures.length) setTimeout(() => alert('Some PDFs could not be read:\n' + failures.join('\n')), 50);
        // The statement-summary block (expenses, cash owed, net, disbursements)
        // has no transactions, so the statement parser above skips it.
        _agentAi.summaryBlock = null;
        const sre = /```json\s*([\s\S]*?)(?:```|$)/g;
        let sm;
        while ((sm = sre.exec(text)) !== null) {
            try {
                const obj = JSON.parse(sm[1].trim());
                if (obj && obj.type === 'agentStatementSummary') { _agentAi.summaryBlock = obj; break; }
            } catch (e) { /* not this block */ }
        }
        // Belt and braces: every transaction is this agent's, whatever came back.
        statements.forEach(stmt => {
            (stmt.transactions || []).forEach(t => { t.matchedAgent = _agentAi.agent; t.matchConfidence = 'high'; });
            stmt.agentTotals = {};
            stmt.agentTotals[_agentAi.agent] = {
                transactionCount: (stmt.transactions || []).length,
                totalCommission: parseFloat(((stmt.transactions || []).reduce((s, t) => s + (parseFloat(t.commissionAmount) || 0), 0)).toFixed(2))
            };
        });
        _agentAi.statements = statements;
        _agentAi.guard = _agentAiBuildGuard(texts, statements, _agentAi.agent);
        agentAiRenderResults(text, false);   // each statement carries its own cut-off flag
    } catch (err) {
        if (res) res.innerHTML = `<p style="color:#dc2626;font-size:13px;">❌ ${_claudeEsc(err.message)}</p>`;
    } finally {
        _agentAi.busy = false;
        if (btn) { btn.disabled = !_agentAi.pdfs.length; btn.textContent = '✨ Process'; }
    }
}

function agentAiRenderResults(replyText, truncated) {
    const res = document.getElementById('agentAiResults');
    if (!res) return;
    const stmts = _agentAi.statements;
    let summaryHtml = '';
    const sb = _agentAi.summaryBlock;
    if (sb) {
        const money = n => (Number(n) < 0 ? '-$' : '$') + Math.abs(Number(n) || 0).toFixed(2);
        const nDisb = (sb.disbursements || []).length;
        summaryHtml = `<div style="background:#f0fdf4;border:1.5px solid #bbf7d0;border-radius:10px;padding:12px;margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                <div>
                    <div style="font-weight:700;color:#15803d;font-size:14px;">📋 Statement summary — expenses & net</div>
                    <div style="font-size:12px;color:#374151;margin-top:4px;">
                        Gross ${money(sb.grossCommissions)} · Royalty ${money(sb.royalty)} ·
                        ${(sb.expenses || []).map(e => `${_claudeEsc(e.label)} ${money(e.amount)}`).join(' · ')}
                        ${(sb.cashPaymentsOwed || []).length ? ` · Cash owed (${(sb.cashPaymentsOwed || []).length} items)` : ''}
                        · <strong>Net to ${_claudeEsc(_agentAi.agent)}: ${money(sb.netToAgent)}</strong></div>
                    <div style="font-size:12px;color:${nDisb ? '#15803d' : '#6b7280'};margin-top:2px;">${nDisb
                        ? '💸 ' + nDisb + ' disbursement' + (nDisb > 1 ? 's' : '') + ' shown on the statement — saving will record ' + (nDisb > 1 ? 'them' : 'it') + ' with date in the disbursement log.'
                        : 'No disbursement shown on the statement — record one from the month dashboard when it is paid.'}</div>
                </div>
                <button id="agentAiSaveSummaryBtn" onclick="agentAiSaveSummary()"
                    style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">💾 Save summary${nDisb ? ' + disbursements' : ''}</button>
            </div>
        </div>`;
    }
    if (!stmts.length) {
        res.innerHTML = summaryHtml + `<div style="font-size:13px;color:var(--gray-600);">${claudeRenderMarkdown(replyText || 'No statements were recognized in those PDFs.')}</div>`;
        return;
    }
    const g = _agentAi.guard;
    const locked = !!(g && g.blocking && !g.cleared);
    let guardHtml = '';
    if (g && (g.carrierFiles.length || g.conflicts.length)) {
        const money = n => (Number(n) < 0 ? '-$' : '$') + Math.abs(Number(n) || 0).toFixed(2);
        const agentN = _claudeEsc(_agentAi.agent);
        guardHtml = `<div style="background:${g.blocking ? '#fef2f2' : '#fffbeb'};border:1.5px solid ${g.blocking ? '#fecaca' : '#fde68a'};border-radius:10px;padding:12px;margin-bottom:10px;">
            <div style="font-weight:800;color:${g.blocking ? '#b91c1c' : '#92400e'};font-size:14px;">${g.blocking ? '⛔ These do not look like ' + agentN + "'s own statements" : '⚠️ Check these lines before saving'}</div>
            ${g.carrierFiles.length ? `<div style="font-size:12.5px;color:#374151;margin-top:6px;"><strong>Carrier (agency-wide) statement${g.carrierFiles.length > 1 ? 's' : ''}:</strong> ${g.carrierFiles.map(f => _claudeEsc(f.name)).join(', ')}. A carrier statement lists every agent's clients — saving here would credit all of them to ${agentN}.</div>` : ''}
            ${g.conflicts.length ? `<div style="font-size:12.5px;color:#374151;margin-top:6px;"><strong>${g.conflicts.length} of ${g.lines} lines are booked under another agent</strong> in the Binder Book:</div>
            <div style="overflow:auto;max-height:150px;margin-top:4px;border:1px solid #e5e7eb;border-radius:8px;background:#fff;">
            <table style="width:100%;border-collapse:collapse;font-size:12px;">
                ${g.conflicts.slice(0, 40).map(c => `<tr style="border-top:1px solid #f3f4f6;"><td style="padding:3px 8px;">${_claudeEsc(c.client)}</td><td style="padding:3px 8px;font-family:monospace;">${_claudeEsc(c.policy)}</td><td style="padding:3px 8px;">${_claudeEsc(c.carrier)}</td><td style="padding:3px 8px;font-weight:700;color:#b91c1c;">${_claudeEsc(c.owner)}</td><td style="padding:3px 8px;text-align:right;">${money(c.amount)}</td></tr>`).join('')}
            </table></div>` : ''}
            ${g.blocking ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center;">
                <button onclick="agentAiSendToAgency()" style="background:linear-gradient(135deg,#1d4ed8,#3b82f6);color:#fff;border:none;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">➡ Process as agency statements (match each agent)</button>
                ${g.cleared ? `<span style="font-size:12px;color:#b45309;font-weight:700;">Override on — every line will be credited to ${agentN}.</span>`
                    : `<button onclick="agentAiGuardOverride()" style="background:#fff;color:#b91c1c;border:1px solid #fecaca;padding:8px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12.5px;">Credit all to ${agentN} anyway…</button>
                       <span style="font-size:12px;color:#6b7280;">Saving is locked until you choose.</span>`}
            </div>` : ''}
        </div>`;
    }
    let html = guardHtml + summaryHtml;
    stmts.forEach((stmt, idx) => {
        const n = (stmt.transactions || []).length;
        const gross = stmt.totalGrossCommission || (stmt.agentTotals[_agentAi.agent] || {}).totalCommission || 0;
        html += `<div style="background:#fff;border:1.5px solid #bfdbfe;border-radius:10px;padding:12px;margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
                <div>
                    <div style="font-weight:700;color:#1d4ed8;font-size:14px;">${_claudeEsc(stmt.carrier || 'Unknown carrier')} — ${_claudeEsc(stmt.statementMonth || _agentAi.month)}</div>
                    <div style="font-size:12px;color:#6b7280;">${n} transactions · all credited to ${_claudeEsc(_agentAi.agent)} · Gross: $${(gross || 0).toFixed(2)}</div>
                    ${stmt._truncated || truncated ? '<div style="font-size:12px;color:#b45309;font-weight:700;">⚠️ The response was cut off — verify against the PDF before saving.</div>' : ''}
                </div>
                <button id="agentAiSave_${idx}" onclick="agentAiApply(${idx})" ${locked ? 'disabled title="Locked: choose how to handle these statements in the warning above"' : ''}
                    style="background:${locked ? '#9ca3af' : 'linear-gradient(135deg,#16a34a,#22c55e)'};color:#fff;border:none;padding:8px 14px;border-radius:8px;cursor:${locked ? 'not-allowed' : 'pointer'};font-weight:700;font-size:13px;">${locked ? '🔒' : '💾'} Save ${_claudeEsc(stmt.carrier || '')}</button>
            </div>
            <div style="overflow:auto;max-height:220px;border:1px solid var(--gray-200);border-radius:8px;">
            <table style="width:100%;border-collapse:collapse;font-size:12px;">
                <tr style="background:#f9fafb;"><th style="padding:5px 8px;text-align:left;">Client</th><th style="padding:5px 8px;text-align:left;">Policy #</th><th style="padding:5px 8px;text-align:left;">Type</th><th style="padding:5px 8px;text-align:right;">Commission</th></tr>
                ${(stmt.transactions || []).map(t => `<tr style="border-top:1px solid #f3f4f6;">
                    <td style="padding:4px 8px;">${_claudeEsc(t.customerName || '—')}</td>
                    <td style="padding:4px 8px;font-family:monospace;">${_claudeEsc(t.policyNumber || '—')}</td>
                    <td style="padding:4px 8px;">${_claudeEsc(t.transactionType || '')}</td>
                    <td style="padding:4px 8px;text-align:right;color:${(t.commissionAmount || 0) < 0 ? '#dc2626' : '#15803d'};font-weight:600;">$${(t.commissionAmount || 0).toFixed(2)}</td>
                </tr>`).join('')}
            </table></div>
        </div>`;
    });
    res.innerHTML = html;
}

async function agentAiApply(idx) {
    const stmt = _agentAi.statements[idx];
    if (!stmt) return;
    if (_agentAi.guard && _agentAi.guard.blocking && !_agentAi.guard.cleared) {
        alert('Saving is locked: these look like carrier (agency-wide) statements or include other agents\' clients. Choose an option in the warning at the top.');
        return;
    }
    const btn = document.getElementById('agentAiSave_' + idx);
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    // claudeAdminApplyStatement reads these to pick the month and to file the
    // original PDFs into the agent's month folder (AgentStmt_<agent>_<y>_<m>).
    csUploadTargetMonth = _agentAi.month;
    csUploadTargetAgent = _agentAi.agent;
    _claudeAdminLastPdfs = _agentAi.uploaded ? [] : _agentAi.pdfs.slice();   // upload the originals once, not per carrier
    try {
        await claudeAdminApplyStatement(stmt);
        _agentAi.uploaded = true;
        if (btn) { btn.textContent = '✓ Saved'; btn.style.background = '#6b7280'; }
    } catch (e) {
        if (btn) { btn.disabled = false; btn.textContent = '💾 Retry save'; }
        alert('Save failed: ' + e.message);
    }
}

// ── Agent Ledger: statement summary (expenses) + disbursements ─
// Per agent + month: the statement's own summary numbers (gross, royalty,
// expenses, cash payments owed, net) and a log of disbursements paid to the
// agent, each with date & time. Filled by the Agent Statement AI when the
// PDFs show them, and by hand with the Record Disbursement button.
(function ensureAgentLedgerSynced() {
    if (typeof SYNC_KEYS !== 'undefined' && !SYNC_KEYS.includes('agentLedger')) SYNC_KEYS.push('agentLedger');
})();
function _alStore() { try { return JSON.parse(localStorage.getItem('agentLedger')) || {}; } catch (e) { return {}; } }
function _alKey(agent, month) { return agent + '|' + month; }
function alGet(agent, month) {
    const r = _alStore()[_alKey(agent, month)];
    return { summary: (r && r.summary) || null, disbursements: (r && r.disbursements) || [] };
}
function alSave(agent, month, rec) {
    const s = _alStore();
    s[_alKey(agent, month)] = rec;
    localStorage.setItem('agentLedger', JSON.stringify(s));   // wrapped setItem mirrors to the cloud
}

function agentAiSaveSummary() {
    const sm = _agentAi.summaryBlock;
    if (!sm) return;
    const agent = _agentAi.agent, month = _agentAi.month;
    const rec = alGet(agent, month);
    rec.summary = {
        grossCommissions: Number(sm.grossCommissions) || 0,
        royalty: Number(sm.royalty) || 0,
        expenses: (sm.expenses || []).map(e => ({ label: String(e.label || ''), amount: Number(e.amount) || 0 })),
        cashPaymentsOwed: (sm.cashPaymentsOwed || []).map(c => ({
            client: String(c.client || ''), policy: String(c.policy || ''), carrier: String(c.carrier || ''),
            description: String(c.description || ''), swept: String(c.swept || ''), amount: Number(c.amount) || 0
        })),
        netToAgent: Number(sm.netToAgent) || 0,
        source: 'ai', updatedAt: new Date().toISOString()
    };
    // Disbursements the statement itself shows (October onward) — prefill the
    // log, skipping ones already recorded with the same amount and date.
    (sm.disbursements || []).forEach(d => {
        const amount = Number(d.amount) || 0;
        if (!amount) return;
        const at = d.date ? d.date + 'T12:00:00' : new Date().toISOString();
        const dup = rec.disbursements.some(x => Math.abs((Number(x.amount) || 0) - amount) < 0.005 && String(x.at).slice(0, 10) === String(at).slice(0, 10));
        if (!dup) rec.disbursements.push({ amount, at, method: String(d.method || 'Per statement'), note: String(d.reference || ''), source: 'ai', recordedAt: new Date().toISOString() });
    });
    alSave(agent, month, rec);
    const btn = document.getElementById('agentAiSaveSummaryBtn');
    if (btn) { btn.disabled = true; btn.textContent = '✓ Saved'; btn.style.background = '#6b7280'; }
    if (typeof csViewMonth !== 'undefined' && csViewMonth === month) csRenderAgentDash(month);
}

// ── Record Disbursement (manual) ──────────────────────────────
function openCsDisbModal() {
    if (!csViewAgent || csViewAgent === '__ALL__' || !csViewMonth) return;
    const t = document.getElementById('csDisbTitle');
    if (t) t.textContent = _csAgentLabel(csViewAgent) + ' · ' + csViewMonth;
    const dt = document.getElementById('csDisbWhen');
    if (dt) { const n = new Date(); n.setMinutes(n.getMinutes() - n.getTimezoneOffset()); dt.value = n.toISOString().slice(0, 16); }
    const a = document.getElementById('csDisbAmount'); if (a) a.value = '';
    const nt = document.getElementById('csDisbNote'); if (nt) nt.value = '';
    document.getElementById('csDisbModal').classList.add('active');
}
function closeCsDisbModal() { document.getElementById('csDisbModal').classList.remove('active'); }
function csDisbSave() {
    const amount = parseFloat(document.getElementById('csDisbAmount').value);
    if (!amount || isNaN(amount)) { alert('Enter the disbursed amount.'); return; }
    const when = document.getElementById('csDisbWhen').value;
    const at = when ? new Date(when).toISOString() : new Date().toISOString();
    const method = document.getElementById('csDisbMethod').value;
    const note = (document.getElementById('csDisbNote').value || '').trim();
    const rec = alGet(csViewAgent, csViewMonth);
    rec.disbursements.push({ amount, at, method, note, source: 'manual', recordedAt: new Date().toISOString() });
    alSave(csViewAgent, csViewMonth, rec);
    if (window.UIBAudit) UIBAudit.log('agent_disbursement_recorded', csViewAgent, { month: csViewMonth, amount, method });
    closeCsDisbModal();
    csRenderAgentDash(csViewMonth);
}
function csDisbDelete(i) {
    const rec = alGet(csViewAgent, csViewMonth);
    const d = rec.disbursements[i];
    if (!d) return;
    if (!confirm(`Delete the ${_csMoney(Number(d.amount) || 0)} disbursement of ${new Date(d.at).toLocaleString()}?`)) return;
    rec.disbursements.splice(i, 1);
    alSave(csViewAgent, csViewMonth, rec);
    csRenderAgentDash(csViewMonth);
}

function csNormalizeSheetName(name) {
    const MONTHS = {
        jan:'January', feb:'February', mar:'March', marz:'March',
        apr:'April', may:'May', jun:'June', jul:'July',
        aug:'August', sept:'September', sep:'September',
        oct:'October', nov:'November', dec:'December'
    };
    const clean = name.trim();

    // "Jan25" / "Feb25"
    let m = clean.match(/^([A-Za-z]+)\s*(\d{2})$/);
    if (m) {
        const mo = MONTHS[m[1].toLowerCase()];
        if (mo) return `${mo} ${parseInt(m[2]) < 50 ? 2000 + parseInt(m[2]) : 1900 + parseInt(m[2])}`;
    }
    // "April 26" / "Oct 25"
    m = clean.match(/^([A-Za-z]+)\s+(\d{2})$/);
    if (m) {
        const mo = MONTHS[m[1].toLowerCase()];
        if (mo) return `${mo} ${parseInt(m[2]) < 50 ? 2000 + parseInt(m[2]) : 1900 + parseInt(m[2])}`;
    }
    // "Jun 2023" / "Jan 2024"
    m = clean.match(/^([A-Za-z]+)\s+(\d{4})$/);
    if (m) {
        const mo = MONTHS[m[1].toLowerCase()];
        if (mo) return `${mo} ${m[2]}`;
    }
    return clean;
}

function previewCSSheet() {
    const sheetName = document.getElementById('csSheetSelect').value;
    const previewArea = document.getElementById('csPreviewArea');
    const importBtn = document.getElementById('csImportBtn');

    if (!sheetName || !csCurrentWorkbook) {
        previewArea.style.display = 'none';
        if (importBtn) { importBtn.disabled = true; importBtn.style.opacity = '0.5'; }
        csParsedPreview = null;
        return;
    }

    const ws = csCurrentWorkbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
    const parsed = csParseSheetRows(rows);
    csParsedPreview = { sheetName, ...parsed };

    // Info bar
    const carrierList = Object.keys(parsed.carrierTotals);
    document.getElementById('csPreviewInfo').innerHTML =
        `<strong>${parsed.entries.length} entries</strong> across <strong>${carrierList.length} carriers</strong> &nbsp;|&nbsp; ` +
        `Gross Commission: <strong style="color:#059669;">$${parsed.grossTotal.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong>`;

    // Carrier breakdown preview table
    const tbl = document.getElementById('csPreviewTable');
    tbl.innerHTML =
        `<thead><tr style="background:var(--gray-50);">
            <th style="padding:7px 12px;text-align:left;font-size:12px;font-weight:600;">Carrier</th>
            <th style="padding:7px 12px;text-align:center;font-size:12px;font-weight:600;">Policies</th>
            <th style="padding:7px 12px;text-align:right;font-size:12px;font-weight:600;">Commission</th>
         </tr></thead>` +
        `<tbody>${carrierList.map(c => {
            const cnt = parsed.entries.filter(e => e.carrier === c).length;
            const tot = parsed.carrierTotals[c];
            return `<tr style="border-bottom:1px solid var(--gray-100);">
                <td style="padding:7px 12px;font-size:12px;">${c}</td>
                <td style="padding:7px 12px;text-align:center;font-size:12px;">${cnt}</td>
                <td style="padding:7px 12px;text-align:right;font-size:12px;font-weight:700;color:#059669;">
                    $${tot.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
                </td>
            </tr>`;
        }).join('')}</tbody>`;

    previewArea.style.display = 'block';
    if (importBtn) { importBtn.disabled = false; importBtn.style.opacity = '1'; }
}

function importSelectedSheet() {
    if (!csParsedPreview) { alert('Please select a month sheet first.'); return; }

    const { sheetName, entries, carrierTotals, grossTotal } = csParsedPreview;
    const monthLabel = csUploadTargetMonth || csNormalizeSheetName(sheetName);
    // From a month tile, add alongside that month's other statements
    // instead of replacing them.
    const stmtKey = csUploadTargetMonth ? `${monthLabel} — ${sheetName} (Excel)` : monthLabel;

    // Cross-reference with binder book to find agent matches
    const binder = JSON.parse(localStorage.getItem('binderData')) || [];
    entries.forEach(entry => {
        if (!entry.policyNumber) return;
        const pn = entry.policyNumber.trim().replace(/\s+/g, '').toUpperCase();
        const hit = binder.find(b => {
            const bp = (b.policyNumber || b.binderNumber || '').toString().trim().replace(/\s+/g, '').toUpperCase();
            return bp && bp === pn;
        });
        if (hit) entry.agentMatch = hit.agent || null;
    });

    commissionStatements[stmtKey] = {
        month: monthLabel,
        sheetName,
        uploadedAt: new Date().toISOString(),
        entries,
        carrierTotals,
        grossTotal,
        entryCount: entries.length
    };

    saveCommissionStatements();
    closeCommissionUploadModal();
    csCurrentMonthKey = monthLabel;
    if (csUploadTargetMonth && csViewAgent) csViewMonth = monthLabel;
    // Keep the original spreadsheet in that agent's month folder.
    if (csUploadTargetAgent && csUploadSourceFile) {
        const [mn, yr] = monthLabel.split(' ');
        binderCloudUpload(csUploadSourceFile, 'AgentStmt_' + csUploadTargetAgent + '_' + yr + '_' + mn, 'Commission Statement')
            .then(() => { csLoadAgentFileCounts(); csLoadAgentFileList(); })
            .catch(e => console.warn('Could not keep the spreadsheet copy:', e));
    }
    csUploadTargetMonth = null; csUploadTargetAgent = null; csUploadSourceFile = null;
    loadCommissionStatementsList();
}

// ── Sheet Parser (April 26 format) ────────────────────────────
// Confirmed column map from April 26 sheet:
//  col[0]  = Carrier section header ('Progressive','Infinity','United','National G','Ocean','Amwins')
//  col[1]  = Client Name
//  col[2]  = Status   (Active / Renewed / null)
//  col[3]  = Transaction (New / Renewal / End / Canc)
//  col[4]  = Line of Business
//  col[5]  = Carrier full name — null on End/Canc rows, inherit currentCarrier
//  col[6]  = Down Payment
//  col[8]  = Payment Type
//  col[9]  = Base Premium (null on renewal rows → fall back to col[10])
//  col[10] = Written Premium
//  col[11] = Term (6 or 12)
//  col[13] = Policy Number
//  col[14] = Commission Rate (0.10, 0.12, 0.14…)
//  col[15] = Commission Amount  ← key field
//  col[16] = Subtotal label on summary rows ('New', 'Ren/Adj') → skip those rows
function csParseSheetRows(rows) {
    const entries       = [];
    const carrierTotals = {};
    let currentCarrier  = '';

    for (const row of rows) {
        if (!row || row.length < 16) continue;

        // ── Carrier section header ──────────────────────────────
        // col[0] non-empty string AND col[1] is null OR 'Client Name'
        if (row[0] && typeof row[0] === 'string' && row[0].trim() &&
            (!row[1] || row[1].toString().trim().toLowerCase() === 'client name')) {
            currentCarrier = row[0].trim();
            continue;
        }

        // ── Must have a client name in col[1] ────────────────────
        if (!row[1] || typeof row[1] !== 'string') continue;
        const clientName = row[1].trim();
        if (!clientName || clientName.toLowerCase() === 'client name') continue;

        // ── Skip subtotal / summary rows (col[16] is a string) ──
        if (row[16] && typeof row[16] === 'string') continue;

        // ── Commission must be a number in col[15] ───────────────
        if (typeof row[15] !== 'number') continue;

        // ── Resolve carrier ──────────────────────────────────────
        // If col[5] has a full name (most rows) use it AND update
        // currentCarrier so End/Canc rows that follow inherit it.
        if (row[5] && typeof row[5] === 'string' && row[5].trim()) {
            currentCarrier = row[5].trim();
        }

        // ── Normalize carrier abbreviations ──────────────────────
        const CARRIER_NORMALIZE = {
            'national g':       'National General',
            'national ge':      'National General',
            'national gen':     'National General',
            'natl general':     'National General',
            'natl gen':         'National General',
        };
        const _cn = (CARRIER_NORMALIZE[currentCarrier.toLowerCase()] || currentCarrier);
        currentCarrier = _cn;
        const carrier = currentCarrier;

        const entry = {
            clientName,
            status:         row[2]  ? row[2].toString().trim()  : '',
            transaction:    row[3]  ? row[3].toString().trim()  : '',
            lob:            row[4]  ? row[4].toString().trim()  : '',
            carrier,
            downPayment:    typeof row[6]  === 'number' ? row[6]  : 0,
            paymentType:    row[8]  ? row[8].toString().trim()  : '',
            basePremium:    typeof row[9]  === 'number' ? row[9]  : (typeof row[10] === 'number' ? row[10] : 0),
            writtenPremium: typeof row[10] === 'number' ? row[10] : 0,
            term:           typeof row[11] === 'number' ? row[11] : '',
            policyNumber:   row[13] != null ? row[13].toString().trim() : '',
            rate:           typeof row[14] === 'number' ? row[14] : 0,
            commission:     row[15],
            agentMatch:     null
        };

        entries.push(entry);
        if (!carrierTotals[carrier]) carrierTotals[carrier] = 0;
        carrierTotals[carrier] += row[15];
    }

    const grossTotal = entries.reduce((s, e) => s + e.commission, 0);
    return { entries, carrierTotals, grossTotal };
}

// ── Month combining ───────────────────────────────────────────
// Statements are stored per upload (Excel per month, AI per carrier —
// e.g. "June 2026 — Kemper Auto (AI)"). The UI shows ONE tab per month,
// with every carrier's statement combined into a single view.

// True month label ("June 2026") for a stored statement key.
function csMonthOf(key) {
    const stmt = commissionStatements[key];
    const label = stmt && stmt.month ? String(stmt.month) : String(key);
    const m = label.trim().match(/^([A-Za-z]+)\s+(\d{4})/);
    if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2];
    return label.split(' — ')[0].trim();
}

// Every stored statement key contributing to a month.
function csKeysForMonth(monthLabel) {
    return Object.keys(commissionStatements).filter(k => csMonthOf(k) === monthLabel);
}

// Virtual statement combining all carriers' statements for a month.
function csGetCombined(monthLabel) {
    // Backward compat: allow passing a raw storage key directly.
    const keys = csKeysForMonth(monthLabel);
    if (!keys.length) return commissionStatements[monthLabel] || null;
    if (keys.length === 1) return commissionStatements[keys[0]];

    const combined = {
        month: monthLabel,
        sheetName: `${keys.length} statements combined`,
        uploadedAt: null,
        entries: [], carrierTotals: {}, grossTotal: 0, entryCount: 0,
        documents: [], sources: keys
    };
    keys.forEach(k => {
        const s = commissionStatements[k];
        (s.entries || []).forEach(e => combined.entries.push(e));
        Object.entries(s.carrierTotals || {}).forEach(([c, t]) => {
            combined.carrierTotals[c] = parseFloat(((combined.carrierTotals[c] || 0) + (parseFloat(t) || 0)).toFixed(2));
        });
        combined.grossTotal += parseFloat(s.grossTotal) || 0;
        (s.documents || []).forEach(d => combined.documents.push(d));
        if (s.uploadedAt && (!combined.uploadedAt || s.uploadedAt > combined.uploadedAt)) combined.uploadedAt = s.uploadedAt;
    });
    combined.grossTotal = parseFloat(combined.grossTotal.toFixed(2));
    combined.entryCount = combined.entries.length;
    return combined;
}

// ── List & Detail Views ───────────────────────────────────────
function loadCommissionStatementsList() {
    const emptyEl  = document.getElementById('csEmptyState');
    const detailEl = document.getElementById('csDetail');
    const monthSel = document.getElementById('csMonthSelect');

    // One entry per month — all carriers combined.
    const months = [...new Set(Object.keys(commissionStatements).map(csMonthOf))];

    if (!months.length) {
        emptyEl.style.display  = 'block';
        detailEl.style.display = 'none';
        if (monthSel) { monthSel.innerHTML = ''; monthSel.style.display = 'none'; }
        return;
    }

    emptyEl.style.display = 'none';

    // Sort months chronologically
    const MO_IDX = {january:1,february:2,march:3,april:4,may:5,june:6,july:7,august:8,september:9,october:10,november:11,december:12};
    months.sort((a, b) => {
        const parse = s => { const p = s.split(' '); return parseInt(p[1] || 0)*13 + (MO_IDX[p[0].toLowerCase()] || 0); };
        return parse(a) - parse(b);
    });

    // Normalize a stale/raw-key selection to its month label.
    if (csCurrentMonthKey && !months.includes(csCurrentMonthKey)) {
        csCurrentMonthKey = commissionStatements[csCurrentMonthKey] ? csMonthOf(csCurrentMonthKey) : null;
    }
    if (!csCurrentMonthKey || !months.includes(csCurrentMonthKey)) {
        csCurrentMonthKey = months[months.length - 1];
    }

    // Compact month picker in the header (replaces the old tab row).
    if (monthSel) {
        monthSel.style.display = '';
        monthSel.innerHTML = months.map(m => {
            const nSrc = csKeysForMonth(m).length;
            return `<option value="${m.replace(/"/g,'&quot;')}" ${m === csCurrentMonthKey ? 'selected' : ''}>📅 ${m}${nSrc > 1 ? ` (${nSrc} statements)` : ''}</option>`;
        }).join('');
    }

    // The header month picker is replaced by the agent → month cards.
    if (monthSel) monthSel.style.display = 'none';
    csRenderAgentView();
}

// ── Agent cards → months → statement ─────────────────────────
// Pick an agent, then a month, and see only that agent's statement for
// that month. "Agency overview" keeps the full all-agent view.
const CS_MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];
let csViewAgent = null;      // null = agent cards; '__ALL__' = agency overview; else agent key
let csViewYear = null;
let csViewMonth = null;

function _csMoney(n) {
    return '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// agent key -> { agent, total, count, months: { 'July 2026': { total, count } } }
function _csAgentsAcrossMonths() {
    const months = [...new Set(Object.keys(commissionStatements).map(csMonthOf))];
    const agents = {};
    const all = { agent: '__ALL__', total: 0, count: 0, months: {} };
    months.forEach(m => {
        const stmt = csGetCombined(m);
        if (!stmt) return;
        _csGroupByAgent(stmt).forEach(g => {
            const a = agents[g.agent] || (agents[g.agent] = { agent: g.agent, total: 0, count: 0, months: {} });
            a.total += g.total; a.count += g.entries.length;
            a.months[m] = { total: g.total, count: g.entries.length };
        });
        all.total += stmt.grossTotal || 0; all.count += stmt.entries.length;
        all.months[m] = { total: stmt.grossTotal || 0, count: stmt.entries.length };
    });
    // Every agent on the roster gets a card, even with no commissions yet.
    (typeof getAllAgents === 'function' ? getAllAgents() : []).forEach(name => {
        if (name && !agents[name]) agents[name] = { agent: name, total: 0, count: 0, months: {} };
    });
    const list = Object.values(agents).sort((a, b) => {
        if (a.agent === '__UNASSIGNED__') return 1;
        if (b.agent === '__UNASSIGNED__') return -1;
        return a.agent.localeCompare(b.agent);
    });
    return { list, all };
}

function _csYearOf(label) { return parseInt(String(label).split(' ')[1], 10); }

function csRenderAgentView() {
    const box = document.getElementById('csAgentView');
    const detail = document.getElementById('csDetail');
    if (!box) return;
    // The Max AI Analyst chat box sits right under the agent cards / month tiles.
    // Park it outside this box while the layout is redrawn so the chat is kept.
    if (window.UIBCommAI && UIBCommAI.park) UIBCommAI.park();
    const { list, all } = _csAgentsAcrossMonths();
    const info = csViewAgent === '__ALL__' ? all : list.find(a => a.agent === csViewAgent);
    if (csViewAgent && !info) { csViewAgent = null; csViewMonth = null; }

    if (!csViewAgent) {
        detail.style.display = 'none';
        const card = a => {
            const unassigned = a.agent === '__UNASSIGNED__', agency = a.agent === '__ALL__';
            const name = agency ? '🏢 Agency overview' : unassigned ? '⚠️ Unassigned' : a.agent;
            const nMonths = Object.keys(a.months).length;
            return `<button class="cs-agent-card" onclick="csOpenAgent('${a.agent.replace(/'/g, "\\'")}')"
                style="${unassigned ? 'background:#fffbeb;border-color:#fcd34d;' : agency ? 'background:#f8fafc;' : ''}">
                <div style="font-size:15px;font-weight:800;color:${unassigned ? '#92400e' : 'var(--navy)'};">${_claudeEsc(name)}</div>
                <div style="font-size:18px;font-weight:800;margin-top:8px;color:${a.total >= 0 ? '#059669' : '#dc2626'};">${_csMoney(a.total)}</div>
                <div style="font-size:11.5px;color:var(--gray-500);margin-top:2px;">${nMonths} month${nMonths !== 1 ? 's' : ''} · ${a.count} transactions</div>
            </button>`;
        };
        box.innerHTML = `<h4 style="font-size:14px;font-weight:700;color:var(--navy);margin:0 0 10px;">Choose an agent</h4>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;">
                ${list.map(card).join('')}${card(all)}
            </div>
            <div id="commAnSlot"></div>`;
        if (window.UIBCommAI && UIBCommAI.place) UIBCommAI.place();
        return;
    }

    const labels = Object.keys(info.months);
    const years = [...new Set(labels.map(_csYearOf))].sort((a, b) => b - a);
    if (!years.length) years.push(new Date().getFullYear());
    if (!csViewYear || !years.includes(csViewYear)) csViewYear = years[0];
    const name = csViewAgent === '__ALL__' ? '🏢 Agency overview' : _csAgentLabel(csViewAgent);

    const monthBtns = CS_MONTH_NAMES.map(mn => {
        const label = mn + ' ' + csViewYear;
        let d = info.months[label];
        if (csViewAgent !== '__ALL__' && _specialRuleApplies(csViewAgent, label)) {
            // Flat-fee agent: the card shows the flat statement, not carrier statements.
            const r = _specialCommissionRows(csViewAgent, label);
            const n = r.rows.filter(x => !x.monthly).reduce((t, x) => t + x.count, 0);
            d = r.total ? { total: r.total, count: n } : undefined;
        }
        const on = label === csViewMonth;
        const ai = `<div style="margin-top:6px;"><button onclick="event.stopPropagation();openCommissionUploadModal('${label}')" title="Calculate commissions from a statement for ${label}"
            style="padding:3px 9px;border-radius:999px;border:1px solid ${on ? 'rgba(255,255,255,.5)' : '#fed7aa'};background:${on ? 'rgba(255,255,255,.15)' : '#fff7ed'};color:${on ? '#fff' : '#c2410c'};font-size:11px;font-weight:700;cursor:pointer;">✨ AI</button></div>`;
        const files = `<span id="csFileCount_${mn}" style="display:block;font-size:10.5px;font-weight:600;color:${on ? 'rgba(255,255,255,.85)' : '#1d4ed8'};min-height:13px;"></span>`;
        return `<div onclick="csOpenAgentMonth('${label}')" title="Open ${label}: statement files and commissions"
            style="padding:14px 10px;border-radius:12px;cursor:pointer;text-align:center;border:2px ${d || on ? 'solid' : 'dashed'} ${on ? '#1d4ed8' : 'var(--gray-200)'};
                   background:${on ? 'linear-gradient(135deg,#0d1f3c,#1d4ed8)' : '#fff'};color:${on ? '#fff' : (d ? 'var(--gray-700)' : 'var(--gray-400)')};font-weight:700;font-size:13.5px;">
            📅 ${mn}
            ${d ? `<span style="display:block;margin-top:4px;font-size:12px;font-weight:700;color:${on ? '#a7f3d0' : (d.total >= 0 ? '#059669' : '#dc2626')};">${_csMoney(d.total)}</span>
            <span style="display:block;font-size:10.5px;font-weight:600;color:${on ? 'rgba(255,255,255,.75)' : 'var(--gray-400)'};">${d.count} transactions</span>`
               : `<span style="display:block;margin-top:4px;font-size:11px;font-weight:600;">no commissions</span>`}
            ${files}${ai}
        </div>`;
    }).join('');

    box.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
            <button class="btn-secondary btn-sm" onclick="csOpenAgent(null)">← All agents</button>
            <strong style="font-size:16px;color:var(--navy);">${_claudeEsc(name)}</strong>
            ${csViewMonth && csViewAgent !== '__ALL__' && info.months[csViewMonth] ? `<button class="btn-danger btn-sm" onclick="csClearAgentMonth()" title="Remove only this agent's calculated commissions for this month (statement files stay)">🗑 Clear ${_claudeEsc(csViewMonth)} commissions</button>` : ''}
            <span style="margin-left:auto;display:flex;gap:6px;">${years.map(y => `<button class="btn-sm ${y === csViewYear ? 'btn-primary' : 'btn-secondary'}" onclick="csSetViewYear(${y})">${y}</button>`).join('')}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">${monthBtns}</div>
        <div id="commAnSlot"></div>
        ${csViewMonth ? `
        <div id="csAgentFilesPanel" style="margin-top:16px;border:1px solid var(--gray-200);border-radius:12px;padding:14px 16px;background:#fff;">
            <h4 style="margin:0 0 10px;font-size:14px;color:var(--navy);">📁 ${_claudeEsc(name)} · ${_claudeEsc(csViewMonth)} — statement files</h4>
            <div ondragover="event.preventDefault();this.style.borderColor='#1d4ed8';this.style.background='#eff6ff';"
                 ondragleave="this.style.borderColor='var(--gray-200)';this.style.background='#fafbfc';"
                 ondrop="event.preventDefault();this.style.borderColor='var(--gray-200)';this.style.background='#fafbfc';csAgentFilesUpload(event.dataTransfer.files)"
                 style="border:2px dashed var(--gray-200);border-radius:12px;padding:18px;text-align:center;margin-bottom:12px;background:#fafbfc;">
                <div style="font-size:28px;">📎</div>
                <p style="font-size:13px;color:var(--gray-500);margin:6px 0 10px;">Drop commission statements here (PDF or spreadsheet). They are kept only for ${_claudeEsc(name)} in ${_claudeEsc(csViewMonth)}.</p>
                <input type="file" id="csAgentFileInput" multiple accept="application/pdf,.pdf,.xlsx,.xls,.csv" style="display:none;" onchange="csAgentFilesUpload(this.files);this.value='';">
                <button class="btn-primary btn-sm" onclick="document.getElementById('csAgentFileInput').click()">⬆ Choose Files</button>
                <span id="csAgentFileStatus" style="display:block;margin-top:8px;font-size:12.5px;color:var(--gray-500);"></span>
            </div>
            <div id="csAgentFileList"></div>
        </div>
        <div id="csAgentDash"></div>` : ''}`;
    if (window.UIBCommAI && UIBCommAI.place) UIBCommAI.place();
    csLoadAgentFileCounts();
    if (csViewMonth) csLoadAgentFileList();
    if (csViewMonth) csRenderAgentDash(csViewMonth);

    if (!csViewMonth || !info.months[csViewMonth]) { detail.style.display = 'none'; return; }
    csCurrentMonthKey = csViewMonth;
    detail.classList.toggle('cs-agent-mode', csViewAgent !== '__ALL__');
    if (csViewAgent !== '__ALL__') csSelectedAgentKey = csViewAgent;
    renderCSMonthDetail(csViewMonth);
    if (csViewAgent !== '__ALL__') {
        // Panel header: this agent's numbers, not the whole agency's.
        const ents = (csGetCombined(csViewMonth).entries || []).filter(e => (e.agentMatch || '__UNASSIGNED__') === csViewAgent);
        const tot = ents.reduce((t, e) => t + (e.commission || 0), 0);
        const chip = (l, v, c) => `<span style="background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);border-radius:8px;padding:4px 12px;font-size:11.5px;display:inline-flex;gap:6px;align-items:baseline;"><span style="opacity:.75;">${l}</span><strong style="font-size:13px;${c ? 'color:' + c + ';' : ''}">${v}</strong></span>`;
        const statsEl = document.getElementById('csAgentPanelStats');
        if (statsEl) statsEl.innerHTML =
            chip('Commission', _csMoney(tot), tot >= 0 ? '#6ee7b7' : '#fca5a5') +
            chip('Transactions', ents.length) +
            chip('Carriers', new Set(ents.map(e => e.carrier).filter(Boolean)).size) +
            chip('New', ents.filter(e => /^new/i.test((e.transaction || '').trim())).length) +
            chip('Renewals', ents.filter(e => /renew/i.test(e.transaction || '')).length);
        const monthEl = document.getElementById('csAgentPanelMonth');
        if (monthEl) monthEl.textContent = '— ' + _csAgentLabel(csViewAgent) + ' · ' + csViewMonth;
    }
}

// Remove one agent's calculated commissions for one month, across every
// carrier statement of that month. Uploaded PDFs are not touched.
async function csClearAgentMonth() {
    if (!isAgentAdmin()) { alert('Only administrators can clear commissions.'); return; }
    const agent = csViewAgent, month = csViewMonth;
    if (!agent || agent === '__ALL__' || !month) return;
    const keyOf = e => e.agentMatch || '__UNASSIGNED__';
    const keys = csKeysForMonth(month);
    const n = keys.reduce((t, k) => t + ((commissionStatements[k].entries || []).filter(e => keyOf(e) === agent).length), 0);
    if (!n) { alert('Nothing to clear.'); return; }
    if (!confirm(`Clear ${n} commission transaction${n !== 1 ? 's' : ''} for ${_csAgentLabel(agent)} in ${month}?\n\nOnly the calculated numbers are removed. The PDFs in Documents stay.`)) return;
    keys.forEach(k => {
        const st = commissionStatements[k];
        st.entries = (st.entries || []).filter(e => keyOf(e) !== agent);
        if (!st.entries.length) { delete commissionStatements[k]; return; }
        const ct = {};
        st.entries.forEach(e => { if (e.carrier) ct[e.carrier] = parseFloat(((ct[e.carrier] || 0) + (e.commission || 0)).toFixed(2)); });
        st.carrierTotals = ct;
        st.grossTotal = parseFloat(st.entries.reduce((t, e) => t + (e.commission || 0), 0).toFixed(2));
        st.entryCount = st.entries.length;
        if (st.agentTotals) delete st.agentTotals[agent];
    });
    localStorage.setItem('commissionStatements', JSON.stringify(commissionStatements));
    const res = await _csSaveStatementsCloud();
    if (window.UIBAudit) UIBAudit.log('commission_agent_month_cleared', agent, { month, transactions: n });
    csViewMonth = null;
    loadCommissionStatementsList();
    alert(res.ok ? `Cleared ${n} transaction${n !== 1 ? 's' : ''} for ${_csAgentLabel(agent)} in ${month}. Every device will see it after its next sync.`
                 : `Cleared on this device, but the cloud refused the change (${res.why}). Other devices still show the old numbers, and this device will get them back on its next sync. Send Claude this message.`);
}

// Saves statements to Supabase and says why when it fails.
async function _csSaveStatementsCloud() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
            method: 'POST',
            headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates' }),
            body: JSON.stringify([{ key: 'commissionStatements', value: commissionStatements, updated_at: new Date().toISOString() }])
        });
        if (res.ok) return { ok: true };
        let t = ''; try { t = (await res.text()).slice(0, 120); } catch (e) {}
        return { ok: false, why: 'HTTP ' + res.status + (t ? ': ' + t : '') };
    } catch (e) { return { ok: false, why: String(e && e.message || e) }; }
}

// ── Month dashboard (glass cards) ─────────────────────────────
// Shown under an agent's month files: what the statements for that month
// say, at a glance. Reads the same calculated entries as the table below.
// Binder Book palette: blues from the header, with green/amber accents.
const CS_DASH_COLORS = ['#1d4ed8', '#0ea5e9', '#10b981', '#f59e0b', '#3b82f6', '#14b8a6', '#d97706', '#6366f1'];

// Statement-summary + disbursements panels for one agent's month, from the
// agent ledger. Inline styles only, so they render with or without the
// dashboard's stylesheet.
function _csLedgerPanelsHtml(month) {
    if (!csViewAgent || csViewAgent === '__ALL__' || !month) return '';
    const led = alGet(csViewAgent, month);
    const esc = _claudeEsc;
    const money = n => (Number(n) < 0 ? '-' : '') + _csMoney(Math.abs(Number(n) || 0));
    const P = 'background:rgba(255,255,255,.72);border:1px solid rgba(29,78,216,.14);border-radius:16px;box-shadow:0 6px 20px rgba(13,31,60,.07), inset 0 1px 0 #fff;padding:16px;margin-top:12px;';
    const T = 'font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:#1d4ed8;font-weight:800;margin-bottom:12px;';
    const row = (l, v, opts) => `<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #eef2f7;font-size:12.5px;${(opts || {}).bold ? 'font-weight:800;font-size:13.5px;border-bottom:none;border-top:2px solid #0d1f3c;margin-top:2px;' : ''}">
        <span>${l}</span><strong style="color:${(opts || {}).color || (Number((opts || {}).raw) < 0 ? '#dc2626' : '#0d1f3c')};">${v}</strong></div>`;
    let html = '';
    const sm = led.summary;
    if (sm) {
        const cash = sm.cashPaymentsOwed || [];
        const cashTot = cash.reduce((t, c) => t + (Number(c.amount) || 0), 0);
        html += `<div style="${P}">
            <div style="${T}">Statement summary — expenses &amp; net ${sm.source === 'ai' ? '<span style="font-size:10px;background:#ede9fe;color:#6d28d9;border-radius:999px;padding:2px 8px;margin-left:6px;">✨ from statement</span>' : ''}</div>
            ${row('Gross commissions', money(sm.grossCommissions), { raw: sm.grossCommissions, color: '#059669' })}
            ${row('Royalty', money(sm.royalty), { raw: sm.royalty })}
            ${(sm.expenses || [])
                // The statement lists Cash Payments Owed among the expenses AND
                // the ledger keeps its itemized detail — render only the
                // itemized row below so the same deduction never shows twice.
                .filter(e => !(cash.length && /cash/i.test(e.label || '')))
                .map(e => row(esc(e.label), money(e.amount), { raw: e.amount })).join('')}
            ${cash.length ? `<details style="border-bottom:1px solid #eef2f7;"><summary style="display:flex;justify-content:space-between;padding:7px 0;font-size:12.5px;cursor:pointer;list-style:none;">
                <span>Cash payments owed <span style="color:#94a3b8;">(${cash.length} items — click for detail)</span></span><strong style="color:#dc2626;">${money(-Math.abs(cashTot))}</strong></summary>
                ${cash.map(c => `<div style="display:flex;justify-content:space-between;padding:4px 0 4px 16px;font-size:11.5px;color:#475569;">
                    <span>${esc(c.client)}${c.carrier ? ' · ' + esc(c.carrier) : ''}${c.swept ? ' · swept ' + esc(c.swept) : ''}</span><span>${money(c.amount)}</span></div>`).join('')}</details>` : ''}
            ${row('Net to ' + esc(_csAgentLabel(csViewAgent)), money(sm.netToAgent), { bold: true, color: Number(sm.netToAgent) >= 0 ? '#059669' : '#dc2626' })}
        </div>`;
    }
    const disb = led.disbursements || [];
    const dTot = disb.reduce((t, d) => t + (Number(d.amount) || 0), 0);
    const remaining = sm ? (Number(sm.netToAgent) || 0) - dTot : null;
    html += `<div style="${P}">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
            <div style="${T}margin-bottom:0;">Disbursements</div>
            <button class="btn-primary btn-sm" onclick="openCsDisbModal()">💸 Record disbursement</button>
        </div>
        ${disb.length ? disb.map((d, i) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid #eef2f7;font-size:12.5px;">
                <span>💸 <strong>${money(d.amount)}</strong> · ${new Date(d.at).toLocaleString()} · ${esc(d.method || '')}${d.note ? ' · ' + esc(d.note) : ''}
                    ${d.source === 'ai' ? '<span style="font-size:10px;background:#ede9fe;color:#6d28d9;border-radius:999px;padding:1px 7px;margin-left:4px;">✨ from statement</span>' : ''}</span>
                <button onclick="csDisbDelete(${i})" title="Delete" style="border:none;background:none;color:#dc2626;cursor:pointer;font-size:13px;">🗑️</button>
            </div>`).join('')
        : '<div style="font-size:12.5px;color:#94a3b8;padding:4px 0;">No disbursements recorded for this month yet.</div>'}
        ${disb.length ? row('Total disbursed', money(dTot), { color: '#1d4ed8' }) : ''}
        ${remaining !== null ? row('Balance owed to ' + esc(_csAgentLabel(csViewAgent)), money(remaining), { bold: true, color: remaining > 0.004 ? '#d97706' : '#059669' }) : ''}
    </div>`;
    return html;
}

const CS_DASH_CSS = `
    <style>
        .cs-dash { margin-top:16px; padding:22px; border-radius:20px; position:relative; overflow:hidden;
            background: radial-gradient(900px 360px at 0% 0%, rgba(29,78,216,.10) 0%, transparent 60%),
                        radial-gradient(800px 380px at 100% 100%, rgba(56,189,248,.10) 0%, transparent 60%), #ffffff;
            color:#0d1f3c; border:1px solid #e5e7eb; box-shadow: 0 10px 30px rgba(13,31,60,.08); }
        .cs-dash h4 { margin:0; font-size:15px; font-weight:800; color:#0d1f3c; letter-spacing:.2px; }
        .cs-glass { background: rgba(255,255,255,.72); border:1px solid rgba(29,78,216,.14); border-radius:16px;
            backdrop-filter: blur(14px) saturate(140%); -webkit-backdrop-filter: blur(14px) saturate(140%);
            box-shadow: 0 6px 20px rgba(13,31,60,.07), inset 0 1px 0 #fff; }
        .cs-kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin:14px 0; }
        .cs-kpi { padding:14px 16px; }
        .cs-kpi-label { font-size:11px; text-transform:uppercase; letter-spacing:.8px; color:#64748b; font-weight:700; }
        .cs-kpi-value { font-size:24px; font-weight:800; color:#0d1f3c; margin-top:4px; }
        .cs-kpi-sub { font-size:11.5px; color:#94a3b8; margin-top:2px; }
        .cs-dash-row { display:grid; grid-template-columns: 1.3fr 1fr; gap:12px; }
        @media (max-width: 900px) { .cs-dash-row { grid-template-columns: 1fr; } }
        .cs-panel { padding:16px; }
        .cs-panel-title { font-size:12px; text-transform:uppercase; letter-spacing:.8px; color:#1d4ed8; font-weight:800; margin-bottom:12px; }
        .cs-bar { display:grid; grid-template-columns: 150px 1fr 90px; gap:10px; align-items:center; font-size:12.5px; margin:8px 0; }
        .cs-bar-track { height:10px; border-radius:999px; background:#e8eefb; overflow:hidden; }
        .cs-bar-fill { height:100%; border-radius:999px; }
        .cs-legend { display:flex; flex-direction:column; gap:7px; font-size:12.5px; }
        .cs-dot { width:10px; height:10px; border-radius:50%; display:inline-block; margin-right:8px; }
        .cs-client { display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid #eef2f7; font-size:12.5px; }
        .cs-client:last-child { border-bottom:none; }
    </style>`;

// Dashboard from the statement summary alone (agent ledger), for months
// where only the summary was saved: gross, deductions, net, disbursed,
// balance, and where the money went.
// ── Detailed statement: every transaction for one agent & month ─
// Insured, policy #, carrier, transaction and commission (negatives in
// red), filterable by company and searchable. Read-only; works for agents
// (their own month) and admins (whichever agent the dashboard shows).
let _csDetail = { month: null, agent: null, carrier: '', q: '', sign: '' };

function csOpenDetailStatement(month) {
    _csDetail = { month, agent: csViewAgent, carrier: '', q: '', sign: '' };
    let m = document.getElementById('csDetailModal');
    if (!m) {
        m = document.createElement('div');
        m.id = 'csDetailModal';
        m.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(13,31,60,.45);display:flex;align-items:flex-start;justify-content:center;padding:4vh 12px;overflow-y:auto;';
        m.onclick = e => { if (e.target === m) m.remove(); };
        document.body.appendChild(m);
    }
    _csRenderDetail();
}

function _csDetailEntries() {
    const stmt = csGetCombined(_csDetail.month);
    return ((stmt && stmt.entries) || []).filter(e => _csDetail.agent === '__ALL__' || (e.agentMatch || '__UNASSIGNED__') === _csDetail.agent);
}

function _csRenderDetail() {
    const m = document.getElementById('csDetailModal');
    if (!m) return;
    const esc = _claudeEsc, money = n => (n < 0 ? '-' : '') + _csMoney(Math.abs(n));
    const all = _csDetailEntries();
    const f = _csDetail;
    const carriers = [...new Set(all.map(e => e.carrier).filter(Boolean))].sort();
    const rows = all.filter(e =>
        (!f.carrier || e.carrier === f.carrier) &&
        (!f.sign || (f.sign === 'neg' ? (Number(e.commission) || 0) < 0 : (Number(e.commission) || 0) >= 0)) &&
        (!f.q || (String(_csClientName(e)) + ' ' + (e.policyNumber || '')).toLowerCase().includes(f.q.toLowerCase())))
        .sort((a, b) => String(_csClientName(a)).localeCompare(String(_csClientName(b))));
    const tot = rows.reduce((t, e) => t + (Number(e.commission) || 0), 0);
    const neg = rows.filter(e => (Number(e.commission) || 0) < 0).reduce((t, e) => t + (Number(e.commission) || 0), 0);
    const name = f.agent === '__ALL__' ? 'Agency' : _csAgentLabel(f.agent);
    const sel = 'padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;';
    m.innerHTML = `<div style="background:#fff;border-radius:16px;width:min(1000px,100%);box-shadow:0 20px 60px rgba(13,31,60,.35);overflow:hidden;">
        <div style="background:linear-gradient(135deg,#0d1f3c,#1d4ed8);color:#fff;padding:14px 18px;display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:15px;">📄 ${esc(name)} · ${esc(f.month)} — detailed statement</strong>
            <button onclick="document.getElementById('csDetailModal').remove()" style="background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.4);color:#fff;border-radius:8px;padding:5px 12px;cursor:pointer;font-weight:700;">✕ Close</button>
        </div>
        <div style="padding:16px 18px;">
        ${all.length ? `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
                <input id="csDetQ" placeholder="🔍 Search insured or policy #" value="${esc(f.q)}" oninput="_csDetail.q=this.value;_csRenderDetailRows()" style="${sel}flex:1;min-width:200px;">
                <select onchange="_csDetail.carrier=this.value;_csRenderDetail()" style="${sel}"><option value="">All companies</option>${carriers.map(c => `<option ${c === f.carrier ? 'selected' : ''} value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
                <select onchange="_csDetail.sign=this.value;_csRenderDetail()" style="${sel}">
                    <option value="">Positive & negative</option><option value="pos" ${f.sign === 'pos' ? 'selected' : ''}>Positive only</option><option value="neg" ${f.sign === 'neg' ? 'selected' : ''}>Negative only</option></select>
            </div>
            <div id="csDetRows">${_csDetailRowsHtml(rows, tot, neg)}</div>`
        : `<p style="color:#64748b;font-size:13.5px;margin:6px 0;">No individual transactions are saved for ${esc(f.month)} yet — only the statement summary. When the statement is processed, save its transactions too and they will be listed here with the insured, policy number, company and commission.</p>`}
        </div></div>`;
    if (f.q) { const q = document.getElementById('csDetQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
}

function _csRenderDetailRows() {
    // Search only re-renders the table, so the search box keeps focus.
    const box = document.getElementById('csDetRows');
    if (!box) return;
    const f = _csDetail;
    const rows = _csDetailEntries().filter(e =>
        (!f.carrier || e.carrier === f.carrier) &&
        (!f.sign || (f.sign === 'neg' ? (Number(e.commission) || 0) < 0 : (Number(e.commission) || 0) >= 0)) &&
        (!f.q || (String(_csClientName(e)) + ' ' + (e.policyNumber || '')).toLowerCase().includes(f.q.toLowerCase())))
        .sort((a, b) => String(_csClientName(a)).localeCompare(String(_csClientName(b))));
    const tot = rows.reduce((t, e) => t + (Number(e.commission) || 0), 0);
    const neg = rows.filter(e => (Number(e.commission) || 0) < 0).reduce((t, e) => t + (Number(e.commission) || 0), 0);
    box.innerHTML = _csDetailRowsHtml(rows, tot, neg);
}

function _csDetailRowsHtml(rows, tot, neg) {
    const esc = _claudeEsc, money = n => (n < 0 ? '-' : '') + _csMoney(Math.abs(n));
    const th = 'padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#fff;background:#0d1f3c;';
    return `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr><th style="${th}">Insured</th><th style="${th}">Policy #</th><th style="${th}">Company</th><th style="${th}">Transaction</th><th style="${th}text-align:right;">Commission</th></tr></thead>
        <tbody>${rows.length ? rows.map((e, i) => { const c = Number(e.commission) || 0;
            return `<tr style="background:${i % 2 ? '#f8fafc' : '#fff'};${c < 0 ? 'background:#fef2f2;' : ''}">
                <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;">${esc(_csClientName(e) || '—')}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;font-family:monospace;color:#475569;">${esc(e.policyNumber || '—')}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;color:#1d4ed8;font-weight:600;">${esc(e.carrier || '—')}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;color:#64748b;">${esc(e.transaction || '—')}</td>
                <td style="padding:8px 10px;border-bottom:1px solid #eef2f7;text-align:right;font-weight:700;color:${c < 0 ? '#dc2626' : '#059669'};">${money(c)}</td></tr>`; }).join('')
            : '<tr><td colspan="5" style="padding:18px;text-align:center;color:#94a3b8;">No transactions match these filters.</td></tr>'}</tbody></table></div>
        <div style="display:flex;justify-content:flex-end;gap:18px;flex-wrap:wrap;margin-top:12px;font-size:13px;">
            <span>${rows.length} transaction${rows.length !== 1 ? 's' : ''}</span>
            <span>Negatives: <strong style="color:#dc2626;">${money(neg)}</strong></span>
            <span>Total: <strong style="color:${tot < 0 ? '#dc2626' : '#0d1f3c'};font-size:14px;">${money(tot)}</strong></span>
        </div>`;
}

function _csSummaryDashHtml(month) {
    if (!csViewAgent || csViewAgent === '__ALL__') return '';
    const led = alGet(csViewAgent, month), sm = led.summary;
    if (!sm) return '';
    const esc = _claudeEsc, num = v => Number(v) || 0;
    const DC = ['#1d4ed8', '#0ea5e9', '#f59e0b', '#6366f1', '#3b82f6', '#d97706', '#64748b'];   // never the net's green
    const money = n => (n < 0 ? '-' : '') + _csMoney(Math.abs(n));
    const gross = num(sm.grossCommissions), net = num(sm.netToAgent);
    const ded = [];
    if (num(sm.royalty)) ded.push({ k: 'Royalty', v: num(sm.royalty) });
    (sm.expenses || []).forEach(e => { if (num(e.amount)) ded.push({ k: e.label || 'Expense', v: num(e.amount) }); });
    // The statement may already list cash payments owed as an expense line;
    // only add the itemized total when it does not.
    const cash = (sm.cashPaymentsOwed || []).reduce((t, c) => t + num(c.amount), 0);
    if (cash && !ded.some(d => /cash\s*payment/i.test(d.k))) ded.push({ k: 'Cash payments owed', v: cash });
    ded.forEach(d => { d.abs = Math.abs(d.v); });
    ded.sort((x, y) => y.abs - x.abs);
    const dedTotal = ded.reduce((t, d) => t + d.abs, 0);
    const disbursed = (led.disbursements || []).reduce((t, d) => t + num(d.amount), 0);
    const balance = net - disbursed;
    const kpi = (label, value, sub, color) => `<div class="cs-glass cs-kpi"><div class="cs-kpi-label">${label}</div>
        <div class="cs-kpi-value" style="${color ? 'color:' + color : ''}">${value}</div>${sub ? `<div class="cs-kpi-sub">${sub}</div>` : ''}</div>`;
    const maxD = Math.max(...ded.map(d => d.abs), 1);
    // donut: net vs each deduction, share of gross
    const parts = [{ k: 'Net to agent', v: Math.max(net, 0) }].concat(ded.map(d => ({ k: d.k, v: d.abs })));
    const sum = parts.reduce((t, x) => t + x.v, 0) || 1, R = 54, C = 2 * Math.PI * R;
    let acc = 0;
    const arcs = parts.map((x, i) => { const len = x.v / sum * C;
        const seg = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${i === 0 ? '#10b981' : DC[(i - 1) % DC.length]}" stroke-width="18"
            stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 70 70)"><title>${esc(x.k)}: ${money(x.v)}</title></circle>`;
        acc += len; return seg; }).join('');
    const keep = gross ? (net / gross * 100) : 0;
    return `${CS_DASH_CSS}
    <div class="cs-dash">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <h4>✨ ${esc(_csAgentLabel(csViewAgent))} · ${esc(month)} dashboard</h4>
            <span style="display:flex;gap:8px;align-items:center;"><button class="btn-primary btn-sm" onclick="csOpenDetailStatement('${month}')">📄 Detailed statement</button>
            <span class="cs-glass" style="padding:5px 12px;font-size:12px;font-weight:700;color:#6d28d9;">✨ from the statement summary</span></span>
        </div>
        <div class="cs-kpis">
            ${kpi('Gross commissions', money(gross), 'before deductions', '#1d4ed8')}
            ${kpi('Deductions', money(-dedTotal), ded.length + ' item' + (ded.length !== 1 ? 's' : ''), dedTotal ? '#dc2626' : '')}
            ${kpi('Net to agent', money(net), keep.toFixed(1) + '% of gross', net >= 0 ? '#059669' : '#dc2626')}
            ${kpi('Disbursed', money(disbursed), (led.disbursements || []).length + ' payment' + ((led.disbursements || []).length !== 1 ? 's' : ''), '')}
            ${kpi('Balance owed', money(balance), balance > 0 ? 'still to pay' : 'paid in full', balance > 0 ? '#d97706' : '#059669')}
        </div>
        <div class="cs-dash-row">
            <div class="cs-glass cs-panel">
                <div class="cs-panel-title">Where the deductions went</div>
                ${ded.length ? ded.map((d, i) => `<div class="cs-bar">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(d.k)}">${esc(d.k)}</span>
                    <div class="cs-bar-track"><div class="cs-bar-fill" style="width:${(d.abs / maxD * 100).toFixed(1)}%;background:linear-gradient(90deg, ${DC[i % DC.length]}, rgba(255,255,255,.35));"></div></div>
                    <span style="text-align:right;font-weight:700;color:#dc2626;">${money(-d.abs)}</span></div>`).join('') : '<p style="color:#94a3b8;font-size:12.5px;">No deductions on this statement.</p>'}
            </div>
            <div class="cs-glass cs-panel" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;">
                <div>
                    <div class="cs-panel-title">Gross split</div>
                    <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Gross split">
                        <circle r="${R}" cx="70" cy="70" fill="none" stroke="#e8eefb" stroke-width="18"></circle>${arcs}
                        <text x="70" y="66" text-anchor="middle" fill="#0d1f3c" font-size="18" font-weight="800">${keep.toFixed(0)}%</text>
                        <text x="70" y="84" text-anchor="middle" fill="#64748b" font-size="10">kept</text>
                    </svg>
                </div>
                <div class="cs-legend" style="flex:1;min-width:150px;">
                    ${parts.map((x, i) => `<div style="display:flex;justify-content:space-between;gap:8px;"><span><span class="cs-dot" style="background:${i === 0 ? '#10b981' : DC[(i - 1) % DC.length]};"></span>${esc(x.k)}</span><strong>${money(i === 0 ? x.v : -x.v)}</strong></div>`).join('')}
                </div>
            </div>
        </div>
    </div>`;
}

function csRenderAgentDash(month, boxId) {
    const box = document.getElementById(boxId || 'csAgentDash');
    if (!box) return;
    if (month && csViewAgent && csViewAgent !== '__ALL__' && _specialRuleApplies(csViewAgent, month)) {
        // Flat-fee agent: show the flat statement (counts x fees + monthly items).
        box.innerHTML = `<div style="margin-top:16px;">${_specialCommissionHtml(csViewAgent, month)}</div>` + _csLedgerPanelsHtml(month);
        if (window.refreshIcons) refreshIcons();
        return;
    }
    _csRenderAgentDashBase(month, boxId);
    // Fixed monthly charges (e.g. the licensing fee paid to Amanda) show on the payer's dashboard.
    if (month && csViewAgent && csViewAgent !== '__ALL__') box.insertAdjacentHTML('beforeend', _monthlyChargesHtml(csViewAgent, month));
}

function _csRenderAgentDashBase(month, boxId) {
    const box = document.getElementById(boxId || 'csAgentDash');
    if (!box) return;
    if (!month) { box.innerHTML = ''; return; }
    const stmt = csGetCombined(month);
    const all = (stmt && stmt.entries) || [];
    const ents = csViewAgent === '__ALL__' ? all : all.filter(e => (e.agentMatch || '__UNASSIGNED__') === csViewAgent);
    if (!ents.length && _csSummaryDashHtml(month)) {
        box.innerHTML = _csSummaryDashHtml(month) + _csLedgerPanelsHtml(month);
        return;
    }
    if (!ents.length) {
        // Nothing calculated yet: say so, and how to fill it.
        box.innerHTML = `<div style="margin-top:16px;padding:22px;border-radius:20px;border:1px solid #e5e7eb;text-align:center;
                background: radial-gradient(900px 360px at 0% 0%, rgba(29,78,216,.10) 0%, transparent 60%), radial-gradient(800px 380px at 100% 100%, rgba(56,189,248,.10) 0%, transparent 60%), #fff;">
            <div style="font-size:15px;font-weight:800;color:#0d1f3c;">✨ ${_claudeEsc(csViewAgent === '__ALL__' ? 'Agency' : _csAgentLabel(csViewAgent))} · ${_claudeEsc(month)} dashboard</div>
            <p style="font-size:13px;color:#64748b;margin:10px 0 14px;">No commissions have been calculated for this month yet. Uploaded files are stored, but the dashboard is built from calculated commissions.</p>
            ${window._csDashReadOnly ? '' : `<button class="btn-primary btn-sm" onclick="openCommissionUploadModal('${month}')">✨ Calculate with AI</button>`}
        </div>` + _csLedgerPanelsHtml(month);
        return;
    }
    const esc = _claudeEsc, money = n => (n < 0 ? '-' : '') + _csMoney(Math.abs(n));
    const amt = e => Number(e.commission) || 0;
    const total = ents.reduce((t, e) => t + amt(e), 0);
    const pos = ents.filter(e => amt(e) >= 0).reduce((t, e) => t + amt(e), 0);
    const neg = ents.filter(e => amt(e) < 0).reduce((t, e) => t + amt(e), 0);
    const kind = e => { const t = (e.transaction || '').trim().toLowerCase();
        return /^new/.test(t) ? 'New business' : /renew/.test(t) ? 'Renewals' : /rewrite/.test(t) ? 'Rewrites' : t ? 'Adjustments' : 'Other'; };
    const group = (keyFn) => {
        const g = {};
        ents.forEach(e => { const k = keyFn(e) || '—'; (g[k] = g[k] || { k, total: 0, n: 0 }); g[k].total += amt(e); g[k].n++; });
        return Object.values(g).sort((a, b) => b.total - a.total);
    };
    const carriers = group(e => e.carrier), kinds = group(kind);
    const clients = group(e => _csClientName(e)).slice(0, 5);
    const policies = new Set(ents.map(e => e.policyNumber).filter(Boolean)).size;

    // Previous month with this agent's data, for the trend chip.
    const [mn, yr] = month.split(' ');
    const pi = CS_MONTH_NAMES.indexOf(mn);
    const prevLabel = pi > 0 ? CS_MONTH_NAMES[pi - 1] + ' ' + yr : 'December ' + (Number(yr) - 1);
    const prevStmt = csGetCombined(prevLabel);
    const prevEnts = ((prevStmt && prevStmt.entries) || []).filter(e => csViewAgent === '__ALL__' || (e.agentMatch || '__UNASSIGNED__') === csViewAgent);
    const prevTotal = prevEnts.length ? prevEnts.reduce((t, e) => t + amt(e), 0) : null;
    const delta = prevTotal === null || prevTotal === 0 ? null : ((total - prevTotal) / Math.abs(prevTotal)) * 100;

    // Donut of transaction kinds (by absolute commission).
    const absSum = kinds.reduce((t, k) => t + Math.abs(k.total), 0) || 1;
    let acc = 0;
    const R = 54, C = 2 * Math.PI * R;
    const arcs = kinds.map((k, i) => {
        const frac = Math.abs(k.total) / absSum, len = frac * C;
        const seg = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${CS_DASH_COLORS[i % CS_DASH_COLORS.length]}" stroke-width="18"
            stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 70 70)" stroke-linecap="butt"><title>${esc(k.k)}: ${money(k.total)}</title></circle>`;
        acc += len; return seg;
    }).join('');

    const maxCarrier = Math.max(...carriers.map(c => Math.abs(c.total)), 1);
    const kpi = (label, value, sub, color) => `<div class="cs-glass cs-kpi">
        <div class="cs-kpi-label">${label}</div>
        <div class="cs-kpi-value" style="${color ? 'color:' + color : ''}">${value}</div>
        ${sub ? `<div class="cs-kpi-sub">${sub}</div>` : ''}</div>`;

    box.innerHTML = `
    ${CS_DASH_CSS}
    <div class="cs-dash">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <h4>✨ ${esc(csViewAgent === '__ALL__' ? 'Agency' : _csAgentLabel(csViewAgent))} · ${esc(month)} dashboard</h4>
            <button class="btn-primary btn-sm" onclick="csOpenDetailStatement('${month}')" style="margin-left:auto;">📄 Detailed statement</button>
            ${delta === null ? '' : `<span class="cs-glass" style="padding:5px 12px;font-size:12px;font-weight:700;color:${delta >= 0 ? '#059669' : '#dc2626'};">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)}% vs ${esc(prevLabel)}</span>`}
        </div>
        <div class="cs-kpis">
            ${kpi('Net commission', money(total), ents.length + ' transactions', total >= 0 ? '#059669' : '#dc2626')}
            ${kpi('Earned', money(pos), 'positive transactions', '#1d4ed8')}
            ${kpi('Charge-backs', money(neg), 'cancels & credits', neg < 0 ? '#dc2626' : '')}
            ${kpi('Policies', policies || '—', carriers.length + ' carrier' + (carriers.length !== 1 ? 's' : ''))}
            ${kpi('Avg per transaction', money(ents.length ? total / ents.length : 0), '')}
        </div>
        <div class="cs-dash-row">
            <div class="cs-glass cs-panel">
                <div class="cs-panel-title">Commission by carrier</div>
                ${carriers.map((c, i) => `<div class="cs-bar">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(c.k)}">${esc(c.k)}</span>
                    <div class="cs-bar-track"><div class="cs-bar-fill" style="width:${(Math.abs(c.total) / maxCarrier * 100).toFixed(1)}%;background:linear-gradient(90deg, ${CS_DASH_COLORS[i % CS_DASH_COLORS.length]}, rgba(255,255,255,.35));"></div></div>
                    <span style="text-align:right;font-weight:700;color:${c.total >= 0 ? '#0d1f3c' : '#dc2626'};">${money(c.total)}</span></div>`).join('')}
            </div>
            <div class="cs-glass cs-panel" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;">
                <div>
                    <div class="cs-panel-title">Transaction mix</div>
                    <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Transaction mix">
                        <circle r="${R}" cx="70" cy="70" fill="none" stroke="#e8eefb" stroke-width="18"></circle>${arcs}
                        <text x="70" y="66" text-anchor="middle" fill="#0d1f3c" font-size="20" font-weight="800">${ents.length}</text>
                        <text x="70" y="84" text-anchor="middle" fill="#64748b" font-size="10">transactions</text>
                    </svg>
                </div>
                <div class="cs-legend" style="flex:1;min-width:150px;">
                    ${kinds.map((k, i) => `<div style="display:flex;justify-content:space-between;gap:8px;"><span><span class="cs-dot" style="background:${CS_DASH_COLORS[i % CS_DASH_COLORS.length]};"></span>${esc(k.k)} <span style="color:#94a3b8;">(${k.n})</span></span><strong>${money(k.total)}</strong></div>`).join('')}
                </div>
            </div>
        </div>
        <div class="cs-glass cs-panel" style="margin-top:12px;">
            <div class="cs-panel-title">Top clients this month</div>
            ${clients.map(c => `<div class="cs-client"><span>${esc(c.k)} <span style="color:#94a3b8;">· ${c.n} transaction${c.n !== 1 ? 's' : ''}</span></span><strong style="color:${c.total >= 0 ? '#059669' : '#dc2626'};">${money(c.total)}</strong></div>`).join('')}
        </div>
        ${_csLedgerPanelsHtml(month)}
    </div>`;
}

// ── Statement files, per agent and month ─────────────────────
// Stored under their own key (AgentStmt_<agent>_<year>_<Month>), apart from
// the Documents page: what is uploaded on an agent's month stays there.
function _csAgentFileKey(label) {
    const [mn, yr] = String(label || csViewMonth).split(' ');
    return 'AgentStmt_' + (csViewAgent || '') + '_' + yr + '_' + mn;
}

async function csAgentFilesUpload(fileList) {
    const files = [...(fileList || [])];
    if (!files.length || !csViewMonth) return;
    const status = document.getElementById('csAgentFileStatus');
    const key = _csAgentFileKey(), label = csViewMonth;
    let done = 0, failed = 0;
    for (const f of files) {
        if (status) status.textContent = `☁️ Uploading ${done + failed + 1}/${files.length}: ${f.name}…`;
        try { await binderCloudUpload(f, key, 'Commission Statement'); done++; }
        catch (e) { failed++; console.warn('Agent statement upload failed:', e); }
    }
    if (status) status.textContent = failed
        ? `⚠️ Uploaded ${done} of ${files.length}; ${failed} failed. Check your connection and try again.`
        : `✅ Uploaded ${done} file${done !== 1 ? 's' : ''} to ${label}.`;
    if (csViewMonth === label) csLoadAgentFileList();
    csLoadAgentFileCounts();
}

async function csLoadAgentFileList() {
    const box = document.getElementById('csAgentFileList');
    if (!box) return;
    const key = _csAgentFileKey();
    box.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:10px;">Loading files…</div>';
    const files = await binderCloudList(key);
    if (_csAgentFileKey() !== key || !document.getElementById('csAgentFileList')) return;
    if (!files.length) { box.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:10px;">No statement files for this month yet.</div>'; return; }
    files.forEach(f => { _binderCloudFiles[f.id] = { path: f.storage_path, name: f.file_name }; });
    box.innerHTML = files.map(f => `
        <div style="display:flex;align-items:center;gap:8px;padding:9px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(f.file_name)}">📄 ${escHtml(f.file_name)}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${f.size_bytes ? (f.size_bytes / 1024 / 1024).toFixed(2) + ' MB' : ''}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${new Date(f.uploaded_at).toLocaleDateString()}</span>
            <button class="btn-secondary btn-sm" onclick="binderCloudPreview('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Preview in the browser">👁️</button>
            <button class="btn-primary btn-sm" onclick="binderCloudDownload('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Download">⬇️</button>
            <button class="btn-danger btn-sm" onclick="csAgentFileDelete('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Delete">🗑️</button>
        </div>`).join('');
}

async function csAgentFileDelete(docId) {
    const f = _binderCloudFiles[docId];
    if (!f) return;
    if (!confirm('Delete "' + f.name + '"? This cannot be undone.')) return;
    await fetch(_binderStorageUrl(f.path), { method: 'DELETE', headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY } });
    await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${encodeURIComponent(docId)}`, { method: 'DELETE', headers: _SB_HEADERS });
    csLoadAgentFileList();
    csLoadAgentFileCounts();
}

// File-count badges on the month tiles (cosmetic; silent when offline).
async function csLoadAgentFileCounts() {
    if (!csViewAgent || !csViewYear) return;
    const prefix = 'AgentStmt_' + csViewAgent + '_' + csViewYear + '_';
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/documents?select=client_key&client_key=like.${encodeURIComponent(prefix)}*`, { headers: _SB_HEADERS });
        if (!res.ok) return;
        const counts = {};
        (await res.json()).forEach(r => { const m = String(r.client_key || '').slice(prefix.length); counts[m] = (counts[m] || 0) + 1; });
        CS_MONTH_NAMES.forEach(m => {
            const el = document.getElementById('csFileCount_' + m);
            if (el) el.textContent = counts[m] ? '📄 ' + counts[m] + ' file' + (counts[m] > 1 ? 's' : '') : '';
        });
    } catch (e) {}
}

function csOpenAgent(agent) {
    csViewAgent = agent; csViewYear = null; csViewMonth = null;
    csRenderAgentView();
    refreshIcons();
}

function csSetViewYear(y) {
    csViewYear = y; csViewMonth = null;
    csRenderAgentView();
}

function csOpenAgentMonth(label) {
    csViewMonth = label;
    csRenderAgentView();
    refreshIcons();
    const d = document.getElementById('csDetail');
    if (d) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function csSelectMonth(monthKey) {
    csCurrentMonthKey = monthKey;
    loadCommissionStatementsList();
}

function renderCSMonthDetail(monthKey) {
    const stmt = csGetCombined(monthKey);
    if (!stmt) return;

    document.getElementById('csDetail').style.display = 'block';

    const matchedCount = stmt.entries.filter(e => e.agentMatch).length;
    const newCount     = stmt.entries.filter(e => /^new/i.test((e.transaction||'').trim())).length;
    const renewalCount = stmt.entries.filter(e => /renew/i.test(e.transaction)).length;
    const adjEntries   = stmt.entries.filter(_csIsAdjustment);
    const adjCount     = adjEntries.length;

    // Summary now lives inside the Agent Commission Statement panel header
    // (the old stat-card row and month tabs were removed).
    const monthEl = document.getElementById('csAgentPanelMonth');
    if (monthEl) monthEl.textContent = '— ' + monthKey;
    const statsEl = document.getElementById('csAgentPanelStats');
    if (statsEl) {
        const chip = (label, value, color) =>
            `<span style="background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);border-radius:8px;padding:4px 12px;font-size:11.5px;display:inline-flex;gap:6px;align-items:baseline;">
                <span style="opacity:.75;">${label}</span>
                <strong style="font-size:13px;${color ? 'color:' + color + ';' : ''}">${value}</strong>
            </span>`;
        statsEl.innerHTML =
            chip('Gross Commission', '$' + stmt.grossTotal.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}), stmt.grossTotal >= 0 ? '#6ee7b7' : '#fca5a5') +
            chip('Transactions', stmt.entryCount) +
            chip('Carriers', Object.keys(stmt.carrierTotals).length) +
            chip('New', newCount) +
            chip('Renewals', renewalCount) +
            chip('Adjustments', adjCount) +
            chip('Agent Matches', matchedCount);
    }

    // Legacy stat-card IDs (removed from the page) — guarded for safety.
    const _set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    _set('csGrossTotal', '$' + stmt.grossTotal.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}));
    _set('csPolicyCount', stmt.entryCount);
    _set('csCarrierCount2', Object.keys(stmt.carrierTotals).length);
    _set('csMatchedCount', matchedCount);
    _set('csNewCount', newCount);
    _set('csRenewalCount', renewalCount);
    _set('csAdjCount', adjCount);

    // Carrier breakdown
    const breakdownBody = document.getElementById('csCarrierBreakdownBody');
    breakdownBody.innerHTML = Object.entries(stmt.carrierTotals)
        .sort((a, b) => b[1] - a[1])
        .map(([carrier, total]) => {
            const cnt = stmt.entries.filter(e => e.carrier === carrier).length;
            const pct = stmt.grossTotal !== 0 ? ((total / stmt.grossTotal) * 100).toFixed(1) : '0.0';
            const barW = Math.abs(pct);
            return `<tr style="border-bottom:1px solid var(--gray-100);">
                <td style="padding:9px 12px;font-weight:600;">${carrier}</td>
                <td style="padding:9px 12px;text-align:center;">${cnt}</td>
                <td style="padding:9px 12px;text-align:right;font-weight:700;color:${total>=0?'#059669':'#dc2626'};">
                    $${total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
                </td>
                <td style="padding:9px 12px;min-width:120px;">
                    <div style="display:flex;align-items:center;gap:6px;">
                        <div style="flex:1;height:8px;background:var(--gray-100);border-radius:999px;overflow:hidden;">
                            <div style="height:100%;width:${barW}%;background:#059669;border-radius:999px;"></div>
                        </div>
                        <span style="font-size:11px;color:var(--gray-500);white-space:nowrap;">${pct}%</span>
                    </div>
                </td>
            </tr>`;
        }).join('');

    // Agent breakdown + per-agent statement (true binder agent, not the carrier's producer)
    renderCSAgentBreakdown(monthKey);
    renderCSAgentReport(monthKey);
    renderCSAdjustments(monthKey);
    renderAgentCommissions(monthKey);

    // Reset filters
    const csCarrFilter = document.getElementById('csCarrierFilter');
    csCarrFilter.innerHTML = '<option value="">All Carriers</option>';
    Object.keys(stmt.carrierTotals).sort().forEach(c => {
        const o = document.createElement('option'); o.value = c; o.textContent = c;
        csCarrFilter.appendChild(o);
    });

    const csTxnFilt = document.getElementById('csTxnFilter');
    csTxnFilt.innerHTML = '<option value="">All Types</option>';
    [...new Set(stmt.entries.map(e => e.transaction).filter(Boolean))].sort().forEach(t => {
        const o = document.createElement('option'); o.value = t; o.textContent = t;
        csTxnFilt.appendChild(o);
    });

    const csAgentFilt = document.getElementById('csAgentFilter');
    if (csAgentFilt) {
        const cur = csAgentFilt.value;
        const agents = [...new Set(stmt.entries.map(e => e.agentMatch).filter(Boolean))].sort();
        const hasUnassigned = stmt.entries.some(e => !e.agentMatch);
        csAgentFilt.innerHTML = '<option value="">All Agents</option>' +
            agents.map(a => `<option value="${a}"${a === cur ? ' selected' : ''}>${a}</option>`).join('') +
            (hasUnassigned ? `<option value="__UNASSIGNED__"${cur === '__UNASSIGNED__' ? ' selected' : ''}>⚠️ Unassigned / Needs Review</option>` : '');
    }

    renderCSEntries(monthKey);
    if (window.UIBMotion) UIBMotion.animateStatCards();
    refreshIcons();
}

function renderCSEntries(monthKey) {
    const stmt = csGetCombined(monthKey);
    if (!stmt) return;

    const filterCarrier = document.getElementById('csCarrierFilter')?.value  || '';
    const filterTxn     = document.getElementById('csTxnFilter')?.value      || '';
    const filterAgent   = document.getElementById('csAgentFilter')?.value    || '';

    let rows = stmt.entries;
    if (filterCarrier) rows = rows.filter(r => r.carrier === filterCarrier);
    if (filterTxn)     rows = rows.filter(r => r.transaction === filterTxn);
    if (filterAgent === '__UNASSIGNED__') rows = rows.filter(r => !r.agentMatch);
    else if (filterAgent)                 rows = rows.filter(r => r.agentMatch === filterAgent);

    const tbody = document.getElementById('csEntriesBody');
    if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:32px;color:var(--gray-400);">No entries match the current filters.</td></tr>';
        document.getElementById('csEntryCountLabel').textContent = '';
        return;
    }

    tbody.innerHTML = rows.map((e, i) => {
        const bg = i % 2 === 0 ? '' : 'background:#f9fafb;';
        const tl = e.transaction.toLowerCase();
        const txnColor = tl.includes('new')                       ? '#059669'
                       : (tl.includes('can') || tl.includes('end')) ? '#dc2626'
                       : '#6366f1';
        const commColor = e.commission >= 0 ? '#059669' : '#dc2626';
        const agentBadge = e.agentMatch
            ? `<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">${e.agentMatch}</span>`
            : `<span style="background:#f3f4f6;color:var(--gray-400);padding:2px 8px;border-radius:999px;font-size:11px;">—</span>`;

        return `<tr style="${bg}border-bottom:1px solid var(--gray-100);">
            <td style="padding:8px 10px;font-size:13px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${_csClientName(e)}">${_csClientName(e) || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;font-family:monospace;color:var(--gray-600);">${e.policyNumber || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;color:${txnColor};font-weight:600;">${e.transaction || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;">${e.carrier}</td>
            <td style="padding:8px 10px;font-size:12px;color:var(--gray-500);">${e.lob || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;text-align:right;">${e.basePremium>0?'$'+e.basePremium.toLocaleString('en-US',{minimumFractionDigits:2}):'—'}</td>
            <td style="padding:8px 10px;font-size:12px;text-align:right;">${e.rate>0?(e.rate*100).toFixed(0)+'%':'—'}</td>
            <td style="padding:8px 10px;text-align:right;font-weight:700;color:${commColor};">$${e.commission.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
            <td style="padding:8px 10px;">${agentBadge}</td>
        </tr>`;
    }).join('');

    const filteredTotal = rows.reduce((s, r) => s + r.commission, 0);
    document.getElementById('csEntryCountLabel').innerHTML =
        `Showing <strong>${rows.length}</strong> of ${stmt.entryCount} entries &nbsp;|&nbsp; ` +
        `Filtered Total: <strong style="color:#059669;">$${filteredTotal.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong>`;
}

function filterCSEntries() {
    if (csCurrentMonthKey) renderCSEntries(csCurrentMonthKey);
}

// ── Group entries by TRUE agent (agentMatch from the Binder Book) ────
// Entries with no agentMatch are bucketed separately as "Unassigned /
// Needs Review" — never guessed, always surfaced for manual assignment.
function _csGroupByAgent(stmt) {
    const groups = {};
    stmt.entries.forEach(e => {
        const key = e.agentMatch || '__UNASSIGNED__';
        if (!groups[key]) groups[key] = { agent: key, entries: [], total: 0 };
        groups[key].entries.push(e);
        groups[key].total += e.commission;
    });
    return Object.values(groups).sort((a, b) => {
        if (a.agent === '__UNASSIGNED__') return 1;
        if (b.agent === '__UNASSIGNED__') return -1;
        return b.total - a.total;
    });
}

function renderCSAgentBreakdown(monthKey) {
    const stmt = csGetCombined(monthKey);
    if (!stmt) return;
    const groups = _csGroupByAgent(stmt);
    const body = document.getElementById('csAgentBreakdownBody');
    if (!body) return;
    body.innerHTML = groups.map(g => {
        const isUnassigned = g.agent === '__UNASSIGNED__';
        const label = isUnassigned ? '⚠️ Unassigned / Needs Review' : g.agent;
        const pct = stmt.grossTotal !== 0 ? ((g.total / stmt.grossTotal) * 100).toFixed(1) : '0.0';
        const barW = Math.min(Math.abs(pct), 100);
        return `<tr style="border-bottom:1px solid var(--gray-100);${isUnassigned ? 'background:#fffbeb;' : ''}">
            <td style="padding:9px 12px;font-weight:600;${isUnassigned ? 'color:#92400e;' : ''}">${label}</td>
            <td style="padding:9px 12px;text-align:center;">${g.entries.length}</td>
            <td style="padding:9px 12px;text-align:right;font-weight:700;color:${g.total>=0?'#059669':'#dc2626'};">
                $${g.total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
            </td>
            <td style="padding:9px 12px;min-width:120px;">
                <div style="display:flex;align-items:center;gap:6px;">
                    <div style="flex:1;height:8px;background:var(--gray-100);border-radius:999px;overflow:hidden;">
                        <div style="height:100%;width:${barW}%;background:${isUnassigned?'#f59e0b':'#059669'};border-radius:999px;"></div>
                    </div>
                    <span style="font-size:11px;color:var(--gray-500);white-space:nowrap;">${pct}%</span>
                </div>
            </td>
        </tr>`;
    }).join('');
}

// ── Per-agent commission statement — click an agent in the nav list,
// see their detail grouped by CARRIER (each carrier its own table +
// subtotal), mirroring the "Detail by Carrier" PDF format the agency
// already uses, with Policy # added on every line. ──
let csSelectedAgentKey = null;

function _csAgentLabel(key) {
    return key === '__UNASSIGNED__' ? '⚠️ Unassigned / Needs Review' : key;
}

// Split one agent's entries into per-carrier sub-groups.
function _csGroupByCarrier(entries) {
    const groups = {};
    entries.forEach(e => {
        const c = e.carrier || 'Unknown Carrier';
        if (!groups[c]) groups[c] = { carrier: c, entries: [], total: 0 };
        groups[c].entries.push(e);
        groups[c].total += e.commission;
    });
    return Object.values(groups).sort((a, b) => b.total - a.total);
}

function renderCSAgentReport(monthKey) {
    const stmt = csGetCombined(monthKey);
    if (!stmt) return;
    const groups = _csGroupByAgent(stmt);
    if (!csSelectedAgentKey || !groups.some(g => g.agent === csSelectedAgentKey)) {
        csSelectedAgentKey = groups.length ? groups[0].agent : null;
    }
    renderCSAgentNav(monthKey);
    renderCSAgentDetail(monthKey);
}

function renderCSAgentNav(monthKey) {
    const stmt = csGetCombined(monthKey);
    const nav = document.getElementById('csAgentNavList');
    if (!stmt || !nav) return;
    const groups = _csGroupByAgent(stmt);

    nav.innerHTML = groups.map(g => {
        const isUnassigned = g.agent === '__UNASSIGNED__';
        const active = g.agent === csSelectedAgentKey;
        return `<button onclick="csSelectAgentInReport('${g.agent.replace(/'/g, "\\'")}')"
            style="display:block;width:100%;text-align:left;padding:11px 14px;border:none;border-left:3px solid ${active ? (isUnassigned ? '#f59e0b' : 'var(--primary)') : 'transparent'};
                   background:${active ? '#fff' : 'transparent'};cursor:pointer;border-bottom:1px solid var(--gray-100);">
            <div style="font-size:12.5px;font-weight:${active ? '700' : '600'};color:${isUnassigned ? '#92400e' : 'var(--navy)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${isUnassigned ? '⚠️ Unassigned' : g.agent}
            </div>
            <div style="font-size:11px;color:${g.total>=0?'#059669':'#dc2626'};font-weight:700;margin-top:2px;">
                $${g.total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
                <span style="color:var(--gray-400);font-weight:400;"> · ${g.entries.length}</span>
            </div>
        </button>`;
    }).join('');
}

function csSelectAgentInReport(agentKey) {
    csSelectedAgentKey = agentKey;
    renderCSAgentNav(csCurrentMonthKey);
    renderCSAgentDetail(csCurrentMonthKey);
}

function renderCSAgentDetail(monthKey) {
    const stmt = csGetCombined(monthKey);
    const container = document.getElementById('csAgentReportBody');
    if (!stmt || !container) return;
    const groups = _csGroupByAgent(stmt);
    const selected = groups.find(g => g.agent === csSelectedAgentKey);
    if (!selected) {
        container.innerHTML = '<div style="color:var(--gray-400);padding:20px;text-align:center;">Select an agent from the list.</div>';
        return;
    }
    const isUnassigned = selected.agent === '__UNASSIGNED__';
    const label = _csAgentLabel(selected.agent);
    const carrierGroups = _csGroupByCarrier(selected.entries);

    // One combined table — every carrier's transactions together, sorted by
    // insured name, with a Carrier column instead of per-carrier sections.
    _csAgentDetailEntries = selected.entries.slice().sort((a, b) =>
        String(_csClientName(a) || '').localeCompare(String(_csClientName(b) || '')));
    _csAgentDetailMeta = { label, isUnassigned, total: selected.total };

    // Reset filters when the agent or month changes.
    const filterFor = monthKey + '|' + selected.agent;
    if (_csAgentFilterFor !== filterFor) {
        _csAgentFilterFor = filterFor;
        csAgentFilter = { q: '', carrier: '', txn: '', sign: '' };
    }

    const carriers = [...new Set(_csAgentDetailEntries.map(e => e.carrier).filter(Boolean))].sort();
    const txns     = [...new Set(_csAgentDetailEntries.map(e => (e.transaction || '').trim()).filter(Boolean))].sort();
    const opt = (v, cur, lbl) => `<option value="${v.replace(/"/g,'&quot;')}" ${v === cur ? 'selected' : ''}>${lbl || v}</option>`;

    const header = `
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:10px;padding-bottom:10px;border-bottom:2px solid var(--gray-200);">
            <h3 style="margin:0;font-size:15px;color:${isUnassigned?'#92400e':'var(--navy)'};">${label}</h3>
            <span style="font-size:11.5px;color:var(--gray-400);">${carrierGroups.length} carrier${carrierGroups.length!==1?'s':''} · ${selected.entries.length} transactions</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
            <input type="text" id="csAgFilterQ" value="${csAgentFilter.q.replace(/"/g,'&quot;')}" placeholder="🔍 Search insured or policy #…"
                oninput="csAgentFilterChanged()" style="flex:1;min-width:170px;padding:6px 10px;border:1px solid var(--gray-200);border-radius:var(--radius-sm);font-size:12px;">
            <select id="csAgFilterCarrier" onchange="csAgentFilterChanged()" style="padding:6px 8px;border:1px solid var(--gray-200);border-radius:var(--radius-sm);font-size:12px;max-width:180px;">
                <option value="">All Carriers</option>${carriers.map(c => opt(c, csAgentFilter.carrier)).join('')}
            </select>
            <select id="csAgFilterTxn" onchange="csAgentFilterChanged()" style="padding:6px 8px;border:1px solid var(--gray-200);border-radius:var(--radius-sm);font-size:12px;max-width:160px;">
                <option value="">All Types</option>${txns.map(t => opt(t, csAgentFilter.txn)).join('')}
            </select>
            <select id="csAgFilterSign" onchange="csAgentFilterChanged()" style="padding:6px 8px;border:1px solid var(--gray-200);border-radius:var(--radius-sm);font-size:12px;">
                ${opt('', csAgentFilter.sign, 'Pos & Neg')}${opt('pos', csAgentFilter.sign, 'Positive only')}${opt('neg', csAgentFilter.sign, 'Negative only')}
            </select>
            <button class="btn-secondary btn-sm" onclick="csResetAgentFilter()" style="font-size:12px;">Reset</button>
        </div>`;

    const combinedTable = `
        <table style="width:100%;border-collapse:collapse;border:1px solid var(--gray-200);">
            <thead>
                <tr style="background:var(--gray-50);border-bottom:1px solid var(--gray-200);">
                    <th style="padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--gray-500);">Insured Name</th>
                    <th style="padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--gray-500);">Policy #</th>
                    <th style="padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--gray-500);">Carrier</th>
                    <th style="padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--gray-500);">Transaction</th>
                    <th style="padding:6px 10px;text-align:right;font-size:11px;font-weight:600;color:var(--gray-500);">Commission</th>
                    <th style="padding:6px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--gray-500);">Pos/Neg</th>
                </tr>
            </thead>
            <tbody id="csAgentTxnBody"></tbody>
        </table>
        <div id="csAgentTotalBar"></div>`;

    container.innerHTML = header + combinedTable;
    csRenderAgentRows();
    refreshIcons();
}

// ── Agent statement filters ──────────────────────────────────
let _csAgentDetailEntries = [];
let _csAgentDetailMeta = null;
let _csAgentFilterFor = null;
let csAgentFilter = { q: '', carrier: '', txn: '', sign: '' };

function csAgentFilterChanged() {
    csAgentFilter = {
        q:       (document.getElementById('csAgFilterQ')?.value || '').trim().toLowerCase(),
        carrier: document.getElementById('csAgFilterCarrier')?.value || '',
        txn:     document.getElementById('csAgFilterTxn')?.value || '',
        sign:    document.getElementById('csAgFilterSign')?.value || ''
    };
    csRenderAgentRows();
}

function csResetAgentFilter() {
    csAgentFilter = { q: '', carrier: '', txn: '', sign: '' };
    const q = document.getElementById('csAgFilterQ');       if (q) q.value = '';
    const c = document.getElementById('csAgFilterCarrier'); if (c) c.value = '';
    const t = document.getElementById('csAgFilterTxn');     if (t) t.value = '';
    const s = document.getElementById('csAgFilterSign');    if (s) s.value = '';
    csRenderAgentRows();
}

function csAgentFilteredEntries() {
    const f = csAgentFilter;
    return _csAgentDetailEntries.filter(e =>
        (!f.carrier || (e.carrier || '') === f.carrier) &&
        (!f.txn || (e.transaction || '').trim() === f.txn) &&
        (!f.sign || (f.sign === 'pos' ? e.commission >= 0 : e.commission < 0)) &&
        (!f.q || (String(_csClientName(e) || '') + ' ' + (e.policyNumber || '')).toLowerCase().includes(f.q)));
}

// Re-renders only the rows + total bar so filter inputs keep focus.
function csRenderAgentRows() {
    const body = document.getElementById('csAgentTxnBody');
    const bar  = document.getElementById('csAgentTotalBar');
    if (!body || !bar || !_csAgentDetailMeta) return;

    const { label, isUnassigned, total } = _csAgentDetailMeta;
    const rows = csAgentFilteredEntries();
    const filtered = rows.length !== _csAgentDetailEntries.length;
    const fTotal = rows.reduce((s, e) => s + e.commission, 0);

    body.innerHTML = rows.length ? rows.map(e => {
        const posNeg = e.commission >= 0 ? 'Positive' : 'Negative';
        const color = e.commission >= 0 ? '#059669' : '#dc2626';
        return `<tr style="border-bottom:1px solid var(--gray-100);">
            <td style="padding:6px 10px;font-size:12.5px;">${_csClientName(e) || '—'}</td>
            <td style="padding:6px 10px;font-size:12px;font-family:monospace;color:var(--gray-600);">${e.policyNumber || '—'}</td>
            <td style="padding:6px 10px;font-size:11.5px;color:#0369a1;font-weight:600;">${e.carrier || '—'}</td>
            <td style="padding:6px 10px;font-size:11.5px;color:var(--gray-500);">${e.transaction || '—'}</td>
            <td style="padding:6px 10px;font-size:12.5px;text-align:right;color:${color};font-weight:600;">$${e.commission.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
            <td style="padding:6px 10px;font-size:11.5px;color:${color};">${posNeg}</td>
        </tr>`;
    }).join('') : `<tr><td colspan="6" style="padding:20px;text-align:center;color:var(--gray-400);font-size:12.5px;">No transactions match the current filters.</td></tr>`;

    bar.innerHTML = (filtered ? `
        <div style="background:var(--gray-50);border:1px solid var(--gray-200);color:var(--gray-700);padding:8px 14px;border-radius:6px;display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:12.5px;margin-top:10px;">
            <span>Filtered — showing ${rows.length} of ${_csAgentDetailEntries.length} transactions</span>
            <span style="color:${fTotal>=0?'#059669':'#dc2626'};">$${fTotal.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
        </div>` : '') + `
        <div style="background:${isUnassigned?'#92400e':'var(--navy)'};color:#fff;padding:10px 14px;border-radius:6px;display:flex;justify-content:space-between;align-items:center;font-weight:700;margin-top:${filtered?'6px':'10px'};">
            <span>${label} — TOTAL (all carriers)</span>
            <span>$${total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
        </div>`;
}

function exportCSAgentReportCSV() {
    const stmt = csGetCombined(csCurrentMonthKey);
    if (!stmt || !csSelectedAgentKey) return;
    const groups = _csGroupByAgent(stmt);
    const selected = groups.find(g => g.agent === csSelectedAgentKey);
    if (!selected) return;
    const label = _csAgentLabel(selected.agent);

    // Flat combined export — mirrors the on-screen statement (all carriers in
    // one list, sorted by insured name) and respects the active filters.
    const entries = csAgentFilteredEntries();
    const filtered = entries.length !== _csAgentDetailEntries.length;
    const rows = [['Agent', 'Insured Name', 'Policy Number', 'Carrier', 'Transaction', 'Commission', 'Pos/Neg']];
    entries.forEach(e => {
        rows.push([label, _csClientName(e), e.policyNumber || '', e.carrier || '', e.transaction || '', e.commission.toFixed(2), e.commission >= 0 ? 'Positive' : 'Negative']);
    });
    if (filtered) {
        rows.push([label, `FILTERED TOTAL (${entries.length} of ${_csAgentDetailEntries.length} transactions)`, '', '', '', entries.reduce((s, e) => s + e.commission, 0).toFixed(2), '']);
    }
    rows.push([label, 'GRAND TOTAL (all carriers)', '', '', '', selected.total.toFixed(2), '']);

    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${label.replace(/[^\w]+/g, '_')}_Commission_${csCurrentMonthKey.replace(/\s+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ── Agent Commissions dashboard ──────────────────────────────
// What each agent is owed for the month: their share of the commission the
// carriers actually paid on their policies, under the commission rules on
// each agent's HR profile (see "Agent pay: the HR profile rules" below).
// An agent with no HR rules is paid on AMS → Agency Profile → Commission
// Rules instead. Those are one shared row (app_store "agencyProfile"), so a
// change made on either screen reads the same on the other.
//
// A statement line belongs to the agent Commission by Agent gives it — the
// Binder Book agent, matched by policy number. A negative line (a
// cancellation or chargeback) comes back off under the same rule.

// The Agency Profile's standard rule, for an agent with no HR rules: half of
// earned commission, unless the agency default or an agent's own rule says
// otherwise. agency.js carries the same number.
const AC_DEFAULT_AGENT_PCT = 50;
const AC_UNASSIGNED = '__UNASSIGNED__';   // the key _csGroupByAgent uses

let acSelectedAgent = null;
let _acRows = [];            // the last render's rows; onclick handlers pass an index into it
let _acHistoryRows = [];     // the selected agent's month-by-month rows, same reason
let _acRulesRoster = [];     // the names the rules form was drawn over, in its order
let _acRulesDirty = false;   // unsaved edits in the rules form — a redraw must not discard them
let _acRulesOpen = true;

const _acToCents = v => Math.round((parseFloat(v) || 0) * 100);
const _acCents   = v => Math.round((v || 0) * 100) / 100;   // tidies a sum of cent amounts
const _acMoney = v => (v < 0 ? '-$' : '$') + Math.abs(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const _acIsSet = v => v !== null && v !== undefined && v !== '' && isFinite(Number(v));
const _acMonthValue = label => { const [n, y] = String(label).split(' '); const d = new Date(`${n} 1, ${y}`); return isNaN(d) ? 0 : d.getTime(); };

// The roster names the AMS Agency Profile starts from (agentsFromBinderBook
// in agency.js): everyone on Agent Management, then everyone with a built-in
// sign-in (UIBAuth.KNOWN_AGENTS) not already there under some capitalisation.
function _acRosterNames() {
    let master = {};
    try { master = JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) {}
    const names = Object.keys(master);
    try {
        const known = (window.UIBAuth && UIBAuth.KNOWN_AGENTS) || {};
        Object.keys(known).forEach(em => {
            const nm = known[em];
            if (nm && !names.some(r => r.toLowerCase() === nm.toLowerCase())) names.push(nm);
        });
    } catch (e) {}
    return names;
}

// A name that differs from a roster name only in case is that agent, as the
// AMS Agency Profile counts it, so "jorge castro" on an entry or a statement
// line is Jorge Castro here too.
function _acNameFix() {
    const names = _acRosterNames();
    const exact = new Set(names);
    const byLower = {};
    names.forEach(k => { byLower[k.trim().toLowerCase()] = k; });
    return n => {
        n = String(n || '').trim();
        return (!n || exact.has(n)) ? n : (byLower[n.toLowerCase()] || n);
    };
}
const _acAgentOf = (e, fix) => fix((e && e.agentMatch) || '') || AC_UNASSIGNED;

// The same roster, in the same order, as the AMS Agency Profile's agent
// rules: the roster names above, plus any name a Binder Book entry was
// written under, busiest first.
function _acRoster() {
    const fix = _acNameFix();
    const rows = {};
    _acRosterNames().forEach(name => { rows[name] = { name, policies: 0 }; });
    (allData || []).forEach(e => {
        const n = fix(e && e.agent);
        if (!n) return;
        if (!rows[n]) rows[n] = { name: n, policies: 0 };
        rows[n].policies += 1;
    });
    return Object.values(rows).sort((a, b) => (b.policies - a.policies) || a.name.localeCompare(b.name));
}

function _acCommissionRules() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem('agencyProfile')) || {}; } catch (e) {}
    return (p.commission && typeof p.commission === 'object') ? p.commission : {};
}

function _acDefaultAgentPct(c) {
    return _acIsSet(c.agentPct) ? Number(c.agentPct) : AC_DEFAULT_AGENT_PCT;
}

// The agent % that applies to one agent, and whether it is their own rule.
function _acRuleFor(name, c) {
    const own = (c.agents && c.agents[name]) || {};
    if (_acIsSet(own.agentPct)) return { pct: Number(own.agentPct), own: true };
    return { pct: _acDefaultAgentPct(c), own: false };
}

// Agent % of a set of earned lines, all in whole cents. The total is the
// agent % of the earned total, rounded once — half a cent away from zero —
// so it is exactly what the rule says: 50% of $2,839.10 is $1,419.55.
// Rounding each line first and adding them up drifts a few cents from that.
// The cents are then dealt out to the lines, largest remainder first (the
// bigger line on a tie), so each line is a whole cent and the lines still
// add up to exactly the total.
function _acSplit(earnedCents, pct) {
    const num   = earnedCents.reduce((s, c) => s + c, 0) * pct;
    const total = (num < 0 ? -1 : 1) * Math.floor((Math.abs(num) + 50) / 100);
    const parts = earnedCents.map((c, i) => {
        const n = c * pct;
        const base = Math.floor(n / 100);
        return { i, c, base, rem: n - base * 100 };
    });
    const lines = parts.map(p => p.base);
    let left = total - lines.reduce((s, b) => s + b, 0);
    parts.slice()
        .sort((a, b) => (b.rem - a.rem) || (Math.abs(b.c) - Math.abs(a.c)) || (a.i - b.i))
        .forEach(p => { if (left > 0 && p.rem > 0) { lines[p.i]++; left--; } });
    return { lines, total };
}

// ── Agent pay: the HR profile rules ──
// Each agent is paid on the commission rules on their HR profile (Human
// Resources → employee → Job & Pay → Commission rules), from its "Rules
// apply from" month. Every carrier statement line is paid by the one rule
// that fits it best: a named line of business beats "All lines", then a named
// transaction beats "All transactions".
//   % of agency commission / % of premium: that share of the line.
//   Flat $ per policy for a named line, or for a transaction My Commissions
//   does not count (endorsements, all transactions): that amount per line.
//   Flat $ per policy for all lines on new business, rewrites, cleared
//   underwriting, renewals and requotes: counted from the Binder Book and the
//   AMS exactly as My Commissions counts them (_specialCommissionRows). A line
//   a more specific rule pays comes off that count, so it is not paid twice.
//   Flat $ per month (a licensing fee): once a month.
// Fixed monthly charges (SPECIAL_MONTHLY_CHARGES) then come off. An agent with
// no HR rules, or a month before theirs start, is paid on the Agency Profile
// rules instead: the agency default (50%) or their own %.
const _hrTx        = r => r.tx || 'All';
const _hrNamed     = r => !!r.line && r.line !== 'All lines';
const _hrIsPct     = r => r.type === '% of agency commission' || r.type === '% of premium';
const _hrIsMonthly = r => r.type === 'Flat $ per month' || _hrTx(r) === 'Licensing fee';
const _hrIsCounted = r => r.type === 'Flat $ per policy' && !_hrNamed(r) && !_hrIsMonthly(r) && !!_HR_FLAT_MATCH[_hrTx(r)];
const _hrRuleName  = r => `${_hrTx(r)} · ${r.line || 'All lines'} · ${r.type} ${r.value}`;
const _hrNorm      = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// The HR transaction a statement line (or a My Commissions row) is.
function _hrTxKind(t) {
    t = String(t || '').toLowerCase();
    if (/re-?write|renew a-?b/.test(t)) return 'Rewrite';
    if (/requote/.test(t)) return 'Requote';
    if (/renew/.test(t)) return 'Renewal';
    if (/underwrit/.test(t)) return 'Underwriting';
    if (/^new|new bus|\bnb\b/.test(t)) return 'New business';
    if (/endors|change/.test(t)) return 'Endorsement';
    return 'Other';
}

// Does a rule's line of business cover this one? HR's lines are broader than
// the Binder Book's: "Homeowners" is Home Owners DP1 … H8 except the renters
// and condo forms (H4, H6), which are "Renters / Condo".
function _hrLineHit(r, lob) {
    if (!_hrNamed(r)) return true;
    const l = _hrNorm(lob);
    if (!l) return false;
    if (r.line === 'Renters / Condo') return /^homeownersh[46]$|renter|condo/.test(l);
    if (r.line === 'Homeowners') return /^homeowner/.test(l) && !/^homeownersh[46]$/.test(l);
    return l.includes(_hrNorm(r.line));
}

// A statement line's line of business. Carrier statements rarely carry one,
// so: the line's own, else the Binder Book entry it matched (entry id, then
// policy number), else "Health" for a carrier on the health carrier list.
function _acLobIndex() {
    const byId = {}, byPol = {};
    (allData || []).forEach(e => {
        if (!e || !e.lineOfBusiness) return;
        if (e.id != null) byId[e.id] = e.lineOfBusiness;
        const p = _hrNorm(e.policyNumber);
        if (p && !byPol[p]) byPol[p] = e.lineOfBusiness;
    });
    let health = {};
    try { health = JSON.parse(localStorage.getItem('healthCarrierData')) || {}; } catch (e) {}
    const healthCarriers = new Set(Object.keys(health).map(_hrNorm).filter(Boolean));
    return e => e.lob || (e.matchedEntryId != null && byId[e.matchedEntryId]) || byPol[_hrNorm(e.policyNumber)] ||
        (healthCarriers.has(_hrNorm(e.carrier)) ? 'Health' : '');
}

// The HR rules that pay this agent this month, or null: no rules on their
// profile, or a month before the rules apply.
function _hrRulesFor(name, monthLabel) {
    const h = HR_PAY_RULES[name];
    if (!h) return null;
    const rules = (h.rules || []).filter(r => r && r.value !== '' && r.value != null && isFinite(Number(r.value)));
    const k = _monthLabelKey(monthLabel);
    if (!rules.length || (h.from && (!k || k < h.from))) return null;
    return { from: h.from, payType: h.payType, rules };
}

// The one rule that pays a statement line (null: no rule covers it).
function _hrRuleForLine(rules, e, lob) {
    const kind = _hrTxKind(e.transaction);
    let best = null, score = -1;
    rules.forEach(r => {
        if (_hrIsMonthly(r)) return;
        const tx = _hrTx(r);
        if ((tx !== 'All' && tx !== kind) || !_hrLineHit(r, lob)) return;
        const sc = (_hrNamed(r) ? 2 : 0) + (tx !== 'All' ? 1 : 0);
        if (sc > score) { best = r; score = sc; }
    });
    return best;
}

// One agent's pay for one month, from their statement lines. amts: what each
// line pays, in cents; notes: the rule each line was paid under; parts: how
// the total is made up, rule by rule, charges last.
function _acPay(name, monthLabel, lines, lobOf, agencyRules) {
    const earned = lines.map(e => _acToCents(e.commission));
    const amts   = lines.map(() => 0);
    const notes  = lines.map(() => '');
    const parts  = [];
    const hr     = _hrRulesFor(name, monthLabel);
    let rule = null;
    if (hr) {
        const chosen = lines.map(e => _hrRuleForLine(hr.rules, e, lobOf(e)));
        // What My Commissions counted this month, by HR transaction.
        const counted = {};
        if (_specialRuleApplies(name, monthLabel)) {
            ((_specialCommissionRows(name, monthLabel) || {}).rows || []).forEach(x => { if (!x.monthly) counted[_hrTxKind(x.label)] = x; });
        }
        hr.rules.forEach(r => {
            const v = Number(r.value);
            const mine = [];
            chosen.forEach((c, i) => { if (c === r) mine.push(i); });
            if (_hrIsMonthly(r)) {
                parts.push({ rule: _hrRuleName(r), count: 1, calc: `${_acMoney(v)} a month`, cents: _acToCents(v) });
            } else if (_hrIsCounted(r)) {
                const x = counted[_hrTx(r)];
                const had = x ? x.count : 0;
                const off = lines.filter((e, i) => chosen[i] && chosen[i] !== r && !_hrIsCounted(chosen[i]) && _hrTxKind(e.transaction) === _hrTx(r)).length;
                const n = Math.max(0, had - off);
                mine.forEach(i => { notes[i] = 'in the count'; });
                parts.push({ rule: _hrRuleName(r), count: n, cents: _acToCents(n * v),
                    calc: `${n} × ${_acMoney(v)}` + (off ? ` (${had} counted, less ${off} paid under a more specific rule)` : '') + (x && x.note ? ` · ${x.note}` : '') });
            } else if (_hrIsPct(r)) {
                const prem = r.type === '% of premium';
                const base = mine.map(i => prem ? _acToCents(lines[i].premium) : earned[i]);
                const sp   = _acSplit(base, v);
                mine.forEach((i, j) => { amts[i] = sp.lines[j]; notes[i] = `${v}%${prem ? ' of premium' : ''}`; });
                parts.push({ rule: _hrRuleName(r), count: mine.length, cents: sp.total,
                    calc: `${v}% of ${_acMoney(base.reduce((s, c) => s + c, 0) / 100)} ${prem ? 'premium' : 'agency commission'}` });
            } else {   // a flat $ per policy paid per statement line
                const c = _acToCents(v);
                mine.forEach(i => { amts[i] = c; notes[i] = `${_acMoney(v)} flat`; });
                parts.push({ rule: _hrRuleName(r), count: mine.length, calc: `${mine.length} × ${_acMoney(v)}`, cents: mine.length * c });
            }
        });
        chosen.forEach((c, i) => { if (!c) notes[i] = 'no rule'; });
    } else {
        rule = _acRuleFor(name, agencyRules);
        const sp = _acSplit(earned, rule.pct);
        sp.lines.forEach((c, i) => { amts[i] = c; notes[i] = rule.pct + '%'; });
        parts.push({ rule: `${rule.own ? 'Own rule' : 'Agency default'} (Agency Profile) · ${rule.pct}% of earned commission`, count: lines.length, cents: sp.total,
            calc: `${rule.pct}% of ${_acMoney(earned.reduce((s, c) => s + c, 0) / 100)} agency commission` });
    }
    const beforeCents = parts.reduce((s, p) => s + p.cents, 0);
    let chargeCents = 0;
    _monthlyChargesFor(name, monthLabel).forEach(c => {
        const cents = _acToCents(c.amount);
        if (!cents) return;
        chargeCents += cents;
        parts.push({ rule: 'Monthly charge · ' + c.label, count: 1, calc: '−' + _acMoney(cents / 100), cents: -cents, charge: true });
    });
    parts.forEach(p => { p.amount = p.cents / 100; });
    return {
        hr, rule, amts, notes, parts,
        source: hr ? 'hr' : rule.own ? 'own' : 'default',
        beforeCharges: beforeCents / 100,
        chargesTotal: chargeCents / 100,
        agentComm: (beforeCents - chargeCents) / 100
    };
}

// The Agent % column: one % when every rule is the same %, "flat" when all
// are flat $, "mixed" otherwise.
function _acPctText(pay) {
    if (!pay.hr) return pay.rule.pct + '%';
    const pct  = [...new Set(pay.hr.rules.filter(_hrIsPct).map(r => r.value + '%' + (r.type === '% of premium' ? ' of prem.' : '')))];
    const flat = pay.hr.rules.some(r => !_hrIsPct(r));
    return !flat && pct.length === 1 ? pct[0] : flat && !pct.length ? 'flat' : 'mixed';
}

// Where an agent's pay comes from, in a few words.
function _acSourceText(r) {
    if (r.source === 'hr') return 'HR profile rules';
    const base = r.source === 'own' ? 'own rule' : 'agency default';
    const h = HR_PAY_RULES[r.name];
    if (h && h.from && (h.rules || []).length) return `${base} · HR rules start ${h.from}`;
    return _hrPayLoaded ? `${base} · no HR rules` : base;
}

// One agent's month: what they wrote (their Binder Book entries dated in the
// month), what the carriers paid on their policies (that month's statement
// lines), and what that pays them.
function _acMonthFor(name, monthLabel, production, stmt, fix, lobOf, agencyRules) {
    const lines = (stmt ? stmt.entries : []).filter(e => _acAgentOf(e, fix) === name);
    const row = {
        production,
        premium: production.reduce((s, e) => s + (parseFloat(e.totalPremium) || 0), 0),
        earned:  lines.reduce((s, e) => s + _acToCents(e.commission), 0) / 100
    };
    if (name === AC_UNASSIGNED) {
        return Object.assign(row, { rule: null, source: null, parts: [], agentComm: 0, beforeCharges: 0, chargesTotal: 0,
            txns: lines.map(e => ({ e, earned: _acToCents(e.commission) / 100, agentAmt: 0, note: '' })) });
    }
    const pay = _acPay(name, monthLabel, lines, lobOf, agencyRules);
    return Object.assign(row, pay, {
        pctText: _acPctText(pay),
        txns: lines.map((e, i) => ({ e, earned: _acToCents(e.commission) / 100, agentAmt: pay.amts[i] / 100, note: pay.notes[i] }))
    });
}

function _acBuildRows(monthLabel) {
    const stmt  = csGetCombined(monthLabel);
    const rules = _acCommissionRules();
    const fix   = _acNameFix();
    const lobOf = _acLobIndex();
    const names = _acRoster().map(r => r.name);
    // A line can carry a name the roster no longer lists (merged or renamed
    // since the statement was imported). List it rather than lose its money.
    (stmt ? stmt.entries : []).forEach(e => {
        const n = _acAgentOf(e, fix);
        if (n !== AC_UNASSIGNED && !names.includes(n)) names.push(n);
    });
    // The month's entries by agent, in one pass over the book.
    const written = {};
    allData.forEach(e => {
        if (!e || _entryMonth(e) !== monthLabel) return;
        const n = fix(e.agent);
        (written[n] = written[n] || []).push(e);
    });
    const rows = names.map(name => Object.assign({ name }, _acMonthFor(name, monthLabel, written[name] || [], stmt, fix, lobOf, rules)));
    const unassigned = Object.assign({ name: AC_UNASSIGNED }, _acMonthFor(AC_UNASSIGNED, monthLabel, [], stmt, fix, lobOf, rules));
    if (unassigned.txns.length) rows.push(unassigned);
    return rows;
}

function renderAgentCommissions(monthLabel) {
    const body = document.getElementById('acAgentBody');
    if (!body || !monthLabel) return;
    const rows = _acBuildRows(monthLabel);
    _acRows = rows;
    if (acSelectedAgent && !rows.some(r => r.name === acSelectedAgent)) acSelectedAgent = null;

    const agents     = rows.filter(r => r.name !== AC_UNASSIGNED);
    const unassigned = rows.find(r => r.name === AC_UNASSIGNED);
    const earned     = _acCents(rows.reduce((s, r) => s + r.earned, 0));
    const paid       = _acCents(agents.reduce((s, r) => s + r.agentComm, 0));
    const dflt       = _acDefaultAgentPct(_acCommissionRules());
    const hrCount    = agents.filter(r => r.source === 'hr').length;
    const fallback   = agents.filter(r => r.source !== 'hr' && (r.txns.length || r.production.length)).map(r => _esc(r.name));
    const charged    = agents.filter(r => r.chargesTotal);

    document.getElementById('acMonthLabel').textContent = '— ' + monthLabel;

    const chip = (label, value, color) =>
        `<span style="background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);border-radius:8px;padding:4px 12px;font-size:11.5px;display:inline-flex;gap:6px;align-items:baseline;">
            <span style="opacity:.75;">${label}</span>
            <strong style="font-size:13px;${color ? 'color:' + color + ';' : ''}">${value}</strong>
        </span>`;
    document.getElementById('acKpis').innerHTML =
        chip('Earned Commission', _acMoney(earned), earned >= 0 ? '#6ee7b7' : '#fca5a5') +
        chip('Paid to Agents', _acMoney(paid)) +
        chip('Unassigned (not paid)', _acMoney(unassigned ? unassigned.earned : 0), unassigned ? '#fde68a' : '') +
        chip('Agency Keeps', _acMoney(earned - paid));

    document.getElementById('acRuleLine').innerHTML =
        `<strong style="color:var(--navy);">Agent commission follows the commission rules on each agent's HR profile</strong> ` +
        `(Human Resources → Job &amp; Pay)` + (hrCount ? `: ${hrCount} agent${hrCount === 1 ? ' is' : 's are'} paid on them this month.` : '.') +
        (!_hrPayLoaded ? ' <strong style="color:#b45309;">The HR rules have not loaded yet, so everyone is shown on the Agency Profile rules for now.</strong>'
            : fallback.length ? ` No HR rules for ${fallback.join(', ')}: paid on the Agency Profile rules below (<strong>${dflt}%</strong> unless they have their own).` : '') +
        (charged.length ? ' Monthly charges (such as a licensing fee) come off the agent\'s commission.' : '') +
        ` Click an agent for how their pay is worked out.`;

    const cell = 'padding:9px 12px;';
    body.innerHTML = rows.map((r, i) => {
        const un   = r.name === AC_UNASSIGNED;
        const sel  = r.name === acSelectedAgent;
        const idle = !un && !r.production.length && !r.txns.length && !r.agentComm;
        const bg   = sel ? 'background:#ecfdf5;' : un ? 'background:#fffbeb;' : '';
        return `<tr tabindex="0" onclick="acSelectAgent(${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();acSelectAgent(${i});}"
                    style="cursor:pointer;border-bottom:1px solid var(--gray-100);${bg}${idle ? 'color:var(--gray-400);' : ''}">
            <td style="${cell}border-left:3px solid ${sel ? '#047857' : 'transparent'};">
                <div style="font-weight:600;color:${un ? '#92400e' : idle ? 'var(--gray-400)' : 'var(--navy)'};">${un ? '⚠️ Unassigned / Needs Review' : _esc(r.name)}</div>
                <div style="font-size:10.5px;margin-top:2px;color:${un ? '#b45309' : r.source === 'hr' ? '#0f766e' : r.source === 'own' ? '#1d4ed8' : 'var(--gray-400)'};">
                    ${un ? 'policy # not found in the Binder Book — nobody is paid on these yet' : _esc(_acSourceText(r))}
                </div>
            </td>
            <td style="${cell}text-align:center;">${un ? '—' : r.production.length}</td>
            <td style="${cell}text-align:right;">${un ? '—' : _acMoney(r.premium)}</td>
            <td style="${cell}text-align:center;">${r.txns.length}</td>
            <td style="${cell}text-align:right;font-weight:600;color:${r.earned < 0 ? '#dc2626' : idle ? 'inherit' : '#059669'};">${_acMoney(r.earned)}</td>
            <td style="${cell}text-align:center;">${un ? '—' : _esc(r.pctText)}</td>
            <td style="${cell}text-align:right;font-weight:700;color:${un ? 'var(--gray-400)' : r.agentComm < 0 ? '#dc2626' : idle ? 'inherit' : 'var(--navy)'};">${un ? '—' : _acMoney(r.agentComm)}${!un && r.chargesTotal ? `<div style="font-size:10.5px;font-weight:400;color:#b91c1c;">after ${_acMoney(r.chargesTotal)} charge</div>` : ''}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="7" style="text-align:center;color:var(--gray-400);padding:24px;">No agents yet — add them under Agents.</td></tr>`;

    const ft = 'padding:10px 12px;font-weight:700;';
    document.getElementById('acAgentFoot').innerHTML = `
        <tr style="background:var(--gray-50);border-top:2px solid var(--gray-200);">
            <td style="${ft}">Total</td>
            <td style="${ft}text-align:center;">${agents.reduce((s, r) => s + r.production.length, 0)}</td>
            <td style="${ft}text-align:right;">${_acMoney(agents.reduce((s, r) => s + r.premium, 0))}</td>
            <td style="${ft}text-align:center;">${rows.reduce((s, r) => s + r.txns.length, 0)}</td>
            <td style="${ft}text-align:right;">${_acMoney(earned)}</td>
            <td></td>
            <td style="${ft}text-align:right;">${_acMoney(paid)}</td>
        </tr>`;

    _acRenderDetail(monthLabel);
    _acRenderRules();
    refreshIcons();
}

function acSelectAgent(i) {
    const row = _acRows[i];
    if (!row) return;
    acSelectedAgent = acSelectedAgent === row.name ? null : row.name;
    renderAgentCommissions(csCurrentMonthKey);
    if (acSelectedAgent) document.getElementById('acAgentDetail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function acCloseAgent() {
    acSelectedAgent = null;
    renderAgentCommissions(csCurrentMonthKey);
}

// Every month this agent wrote business or has a statement: what they wrote,
// what they earned, and what that pays under today's rules.
function _acHistory(name) {
    const fix   = _acNameFix();
    const lobOf = _acLobIndex();
    const rules = _acCommissionRules();
    const byMonth = {};
    const bucket = m => byMonth[m] || (byMonth[m] = { month: m, policies: 0, premium: 0, lines: [], hasStmt: false });
    allData.forEach(e => {
        if (!e || fix(e.agent) !== name) return;
        const m = _entryMonth(e);
        if (!m) return;
        const b = bucket(m);
        b.policies++;
        b.premium += parseFloat(e.totalPremium) || 0;
    });
    [...new Set(Object.keys(commissionStatements).map(csMonthOf))].forEach(m => {
        const stmt = csGetCombined(m);
        const b = bucket(m);
        b.hasStmt = true;
        (stmt ? stmt.entries : []).forEach(e => { if (_acAgentOf(e, fix) === name) b.lines.push(e); });
    });
    Object.values(byMonth).forEach(b => {
        const pay   = _acPay(name, b.month, b.lines, lobOf, rules);
        b.txns      = b.lines.length;
        b.earned    = b.lines.reduce((s, e) => s + _acToCents(e.commission), 0) / 100;
        b.agentComm = pay.agentComm;
        b.pctText   = _acPctText(pay);
    });
    return Object.values(byMonth)
        .sort((a, b) => _acMonthValue(b.month) - _acMonthValue(a.month))
        .slice(0, 24);
}

function acPickMonth(i) {
    const row = _acHistoryRows[i];
    if (!row || !row.hasStmt) return;
    // The month buttons above drive this screen, so move them to the month
    // (and its year) rather than only the month the detail shows.
    csViewYear = _csYearOf(row.month);
    csOpenAgentMonth(row.month);
}

function _acRenderDetail(monthLabel) {
    const host = document.getElementById('acAgentDetail');
    if (!host) return;
    const row = _acRows.find(r => r.name === acSelectedAgent);
    if (!row) { host.style.display = 'none'; host.innerHTML = ''; return; }

    const un = row.name === AC_UNASSIGNED;
    const th = (label, align) => `<th style="padding:7px 10px;text-align:${align || 'left'};font-size:11px;font-weight:600;color:var(--gray-500);white-space:nowrap;">${label}</th>`;
    const td = 'padding:7px 10px;font-size:12.5px;border-bottom:1px solid var(--gray-100);';
    const tf = 'padding:8px 10px;font-size:12.5px;font-weight:700;';
    const tableOpen = '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;border:1px solid var(--gray-200);min-width:560px;">';
    const heading = (icon, text, note) =>
        `<h4 style="font-size:13px;font-weight:700;color:var(--navy);margin:18px 0 8px;"><i data-lucide="${icon}" style="width:15px;height:15px;vertical-align:-2px;"></i> ${text}` +
        (note ? ` <span style="font-weight:400;font-size:11px;color:var(--gray-400);">${note}</span>` : '') + '</h4>';
    const fmtDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : (d || '—'); };
    const pill = (label, value) =>
        `<div style="background:var(--gray-50);border:1px solid var(--gray-200);border-radius:8px;padding:8px 12px;min-width:120px;">
            <div style="font-size:10.5px;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;">${label}</div>
            <div style="font-size:15px;font-weight:700;color:var(--navy);margin-top:2px;">${value}</div>
        </div>`;

    let html = `
        <div style="border:1.5px solid #6ee7b7;border-radius:12px;padding:14px 16px;background:#fff;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
                <div>
                    <h3 style="margin:0;font-size:16px;color:${un ? '#92400e' : 'var(--navy)'};">${un ? '⚠️ Unassigned / Needs Review' : _esc(row.name)}</h3>
                    <div style="font-size:12px;color:var(--gray-500);margin-top:3px;">
                        ${un ? 'Statement lines whose policy number did not match a Binder Book entry. Nobody is paid on them until they are matched to an agent.'
                             : row.source === 'hr' ? `Paid on the commission rules on their HR profile${row.hr.from ? ' (from ' + _esc(row.hr.from) + ')' : ''} · ${_esc(monthLabel)}`
                             : `${row.rule.pct}% of earned commission, new business and renewals alike — ${row.rule.own ? 'their own rule' : 'the agency default'} on the Agency Profile (${_esc(_acSourceText(row))}) · ${_esc(monthLabel)}`}
                    </div>
                </div>
                <button class="btn-secondary btn-sm" onclick="acCloseAgent()"><i data-lucide="x"></i> Close</button>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
                ${un ? '' : pill('Policies Written', row.production.length) + pill('Premium Written', _acMoney(row.premium))}
                ${pill('Carrier Transactions', row.txns.length)}
                ${pill('Earned Commission', _acMoney(row.earned))}
                ${un || !row.chargesTotal ? '' : pill('Monthly Charges', _acMoney(-row.chargesTotal))}
                ${un ? '' : pill('Agent Commission', _acMoney(row.agentComm))}
            </div>`;
    if (!un) {
        html += heading('calculator', 'How the Pay Is Worked Out', row.source === 'hr' ? 'one row per rule on the HR profile' : 'no HR rules this month: the Agency Profile rule');
        html += tableOpen + `<thead><tr style="background:var(--gray-50);">${th('Rule')}${th('Count', 'center')}${th('Calculation')}${th('Amount', 'right')}</tr></thead><tbody>` +
            row.parts.map(p => `<tr>
                <td style="${td}font-weight:600;${p.charge ? 'color:#b91c1c;' : ''}">${_esc(p.rule)}</td>
                <td style="${td}text-align:center;">${p.count}</td>
                <td style="${td}color:var(--gray-600);">${_esc(p.calc)}</td>
                <td style="${td}text-align:right;font-weight:600;color:${p.amount < 0 ? '#dc2626' : 'var(--navy)'};">${_acMoney(p.amount)}</td>
            </tr>`).join('') +
            `</tbody><tfoot><tr style="background:var(--gray-50);">
                <td colspan="3" style="${tf}">Agent commission</td>
                <td style="${tf}text-align:right;">${_acMoney(row.agentComm)}</td>
            </tr></tfoot></table></div>`;

        _acHistoryRows = _acHistory(row.name);
        html += heading('calendar-days', 'Month by Month', 'click a month with a statement to open it · agent commission at today\'s rule');
        html += tableOpen + `<thead><tr style="background:var(--gray-50);">${th('Month')}${th('Policies Written', 'center')}${th('Premium Written', 'right')}${th('Carrier Transactions', 'center')}${th('Earned Commission', 'right')}${th('Agent Commission', 'right')}</tr></thead><tbody>` +
            _acHistoryRows.map((h, i) => {
                const cur = h.month === monthLabel;
                return `<tr ${h.hasStmt ? `onclick="acPickMonth(${i})" style="cursor:pointer;${cur ? 'background:#ecfdf5;' : ''}"` : ''}>
                    <td style="${td}font-weight:${cur ? 700 : 600};">${_esc(h.month)}${cur ? ' ◂' : ''}</td>
                    <td style="${td}text-align:center;">${h.policies}</td>
                    <td style="${td}text-align:right;">${_acMoney(h.premium)}</td>
                    <td style="${td}text-align:center;">${h.hasStmt ? h.txns : '—'}</td>
                    <td style="${td}text-align:right;">${h.hasStmt ? _acMoney(h.earned) : '<span style="color:var(--gray-400);">no statement</span>'}</td>
                    <td style="${td}text-align:right;font-weight:600;">${h.hasStmt || h.agentComm ? _acMoney(h.agentComm) + ` <span style="font-weight:400;font-size:10.5px;color:var(--gray-400);">${_esc(h.pctText)}</span>` : '—'}</td>
                </tr>`;
            }).join('') + '</tbody></table></div>';

        const prod = row.production.slice().sort((a, b) => String(a.entryDate || '').localeCompare(String(b.entryDate || '')));
        html += heading('file-text', `Production — ${_esc(monthLabel)}`, 'policies entered in the Binder Book this month');
        html += tableOpen + `<thead><tr style="background:var(--gray-50);">${th('Date')}${th('Client')}${th('Type')}${th('Carrier')}${th('Line of Business')}${th('Policy #')}${th('Premium', 'right')}${th('Agency Fee', 'right')}</tr></thead><tbody>` +
            (prod.map(e => `<tr>
                <td style="${td}white-space:nowrap;">${fmtDate(e.entryDate)}</td>
                <td style="${td}font-weight:600;">${_esc(e.customerName || '—')}</td>
                <td style="${td}">${_esc(e.policyType || '—')}</td>
                <td style="${td}">${_esc(e.company || '—')}</td>
                <td style="${td}">${_esc(e.lineOfBusiness || '—')}</td>
                <td style="${td}font-family:monospace;">${_esc(e.policyNumber || e.binderNumber || '—')}</td>
                <td style="${td}text-align:right;">${_acMoney(parseFloat(e.totalPremium) || 0)}</td>
                <td style="${td}text-align:right;">${_acMoney(parseFloat(e.agencyFee) || 0)}</td>
            </tr>`).join('') || `<tr><td colspan="8" style="${td}text-align:center;color:var(--gray-400);padding:16px;">No policies entered this month.</td></tr>`) +
            `</tbody>` + (prod.length ? `<tfoot><tr style="background:var(--gray-50);">
                <td colspan="6" style="${tf}">${prod.length} polic${prod.length === 1 ? 'y' : 'ies'}</td>
                <td style="${tf}text-align:right;">${_acMoney(row.premium)}</td>
                <td style="${tf}text-align:right;">${_acMoney(prod.reduce((s, e) => s + (parseFloat(e.agencyFee) || 0), 0))}</td>
            </tr></tfoot>` : '') + '</table></div>';
    }

    const txns = row.txns.slice().sort((a, b) =>
        String(a.e.carrier || '').localeCompare(String(b.e.carrier || '')) ||
        String(_csClientName(a.e)).localeCompare(String(_csClientName(b.e))));
    html += heading('receipt', `Carrier Transactions — ${_esc(monthLabel)}`, 'from this month\'s carrier statements');
    const perLine = !un;
    html += tableOpen + `<thead><tr style="background:var(--gray-50);">${th('Insured')}${th('Policy #')}${th('Carrier')}${th('Transaction')}${th('Earned Commission', 'right')}${perLine ? th('Agent Commission', 'right') : ''}</tr></thead><tbody>` +
        (txns.map(t => `<tr>
            <td style="${td}font-weight:600;">${_esc(_csClientName(t.e) || '—')}</td>
            <td style="${td}font-family:monospace;">${_esc(t.e.policyNumber || '—')}</td>
            <td style="${td}">${_esc(t.e.carrier || '—')}</td>
            <td style="${td}">${_esc(t.e.transaction || '—')}</td>
            <td style="${td}text-align:right;color:${t.earned < 0 ? '#dc2626' : '#059669'};">${_acMoney(t.earned)}</td>
            ${perLine ? `<td style="${td}text-align:right;font-weight:600;color:${t.agentAmt < 0 ? '#dc2626' : 'var(--navy)'};">${t.note === 'in the count' ? '—' : _acMoney(t.agentAmt)}${t.note ? `<div style="font-size:10.5px;font-weight:400;color:var(--gray-400);">${_esc(t.note)}</div>` : ''}</td>` : ''}
        </tr>`).join('') || `<tr><td colspan="${perLine ? 6 : 5}" style="${td}text-align:center;color:var(--gray-400);padding:16px;">No carrier transactions on this month's statements.</td></tr>`) +
        `</tbody>` + (txns.length ? `<tfoot><tr style="background:var(--gray-50);">
            <td colspan="4" style="${tf}">${txns.length} transaction${txns.length === 1 ? '' : 's'}</td>
            <td style="${tf}text-align:right;">${_acMoney(row.earned)}</td>
            ${perLine ? `<td style="${tf}text-align:right;">${_acMoney(_acCents(txns.reduce((s, t) => s + t.agentAmt, 0)))}</td>` : ''}
        </tr></tfoot>` : '') + '</table></div></div>';

    host.innerHTML = html;
    host.style.display = 'block';
}

// One HR rule in words: "New business: $15.00 per policy".
function _acHrRuleText(r) {
    const v = Number(r.value);
    const what = _hrIsPct(r) ? `${v}% of ${r.type === '% of premium' ? 'premium' : 'agency commission'}`
                             : `${_acMoney(v)} ${_hrIsMonthly(r) ? 'a month' : 'per policy'}`;
    return `${_hrTx(r) === 'All' ? 'All transactions' : _hrTx(r)}${_hrNamed(r) ? ' · ' + r.line : ''}: ${what}`;
}

// The HR profile rules, read-only: they are edited in Human Resources.
function _acHrRulesHtml(admin) {
    const names = Object.keys(HR_PAY_RULES).filter(n => (HR_PAY_RULES[n].rules || []).length).sort((a, b) => a.localeCompare(b));
    const edit = admin ? ` <a href="./hr" style="font-weight:600;color:#0f766e;">Edit them in Human Resources →</a>` : '';
    const intro = `<div style="font-size:11px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;margin-bottom:8px;">From each agent's HR profile</div>`;
    if (!_hrPayLoaded) {
        return intro + `<p style="font-size:12px;color:#b45309;margin:0 0 16px;">The HR commission rules have not loaded yet. Until they do, every agent is paid on the Agency Profile rules below.</p>`;
    }
    if (!names.length) {
        return intro + `<p style="font-size:12px;color:var(--gray-500);margin:0 0 16px;">No HR profile has commission rules yet (Human Resources → employee → Job &amp; Pay → Commission rules), so every agent is paid on the Agency Profile rules below.${edit}</p>`;
    }
    return intro + `<div style="overflow-x:auto;"><div style="border:1px solid var(--gray-200);border-radius:10px;overflow:hidden;min-width:520px;">
            <div style="display:grid;grid-template-columns:minmax(150px,1fr) 110px 2.4fr;gap:9px;padding:9px 12px;background:#f8fafc;font-size:10px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;">
                <div>Agent</div><div>Applies from</div><div>Rules</div>
            </div>
            ${names.map(n => {
                const h = HR_PAY_RULES[n];
                return `<div style="display:grid;grid-template-columns:minmax(150px,1fr) 110px 2.4fr;gap:9px;padding:9px 12px;border-top:1px solid var(--gray-200);font-size:12px;">
                    <div style="font-weight:600;color:var(--navy);">${_esc(n)}</div>
                    <div style="color:var(--gray-500);">${_esc(h.from || 'always')}</div>
                    <div>${h.rules.map(r => `<div>${_esc(_acHrRuleText(r))}${r.note ? ` <span style="color:var(--gray-400);">— ${_esc(r.note)}</span>` : ''}</div>`).join('')}</div>
                </div>`;
            }).join('')}
        </div></div>
        <p style="font-size:11px;color:var(--gray-400);margin:8px 0 18px;">
            Each statement line is paid by the rule that fits it best: a named line of business first, then a named transaction.
            Flat $ for new business, rewrites, underwriting, renewals and requotes is counted the way My Commissions counts it.${edit}
        </p>`;
}

// ── Commission Rules — the AMS Agency Profile's, on this screen ──
// These pay an agent with no commission rules on their HR profile.
// The same fields over the same roster: an agency default, then one row per
// agent. An empty box means "follow the agency default" and is stored as no
// rule at all, exactly as the AMS stores it — not as 0, which would be a
// real rule that pays nothing.
// force: the user asked for the redraw (discard, collapse, after a save).
function _acRenderRules(force) {
    const host = document.getElementById('acRules');
    if (!host) return;
    // The background sync redraws this screen every minute; never over a
    // field being typed in or edits that have not been saved.
    const typing = host.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
    if (!force && (_acRulesDirty || typing)) return;

    const c      = _acCommissionRules();
    const admin  = currentRole === 'admin';
    const roster = _acRoster();
    const own    = (c.agents && typeof c.agents === 'object') ? c.agents : {};
    const dAgent = _acDefaultAgentPct(c);
    _acRulesRoster = roster.map(r => r.name);

    const label = 'display:block;font-size:11px;font-weight:600;color:var(--gray-500);margin-bottom:4px;';
    const input = 'width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--gray-200);border-radius:var(--radius-sm);font-size:13px;' +
                  (admin ? '' : 'background:#f8fafc;color:var(--gray-500);');
    const box = (id, value, placeholder, extra) =>
        `<input type="number" min="0" step="0.1" id="${id}" value="${_esc(value == null ? '' : value)}" placeholder="${_esc(placeholder)}"
            oninput="acRulesChanged()" ${admin ? '' : 'disabled'} style="${input}${extra || ''}">`;
    const ownCount = roster.filter(r => Object.keys(own[r.name] || {}).length).length;
    const hrCount  = Object.keys(HR_PAY_RULES).filter(n => (HR_PAY_RULES[n].rules || []).length).length;
    // An agent with HR rules is paid on them; this row only covers the months before.
    const hrFrom   = n => { const h = HR_PAY_RULES[n]; return h && (h.rules || []).length ? `<span style="color:#0f766e;"> · HR rules apply${h.from ? ' from ' + _esc(h.from) : ''}</span>` : ''; };

    const header = `
        <button type="button" onclick="acToggleRules()" aria-expanded="${_acRulesOpen}"
            style="width:100%;display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--gray-50);border:1px solid var(--gray-200);
                   border-radius:${_acRulesOpen ? '10px 10px 0 0' : '10px'};padding:10px 14px;cursor:pointer;font-family:inherit;text-align:left;">
            <span style="font-size:13.5px;font-weight:700;color:var(--navy);"><i data-lucide="percent" style="width:15px;height:15px;vertical-align:-2px;"></i> Commission Rules
                <span style="font-weight:400;font-size:11.5px;color:var(--gray-400);">— from each agent's HR profile; the Agency Profile rules cover agents with none</span></span>
            <span style="font-size:11.5px;color:var(--gray-500);white-space:nowrap;">${hrCount} on HR rules · ${dAgent}% default ${_acRulesOpen ? '▲' : '▼'}</span>
        </button>`;
    if (!_acRulesOpen) { host.innerHTML = header; return; }

    const rows = roster.map((r, i) => {
        const rule = own[r.name] || {};
        const has  = Object.keys(rule).some(k => _acIsSet(rule[k]));
        return `<div style="display:grid;grid-template-columns:minmax(150px,1.6fr) repeat(3,1fr);gap:9px;align-items:center;padding:9px 12px;border-top:1px solid var(--gray-200);">
            <div style="min-width:0;">
                <div style="font-size:12.5px;font-weight:600;color:var(--navy);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_esc(r.name)}</div>
                <div style="font-size:10.5px;margin-top:2px;color:${has ? '#1d4ed8' : 'var(--gray-400)'};">${has ? 'own rule' : 'uses the agency default'}${hrFrom(r.name)}</div>
            </div>
            ${box(`acr_${i}_agencyPct`, rule.agencyPct, _acIsSet(c.agencyPct) ? c.agencyPct : '—', 'padding:6px 8px;font-size:12px;')}
            ${box(`acr_${i}_agentPct`,  rule.agentPct,  dAgent, 'padding:6px 8px;font-size:12px;')}
            ${box(`acr_${i}_agencyFee`, rule.agencyFee, _acIsSet(c.agencyFee) ? c.agencyFee : '—', 'padding:6px 8px;font-size:12px;')}
        </div>`;
    }).join('');

    host.innerHTML = header + `
        <div style="border:1px solid var(--gray-200);border-top:none;border-radius:0 0 10px 10px;padding:14px;">
            ${_acHrRulesHtml(admin)}
            <div style="font-size:11px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;margin-bottom:4px;">Agency Profile rules — for agents with no HR commission rules</div>
            <p style="font-size:11px;color:var(--gray-400);margin:0 0 10px;">The same rules as AMS → Agency Profile → Commission Rules.</p>
            <div style="font-size:11px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;margin-bottom:8px;">Agency default</div>
            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:8px;">
                <div><label style="${label}" for="acr_def_agencyPct">Agency commission %</label>${box('acr_def_agencyPct', c.agencyPct, '')}</div>
                <div><label style="${label}" for="acr_def_agentPct">Agent share % of earned commission</label>${box('acr_def_agentPct', dAgent, '')}</div>
                <div><label style="${label}" for="acr_def_agencyFee">Default agency fee ($)</label>${box('acr_def_agencyFee', c.agencyFee, '')}</div>
            </div>
            <p style="font-size:11.5px;color:var(--gray-500);margin:0 0 16px;">
                Standard rule: an agent with no HR commission rules is paid <strong>${dAgent}%</strong> of the commission the carrier paid on their policies —
                new business and renewals alike — unless they have their own rule below. Agent commission uses the agent %;
                the agency % and fee are recorded with the rule and do not change the payout.
            </p>
            <div style="font-size:11px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;margin-bottom:8px;">Agent rules</div>
            <div style="overflow-x:auto;"><div style="border:1px solid var(--gray-200);border-radius:10px;overflow:hidden;min-width:520px;">
                <div style="display:grid;grid-template-columns:minmax(150px,1.6fr) repeat(3,1fr);gap:9px;padding:9px 12px;background:#f8fafc;font-size:10px;font-weight:700;color:var(--gray-500);text-transform:uppercase;letter-spacing:.3px;">
                    <div>Agent</div><div>Agency %</div><div>Agent %</div><div>Fee ($)</div>
                </div>
                ${rows || '<div style="padding:14px;font-size:12px;color:var(--gray-400);">No agents yet — add them under Agents.</div>'}
            </div></div>
            <p style="font-size:11px;color:var(--gray-400);margin:8px 0 14px;">
                Leave a box empty to follow the agency default. The roster is the Binder Book's, the same list the AMS shows.
                A change saved here appears in the AMS, and the other way round.
            </p>
            ${admin
                ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                       <button class="btn-primary btn-sm" id="acRulesSaveBtn" onclick="acSaveRules()"><i data-lucide="save"></i> Save Rules</button>
                       <button class="btn-secondary btn-sm" id="acRulesDiscardBtn" onclick="acDiscardRules()" style="display:none;">Discard Changes</button>
                       <span id="acRulesStatus" style="font-size:12px;color:var(--gray-500);"></span>
                   </div>`
                : '<p style="font-size:12px;color:var(--gray-500);margin:0;">Only an administrator can change the rules.</p>'}
        </div>`;
}

function acToggleRules() {
    if (_acRulesDirty && _acRulesOpen && !confirm('Close the rules without saving your changes?')) return;
    _acRulesOpen = !_acRulesOpen;
    _acRulesDirty = false;
    _acRenderRules(true);
    refreshIcons();
}

function acRulesChanged() {
    _acRulesDirty = true;
    const status = document.getElementById('acRulesStatus');
    if (status) { status.textContent = 'Unsaved changes'; status.style.color = '#b45309'; }
    const discard = document.getElementById('acRulesDiscardBtn');
    if (discard) discard.style.display = '';
}

function acDiscardRules() {
    _acRulesDirty = false;
    _acRenderRules(true);
    refreshIcons();
}

// Read the form back into the AMS's shape. Returns { error } on the first box
// that is not a usable number, so nothing half-valid is saved.
function _acReadRulesForm() {
    const read = (id, what, isPct) => {
        const el = document.getElementById(id);
        const raw = el ? el.value.trim() : '';
        if (raw === '') return '';
        const n = Number(raw);
        if (!isFinite(n) || n < 0 || (isPct && n > 100)) throw new Error(`${what} must be ${isPct ? 'between 0 and 100' : '0 or more'}.`);
        return n;
    };
    try {
        const out = {
            agencyPct: read('acr_def_agencyPct', 'Agency commission %', true),
            agentPct:  read('acr_def_agentPct',  'Agent share %', true),
            agencyFee: read('acr_def_agencyFee', 'Default agency fee', false),
            agents: {}
        };
        _acRulesRoster.forEach((name, i) => {
            const one = {};
            [['agencyPct', 'Agency %', true], ['agentPct', 'Agent %', true], ['agencyFee', 'Fee', false]].forEach(([k, what, isPct]) => {
                const v = read(`acr_${i}_${k}`, `${name}: ${what}`, isPct);
                if (v !== '') one[k] = v;
            });
            out.agents[name] = one;
        });
        return out;
    } catch (e) {
        return { error: e.message };
    }
}

async function acSaveRules() {
    if (currentRole !== 'admin') return;
    const form = _acReadRulesForm();
    if (form.error) { alert(form.error); return; }

    const btn = document.getElementById('acRulesSaveBtn');
    // Looked up each time: a successful save redraws the form under it.
    const say = (text, color) => {
        const status = document.getElementById('acRulesStatus');
        if (status) { status.textContent = text; status.style.color = color || 'var(--gray-500)'; }
    };
    if (btn) btn.disabled = true;
    say('Saving…');

    // One shared row, also edited from the AMS. Take the cloud's copy and
    // change only the commission rules on it, so nothing else the AMS saved
    // there (name, locations, folders) is written back stale.
    const res = await driveGetResult('agencyProfile');
    if (!res.ok) {
        if (btn) btn.disabled = false;
        say('Could not reach the cloud — nothing was saved. Try again in a moment.', '#dc2626');
        return;
    }
    let rec = res.value;
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
        try { rec = JSON.parse(localStorage.getItem('agencyProfile')) || {}; } catch (e) { rec = {}; }
    }
    const prev   = (rec.commission && typeof rec.commission === 'object') ? rec.commission : {};
    // Agents shown here are replaced; a rule for anyone not on this roster
    // is left exactly as it was.
    const agents = Object.assign({}, prev.agents || {});
    Object.keys(form.agents).forEach(name => {
        if (Object.keys(form.agents[name]).length) agents[name] = form.agents[name];
        else delete agents[name];
    });
    rec.commission = Object.assign({}, prev, {
        agencyPct: form.agencyPct, agentPct: form.agentPct, agencyFee: form.agencyFee, agents
    });
    rec.updatedAt = new Date().toISOString();
    rec.updatedBy = currentUser || '';

    _lsMirror('agencyProfile', JSON.stringify(rec));
    const ok = await driveSet('agencyProfile', rec);
    _acRulesDirty = false;
    renderAgentCommissions(csCurrentMonthKey);
    _acRenderRules(true);
    refreshIcons();
    say(ok ? 'Saved ✓ — the AMS shows the same rules.'
           : 'Saved on this device. The cloud copy updates on the next sync.', ok ? '#059669' : '#b45309');
}

// The AMS writes the same row, so look for a newer copy whenever this screen
// opens rather than waiting up to a minute for the background sync.
async function _acPullRules() {
    // A save from here is still on its way up; the cloud copy is the older one.
    if (localStorage.getItem(_dirtyKey('agencyProfile')) !== null) return false;
    const res = await driveGetResult('agencyProfile');
    if (!res.ok || !res.value || typeof res.value !== 'object' || Array.isArray(res.value)) return false;
    const str = JSON.stringify(res.value);
    if (str === localStorage.getItem('agencyProfile')) return false;
    _lsMirror('agencyProfile', str);
    return true;
}

// ── Policy Adjustments — everything that is NOT new business, renewal, or
// rewrite (endorsements, credit endorsements, cancellations, reinstatements,
// abbreviated Excel-import codes like "End"/"Canc", etc). ──
function _csIsAdjustment(e) {
    const t = (e.transaction || '').trim().toLowerCase();
    if (!t) return false;
    if (/^new/.test(t)) return false;      // "New", "New Business"
    if (/renew/.test(t)) return false;     // "Renewal", "Renew A-B", "Renewal Quote"
    if (/rewrite/.test(t)) return false;   // "Rewrite"
    return true;                           // Endorsement, Credit Endorsement, Cancel Pro Rate,
                                            // Reinstatement, "End", "Canc", Policy Change, etc.
}

function renderCSAdjustments(monthKey) {
    const stmt = csGetCombined(monthKey);
    const tbody = document.getElementById('csAdjustmentsBody');
    if (!stmt || !tbody) return;

    const rows = stmt.entries.filter(_csIsAdjustment);
    if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--gray-400);padding:24px;">No adjustments in this statement.</td></tr>';
        document.getElementById('csAdjustmentsTotal').textContent = '$0.00';
        return;
    }

    tbody.innerHTML = rows.map((e, i) => {
        const bg = i % 2 === 0 ? '' : 'background:#f9fafb;';
        const commColor = e.commission >= 0 ? '#059669' : '#dc2626';
        const agentBadge = e.agentMatch
            ? `<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">${e.agentMatch}</span>`
            : `<span style="background:#fffbeb;color:#92400e;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">⚠️ Unassigned</span>`;
        return `<tr style="${bg}border-bottom:1px solid var(--gray-100);">
            <td style="padding:8px 10px;font-size:13px;">${_csClientName(e) || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;font-family:monospace;color:var(--gray-600);">${e.policyNumber || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;font-weight:600;color:#c2410c;">${e.transaction || '—'}</td>
            <td style="padding:8px 10px;font-size:12px;">${e.carrier}</td>
            <td style="padding:8px 10px;text-align:right;font-weight:700;color:${commColor};">$${e.commission.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
            <td style="padding:8px 10px;">${agentBadge}</td>
        </tr>`;
    }).join('');

    const total = rows.reduce((s, e) => s + e.commission, 0);
    const totalEl = document.getElementById('csAdjustmentsTotal');
    totalEl.textContent = `$${total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
    totalEl.style.color = total >= 0 ? '#059669' : '#dc2626';
    refreshIcons();
}

function exportCSAdjustmentsCSV() {
    const stmt = csGetCombined(csCurrentMonthKey);
    if (!stmt) return;
    const rows = stmt.entries.filter(_csIsAdjustment);
    const csvRows = [['Client Name', 'Policy Number', 'Transaction Type', 'Carrier', 'Commission', 'Agent']];
    rows.forEach(e => csvRows.push([_csClientName(e), e.policyNumber || '', e.transaction || '', e.carrier, e.commission.toFixed(2), e.agentMatch || 'Unassigned']));
    const total = rows.reduce((s, e) => s + e.commission, 0);
    csvRows.push(['Adjustments Total', '', '', '', total.toFixed(2), '']);

    const csv = csvRows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Policy_Adjustments_${csCurrentMonthKey.replace(/\s+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function resetCSFilters() {
    ['csCarrierFilter','csTxnFilter','csAgentFilter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    filterCSEntries();
}

// Start over: removes every statement on the Commission Statements page.
// The uploaded PDFs in Documents are kept, a copy is downloaded first, and
// the daily Cloud Backups still hold the old statements for a week.
async function clearAllCommissionStatements() {
    if (!isAgentAdmin()) { alert('Only administrators can clear commission statements.'); return; }
    const keys = Object.keys(commissionStatements || {});
    if (!keys.length) { alert('There are no commission statements to clear.'); return; }
    const months = [...new Set(keys.map(csMonthOf))];
    if (!confirm(`Clear ALL ${keys.length} commission statements (${months.length} months) from this page?\n\nA copy is downloaded to this computer first. The PDFs in Documents are not touched.`)) return;
    const typed = prompt('Type CLEAR to confirm.');
    if (String(typed || '').trim().toUpperCase() !== 'CLEAR') { alert('Nothing was cleared (CLEAR was not typed).'); return; }
    try {
        const blob = new Blob([JSON.stringify(commissionStatements, null, 1)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'commission_statements_backup_' + new Date().toISOString().slice(0, 10) + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { if (!confirm('Could not download the backup copy. Clear anyway?')) return; }
    commissionStatements = {};
    localStorage.setItem('commissionStatements', '{}');
    const saved = await _csSaveStatementsCloud(), ok = saved.ok;
    if (window.UIBAudit) UIBAudit.log('commission_statements_cleared', 'all', { statements: keys.length, months });
    csCurrentMonthKey = null; csViewAgent = null; csViewMonth = null;
    loadCommissionStatementsList();
    alert(ok ? 'All commission statements were cleared. Upload them again with "Upload Statement" or the AI processor.'
             : 'Cleared on this device, but the cloud refused the change (' + saved.why + '). Other devices still show the old statements. Send Claude this message.');
}

function deleteCSStatement(monthKey) {
    if (!monthKey) return;
    // A month tab combines every carrier's statement for that month.
    const keys = csKeysForMonth(monthKey);
    if (!keys.length) return;
    const listing = keys.map(k => `  • ${k}`).join('\n');
    if (!confirm(`Delete ALL ${keys.length} commission statement${keys.length > 1 ? 's' : ''} for ${monthKey}?\n\n${listing}\n\nThis cannot be undone.`)) return;
    keys.forEach(k => { delete commissionStatements[k]; });
    saveCommissionStatements();
    csCurrentMonthKey = null;
    loadCommissionStatementsList();
}

// ============================================================
// PRODUCTION DASHBOARD
// ============================================================

let _prodPeriod = 'today';
let _prodView   = 'table';
let _prodSortCol = 'entryDate';
let _prodSortDir = -1; // -1 = descending (newest first)

function showProductionDashboard() {
    const modal = document.getElementById('productionDashboardModal');
    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);

    // Refresh allData from localStorage in case it was updated
    allData = JSON.parse(localStorage.getItem('binderData')) || [];

    // Populate Agent filter from the shared agent list
    const agents = getAllAgents();
    const agentSel = document.getElementById('prodAgentFilter');
    if (agentSel) agentSel.innerHTML =
        '<option value="">All Agents</option>' +
        agents.map(a => `<option value="${a}">${a}</option>`).join('');

    // Populate LOB filter
    const lobs = [...new Set(allData.map(d => d.lineOfBusiness).filter(Boolean))].sort();
    const lobSel = document.getElementById('prodLOBFilter');
    if (lobSel) lobSel.innerHTML =
        '<option value="">All LOBs</option>' +
        lobs.map(l => `<option value="${l}">${l}</option>`).join('');

    // Populate Location filter
    const locs = [...new Set(allData.map(d => d.location).filter(Boolean))].sort();
    const locSel = document.getElementById('prodLocationFilter');
    if (locSel) locSel.innerHTML =
        '<option value="">All Locations</option>' +
        locs.map(l => `<option value="${l}">${l}</option>`).join('');

    // Set default custom range (first of current month → today)
    const today = getEasternDateString();
    const firstOfMonth = today.slice(0, 7) + '-01';
    const dateFrom = document.getElementById('prodDateFrom');
    const dateTo   = document.getElementById('prodDateTo');
    if (dateFrom) dateFrom.value = firstOfMonth;
    if (dateTo)   dateTo.value   = today;

    // Reset to "today" view
    _prodPeriod  = 'today';
    _prodView    = 'table';
    _prodSortCol = 'entryDate';
    _prodSortDir = -1;
    prodSetPeriod('today');

    refreshIcons();
}

function prodSetPeriod(period) {
    _prodPeriod = period;
    ['today','month','year','all','custom'].forEach(p => {
        const tab = document.getElementById('prodTab_' + p);
        if (tab) tab.className = 'prod-tab' + (p === period ? ' prod-tab-active' : '');
    });
    const customRange = document.getElementById('prodCustomRange');
    if (customRange) customRange.style.display = period === 'custom' ? 'flex' : 'none';
    prodApplyFilters();
}

function prodGetFilteredData() {
    const today = getEasternDateString();
    const year  = today.slice(0, 4);
    const month = today.slice(0, 7);
    const agentF = document.getElementById('prodAgentFilter')?.value    || '';
    const lobF   = document.getElementById('prodLOBFilter')?.value      || '';
    const locF   = document.getElementById('prodLocationFilter')?.value || '';
    const dateFrom = document.getElementById('prodDateFrom')?.value || '';
    const dateTo   = document.getElementById('prodDateTo')?.value   || '';

    return _binderBookEntries().filter(d => {
        const date = (d.entryDate || '').slice(0, 10);
        if (_prodPeriod === 'today'  && date !== today)                return false;
        if (_prodPeriod === 'month'  && !date.startsWith(month))       return false;
        if (_prodPeriod === 'year'   && !date.startsWith(year))        return false;
        if (_prodPeriod === 'custom') {
            if (dateFrom && date < dateFrom) return false;
            if (dateTo   && date > dateTo)   return false;
        }
        if (agentF && d.agent           !== agentF) return false;
        if (lobF   && d.lineOfBusiness  !== lobF)   return false;
        if (locF   && (d.location || '') !== locF)  return false;
        return true;
    });
}

function prodApplyFilters() {
    const data = prodGetFilteredData();
    prodRenderStats(data);

    const sub  = document.getElementById('prodHeaderSub');
    const label = { today:'Today', month:'This Month', year:'This Year', all:'All Time', custom:'Custom Range' }[_prodPeriod] || '';
    if (sub) sub.textContent = `${data.length} polic${data.length === 1 ? 'y' : 'ies'} · ${label}`;

    if (_prodView === 'chart') {
        prodRenderChart(data);
    } else {
        prodRenderTable(data);
    }
}

function prodRenderStats(data) {
    const totalPrem  = data.reduce((s, d) => s + (parseFloat(d.totalPremium) || 0), 0);
    const totalBase  = data.reduce((s, d) => s + (parseFloat(d.basePremium)  || 0), 0);
    const avgPrem    = data.length > 0 ? totalPrem / data.length : 0;
    const agentCount = new Set(data.map(d => d.agent).filter(Boolean)).size;
    const carrCount  = new Set(data.map(d => d.company).filter(Boolean)).size;
    const fmt  = v => '$' + Math.round(v).toLocaleString();
    const fmt2 = v => '$' + v.toLocaleString(undefined, { minimumFractionDigits:2, maximumFractionDigits:2 });

    document.getElementById('prodStatsRow').innerHTML = `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px 18px;">
            <div style="font-size:10px;font-weight:700;color:#1e40af;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:5px;">Total Policies</div>
            <div style="font-size:28px;font-weight:800;color:#0d1f3c;line-height:1;">${data.length.toLocaleString()}</div>
            <div style="font-size:11px;color:#3b82f6;margin-top:4px;">${agentCount} agent${agentCount!==1?'s':''} · ${carrCount} carrier${carrCount!==1?'s':''}</div>
        </div>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:14px 18px;">
            <div style="font-size:10px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:5px;">Total Premium</div>
            <div style="font-size:28px;font-weight:800;color:#0d1f3c;line-height:1;">${fmt(totalPrem)}</div>
            <div style="font-size:11px;color:#059669;margin-top:4px;">Base: ${fmt(totalBase)}</div>
        </div>
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:14px 18px;">
            <div style="font-size:10px;font-weight:700;color:#9a3412;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:5px;">Avg Premium</div>
            <div style="font-size:28px;font-weight:800;color:#0d1f3c;line-height:1;">${fmt(avgPrem)}</div>
            <div style="font-size:11px;color:#d97706;margin-top:4px;">per policy</div>
        </div>
        <div style="background:#fdf4ff;border:1px solid #e9d5ff;border-radius:10px;padding:14px 18px;">
            <div style="font-size:10px;font-weight:700;color:#7e22ce;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:5px;">Top Agent</div>
            <div style="font-size:16px;font-weight:800;color:#0d1f3c;line-height:1.2;">${prodTopAgent(data)}</div>
            <div style="font-size:11px;color:#7c3aed;margin-top:4px;">${prodTopAgentCount(data)} policies</div>
        </div>
    `;
}

function prodTopAgent(data) {
    if (data.length === 0) return '—';
    const counts = {};
    data.forEach(d => { if (d.agent) counts[d.agent] = (counts[d.agent] || 0) + 1; });
    return Object.entries(counts).sort((a,b) => b[1]-a[1])[0]?.[0] || '—';
}
function prodTopAgentCount(data) {
    if (data.length === 0) return 0;
    const counts = {};
    data.forEach(d => { if (d.agent) counts[d.agent] = (counts[d.agent] || 0) + 1; });
    return Object.entries(counts).sort((a,b) => b[1]-a[1])[0]?.[1] || 0;
}

// ── Table View ────────────────────────────────────────────────
function prodRenderTable(data) {
    const sorted = [...data].sort((a, b) => {
        let va, vb;
        if (_prodSortCol === 'totalPremium' || _prodSortCol === 'basePremium') {
            va = parseFloat(a[_prodSortCol]) || 0;
            vb = parseFloat(b[_prodSortCol]) || 0;
        } else if (_prodSortCol === 'effDate') {
            va = (a.effDate || a.effectiveDate || '').toString();
            vb = (b.effDate || b.effectiveDate || '').toString();
        } else {
            va = (a[_prodSortCol] || '').toString().toLowerCase();
            vb = (b[_prodSortCol] || '').toString().toLowerCase();
        }
        if (va < vb) return -1 * _prodSortDir;
        if (va > vb) return  1 * _prodSortDir;
        return 0;
    });

    const th = (col, lbl, align) => {
        const arrow = _prodSortCol === col ? (_prodSortDir === -1 ? ' ↓' : ' ↑') : ' <span style="opacity:.25">↕</span>';
        return `<th onclick="prodSort('${col}')"
            style="padding:10px 12px;text-align:${align||'left'};font-weight:600;color:#334155;cursor:pointer;white-space:nowrap;user-select:none;font-size:12px;">
            ${lbl}${arrow}</th>`;
    };

    // Date header carries two sort targets: entry date (top) and effective date (bottom)
    const dateTh = () => {
        const arr = c => _prodSortCol === c ? (_prodSortDir === -1 ? ' ↓' : ' ↑') : ' <span style="opacity:.25">↕</span>';
        return `<th style="padding:10px 12px;text-align:left;font-weight:600;color:#334155;white-space:nowrap;user-select:none;font-size:12px;">
            <span onclick="prodSort('entryDate')" style="cursor:pointer;">Date${arr('entryDate')}</span><br>
            <span onclick="prodSort('effDate')" style="cursor:pointer;font-size:11px;color:#94a3b8;font-weight:600;">Eff${arr('effDate')}</span></th>`;
    };

    const rows = sorted.map(d => {
        const tp   = parseFloat(d.totalPremium) || 0;
        const date = (d.entryDate || '').slice(0,10);
        const disp = date ? new Date(date + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—';
        const effRaw  = (d.effDate || d.effectiveDate || '').slice(0,10);
        const effDisp = effRaw ? new Date(effRaw + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '';
        const pnum = d.policyNumber || d.binderNumber || '—';
        const lobBadge = d.lineOfBusiness
            ? `<span style="background:#eff6ff;color:#1e40af;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;white-space:nowrap;">${d.lineOfBusiness}</span>`
            : '—';
        const typeBadge = d.policyType
            ? `<span style="background:${d.policyType==='New'?'#ecfdf5':d.policyType==='Renewal'?'#fff7ed':'#f8fafc'};color:${d.policyType==='New'?'#065f46':d.policyType==='Renewal'?'#9a3412':'#475569'};padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;">${d.policyType}</span>`
            : '—';
        const srcBadge = d.source
            ? `<span style="background:#f5f3ff;color:#5b21b6;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;white-space:nowrap;">${d.source}</span>`
            : '—';

        return `<tr style="border-bottom:1px solid #f1f5f9;"
            onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">
            <td style="padding:9px 12px;font-size:12px;color:#64748b;white-space:nowrap;">
                <div>${disp}</div>
                ${effDisp ? `<div style="font-size:11px;color:#94a3b8;margin-top:2px;">Eff: ${effDisp}</div>` : ''}
            </td>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;color:#1e40af;">${d.agent||'—'}</td>
            <td style="padding:9px 12px;font-size:13px;">${d.customerName||'—'}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;font-family:monospace;">${pnum}</td>
            <td style="padding:9px 12px;font-size:12px;">${d.company||'—'}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;">${d.mga||'—'}</td>
            <td style="padding:9px 12px;">${lobBadge}</td>
            <td style="padding:9px 12px;">${typeBadge}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;">${d.location||'—'}</td>
            <td style="padding:9px 12px;">${srcBadge}</td>
            <td style="padding:9px 12px;font-size:12px;color:#334155;">${d.referredBy||'—'}${d.giftCard?' <span title="Gift card given" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:700;white-space:nowrap;">🎁 Gift Card</span>':''}</td>
            <td style="padding:9px 12px;font-size:13px;font-weight:700;color:#059669;text-align:right;white-space:nowrap;">
                $${tp.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}
            </td>
        </tr>`;
    }).join('');

    document.getElementById('prodBody').innerHTML = `
        <div style="overflow-x:auto;border:1px solid #e2e8f0;border-radius:10px;">
            <table style="width:100%;border-collapse:collapse;min-width:1000px;">
                <thead>
                    <tr style="background:#f8fafc;border-bottom:2px solid #e2e8f0;">
                        ${dateTh()}
                        ${th('agent','Agent')}
                        ${th('customerName','Client Name')}
                        ${th('policyNumber','Policy #')}
                        ${th('company','Carrier')}
                        ${th('mga','MGA')}
                        ${th('lineOfBusiness','LOB')}
                        ${th('policyType','Type')}
                        ${th('location','Location')}
                        ${th('source','Referral Source')}
                        ${th('referredBy','Referred By')}
                        ${th('totalPremium','Premium','right')}
                    </tr>
                </thead>
                <tbody>
                    ${rows || '<tr><td colspan="12" style="text-align:center;padding:40px;color:#94a3b8;font-size:14px;">No policies found for this period.</td></tr>'}
                </tbody>
            </table>
        </div>
        <p style="margin-top:10px;font-size:12px;color:#94a3b8;text-align:center;">
            ${sorted.length} result${sorted.length!==1?'s':''} · Click any column header to sort
        </p>
    `;
    refreshIcons();
}

function prodSort(col) {
    if (_prodSortCol === col) {
        _prodSortDir *= -1;
    } else {
        _prodSortCol = col;
        _prodSortDir = (col === 'totalPremium' || col === 'basePremium' || col === 'entryDate' || col === 'effDate') ? -1 : 1;
    }
    prodRenderTable(prodGetFilteredData());
}

function prodSwitchView(view) {
    _prodView = view;
    const tBtn = document.getElementById('prodViewTable');
    const cBtn = document.getElementById('prodViewChart');
    if (tBtn) tBtn.className = (view === 'table' ? 'btn-primary' : 'btn-secondary') + ' btn-sm';
    if (cBtn) cBtn.className = (view === 'chart' ? 'btn-primary' : 'btn-secondary') + ' btn-sm';
    prodApplyFilters();
}

// ── Chart View ────────────────────────────────────────────────
function prodRenderChart(data) {
    const body     = document.getElementById('prodBody');
    const groupBy  = document.getElementById('prodChartGroupBy')?.value  || 'agent';
    const metric   = document.getElementById('prodChartMetric')?.value   || 'premium';

    // Build grouped data
    const groups = {};
    data.forEach(d => {
        let key;
        switch (groupBy) {
            case 'agent':      key = d.agent           || 'Unknown'; break;
            case 'carrier':    key = d.company          || 'Unknown'; break;
            case 'mga':        key = d.mga              || 'No MGA'; break;
            case 'lob':        key = d.lineOfBusiness   || 'Unknown'; break;
            case 'location':   key = d.location         || 'No Location'; break;
            case 'policyType': key = d.policyType       || 'Unknown'; break;
            case 'source':     key = d.source           || 'No Source'; break;
            case 'referredBy': key = d.referredBy       || 'No Referrer'; break;
            case 'day':
                key = d.entryDate
                    ? new Date(d.entryDate + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
                    : 'Unknown';
                break;
            case 'month':
                key = d.entryDate ? d.entryDate.slice(0, 7) : 'Unknown';
                break;
            default: key = d.agent || 'Unknown';
        }
        if (!groups[key]) groups[key] = { premium: 0, count: 0 };
        groups[key].premium += parseFloat(d.totalPremium) || 0;
        groups[key].count   += 1;
    });

    let barData = Object.entries(groups).map(([label, g]) => {
        const value = metric === 'count' ? g.count : metric === 'avg' ? (g.count > 0 ? g.premium / g.count : 0) : g.premium;
        return { label, value, count: g.count, premium: g.premium };
    });

    // Sort: chronological for day/month, by value otherwise
    if (groupBy === 'day' || groupBy === 'month') {
        barData.sort((a, b) => a.label < b.label ? -1 : 1);
    } else {
        barData.sort((a, b) => b.value - a.value);
    }

    const maxVal   = Math.max(...barData.map(b => b.value), 1);
    const fmtVal   = v => metric === 'count' ? v.toLocaleString() : ('$' + Math.round(v).toLocaleString());
    const metricLbl = { premium:'Total Premium ($)', count:'Number of Policies', avg:'Avg Premium ($)' }[metric] || metric;
    const groupLbl  = { agent:'Agent', carrier:'Carrier', mga:'MGA', lob:'Line of Business', location:'Location', policyType:'Policy Type', source:'Referral Source', referredBy:'Referred By', day:'Day', month:'Month' }[groupBy] || groupBy;
    const palette   = ['#1d4ed8','#059669','#7c3aed','#dc2626','#d97706','#0891b2','#be185d','#065f46','#7c2d12','#1e3a5f','#4338ca','#0f766e'];

    const barHTML = barData.length === 0
        ? '<div style="text-align:center;padding:60px;color:#94a3b8;font-size:14px;">No data for this period.</div>'
        : barData.map((b, i) => {
            const pct   = Math.max((b.value / maxVal) * 100, 2).toFixed(1);
            const color = palette[i % palette.length];
            return `<div class="prod-bar-row">
                <div class="prod-bar-label" title="${b.label}">${b.label}</div>
                <div class="prod-bar-track">
                    <div class="prod-bar-fill" style="width:${pct}%;background:${color};">
                        <span>${fmtVal(b.value)}</span>
                    </div>
                </div>
                <div class="prod-bar-count">${b.count} polic${b.count!==1?'ies':'y'}</div>
            </div>`;
        }).join('');

    body.innerHTML = `
        <!-- Chart controls -->
        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:20px;">
            <div style="display:flex;align-items:center;gap:8px;">
                <label style="font-size:13px;font-weight:700;color:#334155;white-space:nowrap;">Group by:</label>
                <select id="prodChartGroupBy" onchange="prodApplyFilters()"
                    style="padding:7px 12px;border:1px solid #e2e8f0;border-radius:6px;font-size:13px;background:#fff;min-width:160px;cursor:pointer;">
                    <option value="agent"      ${groupBy==='agent'      ?'selected':''}>Agent</option>
                    <option value="carrier"    ${groupBy==='carrier'    ?'selected':''}>Carrier</option>
                    <option value="mga"        ${groupBy==='mga'        ?'selected':''}>MGA</option>
                    <option value="lob"        ${groupBy==='lob'        ?'selected':''}>Line of Business</option>
                    <option value="policyType" ${groupBy==='policyType' ?'selected':''}>Policy Type</option>
                    <option value="location"   ${groupBy==='location'   ?'selected':''}>Location</option>
                    <option value="source"     ${groupBy==='source'     ?'selected':''}>Referral Source</option>
                    <option value="referredBy" ${groupBy==='referredBy' ?'selected':''}>Referred By</option>
                    <option value="day"        ${groupBy==='day'        ?'selected':''}>Day</option>
                    <option value="month"      ${groupBy==='month'      ?'selected':''}>Month</option>
                </select>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
                <label style="font-size:13px;font-weight:700;color:#334155;white-space:nowrap;">Show:</label>
                <select id="prodChartMetric" onchange="prodApplyFilters()"
                    style="padding:7px 12px;border:1px solid #e2e8f0;border-radius:6px;font-size:13px;background:#fff;min-width:180px;cursor:pointer;">
                    <option value="premium" ${metric==='premium'?'selected':''}>Total Premium ($)</option>
                    <option value="count"   ${metric==='count'  ?'selected':''}>Number of Policies</option>
                    <option value="avg"     ${metric==='avg'    ?'selected':''}>Average Premium ($)</option>
                </select>
            </div>
            <div style="margin-left:auto;font-size:12px;color:#94a3b8;">${barData.length} group${barData.length!==1?'s':''} · ${data.length} polic${data.length!==1?'ies':'y'}</div>
        </div>

        <!-- Chart title -->
        <h4 style="font-size:14px;font-weight:700;color:#0d1f3c;margin:0 0 16px;">
            <i data-lucide="bar-chart-2" style="width:15px;height:15px;vertical-align:-2px;"></i>
            ${metricLbl} <span style="color:#64748b;font-weight:500;">by</span> ${groupLbl}
        </h4>

        <!-- Bars -->
        <div style="padding-bottom:12px;">${barHTML}</div>
    `;
    refreshIcons();
}

// ── Export ────────────────────────────────────────────────────
function prodExportCSV() {
    const data = prodGetFilteredData();
    if (data.length === 0) { alert('No data to export for this period.'); return; }

    const headers = ['Date','Effective Date','Agent','Client Name','Policy #','Binder #','Carrier','LOB','Policy Type','Location','MGA','Referral Source','Referred By','Gift Card','Down','Agency Fee','Base Premium','Total Premium','Payment Type'];
    const rows = data.map(d => [
        d.entryDate         || '',
        d.effDate || d.effectiveDate || '',
        d.agent             || '',
        d.customerName      || '',
        d.policyNumber      || '',
        d.binderNumber      || '',
        d.company           || '',
        d.lineOfBusiness    || '',
        d.policyType        || '',
        d.location          || '',
        d.mga               || '',
        d.source            || '',
        d.referredBy        || '',
        d.giftCard ? 'Yes' : '',
        d.down              || 0,
        d.agencyFee         || 0,
        d.basePremium       || 0,
        d.totalPremium      || 0,
        d.paymentType       || ''
    ].map(v => `"${String(v).replace(/"/g,'""')}"`).join(','));

    const csv  = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `production_${_prodPeriod}_${getEasternDateString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

// ============================================================
// INLINE PRODUCTION DASHBOARD (agent page — apd_ prefix)
// ============================================================

let _apdPeriod  = 'today';
let _apdView    = 'table';
let _apdSortCol = 'entryDate';
let _apdSortDir = -1;

function _apdSaveState() {
    const state = {
        period:  _apdPeriod,
        view:    _apdView,
        sortCol: _apdSortCol,
        sortDir: _apdSortDir,
        agent:   document.getElementById('apd_agentFilter')?.value    || '',
        lob:     document.getElementById('apd_lobFilter')?.value      || '',
        loc:     document.getElementById('apd_locationFilter')?.value || '',
        type:    document.getElementById('apd_typeFilter')?.value     || '',
        dateFrom: document.getElementById('apd_dateFrom')?.value || '',
        dateTo:   document.getElementById('apd_dateTo')?.value   || '',
    };
    localStorage.setItem('apdState', JSON.stringify(state));
}

function apdInit() {
    // Refresh allData
    allData = JSON.parse(localStorage.getItem('binderData')) || [];

    // Restore saved state (fall back to defaults if none)
    const saved = JSON.parse(localStorage.getItem('apdState') || 'null');
    _apdPeriod  = saved?.period  || 'today';
    _apdView    = saved?.view    || 'table';
    _apdSortCol = saved?.sortCol || 'entryDate';
    _apdSortDir = saved?.sortDir ?? -1;

    // Populate Agent filter
    const agents = getAllAgents();
    const agentSel = document.getElementById('apd_agentFilter');
    if (agentSel) {
        agentSel.innerHTML =
            '<option value="">All Agents</option>' +
            agents.map(a => `<option value="${a}">${a}</option>`).join('');
        if (saved?.agent) agentSel.value = saved.agent;
    }

    // Populate LOB filter
    const lobs = [...new Set(allData.map(d => d.lineOfBusiness).filter(Boolean))].sort();
    const lobSel = document.getElementById('apd_lobFilter');
    if (lobSel) {
        lobSel.innerHTML =
            '<option value="">All LOBs</option>' +
            lobs.map(l => `<option value="${l}">${l}</option>`).join('');
        if (saved?.lob) lobSel.value = saved.lob;
    }

    // Populate Location filter
    const locs = [...new Set(allData.map(d => d.location).filter(Boolean))].sort();
    const locSel = document.getElementById('apd_locationFilter');
    if (locSel) {
        locSel.innerHTML =
            '<option value="">All Locations</option>' +
            locs.map(l => `<option value="${l}">${l}</option>`).join('');
        if (saved?.loc) locSel.value = saved.loc;
    }

    // Restore Type filter
    const typeSel = document.getElementById('apd_typeFilter');
    if (typeSel && saved?.type) typeSel.value = saved.type;

    // Restore or default custom range
    const today = getEasternDateString();
    const firstOfMonth = today.slice(0, 7) + '-01';
    const dFrom = document.getElementById('apd_dateFrom');
    const dTo   = document.getElementById('apd_dateTo');
    if (dFrom) dFrom.value = saved?.dateFrom || firstOfMonth;
    if (dTo)   dTo.value   = saved?.dateTo   || today;

    apdSetPeriod(_apdPeriod);
    refreshIcons();
}

function apdSetPeriod(period) {
    _apdPeriod = period;
    ['today','month','year','all','custom'].forEach(p => {
        const tab = document.getElementById('apd_tab_' + p);
        if (tab) tab.className = 'prod-tab' + (p === period ? ' prod-tab-active' : '');
    });
    const cr = document.getElementById('apd_customRange');
    if (cr) cr.style.display = period === 'custom' ? 'flex' : 'none';
    _apdSaveState();
    apdApplyFilters();
}

function apdGetFilteredData() {
    const today  = getEasternDateString();
    const year   = today.slice(0, 4);
    const month  = today.slice(0, 7);
    const agentF = document.getElementById('apd_agentFilter')?.value    || '';
    const lobF   = document.getElementById('apd_lobFilter')?.value      || '';
    const locF   = document.getElementById('apd_locationFilter')?.value || '';
    const typeF  = document.getElementById('apd_typeFilter')?.value     || '';
    const dFrom  = document.getElementById('apd_dateFrom')?.value || '';
    const dTo    = document.getElementById('apd_dateTo')?.value   || '';

    return _binderBookEntries().filter(d => {
        const date = (d.entryDate || '').slice(0, 10);
        if (_apdPeriod === 'today'  && date !== today)            return false;
        if (_apdPeriod === 'month'  && !date.startsWith(month))   return false;
        if (_apdPeriod === 'year'   && !date.startsWith(year))    return false;
        if (_apdPeriod === 'custom') {
            if (dFrom && date < dFrom) return false;
            if (dTo   && date > dTo)   return false;
        }
        if (agentF && d.agent           !== agentF) return false;
        if (lobF   && d.lineOfBusiness  !== lobF)   return false;
        if (locF   && (d.location || '') !== locF)  return false;
        if (typeF  && d.policyType      !== typeF)  return false;
        return true;
    });
}

function apdApplyFilters() {
    _apdSaveState();
    const data = apdGetFilteredData();
    apdRenderStats(data);

    const sub   = document.getElementById('apd_headerSub');
    const label = { today:'Today', month:'This Month', year:'This Year', all:'All Time', custom:'Custom Range' }[_apdPeriod] || '';
    if (sub) sub.textContent = `${data.length} polic${data.length === 1 ? 'y' : 'ies'} · ${label}`;

    if (_apdView === 'chart') {
        apdRenderChart(data);
    } else {
        apdRenderTable(data);
    }
}

function apdRenderStats(data) {
    const totalPrem  = data.reduce((s, d) => s + (parseFloat(d.totalPremium) || 0), 0);
    const totalBase  = data.reduce((s, d) => s + (parseFloat(d.basePremium)  || 0), 0);
    const avgPrem    = data.length > 0 ? totalPrem / data.length : 0;
    const agentCount = new Set(data.map(d => d.agent).filter(Boolean)).size;
    const carrCount  = new Set(data.map(d => d.company).filter(Boolean)).size;
    const fmt = v => '$' + Math.round(v).toLocaleString();

    document.getElementById('apd_statsRow').innerHTML = `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px 16px;">
            <div style="font-size:10px;font-weight:700;color:#1e40af;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">Total Policies</div>
            <div style="font-size:26px;font-weight:800;color:#0d1f3c;line-height:1;">${data.length.toLocaleString()}</div>
            <div style="font-size:11px;color:#3b82f6;margin-top:3px;">${agentCount} agent${agentCount!==1?'s':''} · ${carrCount} carrier${carrCount!==1?'s':''}</div>
        </div>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px 16px;">
            <div style="font-size:10px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">Total Premium</div>
            <div style="font-size:26px;font-weight:800;color:#0d1f3c;line-height:1;">${fmt(totalPrem)}</div>
            <div style="font-size:11px;color:#059669;margin-top:3px;">Base: ${fmt(totalBase)}</div>
        </div>
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:12px 16px;">
            <div style="font-size:10px;font-weight:700;color:#9a3412;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">Avg Premium</div>
            <div style="font-size:26px;font-weight:800;color:#0d1f3c;line-height:1;">${fmt(avgPrem)}</div>
            <div style="font-size:11px;color:#d97706;margin-top:3px;">per policy</div>
        </div>
        <div style="background:#fdf4ff;border:1px solid #e9d5ff;border-radius:10px;padding:12px 16px;">
            <div style="font-size:10px;font-weight:700;color:#7e22ce;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">Top Agent</div>
            <div style="font-size:16px;font-weight:800;color:#0d1f3c;line-height:1.2;">${prodTopAgent(data)}</div>
            <div style="font-size:11px;color:#7c3aed;margin-top:3px;">${prodTopAgentCount(data)} policies</div>
        </div>
    `;
}

function apdRenderTable(data) {
    const sorted = [...data].sort((a, b) => {
        let va, vb;
        if (_apdSortCol === 'totalPremium' || _apdSortCol === 'basePremium') {
            va = parseFloat(a[_apdSortCol]) || 0;
            vb = parseFloat(b[_apdSortCol]) || 0;
        } else if (_apdSortCol === 'effDate') {
            va = (a.effDate || a.effectiveDate || '').toString();
            vb = (b.effDate || b.effectiveDate || '').toString();
        } else {
            va = (a[_apdSortCol] || '').toString().toLowerCase();
            vb = (b[_apdSortCol] || '').toString().toLowerCase();
        }
        if (va < vb) return -1 * _apdSortDir;
        if (va > vb) return  1 * _apdSortDir;
        return 0;
    });

    const th = (col, lbl, align) => {
        const arrow = _apdSortCol === col ? (_apdSortDir === -1 ? ' ↓' : ' ↑') : ' <span style="opacity:.25">↕</span>';
        return `<th onclick="apdSort('${col}')"
            style="padding:10px 12px;text-align:${align||'left'};font-weight:600;color:#334155;cursor:pointer;white-space:nowrap;user-select:none;font-size:12px;">
            ${lbl}${arrow}</th>`;
    };

    // Date header carries two sort targets: entry date (top) and effective date (bottom)
    const dateTh = () => {
        const arr = c => _apdSortCol === c ? (_apdSortDir === -1 ? ' ↓' : ' ↑') : ' <span style="opacity:.25">↕</span>';
        return `<th style="padding:10px 12px;text-align:left;font-weight:600;color:#334155;white-space:nowrap;user-select:none;font-size:12px;">
            <span onclick="apdSort('entryDate')" style="cursor:pointer;">Date${arr('entryDate')}</span><br>
            <span onclick="apdSort('effDate')" style="cursor:pointer;font-size:11px;color:#94a3b8;font-weight:600;">Eff${arr('effDate')}</span></th>`;
    };

    const rows = sorted.map(d => {
        const tp   = parseFloat(d.totalPremium) || 0;
        const date = (d.entryDate || '').slice(0,10);
        const disp = date ? new Date(date + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—';
        const effRaw  = (d.effDate || d.effectiveDate || '').slice(0,10);
        const effDisp = effRaw ? new Date(effRaw + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '';
        const pnum = d.policyNumber || d.binderNumber || '—';
        const lobBadge = d.lineOfBusiness
            ? `<span style="background:#eff6ff;color:#1e40af;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;white-space:nowrap;">${d.lineOfBusiness}</span>`
            : '—';
        const typeBadge = d.policyType
            ? `<span style="background:${d.policyType==='New'?'#ecfdf5':d.policyType==='Renewal'?'#fff7ed':'#f8fafc'};color:${d.policyType==='New'?'#065f46':d.policyType==='Renewal'?'#9a3412':'#475569'};padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;">${d.policyType}</span>`
            : '—';
        const srcBadge = d.source
            ? `<span style="background:#f5f3ff;color:#5b21b6;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;white-space:nowrap;">${d.source}</span>`
            : '—';
        return `<tr style="border-bottom:1px solid #f1f5f9;"
            onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background=''">
            <td style="padding:9px 12px;font-size:12px;color:#64748b;white-space:nowrap;">
                <div>${disp}</div>
                ${effDisp ? `<div style="font-size:11px;color:#94a3b8;margin-top:2px;">Eff: ${effDisp}</div>` : ''}
            </td>
            <td style="padding:9px 12px;font-size:13px;font-weight:600;color:#1e40af;">${d.agent||'—'}</td>
            <td style="padding:9px 12px;font-size:13px;">${d.customerName||'—'}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;font-family:monospace;">${pnum}</td>
            <td style="padding:9px 12px;font-size:12px;">${d.company||'—'}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;">${d.mga||'—'}</td>
            <td style="padding:9px 12px;">${lobBadge}</td>
            <td style="padding:9px 12px;">${typeBadge}</td>
            <td style="padding:9px 12px;font-size:12px;color:#64748b;">${d.location||'—'}</td>
            <td style="padding:9px 12px;">${srcBadge}</td>
            <td style="padding:9px 12px;font-size:12px;color:#334155;">${d.referredBy||'—'}${d.giftCard?' <span title="Gift card given" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:700;white-space:nowrap;">🎁 Gift Card</span>':''}</td>
            <td style="padding:9px 12px;font-size:13px;font-weight:700;color:#059669;text-align:right;white-space:nowrap;">
                $${tp.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}
            </td>
        </tr>`;
    }).join('');

    document.getElementById('apd_body').innerHTML = `
        <div style="overflow-x:auto;border:1px solid #e2e8f0;border-radius:10px;">
            <table style="width:100%;border-collapse:collapse;min-width:1000px;">
                <thead>
                    <tr style="background:#f8fafc;border-bottom:2px solid #e2e8f0;">
                        ${dateTh()}
                        ${th('agent','Agent')}
                        ${th('customerName','Client Name')}
                        ${th('policyNumber','Policy #')}
                        ${th('company','Carrier')}
                        ${th('mga','MGA')}
                        ${th('lineOfBusiness','LOB')}
                        ${th('policyType','Type')}
                        ${th('location','Location')}
                        ${th('source','Referral Source')}
                        ${th('referredBy','Referred By')}
                        ${th('totalPremium','Premium','right')}
                    </tr>
                </thead>
                <tbody>
                    ${rows || '<tr><td colspan="12" style="text-align:center;padding:40px;color:#94a3b8;font-size:14px;">No policies found for this period.</td></tr>'}
                </tbody>
            </table>
        </div>
        <p style="margin-top:10px;font-size:12px;color:#94a3b8;text-align:center;">
            ${sorted.length} result${sorted.length!==1?'s':''} · Click any column header to sort
        </p>
    `;
    refreshIcons();
}

function apdSort(col) {
    if (_apdSortCol === col) {
        _apdSortDir *= -1;
    } else {
        _apdSortCol = col;
        _apdSortDir = (col === 'totalPremium' || col === 'basePremium' || col === 'entryDate' || col === 'effDate') ? -1 : 1;
    }
    apdRenderTable(apdGetFilteredData());
}

function apdSwitchView(view) {
    _apdView = view;
    _apdSaveState();
    const tBtn = document.getElementById('apd_viewTable');
    const cBtn = document.getElementById('apd_viewChart');
    if (tBtn) tBtn.className = (view === 'table' ? 'btn-primary' : 'btn-secondary') + ' btn-sm';
    if (cBtn) cBtn.className = (view === 'chart' ? 'btn-primary' : 'btn-secondary') + ' btn-sm';
    apdApplyFilters();
}

function apdRenderChart(data) {
    const body    = document.getElementById('apd_body');
    const groupBy = document.getElementById('apd_chartGroupBy')?.value || 'agent';
    const metric  = document.getElementById('apd_chartMetric')?.value  || 'premium';

    const groups = {};
    data.forEach(d => {
        let key;
        switch (groupBy) {
            case 'agent':      key = d.agent           || 'Unknown'; break;
            case 'carrier':    key = d.company          || 'Unknown'; break;
            case 'mga':        key = d.mga              || 'No MGA'; break;
            case 'lob':        key = d.lineOfBusiness   || 'Unknown'; break;
            case 'location':   key = d.location         || 'No Location'; break;
            case 'policyType': key = d.policyType       || 'Unknown'; break;
            case 'source':     key = d.source           || 'No Source'; break;
            case 'referredBy': key = d.referredBy       || 'No Referrer'; break;
            case 'day':
                key = d.entryDate
                    ? new Date(d.entryDate + 'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})
                    : 'Unknown';
                break;
            case 'month':
                key = d.entryDate ? d.entryDate.slice(0, 7) : 'Unknown';
                break;
            default: key = d.agent || 'Unknown';
        }
        if (!groups[key]) groups[key] = { premium: 0, count: 0 };
        groups[key].premium += parseFloat(d.totalPremium) || 0;
        groups[key].count   += 1;
    });

    let barData = Object.entries(groups).map(([label, g]) => {
        const value = metric === 'count' ? g.count : metric === 'avg' ? (g.count > 0 ? g.premium / g.count : 0) : g.premium;
        return { label, value, count: g.count, premium: g.premium };
    });

    if (groupBy === 'day' || groupBy === 'month') {
        barData.sort((a, b) => a.label < b.label ? -1 : 1);
    } else {
        barData.sort((a, b) => b.value - a.value);
    }

    const maxVal    = Math.max(...barData.map(b => b.value), 1);
    const fmtVal    = v => metric === 'count' ? v.toLocaleString() : ('$' + Math.round(v).toLocaleString());
    const metricLbl = { premium:'Total Premium ($)', count:'Number of Policies', avg:'Avg Premium ($)' }[metric] || metric;
    const groupLbl  = { agent:'Agent', carrier:'Carrier', mga:'MGA', lob:'Line of Business', location:'Location', policyType:'Policy Type', source:'Referral Source', referredBy:'Referred By', day:'Day', month:'Month' }[groupBy] || groupBy;
    const palette   = ['#1d4ed8','#059669','#7c3aed','#dc2626','#d97706','#0891b2','#be185d','#065f46','#7c2d12','#1e3a5f','#4338ca','#0f766e'];

    const barHTML = barData.length === 0
        ? '<div style="text-align:center;padding:60px;color:#94a3b8;font-size:14px;">No data for this period.</div>'
        : barData.map((b, i) => {
            const pct   = Math.max((b.value / maxVal) * 100, 2).toFixed(1);
            const color = palette[i % palette.length];
            return `<div class="prod-bar-row">
                <div class="prod-bar-label" title="${b.label}">${b.label}</div>
                <div class="prod-bar-track">
                    <div class="prod-bar-fill" style="width:${pct}%;background:${color};">
                        <span>${fmtVal(b.value)}</span>
                    </div>
                </div>
                <div class="prod-bar-count">${b.count} polic${b.count!==1?'ies':'y'}</div>
            </div>`;
        }).join('');

    body.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:20px;">
            <div style="display:flex;align-items:center;gap:8px;">
                <label style="font-size:13px;font-weight:700;color:#334155;white-space:nowrap;">Group by:</label>
                <select id="apd_chartGroupBy" onchange="apdApplyFilters()"
                    style="padding:7px 12px;border:1px solid #e2e8f0;border-radius:6px;font-size:13px;background:#fff;min-width:160px;cursor:pointer;">
                    <option value="agent"      ${groupBy==='agent'      ?'selected':''}>Agent</option>
                    <option value="carrier"    ${groupBy==='carrier'    ?'selected':''}>Carrier</option>
                    <option value="mga"        ${groupBy==='mga'        ?'selected':''}>MGA</option>
                    <option value="lob"        ${groupBy==='lob'        ?'selected':''}>Line of Business</option>
                    <option value="policyType" ${groupBy==='policyType' ?'selected':''}>Policy Type</option>
                    <option value="location"   ${groupBy==='location'   ?'selected':''}>Location</option>
                    <option value="source"     ${groupBy==='source'     ?'selected':''}>Referral Source</option>
                    <option value="referredBy" ${groupBy==='referredBy' ?'selected':''}>Referred By</option>
                    <option value="day"        ${groupBy==='day'        ?'selected':''}>Day</option>
                    <option value="month"      ${groupBy==='month'      ?'selected':''}>Month</option>
                </select>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
                <label style="font-size:13px;font-weight:700;color:#334155;white-space:nowrap;">Show:</label>
                <select id="apd_chartMetric" onchange="apdApplyFilters()"
                    style="padding:7px 12px;border:1px solid #e2e8f0;border-radius:6px;font-size:13px;background:#fff;min-width:180px;cursor:pointer;">
                    <option value="premium" ${metric==='premium'?'selected':''}>Total Premium ($)</option>
                    <option value="count"   ${metric==='count'  ?'selected':''}>Number of Policies</option>
                    <option value="avg"     ${metric==='avg'    ?'selected':''}>Average Premium ($)</option>
                </select>
            </div>
            <div style="margin-left:auto;font-size:12px;color:#94a3b8;">${barData.length} group${barData.length!==1?'s':''} · ${data.length} polic${data.length!==1?'ies':'y'}</div>
        </div>
        <h4 style="font-size:14px;font-weight:700;color:#0d1f3c;margin:0 0 16px;">
            <i data-lucide="bar-chart-2" style="width:15px;height:15px;vertical-align:-2px;"></i>
            ${metricLbl} <span style="color:#64748b;font-weight:500;">by</span> ${groupLbl}
        </h4>
        <div style="padding-bottom:12px;">${barHTML}</div>
    `;
    refreshIcons();
}

function apdExportCSV() {
    const data = apdGetFilteredData();
    if (data.length === 0) { alert('No data to export for this period.'); return; }

    const headers = ['Date','Effective Date','Agent','Client Name','Policy #','Binder #','Carrier','LOB','Policy Type','Location','MGA','Referral Source','Referred By','Gift Card','Down','Agency Fee','Base Premium','Total Premium','Payment Type'];
    const rows = data.map(d => [
        d.entryDate         || '',
        d.effDate || d.effectiveDate || '',
        d.agent             || '',
        d.customerName      || '',
        d.policyNumber      || '',
        d.binderNumber      || '',
        d.company           || '',
        d.lineOfBusiness    || '',
        d.policyType        || '',
        d.location          || '',
        d.mga               || '',
        d.source            || '',
        d.referredBy        || '',
        d.giftCard ? 'Yes' : '',
        d.down              || 0,
        d.agencyFee         || 0,
        d.basePremium       || 0,
        d.totalPremium      || 0,
        d.paymentType       || ''
    ].map(v => `"${String(v).replace(/"/g,'""')}"`).join(','));

    const csv  = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `production_agent_${_apdPeriod}_${getEasternDateString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

// ============================================================
// BINDER FILE SYSTEM — IndexedDB integration with UIB AMS
// Shares the same 'UIB_AMS_Files' DB as ams.html so files
// uploaded here are visible in the AMS client view and vice versa.
// ============================================================

let binderDB = null;
let _binderFileModalClientKey = '';
let _binderFileModalEntryId   = null;
let _binderFileIsPendingMode  = false;
let _pendingEntryFiles        = [];   // files queued for a new entry not yet saved

// ── DB helpers ───────────────────────────────────────────────

function binderInitDB() {
    return new Promise((resolve) => {
        const req = indexedDB.open('UIB_AMS_Files', 2);
        req.onupgradeneeded = e => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('files')) {
                const store = db.createObjectStore('files', { keyPath: 'id', autoIncrement: true });
                store.createIndex('clientKey',  'clientKey',  { unique: false });
                store.createIndex('uploadedAt', 'uploadedAt', { unique: false });
                store.createIndex('category',   'category',   { unique: false });
            }
        };
        req.onsuccess = e => { binderDB = e.target.result; resolve(binderDB); };
        req.onerror   = e => { console.warn('Binder IndexedDB error:', e.target.error); resolve(null); };
    });
}

function binderClientKey(name) {
    return (name || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function binderDBGetFiles(clientKey) {
    return new Promise((resolve) => {
        if (!binderDB) { resolve([]); return; }
        const tx  = binderDB.transaction('files', 'readonly');
        const req = tx.objectStore('files').index('clientKey').getAll(clientKey);
        req.onsuccess = e => resolve(e.target.result || []);
        req.onerror   = () => resolve([]);
    });
}

function binderDBAddFile(record) {
    return new Promise((resolve, reject) => {
        if (!binderDB) { reject('DB not ready'); return; }
        const tx  = binderDB.transaction('files', 'readwrite');
        const req = tx.objectStore('files').add(record);
        req.onsuccess = e => resolve(e.target.result);
        req.onerror   = e => reject(e.target.error);
    });
}

function binderDBDeleteFile(id) {
    return new Promise((resolve, reject) => {
        if (!binderDB) { reject('DB not ready'); return; }
        const tx  = binderDB.transaction('files', 'readwrite');
        const req = tx.objectStore('files').delete(id);
        req.onsuccess = () => resolve();
        req.onerror   = e => reject(e.target.error);
    });
}

// ── Modal helpers ─────────────────────────────────────────────

/** Open the file modal for a SAVED entry (admin or agent table row) */
function binderOpenFileModal(entryId, customerName) {
    _binderFileIsPendingMode  = false;
    _binderFileModalClientKey = binderClientKey(customerName);
    _binderFileModalEntryId   = entryId;
    document.getElementById('binderFileClientNameText').textContent = customerName;
    document.getElementById('binderFileInput').value  = '';
    document.getElementById('binderUploadStatus').style.display = 'none';
    const modal = document.getElementById('binderFileModal');
    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);
    refreshIcons();
    binderLoadFileList();
}

/** Open the file modal from the NEW ENTRY FORM before saving */
function binderOpenPendingFileModal() {
    _binderFileIsPendingMode = true;
    _binderFileModalEntryId  = null;
    const name = (document.getElementById('customerName')?.value || '').trim();
    _binderFileModalClientKey = binderClientKey(name);
    document.getElementById('binderFileClientNameText').textContent = name || '(Enter customer name in form first)';
    document.getElementById('binderFileInput').value  = '';
    document.getElementById('binderUploadStatus').style.display = 'none';
    const modal = document.getElementById('binderFileModal');
    modal.classList.add('active');
    if (window.UIBMotion) UIBMotion.animateModalOpen(modal);
    refreshIcons();
    binderShowPendingFiles();
}

function binderCloseFileModal() {
    document.getElementById('binderFileModal').classList.remove('active');
}

// ── Supabase Storage (cloud files) ────────────────────────────

const FILES_BUCKET = 'client-files';
let _binderCloudFiles = {};   // docId → {path, name} cache for click handlers

function _binderStoragePath(clientKey, fileName) {
    const safeKey  = String(clientKey).replace(/[^\w\- ]/g, '_');
    const safeName = String(fileName).replace(/[^\w.\- ()]/g, '_');
    return safeKey + '/' + Date.now() + '_' + safeName;
}

function _binderStorageUrl(path) {
    return `${SUPABASE_URL}/storage/v1/object/${FILES_BUCKET}/` + path.split('/').map(encodeURIComponent).join('/');
}

async function binderCloudUpload(file, clientKey, category, uploadedBy) {
    const path = _binderStoragePath(clientKey, file.name);
    const res = await fetch(_binderStorageUrl(path), {
        method: 'POST',
        headers: {
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
            'Content-Type': file.type || 'application/octet-stream',
            'x-upsert': 'true'
        },
        body: file
    });
    if (!res.ok) {
        const t = await res.text();
        throw new Error('Cloud upload failed (HTTP ' + res.status + '): ' + t.slice(0, 120));
    }
    await fetch(`${SUPABASE_URL}/rest/v1/documents`, {
        method: 'POST',
        headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'return=minimal' }),
        body: JSON.stringify([{
            client_key: clientKey,
            file_name: file.name,
            category: category,
            storage_path: path,
            size_bytes: file.size,
            mime_type: file.type || 'application/octet-stream',
            uploaded_by: uploadedBy || currentUser || 'Agent'
        }])
    });
}

// Files that could only be saved in this browser's IndexedDB (cloud
// unreachable at the time, or AI-chat archives from older builds) exist on
// this computer alone. Send each one to Supabase Storage so every device
// sees it, and drop the local copy once the cloud has it.
let _pushingLocalFiles = false;
async function binderPushLocalFilesToCloud(report) {
    const result = { uploaded: 0, skipped: 0, failed: 0 };
    if (_pushingLocalFiles) return result;
    _pushingLocalFiles = true;
    try {
        if (!binderDB) await binderInitDB();
        if (!binderDB) return result;
        const records = await new Promise(resolve => {
            try {
                const req = binderDB.transaction('files', 'readonly').objectStore('files').getAll();
                req.onsuccess = e => resolve(e.target.result || []);
                req.onerror   = () => resolve([]);
            } catch (e) { resolve([]); }
        });
        const pending = records.filter(r => r && r.data && r.name && r.clientKey);
        const cloudByKey = {};
        for (const rec of pending) {
            try {
                if (!cloudByKey[rec.clientKey]) cloudByKey[rec.clientKey] = await binderCloudList(rec.clientKey);
                const size = rec.size || rec.data.byteLength;
                const already = cloudByKey[rec.clientKey].some(f => f.file_name === rec.name && Number(f.size_bytes) === size);
                if (already) {
                    result.skipped++;
                } else {
                    const file = new File([rec.data], rec.name, { type: rec.type || 'application/octet-stream' });
                    await binderCloudUpload(file, rec.clientKey, rec.category || 'Other', rec.uploadedBy);
                    cloudByKey[rec.clientKey].push({ file_name: rec.name, size_bytes: file.size });
                    result.uploaded++;
                }
                await binderDBDeleteFile(rec.id);
            } catch (e) {
                result.failed++;
                console.warn('Could not send local-only file to the cloud:', rec.name, e);
            }
        }
        if (pending.length) console.log('Local-only files sent to cloud:', result);
        return result;
    } finally {
        _pushingLocalFiles = false;
        if (typeof report === 'function') report(result);
    }
}

async function binderCloudList(clientKey) {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/documents?select=id,file_name,category,storage_path,size_bytes,uploaded_at,uploaded_by&client_key=eq.${encodeURIComponent(clientKey)}&order=uploaded_at.desc`, { headers: _SB_HEADERS });
        if (!res.ok) return [];
        return await res.json();
    } catch (e) { return []; }
}

async function binderCloudDownload(docId) {
    const f = _binderCloudFiles[docId];
    if (!f) return;
    const res = await fetch(_binderStorageUrl(f.path), {
        headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY }
    });
    if (!res.ok) { alert('Download failed (HTTP ' + res.status + ')'); return; }
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Preview a cloud file in place instead of downloading it. PDFs render in an
// iframe, images in an <img>, plain text/CSV in a <pre>; anything else (xlsx
// and friends) has no browser viewer, so the modal offers the download.
async function binderCloudPreview(docId) {
    const f = _binderCloudFiles[docId];
    if (!f) return;
    const name = f.name || 'document';
    const ext  = (name.split('.').pop() || '').toLowerCase();
    document.getElementById('binderPreviewModal')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'binderPreviewModal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.72);z-index:100002;display:flex;align-items:center;justify-content:center;padding:22px;';
    overlay.onclick = e => { if (e.target === overlay) _binderClosePreview(); };
    overlay.innerHTML = `<div style="background:#fff;border-radius:14px;width:100%;max-width:980px;height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.4);">
        <div style="background:linear-gradient(135deg,#0d1f3c,#1d4ed8);color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <strong style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📄 ${escHtml(name)}</strong>
            <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
                <button onclick="binderCloudDownload('${escHtml(String(docId))}')"
                    style="background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.35);color:#fff;padding:5px 12px;border-radius:7px;cursor:pointer;font-size:12px;font-weight:600;">⬇ Download</button>
                <button onclick="_binderClosePreview()" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;">✕</button>
            </div>
        </div>
        <div id="binderPreviewBody" style="flex:1;overflow:auto;background:#f3f4f6;display:flex;align-items:center;justify-content:center;">
            <div style="color:#6b7280;font-style:italic;">Loading preview…</div>
        </div>
    </div>`;
    document.body.appendChild(overlay);
    const body = document.getElementById('binderPreviewBody');
    if (!['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'txt', 'csv'].includes(ext)) {
        body.innerHTML = `<div style="text-align:center;color:#6b7280;padding:30px;">
            <div style="font-size:44px;margin-bottom:10px;">📄</div>
            <p style="font-size:14px;margin-bottom:6px;"><strong>${escHtml(name)}</strong></p>
            <p style="font-size:13px;">This file type can't be previewed in the browser.<br>Use Download to open it.</p></div>`;
        return;
    }
    try {
        const res = await fetch(_binderStorageUrl(f.path), {
            headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY }
        });
        if (!res.ok) { body.innerHTML = `<div style="color:#dc2626;padding:30px;">Could not load this file (HTTP ${res.status}).</div>`; return; }
        if (ext === 'txt' || ext === 'csv') {
            const text = await res.text();
            body.style.alignItems = 'stretch';
            body.innerHTML = `<pre style="margin:0;padding:18px;font-size:12.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word;width:100%;">${escHtml(text.slice(0, 200000))}</pre>`;
            return;
        }
        const type = ext === 'pdf' ? 'application/pdf' : ('image/' + (ext === 'jpg' ? 'jpeg' : ext));
        const url  = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type }));
        overlay.dataset.blobUrl = url;
        body.style.alignItems = ext === 'pdf' ? 'stretch' : 'center';
        body.innerHTML = ext === 'pdf'
            ? `<iframe src="${url}" style="width:100%;height:100%;border:none;"></iframe>`
            : `<img src="${url}" style="max-width:100%;max-height:100%;object-fit:contain;" alt="${escHtml(name)}">`;
    } catch (e) {
        body.innerHTML = `<div style="color:#dc2626;padding:30px;">Could not load this file — ${escHtml(String(e.message || e))}</div>`;
    }
}

function _binderClosePreview() {
    const m = document.getElementById('binderPreviewModal');
    if (m?.dataset.blobUrl) URL.revokeObjectURL(m.dataset.blobUrl);
    m?.remove();
}

async function binderCloudDelete(docId) {
    const f = _binderCloudFiles[docId];
    if (!f) return;
    if (!confirm('Delete this file from the cloud? This cannot be undone.')) return;
    await fetch(_binderStorageUrl(f.path), {
        method: 'DELETE',
        headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY }
    });
    await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${encodeURIComponent(docId)}`, { method: 'DELETE', headers: _SB_HEADERS });
    await binderLoadFileList();
    if (_binderFileModalEntryId) binderUpdateFileBadge(_binderFileModalEntryId, _binderFileModalClientKey);
}

// ── File list rendering ───────────────────────────────────────

async function binderLoadFileList() {
    if (_binderFileIsPendingMode) { binderShowPendingFiles(); return; }
    const container = document.getElementById('binderFileList');
    container.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:16px;">Loading files…</div>';
    if (!binderDB) await binderInitDB();
    const [cloudFiles, localFiles] = await Promise.all([
        binderCloudList(_binderFileModalClientKey),
        binderDBGetFiles(_binderFileModalClientKey)
    ]);
    if (cloudFiles.length === 0 && localFiles.length === 0) {
        container.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:16px;">No files uploaded for this client yet.</div>';
        return;
    }
    _binderCloudFiles = {};
    cloudFiles.forEach(f => { _binderCloudFiles[f.id] = { path: f.storage_path, name: f.file_name }; });

    const cloudRows = cloudFiles.map(f => `
        <div style="display:flex;align-items:center;gap:6px;padding:8px 6px;border-bottom:1px solid #e5e7eb;font-size:13px;">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(f.file_name)}">☁️ ${escHtml(f.file_name)}</span>
            <span style="color:#6b7280;font-size:12px;white-space:nowrap;padding:2px 6px;background:#f3f4f6;border-radius:4px;">${escHtml(f.category || 'Other')}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${new Date(f.uploaded_at).toLocaleDateString()}</span>
            <button class="btn-secondary btn-sm" onclick="binderCloudPreview('${escHtml(f.id)}')" style="padding:3px 8px;font-size:11px;" title="Preview in the browser">👁️</button>
            <button class="btn-primary btn-sm" onclick="binderCloudDownload('${escHtml(f.id)}')" style="padding:3px 8px;font-size:11px;" title="Download">⬇️</button>
            <button class="btn-danger btn-sm" onclick="binderCloudDelete('${escHtml(f.id)}')" style="padding:3px 8px;font-size:11px;" title="Delete">🗑️</button>
        </div>
    `).join('');

    const localRows = localFiles.map(f => `
        <div style="display:flex;align-items:center;gap:6px;padding:8px 6px;border-bottom:1px solid #e5e7eb;font-size:13px;">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(f.name)}">💾 ${escHtml(f.name)}</span>
            <span style="color:#6b7280;font-size:12px;white-space:nowrap;padding:2px 6px;background:#f3f4f6;border-radius:4px;">${escHtml(f.category || 'Other')}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${new Date(f.uploadedAt).toLocaleDateString()}</span>
            <button class="btn-primary btn-sm" onclick="binderDownloadFile(${f.id})" style="padding:3px 8px;font-size:11px;" title="Download">⬇️</button>
            <button class="btn-danger btn-sm" onclick="binderDeleteFile(${f.id})" style="padding:3px 8px;font-size:11px;" title="Delete">🗑️</button>
        </div>
    `).join('');

    const legend = localFiles.length
        ? '<div style="font-size:11px;color:#9ca3af;padding:4px 6px;">☁️ cloud — available on all devices &nbsp;·&nbsp; 💾 this computer only</div>'
        : '';
    container.innerHTML = cloudRows + localRows + legend;
}

function binderShowPendingFiles() {
    const container = document.getElementById('binderFileList');
    if (_pendingEntryFiles.length === 0) {
        container.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:16px;">No files queued yet. Select files below — they\'ll be saved when you save the entry.</div>';
        return;
    }
    container.innerHTML = _pendingEntryFiles.map((pf, i) => `
        <div style="display:flex;align-items:center;gap:6px;padding:8px 6px;border-bottom:1px solid #e5e7eb;font-size:13px;">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(pf.name)}">📄 ${escHtml(pf.name)}</span>
            <span style="color:#6b7280;font-size:12px;white-space:nowrap;padding:2px 6px;background:#f3f4f6;border-radius:4px;">${escHtml(pf.category)}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${(pf.size / 1024).toFixed(1)} KB</span>
            <button class="btn-danger btn-sm" onclick="binderRemovePendingFile(${i})" style="padding:3px 8px;font-size:11px;" title="Remove">🗑️</button>
        </div>
    `).join('');
}

function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ── Upload (saved entries) ────────────────────────────────────

async function binderDoUpload() {
    if (_binderFileIsPendingMode) { binderAddPendingFiles(); return; }

    const fileInput = document.getElementById('binderFileInput');
    const category  = document.getElementById('binderFileCategory').value;
    const statusDiv = document.getElementById('binderUploadStatus');
    const uploadBtn = document.getElementById('binderUploadBtn');
    const files     = fileInput.files;

    if (!files || files.length === 0) { alert('Please select at least one file to upload.'); return; }
    if (!binderDB) await binderInitDB();

    uploadBtn.disabled    = true;
    uploadBtn.textContent = 'Uploading…';
    statusDiv.style.display = 'none';

    let uploaded = 0, localOnly = 0;
    for (const file of files) {
        try {
            // Cloud first — Supabase Storage, available on every device
            await binderCloudUpload(file, _binderFileModalClientKey, category);
            uploaded++;
        } catch (cloudErr) {
            console.warn('Cloud upload failed, saving locally:', file.name, cloudErr);
            try {
                const buffer = await file.arrayBuffer();
                await binderDBAddFile({
                    clientKey:  _binderFileModalClientKey,
                    name:       file.name,
                    path:       '',
                    fullPath:   file.name,
                    type:       file.type || 'application/octet-stream',
                    size:       file.size,
                    category:   category,
                    uploadedAt: new Date().toISOString(),
                    uploadedBy: currentUser || 'Agent',
                    data:       buffer
                });
                localOnly++;
            } catch (err) {
                console.warn('Failed to upload:', file.name, err);
            }
        }
    }

    uploadBtn.disabled     = false;
    uploadBtn.innerHTML    = '<i data-lucide="upload"></i> Upload Files';
    fileInput.value        = '';
    statusDiv.style.display = 'block';
    statusDiv.textContent  = localOnly > 0
        ? `✅ ${uploaded} saved to cloud, ⚠️ ${localOnly} saved to this computer only (cloud unreachable)`
        : `✅ ${uploaded} file${uploaded !== 1 ? 's' : ''} uploaded to the cloud!`;
    refreshIcons();
    await binderLoadFileList();
    if (_binderFileModalEntryId) binderUpdateFileBadge(_binderFileModalEntryId, _binderFileModalClientKey);
}

// ── Queue files for pending new entry ────────────────────────

function binderAddPendingFiles() {
    const fileInput = document.getElementById('binderFileInput');
    const category  = document.getElementById('binderFileCategory').value;
    const statusDiv = document.getElementById('binderUploadStatus');
    const files     = fileInput.files;

    if (!files || files.length === 0) { alert('Please select at least one file.'); return; }

    for (const file of files) {
        _pendingEntryFiles.push({ file, name: file.name, category, size: file.size });
    }
    fileInput.value = '';
    statusDiv.style.display = 'block';
    statusDiv.textContent   = `✅ ${files.length} file${files.length !== 1 ? 's' : ''} queued — will upload when you save the entry.`;
    binderShowPendingFiles();
    binderUpdateAttachButton();
}

function binderRemovePendingFile(index) {
    _pendingEntryFiles.splice(index, 1);
    binderShowPendingFiles();
    binderUpdateAttachButton();
}

function binderUpdateAttachButton() {
    const btn   = document.getElementById('binderAttachBtn');
    const badge = document.getElementById('binderAttachBadge');
    if (!btn) return;
    const count = _pendingEntryFiles.length;
    if (count > 0) {
        btn.innerHTML = `📎 ${count} File${count !== 1 ? 's' : ''} Attached`;
        btn.style.background = '#059669';
        if (badge) { badge.textContent = count; badge.style.display = 'inline'; }
    } else {
        btn.innerHTML = '📎 Attach Files';
        btn.style.background = '';
        if (badge) badge.style.display = 'none';
    }
}

// ── Save pending files after entry is created ─────────────────

async function binderSavePendingFiles(customerName, entryId) {
    if (_pendingEntryFiles.length === 0) return;
    if (!binderDB) await binderInitDB();
    const clientKey = binderClientKey(customerName);
    for (const pf of _pendingEntryFiles) {
        try {
            // Cloud first — Supabase Storage, available on every device
            await binderCloudUpload(pf.file, clientKey, pf.category);
        } catch (cloudErr) {
            console.warn('Cloud upload failed, saving locally:', pf.name, cloudErr);
            try {
                const buffer = await pf.file.arrayBuffer();
                await binderDBAddFile({
                    clientKey,
                    name:       pf.name,
                    path:       '',
                    fullPath:   pf.name,
                    type:       pf.file.type || 'application/octet-stream',
                    size:       pf.size,
                    category:   pf.category,
                    uploadedAt: new Date().toISOString(),
                    uploadedBy: currentUser || 'Agent',
                    data:       buffer
                });
            } catch (err) {
                console.warn('Failed to save pending file:', pf.name, err);
            }
        }
    }
    _pendingEntryFiles = [];
    binderUpdateAttachButton();
}

// ── Download & delete from modal ─────────────────────────────

async function binderDownloadFile(fileId) {
    if (!binderDB) await binderInitDB();
    const tx  = binderDB.transaction('files', 'readonly');
    const req = tx.objectStore('files').get(fileId);
    req.onsuccess = e => {
        const f = e.target.result;
        if (!f) return;
        const blob = new Blob([f.data], { type: f.type });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement('a');
        a.href     = url;
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
}

async function binderDeleteFile(fileId) {
    if (!confirm('Delete this file? This cannot be undone.')) return;
    try {
        await binderDBDeleteFile(fileId);
        await binderLoadFileList();
        if (_binderFileModalEntryId) binderUpdateFileBadge(_binderFileModalEntryId, _binderFileModalClientKey);
    } catch (err) {
        alert('Error deleting file: ' + err);
    }
}

// ── Update file-count badge on table row button ───────────────

async function binderUpdateFileBadge(entryId, clientKey) {
    const [cloudFiles, localFiles] = await Promise.all([
        binderCloudList(clientKey),
        binderDB ? binderDBGetFiles(clientKey) : Promise.resolve([])
    ]);
    const btn   = document.querySelector(`[data-binder-file-btn="${entryId}"]`);
    if (!btn) return;
    const count = cloudFiles.length + localFiles.length;
    btn.innerHTML = count > 0
        ? `<i data-lucide="folder-open"></i> <span style="font-size:11px;font-weight:700;">${count}</span>`
        : '<i data-lucide="folder-open"></i>';
    btn.title = count > 0 ? `${count} file${count !== 1 ? 's' : ''} — Click to manage` : 'Upload files';
    refreshIcons();
}

// ============================================================
// PROSPECT AGENT MULTI-SELECT
// ============================================================

function toggleProspectAgentDropdown() {
    const dd = document.getElementById('prospectAgentDropdown');
    dd.style.display = dd.style.display === 'none' ? 'block' : 'none';
    if (dd.style.display === 'block') refreshIcons();
}

function prospectAgentToggleAll(cb) {
    document.querySelectorAll('.prospect-agent-cb').forEach(c => c.checked = cb.checked);
    prospectAgentUpdateDisplay();
}

function prospectAgentUpdateDisplay() {
    const selected = prospectAgentGetSelected();
    const display  = document.getElementById('prospectAgentDisplay');
    const allCbs   = document.querySelectorAll('.prospect-agent-cb');
    const allEl    = document.getElementById('prospectAgentSelectAll');
    if (!display) return;
    if (selected.length === 0) {
        display.textContent = 'Select Agent(s)';
        display.style.color = '#9ca3af';
    } else if (selected.length === allCbs.length) {
        display.textContent = 'All Agents';
        display.style.color = '#374151';
        if (allEl) allEl.checked = true;
    } else {
        display.textContent = selected.join(', ');
        display.style.color = '#374151';
        if (allEl) allEl.checked = false;
    }
}

function prospectAgentGetSelected() {
    return [...document.querySelectorAll('.prospect-agent-cb:checked')].map(cb => cb.value);
}

// Close prospect agent dropdown when clicking outside
document.addEventListener('click', e => {
    const wrapper = document.getElementById('prospectAgentWrapper');
    const dd      = document.getElementById('prospectAgentDropdown');
    if (wrapper && dd && !wrapper.contains(e.target)) {
        dd.style.display = 'none';
    }
});

// ============================================================
// PROSPECT FORM — SOURCE + REFERRED BY ADD-NEW
// ============================================================

// ── Source (reuses the shared customSources store) ────────────

function prospectSourceChanged(sel) {
    if (sel.value === '__add_new__') {
        sel.value = '';
        openProspectAddSource();
    }
}

function openProspectAddSource() {
    const row = document.getElementById('prospectNewSourceRow');
    const inp = document.getElementById('prospectNewSourceInput');
    if (row) row.style.display = 'block';
    if (inp) { inp.value = ''; inp.focus(); }
}

function cancelProspectNewSource() {
    document.getElementById('prospectNewSourceRow').style.display = 'none';
}

function saveProspectNewSource() {
    const inp = document.getElementById('prospectNewSourceInput');
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }

    const customs = getCustomSources();
    const all     = [...DEFAULT_SOURCES, ...customs];
    if (!all.map(s => s.toLowerCase()).includes(val.toLowerCase())) {
        customs.push(val);
        saveCustomSources(customs);
    }
    populateSourceDropdown('prospectSource', val);
    document.getElementById('prospectSource').value = val;
    cancelProspectNewSource();
}

// ── Referred By (own customReferrals store) ───────────────────

function getCustomReferrals() {
    try { return JSON.parse(localStorage.getItem('customReferrals')) || []; } catch(e) { return []; }
}

function saveCustomReferrals(arr) {
    localStorage.setItem('customReferrals', JSON.stringify(arr));
}

function populateProspectReferralDropdown(selectedValue) {
    const sel = document.getElementById('prospectReferredBy');
    if (!sel) return;
    const referrals = getCustomReferrals();
    sel.innerHTML = '<option value="">Select or add referral…</option>' +
        referrals.map(r => `<option value="${r}"${r === selectedValue ? ' selected' : ''}>${r}</option>`).join('') +
        '<option value="__add_new__">＋ Add New Referral…</option>';
}

function prospectReferralChanged(sel) {
    if (sel.value === '__add_new__') {
        sel.value = '';
        openProspectAddReferral();
    }
}

function openProspectAddReferral() {
    const row = document.getElementById('prospectNewReferralRow');
    const inp = document.getElementById('prospectNewReferralInput');
    if (row) row.style.display = 'block';
    if (inp) { inp.value = ''; inp.focus(); }
}

function cancelProspectNewReferral() {
    document.getElementById('prospectNewReferralRow').style.display = 'none';
}

function saveProspectNewReferral() {
    const inp = document.getElementById('prospectNewReferralInput');
    const val = (inp?.value || '').trim();
    if (!val) { inp?.focus(); return; }

    const referrals = getCustomReferrals();
    if (!referrals.map(r => r.toLowerCase()).includes(val.toLowerCase())) {
        referrals.push(val);
        saveCustomReferrals(referrals);
    }
    populateProspectReferralDropdown(val);
    document.getElementById('prospectReferredBy').value = val;
    cancelProspectNewReferral();
}

// ============================================================
// CLAUDE AI CHAT — Routed through Google Apps Script
// ============================================================

const CLAUDE_MODEL = 'claude-sonnet-4-6';
// AI runs on Supabase (SUPABASE_ANON_KEY is defined at the top of this file).
const CLAUDE_PROXY_URL = SUPABASE_URL + '/functions/v1/claude';
let _claudeMessages = [];           // chat history [{role, content}]
let _claudePendingPdf = null;       // {name, base64} queued for next send
let _claudeBusy = false;

// ams.js (which declares amsCurrentUser/amsCurrentRole) is only loaded on
// ams.html, never alongside app.js — referencing those identifiers directly
// throws a ReferenceError whenever currentUser is empty. Guarded accessors:
function _amsUser() { return (typeof amsCurrentUser !== 'undefined') ? amsCurrentUser : null; }
function _amsRole() { return (typeof amsCurrentRole !== 'undefined') ? amsCurrentRole : null; }

function claudeShowBubble() {
    const btn = document.getElementById('claudeBubbleBtn');
    if (btn) btn.style.display = 'flex';
}

function claudeHideBubble() {
    const btn = document.getElementById('claudeBubbleBtn');
    if (btn) btn.style.display = 'none';
}

function claudeOpenPanel() {
    const panel = document.getElementById('claudeChatPanel');
    if (!panel) return;
    panel.style.display = 'flex';
    if (_claudeMessages.length === 0) {
        claudeAddMessage('assistant', `👋 Hi ${currentUser || 'there'}! I'm your UIB AI assistant. I can:

• Answer questions about your binder data ("how many policies did Amanda write this month?")
• Help draft emails and explanations
• **Extract a sales entry from a PDF** — click 📎 to upload a policy doc and I'll pre-fill the Daily Sales Entry form
• **Extract transactions from a PDF** — upload an endorsement, payment, WC exemption, or other transaction document and I'll pre-fill the New Transaction Entry form

How can I help?`);
    }
    setTimeout(() => document.getElementById('claudeChatInput')?.focus(), 100);
}

function claudeClosePanel() {
    const panel = document.getElementById('claudeChatPanel');
    if (panel) panel.style.display = 'none';
}

function claudeNewConversation() {
    _claudeMessages = [];
    _claudePendingPdf = null;
    document.getElementById('claudeChatMessages').innerHTML = '';
    document.getElementById('claudeFilePreview').style.display = 'none';
    claudeOpenPanel();
}

function claudeAddMessage(role, text, isHtml) {
    const box = document.getElementById('claudeChatMessages');
    if (!box) return;
    const isUser = role === 'user';
    const div = document.createElement('div');
    div.style.cssText = `align-self:${isUser ? 'flex-end' : 'flex-start'};max-width:88%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.45;${isUser ? 'background:linear-gradient(135deg,#D97757,#c2410c);color:#fff;' : 'background:#fff;color:#1f2937;border:1px solid #e5e7eb;'};word-wrap:break-word;white-space:pre-wrap;`;
    if (isHtml) div.innerHTML = text;
    else div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function claudeBuildBinderContext() {
    try {
        const data = allData || [];
        const totals = {};
        const recent = data.slice(-20).reverse().map(e =>
            `${e.entryDate} | ${e.agent} | ${e.customerName} | ${e.company} | $${e.totalPremium}`
        );
        data.forEach(e => {
            const a = e.agent || 'unknown';
            if (!totals[a]) totals[a] = { count: 0, premium: 0 };
            totals[a].count++;
            totals[a].premium += parseFloat(e.totalPremium || 0);
        });
        const byAgent = Object.entries(totals)
            .map(([a, t]) => `${a}: ${t.count} entries, $${t.premium.toFixed(0)} premium`)
            .join('\n');
        return `Current user: ${currentUser || _amsUser() || 'Unknown'} (role: ${currentRole || _amsRole() || 'agent'})
Total entries in BinderBook: ${data.length}

By agent (lifetime):
${byAgent}

20 most recent entries:
${recent.join('\n')}`;
    } catch (e) {
        return `Current user: ${currentUser || 'Unknown'}. (Data context unavailable: ${e.message})`;
    }
}

// The active policy a rewrite replaces: same client (name in any order),
// same kind of coverage, not already cancelled. Newest first.
function _findPolicyBeingRewritten(entry) {
    const nameKey = n => String(n || '').toLowerCase().replace(/[^a-z ,]/g, '').split(/[\s,]+/).filter(Boolean).sort().join(' ');
    const kind = l => { l = String(l || '').toLowerCase(); return /auto|vehicle|car/.test(l) ? 'auto' : /home|ho-?\d|dwelling|condo|renter|flood|property/.test(l) ? 'home' : /health/.test(l) ? 'health' : /life/.test(l) ? 'life' : l; };
    const nk = nameKey(entry.customerName), lk = kind(entry.lineOfBusiness);
    return (allData || []).filter(d => d !== entry && nameKey(d.customerName) === nk && kind(d.lineOfBusiness) === lk &&
            !/cancel/i.test(d.policyStatus || '') && (d.company || '').toLowerCase() !== (entry.company || '').toLowerCase())
        .sort((a, b) => String(b.effDate || b.entryDate || '').localeCompare(String(a.effDate || a.entryDate || '')))[0] || null;
}

// ── Existing-client validation for policies reported via the AI chat ──
// Match on customer name AND policy number (both must already exist).
function claudeFindExistingClient(customerName, policyNumber) {
    if (!customerName || !policyNumber) return null;
    const nameNorm = String(customerName).trim().toLowerCase();
    const polNorm  = String(policyNumber).trim().toLowerCase();
    if (!nameNorm || !polNorm) return null;
    return (allData || []).find(e =>
        (e.customerName || '').trim().toLowerCase() === nameNorm &&
        (e.policyNumber || '').trim().toLowerCase() === polNorm
    ) || null;
}

// Flag the duplicate for the administrators in the Access Log (no customer
// data leaves the system; the old unauthenticated email relay is gone).
async function claudeNotifyAdminExistingClient(existing, reported, reporter) {
    try { if (window.UIBAudit) UIBAudit.log('duplicate_flagged', reported.customerName || '', { reporter, policyNumber: reported.policyNumber || '', originalAgent: existing.agent || '', originalEntryDate: existing.entryDate || '' }); } catch (e) {}
}

// Returns warning HTML (empty string if not an existing client).
// Side effect: on a match, emails the admin. Only applies to policy reports.
function claudeCheckExistingClient(extracted) {
    if (!extracted || extracted.entryType === 'transaction') return '';
    const existing = claudeFindExistingClient(extracted.customerName, extracted.policyNumber);
    if (!existing) return '';
    const reporter = currentUser || _amsUser() || 'Unknown';
    claudeNotifyAdminExistingClient(existing, extracted, reporter);
    return `<div style="margin-top:12px;padding:12px;background:#fffbeb;border:1.5px solid #fbbf24;border-radius:10px;font-size:13px;color:#92400e;line-height:1.5;">
        ⚠️ <strong>Existing client</strong> — "${_claudeEsc(existing.customerName)}" with policy #${_claudeEsc(existing.policyNumber)} is already on file
        (original agent shown in app: <strong>${_claudeEsc(existing.agent) || '—'}</strong>, entered ${_claudeEsc(existing.entryDate) || '—'}).<br>
        This new policy will be credited to <strong>${_claudeEsc(reporter)}</strong> as the original agent. Admin has been notified by email.
    </div>`;
}

// The PDF is sent base64-encoded (≈ +33% size) through the Supabase edge
// function to the AI. Oversized scans fail there with a cryptic proxy error —
// reject up front with a clear message instead.
const CLAUDE_PDF_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function claudeCheckPdfFile(file) {
    if (file.type !== 'application/pdf') {
        alert('Please upload a PDF file.');
        return false;
    }
    if (file.size > CLAUDE_PDF_MAX_BYTES) {
        alert(`"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB — too large for AI extraction (max 10 MB).\n\nTry a smaller scan: export the policy pages only, or re-scan at a lower resolution.`);
        return false;
    }
    return true;
}

// ── Archive AI-chat PDF uploads into the shared client document system ──
// Writes to the same IndexedDB store (UIB_AMS_Files → "files") that backs both
// the Binder Book file modal and the AMS Documents tab, so one save shows in both.
function claudeBase64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

async function claudeArchivePdfToClientFiles(pdf, customerName, category) {
    if (!pdf || !pdf.base64 || !pdf.name) return null;
    try {
        const named     = (customerName || '').trim();
        const clientKey = named ? binderClientKey(named) : 'UNFILED';
        const buffer    = claudeBase64ToArrayBuffer(pdf.base64);
        const by        = currentUser || 'AI Assistant';

        // Cloud first, like a manual upload, so the PDF shows on every device;
        // this browser's IndexedDB is only the offline fallback.
        try {
            const cloud = await binderCloudList(clientKey);
            if (cloud.some(f => f.file_name === pdf.name && Number(f.size_bytes) === buffer.byteLength)) {
                return { clientKey, duplicate: true };
            }
            await binderCloudUpload(new File([buffer], pdf.name, { type: 'application/pdf' }), clientKey, category || 'Policy', by);
            return { clientKey, duplicate: false };
        } catch (cloudErr) {
            console.warn('Cloud archive failed, saving locally:', pdf.name, cloudErr);
        }

        if (!binderDB) await binderInitDB();
        if (!binderDB) return null;

        // Don't re-save the same document twice for the same client
        const existing = await binderDBGetFiles(clientKey);
        if (existing.some(f => f.name === pdf.name && f.size === buffer.byteLength)) {
            return { clientKey, duplicate: true };
        }

        await binderDBAddFile({
            clientKey,
            name:       pdf.name,
            path:       '',
            fullPath:   pdf.name,
            type:       'application/pdf',
            size:       buffer.byteLength,
            category:   category || 'Policy',
            uploadedAt: new Date().toISOString(),
            uploadedBy: by,
            data:       buffer
        });
        return { clientKey, duplicate: false, localOnly: true };
    } catch (e) {
        console.warn('Failed to archive chat PDF to client files:', e);
        return null;
    }
}

function claudeRenderArchiveNotice(result, pdfName, customerName) {
    if (!result) return '';
    const unfiled = result.clientKey === 'UNFILED';
    const where = unfiled
        ? '<strong>Unfiled</strong> documents (no customer name detected)'
        : `<strong>${_claudeEsc(customerName)}</strong>'s documents`;
    if (result.duplicate) {
        return `<div style="margin-top:10px;padding:10px 12px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;font-size:12px;color:#475569;">
            📁 "${_claudeEsc(pdfName)}" is already saved in ${where} — not duplicated.
        </div>`;
    }
    if (result.localOnly) {
        return `<div style="margin-top:10px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;font-size:12px;color:#92400e;">
            📁 Saved "${_claudeEsc(pdfName)}" to ${where} on this computer only (cloud unreachable) — it is sent to the cloud automatically the next time the Binder Book opens online.
        </div>`;
    }
    return `<div style="margin-top:10px;padding:10px 12px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;font-size:12px;color:#1e40af;">
        📁 Saved "${_claudeEsc(pdfName)}" to ${where} — available in both Binder Book Files and the AMS Documents tab.
    </div>`;
}

function claudeHandlePdfUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (!claudeCheckPdfFile(file)) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const base64 = e.target.result.split(',')[1]; // strip data:application/pdf;base64,
        _claudePendingPdf = { name: file.name, base64 };
        const preview = document.getElementById('claudeFilePreview');
        preview.style.display = 'block';
        preview.innerHTML = `📎 <strong>${_claudeEsc(file.name)}</strong> attached — type "extract sales entry" or any question, then Send.`;
        document.getElementById('claudeChatInput').focus();
    };
    reader.readAsDataURL(file);
    event.target.value = ''; // allow re-upload of same file
}

async function claudeSendMessage() {
    if (_claudeBusy) return;
    const input = document.getElementById('claudeChatInput');
    let userText = (input?.value || '').trim();
    const hasPdf = _claudePendingPdf !== null;

    if (!userText && !hasPdf) return;
    if (!userText && hasPdf) userText = 'Extract the sales entry data from this PDF and create a new entry for me.';

    // Render user message
    let displayText = userText;
    if (hasPdf) displayText = `📎 ${_claudePendingPdf.name}\n${userText}`;
    claudeAddMessage('user', displayText);
    input.value = '';
    document.getElementById('claudeFilePreview').style.display = 'none';

    // Build content blocks
    const content = [];
    if (hasPdf) {
        content.push({
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: _claudePendingPdf.base64 }
        });
    }
    content.push({ type: 'text', text: userText });

    const pdfWasAttached = hasPdf;
    const pdfFileName = hasPdf ? _claudePendingPdf.name : null;
    const pdfBase64   = hasPdf ? _claudePendingPdf.base64 : null;
    _claudeMessages.push({ role: 'user', content });
    _claudePendingPdf = null;

    // Loading bubble
    _claudeBusy = true;
    const sendBtn = document.getElementById('claudeSendBtn');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '…'; }
    const loadingDiv = claudeAddMessage('assistant', '✨ Thinking…');

    try {
        const systemPrompt = claudeBuildSystemPrompt(pdfWasAttached);
        const reply = await claudeCallAPI(systemPrompt, _claudeMessages);

        loadingDiv.remove();
        const replyText = reply.text || '(no response)';
        _claudeMessages.push({ role: 'assistant', content: replyText });

        // Check if reply contains a sales entry extraction JSON
        const extracted = pdfWasAttached ? claudeTryParseEntry(replyText) : null;

        // Archive every uploaded PDF into the shared client document system
        let archiveNotice = '';
        if (pdfWasAttached && pdfBase64) {
            const custName = (extracted && extracted.customerName) ? extracted.customerName : '';
            const archived = await claudeArchivePdfToClientFiles({ name: pdfFileName, base64: pdfBase64 }, custName);
            archiveNotice = claudeRenderArchiveNotice(archived, pdfFileName, custName);
        }

        if (extracted) {
            extracted.lineType = claudeInferLineType(extracted);
            if (!window._claudeExtractions) window._claudeExtractions = [];
            window._claudeExtractions.push(extracted);
            const _extIdx = window._claudeExtractions.length - 1;
            const isTransaction = extracted.entryType === 'transaction';
            const msg = claudeAddMessage('assistant', '');
            const typeLabel = isTransaction ? 'Transaction' : 'Sales entry';
            const txnTypeLabel = extracted.transactionType ? ` (${extracted.transactionType})` : '';
            const lineBadge = extracted.lineType === 'commercial'
                ? '<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#ffedd5;border:1px solid #fdba74;color:#9a3412;font-size:11px;font-weight:700;">🏢 Commercial Lines</span>'
                : '<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#dbeafe;border:1px solid #93c5fd;color:#1e40af;font-size:11px;font-weight:700;">🧍 Personal Lines</span>';
            const existingWarning = claudeCheckExistingClient(extracted);
            msg.innerHTML = claudeRenderMarkdown(replyText) +
                `<div style="margin-top:14px;padding:12px;background:${isTransaction ? '#fffbeb' : '#f0fdf4'};border:1.5px solid ${isTransaction ? '#fbbf24' : '#86efac'};border-radius:10px;">
                    <div style="font-weight:700;color:${isTransaction ? '#92400e' : '#15803d'};margin-bottom:8px;">✓ ${typeLabel} extracted${txnTypeLabel}${lineBadge}</div>
                    <div style="font-size:12px;color:#166534;margin-bottom:10px;">PDF: ${_claudeEsc(pdfFileName)}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        ${isTransaction ? `<button onclick="claudePrefillTransaction(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#d97706,#b45309);color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
                            📋 Open New Transaction Entry with these values
                        </button>` : `<button onclick="claudePrefillEntry(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
                            📋 Open Daily Sales Entry with these values
                        </button>`}
                        ${isTransaction ? `<button onclick="claudePrefillEntry(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:9px 14px;border-radius:8px;cursor:pointer;font-weight:600;font-size:12px;">
                            or Daily Sales Entry
                        </button>` : `<button onclick="claudePrefillTransaction(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#d97706,#b45309);color:#fff;border:none;padding:9px 14px;border-radius:8px;cursor:pointer;font-weight:600;font-size:12px;">
                            or Transaction Entry
                        </button>`}
                    </div>
                </div>` + existingWarning + archiveNotice;
        } else {
            claudeAddMessage('assistant', claudeRenderMarkdown(replyText) + archiveNotice, true);
        }
    } catch (err) {
        loadingDiv.remove();
        claudeAddMessage('assistant', `❌ Error: ${err.message}\n\nCheck that the Supabase Edge Function "claude" is deployed and the ANTHROPIC_API_KEY secret is set.`);
    } finally {
        _claudeBusy = false;
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send'; }
    }
}

function claudeBuildSystemPrompt(pdfMode) {
    const context = claudeBuildBinderContext();
    const base = `You are the AI assistant for UIB BinderBook — an insurance binder tracking system for Universal Insurance Brokers. You help insurance agents with their daily work.

CONTEXT — BinderBook current state:
${context}

GUIDELINES:
- Be concise and practical. Insurance agents are busy.
- When asked about data, reference the actual numbers from the context above.
- If you don't have enough data to answer, say so.
- For data-driven answers, show numbers in a clear format.`;

    if (pdfMode) {
        return base + `

PDF EXTRACTION MODE — be exhaustive:
The user has uploaded a PDF (likely an insurance binder, declaration page, policy document, endorsement, payment receipt, WC exemption, or other transaction document).
Extract EVERY field you can find — customer info, policy details, financials, drivers, AND vehicles.
Do not skip fields just because they appear later in the document.

IMPORTANT — Detect the document type:
- If the PDF is an ENDORSEMENT, PAYMENT, WC EXEMPTION, or other TRANSACTION document (not a new/renewal policy), set "entryType": "transaction" and set "transactionType" to one of: "Endorsement", "Payment", "WC Exemptions", or "Miscellaneous".
- If the PDF is a new policy, renewal, rewrite, or binder, set "entryType": "policy" and set "policyType" normally.

IMPORTANT — Detect Personal vs Commercial Lines (both entry forms are split into these two sections):
- Set "lineType": "personal" or "commercial" on EVERY extraction.
- COMMERCIAL lines of business: BOP, Builders Risk, Business Owner, Commercial Auto, Commercial Property, Garage Keepers, General Liability, Inland Marine, Non-Trucking Liability, Pollution Liability, Professional Liability, Surety Bond, Trucking, Workers Comp.
- PERSONAL lines of business: Personal Auto, Home Owners (DP1/DP2/DP3/H3/H4/H6/H8), Boat, Motorcycle/ATV, Classic Collectors.
- AMBIGUOUS lines (Flood, Umbrella, Excess Liability): decide from the named insured and the document itself — a business entity (LLC, Inc, Corp, DBA, company name), commercial address, FEIN, or business-use classifications → "commercial"; an individual person insuring their home, car, or personal property → "personal".
- Other strong commercial signals: certificate holders, additional insureds that are businesses, workers comp class codes, commercial vehicle schedules (box trucks, semis), garaging at a business location.

Respond with a JSON object wrapped in \`\`\`json fences. The JSON must be the LAST thing in your response.

Full JSON shape (omit any field you can't find — don't make values up):
\`\`\`json
{
  "entryType": "policy|transaction",
  "transactionType": "Endorsement|Payment|WC Exemptions|Miscellaneous (only when entryType=transaction)",
  "lineType": "personal|commercial (ALWAYS set this — see Personal vs Commercial rules above)",

  "customerName": "string (primary insured / business name)",
  "contactName": "string (if separate contact listed)",
  "source": "string (e.g. Referral, Walk-In, Online, Phone, Repeat Client)",
  "referredBy": "string (name of referrer if mentioned)",

  "policyType": "New|Rewrite|Renewal|Renew A-B (only when entryType=policy)",
  "lineOfBusiness": "exact match preferred: BOP, Boat, Builders Risk, Business Owner, Classic Collectors, Commercial Auto, Commercial Property, Excess Liability, Flood, Garage Keepers, General Liability, Home Owners DP1/DP2/DP3/H3/H4/H6/H8, Inland Marine, Motorcycle/ATV, Non-Trucking Liability, Personal Auto, Pollution Liability, Professional Liability, Surety Bond, Trucking, Umbrella, Workers Comp",
  "company": "string (insurance carrier name)",
  "mga": "string (MGA / Premium Finance company)",
  "policyNumber": "string",
  "binderNumber": "string",

  "down": number,
  "agencyFee": number,
  "basePremium": number,
  "totalPremium": number,
  "agencyCommission": number,
  "paymentMethod": "CC-Agency|CC-Client|CC-Company|Cash|Check|ACH to Agency|Direct Billing|EFT|Escrow|Money Order|Premium Finance",
  "paymentMethod2": "same options as above (if a second method appears)",
  "paymentType": "Monthly Paid|Gross Paid",

  "effDate": "YYYY-MM-DD (effective date)",
  "expirationDate": "YYYY-MM-DD",
  "term": "6|12",

  "drivers": [
    {
      "firstName": "string",
      "lastName": "string",
      "dob": "YYYY-MM-DD",
      "dl": "string (driver license number)"
    }
  ],
  "vehicles": [
    {
      "year": "string or number",
      "make": "string (e.g. Toyota, Ford, Honda)",
      "model": "string (e.g. Camry, F-150)",
      "vin": "string (17 chars, uppercase)"
    }
  ]
}
\`\`\`

EXTRACTION TIPS:
- Auto policies usually list multiple drivers in a "Drivers / Named Insureds" or "Operators" section. Extract every one.
- Auto policies list vehicles in a "Vehicles", "Schedule of Autos", "Covered Autos", or "Insured Vehicles" section. Extract every one — including year, make, model, and the 17-character VIN.
- Home / commercial property policies usually have no drivers or vehicles — leave those arrays empty rather than inventing entries.
- If the PDF shows a date as MM/DD/YYYY, convert to YYYY-MM-DD.
- For VINs, strip spaces and uppercase the result.
- ENDORSEMENTS typically show a policy number, the endorsement effective date, premium change (additional or return premium), and the insured name. Always extract the policy number so it can be matched to an existing policy.
- PAYMENT documents show a policy number, payment amount, payment method, and date.
- WC EXEMPTION documents show officer/member names and exemption details.

Before the JSON, give a brief 2-3 sentence summary of what you found (document type, PERSONAL or COMMERCIAL lines, carrier, policy number, premium/amount). The current agent (${currentUser || _amsUser() || 'the logged-in agent'}) will be auto-assigned to the entry.`;
    }
    return base;
}

// Default 8192: big commercial policies (20+ drivers/vehicles) can overflow a
// 4096-token response, truncating the extraction JSON mid-output so no
// "extracted" card ever appears. Callers with even larger outputs (the admin
// commission processor) pass a higher limit explicitly.
// Anthropic SSE stream (as text) → the same { text, stopReason } shape the
// buffered path returns. Mirrors aiParseSSE in ams.js.
function _claudeParseSSE(raw) {
    let text = '', stopReason = null, errType = null, errMsg = null;
    raw.split('\n').forEach(line => {
        line = line.trim();
        if (!line.startsWith('data:')) return;
        const body = line.slice(5).trim();
        if (!body || body === '[DONE]') return;
        let evt;
        try { evt = JSON.parse(body); } catch (e) { return; }
        if (evt.type === 'content_block_delta' && evt.delta && evt.delta.type === 'text_delta') text += evt.delta.text || '';
        else if (evt.type === 'message_delta' && evt.delta && evt.delta.stop_reason) stopReason = evt.delta.stop_reason;
        else if (evt.type === 'error' && evt.error) { errType = evt.error.type || ''; errMsg = evt.error.message || JSON.stringify(evt.error); }
    });
    if (errMsg) {
        if (errType === 'authentication_error') throw new Error('Claude API: invalid API key. Set the ANTHROPIC_API_KEY secret in your Supabase Edge Functions.');
        throw new Error(`Claude API ${errType}: ${errMsg}`);
    }
    if (!text) throw new Error('Empty response from Claude (the stream produced no text).');
    return { text, stopReason, raw: null };
}

async function claudeCallAPI(systemPrompt, messages, maxTokens = 8192, model) {
    const payload = {
        model: model || CLAUDE_MODEL,
        max_tokens: maxTokens,
        // Streamed so bytes keep flowing: a buffered call on long PDFs hit
        // Supabase's 150-second idle timeout (IDLE_TIMEOUT).
        stream: true,
        system: systemPrompt,
        messages: messages.map(m => ({
            role: m.role,
            content: typeof m.content === 'string' ? m.content : m.content
        }))
    };

    const res = await fetch(CLAUDE_PROXY_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': SUPABASE_ANON_KEY,
            'Authorization': 'Bearer ' + SUPABASE_ANON_KEY
        },
        body: JSON.stringify(payload)
    });

    // Read as text first so we can see exactly what came back
    const raw = await res.text();
    if (raw.startsWith('event:') || raw.startsWith('data:')) return _claudeParseSSE(raw);
    let data;
    try { data = JSON.parse(raw); }
    catch (e) { throw new Error(`AI proxy returned non-JSON (HTTP ${res.status}): ${raw.slice(0, 200)}`); }

    // Proxy / config error envelope
    if (data.success === false) {
        throw new Error(`AI proxy error: ${String(data.error || JSON.stringify(data))}`);
    }
    // Claude API error envelope
    if (data.error) {
        const t = data.error.type || '';
        const m = data.error.message || JSON.stringify(data.error);
        if (t === 'authentication_error') {
            throw new Error(`Claude API: invalid API key. Set the ANTHROPIC_API_KEY secret in your Supabase Edge Functions.`);
        }
        throw new Error(`Claude API ${t}: ${m}`);
    }
    if (!data.content || !data.content.length) {
        throw new Error(`Empty response from Claude. Raw: ${raw.slice(0, 300)}`);
    }

    const textBlock = data.content.find(b => b.type === 'text');
    return { text: textBlock ? textBlock.text : '', stopReason: data.stop_reason || null, raw: data };
}

// Diagnostic test — run `claudeTest()` in the browser console to verify
// the full chain: browser → Apps Script → Claude API → browser.
window.claudeTest = async function() {
    console.group('🔍 Claude AI Connection Test');
    console.log('Claude proxy URL:', CLAUDE_PROXY_URL);
    console.log('Model:', CLAUDE_MODEL);
    console.log('Sending minimal test message…');

    const payload = {
        model: CLAUDE_MODEL,
        max_tokens: 50,
        messages: [{ role: 'user', content: 'Reply with just the word PONG and nothing else.' }]
    };

    try {
        const res = await fetch(CLAUDE_PROXY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY },
            body: JSON.stringify(payload)
        });
        console.log('HTTP status:', res.status);
        const raw = await res.text();
        console.log('Raw response (first 500 chars):', raw.slice(0, 500));

        let data;
        try { data = JSON.parse(raw); }
        catch (e) {
            console.error('❌ Apps Script did not return JSON.');
            console.error('Likely cause: Your Apps Script is not deployed, or returned an HTML error page.');
            console.groupEnd();
            return;
        }

        if (data.success === false) {
            console.error('❌ Apps Script rejected the request:', data.error);
            console.error('Likely cause: Your doPost is not recognizing action="claude".');
            console.error('Fix: Re-check that you added `if (body.action === "claude") return handleClaudeRequest(body);` at the top of doPost, then redeploy as NEW version.');
            console.groupEnd();
            return;
        }
        if (data.error) {
            console.error('❌ Claude API error:', data.error);
            if (data.error.type === 'authentication_error') {
                console.error('Fix: Replace sk-ant-PASTE-YOUR-KEY-HERE in handleClaudeRequest with your real Claude API key.');
            }
            console.groupEnd();
            return;
        }
        if (data.content && data.content[0] && data.content[0].text) {
            console.log('✅ SUCCESS! Claude replied:', data.content[0].text);
            console.log('Tokens used:', data.usage);
            console.groupEnd();
            return;
        }
        console.warn('Unexpected response shape:', data);
    } catch (err) {
        console.error('❌ Network/fetch error:', err);
        console.error('Likely cause: Apps Script URL is wrong or your network is blocking it.');
    }
    console.groupEnd();
};

function claudeTryParseEntry(text) {
    const match = text.match(/```json\s*([\s\S]*?)```/);
    if (!match) return null;
    try {
        const obj = JSON.parse(match[1]);
        // Accept anything that looks like an extraction — including sparse
        // transaction docs (e.g. a payment receipt) that may lack a customer
        // name or premium but still carry entryType/transactionType.
        if (obj.customerName || obj.policyNumber || obj.totalPremium || obj.entryType || obj.transactionType) return obj;
    } catch (e) { /* ignore */ }
    return null;
}

// ── Personal vs Commercial Lines classification ──────────────────────────
// Both the Daily Sales Entry and Transaction Entry forms are split into a
// Personal Lines section (unsuffixed ids) and a Commercial Lines section
// ("Com"-suffixed ids). The AI sets lineType in its extraction JSON; this
// is the fallback when it doesn't, so prefill always lands in a section.
const CLAUDE_COMMERCIAL_LOBS = [
    'BOP', 'Builders Risk', 'Business Owner', 'Commercial Auto',
    'Commercial Property', 'Garage Keepers', 'General Liability',
    'Inland Marine', 'Non-Trucking Liability', 'Pollution Liability',
    'Professional Liability', 'Surety Bond', 'Trucking', 'Workers Comp'
];
const CLAUDE_PERSONAL_LOBS = [
    'Boat', 'Classic Collectors', 'Home Owners DP1', 'Home Owners DP2',
    'Home Owners DP3', 'Home Owners H3', 'Home Owners H4', 'Home Owners H6',
    'Home Owners H8', 'Motorcycle/ATV', 'Personal Auto'
];

function claudeInferLineType(extracted) {
    if (!extracted) return 'personal';
    const declared = String(extracted.lineType || '').toLowerCase().trim();
    if (declared === 'personal' || declared === 'commercial') return declared;

    const lob = String(extracted.lineOfBusiness || '').toLowerCase().trim();
    if (lob) {
        if (CLAUDE_COMMERCIAL_LOBS.some(l => l.toLowerCase() === lob)) return 'commercial';
        if (CLAUDE_PERSONAL_LOBS.some(l => l.toLowerCase() === lob)) return 'personal';
    }

    // Ambiguous LOB (Flood, Umbrella, Excess Liability, …) or none extracted —
    // fall back to the insured's name: business entities read as commercial.
    const name = String(extracted.customerName || '');
    if (/\b(llc|l\.l\.c|inc|inc\.|corp|corp\.|corporation|company|co\.|enterprises?|services?|group|holdings?|dba|d\/b\/a|trucking|transport|logistics|construction|contractors?|restaurant|realty|properties)\b/i.test(name)) {
        return 'commercial';
    }
    return 'personal';
}

// Ensure a carrier exists in carrierMasterData; create with default rules if missing
function claudeEnsureCarrier(name) {
    if (!name) return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    // Case-insensitive lookup first to avoid duplicates like "AIG" vs "Aig"
    const existing = Object.keys(carrierMasterData || {})
        .find(k => k.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing; // already there — return canonical key

    if (!carrierMasterData) carrierMasterData = {};
    carrierMasterData[trimmed] = {
        carrierName:   trimmed,
        phoneNumbers:  ["", "", ""],
        emails:        { underwriting: "", general: "", miscellaneous: "" },
        commissionRules: JSON.parse(JSON.stringify(DEFAULT_COMMISSION_RULES))
    };
    localStorage.setItem('carrierMasterData', JSON.stringify(carrierMasterData));
    if (typeof driveSet === 'function') driveSet('carrierMasterData', carrierMasterData);
    if (typeof refreshAllCarrierDropdowns === 'function') refreshAllCarrierDropdowns();
    return trimmed;
}

// Ensure a source value exists in custom sources so the dropdown can show it
function claudeEnsureSource(name) {
    if (!name) return null;
    const trimmed = name.trim();
    if (!trimmed) return null;
    const all = [...DEFAULT_SOURCES, ...getCustomSources()];
    const existing = all.find(s => s.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;
    const customs = getCustomSources();
    customs.push(trimmed);
    saveCustomSources(customs);
    if (typeof populateSourceDropdown === 'function') populateSourceDropdown('source', trimmed);
    return trimmed;
}

function claudePrefillEntry(extracted) {
    claudeClosePanel();
    extracted.lineType = claudeInferLineType(extracted);
    sessionStorage.setItem('uibCurrentUser', currentUser || '');
    sessionStorage.setItem('uibPendingSalesEntry', JSON.stringify(extracted));
    window.location.href = './dailysalesentry';
}

// Runs on dailysalesentry.html after the page initializes: picks the
// Personal or Commercial Lines section from the extraction's lineType,
// then fills that section's ("Com"-suffixed when commercial) fields.
function salesCheckPendingPrefill() {
    const raw = sessionStorage.getItem('uibPendingSalesEntry');
    if (!raw) return;
    sessionStorage.removeItem('uibPendingSalesEntry');
    let extracted;
    try { extracted = JSON.parse(raw); } catch (e) { return; }

    const lineType = claudeInferLineType(extracted);
    if (typeof selectLineType === 'function') selectLineType(lineType);
    const sfx = lineType === 'commercial' ? 'Com' : '';

    const setVal = (id, val) => {
        const el = document.getElementById(id + sfx);
        if (el && val !== undefined && val !== null && val !== '') el.value = val;
    };
    // For <select>s: only apply values that exist as options, and take the
    // first candidate that matches (the two sections offer different types).
    const setSelect = (id, ...candidates) => {
        const el = document.getElementById(id + sfx);
        if (!el) return;
        for (const val of candidates) {
            if (val === undefined || val === null || val === '') continue;
            if ([...el.options].some(o => o.value === val)) { el.value = val; return; }
        }
    };

    const autoAdded = []; // track what we created so we can tell the user

    // Auto-add carrier to master list if missing, then prep the dropdown
    if (extracted.company) {
        const before = Object.keys(carrierMasterData || {}).find(k => k.toLowerCase() === extracted.company.toLowerCase());
        const canonical = claudeEnsureCarrier(extracted.company);
        if (canonical && !before) autoAdded.push(`new carrier "${canonical}"`);
        extracted.company = canonical || extracted.company;
        refreshAllCarrierDropdowns();
    }

    // Auto-add source to custom sources if missing
    if (extracted.source) {
        const beforeS = [...DEFAULT_SOURCES, ...getCustomSources()].find(s => s.toLowerCase() === extracted.source.toLowerCase());
        const canonicalSource = claudeEnsureSource(extracted.source);
        if (canonicalSource && !beforeS) autoAdded.push(`new source "${canonicalSource}"`);
        extracted.source = canonicalSource || extracted.source;
        populateSourceDropdown('source' + sfx, extracted.source);
    }

    // Customer + source
    setVal('customerName',  extracted.customerName);
    setVal('contactName',   extracted.contactName);
    setVal('referredBy',    extracted.referredBy);

    // Policy — the Commercial section's type dropdown offers different
    // options than Personal, so fall through policyType → transactionType.
    setSelect('policyType', extracted.policyType, extracted.transactionType);
    setSelect('lineOfBusiness', extracted.lineOfBusiness);
    setVal('company',       extracted.company);
    setSelect('mga',        extracted.mga);
    setVal('policyNumber',  extracted.policyNumber);
    // Note: binderNumber is auto-generated, don't override
    setVal('effDate',       extracted.effDate);
    setSelect('term',       extracted.term !== undefined && extracted.term !== null ? String(extracted.term) : '');

    // Financial
    setVal('down',             extracted.down);
    setVal('agencyFee',        extracted.agencyFee);
    setVal('basePremium',      extracted.basePremium);
    setVal('totalPremium',     extracted.totalPremium);
    setSelect('paymentMethod',  extracted.paymentMethod);
    setSelect('paymentMethod2', extracted.paymentMethod2);
    setSelect('paymentType',    extracted.paymentType);

    // Drivers — clear and repopulate from extraction
    if (Array.isArray(extracted.drivers) && extracted.drivers.length > 0) {
        const dc = document.getElementById('driversContainer' + sfx);
        if (dc) dc.innerHTML = '';
        _driverRowCounter = 0;
        extracted.drivers.forEach(d => addDriverRow(d, sfx));
        if (typeof updateDriversEmptyState === 'function') updateDriversEmptyState(sfx);
    }

    // Vehicles — clear and repopulate from extraction
    if (Array.isArray(extracted.vehicles) && extracted.vehicles.length > 0) {
        const vc = document.getElementById('vehiclesContainer' + sfx);
        if (vc) vc.innerHTML = '';
        _vehicleRowCounter = 0;
        extracted.vehicles.forEach(v => addVehicleRow(v, sfx));
        if (typeof updateVehiclesEmptyState === 'function') updateVehiclesEmptyState(sfx);
    }

    if (typeof autoCalculateCommission === 'function') autoCalculateCommission(sfx);

    // Validate required fields and tell the agent what's still missing
    setTimeout(() => claudeMaybeAutoSubmit(extracted, autoAdded, sfx), 300);
}

function claudePrefillTransaction(extracted) {
    claudeClosePanel();
    extracted.lineType = claudeInferLineType(extracted);
    sessionStorage.setItem('uibCurrentUser', currentUser || '');
    sessionStorage.setItem('uibPendingTransaction', JSON.stringify(extracted));
    window.location.href = './transactionentry';
}

function claudeMaybeAutoSubmit(extracted, autoAdded, sfx = '') {
    // The fields the form requires to save (matches the HTML `required` attrs)
    // Note: Source and Referred By are now optional.
    // sfx = '' validates the Personal Lines section, 'Com' the Commercial one.
    const requiredFields = [
        { id: 'customerName',   label: 'Customer Name' },
        { id: 'policyType',     label: sfx ? 'Type' : 'Policy Type' },
        { id: 'lineOfBusiness', label: 'Line of Business' },
        { id: 'company',        label: 'Insurance Company' },
        { id: 'basePremium',    label: 'Base Premium' },
        { id: 'totalPremium',   label: 'Total Premium' },
        { id: 'paymentMethod',  label: 'Payment Method' },
        { id: 'effDate',        label: 'Effective Date' },
        { id: 'term',           label: 'Term' },
        { id: 'paymentType',    label: 'Commission Type' },
        { id: 'customerPhone',  label: 'Phone Number' },
        { id: 'customerEmail',  label: 'Email Address' }
    ].map(f => ({ id: f.id + sfx, label: f.label }));
    // Location is also required by the entry's design (shared, unsuffixed)
    const locSel = document.getElementById('salesLocationSelect');
    const hasLocation = locSel && locSel.value;

    const missing = requiredFields.filter(f => {
        const el = document.getElementById(f.id);
        return !el || !el.value || el.value.toString().trim() === '';
    });

    if (!hasLocation) {
        missing.unshift({ id: 'salesLocationSelect', label: 'Office Location' });
    }

    const counts = {
        drivers:  document.querySelectorAll(`#driversContainer${sfx} .driver-row`).length,
        vehicles: document.querySelectorAll(`#vehiclesContainer${sfx} .vehicle-row`).length
    };

    const sectionLabel = sfx ? '🏢 Commercial Lines' : '🧍 Personal Lines';
    if (missing.length === 0) {
        claudeShowToast(`✓ Prefilled ${sectionLabel} from PDF · ${counts.drivers} driver${counts.drivers !== 1 ? 's' : ''} · ${counts.vehicles} vehicle${counts.vehicles !== 1 ? 's' : ''}${autoAdded.length ? ' · auto-added ' + autoAdded.join(', ') : ''}\nPlease review the entry and click Save Policy Entry.`, 'success');
    } else {
        const missingLabels = missing.map(f => f.label).join(', ');
        // Highlight the first missing field
        const firstMissing = document.getElementById(missing[0].id);
        if (firstMissing) {
            firstMissing.style.transition = 'box-shadow .3s, border-color .3s';
            firstMissing.style.boxShadow = '0 0 0 3px rgba(220,38,38,.25)';
            firstMissing.style.borderColor = '#dc2626';
            firstMissing.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => firstMissing.focus(), 600);
            setTimeout(() => {
                firstMissing.style.boxShadow = '';
                firstMissing.style.borderColor = '';
            }, 4000);
        }
        claudeShowToast(`✓ Prefilled ${sectionLabel} from PDF${autoAdded.length ? ' (auto-added ' + autoAdded.join(', ') + ')' : ''}.\nPlease fill in: ${missingLabels}\nThen click Save Policy Entry.`, 'info');
    }
}

function claudeShowToast(text, kind) {
    const colors = {
        success: 'linear-gradient(135deg,#16a34a,#15803d)',
        warn:    'linear-gradient(135deg,#f59e0b,#d97706)',
        info:    'linear-gradient(135deg,#2563eb,#1d4ed8)'
    };
    const msg = document.createElement('div');
    msg.style.cssText = `position:fixed;top:80px;right:24px;z-index:10020;background:${colors[kind] || colors.info};color:#fff;padding:14px 20px;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.3);font-weight:600;font-size:13px;max-width:380px;white-space:pre-line;line-height:1.5;`;
    msg.textContent = text;
    document.body.appendChild(msg);
    setTimeout(() => { msg.style.opacity = '0'; msg.style.transition = 'opacity .4s'; }, 5500);
    setTimeout(() => msg.remove(), 6000);
}

// Escape untrusted text (PDF filenames, extracted customer/policy values)
// before interpolating into innerHTML — a filename like "Smith&Co<1>.pdf"
// would otherwise break or inject markup into the chat cards.
function _claudeEsc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function claudeRenderMarkdown(text) {
    // Minimal markdown: bold, italic, code, line breaks, lists
    let html = text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/```json[\s\S]*?```/g, '') // strip extraction JSON from display
        .replace(/```([\s\S]*?)```/g, '<pre style="background:#f3f4f6;padding:8px;border-radius:6px;font-size:12px;overflow-x:auto;">$1</pre>')
        .replace(/`([^`]+)`/g, '<code style="background:#f3f4f6;padding:1px 5px;border-radius:3px;font-size:12px;">$1</code>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|\n)- (.+)/g, '$1• $2')
        .replace(/\n/g, '<br>');
    return html.trim();
}

// Show bubble whenever an agent or admin section is active
function claudeUpdateBubbleVisibility() {
    const shouldShow = !!(currentUser || _amsUser()) &&
        !document.getElementById('loginSection')?.classList?.contains('active');
    if (shouldShow) claudeShowBubble();
    else claudeHideBubble();
}

// ── Inline chat (lives below the universal search section) ──

let _claudeInlineMessages = [];
let _claudeInlinePendingPdf = null;
let _claudeInlineBusy = false;

function claudeInlineAddMessage(role, text, isHtml) {
    const box = document.getElementById('claudeInlineMessages');
    if (!box) return null;
    const isUser = role === 'user';
    const div = document.createElement('div');
    div.style.cssText = `align-self:${isUser ? 'flex-end' : 'flex-start'};max-width:88%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.5;${isUser ? 'background:linear-gradient(135deg,#D97757,#c2410c);color:#fff;' : 'background:#f9fafb;color:#1f2937;border:1px solid #e5e7eb;'};word-wrap:break-word;white-space:pre-wrap;`;
    if (isHtml) div.innerHTML = text;
    else div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function claudeInlineGreet() {
    const box = document.getElementById('claudeInlineMessages');
    if (!box || box.children.length > 0) return;
    claudeInlineAddMessage('assistant', `👋 Hi ${currentUser || 'there'}! Ask me anything about your binder data, or upload a PDF policy doc and I'll extract the sales entry for you.`);
}

async function claudeInlineTest() {
    claudeInlineAddMessage('assistant', '🔧 Testing connection to Max AI…');
    try {
        const payload = {
            model: CLAUDE_MODEL,
            max_tokens: 30,
            messages: [{ role: 'user', content: 'Reply with just the word PONG.' }]
        };
        const res = await fetch(CLAUDE_PROXY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY },
            body: JSON.stringify(payload)
        });
        const raw = await res.text();
        let data;
        try { data = JSON.parse(raw); } catch(e) {
            claudeInlineAddMessage('assistant', `❌ AI proxy returned non-JSON (HTTP ${res.status}):\n${raw.slice(0, 300)}`);
            return;
        }
        if (res.status === 404 || data.code === 'NOT_FOUND') {
            claudeInlineAddMessage('assistant', `❌ The "claude" function is not deployed on Supabase yet.\n\nFix: Supabase Dashboard → Edge Functions → Deploy new function → name it "claude" → paste the proxy code → Deploy, then add the ANTHROPIC_API_KEY secret.`);
            return;
        }
        if (data.error) {
            const t = data.error.type || '';
            if (t === 'authentication_error') {
                claudeInlineAddMessage('assistant', `❌ Claude API key invalid or missing.\n\nFix: Supabase Dashboard → Edge Functions → Secrets → set ANTHROPIC_API_KEY to your sk-ant-... key.`);
            } else {
                claudeInlineAddMessage('assistant', `❌ Claude API error (${t}): ${data.error.message || JSON.stringify(data.error)}`);
            }
            return;
        }
        const txt = data.content?.find(b => b.type === 'text')?.text || '';
        claudeInlineAddMessage('assistant', `✅ Connection OK — Claude responded: "${txt}"\nModel: ${CLAUDE_MODEL} · via Supabase`);
    } catch(e) {
        claudeInlineAddMessage('assistant', `❌ Network error: ${e.message}\n\nCheck your internet connection.`);
    }
}

function claudeInlineNewConversation() {
    _claudeInlineMessages = [];
    _claudeInlinePendingPdf = null;
    const box = document.getElementById('claudeInlineMessages');
    if (box) box.innerHTML = '';
    const preview = document.getElementById('claudeInlineFilePreview');
    if (preview) preview.style.display = 'none';
    claudeInlineGreet();
}

function claudeInlineHandlePdfUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (!claudeCheckPdfFile(file)) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const base64 = e.target.result.split(',')[1];
        _claudeInlinePendingPdf = { name: file.name, base64 };
        const preview = document.getElementById('claudeInlineFilePreview');
        preview.style.display = 'block';
        preview.innerHTML = `📎 <strong>${_claudeEsc(file.name)}</strong> attached — click Send to extract the sales entry.`;
        document.getElementById('claudeInlineInput').focus();
    };
    reader.readAsDataURL(file);
    event.target.value = '';
}

async function claudeInlineSendMessage() {
    if (_claudeInlineBusy) return;
    const input = document.getElementById('claudeInlineInput');
    let userText = (input?.value || '').trim();
    const hasPdf = _claudeInlinePendingPdf !== null;

    if (!userText && !hasPdf) return;
    if (!userText && hasPdf) userText = 'Extract the sales entry data from this PDF and create a new entry for me.';

    let displayText = userText;
    if (hasPdf) displayText = `📎 ${_claudeInlinePendingPdf.name}\n${userText}`;
    claudeInlineAddMessage('user', displayText);
    input.value = '';
    document.getElementById('claudeInlineFilePreview').style.display = 'none';

    const content = [];
    if (hasPdf) {
        content.push({
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: _claudeInlinePendingPdf.base64 }
        });
    }
    content.push({ type: 'text', text: userText });

    const pdfWasAttached = hasPdf;
    const pdfFileName = hasPdf ? _claudeInlinePendingPdf.name : null;
    const pdfBase64   = hasPdf ? _claudeInlinePendingPdf.base64 : null;
    _claudeInlineMessages.push({ role: 'user', content });
    _claudeInlinePendingPdf = null;

    _claudeInlineBusy = true;
    const sendBtn = document.getElementById('claudeInlineSendBtn');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '…'; }
    const loadingDiv = claudeInlineAddMessage('assistant', '✨ Thinking…');

    try {
        const systemPrompt = claudeBuildSystemPrompt(pdfWasAttached);
        const reply = await claudeCallAPI(systemPrompt, _claudeInlineMessages);

        loadingDiv.remove();
        const replyText = reply.text || '(no response)';
        _claudeInlineMessages.push({ role: 'assistant', content: replyText });

        const extracted = pdfWasAttached ? claudeTryParseEntry(replyText) : null;

        // Archive every uploaded PDF into the shared client document system
        let archiveNotice = '';
        if (pdfWasAttached && pdfBase64) {
            const custName = (extracted && extracted.customerName) ? extracted.customerName : '';
            const archived = await claudeArchivePdfToClientFiles({ name: pdfFileName, base64: pdfBase64 }, custName);
            archiveNotice = claudeRenderArchiveNotice(archived, pdfFileName, custName);
        }

        if (extracted) {
            extracted.lineType = claudeInferLineType(extracted);
            if (!window._claudeExtractions) window._claudeExtractions = [];
            window._claudeExtractions.push(extracted);
            const _extIdx = window._claudeExtractions.length - 1;
            const isTransaction = extracted.entryType === 'transaction';
            const msg = claudeInlineAddMessage('assistant', '');
            const typeLabel = isTransaction ? 'Transaction' : 'Sales entry';
            const txnTypeLabel = extracted.transactionType ? ` (${extracted.transactionType})` : '';
            const lineBadge = extracted.lineType === 'commercial'
                ? '<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#ffedd5;border:1px solid #fdba74;color:#9a3412;font-size:11px;font-weight:700;">🏢 Commercial Lines</span>'
                : '<span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#dbeafe;border:1px solid #93c5fd;color:#1e40af;font-size:11px;font-weight:700;">🧍 Personal Lines</span>';
            const existingWarning = claudeCheckExistingClient(extracted);
            msg.innerHTML = claudeRenderMarkdown(replyText) +
                `<div style="margin-top:14px;padding:12px;background:${isTransaction ? '#fffbeb' : '#f0fdf4'};border:1.5px solid ${isTransaction ? '#fbbf24' : '#86efac'};border-radius:10px;">
                    <div style="font-weight:700;color:${isTransaction ? '#92400e' : '#15803d'};margin-bottom:8px;">✓ ${typeLabel} extracted${txnTypeLabel}${lineBadge}</div>
                    <div style="font-size:12px;color:#166534;margin-bottom:10px;">PDF: ${_claudeEsc(pdfFileName)}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        ${isTransaction ? `<button onclick="claudePrefillTransaction(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#d97706,#b45309);color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
                            📋 Open New Transaction Entry with these values
                        </button>` : `<button onclick="claudePrefillEntry(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
                            📋 Open Daily Sales Entry with these values
                        </button>`}
                        ${isTransaction ? `<button onclick="claudePrefillEntry(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:9px 14px;border-radius:8px;cursor:pointer;font-weight:600;font-size:12px;">
                            or Daily Sales Entry
                        </button>` : `<button onclick="claudePrefillTransaction(window._claudeExtractions[${_extIdx}])"
                            style="background:linear-gradient(135deg,#d97706,#b45309);color:#fff;border:none;padding:9px 14px;border-radius:8px;cursor:pointer;font-weight:600;font-size:12px;">
                            or Transaction Entry
                        </button>`}
                    </div>
                </div>` + existingWarning + archiveNotice;
        } else {
            claudeInlineAddMessage('assistant', claudeRenderMarkdown(replyText) + archiveNotice, true);
        }
    } catch (err) {
        loadingDiv.remove();
        claudeInlineAddMessage('assistant', `❌ Error: ${err.message}\n\nCheck that the Supabase Edge Function "claude" is deployed and the ANTHROPIC_API_KEY secret is set.`);
    } finally {
        _claudeInlineBusy = false;
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send'; }
    }
}

// Auto-greet on agent section load
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(claudeInlineGreet, 800);
    setTimeout(claudeAdminGreet, 800);
    setTimeout(claudeSetupDragDrop, 1000);
});

// ── Drag-and-Drop support for both chat sections ──

function claudeSetupDragDrop() {
    const inline = document.getElementById('claudeInlineSection');
    const admin  = document.getElementById('claudeAdminSection');
    if (inline) claudeAttachDropZone(inline, 'agent');
    if (admin)  claudeAttachDropZone(admin, 'admin');
}

function claudeAttachDropZone(zone, mode) {
    const origBg = zone.style.background;
    const origBorder = zone.style.borderColor || '#f5c19a';

    const setActive = () => {
        zone.style.background = 'linear-gradient(135deg,#fde4cc,#fbcfa6)';
        zone.style.borderColor = '#D97757';
        zone.style.borderStyle = 'dashed';
        zone.style.borderWidth = '2.5px';
        zone.style.boxShadow = '0 0 0 4px rgba(217,119,87,.18)';
    };
    const reset = () => {
        zone.style.background = origBg;
        zone.style.borderColor = origBorder;
        zone.style.borderStyle = 'solid';
        zone.style.borderWidth = '1.5px';
        zone.style.boxShadow = '';
    };

    // Counter so dragenter/dragleave on children doesn't cause flicker
    let depth = 0;

    zone.addEventListener('dragenter', (e) => {
        if (!claudeDragHasFiles(e)) return;
        e.preventDefault();
        depth++;
        if (depth === 1) setActive();
    });

    zone.addEventListener('dragover', (e) => {
        if (!claudeDragHasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    zone.addEventListener('dragleave', (e) => {
        if (!claudeDragHasFiles(e)) return;
        depth--;
        if (depth <= 0) { depth = 0; reset(); }
    });

    zone.addEventListener('drop', (e) => {
        if (!claudeDragHasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        reset();

        const files = Array.from(e.dataTransfer.files || []);
        const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
        const skipped = files.length - pdfs.length;

        if (pdfs.length === 0) {
            if (mode === 'agent') {
                claudeInlineAddMessage('assistant', '⚠️ Please drop a PDF file. Other file types are not supported.');
            } else {
                claudeAdminAddMessage('assistant', '⚠️ Please drop PDF files. Other file types are not supported.');
            }
            return;
        }

        if (mode === 'agent') {
            // Agent inline supports only one PDF at a time — take the first
            const file = pdfs[0];
            if (!claudeCheckPdfFile(file)) return;
            const reader = new FileReader();
            reader.onload = (ev) => {
                const base64 = ev.target.result.split(',')[1];
                _claudeInlinePendingPdf = { name: file.name, base64 };
                const preview = document.getElementById('claudeInlineFilePreview');
                preview.style.display = 'block';
                preview.innerHTML = `📎 <strong>${_claudeEsc(file.name)}</strong> attached — click Send to extract the sales entry.` +
                    (pdfs.length > 1 ? ` <em>(${pdfs.length - 1} other PDF${pdfs.length > 2 ? 's' : ''} ignored — only one at a time here)</em>` : '');
                document.getElementById('claudeInlineInput')?.focus();
            };
            reader.readAsDataURL(file);
        } else {
            // Admin section supports multiple PDFs
            let loaded = 0;
            pdfs.forEach(file => {
                const reader = new FileReader();
                reader.onload = (ev) => {
                    const base64 = ev.target.result.split(',')[1];
                    _claudeAdminPendingPdfs.push({ name: file.name, base64 });
                    loaded++;
                    if (loaded === pdfs.length) {
                        claudeAdminRefreshPreview();
                        document.getElementById('claudeAdminInput')?.focus();
                    }
                };
                reader.readAsDataURL(file);
            });
            if (skipped > 0) {
                claudeAdminAddMessage('assistant', `ℹ️ ${pdfs.length} PDF${pdfs.length > 1 ? 's' : ''} added. (${skipped} non-PDF file${skipped > 1 ? 's' : ''} skipped.)`);
            }
        }
    });
}

function claudeDragHasFiles(e) {
    if (!e.dataTransfer) return false;
    const types = e.dataTransfer.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) {
        if (types[i] === 'Files') return true;
    }
    return false;
}

// Prevent the browser from navigating away when a user drops outside the zones
['dragover', 'drop'].forEach(evt => {
    window.addEventListener(evt, (e) => {
        if (claudeDragHasFiles(e)) e.preventDefault();
    });
});

// ============================================================
// CLAUDE AI — Admin Commission Processor
// ============================================================

let _claudeAdminMessages = [];
let _claudeAdminPendingPdfs = []; // array of {name, base64}
let _claudeAdminLastPdfs = [];    // PDFs from the last processed batch — uploaded to Storage on save
let _claudeAdminBusy = false;

function claudeAdminAddMessage(role, text, isHtml) {
    const box = document.getElementById('claudeAdminMessages');
    if (!box) return null;
    const isUser = role === 'user';
    const div = document.createElement('div');
    div.style.cssText = `align-self:${isUser ? 'flex-end' : 'flex-start'};max-width:92%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.5;${isUser ? 'background:linear-gradient(135deg,#D97757,#c2410c);color:#fff;' : 'background:#f9fafb;color:#1f2937;border:1px solid #e5e7eb;'};word-wrap:break-word;white-space:pre-wrap;`;
    if (isHtml) div.innerHTML = text;
    else div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function claudeAdminGreet() {
    const box = document.getElementById('claudeAdminMessages');
    if (!box || box.children.length > 0) return;
    claudeAdminAddMessage('assistant',
        `👋 Welcome, Admin! Upload one or more carrier commission statements (PDFs) using the 📎 button. I'll:

• Read each transaction from the statement
• Match it to a BinderBook entry by customer name or policy number
• Identify which agent gets credit for each
• Generate a downloadable commission breakdown per agent

You can also just ask questions about your commission data.`);
}

function claudeAdminNewConversation() {
    _claudeAdminMessages = [];
    _claudeAdminPendingPdfs = [];
    const box = document.getElementById('claudeAdminMessages');
    if (box) box.innerHTML = '';
    const preview = document.getElementById('claudeAdminFilePreview');
    if (preview) preview.style.display = 'none';
    claudeAdminGreet();
}

function claudeAdminHandlePdfUpload(event) {
    const files = Array.from(event.target.files || []);
    const pdfs = files.filter(f => f.type === 'application/pdf');
    if (pdfs.length === 0) {
        alert('Please upload PDF files only.');
        return;
    }

    let loaded = 0;
    pdfs.forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const base64 = e.target.result.split(',')[1];
            _claudeAdminPendingPdfs.push({ name: file.name, base64 });
            loaded++;
            if (loaded === pdfs.length) claudeAdminRefreshPreview();
        };
        reader.readAsDataURL(file);
    });
    event.target.value = '';
}

function claudeAdminRefreshPreview() {
    const preview = document.getElementById('claudeAdminFilePreview');
    if (!preview) return;
    if (_claudeAdminPendingPdfs.length === 0) {
        preview.style.display = 'none';
        return;
    }
    preview.style.display = 'block';
    const names = _claudeAdminPendingPdfs.map((p, i) =>
        `📎 ${p.name} <button onclick="claudeAdminRemovePdf(${i})" style="background:none;border:none;color:#5b21b6;cursor:pointer;font-weight:700;margin-left:4px;">✕</button>`
    ).join(' &nbsp;·&nbsp; ');
    preview.innerHTML = `<strong>${_claudeAdminPendingPdfs.length} PDF${_claudeAdminPendingPdfs.length > 1 ? 's' : ''} attached:</strong> ${names}`;
}

function claudeAdminRemovePdf(idx) {
    _claudeAdminPendingPdfs.splice(idx, 1);
    claudeAdminRefreshPreview();
}

function claudeAdminBuildBinderContext() {
    try {
        const data = (allData || []).filter(e => e.customerName);
        // Send a compact reference list — Claude needs name + policy + agent for matching
        const entries = data.slice(-500).map(e =>
            `id=${e.id}|${(e.customerName || '').trim()}|policy=${e.policyNumber || ''}|carrier=${e.company || ''}|agent=${e.agent || ''}|premium=${e.totalPremium || 0}|date=${e.entryDate || ''}`
        );
        const agentList = [...new Set(data.map(e => e.agent).filter(Boolean))];
        return `BinderBook reference data (${data.length} total entries, showing most recent 500):

Agents in system: ${agentList.join(', ')}

Entries (pipe-delimited: id|customer|policy|carrier|agent|premium|date):
${entries.join('\n')}`;
    } catch (e) {
        return `(Data context unavailable: ${e.message})`;
    }
}

function claudeAdminBuildSystemPrompt(pdfMode) {
    const context = claudeAdminBuildBinderContext();
    const base = `You are the AI commission processor for UIB BinderBook (Universal Insurance Brokers). You help the admin reconcile carrier commission statements against BinderBook sales entries.

${context}

GUIDELINES:
- Be precise. This is financial reconciliation work.
- Match transactions by policy number FIRST (highest confidence), then by customer name.
- If a customer name has multiple matches, prefer the entry with the matching carrier.
- For commission statements the APP assigns the agent after you answer, from the UIB-AMS agent on record: your job is to read every line exactly (client name, policy number, type, premium, commission, credit or debit). Do not drop a line because you cannot match it.
- Mark match confidence honestly: "high" (policy# exact match), "medium" (customer name + carrier match), "low" (customer name only), "none" (no match found).
- Be ready to explain your reasoning.`;

    if (pdfMode) {
        return base + `

COMMISSION STATEMENT PROCESSING MODE:
The admin has uploaded one or more carrier commission statements. Your job:

1. Identify the carrier and statement period for each PDF
2. Extract EVERY transaction line item (don't skip any). EVERY line item MUST include the insured/client name — carriers label this column differently (Insured, Named Insured, Client, Customer, Policyholder, Member, Risk Name, Account Name); find the correct column for each carrier's format, including statements where the name is on its own row above the transaction lines. If a line truly shows no name anywhere, take the name from the matched BinderBook entry; only if there is no match either, use the policy number as the name. Never leave customerName empty.
3. Match each transaction to a BinderBook entry using the data above
4. Identify the responsible agent from the matched entry
5. Output a structured JSON summary at the end of your response

After a brief 2-3 sentence summary of what you found, output JSON in this exact shape (wrapped in \`\`\`json fences as the LAST thing in your response):

\`\`\`json
{
  "carrier": "string (carrier name from statement)",
  "statementMonth": "Month YYYY (e.g. May 2026)",
  "statementDate": "YYYY-MM-DD",
  "totalGrossCommission": number,
  "transactions": [
    {
      "customerName": "string (insured/client name exactly as printed — REQUIRED, never empty)",
      "policyNumber": "string",
      "transactionType": "string (New | Renewal | Endorsement | Cancellation | Payment | Adjustment | Other — as labeled on the statement)",
      "premium": number,
      "commissionAmount": number,
      "matchedEntryId": number_or_null,
      "matchedAgent": "string_or_null",
      "matchConfidence": "high|medium|low|none",
      "notes": "string (optional explanation)"
    }
  ],
  "agentTotals": {
    "Agent Name": {
      "transactionCount": number,
      "totalCommission": number
    }
  }
}
\`\`\`

If multiple PDFs are uploaded, output one JSON block per carrier statement, separated by your prose commentary.`;
    }
    return base;
}

async function claudeAdminSendMessage() {
    if (_claudeAdminBusy) return;
    const input = document.getElementById('claudeAdminInput');
    let userText = (input?.value || '').trim();
    const hasPdfs = _claudeAdminPendingPdfs.length > 0;

    if (!userText && !hasPdfs) return;
    if (!userText && hasPdfs) {
        userText = `Process ${_claudeAdminPendingPdfs.length === 1 ? 'this commission statement' : 'these ' + _claudeAdminPendingPdfs.length + ' commission statements'}. Identify every transaction, match to BinderBook entries, and break down per agent.`;
    }

    let displayText = userText;
    if (hasPdfs) displayText = `📎 ${_claudeAdminPendingPdfs.map(p => p.name).join(', ')}\n${userText}`;
    claudeAdminAddMessage('user', displayText);
    input.value = '';

    const content = [];
    _claudeAdminPendingPdfs.forEach(pdf => {
        content.push({
            type: 'document',
            source: { type: 'base64', media_type: 'application/pdf', data: pdf.base64 }
        });
    });
    content.push({ type: 'text', text: userText });

    const pdfsAttached = hasPdfs;
    const pdfNames = _claudeAdminPendingPdfs.map(p => p.name);
    // Keep the batch's PDFs so "Save as Commission Statement" can upload the
    // originals to Supabase Storage and attach them to the statement month.
    if (hasPdfs) _claudeAdminLastPdfs = _claudeAdminPendingPdfs.slice();
    _claudeAdminMessages.push({ role: 'user', content });
    _claudeAdminPendingPdfs = [];
    claudeAdminRefreshPreview();

    _claudeAdminBusy = true;
    const sendBtn = document.getElementById('claudeAdminSendBtn');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '…'; }
    const loadingDiv = claudeAdminAddMessage('assistant', '✨ Reading statement(s) and reconciling against BinderBook…');

    try {
        const systemPrompt = claudeAdminBuildSystemPrompt(pdfsAttached);
        // Commission statements can have 100+ transactions — the JSON output alone
        // easily exceeds the old 4096-token cap, which truncated the response and
        // silently broke the "Save as Commission Statement" flow.
        const reply = await claudeCallAPI(systemPrompt, _claudeAdminMessages, pdfsAttached ? 16000 : 4096);

        loadingDiv.remove();
        const replyText = reply.text || '(no response)';
        _claudeAdminMessages.push({ role: 'assistant', content: replyText });

        const statements = pdfsAttached ? claudeAdminParseAllStatements(replyText) : [];
        // The AI reads the statement; the agent on every line is assigned here
        // from the AMS agent on record (then the Binder Book) — see uib-comm-match.js.
        if (window.UIBCommMatch) statements.forEach(st => UIBCommMatch.assign(st));

        if (statements.length > 0) {
            const msg = claudeAdminAddMessage('assistant', '');
            msg.innerHTML = claudeRenderMarkdown(replyText) + claudeAdminRenderStatements(statements, pdfNames);
        } else {
            claudeAdminAddMessage('assistant', claudeRenderMarkdown(replyText), true);
        }

        if (reply.stopReason === 'max_tokens') {
            claudeAdminAddMessage('assistant',
                '⚠️ The response was cut off because the statement is very large. ' +
                (statements.length > 0
                    ? 'The results above may be missing transactions from the end of the statement — please verify the totals against the PDF, or upload the statement in smaller batches (one carrier / fewer pages at a time).'
                    : 'Please upload the statement in smaller batches (one carrier / fewer pages at a time) and try again.'));
        }
    } catch (err) {
        loadingDiv.remove();
        claudeAdminAddMessage('assistant', `❌ Error: ${err.message}\n\nCheck that the Supabase Edge Function "claude" is deployed and the ANTHROPIC_API_KEY secret is set.`);
    } finally {
        _claudeAdminBusy = false;
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Process'; }
    }
}

function claudeAdminParseAllStatements(text) {
    const results = [];
    // Tolerate a missing closing ``` fence (happens when the response is truncated)
    const re = /```json\s*([\s\S]*?)(?:```|$)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const block = m[1].trim();
        if (!block) continue;
        try {
            const obj = JSON.parse(block);
            if (obj && Array.isArray(obj.transactions)) results.push(obj);
        } catch (e) {
            const repaired = claudeAdminRepairTruncatedJson(block);
            if (repaired && Array.isArray(repaired.transactions)) {
                repaired._truncated = true; // flag so the UI can warn the admin
                results.push(repaired);
            }
        }
    }
    return results;
}

// Salvage a JSON block that was cut off mid-output: trim back to the last
// complete object and try progressively closing the open brackets.
function claudeAdminRepairTruncatedJson(str) {
    const suffixes = [']}', '}]}', ']}}', '}', ''];
    let cut = str.lastIndexOf('}');
    let attempts = 0;
    while (cut > 0 && attempts < 60) {
        const base = str.slice(0, cut + 1);
        for (const suffix of suffixes) {
            attempts++;
            try {
                const obj = JSON.parse(base + suffix);
                if (obj && typeof obj === 'object') return obj;
            } catch (e) { /* keep trying */ }
        }
        cut = str.lastIndexOf('}', cut - 1);
    }
    return null;
}

function claudeAdminRenderStatements(statements, pdfNames) {
    let html = `<div style="margin-top:14px;display:flex;flex-direction:column;gap:14px;">`;
    statements.forEach((stmt, idx) => {
        const totalAgentCommission = Object.values(stmt.agentTotals || {})
            .reduce((s, a) => s + (a.totalCommission || 0), 0);
        const matched = (stmt.transactions || []).filter(t => t.matchedAgent).length;
        const unmatched = (stmt.transactions || []).length - matched;

        html += `<div style="background:#fff;border:1.5px solid #ddd6fe;border-radius:10px;padding:14px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
                <div>
                    <div style="font-weight:700;color:#6d28d9;font-size:15px;">${stmt.carrier || 'Unknown carrier'} — ${stmt.statementMonth || stmt.statementDate || ''}</div>
                    <div style="font-size:12px;color:#6b7280;">${(stmt.transactions || []).length} transactions · ${matched} matched · ${unmatched} unmatched · Gross: $${(stmt.totalGrossCommission || 0).toFixed(2)}</div>
                    ${stmt._truncated ? '<div style="font-size:12px;color:#b45309;font-weight:700;">⚠️ Response was cut off — this list may be incomplete. Verify against the PDF before saving.</div>' : ''}
                </div>
                <button onclick='claudeAdminApplyStatement(${JSON.stringify(stmt).replace(/'/g, "&#39;")})'
                    style="background:linear-gradient(135deg,#16a34a,#22c55e);color:#fff;border:none;padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
                    💾 Save as Commission Statement
                </button>
            </div>`;

        // Agent breakdown
        const agentTotals = stmt.agentTotals || {};
        const agentRows = Object.entries(agentTotals)
            .sort((a, b) => (b[1].totalCommission || 0) - (a[1].totalCommission || 0));
        if (agentRows.length > 0) {
            html += `<div style="background:#f9fafb;border-radius:8px;padding:10px;margin-bottom:10px;">
                <div style="font-size:12px;font-weight:700;color:#374151;margin-bottom:6px;">Per-agent breakdown</div>
                <table style="width:100%;font-size:13px;border-collapse:collapse;">
                    ${agentRows.map(([agent, t]) => `<tr>
                        <td style="padding:4px 8px;color:#1f2937;font-weight:600;">${agent}</td>
                        <td style="padding:4px 8px;color:#6b7280;text-align:right;">${t.transactionCount || 0} txns</td>
                        <td style="padding:4px 8px;color:#15803d;font-weight:700;text-align:right;">$${(t.totalCommission || 0).toFixed(2)}</td>
                    </tr>`).join('')}
                </table>
            </div>`;
        }

        // Transaction table (collapsed)
        html += `<details style="cursor:pointer;">
            <summary style="font-size:12px;font-weight:700;color:#7c3aed;padding:4px 0;">▶ View all ${(stmt.transactions || []).length} transactions</summary>
            <div style="margin-top:8px;overflow-x:auto;border:1px solid #e5e7eb;border-radius:8px;">
                <table style="width:100%;font-size:12px;border-collapse:collapse;min-width:600px;">
                    <thead style="background:#f9fafb;">
                        <tr>
                            <th style="padding:6px 8px;text-align:left;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Customer</th>
                            <th style="padding:6px 8px;text-align:left;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Policy #</th>
                            <th style="padding:6px 8px;text-align:right;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Premium</th>
                            <th style="padding:6px 8px;text-align:right;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Commission</th>
                            <th style="padding:6px 8px;text-align:left;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Agent</th>
                            <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:700;text-transform:uppercase;font-size:10px;">Match</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${(stmt.transactions || []).map(t => {
                            const colors = { high: '#16a34a', medium: '#ca8a04', low: '#ea580c', none: '#dc2626' };
                            const badge = `<span style="background:${colors[t.matchConfidence] || '#6b7280'};color:#fff;padding:2px 7px;border-radius:10px;font-size:10px;font-weight:700;text-transform:uppercase;">${t.matchConfidence || '?'}</span>`;
                            return `<tr style="border-top:1px solid #f3f4f6;">
                                <td style="padding:6px 8px;color:#1f2937;">${t.customerName || '—'}</td>
                                <td style="padding:6px 8px;color:#374151;font-family:monospace;">${t.policyNumber || '—'}</td>
                                <td style="padding:6px 8px;text-align:right;color:#374151;">$${(t.premium || 0).toFixed(2)}</td>
                                <td style="padding:6px 8px;text-align:right;color:#15803d;font-weight:600;">$${(t.commissionAmount || 0).toFixed(2)}</td>
                                <td style="padding:6px 8px;color:${t.matchedAgent ? '#1d4ed8' : '#9ca3af'};font-weight:${t.matchedAgent ? '600' : '400'};">${t.matchedAgent || '— unmatched —'}</td>
                                <td style="padding:6px 8px;text-align:center;">${badge}</td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </details>`;
        html += `</div>`;
    });
    html += `</div>`;
    return html;
}

async function claudeAdminApplyStatement(stmt) {
    if (!stmt || !Array.isArray(stmt.transactions)) {
        alert('Invalid statement data.');
        return;
    }

    const monthLabel = csUploadTargetMonth || stmt.statementMonth || stmt.statementDate || `Statement ${new Date().toISOString().slice(0, 10)}`;
    const carrier = stmt.carrier || 'Unknown';
    const key = `${monthLabel} — ${carrier} (AI)`;

    // Convert AI transactions to commissionStatements format
    const entries = stmt.transactions.map((t, i) => ({
        idx: i + 1,
        carrier: carrier,
        // The statement viewers/CSV exports read `clientName`/`transaction`
        // (the manual spreadsheet upload's field names) — store both so AI
        // statements render identically to spreadsheet ones.
        clientName: t.customerName || t.clientName || '',
        customerName: t.customerName || '',
        transaction: t.transactionType || t.transaction || '',
        policyNumber: t.policyNumber || '',
        premium: parseFloat(t.premium) || 0,
        commission: parseFloat(t.commissionAmount) || 0,
        agentMatch: t.matchedAgent || null,
        matchConfidence: t.matchConfidence || 'none',
        matchedEntryId: t.matchedEntryId || null,
        notes: t.notes || ''
    }));

    const carrierTotals = {};
    carrierTotals[carrier] = stmt.totalGrossCommission ||
        entries.reduce((s, e) => s + e.commission, 0);

    // Fall back to computing per-agent totals from the transactions when the
    // AI response omits (or truncates away) the agentTotals block.
    let agentTotals = stmt.agentTotals;
    if (!agentTotals || Object.keys(agentTotals).length === 0) {
        agentTotals = {};
        entries.forEach(e => {
            if (!e.agentMatch) return;
            if (!agentTotals[e.agentMatch]) agentTotals[e.agentMatch] = { transactionCount: 0, totalCommission: 0 };
            agentTotals[e.agentMatch].transactionCount++;
            agentTotals[e.agentMatch].totalCommission = parseFloat((agentTotals[e.agentMatch].totalCommission + e.commission).toFixed(2));
        });
    }

    if (typeof commissionStatements === 'undefined' || commissionStatements === null) {
        window.commissionStatements = JSON.parse(localStorage.getItem('commissionStatements')) || {};
    }

    commissionStatements[key] = {
        month: monthLabel,
        sheetName: `AI: ${carrier}`,
        uploadedAt: new Date().toISOString(),
        source: 'claude-ai',
        carrier: carrier,
        entries,
        carrierTotals,
        grossTotal: carrierTotals[carrier],
        entryCount: entries.length,
        agentTotals
    };

    // Upload the original statement PDF(s) into the pertaining month of the
    // Documents section (the "Documents" button in Commission Statements).
    const documents = await claudeAdminUploadStatementDocs(monthLabel);
    if (documents.length) commissionStatements[key].documents = documents;

    localStorage.setItem('commissionStatements', JSON.stringify(commissionStatements));

    // Persist to Supabase and VERIFY the write succeeded (driveSet swallows errors).
    const cloudOk = await claudeAdminSaveStatementsToSupabase();

    const docNote = documents.length
        ? (/^AgentStmt_/.test(documents[0].monthKey || '')
            ? `\n✓ ${documents.length} original PDF${documents.length > 1 ? 's' : ''} kept in ${csUploadTargetAgent}'s ${csUploadTargetMonth} statement files.`
            : `\n✓ ${documents.length} original PDF${documents.length > 1 ? 's' : ''} filed under ${(documents[0].monthKey || '').replace('MonthlyDocs_', '').split('_').reverse().join(' ')} in the Documents section.`)
        : (_claudeAdminLastPdfs.length ? '\n⚠️ Could not upload the original PDF(s) to cloud storage.' : '');

    if (cloudOk) {
        alert(`✓ Saved commission statement: ${key}\n\n✓ Stored in Supabase — it is now visible in the admin "Commission Statements" section and in the AMS "Commissions" section.${docNote}`);
    } else {
        alert(`⚠️ Saved commission statement locally: ${key}\n\nBut the Supabase cloud save FAILED — check your internet connection. The statement will retry syncing automatically, or click "Save as Commission Statement" again.${docNote}`);
    }
    if (typeof loadCommissionStatementsList === 'function') loadCommissionStatementsList();
    // The processor lives in the Documents section — refresh the month grid
    // so the pertaining month's file-count badge updates immediately.
    if (typeof mdocRenderMonthGrid === 'function' && _mdocYear) mdocRenderMonthGrid();
}

// Resolve a statement's month label ("June 2026", or a YYYY-MM-DD date) to
// the Monthly Documents key (MonthlyDocs_<year>_<Month>). Falls back to the
// current month so the file always lands somewhere findable.
function _mdocKeyForMonthLabel(label) {
    const m = String(label || '').trim().match(/^([A-Za-z]+)\s+(\d{4})/);
    if (m) {
        const month = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
        if (MDOC_MONTHS.includes(month)) return `MonthlyDocs_${m[2]}_${month}`;
    }
    const d = new Date(String(label || '') + 'T12:00:00');
    if (!isNaN(d)) return `MonthlyDocs_${d.getFullYear()}_${MDOC_MONTHS[d.getMonth()]}`;
    const now = new Date();
    return `MonthlyDocs_${now.getFullYear()}_${MDOC_MONTHS[now.getMonth()]}`;
}

// Upload the last processed batch's PDFs into the pertaining month of the
// Documents section (client-files bucket + `documents` table rows), and
// return their metadata for the statement record.
async function claudeAdminUploadStatementDocs(monthLabel) {
    const docs = [];
    // From an agent's month tile the originals stay in that agent's month
    // folder; otherwise they go to Documents as before.
    let mdocKey = _mdocKeyForMonthLabel(monthLabel);
    if (csUploadTargetMonth && csUploadTargetAgent) {
        const [mn, yr] = csUploadTargetMonth.split(' ');
        mdocKey = 'AgentStmt_' + csUploadTargetAgent + '_' + yr + '_' + mn;
    }
    for (const pdf of _claudeAdminLastPdfs) {
        try {
            const safeName = String(pdf.name).replace(/[^\w.\- ()]/g, '_');
            const path = `${mdocKey}/${Date.now()}_${safeName}`;
            const bin = Uint8Array.from(atob(pdf.base64), c => c.charCodeAt(0));
            const res = await fetch(_binderStorageUrl(path), {
                method: 'POST',
                headers: {
                    'apikey': SUPABASE_ANON_KEY,
                    'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
                    'Content-Type': 'application/pdf',
                    'x-upsert': 'true'
                },
                body: bin
            });
            if (!res.ok) { console.warn(`Statement PDF upload failed for ${pdf.name}: HTTP ${res.status}`); continue; }
            // Register in the documents table so it shows inside the
            // Documents button under that month (with a count badge).
            await fetch(`${SUPABASE_URL}/rest/v1/documents`, {
                method: 'POST',
                headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'return=minimal' }),
                body: JSON.stringify([{
                    client_key: mdocKey,
                    file_name: pdf.name,
                    category: 'Commission Statement',
                    storage_path: path,
                    size_bytes: bin.length,
                    mime_type: 'application/pdf',
                    uploaded_by: (currentUser || 'Admin') + ' (AI Commission Processor)'
                }])
            });
            docs.push({ name: pdf.name, path, size: bin.length, uploadedAt: new Date().toISOString(), monthKey: mdocKey });
        } catch (e) {
            console.warn(`Statement PDF upload failed for ${pdf.name}:`, e);
        }
    }
    return docs;
}

// (Original statement PDFs are filed in the Monthly Documents section —
//  see showMonthlyDocuments() — under the statement's pertaining month.)

// Direct, verified write of the full commissionStatements object to Supabase.
async function claudeAdminSaveStatementsToSupabase() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
            method: 'POST',
            headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates' }),
            body: JSON.stringify([{ key: 'commissionStatements', value: commissionStatements, updated_at: new Date().toISOString() }])
        });
        return res.ok;
    } catch (e) {
        console.warn('Supabase commissionStatements save failed:', e);
        return false;
    }
}

// ============================================================
// DRIVERS & VEHICLES — dynamic mini-sections in Daily Sales Entry
// ============================================================

let _driverRowCounter = 0;
let _vehicleRowCounter = 0;

// Any "Home Owners" / homeowner / dwelling LOB is a property policy — the entry
// form captures an insured property address instead of drivers & vehicles.
function isHomeownerLOB(lob) {
    return /home\s*owner|homeowner|dwelling/i.test(lob || '');
}

// Toggle the (personal-lines) entry form between an auto-style policy
// (drivers + vehicles) and a homeowner policy (insured property address),
// based on the selected Line of Business.
function onBinderLobChange() {
    const lob     = document.getElementById('lineOfBusiness')?.value || '';
    const isHome  = isHomeownerLOB(lob);
    const propSec = document.getElementById('propertySection');
    const drvSec  = document.getElementById('driversSection');
    const vehSec  = document.getElementById('vehiclesSection');
    if (propSec) propSec.style.display = isHome ? ''     : 'none';
    if (drvSec)  drvSec.style.display  = isHome ? 'none' : '';
    if (vehSec)  vehSec.style.display  = isHome ? 'none' : '';
    // Switching to a homeowner LOB clears any driver/vehicle rows already added.
    if (isHome && typeof resetDriversVehicles === 'function') resetDriversVehicles('');
}

function addDriverRow(prefill, suffix = '') {
    const container = document.getElementById('driversContainer' + suffix);
    if (!container) return;
    _driverRowCounter++;
    const rid = `drv_${_driverRowCounter}`;
    const div = document.createElement('div');
    div.className = 'driver-row';
    div.dataset.rid = rid;
    div.style.cssText = 'background:#fff;border:1px solid #99f6e4;border-radius:8px;padding:10px 12px;margin-bottom:8px;display:grid;grid-template-columns:1fr 1fr 1fr 1fr auto;gap:8px;align-items:end;';
    div.innerHTML = `
        <div>
            <label style="font-size:11px;font-weight:700;color:#115e59;display:block;margin-bottom:3px;text-transform:uppercase;">First Name</label>
            <input type="text" class="drv-firstName" placeholder="John" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#115e59;display:block;margin-bottom:3px;text-transform:uppercase;">Last Name</label>
            <input type="text" class="drv-lastName" placeholder="Doe" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#115e59;display:block;margin-bottom:3px;text-transform:uppercase;">Date of Birth</label>
            <input type="date" class="drv-dob" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#115e59;display:block;margin-bottom:3px;text-transform:uppercase;">DL #</label>
            <input type="text" class="drv-dl" placeholder="License #" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <button type="button" onclick="this.closest('.driver-row').remove(); updateDriversEmptyState('${suffix}');" title="Remove driver"
            style="background:#fee2e2;color:#dc2626;border:1px solid #fca5a5;border-radius:6px;padding:7px 10px;cursor:pointer;font-weight:700;font-size:14px;height:32px;">✕</button>
    `;
    container.appendChild(div);
    if (prefill) {
        if (prefill.firstName) div.querySelector('.drv-firstName').value = prefill.firstName;
        if (prefill.lastName)  div.querySelector('.drv-lastName').value  = prefill.lastName;
        if (prefill.dob)       div.querySelector('.drv-dob').value       = prefill.dob;
        if (prefill.dl)        div.querySelector('.drv-dl').value        = prefill.dl;
    }
    updateDriversEmptyState(suffix);
    div.querySelector('.drv-firstName')?.focus();
}

function addVehicleRow(prefill, suffix = '') {
    const container = document.getElementById('vehiclesContainer' + suffix);
    if (!container) return;
    _vehicleRowCounter++;
    const rid = `veh_${_vehicleRowCounter}`;
    const div = document.createElement('div');
    div.className = 'vehicle-row';
    div.dataset.rid = rid;
    div.style.cssText = 'background:#fff;border:1px solid #fed7aa;border-radius:8px;padding:10px 12px;margin-bottom:8px;display:grid;grid-template-columns:80px 1fr 1fr 1.6fr auto;gap:8px;align-items:end;';
    div.innerHTML = `
        <div>
            <label style="font-size:11px;font-weight:700;color:#9a3412;display:block;margin-bottom:3px;text-transform:uppercase;">Year</label>
            <input type="number" class="veh-year" min="1900" max="2099" placeholder="2024" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#9a3412;display:block;margin-bottom:3px;text-transform:uppercase;">Make</label>
            <input type="text" class="veh-make" placeholder="Toyota" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#9a3412;display:block;margin-bottom:3px;text-transform:uppercase;">Model</label>
            <input type="text" class="veh-model" placeholder="Camry" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;box-sizing:border-box;">
        </div>
        <div>
            <label style="font-size:11px;font-weight:700;color:#9a3412;display:block;margin-bottom:3px;text-transform:uppercase;">VIN</label>
            <input type="text" class="veh-vin" placeholder="17-character VIN" maxlength="17" style="width:100%;padding:7px 9px;border:1px solid #d1d5db;border-radius:6px;font-size:13px;font-family:monospace;text-transform:uppercase;box-sizing:border-box;">
        </div>
        <button type="button" onclick="this.closest('.vehicle-row').remove(); updateVehiclesEmptyState('${suffix}');" title="Remove vehicle"
            style="background:#fee2e2;color:#dc2626;border:1px solid #fca5a5;border-radius:6px;padding:7px 10px;cursor:pointer;font-weight:700;font-size:14px;height:32px;">✕</button>
    `;
    container.appendChild(div);
    if (prefill) {
        if (prefill.year)  div.querySelector('.veh-year').value  = prefill.year;
        if (prefill.make)  div.querySelector('.veh-make').value  = prefill.make;
        if (prefill.model) div.querySelector('.veh-model').value = prefill.model;
        if (prefill.vin)   div.querySelector('.veh-vin').value   = prefill.vin;
    }
    updateVehiclesEmptyState(suffix);
    div.querySelector('.veh-year')?.focus();
}

function collectDriverRows(suffix = '') {
    const rows = document.querySelectorAll('#driversContainer' + suffix + ' .driver-row');
    const drivers = [];
    rows.forEach(r => {
        const driver = {
            firstName: r.querySelector('.drv-firstName')?.value.trim() || '',
            lastName:  r.querySelector('.drv-lastName')?.value.trim()  || '',
            dob:       r.querySelector('.drv-dob')?.value              || '',
            dl:        r.querySelector('.drv-dl')?.value.trim()        || ''
        };
        if (driver.firstName || driver.lastName || driver.dob || driver.dl) {
            drivers.push(driver);
        }
    });
    return drivers;
}

function collectVehicleRows(suffix = '') {
    const rows = document.querySelectorAll('#vehiclesContainer' + suffix + ' .vehicle-row');
    const vehicles = [];
    rows.forEach(r => {
        const vehicle = {
            year:  r.querySelector('.veh-year')?.value.trim()           || '',
            make:  r.querySelector('.veh-make')?.value.trim()           || '',
            model: r.querySelector('.veh-model')?.value.trim()          || '',
            vin:   r.querySelector('.veh-vin')?.value.trim().toUpperCase() || ''
        };
        if (vehicle.year || vehicle.make || vehicle.model || vehicle.vin) {
            vehicles.push(vehicle);
        }
    });
    return vehicles;
}

function resetDriversVehicles(suffix = '') {
    const dc = document.getElementById('driversContainer' + suffix);
    const vc = document.getElementById('vehiclesContainer' + suffix);
    if (dc) dc.innerHTML = '';
    if (vc) vc.innerHTML = '';
    _driverRowCounter = 0;
    _vehicleRowCounter = 0;
    // Both sections start empty — they're optional, agent adds rows only if needed
    updateDriversEmptyState(suffix);
    updateVehiclesEmptyState(suffix);
}

function updateDriversEmptyState(suffix = '') {
    const dc = document.getElementById('driversContainer' + suffix);
    const ds = document.getElementById('driversEmptyState' + suffix);
    if (!dc || !ds) return;
    ds.style.display = dc.children.length === 0 ? 'block' : 'none';
}

function updateVehiclesEmptyState(suffix = '') {
    const vc = document.getElementById('vehiclesContainer' + suffix);
    const vs = document.getElementById('vehiclesEmptyState' + suffix);
    if (!vc || !vs) return;
    vs.style.display = vc.children.length === 0 ? 'block' : 'none';
}

// ============================================================
// BINDERBOOK → AMS SYNC
// Whenever a Daily Sales Entry is saved, mirror the customer's
// contact info (drivers, vehicles, agent, location, source) into
// the AMS client record so AMS instantly sees them.
// ============================================================

function amsClientKeyFromName(name) {
    return (name || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

// Open the AMS. It is a separate deployment, so the browser does NOT copy
// this tab's sign-in into it the way it does for a same-origin tab — the
// opened window asks for the session back over postMessage instead (see
// the bridge in uib-auth.js), which is why the reference is kept rather
// than discarded.
function binderOpenAms(path) {
    const base = String((window.UIB_CONFIG || {}).AMS_URL || '/ams').replace(/\/+$/, '');
    const w = window.open(base + (path || ''), '_blank');
    if (w) { try { w.focus(); } catch (e) {} }
    return w;
}

// A customer's own profile in the AMS. The AMS keys clients by the
// upper-cased, space-collapsed name (its amsClientKey is this same
// transform), so the link needs no stored id to find the right record.
function amsClientUrl(name) {
    const base = String((window.UIB_CONFIG || {}).AMS_URL || '/ams').replace(/\/+$/, '');
    return base + '?client=' + encodeURIComponent(amsClientKeyFromName(name));
}

// The customer cell on the Your Submissions table — the one place a name
// is a link. Everywhere else a name is still plain text on purpose: this
// table is the agent's own book, where opening the client is the next
// thing they want.
function amsCustomerCell(name) {
    if (!name) return '—';
    // Opened with window.open, not by letting the anchor do it: browsers
    // now imply rel=noopener for target=_blank, and without an opener the
    // AMS has nobody to ask for the sign-in and lands the agent on a login
    // screen. The href stays real so the row is still a proper link.
    const url = amsClientUrl(name);
    return `<a href="${_esc(url)}" onclick="event.preventDefault();binderOpenAms(this.dataset.q)"` +
           ` data-q="${_esc(url.slice(url.indexOf('?')))}"` +
           ` title="Open ${_esc(name)} in the AMS"` +
           ` style="color:#1d4ed8;font-weight:600;text-decoration:none;border-bottom:1px solid rgba(29,78,216,.3);">` +
           `${_esc(name)}</a>`;
}

function splitCustomerName(fullName) {
    const parts = (fullName || '').trim().split(/\s+/);
    if (parts.length === 0) return { firstName: '', lastName: '' };
    if (parts.length === 1) return { firstName: parts[0], lastName: '' };
    return {
        firstName: parts[0],
        lastName:  parts.slice(1).join(' ')
    };
}

function syncEntryToAMS(entry) {
    if (!entry || !entry.customerName) return;
    try {
        const key = amsClientKeyFromName(entry.customerName);
        if (!key) return;

        const contacts = JSON.parse(localStorage.getItem('amsClientData')) || {};
        const existing = contacts[key] || {};
        const now = new Date().toISOString();

        // Best-effort name split (only if AMS doesn't already have them)
        const split = splitCustomerName(entry.customerName);

        // Pull info from the first driver if provided (often the primary)
        const primaryDriver = (entry.drivers && entry.drivers.length > 0) ? entry.drivers[0] : null;

        const updated = {
            // Preserve any field already set in AMS — only fill blanks
            firstName:      existing.firstName      || (primaryDriver?.firstName) || split.firstName,
            lastName:       existing.lastName       || (primaryDriver?.lastName)  || split.lastName,
            dob:            existing.dob            || (primaryDriver?.dob)       || '',
            dlNum:          existing.dlNum          || (primaryDriver?.dl)        || '',
            phone1:         existing.phone1         || entry.customerPhone || '',
            phone2:         existing.phone2         || '',
            email:          existing.email          || entry.customerEmail || '',
            // For homeowner policies, the insured property address flows into the
            // client's address on file (only filling blanks — never overwriting).
            address:        existing.address        || entry.propertyAddress || '',
            city:           existing.city           || entry.propertyCity    || '',
            state:          existing.state          || entry.propertyState   || '',
            zip:            existing.zip            || entry.propertyZip      || '',
            gender:         existing.gender         || '',
            marital:        existing.marital        || '',
            ssn4:           existing.ssn4           || '',
            dlState:        existing.dlState        || '',
            dlExp:          existing.dlExp          || '',
            language:       existing.language       || '',
            prefContact:    existing.prefContact    || '',
            csrName:        existing.csrName        || '',
            clientStatus:   existing.clientStatus   || 'Active',

            // These get updated from the latest entry
            assignedAgent:   entry.agent       || existing.assignedAgent   || '',
            dealerLocation:  entry.location    || existing.dealerLocation  || '',
            referral:        entry.referredBy  || existing.referral        || '',
            referralSource:  entry.source      || existing.referralSource  || '',
            clientSince:     existing.clientSince || (entry.entryDate || '').slice(0, 10) || '',

            // Drivers and vehicles arrays — merge/dedupe by name + vin
            drivers:  mergeDrivers(existing.drivers  || [], entry.drivers  || []),
            vehicles: mergeVehicles(existing.vehicles || [], entry.vehicles || []),

            // Preserve notes/uploads/etc if present
            notes:    existing.notes    || [],

            updatedAt: now,
            createdAt: existing.createdAt || now,
            createdBy: existing.createdBy || (entry.agent || '')
        };

        contacts[key] = updated;
        localStorage.setItem('amsClientData', JSON.stringify(contacts));

        // Sync to Drive in the background
        if (typeof driveSet === 'function') {
            driveSet('amsClientData', contacts);
        }
    } catch (e) {
        console.warn('AMS sync failed for entry', entry?.customerName, e);
    }
}

function mergeDrivers(existing, incoming) {
    const dedup = new Map();
    [...existing, ...incoming].forEach(d => {
        if (!d || (!d.firstName && !d.lastName && !d.dl)) return;
        const k = `${(d.firstName || '').toLowerCase().trim()}|${(d.lastName || '').toLowerCase().trim()}|${(d.dl || '').trim()}`;
        if (!k.replace(/\|/g, '')) return; // all-empty
        dedup.set(k, d);
    });
    return Array.from(dedup.values());
}

function mergeVehicles(existing, incoming) {
    const dedup = new Map();
    [...existing, ...incoming].forEach(v => {
        if (!v || (!v.year && !v.make && !v.model && !v.vin)) return;
        const k = (v.vin || '').toUpperCase().trim() ||
                  `${v.year}|${(v.make || '').toLowerCase().trim()}|${(v.model || '').toLowerCase().trim()}`;
        if (!k) return;
        dedup.set(k, v);
    });
    return Array.from(dedup.values());
}

// Make amsClientData a synced key (Drive pull + push)
(function ensureAmsClientDataSynced() {
    if (typeof SYNC_KEYS !== 'undefined' && !SYNC_KEYS.includes('amsClientData')) {
        SYNC_KEYS.push('amsClientData');
    }
})();

// ============================================================
// FIX CASE — normalize all name fields to title case
// ============================================================
function fixAllEntriesCase() {
    const fields = ['customerName', 'contactName', 'company', 'mga', 'referredBy'];
    let data = JSON.parse(localStorage.getItem('binderData')) || [];
    data = data.map(entry => {
        const updated = { ...entry, updatedAt: Date.now() };
        fields.forEach(f => { if (updated[f]) updated[f] = toTitleCase(updated[f]); });
        return updated;
    });
    localStorage.setItem('binderData', JSON.stringify(data));
    allData = data;
    if (typeof loadAdminData === 'function') loadAdminData();
    if (typeof loadAgentData === 'function') loadAgentData();
    if (typeof apdInit === 'function') apdInit();
    if (typeof triggerGoogleDriveSync === 'function') triggerGoogleDriveSync();
    alert('Done! All ' + data.length + ' entries have been converted to title case.');
}

// ============================================================
// IMPORT LRC Q1 TRANSACTIONS (Lazaro)
// ============================================================
function importLRCQ1Transactions() {
    const entries = [
        {
            customerName: 'Hevi Tile Corp',
            policyType: 'Endorsement',
            lineOfBusiness: "Workers' Comp",
            company: 'American Builders',
            agencyFee: 0,
            agencyCommission: 1694.00,
            basePremium: 12100.00,
            totalPremium: 12100.00,
            paymentMethod: 'EFT',
            policyNumber: 'WCV 0661400 01',
            entryDate: '2026-01-01',
            effDate: '2026-01-01',
            term: ''
        },
        {
            customerName: 'Hevi Tile Corp',
            policyType: 'Endorsement',
            lineOfBusiness: "Workers' Comp",
            company: 'American Builders',
            agencyFee: 0,
            agencyCommission: 1170.00,
            basePremium: 11700.00,
            totalPremium: 11700.00,
            paymentMethod: 'EFT',
            policyNumber: 'WCV 0661400 02',
            entryDate: '2026-01-01',
            effDate: '2026-01-01',
            term: ''
        },
        {
            customerName: 'NEXTRONIC INNOVATIONS CORP',
            policyType: 'Miscellaneous',
            lineOfBusiness: 'WC Exempt',
            company: '',
            agencyFee: 100.00,
            agencyCommission: 0,
            basePremium: 0,
            totalPremium: 0,
            paymentMethod: '',
            policyNumber: '',
            entryDate: '2026-01-01',
            effDate: '2026-01-01',
            term: ''
        },
        {
            customerName: 'Blu Sleep Products LLC',
            policyType: 'Rewrite',
            lineOfBusiness: 'Business PP',
            company: 'Northfield',
            agencyFee: 500.00,
            agencyCommission: 148.50,
            basePremium: 1485.00,
            totalPremium: 1485.00,
            paymentMethod: 'EFT',
            policyNumber: 'WS697698',
            entryDate: '2026-01-29',
            effDate: '2026-01-29',
            term: '12'
        },
        {
            customerName: 'Blu Sleep Products LLC',
            policyType: 'Rewrite',
            lineOfBusiness: 'General Liability',
            company: 'Burlington',
            agencyFee: 500.00,
            agencyCommission: 152.60,
            basePremium: 2526.00,
            totalPremium: 2526.00,
            paymentMethod: 'EFT',
            policyNumber: '630B015991',
            entryDate: '2026-01-29',
            effDate: '2026-01-29',
            term: '12'
        },
        {
            customerName: 'J.R.B Concrete Cutting & Core Drilling LLC',
            policyType: 'Rewrite',
            lineOfBusiness: 'General Liability',
            company: 'Security National Ins Co',
            agencyFee: 300.00,
            agencyCommission: 570.00,
            basePremium: 5700.00,
            totalPremium: 5700.00,
            paymentMethod: 'EFT',
            policyNumber: 'SES1833362300',
            entryDate: '2026-01-27',
            effDate: '2026-01-27',
            term: '12'
        }
    ];

    const stored = JSON.parse(localStorage.getItem('binderData')) || [];
    let added = 0, skipped = 0;

    entries.forEach(e => {
        const isDupe = stored.some(d =>
            d.agent === 'Lazaro' &&
            d.customerName === e.customerName &&
            d.policyNumber === e.policyNumber &&
            d.company === e.company &&
            d.entryDate === e.entryDate
        );
        if (isDupe) { skipped++; return; }

        const commBase = e.agencyFee + e.agencyCommission;
        stored.push({
            id: Date.now() + added,
            agent: 'Lazaro',
            customerName: e.customerName,
            contactName: '',
            source: '',
            referredBy: '',
            policyType: e.policyType,
            lineOfBusiness: e.lineOfBusiness,
            company: e.company,
            mga: '',
            down: 0,
            agencyFee: e.agencyFee,
            basePremium: e.basePremium,
            agencyCommission: e.agencyCommission,
            totalPremium: e.totalPremium,
            paymentType: 'Gross Paid',
            paymentMethod: e.paymentMethod,
            paymentMethod2: '',
            policyNumber: e.policyNumber,
            binderNumber: '',
            entryDate: e.entryDate,
            entryDateDisplay: e.entryDate,
            effDate: e.effDate,
            term: e.term,
            location: 'Hialeah Office',
            drivers: [],
            vehicles: [],
            secondAgent: '',
            agentCommissionShare: parseFloat((commBase * 0.5).toFixed(2)),
            secondAgentCommission: 0,
            timestamp: new Date().toISOString()
        });
        added++;
    });

    localStorage.setItem('binderData', JSON.stringify(stored));
    if (typeof allData !== 'undefined') allData = stored;
    if (typeof loadAdminData === 'function') loadAdminData();
    if (typeof apdInit === 'function') apdInit();
    if (typeof triggerGoogleDriveSync === 'function') triggerGoogleDriveSync();

    alert('Import complete! Added ' + added + ' entries for Lazaro. Skipped ' + skipped + ' duplicates.');
}

// ============================================================
// ENTRY VAULT — every entry backed up to the cloud on its own
// ------------------------------------------------------------
// Each new or edited Binder Book entry is also written to the cloud as its
// own small row (app_store key "entryVault:<id>"), straight away and apart
// from the big binderData sync — so a save survives an outdated page, a
// failed or blocked book sync, or a device that is never opened again.
// Rows that cannot be sent wait in a device outbox ("uibEntryOutbox"),
// retried every minute, with a red banner until the cloud confirms them.
// Whenever the app opens, entries found in the vault but missing from the
// book (and never deleted) are put back automatically.
// ============================================================
const VAULT_PREFIX = 'entryVault:';
const VAULT_DAYS = 30;                       // well inside the 90-day tombstone window
let _vaultBusy = false, _vaultLastReconcile = 0;

function _vaultOutbox() { try { return JSON.parse(localStorage.getItem('uibEntryOutbox')) || {}; } catch (e) { return {}; } }
function _vaultSetOutbox(o) { try { _origSetItem('uibEntryOutbox', JSON.stringify(o)); } catch (e) {} }
function _vaultDone() { try { return new Set(JSON.parse(localStorage.getItem('uibVaulted')) || []); } catch (e) { return new Set(); } }
function _vaultSetDone(set) { try { _origSetItem('uibVaulted', JSON.stringify([...set].slice(-3000))); } catch (e) {} }
function _vaultRecent(e) {
    const cut = new Date(Date.now() - VAULT_DAYS * 864e5).toISOString().slice(0, 10);
    return e && e.id != null && String(e.entryDate || '').slice(0, 10) >= cut;
}

// Queue an entry (new or edited) for the vault and try to send it now.
function vaultEntry(entry) {
    if (!entry || entry.id == null) return;
    const o = _vaultOutbox();
    o[String(entry.id)] = { entry: entry, queuedAt: new Date().toISOString() };
    _vaultSetOutbox(o);
    _vaultShowBanner();
    return vaultFlush();
}

async function vaultFlush() {
    const o = _vaultOutbox();
    const ids = Object.keys(o);
    if (!ids.length) { _vaultShowBanner(); return true; }
    let allOk = true;
    for (let i = 0; i < ids.length; i += 40) {
        const chunk = ids.slice(i, i + 40);
        const rows = chunk.map(id => ({
            key: VAULT_PREFIX + id,
            value: { entry: o[id].entry, agent: o[id].entry.agent || '', savedBy: currentUser || '', savedAt: o[id].queuedAt },
            updated_at: new Date().toISOString()
        }));
        try {
            // Direct write: not gated by the outdated-build lock or the book sync.
            const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
                method: 'POST',
                headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates,return=minimal' }),
                body: JSON.stringify(rows)
            });
            if (!res.ok) { allOk = false; continue; }
            const cur = _vaultOutbox(), done = _vaultDone();
            chunk.forEach(id => { if (cur[id] && cur[id].queuedAt === o[id].queuedAt) delete cur[id]; done.add(id); });
            _vaultSetOutbox(cur); _vaultSetDone(done);
        } catch (e) { allOk = false; }
    }
    _vaultShowBanner();
    return allOk;
}

// Any recent entry in this device's book that was never vaulted (made by
// a path that does not call vaultEntry, or before this existed) is queued.
function _vaultScan() {
    if (!Array.isArray(allData) || !allData.length) return;
    const done = _vaultDone(), o = _vaultOutbox();
    let added = 0;
    allData.forEach(e => {
        if (!_vaultRecent(e) || done.has(String(e.id)) || o[String(e.id)]) return;
        o[String(e.id)] = { entry: e, queuedAt: new Date().toISOString() }; added++;
    });
    if (added) _vaultSetOutbox(o);
}

// Put back vaulted entries the book is missing (never ones that were deleted).
async function vaultReconcile() {
    const since = new Date(Date.now() - VAULT_DAYS * 864e5).toISOString();
    const have = new Set((allData || []).map(e => String(e.id)));
    const dead = new Set(_binderTombstones().map(t => String(t.id)));
    // Keys first (a few bytes each); download only the entries the book lacks.
    let missing = [];
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=key&key=like.${encodeURIComponent(VAULT_PREFIX)}*&updated_at=gte.${encodeURIComponent(since)}`, { headers: _SB_HEADERS });
        if (!res.ok) return 0;
        missing = (await res.json()).map(r => String(r.key).slice(VAULT_PREFIX.length)).filter(id => !have.has(id) && !dead.has(id));
    } catch (e) { return 0; }
    if (!missing.length) return 0;
    const rows = [];
    for (let i = 0; i < missing.length; i += 40) {
        const keys = missing.slice(i, i + 40).map(id => '"' + (VAULT_PREFIX + id).replace(/"/g, '') + '"').join(',');
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=key,value&key=in.(${encodeURIComponent(keys)})`, { headers: _SB_HEADERS });
            if (res.ok) rows.push(...await res.json());
        } catch (e) {}
    }
    const back = rows.map(r => r.value && r.value.entry).filter(e => e && e.id != null && !have.has(String(e.id)) && !dead.has(String(e.id)));
    if (!back.length) return 0;
    back.forEach(e => allData.push(e));
    localStorage.setItem('binderData', JSON.stringify(allData));   // wrapped setItem merges into the cloud book
    const done = _vaultDone(); back.forEach(e => done.add(String(e.id))); _vaultSetDone(done);
    console.warn('Entry vault: restored ' + back.length + ' entr' + (back.length === 1 ? 'y' : 'ies') + ' missing from the book', back.map(e => e.id));
    if (window.UIBAudit) UIBAudit.log('entry_vault_restored', String(back.length), { ids: back.map(e => e.id) });
    try { if (typeof applyFilters === 'function') applyFilters(); if (typeof loadAdminDashboard === 'function' && isAgentAdmin()) loadAdminDashboard(); } catch (e) {}
    return back.length;
}

async function _vaultTick() {
    if (_vaultBusy || !currentUser) return;
    _vaultBusy = true;
    try {
        _vaultScan();
        await vaultFlush();
        if (Date.now() - _vaultLastReconcile > 10 * 60 * 1000) { _vaultLastReconcile = Date.now(); await vaultReconcile(); }
    } finally { _vaultBusy = false; }
}

function _vaultShowBanner() {
    const n = Object.keys(_vaultOutbox()).length;
    let el = document.getElementById('uibVaultBanner');
    if (!n) { if (el) el.remove(); return; }
    if (!el) {
        el = document.createElement('div');
        el.id = 'uibVaultBanner';
        el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#b91c1c;color:#fff;padding:10px 16px;text-align:center;font:600 13.5px system-ui,Arial,sans-serif;box-shadow:0 -2px 10px rgba(0,0,0,.25);';
        (document.body || document.documentElement).appendChild(el);
    }
    el.innerHTML = `⚠️ ${n} entr${n === 1 ? 'y is' : 'ies are'} saved on this device only and not yet backed up to the cloud. Keep this page open — retrying every minute. ` +
        `<button onclick="vaultFlush()" style="margin-left:8px;background:#fff;color:#b91c1c;border:none;border-radius:6px;padding:3px 10px;font-weight:800;cursor:pointer;">Retry now</button>`;
}

if (typeof window !== 'undefined') {
    window.addEventListener('load', () => {
        setTimeout(_vaultTick, 8000);
        setInterval(_vaultTick, 60 * 1000);
        _vaultShowBanner();
    });
    window.addEventListener('online', () => { vaultFlush(); });
}


// ============================================================
// AUTOMATIC CLOUD BACKUPS  — rolling snapshots in app_store
// ------------------------------------------------------------
// The live sync keeps only the CURRENT copy of the data, so an
// overwrite used to be unrecoverable. Once per day the first
// dashboard to open writes a full snapshot into a rotating slot:
//   backupSnapshot_Sun … backupSnapshot_Sat  (last 7 days)
//   backupSnapshot_M01 … backupSnapshot_M12  (one per month, last 12)
// Admin → "Cloud Backups" lists the slots and can restore one.
// A restore MERGES the snapshot into today's data (union by entry
// id, tombstones respected) — it only adds back what's missing,
// never duplicates and never resurrects intentional deletions.
// ============================================================
// Restore only ever merges binderData back (see restoreCloudBackup); the other
// keys ride along so a snapshot is a complete picture — including the signed
// dealer verification logs, which were not being backed up at all before.
const BACKUP_SNAPSHOT_KEYS = ['binderData', 'binderDeletedIds', 'commissionData', 'carrierMasterData', 'prospectData',
                              'verificationLogs', 'verificationLogsDeleted', 'commissionStatements', 'agentMasterData'];
const BACKUP_SLOTS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => 'backupSnapshot_' + d)
    .concat(Array.from({length:12}, (_, i) => 'backupSnapshot_M' + String(i + 1).padStart(2, '0')));

// Plain write — deliberately NOT driveSet: snapshots are point-in-time
// copies that must never be merged with the cloud or flagged dirty.
// Snapshots go to Supabase only (the unauthenticated Apps Script mirror was
// retired); enable daily backups in the Supabase dashboard for the off-site copy.
async function _backupPost(key, value) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store`, {
        method: 'POST',
        headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates' }),
        body: JSON.stringify([{ key, value, updated_at: new Date().toISOString() }])
    });
    if (!res.ok) throw new Error('Supabase HTTP ' + res.status);
}

// Freshness probe: fetch ONLY the snapshot's date field, not the multi-MB
// snapshot itself. Checking "did a device already back up today?" used to
// download the entire blob (twice — daily + monthly slot) on every page
// load; this asks Postgres to extract the one JSON field server-side.
// Throws on network/HTTP failure so the caller can tell "no snapshot yet"
// (null) apart from "cloud unreachable".
async function _snapshotDate(slot) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=date:value->>date&key=eq.${encodeURIComponent(slot)}`, { headers: _SB_HEADERS });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rows = await res.json();
    return rows.length ? (rows[0].date || null) : null;
}

let _backupRanThisLoad = false;
// The snapshot is a multi-MB upload, so it waits until the page has settled,
// and phones leave it to desktops unless no device has backed up in 2 days.
function runDailyCloudBackup() {
    if (_backupRanThisLoad) return;
    _backupRanThisLoad = true;
    setTimeout(_runDailyCloudBackup, 20000);
}
function _isPhone() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
        (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent || ''));
}
async function _runDailyCloudBackup() {
    try {
        const today = getEasternDateString();                       // YYYY-MM-DD (ET)
        const noon  = new Date(today + 'T12:00:00');
        const slot  = 'backupSnapshot_' + noon.toLocaleDateString('en-US', { weekday: 'short' });
        const monthSlot = 'backupSnapshot_M' + String(noon.getMonth() + 1).padStart(2, '0');

        const dailyDate   = await _snapshotDate(slot);
        const monthlyDate = await _snapshotDate(monthSlot);
        const needDaily   = dailyDate !== today;
        const needMonthly = !monthlyDate || String(monthlyDate).slice(0, 7) !== today.slice(0, 7);
        if (!needDaily && !needMonthly) return;   // both current — two tiny probes, zero blobs
        if (_isPhone() && !needMonthly) {
            // Skip if yesterday's snapshot exists: a desktop will take today's.
            const y = new Date(noon.getTime() - 86400000);
            const ySlot = 'backupSnapshot_' + y.toLocaleDateString('en-US', { weekday: 'short' });
            const yIso = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
            if (await _snapshotDate(ySlot) === yIso) return;
        }

        let entries = [];
        try { entries = JSON.parse(localStorage.getItem('binderData')) || []; } catch (e) {}
        if (!entries.length) return;                                // never snapshot an empty book
        const snap = { date: today, savedAt: new Date().toISOString(), entryCount: entries.length, data: {} };
        BACKUP_SNAPSHOT_KEYS.forEach(k => {
            try { const v = localStorage.getItem(k); if (v !== null) snap.data[k] = JSON.parse(v); } catch (e) {}
        });
        if (needDaily) {
            await _backupPost(slot, snap);
            console.log('☁️ Daily cloud backup saved →', slot, '(' + snap.entryCount + ' entries)');
        }
        if (needMonthly) {
            await _backupPost(monthSlot, snap);
        }
    } catch (e) { console.warn('Cloud backup failed (will retry next load):', e); _backupRanThisLoad = false; }
}

// ── Admin UI ─────────────────────────────────────────────────
function showCloudBackups() {
    let m = document.getElementById('cloudBackupsModal');
    if (!m) {
        m = document.createElement('div');
        m.id = 'cloudBackupsModal';
        m.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:100001;display:flex;align-items:center;justify-content:center;padding:20px;';
        m.innerHTML =
            '<div style="background:#fff;border-radius:16px;max-width:560px;width:100%;max-height:82vh;display:flex;flex-direction:column;overflow:hidden;font-family:inherit;">' +
              '<div style="background:linear-gradient(135deg,#0d1f3c,#1d4ed8);color:#fff;padding:16px 20px;display:flex;justify-content:space-between;align-items:center;">' +
                '<div><div style="font-weight:700;font-size:16px;">🗄️ Cloud Backups</div>' +
                '<div style="font-size:11.5px;opacity:.8;margin-top:2px;">Automatic snapshots — last 7 days + one per month. Restoring merges missing entries back in; it never deletes or duplicates.</div></div>' +
                '<button onclick="document.getElementById(\'cloudBackupsModal\').remove()" style="background:none;border:none;color:#fff;font-size:22px;cursor:pointer;line-height:1;">&times;</button>' +
              '</div>' +
              '<div id="cloudBackupsList" style="padding:14px 20px;overflow-y:auto;font-size:13.5px;color:#0f172a;">Loading snapshots…</div>' +
            '</div>';
        m.addEventListener('click', e => { if (e.target === m) m.remove(); });
        document.body.appendChild(m);
    }
    _renderCloudBackupsList();
}

async function _renderCloudBackupsList() {
    const list = document.getElementById('cloudBackupsList');
    if (!list) return;
    list.textContent = 'Loading snapshots…';
    // One metadata query lists every slot's date and entry count — the
    // snapshots themselves (multi-MB each) are only downloaded when the
    // admin actually clicks Restore.
    let rows = [];
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/app_store?select=key,date:value->>date,entryCount:value->>entryCount&key=like.backupSnapshot*`, { headers: _SB_HEADERS });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const meta = await res.json();
        rows = meta.filter(r => r && r.date && BACKUP_SLOTS.includes(r.key))
                   .map(r => ({ slot: r.key, snap: { date: r.date, entryCount: Number(r.entryCount) || 0 } }));
    } catch (e) {
        if (document.getElementById('cloudBackupsList')) {
            list.innerHTML = 'Couldn\'t reach the cloud to list snapshots — check your connection and reopen this window.';
        }
        return;
    }
    if (!document.getElementById('cloudBackupsList')) return; // modal closed meanwhile
    if (!rows.length) {
        list.innerHTML = 'No snapshots yet. The first one is saved automatically the next time the dashboard is opened — check back tomorrow.';
        return;
    }
    rows.sort((a, b) => (b.snap.date || '').localeCompare(a.snap.date || ''));
    list.innerHTML = rows.map(r =>
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #e2e8f0;">' +
          '<div><strong>' + r.snap.date + '</strong>' +
          '<span style="color:#64748b;"> · ' + (r.snap.entryCount || 0) + ' entries · ' +
          (r.slot.indexOf('_M') > -1 ? 'monthly' : 'daily') + ' slot</span></div>' +
          '<button class="btn-primary btn-sm" onclick="restoreCloudBackup(\'' + r.slot + '\')">Restore</button>' +
        '</div>').join('');
}

async function restoreCloudBackup(slot) {
    const snap = await driveGet(slot);
    if (!snap || !snap.data || !Array.isArray(snap.data.binderData)) { alert('That snapshot is empty or unreadable.'); return; }
    let local = [];
    try { local = JSON.parse(localStorage.getItem('binderData')) || []; } catch (e) {}
    const merged = mergeBinderData(local, snap.data.binderData);
    const added = merged.length - local.length;
    if (!confirm('Restore snapshot from ' + snap.date + '?\n\n' +
        'Snapshot: ' + snap.data.binderData.length + ' entries\nCurrent:  ' + local.length + ' entries\n\n' +
        (added > 0 ? 'This will add back ' + added + ' missing entr' + (added === 1 ? 'y' : 'ies') + '.'
                   : 'Nothing is missing from that snapshot — no changes would be made.') +
        '\n\nExisting entries are never changed or deleted.')) return;
    _origSetItem('binderData', JSON.stringify(merged));
    allData = merged;
    await driveSet('binderData', merged);
    if (typeof loadAdminDashboard === 'function' && currentRole === 'admin') loadAdminDashboard();
    else if (typeof loadAgentData === 'function') loadAgentData();
    alert(added > 0 ? '✅ Restored ' + added + ' missing entr' + (added === 1 ? 'y' : 'ies') + ' from the ' + snap.date + ' snapshot.'
                    : '✅ Checked — nothing was missing from that snapshot.');
    _renderCloudBackupsList();
}

// ============================================================
// MONTHLY DOCUMENTS  (Admin → Documents)
// ------------------------------------------------------------
// 12 month buttons (January–December, per selected year). Each month
// has two tabs:
//   📄 Documents — upload/download/delete files for that month
//                  (stored in the client-files bucket under
//                  MonthlyDocs_<year>_<Month>, rows in `documents`)
//   📊 Dashboard — per-carrier commission totals for that month,
//                  aggregated from all saved Commission Statements
// ============================================================
const MDOC_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
let _mdocYear = null;
let _mdocMonth = null;

function mdocClientKey() { return 'MonthlyDocs_' + _mdocYear + '_' + _mdocMonth; }

function showMonthlyDocuments() {
    const sel = document.getElementById('mdocYear');
    if (sel && sel.options.length === 0) {
        const y = new Date().getFullYear();
        for (let yr = y + 1; yr >= y - 4; yr--) sel.add(new Option(yr, yr));
        sel.value = y;
    }
    _mdocYear = parseInt(sel.value, 10);
    _mdocMonth = null;
    document.getElementById('mdocDetail').style.display = 'none';
    showSection('monthlyDocsSection');
    mdocRenderMonthGrid();
    refreshIcons();
}

function mdocYearChanged() {
    _mdocYear = parseInt(document.getElementById('mdocYear').value, 10);
    _mdocMonth = null;
    document.getElementById('mdocDetail').style.display = 'none';
    mdocRenderMonthGrid();
}

async function mdocRenderMonthGrid() {
    const grid = document.getElementById('mdocMonthGrid');
    if (!grid) return;
    grid.innerHTML = MDOC_MONTHS.map(m => {
        const active = m === _mdocMonth;
        return `<button onclick="mdocSelectMonth('${m}')" id="mdocBtn_${m}"
            style="padding:16px 10px;border-radius:12px;cursor:pointer;text-align:center;transition:all .15s;
                   border:2px solid ${active ? '#1d4ed8' : 'var(--gray-200)'};
                   background:${active ? 'linear-gradient(135deg,#0d1f3c,#1d4ed8)' : '#fff'};
                   color:${active ? '#fff' : 'var(--gray-700)'};font-weight:700;font-size:14px;">
            📅 ${m}
            <span id="mdocCount_${m}" style="display:block;margin-top:4px;font-size:11px;font-weight:600;color:${active ? 'rgba(255,255,255,.75)' : 'var(--gray-400)'};">&nbsp;</span>
        </button>`;
    }).join('');
    // File-count badges (best effort — grid still works if this fails)
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/documents?select=client_key&client_key=like.MonthlyDocs_${_mdocYear}_*`, { headers: _SB_HEADERS });
        if (res.ok) {
            const rows = await res.json();
            const counts = {};
            rows.forEach(r => {
                const m = String(r.client_key || '').split('_')[2];
                if (m) counts[m] = (counts[m] || 0) + 1;
            });
            MDOC_MONTHS.forEach(m => {
                const el = document.getElementById('mdocCount_' + m);
                if (el && counts[m]) el.textContent = counts[m] + ' file' + (counts[m] > 1 ? 's' : '');
            });
        }
    } catch (e) { /* offline — counts are cosmetic */ }
}

function mdocSelectMonth(m) {
    _mdocMonth = m;
    document.getElementById('mdocMonthTitle').textContent = '📅 ' + m + ' ' + _mdocYear;
    document.getElementById('mdocDetail').style.display = 'block';
    MDOC_MONTHS.forEach(mm => {
        const b = document.getElementById('mdocBtn_' + mm);
        if (!b) return;
        const on = mm === m;
        b.style.border = '2px solid ' + (on ? '#1d4ed8' : 'var(--gray-200)');
        b.style.background = on ? 'linear-gradient(135deg,#0d1f3c,#1d4ed8)' : '#fff';
        b.style.color = on ? '#fff' : 'var(--gray-700)';
        const c = document.getElementById('mdocCount_' + mm);
        if (c) c.style.color = on ? 'rgba(255,255,255,.75)' : 'var(--gray-400)';
    });
    mdocSelectTab('docs');
    document.getElementById('mdocDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function mdocSelectTab(tab) {
    const docs = tab === 'docs';
    document.getElementById('mdocDocsTab').style.display = docs ? 'block' : 'none';
    document.getElementById('mdocDashTab').style.display = docs ? 'none' : 'block';
    document.getElementById('mdocTabDocs').className = docs ? 'btn-primary btn-sm' : 'btn-secondary btn-sm';
    document.getElementById('mdocTabDash').className = docs ? 'btn-secondary btn-sm' : 'btn-primary btn-sm';
    if (docs) mdocLoadFileList(); else mdocRenderDashboard();
}

async function mdocUploadFiles(input) {
    const files = [...(input.files || [])];
    if (!files.length) return;
    const status = document.getElementById('mdocUploadStatus');
    let done = 0, failed = 0;
    for (const f of files) {
        if (status) status.textContent = `☁️ Uploading ${done + 1}/${files.length}: ${f.name}…`;
        try { await binderCloudUpload(f, mdocClientKey(), 'Monthly'); done++; }
        catch (e) { failed++; console.warn('Monthly doc upload failed:', e); }
    }
    input.value = '';
    if (status) status.textContent = failed
        ? `⚠️ Uploaded ${done} file${done !== 1 ? 's' : ''}, ${failed} failed — check your connection and try again.`
        : `✅ Uploaded ${done} file${done !== 1 ? 's' : ''}.`;
    mdocLoadFileList();
    mdocRenderMonthGrid();
}

async function mdocLoadFileList() {
    const box = document.getElementById('mdocFileList');
    if (!box) return;
    box.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:14px;">Loading files…</div>';
    const files = await binderCloudList(mdocClientKey());
    if (!files.length) {
        box.innerHTML = '<div style="color:#9ca3af;font-style:italic;text-align:center;padding:14px;">No documents uploaded for ' + _mdocMonth + ' ' + _mdocYear + ' yet.</div>';
        return;
    }
    files.forEach(f => { _binderCloudFiles[f.id] = { path: f.storage_path, name: f.file_name }; });
    box.innerHTML = files.map(f => `
        <div style="display:flex;align-items:center;gap:8px;padding:9px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;">
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(f.file_name)}">📄 ${escHtml(f.file_name)}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${f.size_bytes ? (f.size_bytes / 1024 / 1024).toFixed(2) + ' MB' : ''}</span>
            <span style="color:#9ca3af;font-size:11px;white-space:nowrap;">${new Date(f.uploaded_at).toLocaleDateString()}</span>
            <button class="btn-secondary btn-sm" onclick="binderCloudPreview('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Preview in the browser">👁️</button>
            <button class="btn-primary btn-sm" onclick="binderCloudDownload('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Download">⬇️</button>
            <button class="btn-danger btn-sm" onclick="mdocDeleteFile('${escHtml(String(f.id))}')" style="padding:3px 9px;font-size:11px;" title="Delete">🗑️</button>
        </div>`).join('');
}

async function mdocDeleteFile(docId) {
    const f = _binderCloudFiles[docId];
    if (!f) return;
    if (!confirm('Delete "' + f.name + '" from the cloud? This cannot be undone.')) return;
    await fetch(_binderStorageUrl(f.path), {
        method: 'DELETE',
        headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY }
    });
    await fetch(`${SUPABASE_URL}/rest/v1/documents?id=eq.${encodeURIComponent(docId)}`, { method: 'DELETE', headers: _SB_HEADERS });
    mdocLoadFileList();
    mdocRenderMonthGrid();
}

function mdocRenderDashboard() {
    const box = document.getElementById('mdocDashTab');
    if (!box) return;
    // Re-read so statements saved on another device (or just uploaded) show
    initializeCommissionStatements();
    const label = _mdocMonth + ' ' + _mdocYear;
    const totals = {};
    Object.values(commissionStatements || {}).forEach(stmt => {
        if (!stmt || String(stmt.month || '').trim() !== label) return;
        const ct = stmt.carrierTotals && Object.keys(stmt.carrierTotals).length ? stmt.carrierTotals : null;
        if (ct) {
            Object.entries(ct).forEach(([c, v]) => { totals[c] = (totals[c] || 0) + (parseFloat(v) || 0); });
        } else {
            (stmt.entries || []).forEach(e => {
                const c = (e && e.carrier) || 'Unknown';
                totals[c] = (totals[c] || 0) + (parseFloat(e && e.commission) || 0);
            });
        }
    });
    const carriers = Object.entries(totals).sort((a, b) => b[1] - a[1]);
    if (!carriers.length) {
        box.innerHTML = `<div style="text-align:center;padding:40px 20px;color:var(--gray-400);">
            <div style="font-size:44px;margin-bottom:12px;">📊</div>
            <p style="font-size:14px;">No commission statements saved for <strong>${label}</strong> yet.<br>
            Upload one in the <strong>Commission Statements</strong> section (or via the AI processor) and it will appear here.</p>
        </div>`;
        return;
    }
    const grand = carriers.reduce((s, [, v]) => s + v, 0);
    const fmt = v => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    box.innerHTML = `
        <div class="stat-card" style="border-left:4px solid #f59e0b;max-width:280px;margin-bottom:18px;">
            <div class="label">Total Commission — ${label}</div>
            <div class="number">${fmt(grand)}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;">
            <thead><tr style="border-bottom:2px solid var(--gray-100);">
                <th style="padding:8px 10px;text-align:left;font-size:12px;color:var(--gray-500);text-transform:uppercase;">Carrier</th>
                <th style="padding:8px 10px;text-align:right;font-size:12px;color:var(--gray-500);text-transform:uppercase;">Commission Received</th>
                <th style="padding:8px 10px;text-align:left;font-size:12px;color:var(--gray-500);text-transform:uppercase;width:38%;">Share</th>
            </tr></thead>
            <tbody>${carriers.map(([c, v]) => {
                const pct = grand > 0 ? Math.max(0, v / grand * 100) : 0;
                const color = v >= 0 ? '#059669' : '#dc2626';
                return `<tr style="border-bottom:1px solid var(--gray-100);">
                    <td style="padding:9px 10px;font-size:13.5px;font-weight:600;">${escHtml(c)}</td>
                    <td style="padding:9px 10px;text-align:right;font-weight:700;color:${color};">${fmt(v)}</td>
                    <td style="padding:9px 10px;">
                        <div style="display:flex;align-items:center;gap:8px;">
                            <div style="flex:1;height:8px;background:var(--gray-100);border-radius:99px;overflow:hidden;">
                                <div style="width:${pct.toFixed(1)}%;height:100%;background:${color};border-radius:99px;"></div>
                            </div>
                            <span style="font-size:11.5px;color:var(--gray-500);white-space:nowrap;">${pct.toFixed(1)}%</span>
                        </div>
                    </td>
                </tr>`;
            }).join('')}</tbody>
        </table>`;
}


// ═══════════════════════════════════════════════════════════════
// RENEWALS (Admin) — CRM-style upcoming renewals page with the
// Claude AI Renewal Report Processor. Upload carrier renewal
// report PDFs; Claude extracts every policy and the app imports
// them into the Binder Book: matching existing entries by policy
// number (updating expiration dates & premiums), adding renewal
// entries for existing customers by name, and creating new
// entries for anyone not in the system.
// ═══════════════════════════════════════════════════════════════

function showRenewalsSection() {
    if (currentRole !== 'admin') return;
    showSection('renewalsSection');
    populateRenewalAgentFilter();
    renderRenewalsTable();
    claudeRenewalGreet();
    refreshIcons();
}

// Multi-select agent filter. Empty set = All Agents.
let _rnwSelectedAgents = new Set();

function populateRenewalAgentFilter() {
    const menu = document.getElementById('rnwAgentMenu');
    if (!menu) return;
    const agents = _rnwAgentList();
    // Drop any selected agent that no longer exists in the list
    _rnwSelectedAgents.forEach(a => { if (!agents.includes(a)) _rnwSelectedAgents.delete(a); });
    const row = (checked, val, label, onclick) =>
        `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13px;white-space:nowrap;"
                onmouseover="this.style.background='var(--blue-pale)'" onmouseout="this.style.background='transparent'">
            <input type="checkbox" ${checked ? 'checked' : ''} ${onclick} style="cursor:pointer;"> ${label}
        </label>`;
    menu.innerHTML =
        row(_rnwSelectedAgents.size === 0, '', '<strong>All Agents</strong>', `onclick="rnwSelectAllAgents()"`) +
        `<div style="height:1px;background:var(--gray-100);margin:4px 0;"></div>` +
        agents.map(a => row(_rnwSelectedAgents.has(a), a, escHtml(a),
            `onchange="rnwToggleAgent('${escHtml(a).replace(/'/g, "\\'")}', this.checked)"`)).join('');
    rnwUpdateAgentBtnLabel();
}

function rnwUpdateAgentBtnLabel() {
    const lbl = document.getElementById('rnwAgentBtnLabel');
    if (!lbl) return;
    const n = _rnwSelectedAgents.size;
    lbl.textContent = n === 0 ? 'All Agents'
        : n === 1 ? [..._rnwSelectedAgents][0]
        : `${n} agents selected`;
}

function rnwToggleAgentMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('rnwAgentMenu');
    if (menu) menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
}

function rnwSelectAllAgents() {
    _rnwSelectedAgents.clear();
    populateRenewalAgentFilter();
    renderRenewalsTable();
}

function rnwToggleAgent(agent, checked) {
    if (checked) _rnwSelectedAgents.add(agent); else _rnwSelectedAgents.delete(agent);
    rnwUpdateAgentBtnLabel();
    renderRenewalsTable();
}

// Close the agent menu when clicking outside it
document.addEventListener('click', (e) => {
    const menu = document.getElementById('rnwAgentMenu');
    const btn  = document.getElementById('rnwAgentBtn');
    if (menu && menu.style.display === 'block' && !menu.contains(e.target) && btn && !btn.contains(e.target)) {
        menu.style.display = 'none';
    }
});

let _rnwActiveMonth = ''; // 'YYYY-MM' month view, or '' = expiring-within-window view

function rnwSelectMonth(monthKey) {
    _rnwActiveMonth = monthKey || '';
    renderRenewalsTable();
}

function _rnwAgentList() {
    return getAllAgents();
}

// The rows currently rendered in the renewals table, in display order.
// Assignment goes through this list (not an id lookup) because batch
// imports can stamp several entries with the same Date.now() id — an id
// lookup would then update the wrong entry.
let _rnwRows = [];

function rnwAssignAgent(rowIdx, agent) {
    if (currentRole !== 'admin') return; // admins only — agents cannot reassign
    if (!agent) return;
    const e = _rnwRows[rowIdx];
    if (!e) return;
    e.agent = agent;
    e.updatedAt = Date.now(); // stamp the edit so the cloud merge keeps it over stale copies
    localStorage.setItem('binderData', JSON.stringify(allData));
    populateRenewalAgentFilter();
    renderRenewalsTable();
}

// ── Renew: create a renewal entry in the assigned agent's Binder Book ──
// Shared helpers (also used by the AMS renewals page via its own copy).
function _rnwAddMonths(dateStr, months) {
    // dateStr = YYYY-MM-DD. Add whole months, clamp day, return YYYY-MM-DD.
    const [y, m, d] = dateStr.split('-').map(Number);
    const base = new Date(y, (m - 1) + months, 1);
    const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    base.setDate(Math.min(d, lastDay));
    return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
}

// Term (6 or 12 months) inferred from the expiring policy, defaulting to 12.
function _rnwTermMonths(eff, exp) {
    if (eff && exp) {
        const days = (new Date(exp + 'T12:00:00') - new Date(eff + 'T12:00:00')) / 86400000;
        if (days > 0 && days <= 215) return 6; // ~7 months or less → 6-month term
    }
    return 12;
}

// Build a fresh renewal entry (new term) for the assigned agent to work.
function buildRenewalEntry(src, todayStr) {
    const origExp = src.expirationDate;
    const term    = window.UIBTerm ? window.UIBTerm.of(src) : _rnwTermMonths(src.effectiveDate, origExp);
    const newEff  = origExp;                       // new term starts when the old one ends
    const newExp  = _rnwAddMonths(newEff, term);
    const premium = parseFloat(src.totalPremium) || 0;
    return {
        id:                   Date.now(),
        entryDate:            todayStr,
        agent:                src.agent,
        customerName:         src.customerName || '',
        contactName:          src.contactName || '',
        customerPhone:        src.customerPhone || '',
        customerEmail:        src.customerEmail || '',
        policyType:           'Renewal',
        lineOfBusiness:       src.lineOfBusiness || '',
        company:              src.company || '',
        mga:                  src.mga || '',
        policyNumber:         src.policyNumber || '',
        binderNumber:         '',
        down:                 0,
        agencyFee:            0,
        basePremium:          parseFloat(src.basePremium) || premium,
        totalPremium:         premium,
        agencyCommission:     Math.round((parseFloat(src.agencyCommission) || premium * 0.10) * 100) / 100,
        agentCommissionShare: 0,
        paymentType:          src.paymentType || '',
        paymentMethod2:       src.paymentMethod2 || '',
        effDate:              newEff,
        term:                 String(term),
        effectiveDate:        newEff,
        expirationDate:       newExp,
        policyStatus:         'Pending',
        lineType:             src.lineType || 'personal',
        drivers:              Array.isArray(src.drivers)  ? src.drivers  : [],
        vehicles:             Array.isArray(src.vehicles) ? src.vehicles : [],
        notes:                'Renewal generated from the Renewals page — pending completion.',
        renewalOfPolicy:      src.policyNumber || '',
        renewalSourceId:      src.id,
        updatedAt:            Date.now(),
        timestamp:            (typeof getEasternTimestamp === 'function' ? getEasternTimestamp() : new Date().toISOString())
    };
}

// True if a renewal entry for this policy's new term already exists.
function _rnwAlreadyRenewed(list, src, newEff) {
    const norm = s => String(s || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    const pol  = norm(src.policyNumber);
    return list.some(e => (e.policyType || '').toLowerCase() === 'renewal' &&
        e.effectiveDate === newEff &&
        (pol ? norm(e.policyNumber) === pol
             : (e.customerName || '') === (src.customerName || '')));
}

function rnwRenew(rowIdx) {
    if (currentRole !== 'admin') return; // admins only
    const src = _rnwRows[rowIdx];
    if (!src) return;
    if (!src.agent) {
        alert('Assign this renewal to an agent first, then click Renew — the record is sent to that agent\'s Binder Book.');
        return;
    }
    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const newEff   = src.expirationDate;
    if (_rnwAlreadyRenewed(allData, src, newEff)) {
        alert(`A renewal for ${src.customerName || 'this policy'} (term starting ${newEff}) is already in ${src.agent}'s Binder Book.`);
        return;
    }
    const agent = src.agent;
    allData.push(buildRenewalEntry(src, todayStr));
    localStorage.setItem('binderData', JSON.stringify(allData));
    renderRenewalsTable();
    rnwToast(`Renewal sent to ${agent}'s Binder Book ✓`);
}

// Small non-blocking confirmation toast, bottom-right.
function rnwToast(msg) {
    let el = document.getElementById('rnwToast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'rnwToast';
        el.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#0d1f3c;color:#fff;padding:11px 18px;border-radius:8px;font-size:13px;font-weight:700;z-index:9999;box-shadow:0 4px 12px rgba(0,0,0,.3);transition:opacity .3s;';
        document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, 2600);
}

function renderRenewalsTable() {
    const tbody = document.getElementById('rnwTableBody');
    if (!tbody) return;

    const days   = parseInt(document.getElementById('rnwWindow')?.value || '90');
    const today  = new Date();
    const todayStr  = today.toISOString().slice(0, 10);
    const cutoff = new Date(today); cutoff.setDate(cutoff.getDate() + days);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    // All upcoming renewals (agent filter applied) — the base for both views.
    // Empty selection = All Agents.
    const upcoming = (allData || []).filter(e => {
        if (!e.expirationDate || (e.policyType || '').toLowerCase() === 'cancellation') return false;
        if ((e.policyStatus || '').toLowerCase() === 'cancelled') return false;
        if (_rnwSelectedAgents.size && !_rnwSelectedAgents.has(e.agent)) return false;
        return e.expirationDate >= todayStr;
    });

    // Month view buttons — the next 12 months that actually have renewals
    const tabsEl = document.getElementById('rnwMonthTabs');
    if (tabsEl) {
        const months = [];
        for (let i = 0; i < 12; i++) {
            const m = new Date(today.getFullYear(), today.getMonth() + i, 1);
            const key = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
            const count = upcoming.filter(e => e.expirationDate.slice(0, 7) === key).length;
            if (count) months.push({ key, count, label: m.toLocaleString('en-US', { month: 'short', year: 'numeric' }) });
        }
        // A previously selected month can disappear (e.g. agent filter change) — fall back to the window view
        if (_rnwActiveMonth && !months.some(m => m.key === _rnwActiveMonth)) _rnwActiveMonth = '';
        const btn = (key, label, active) =>
            `<button onclick="rnwSelectMonth('${key}')"
                style="padding:7px 14px;border:1px solid ${active ? '#1d4ed8' : '#e5e7eb'};border-radius:8px;cursor:pointer;
                       background:${active ? '#1d4ed8' : '#fff'};color:${active ? '#fff' : '#4b5563'};
                       font-size:12.5px;font-weight:${active ? '700' : '500'};font-family:inherit;">${label}</button>`;
        tabsEl.innerHTML = btn('', `All (${upcoming.filter(e => e.expirationDate <= cutoffStr).length})`, !_rnwActiveMonth) +
            months.map(m => btn(m.key, `${m.label} (${m.count})`, _rnwActiveMonth === m.key)).join('');
    }

    const monthLabel = _rnwActiveMonth
        ? new Date(_rnwActiveMonth + '-01T12:00:00').toLocaleString('en-US', { month: 'long', year: 'numeric' })
        : '';
    const rows = upcoming.filter(e => _rnwActiveMonth
        ? e.expirationDate.slice(0, 7) === _rnwActiveMonth
        : e.expirationDate <= cutoffStr
    ).sort((a, b) => a.expirationDate.localeCompare(b.expirationDate));

    const badge = document.getElementById('rnwBadge');
    if (badge) badge.textContent = _rnwActiveMonth
        ? `${rows.length} ${rows.length === 1 ? 'policy' : 'policies'} expiring in ${monthLabel}`
        : `${rows.length} ${rows.length === 1 ? 'policy' : 'policies'} expiring within ${days} days`;

    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="no-data">${_rnwActiveMonth
            ? `No renewals due in ${monthLabel}.`
            : `No renewals due in the next ${days} days.`}</td></tr>`;
        return;
    }

    const agents = _rnwAgentList();
    _rnwRows = rows;
    tbody.innerHTML = rows.map((e, idx) => {
        const daysLeft = Math.ceil((new Date(e.expirationDate + 'T12:00:00') - today) / 86400000);
        const tlColor  = daysLeft <= 14 ? '#dc2626' : daysLeft <= 30 ? '#ea580c' : '#059669';
        const tlBg     = daysLeft <= 14 ? '#fee2e2' : daysLeft <= 30 ? '#ffedd5' : '#d1fae5';
        const premium  = parseFloat(e.totalPremium) || 0;
        return `<tr>
            <td><button onclick="openEditModal(${e.id})" title="Open this record"
                style="background:none;border:none;padding:0;color:var(--blue);font-weight:700;font-size:inherit;font-family:inherit;cursor:pointer;text-align:left;text-decoration:underline;text-underline-offset:2px;">${escHtml(e.customerName || '—')}</button></td>
            <td>${escHtml(e.lineOfBusiness || '—')}</td>
            <td>${escHtml(e.company || '—')}</td>
            <td style="font-family:monospace;font-size:11.5px;">${escHtml(e.policyNumber || '—')}</td>
            <td>$${premium.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td><strong>${escHtml(e.expirationDate)}</strong></td>
            <td><span style="background:${tlBg};color:${tlColor};border-radius:999px;padding:3px 10px;font-size:11px;font-weight:700;white-space:nowrap;">${daysLeft} day${daysLeft === 1 ? '' : 's'}</span></td>
            <td>${escHtml(e.agent || '—')}</td>
            <td style="white-space:nowrap;">
                <select onchange="rnwAssignAgent(${idx}, this.value)" title="Assign this renewal to an agent"
                    style="padding:5px 6px;border:1px solid #e5e7eb;border-radius:6px;font-size:11.5px;font-family:inherit;max-width:120px;margin-right:4px;">
                    <option value="">${e.agent ? 'Reassign…' : 'Assign…'}</option>
                    ${agents.map(a => `<option value="${escHtml(a)}" ${a === e.agent ? 'disabled' : ''}>${escHtml(a)}</option>`).join('')}
                </select>
                <button class="btn-success btn-sm" onclick="rnwRenew(${idx})" title="Send this renewal to the assigned agent's Binder Book"><i data-lucide="refresh-cw"></i> Renew</button>
            </td>
        </tr>`;
    }).join('');
    refreshIcons();
}

// ── Claude AI Renewal Report Processor ─────────────────────────
let _claudeRenewalMessages    = [];
let _claudeRenewalPendingPdfs = [];   // [{name, base64}]
let _claudeRenewalBusy        = false;
window._claudeRenewalExtractions = []; // arrays of extracted policies, per reply

function claudeRenewalAddMessage(role, text, isHtml) {
    const box = document.getElementById('claudeRenewalMessages');
    if (!box) return null;
    const isUser = role === 'user';
    const div = document.createElement('div');
    div.style.cssText = `align-self:${isUser ? 'flex-end' : 'flex-start'};max-width:92%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.5;${isUser ? 'background:linear-gradient(135deg,#D97757,#c2410c);color:#fff;' : 'background:#f9fafb;color:#1f2937;border:1px solid #e5e7eb;'};word-wrap:break-word;white-space:pre-wrap;`;
    if (isHtml) div.innerHTML = text;
    else div.textContent = text;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
}

function claudeRenewalGreet() {
    const box = document.getElementById('claudeRenewalMessages');
    if (!box || box.children.length > 0) return;
    claudeRenewalAddMessage('assistant',
        `👋 Hi Admin! I'm your UIB AI assistant. Attach one or more renewal report PDFs with 📎 and I'll import every policy into the Binder Book — or just ask me anything about your book of business.`);
}

function claudeRenewalNewConversation() {
    _claudeRenewalMessages = [];
    _claudeRenewalPendingPdfs = [];
    window._claudeRenewalExtractions = [];
    const box = document.getElementById('claudeRenewalMessages');
    if (box) box.innerHTML = '';
    const preview = document.getElementById('claudeRenewalFilePreview');
    if (preview) { preview.style.display = 'none'; preview.innerHTML = ''; }
    claudeRenewalGreet();
}

function claudeRenewalHandlePdfUpload(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { alert('Please attach PDF files only.'); return; }
    let loaded = 0;
    pdfs.forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            _claudeRenewalPendingPdfs.push({ name: file.name, base64: e.target.result.split(',')[1] });
            loaded++;
            if (loaded === pdfs.length) { claudeRenewalRefreshPreview(); document.getElementById('claudeRenewalInput')?.focus(); }
        };
        reader.readAsDataURL(file);
    });
}

function claudeRenewalRefreshPreview() {
    const preview = document.getElementById('claudeRenewalFilePreview');
    if (!preview) return;
    if (!_claudeRenewalPendingPdfs.length) { preview.style.display = 'none'; preview.innerHTML = ''; return; }
    preview.style.display = 'block';
    const names = _claudeRenewalPendingPdfs.map((p, i) =>
        `📎 ${escHtml(p.name)} <button onclick="claudeRenewalRemovePdf(${i})" style="background:none;border:none;color:#9a3412;cursor:pointer;font-weight:700;margin-left:4px;">✕</button>`
    ).join(' &nbsp;·&nbsp; ');
    preview.innerHTML = `<strong>${_claudeRenewalPendingPdfs.length} PDF${_claudeRenewalPendingPdfs.length > 1 ? 's' : ''} attached:</strong> ${names}`;
}

function claudeRenewalRemovePdf(idx) {
    _claudeRenewalPendingPdfs.splice(idx, 1);
    claudeRenewalRefreshPreview();
}

function claudeRenewalBuildContext() {
    try {
        const data = (allData || []).filter(e => e.customerName);
        const today = new Date().toISOString().slice(0, 10);
        const horizon = new Date(); horizon.setDate(horizon.getDate() + 180);
        const horizonStr = horizon.toISOString().slice(0, 10);
        const upcoming = data
            .filter(e => e.expirationDate && e.expirationDate >= today && e.expirationDate <= horizonStr &&
                         (e.policyType || '').toLowerCase() !== 'cancellation')
            .sort((a, b) => a.expirationDate.localeCompare(b.expirationDate))
            .slice(0, 300)
            .map(e => `${(e.customerName || '').trim()}|policy=${e.policyNumber || ''}|carrier=${e.company || ''}|lob=${e.lineOfBusiness || ''}|agent=${e.agent || ''}|premium=${e.totalPremium || 0}|expires=${e.expirationDate}`);
        const agentList = [...new Set(data.map(e => e.agent).filter(Boolean))];
        return `Binder Book reference data (${data.length} total entries). Agents in system: ${agentList.join(', ')}.
POLICIES EXPIRING WITHIN 180 DAYS (pipe-delimited: customer|policy|carrier|lob|agent|premium|expires):
${upcoming.join('\n') || '(none)'}`;
    } catch (e) {
        return `(Data context unavailable: ${e.message})`;
    }
}

function claudeRenewalBuildSystemPrompt(hasPdfs) {
    const base = `You are the AI renewal assistant on the Renewals page of the UIB Binder Book — the sales/policy book of Universal Insurance Brokers. You help the agency stay ahead of policy renewals.

CONTEXT — current Binder Book state:
${claudeRenewalBuildContext()}

GUIDELINES:
- Be concise and practical. Insurance agents are busy.
- When asked about upcoming renewals or the book of business, use the context above.
- Never invent client or policy data.`;

    if (!hasPdfs) return base;

    return base + `

RENEWAL REPORT EXTRACTION MODE — be exhaustive:
The user attached one or more carrier renewal reports (PDF). These reports list policies coming up for renewal — often MANY policies, one per row or one per section. Extract EVERY policy on the report. Do not invent values — omit fields you cannot find. Dates → YYYY-MM-DD. If the report shows a renewal effective date and a term (6 or 12 months) but no expiration, compute expiration = effective date + term.

After a brief summary (2-3 sentences: carrier, how many policies found, date range), respond with a JSON object in \`\`\`json fences as the LAST thing in your message:

\`\`\`json
{
  "renewals": [
    {
      "customerName": "primary insured or business name (REQUIRED)",
      "policyNumber": "",
      "carrier": "insurance carrier name",
      "lineOfBusiness": "e.g. Personal Auto, Home Owners H3, General Liability",
      "premium": 0,
      "effectiveDate": "YYYY-MM-DD (renewal effective date)",
      "expirationDate": "YYYY-MM-DD (renewal expiration date)",
      "agent": "agent of record if shown"
    }
  ]
}
\`\`\`

EXTRACTION TIPS:
- "premium" is the RENEWAL premium (the new term's premium), not the expiring premium.
- Extract the policy number exactly as printed — the app matches existing entries by policy number.
- If the customer matches a name in the context list above, still include them — the app will update the existing entry instead of duplicating.`;
}

async function claudeRenewalSendMessage() {
    if (_claudeRenewalBusy) return;
    const input = document.getElementById('claudeRenewalInput');
    let userText = (input?.value || '').trim();
    const hasPdfs = _claudeRenewalPendingPdfs.length > 0;
    if (!userText && !hasPdfs) return;
    if (!userText) userText = `Process ${_claudeRenewalPendingPdfs.length === 1 ? 'this renewal report' : 'these ' + _claudeRenewalPendingPdfs.length + ' renewal reports'}. Extract every policy so it can be imported into the Binder Book.`;

    let displayText = userText;
    if (hasPdfs) displayText = `📎 ${_claudeRenewalPendingPdfs.map(p => p.name).join(', ')}\n${userText}`;
    claudeRenewalAddMessage('user', displayText);
    if (input) input.value = '';

    const content = [];
    _claudeRenewalPendingPdfs.forEach(pdf => {
        content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf.base64 } });
    });
    content.push({ type: 'text', text: userText });
    _claudeRenewalMessages.push({ role: 'user', content });
    _claudeRenewalPendingPdfs = [];
    claudeRenewalRefreshPreview();

    _claudeRenewalBusy = true;
    const sendBtn = document.getElementById('claudeRenewalSendBtn');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '…'; }
    const loadingDiv = claudeRenewalAddMessage('assistant', hasPdfs ? '✨ Reading renewal report(s) and matching against the Binder Book…' : '✨ Thinking…');

    try {
        const reply = await claudeCallAPI(claudeRenewalBuildSystemPrompt(hasPdfs), _claudeRenewalMessages, hasPdfs ? 16000 : 4096);
        loadingDiv.remove();
        const replyText = reply.text || '(no response)';
        _claudeRenewalMessages.push({ role: 'assistant', content: replyText });

        const policies = hasPdfs ? claudeRenewalTryParse(replyText) : null;
        if (policies && policies.length) {
            window._claudeRenewalExtractions.push(policies);
            const setIdx = window._claudeRenewalExtractions.length - 1;
            const msg = claudeRenewalAddMessage('assistant', '', true);
            msg.innerHTML = claudeRenderMarkdown(replyText) + claudeRenewalRenderCards(setIdx, policies);
        } else {
            claudeRenewalAddMessage('assistant', claudeRenderMarkdown(replyText), true);
        }
        if (reply.stopReason === 'max_tokens') {
            claudeRenewalAddMessage('assistant', '⚠️ The response was cut off — a very large report may need to be uploaded in smaller batches (fewer pages at a time).');
        }
    } catch (err) {
        loadingDiv.remove();
        claudeRenewalAddMessage('assistant', `❌ Error: ${err.message}\n\nCheck that the Supabase Edge Function "claude" is deployed and the ANTHROPIC_API_KEY secret is set.`);
    } finally {
        _claudeRenewalBusy = false;
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send'; }
    }
}

function claudeRenewalTryParse(text) {
    const fences = [...String(text || '').matchAll(/```json\s*([\s\S]*?)(?:```|$)/g)];
    if (!fences.length) return null;
    try {
        const obj = JSON.parse(fences[fences.length - 1][1]);
        const list = Array.isArray(obj) ? obj : (obj.renewals || obj.policies || null);
        if (!list) return null;
        return list.filter(p => p && p.customerName);
    } catch (e) { return null; }
}

function _rnwNormPolicyNum(num) { return String(num || '').replace(/[^a-z0-9]/gi, '').toUpperCase(); }
function _rnwNormName(name)     { return String(name || '').trim().toUpperCase().replace(/\s+/g, ' '); }

// Classify what importing each policy will do, against current Binder Book data
function _claudeRenewalMatch(p) {
    const num = _rnwNormPolicyNum(p.policyNumber);
    if (num) {
        const hit = (allData || []).find(e => _rnwNormPolicyNum(e.policyNumber) === num);
        if (hit) return { kind: 'update', entry: hit };
    }
    const nameKey = _rnwNormName(p.customerName);
    if (nameKey) {
        const sameName = (allData || []).filter(e => _rnwNormName(e.customerName) === nameKey);
        if (sameName.length) return { kind: 'addPolicy', prior: sameName[sameName.length - 1] };
    }
    return { kind: 'create' };
}

function claudeRenewalRenderCards(setIdx, policies) {
    let html = `<div style="margin-top:10px;font-weight:700;color:#0d1f3c;font-size:13px;">✓ ${policies.length} renewal polic${policies.length > 1 ? 'ies' : 'y'} extracted</div>`;
    policies.forEach((p, i) => {
        const st = _claudeRenewalMatch(p);
        const icon  = st.kind === 'update' ? '🔄' : st.kind === 'addPolicy' ? '👤' : '🆕';
        const label = st.kind === 'update'
            ? 'Matches existing entry — will update expiration & premium'
            : st.kind === 'addPolicy'
                ? 'Existing customer — will add a renewal entry'
                : 'New customer — will create the entry';
        const bits = [];
        if (p.policyNumber)   bits.push('# ' + escHtml(p.policyNumber));
        if (p.carrier)        bits.push('🏢 ' + escHtml(p.carrier));
        if (p.lineOfBusiness) bits.push('📄 ' + escHtml(p.lineOfBusiness));
        if (p.premium)        bits.push('💲 ' + Number(p.premium).toLocaleString());
        if (p.expirationDate) bits.push('⏳ expires ' + escHtml(p.expirationDate));
        if (p.agent)          bits.push('👔 ' + escHtml(p.agent));
        html += `
        <div id="claudeRnwCard_${setIdx}_${i}" style="margin-top:8px;background:#fff;border:1px solid #fcd9b6;border-radius:10px;padding:10px 12px;">
            <div style="font-weight:700;color:#0d1f3c;font-size:13px;">${icon} ${escHtml(p.customerName)} <span style="font-size:11px;color:#92400e;font-weight:600;">(${label})</span></div>
            <div style="font-size:12px;color:#4b5563;margin:4px 0 8px;">${bits.join(' &nbsp;·&nbsp; ') || 'No detail fields found'}</div>
            <button onclick="claudeRenewalImport(${setIdx}, ${i})"
                style="background:linear-gradient(135deg,${st.kind === 'update' ? '#d97706,#b45309' : '#16a34a,#22c55e'});color:#fff;border:none;padding:7px 14px;border-radius:8px;cursor:pointer;font-weight:700;font-size:12px;">
                ${st.kind === 'update' ? '🔄 Update entry' : '➕ Import renewal'}
            </button>
        </div>`;
    });
    if (policies.length > 1) {
        html += `<button onclick="claudeRenewalImportAll(${setIdx})"
            style="margin-top:10px;background:linear-gradient(135deg,#0d1f3c,#1d4ed8);color:#fff;border:none;padding:10px 18px;border-radius:8px;cursor:pointer;font-weight:700;font-size:13px;">
            ⚡ Import all ${policies.length} policies
        </button>`;
    }
    return html;
}

function claudeRenewalImport(setIdx, polIdx, silent) {
    const p = (window._claudeRenewalExtractions[setIdx] || [])[polIdx];
    if (!p) return null;
    const today   = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const premium = parseFloat(p.premium) || 0;
    const st = _claudeRenewalMatch(p);
    let outcome;

    if (st.kind === 'update') {
        const e = st.entry;
        if (p.effectiveDate)  e.effectiveDate  = p.effectiveDate;
        if (p.expirationDate) e.expirationDate = p.expirationDate;
        if (premium > 0) e.totalPremium = premium;
        e.policyType   = 'Renewal';
        e.policyStatus = 'Active';
        outcome = 'updated';
    } else {
        const prior = st.kind === 'addPolicy' ? st.prior : null;
        allData.push({
            id:                   Date.now() + polIdx,
            entryDate:            today,
            customerName:         String(p.customerName || '').trim(),
            agent:                p.agent || prior?.agent || '',
            policyType:           'Renewal',
            lineOfBusiness:       p.lineOfBusiness || prior?.lineOfBusiness || '',
            company:              p.carrier || prior?.company || '',
            mga:                  prior?.mga || '',
            policyNumber:         p.policyNumber || '',
            binderNumber:         '',
            down:                 0,
            agencyFee:            0,
            basePremium:          premium,
            totalPremium:         premium,
            paymentMethod:        '',
            paymentType:          prior?.paymentType || '',
            agencyCommission:     0,
            agentCommissionShare: 0,
            effectiveDate:        p.effectiveDate || '',
            expirationDate:       p.expirationDate || '',
            policyStatus:         'Active'
        });
        outcome = prior ? 'added' : 'created';
    }

    localStorage.setItem('binderData', JSON.stringify(allData));
    renderRenewalsTable();

    const card = document.getElementById(`claudeRnwCard_${setIdx}_${polIdx}`);
    const btn  = card ? card.querySelector('button') : null;
    if (btn) {
        const msg = outcome === 'updated' ? 'Entry updated ✓' : outcome === 'added' ? 'Renewal entry added ✓' : 'New entry created ✓';
        btn.outerHTML = `<span style="font-weight:700;color:#15803d;font-size:12px;">✅ ${msg}</span>`;
    }
    return outcome;
}

function claudeRenewalImportAll(setIdx) {
    const list = window._claudeRenewalExtractions[setIdx] || [];
    let updated = 0, added = 0, created = 0;
    list.forEach((p, i) => {
        const r = claudeRenewalImport(setIdx, i, true);
        if (r === 'updated') updated++;
        else if (r === 'added') added++;
        else if (r === 'created') created++;
    });
    claudeRenewalAddMessage('assistant', `✅ Import complete: ${updated} entr${updated !== 1 ? 'ies' : 'y'} updated, ${added} renewal entr${added !== 1 ? 'ies' : 'y'} added for existing customers, ${created} new entr${created !== 1 ? 'ies' : 'y'} created.`);
}


// ============================================================
// DATA SAFETY — off-cloud snapshots you control
// The cloud book lives in one Supabase row. If that database is
// unreachable (or a device holds a stale copy), the only other
// full copies are the ones sitting in each browser. These tools
// let an admin pull a snapshot down to a file, and merge any
// snapshot back in later. Restores always UNION — they never
// replace, so a restore can add missing entries but can never
// delete a policy that is already there.
// ============================================================
const SAFETY_KEYS = ['binderData', 'binderDeletedIds', 'commissionData', 'carrierMasterData',
                     'prospectData', 'agentMasterData', 'amsClientData',
                     'commissionStatements', 'verificationLogs'];

function _safetyLocal(key) {
    try { const v = localStorage.getItem(key); return v === null ? null : JSON.parse(v); }
    catch (e) { return null; }
}

function _safetyEntryCount() {
    const d = _safetyLocal('binderData');
    return Array.isArray(d) ? d.length : 0;
}

// Download everything this browser holds as a single JSON file.
function downloadLocalSnapshot() {
    const snap = {
        kind: 'uib-binderbook-snapshot',
        version: 1,
        savedAt: new Date().toISOString(),
        savedBy: (typeof currentUser !== 'undefined' && currentUser) || 'admin',
        entryCount: _safetyEntryCount(),
        data: {}
    };
    SAFETY_KEYS.forEach(k => { const v = _safetyLocal(k); if (v !== null) snap.data[k] = v; });

    if (!snap.entryCount && !confirm('This browser currently holds 0 policies.\n\nDownload the snapshot anyway? (If the cloud is down, wait until your data loads before taking a snapshot.)')) return;

    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url;
    a.download = `uib-binderbook-snapshot-${getEasternDateString()}-${snap.entryCount}-policies.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// Merge a snapshot file back in. Union only — never deletes.
async function restoreSnapshotFromFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    let snap;
    try { snap = JSON.parse(await file.text()); }
    catch (e) { alert('That file is not a valid snapshot (could not read JSON).'); return; }

    const payload = snap && snap.data ? snap.data : snap;
    const incoming = payload && payload.binderData;
    if (!Array.isArray(incoming)) { alert('That file does not contain a binderData book of business.'); return; }

    const before = _safetyEntryCount();
    const local  = _safetyLocal('binderData') || [];
    // Union by id. Tombstones are respected so intentionally deleted entries
    // are not resurrected by an old snapshot.
    const merged = mergeBinderData(local, incoming, _binderTombstones());
    const added  = merged.length - before;

    if (!confirm(`Snapshot from ${snap.savedAt ? new Date(snap.savedAt).toLocaleString() : 'unknown date'}\n` +
                 `Snapshot policies: ${incoming.length}\n` +
                 `Currently loaded:  ${before}\n\n` +
                 `This ADDS ${added} missing polic${added === 1 ? 'y' : 'ies'}. Nothing is deleted or overwritten.\n\nProceed?`)) return;

    // Other keys: only fill in ones that are missing locally, so a restore can
    // never clobber newer local settings.
    Object.keys(payload).forEach(k => {
        if (k === 'binderData' || !SAFETY_KEYS.includes(k)) return;
        if (localStorage.getItem(k) === null) {
            try { localStorage.setItem(k, JSON.stringify(payload[k])); } catch (e) {}
        }
    });

    // Wrapped setItem pushes to the cloud; the read-failure guard makes that
    // safe while the database is down (stays queued, retries later).
    localStorage.setItem('binderData', JSON.stringify(merged));
    if (typeof allData !== 'undefined') allData = merged;

    alert(`✓ Restore complete — ${added} polic${added === 1 ? 'y' : 'ies'} added (${merged.length} total).` +
          `\n\nIf the cloud is currently unreachable, this is saved on this device and will sync automatically once it is back.`);
    try { if (currentRole === 'admin') loadAdminDashboard(); else loadAgentData(); } catch (e) {}
}

function showDataSafety() {
    let m = document.getElementById('dataSafetyModal');
    if (m) { m.remove(); }
    const count = _safetyEntryCount();
    m = document.createElement('div');
    m.id = 'dataSafetyModal';
    m.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:100001;display:flex;align-items:center;justify-content:center;padding:20px;';
    m.innerHTML =
        '<div style="background:#fff;border-radius:16px;max-width:520px;width:100%;font-family:inherit;overflow:hidden;">' +
          '<div style="background:linear-gradient(135deg,#0f766e,#14b8a6);color:#fff;padding:16px 20px;display:flex;justify-content:space-between;align-items:center;">' +
            '<strong style="font-size:16px;">🛟 Data Safety</strong>' +
            '<button onclick="document.getElementById(\'dataSafetyModal\').remove()" style="background:none;border:none;color:#fff;font-size:22px;cursor:pointer;line-height:1;">&times;</button>' +
          '</div>' +
          '<div style="padding:20px;font-size:13.5px;color:#334155;line-height:1.6;">' +
            '<div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px;padding:12px 14px;margin-bottom:16px;">' +
              'Policies loaded in this browser: <strong style="font-size:16px;color:#0f766e;">' + count + '</strong>' +
              (count === 0 ? '<div style="color:#b45309;margin-top:6px;">⚠️ Nothing is loaded right now. If the cloud is down, wait for it to come back before taking a snapshot.</div>' : '') +
            '</div>' +
            '<p style="margin:0 0 14px;"><strong>Download a snapshot</strong> to keep an off-cloud copy of the whole book on your own computer. Do this regularly, and especially before any big import.</p>' +
            '<button onclick="downloadLocalSnapshot()" style="width:100%;background:linear-gradient(135deg,#0f766e,#14b8a6);color:#fff;border:none;padding:11px;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:18px;">⬇ Download snapshot (' + count + ' policies)</button>' +
            '<p style="margin:0 0 14px;"><strong>Restore from a snapshot</strong> merges a saved file back in. It only <em>adds</em> missing policies — it never deletes or overwrites what is already there.</p>' +
            '<p style="margin:0 0 14px;"><strong>Send this computer\'s local-only files to the cloud.</strong> Documents that could only be saved on this PC (💾) are uploaded so every device — and the new site address — can see them. This also runs by itself each time the Binder Book opens.</p>' +
            '<button onclick="this.disabled=true;this.textContent=\'Sending…\';binderPushLocalFilesToCloud(function(r){alert(\'Sent \'+r.uploaded+\' file(s) to the cloud, \'+r.skipped+\' already there, \'+r.failed+\' failed.\');document.getElementById(\'dataSafetyModal\').remove();})" style="width:100%;background:#fff;border:1.5px solid #0f766e;color:#0f766e;padding:11px;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:16px;">📤 Send local files to cloud</button>' +
            '<input type="file" id="dataSafetyFile" accept="application/json,.json" style="display:none;" onchange="restoreSnapshotFromFile(this)">' +
            '<button onclick="document.getElementById(\'dataSafetyFile\').click()" style="width:100%;background:#fff;border:1.5px solid #0f766e;color:#0f766e;padding:11px;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;">⬆ Restore from snapshot file…</button>' +
          '</div>' +
        '</div>';
    document.body.appendChild(m);
    m.addEventListener('click', e => { if (e.target === m) m.remove(); });
}


// ═══════════════════════════════════════════════════════════════
//  COMPLIANCE: audit hooks, Access Log, Retention Review (admin)
// ═══════════════════════════════════════════════════════════════
(function () {
    const L = (a, t, d) => { try { if (window.UIBAudit) UIBAudit.log(a, t, d); } catch (e) {} };
    const wrap = (name, action, targetFn, detailsFn) => {
        const orig = window[name]; if (typeof orig !== 'function') return;
        window[name] = function () { const r = orig.apply(this, arguments); try { L(action, targetFn ? targetFn.apply(this, arguments) : null, detailsFn ? detailsFn.apply(this, arguments) : null); } catch (e) {} return r; };
    };
    wrap('exportToCSV', 'export', (entries, filename) => filename, (entries) => ({ rows: entries ? entries.length : 0, format: 'csv' }));
    wrap('exportToExcel', 'export', () => 'all_sales.xlsx', () => ({ rows: (allData || []).length, format: 'xlsx' }));
    wrap('exportAgentCommissions', 'export', () => 'agent_commissions.csv', () => ({ format: 'csv' }));
    wrap('exportAgentCommissionsPDF', 'export', () => 'agent_commissions.pdf', () => ({ format: 'pdf' }));
    wrap('exportCSAgentReportCSV', 'export', () => 'commission_statement_agent.csv', () => ({ format: 'csv' }));
    wrap('exportCSAdjustmentsCSV', 'export', () => 'commission_adjustments.csv', () => ({ format: 'csv' }));
    wrap('deleteEntry', 'delete_entry', (id) => { const e = (allData || []).find(x => x.id === id); return e ? e.customerName : String(id); }, (id) => ({ id }));
    wrap('saveEntry', 'save_entry', () => { const sfx = typeof _lineTypeSuffix === 'function' ? _lineTypeSuffix() : ''; const el = document.getElementById('customerName' + sfx); return el ? el.value : ''; }, () => { const sfx = typeof _lineTypeSuffix === 'function' ? _lineTypeSuffix() : ''; const el = document.getElementById('policyNumber' + sfx); return { policyNumber: el ? el.value : '' }; });
    wrap('enterAdmin', 'admin_console', null, null);
})();

const ACTION_LABELS = { sign_in: 'Signed in', sign_out: 'Signed out', sign_out_click: 'Signed out', admin_console: 'Opened admin console', view_client: 'Viewed client', save_contact: 'Saved contact', save_entry: 'Saved entry', delete_entry: 'Deleted entry', delete_policy: 'Deleted policy', view_file: 'Viewed file', upload_file: 'Uploaded file', delete_file: 'Deleted file', export: 'Exported data', duplicate_flagged: 'Duplicate flagged', retention_delete: 'Retention deletion', legal_hold: 'Legal hold', training_ack: 'Acknowledgment signed', cred_create: 'Login created', cred_reset_password: 'Password reset', cred_delete: 'Login deleted', cred_set_role: 'Role changed', draft_restored: 'Unsaved entry restored', mfa_setting: '2-step setting changed', reassign_entry: 'Submission reassigned', ai_engine: 'AI engine changed', ai_request: 'AI request' };

function showAccessLog() {
    if (!isAgentAdmin()) { alert('Only administrators can view the access log.'); return; }
    showSection('accessLogSection');
    refreshIcons();
    renderAccessLog();
}
async function renderAccessLog() {
    const box = document.getElementById('accessLogTable'); if (!box) return;
    box.innerHTML = '<div style="color:var(--gray-500);font-size:14px;padding:12px 0;">Loading…</div>';
    const action = document.getElementById('alFilterAction')?.value || '';
    const email = (document.getElementById('alFilterUser')?.value || '').trim().toLowerCase();
    const days = parseInt(document.getElementById('alFilterDays')?.value || '30', 10);
    let rows = [];
    try { rows = await UIBAudit.list({ limit: 1000, action: action || undefined, email: email || undefined, since: days ? new Date(Date.now() - days * 864e5).toISOString() : undefined }); }
    catch (e) { box.innerHTML = `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:16px 18px;color:#991b1b;font-size:14px;">${_esc(e.message || e)}</div>`; return; }
    const fmt = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: '2-digit', hour: 'numeric', minute: '2-digit' });
    const det = (d) => d && typeof d === 'object' ? Object.keys(d).filter(k => d[k] !== undefined && d[k] !== null && d[k] !== '').map(k => `${k}: ${d[k]}`).join(' · ') : '';
    box.innerHTML = `<div class="table-container"><table style="width:100%;"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th><th>Page</th></tr></thead><tbody>` +
        (rows.map(r => `<tr><td style="white-space:nowrap;font-size:12px;">${fmt(r.at)}</td><td>${_esc(r.user_name || r.user_email)}<div style="font-size:11px;color:var(--gray-500);">${_esc(r.user_email)}</div></td><td>${_esc(ACTION_LABELS[r.action] || r.action)}</td><td>${_esc(r.target || '')}</td><td style="font-size:12px;color:var(--gray-500);">${_esc(det(r.details))}</td><td style="font-size:12px;">${_esc(r.page || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="no-data">No activity in this period.</td></tr>') +
        `</tbody></table></div><p style="font-size:12px;color:var(--gray-500);margin-top:10px;">${rows.length} event${rows.length === 1 ? '' : 's'} · the log is append-only and kept 5 years.</p>`;
    renderAckStatus();
}
async function renderAckStatus() {
    const box = document.getElementById('accessLogAcks'); if (!box) return;
    let acks = {}; try { acks = (await UIBAudit.getAcks()) || {}; } catch (e) {}
    const master = (() => { try { return JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) { return {}; } })();
    const rows = getAllAgents().map(n => { const em = _agentEmailFor(n); const a = em && acks[em]; const ok = a && a.version === UIBAudit.ACK_VERSION; return `<tr><td>${_esc(n)}</td><td style="font-size:12px;">${_esc(em || '—')}</td><td>${ok ? '<span style="color:#166534;font-weight:700;">✓ ' + new Date(a.date).toLocaleDateString() + '</span>' : '<span style="color:#b45309;font-weight:700;">Not yet for ' + UIBAudit.ACK_VERSION + '</span>'}</td></tr>`; }).join('');
    box.innerHTML = `<h3 style="margin:22px 0 8px;font-size:15px;">Confidentiality &amp; security acknowledgment (${UIBAudit.ACK_VERSION})</h3><div class="table-container"><table style="width:100%;"><thead><tr><th>Agent</th><th>Email</th><th>Accepted</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function exportAccessLogCSV() {
    const rows = Array.from(document.querySelectorAll('#accessLogTable tbody tr')).map(tr => Array.from(tr.children).map(td => '"' + td.textContent.replace(/"/g, '""').trim() + '"').join(','));
    if (!rows.length) return;
    const blob = new Blob(['When,Who,Action,Record,Details,Page\n' + rows.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'access_log.csv'; a.click();
    if (window.UIBAudit) UIBAudit.log('export', 'access_log.csv', { rows: rows.length, format: 'csv' });
}

// ── Retention Review ───────────────────────────────────────────
async function _complianceSettings() {
    try {
        const r = await driveGetResult('complianceSettings');
        const v = (r && r.ok && r.value && typeof r.value === 'object') ? r.value : {};
        return Object.assign({ retentionYears: 7, legalHold: {} }, v);
    } catch (e) { return { retentionYears: 7, legalHold: {} }; }
}
async function _saveComplianceSettings(v) {
    await fetch(`${SUPABASE_URL}/rest/v1/app_store`, { method: 'POST', headers: Object.assign({}, _SB_HEADERS, { 'Prefer': 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify([{ key: 'complianceSettings', value: v, updated_at: new Date().toISOString() }]) });
}
function showRetentionReview() {
    if (!isAgentAdmin()) { alert('Only administrators can run the retention review.'); return; }
    showSection('retentionSection');
    refreshIcons();
    renderRetentionReview();
}
async function renderRetentionReview() {
    const box = document.getElementById('retentionTable'); if (!box) return;
    box.innerHTML = '<div style="color:var(--gray-500);font-size:14px;padding:12px 0;">Loading…</div>';
    const cfg = await _complianceSettings();
    const yearsEl = document.getElementById('retentionYears'); if (yearsEl && !yearsEl.dataset.touched) yearsEl.value = cfg.retentionYears;
    const years = parseInt((yearsEl && yearsEl.value) || cfg.retentionYears, 10) || 7;
    const cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - years);
    const dateOf = (e) => new Date(e.expDate || e.expirationDate || e.entryDate || e.timestamp || 0);
    const old = (allData || []).filter(e => { const d = dateOf(e); return d.getTime() > 0 && d < cutoff; }).sort((a, b) => dateOf(a) - dateOf(b));
    const held = cfg.legalHold || {};
    box.innerHTML = `<p style="font-size:13px;color:var(--gray-500);margin:0 0 12px;">${old.length} entr${old.length === 1 ? 'y is' : 'ies are'} older than ${years} years (before ${cutoff.toLocaleDateString()}). Florida requires at least 5 years after a policy ends. Records on <b>legal hold</b> are never deleted here.</p>` +
        `<div class="table-container"><table style="width:100%;"><thead><tr><th><input type="checkbox" onchange="document.querySelectorAll('.retPick').forEach(c=>{ if(!c.disabled) c.checked=this.checked; })"></th><th>Entry date</th><th>Customer</th><th>Agent</th><th>Policy #</th><th>Legal hold</th></tr></thead><tbody>` +
        (old.map(e => `<tr><td><input type="checkbox" class="retPick" value="${_esc(e.id)}" ${held[e.id] ? 'disabled' : ''}></td><td style="white-space:nowrap;">${_esc((e.entryDate || '').slice(0, 10))}</td><td>${_esc(e.customerName || '')}</td><td>${_esc(e.agent || '')}</td><td>${_esc(e.policyNumber || '')}</td><td><button class="btn-sm ${held[e.id] ? 'btn-danger' : 'btn-secondary'}" onclick="toggleLegalHold('${_esc(e.id)}')">${held[e.id] ? '⚖ On hold — release' : 'Put on hold'}</button></td></tr>`).join('') || '<tr><td colspan="6" class="no-data">Nothing is past the retention period.</td></tr>') +
        `</tbody></table></div>`;
}
async function saveRetentionYears() {
    const years = parseInt(document.getElementById('retentionYears').value, 10);
    if (!years || years < 5) { alert('Keep at least 5 years (Florida Statute 626.748).'); return; }
    const cfg = await _complianceSettings(); cfg.retentionYears = years; await _saveComplianceSettings(cfg);
    document.getElementById('retentionYears').dataset.touched = '';
    renderRetentionReview();
}
async function toggleLegalHold(id) {
    const cfg = await _complianceSettings(); cfg.legalHold = cfg.legalHold || {};
    const e = (allData || []).find(x => x.id === id) || {};
    if (cfg.legalHold[id]) { if (!confirm('Release the legal hold on this record?')) return; delete cfg.legalHold[id]; }
    else cfg.legalHold[id] = { by: currentUser, at: new Date().toISOString() };
    await _saveComplianceSettings(cfg);
    if (window.UIBAudit) UIBAudit.log('legal_hold', e.customerName || id, { id, on: !!cfg.legalHold[id] });
    renderRetentionReview();
}
async function deleteRetentionSelected() {
    const ids = Array.from(document.querySelectorAll('.retPick:checked')).map(c => c.value);
    if (!ids.length) { alert('Select the entries to delete first.'); return; }
    const cfg = await _complianceSettings(); const held = cfg.legalHold || {};
    const safe = ids.filter(id => !held[id]);
    if (!confirm(`Permanently delete ${safe.length} entr${safe.length === 1 ? 'y' : 'ies'} that passed the retention period? This cannot be undone.`)) return;
    binderMarkDeleted(safe);
    allData = allData.filter(d => !safe.includes(d.id));
    localStorage.setItem('binderData', JSON.stringify(allData));
    if (window.UIBAudit) UIBAudit.log('retention_delete', `${safe.length} entries`, { ids: safe });
    renderRetentionReview();
}


// ═══════════════════════════════════════════════════════════════
//  UNSAVED-FORM PROTECTION on the entry pages
//  A forced sign-out (30 idle minutes, expired session) reloads the page.
//  Stash whatever is in the entry form first and offer it back after the
//  next sign-in on this device.
// ═══════════════════════════════════════════════════════════════
const _DRAFT_KEY = 'uibFormDraft';
function _entryForm() { return document.getElementById('agentForm') || document.getElementById('healthForm'); }
function uibStashFormDraft() {
    const form = _entryForm(); if (!form) return false;
    const fields = {}; let any = false;
    form.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => {
        if (el.type === 'file' || el.type === 'button' || el.type === 'submit' || el.type === 'hidden') return;
        const v = (el.type === 'checkbox' || el.type === 'radio') ? !!el.checked : el.value;
        fields[el.id] = v;
        if (v !== '' && v !== false && v !== el.defaultValue) any = true;
    });
    if (!any) return false;
    try { _origSetItem(_DRAFT_KEY, JSON.stringify({ page: location.pathname, at: Date.now(), user: currentUser || '', fields })); } catch (e) { return false; }
    return true;
}
function uibRestoreFormDraft() {
    const form = _entryForm(); if (!form) return;
    let d = null; try { d = JSON.parse(localStorage.getItem(_DRAFT_KEY)); } catch (e) {}
    if (!d || !d.fields) return;
    if (d.page !== location.pathname || Date.now() - (d.at || 0) > 24 * 3600 * 1000) { localStorage.removeItem(_DRAFT_KEY); return; }
    if (!confirm('You were signed out before saving an entry on this page. Restore what you had typed?')) { localStorage.removeItem(_DRAFT_KEY); return; }
    Object.keys(d.fields).forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!d.fields[id]; else el.value = d.fields[id];
    });
    localStorage.removeItem(_DRAFT_KEY);
    if (window.UIBAudit) UIBAudit.log('draft_restored', d.user || '', { page: d.page });
}
document.addEventListener('uib:forced-signout', () => { uibStashFormDraft(); });
document.addEventListener('DOMContentLoaded', () => {
    if (!_entryForm() || document.getElementById('agentTable')) return;   // entry pages only
    // A login linked to a name that is not a registered agent must not reach
    // the entry pages through a restored session either.
    const u = (window.UIBAuth && UIBAuth.user()) || null;
    if (u && u.role !== 'admin' && !getAllAgents().includes(u.name)) {
        const fix = _agentNameForEmail(u.email);
        if (fix) { UIBAuth.adoptName(fix); try { currentUser = fix; } catch (e) {} }
    }
    setTimeout(uibRestoreFormDraft, 400);
});


// ── Agent profile (click the agent name) ──────────────────────
function openAgentProfile() {
    const name = currentUser || '';
    if (!name) return;
    let master = {}; try { master = JSON.parse(localStorage.getItem('agentMasterData')) || {}; } catch (e) {}
    const rec = master[name] || {};
    const auth = (window.UIBAuth && UIBAuth.user()) || {};
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fmtDate = (d) => { if (!d) return ''; const t = new Date(d + 'T00:00:00'); return isNaN(t) ? d : t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }); };
    const ym = new Date().toISOString().slice(0, 7);
    const mine = (allData || []).filter(e => e.agent === name && String(e.entryDate || '').startsWith(ym));
    const premium = mine.reduce((t, e) => t + (parseFloat(e.totalPremium) || 0), 0);
    const share = mine.reduce((t, e) => t + (parseFloat(e.agentCommissionShare) || 0), 0);
    const money = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const initials = name.split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
    const row = (label, val) => val ? `<div style="display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-bottom:1px solid var(--gray-200);font-size:14px;"><span style="color:var(--gray-500);">${label}</span><span style="font-weight:600;text-align:right;word-break:break-word;">${val}</span></div>` : '';
    const role = (auth.role === 'admin') ? 'Administrator' : 'Agent';
    document.getElementById('agentProfileBody').innerHTML = `
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;">
            <div style="width:58px;height:58px;border-radius:50%;background:linear-gradient(135deg,#0d1f3c,#1d4ed8);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:20px;flex-shrink:0;">${esc(initials)}</div>
            <div><div style="font-size:19px;font-weight:800;color:var(--navy);">${esc(name)}</div><div style="font-size:13px;color:var(--gray-500);">${role} · Universal Insurance Brokers</div></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;">
            <div style="background:#eff6ff;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:11px;color:#1e40af;font-weight:700;">THIS MONTH</div><div style="font-size:18px;font-weight:800;color:#1e3a8a;">${mine.length}</div><div style="font-size:11px;color:#1e40af;">policies</div></div>
            <div style="background:#ecfdf5;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:11px;color:#047857;font-weight:700;">PREMIUM</div><div style="font-size:15px;font-weight:800;color:#065f46;">${money(premium)}</div></div>
            <div style="background:#f5f3ff;border-radius:10px;padding:10px;text-align:center;"><div style="font-size:11px;color:#6d28d9;font-weight:700;">MY COMMISSION</div><div style="font-size:15px;font-weight:800;color:#5b21b6;">${money(share)}</div></div>
        </div>
        ${row('Sign-in email', esc(auth.email || rec.email || ''))}
        ${row('Phone', esc(rec.phone || ''))}
        ${row('Office', esc(typeof getAgentDefaultLocation === 'function' ? getAgentDefaultLocation(name) : ''))}
        ${row('Licenses', esc((rec.licenses || []).join(', ')))}
        ${row('Address', esc(rec.address || ''))}
        ${row('Date of birth', esc(fmtDate(rec.dob)))}
        ${row('Agent since', esc(rec.createdAt ? String(rec.createdAt).split(',')[0] : ''))}
        ${(!rec.phone && !rec.address && !(rec.licenses || []).length) ? '<p style="font-size:12px;color:var(--gray-500);margin:10px 0 0;">More details appear here once an administrator fills them in under Agent Management.</p>' : ''}`;
    document.getElementById('agentProfileBody').insertAdjacentHTML('beforeend', '<div id="agentProfileGoals"></div>');
    const m = document.getElementById('agentProfileModal');
    m.classList.add('active');
    if (window.UIBMotion && UIBMotion.animateModalOpen) UIBMotion.animateModalOpen(m);
    refreshIcons();
    _agentProfileLoadGoals(auth.email || rec.email || '');
}
// Long-term goals set for this person in HR (Employee → Long-term goals).
// The database lets a signed-in employee read their own HR record only, so
// this asks for just the goals on the record whose work email is theirs.
async function _agentProfileLoadGoals(email) {
    const box = document.getElementById('agentProfileGoals');
    const A = window.UIBAuth;
    email = String(email || '').trim().toLowerCase();
    if (!box || !A || !A.SUPABASE_URL || !email) return;
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let goals;
    try {
        if (A.ensureFresh) await A.ensureFresh();
        const r = await fetch(A.SUPABASE_URL + '/rest/v1/hr_store?select=goals:value->goals,email:value->>email&key=like.emp:*&value->>email=ilike.' + encodeURIComponent(email), {
            headers: { apikey: A.SUPABASE_ANON, Authorization: 'Bearer ' + ((A.token && A.token()) || A.SUPABASE_ANON) } });
        if (!r.ok) return;
        goals = [].concat(...(await r.json()).filter(x => String(x.email || '').trim().toLowerCase() === email).map(x => Array.isArray(x.goals) ? x.goals : [])).filter(g => g && String(g.title || '').trim());
    } catch (e) { return; }
    if (document.getElementById('agentProfileGoals') !== box) return;   // popup was reopened meanwhile
    const tone = { 'Achieved': ['#dcfce7', '#166534'], 'In progress': ['#dbeafe', '#1e40af'], 'On hold': ['#fef3c7', '#92400e'] };
    const when = (d) => { if (!d) return ''; const t = new Date(d + 'T00:00:00'); return isNaN(t) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
    box.innerHTML = '<div style="font-size:12px;font-weight:800;letter-spacing:.06em;color:var(--navy);margin:16px 0 8px;">🎯 MY GOALS</div>' +
        (goals.length ? goals.map(g => {
            const st = g.status || 'Not started', c = tone[st] || ['#f1f5f9', '#475569'];
            const pct = Math.max(0, Math.min(100, parseFloat(g.progress) || 0));
            return `<div style="border:1px solid var(--gray-200);border-radius:10px;padding:10px 12px;margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
                    <div style="font-size:14px;font-weight:700;color:var(--navy);">${esc(g.title)}</div>
                    <span style="flex-shrink:0;font-size:11px;font-weight:700;border-radius:999px;padding:3px 9px;background:${c[0]};color:${c[1]};">${esc(st)}</span>
                </div>
                <div style="font-size:12px;color:var(--gray-500);margin-top:3px;">${esc([g.category, g.target ? 'Target: ' + when(g.target) : ''].filter(Boolean).join(' · '))}</div>
                <div style="display:flex;align-items:center;gap:8px;margin-top:8px;">
                    <div style="flex:1;height:6px;border-radius:999px;background:#e2e8f0;overflow:hidden;"><div style="width:${pct}%;height:100%;background:#2563eb;"></div></div>
                    <span style="font-size:11px;font-weight:700;color:var(--gray-500);">${pct}%</span>
                </div>
                ${g.notes ? `<div style="font-size:12.5px;color:var(--gray-600);margin-top:8px;white-space:pre-wrap;">${esc(g.notes)}</div>` : ''}
            </div>`;
        }).join('') : '<p style="font-size:12.5px;color:var(--gray-500);margin:0;">No goals have been set for you yet.</p>');
}
function closeAgentProfile() { document.getElementById('agentProfileModal')?.classList.remove('active'); }


// ── AI engine settings (admin) ─────────────────────────────────
async function openAiEngine() {
    if (!isAgentAdmin()) { alert('Only administrators can change the AI engine.'); return; }
    if (!window.UIBAI) { alert('The AI engine switch did not load. Reload the page.'); return; }
    const dev = UIBAI.deviceCfg(); const cfg = Object.assign({}, await UIBAI.agencyCfg(), dev || {});
    document.getElementById('aiEngine').value = cfg.engine || 'claude';
    document.getElementById('aiUrl').value = cfg.url || '';
    document.getElementById('aiModel').value = cfg.model || '';
    document.getElementById('aiVision').value = cfg.visionModel || '';
    document.getElementById('aiFallback').checked = cfg.fallback !== false;
    document.getElementById('aiScope').value = dev ? 'device' : 'agency';
    document.getElementById('aiTestResult').textContent = dev ? 'This device has its own setting.' : '';
    aiEngineToggle();
    document.getElementById('aiEngineModal').classList.add('active');
    refreshIcons();
}
function aiEngineToggle() { document.getElementById('aiOllamaFields').style.display = document.getElementById('aiEngine').value === 'ollama' ? '' : 'none'; }
function _aiEngineForm() {
    return { engine: document.getElementById('aiEngine').value, url: document.getElementById('aiUrl').value.trim() || UIBAI.DEFAULTS.url,
             model: document.getElementById('aiModel').value.trim() || UIBAI.DEFAULTS.model, visionModel: document.getElementById('aiVision').value.trim() || UIBAI.DEFAULTS.visionModel,
             fallback: document.getElementById('aiFallback').checked };
}
async function aiEngineTest() {
    const out = document.getElementById('aiTestResult'); out.style.color = ''; out.textContent = 'Connecting…';
    try {
        const models = await UIBAI.testOllama(document.getElementById('aiUrl').value.trim());
        document.getElementById('aiModelList').innerHTML = models.map(m => `<option value="${m.replace(/"/g, '&quot;')}">`).join('');
        out.style.color = '#166534';
        out.textContent = models.length ? `✓ Connected. Installed models: ${models.join(', ')}` : '✓ Connected, but no models are installed yet. Run: ollama pull llama3.1:8b';
    } catch (e) {
        out.style.color = '#991b1b';
        const url = document.getElementById('aiUrl').value.trim() || UIBAI.DEFAULTS.url;
        out.innerHTML = e.reason === 'origin'
            ? '✗ <b>Ollama is running but is blocking this website.</b><br>1. In PowerShell run: <code>setx OLLAMA_ORIGINS "' + location.origin + '"</code><br>2. Right-click the Ollama icon by the clock and choose <b>Quit Ollama</b>, then start Ollama again from the Start menu.<br>3. If Chrome shows a "local network access" prompt, choose <b>Allow</b>. Then press Test connection again.'
            : e.reason === 'http'
            ? '✗ Ollama answered with an error (' + e.message + '). Check the address: it should be ' + UIBAI.DEFAULTS.url + '.'
            : '✗ <b>Nothing is answering at ' + url + '.</b><br>1. Make sure Ollama is installed (ollama.com) and running: its llama icon should be by the clock.<br>2. Open <a href="' + url + '" target="_blank" rel="noopener">' + url + '</a> in a new tab. It should say "Ollama is running".<br>3. If that page works but this test still fails, click the icon left of the web address, set <b>Local network access</b> to Allow, reload and try again.';
    }
}
async function aiEngineSave() {
    const v = _aiEngineForm();
    try {
        if (document.getElementById('aiScope').value === 'device') UIBAI.saveDevice(v);
        else { await UIBAI.saveAgency(v); UIBAI.saveDevice(null); }
        if (window.UIBAudit) UIBAudit.log('ai_engine', v.engine, { scope: document.getElementById('aiScope').value, model: v.model, url: v.engine === 'ollama' ? v.url : '' });
        document.getElementById('aiEngineModal').classList.remove('active');
        alert('AI engine saved: ' + (v.engine === 'ollama' ? 'Ollama (' + v.model + ')' : 'Claude') + '.');
    } catch (e) { alert(e.message || e); }
}
function aiEngineClearDevice() { UIBAI.saveDevice(null); openAiEngine(); }
