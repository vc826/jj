import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const BANK_NAME = "Alliance Global Bank";
const MAX_ATTEMPTS = 8;
const MAX_BATCH = 10;

type OutboxJob = {
  id: string;
  event_key: string;
  recipient: string;
  subject: string;
  message: string;
  status: "pending" | "processing" | "sent" | "failed";
  attempts: number;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function isValidEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizeFromEmail(value: string) {
  const displayAddress = value.match(/<([^<>\s]+@[^<>\s]+)>$/);
  const address = (displayAddress?.[1] || value).trim();
  return isValidEmail(address) ? address : "";
}

function retryDelay(attempts: number, retryAfter?: string | null) {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 86_400);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.min(Math.max(0, (date - Date.now()) / 1000), 86_400);
  }
  return Math.min(60 * 2 ** Math.max(0, attempts - 1), 3_600);
}

function emailHtml(subject: string, message: string) {
  const safeSubject = escapeHtml(subject);
  const safeMessage = escapeHtml(message).replaceAll("\n", "<br>");
  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#0a0c14;color:#e5e7eb;border-radius:16px;overflow:hidden;border:1px solid #1a1f2e;">
      <div style="background:linear-gradient(135deg,#d4a843,#b8860b);padding:28px 32px;text-align:center;">
        <div style="display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:12px;background:#0a0c14;margin-bottom:12px;font-size:24px;font-weight:800;color:#d4a843;">A</div>
        <h1 style="color:#0a0c14;margin:0;font-size:22px;font-weight:800;letter-spacing:0.05em;">${BANK_NAME}</h1>
        <p style="color:#0a0c14;margin:4px 0 0;font-size:11px;letter-spacing:0.15em;text-transform:uppercase;">Private Banking, Redefined</p>
      </div>
      <div style="padding:36px 32px;">
        <h2 style="color:#d4a843;margin:0 0 16px;font-size:18px;font-weight:700;">${safeSubject}</h2>
        <div style="color:#9ca3af;line-height:1.7;font-size:15px;margin:0 0 20px;">${safeMessage}</div>
        <div style="background:#11151f;border-radius:12px;padding:16px 20px;border:1px solid #1a1f2e;">
          <p style="color:#6b7280;font-size:13px;margin:0;line-height:1.6;"><strong style="color:#9ca3af;">Need help?</strong> Our support team is available to assist you with questions regarding your account.</p>
        </div>
        <hr style="border:none;border-top:1px solid #1a1f2e;margin:28px 0 20px;" />
        <div style="text-align:center;">
          <p style="color:#4b5563;font-size:12px;margin:0 0 8px;">This is an automated message from ${BANK_NAME}. Please do not reply to this email.</p>
          <p style="color:#4b5563;font-size:12px;margin:0;">&copy; 2026 ${BANK_NAME}. All rights reserved.</p>
        </div>
      </div>
    </div>
  `;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const resendApiKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const fromEmail = normalizeFromEmail((Deno.env.get("FROM_EMAIL") || "").trim());
  const adminEmail = (Deno.env.get("ADMIN_ALERT_EMAIL") || "").trim();

  if (!resendApiKey || !isValidEmail(fromEmail)) {
    return json({ error: "Email service is not configured", code: "EMAIL_NOT_CONFIGURED", retryable: true }, 503);
  }
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Alert queue is unavailable", code: "QUEUE_NOT_CONFIGURED" }, 500);
  }

  let requestedIds: string[] = [];
  let retryFailed = false;
  try {
    const payload = await req.json().catch(() => ({}));
    const validId = (value: unknown): value is string =>
      typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
    if (validId(payload.id)) requestedIds = [payload.id];
    if (Array.isArray(payload.ids)) {
      requestedIds = [...new Set(payload.ids.filter(validId))].slice(0, MAX_BATCH);
    }
    retryFailed = payload.retryFailed === true;
  } catch {
    // An empty body is valid and requests the oldest due alerts.
  }

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const updateJob = async (id: string, values: Record<string, unknown>) => {
    const { error } = await db.from("email_outbox").update(values).eq("id", id);
    if (error) console.error("Could not persist email queue update:", error.message);
    return error;
  };
  const now = new Date();
  let candidates: OutboxJob[] = [];

  if (requestedIds.length) {
    const { data, error } = await db
      .from("email_outbox")
      .select("id,event_key,recipient,subject,message,status,attempts")
      .in("id", requestedIds)
      .in("status", retryFailed ? ["pending", "processing", "failed"] : ["pending", "processing"])
      .lte("next_attempt_at", now.toISOString())
      .order("next_attempt_at", { ascending: true })
      .limit(MAX_BATCH);
    if (error) return json({ error: "Could not read alert queue", code: "QUEUE_READ_FAILED" }, 500);
    candidates = (data || []) as OutboxJob[];
  } else {
    const { data, error } = await db
      .from("email_outbox")
      .select("id,event_key,recipient,subject,message,status,attempts")
      .in("status", retryFailed ? ["pending", "processing", "failed"] : ["pending", "processing"])
      .lte("next_attempt_at", now.toISOString())
      .order("next_attempt_at", { ascending: true })
      .limit(MAX_BATCH);
    if (error) return json({ error: "Could not read alert queue", code: "QUEUE_READ_FAILED" }, 500);
    candidates = (data || []) as OutboxJob[];
  }

  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const candidate of candidates) {
    const claimedAt = new Date();
    const { data: claimed, error: claimError } = await db
      .from("email_outbox")
      .update({
        status: "processing",
        attempts: candidate.status === "failed" ? 1 : candidate.attempts + 1,
        next_attempt_at: new Date(claimedAt.getTime() + 5 * 60_000).toISOString(),
        updated_at: claimedAt.toISOString(),
      })
      .eq("id", candidate.id)
      .eq("status", candidate.status)
      .eq("attempts", candidate.attempts)
      .select("id,event_key,recipient,subject,message,status,attempts")
      .maybeSingle();

    if (claimError || !claimed) continue;
    const job = claimed as OutboxJob;
    const recipient = job.recipient === "__ADMIN__" ? adminEmail : job.recipient;

    if (!isValidEmail(recipient) || !job.subject || job.subject.length > 200 || !job.message || job.message.length > 10_000) {
      const updateError = await updateJob(job.id, {
        status: "failed",
        last_error: !isValidEmail(recipient) ? "Invalid recipient or missing admin alert address" : "Invalid alert content",
        updated_at: new Date().toISOString(),
      });
      results.push({ id: job.id, status: "failed", error: updateError ? "QUEUE_UPDATE_FAILED" : "INVALID_ALERT" });
      continue;
    }

    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": job.event_key,
        },
        body: JSON.stringify({
          from: `${BANK_NAME} <${fromEmail}>`,
          to: [recipient],
          subject: job.subject,
          html: emailHtml(job.subject, job.message),
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const raw = await response.text();
      let provider: { id?: unknown; name?: unknown; message?: unknown } = {};
      try { provider = JSON.parse(raw); } catch { /* Provider returned a non-JSON error. */ }

      if (response.ok && typeof provider.id === "string" && provider.id) {
        const updateError = await updateJob(job.id, {
          status: "sent",
          provider_id: provider.id,
          last_error: null,
          sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        results.push({ id: job.id, status: updateError ? "failed" : "sent", ...(updateError ? { error: "QUEUE_UPDATE_FAILED" } : {}) });
        continue;
      }

      const providerCode = typeof provider.name === "string" ? provider.name : "";
      const quotaExhausted = response.status === 429 && /quota/i.test(providerCode);
      const retryable = response.ok || response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
      const exhausted = job.attempts >= MAX_ATTEMPTS || !retryable || quotaExhausted;
      const delaySeconds = response.status === 429
        ? retryDelay(job.attempts, response.headers.get("Retry-After"))
        : retryDelay(job.attempts);
      const errorCode = response.ok
        ? "PROVIDER_ID_MISSING"
        : quotaExhausted
          ? "EMAIL_QUOTA_EXHAUSTED"
          : `PROVIDER_HTTP_${response.status}`;

      const updateError = await updateJob(job.id, {
        status: exhausted ? "failed" : "pending",
        last_error: errorCode,
        next_attempt_at: exhausted ? new Date().toISOString() : new Date(Date.now() + delaySeconds * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      });
      results.push({ id: job.id, status: exhausted ? "failed" : "queued", error: updateError ? "QUEUE_UPDATE_FAILED" : errorCode });
    } catch (error) {
      const exhausted = job.attempts >= MAX_ATTEMPTS;
      const delaySeconds = retryDelay(job.attempts);
      const updateError = await updateJob(job.id, {
        status: exhausted ? "failed" : "pending",
        last_error: error instanceof Error && error.name === "TimeoutError" ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE",
        next_attempt_at: exhausted ? new Date().toISOString() : new Date(Date.now() + delaySeconds * 1000).toISOString(),
        updated_at: new Date().toISOString(),
      });
      results.push({ id: job.id, status: exhausted ? "failed" : "queued", error: updateError ? "QUEUE_UPDATE_FAILED" : "PROVIDER_UNAVAILABLE" });
    }
  }

  return json({ success: true, processed: results.length, results });
});
