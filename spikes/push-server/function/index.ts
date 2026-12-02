// Phase 0 spike (check 11): send one due reminder as a Web Push message.
// Called by pg_cron through pg_net with {"reminder_id": n} and a shared-secret
// header. The function claims the reminder atomically, sends the push, and
// writes the timings back. Local only: verify_jwt is off for this spike and a
// runtime guard refuses to run outside the local stack (see ADR 0012).
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const VAPID_PUBLIC = Deno.env.get("COPIBUS_VAPID_PUBLIC") ?? "";
const VAPID_PRIVATE = Deno.env.get("COPIBUS_VAPID_PRIVATE") ?? "";
const DISPATCH_SECRET = Deno.env.get("COPIBUS_SPIKE_SECRET") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUBJECT = "https://github.com/thierryvm/copibus";
const APPLE_HOST = /(^|\.)push\.apple\.com$/;

// The local stack reaches its API through the "kong" container. Anywhere else,
// this spike must not run.
function isLocalStack(): boolean {
  try {
    return new URL(SUPABASE_URL).hostname === "kong";
  } catch {
    return false;
  }
}

// Constant-time comparison of two strings (same length required).
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length || b.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Only an https endpoint on Apple's push service, default port.
function isApplePushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && u.port === "" && APPLE_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

// The spike schema is exposed to the API (config.toml) for the service role only.
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  db: { schema: "spike_push" },
  auth: { persistSession: false },
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Claimed = { label: string; endpoint: string; p256dh: string; auth: string };

Deno.serve(async (req) => {
  const receivedAt = new Date();
  if (!isLocalStack()) return json(503, { error: "local only" });
  if (req.method !== "POST") return json(405, { error: "method" });
  if (!sameSecret(req.headers.get("x-spike-secret") ?? "", DISPATCH_SECRET)) {
    return json(401, { error: "unauthorized" });
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json(500, { error: "vapid keys not set" });

  let id: number;
  try {
    const body = await req.json();
    id = Number(body?.reminder_id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("bad id");
  } catch {
    return json(400, { error: "reminder_id" });
  }

  // Atomic claim: only one caller can get a given reminder.
  const { data, error } = await db.rpc("claim_reminder", { p_id: id });
  if (error) {
    console.error("claim failed:", error.code);
    return json(500, { error: "db" });
  }
  const r = (Array.isArray(data) ? data[0] : data) as Claimed | undefined;
  if (!r) return json(404, { error: "no pending reminder" });
  if (!isApplePushEndpoint(r.endpoint)) return json(400, { error: "endpoint" });

  webpush.setVapidDetails(SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  const payload = JSON.stringify({
    title: "Copibus banc",
    body: `Test push : ${r.label}`,
    label: r.label,
    sentAt: Date.now(),
  });

  const sendAt = new Date();
  let status = 0;
  let pushDate: string | null = null;
  try {
    const res = await webpush.sendNotification(
      { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
      payload,
      { TTL: 600, urgency: "high" },
    );
    status = res.statusCode;
    pushDate = res.headers?.["date"] ?? null;
  } catch (e) {
    status = (e as { statusCode?: number }).statusCode ?? 0;
  }
  const answeredAt = new Date();

  const ok = status >= 200 && status < 300;
  const { error: upErr } = await db.from("reminder").update({
    received_at: receivedAt.toISOString(),
    send_at: sendAt.toISOString(),
    answered_at: answeredAt.toISOString(),
    push_status: status,
    push_date: pushDate,
    sent_at: ok ? answeredAt.toISOString() : null,
  }).eq("id", id);
  if (upErr) console.error("update failed:", upErr.code);

  // Only the status is returned: the endpoint is a capability.
  return json(ok ? 200 : 502, { status });
});
