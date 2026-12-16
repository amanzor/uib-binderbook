// ============================================================
//  claude-readonly — a READ-ONLY door into app_store for Claude.
//  ------------------------------------------------------------
//  • GET only. There is no code here that writes, changes or deletes.
//  • Requires the secret CLAUDE_READONLY_KEY in the "x-readonly-key"
//    header. Change or delete that secret to cut access instantly.
//  • Never returns hr_store (SSNs, HR files) — it only reads app_store.
//  • Never returns login/security rows (agent passwords, permissions,
//    security settings, admin logs), and strips any field that looks
//    like an SSN, password or token from everything else.
//
//  Usage:
//    GET /functions/v1/claude-readonly            → list of keys + sizes
//    GET /functions/v1/claude-readonly?key=amsBook → one row's value
// ============================================================

const BLOCKED_KEY = /cred|secret|password|passwd|token|security|perm|adminlog|mfa|auth|apikey|aisettings/i;
const BLOCKED_FIELD = /^(ssn|ssn4|socialsecurity|social_security|sin|password|passwd|pass|pwd|pin|token|secret|apikey|api_key|dob_ssn|taxid|tin|ein_full|bankaccount|routing|accountnumber)$/i;

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 40 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    out[k] = BLOCKED_FIELD.test(k.replace(/[\s-]/g, "")) ? "[removed]" : scrub(x, depth + 1);
  }
  return out;
}

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method !== "GET") return json({ error: "read-only" }, 405);
  const want = Deno.env.get("CLAUDE_READONLY_KEY") || "";
  if (want.length < 32) return json({ error: "CLAUDE_READONLY_KEY is not set (or shorter than 32 characters)" }, 503);
  if (!same(req.headers.get("x-readonly-key") || "", want)) return json({ error: "not allowed" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!, srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const h = { apikey: srv, authorization: `Bearer ${srv}` };
  const key = new URL(req.url).searchParams.get("key");

  if (!key) {
    const r = await fetch(`${url}/rest/v1/app_store?select=key,updated_at&order=key`, { headers: h });
    if (!r.ok) return json({ error: "read failed " + r.status }, 502);
    const rows = (await r.json()) as { key: string; updated_at: string }[];
    return json({ keys: rows.filter((x) => !BLOCKED_KEY.test(x.key)) });
  }
  if (BLOCKED_KEY.test(key)) return json({ error: "this row is private" }, 403);
  const r = await fetch(`${url}/rest/v1/app_store?select=key,value,updated_at&key=eq.${encodeURIComponent(key)}`, { headers: h });
  if (!r.ok) return json({ error: "read failed " + r.status }, 502);
  const rows = (await r.json()) as { key: string; value: unknown; updated_at: string }[];
  if (!rows.length) return json({ error: "not found" }, 404);
  return json({ key: rows[0].key, updated_at: rows[0].updated_at, value: scrub(rows[0].value) });
});
