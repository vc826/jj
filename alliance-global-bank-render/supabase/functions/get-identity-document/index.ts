import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function simpleHash(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return `h${Math.abs(hash).toString(16)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceRoleKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Document review is unavailable" }, 500);

  let applicationId = "";
  let password = "";
  try {
    const payload = await req.json();
    applicationId = typeof payload.applicationId === "string" ? payload.applicationId : "";
    password = typeof payload.password === "string" ? payload.password : "";
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  if (!/^[0-9a-f-]{36}$/i.test(applicationId) || !password || password.length > 200) {
    return json({ error: "Enter the admin password to review this document." }, 400);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data: settings, error: settingsError } = await db
    .from("admin_settings")
    .select("admin_password_hash")
    .eq("id", 1)
    .maybeSingle();
  if (settingsError) return json({ error: "Could not verify admin access" }, 500);
  if (!settings?.admin_password_hash || settings.admin_password_hash === "seed" || settings.admin_password_hash !== simpleHash(password)) {
    return json({ error: "Admin password is incorrect." }, 401);
  }

  const { data: application, error: applicationError } = await db
    .from("account_applications")
    .select("identity_document_path,identity_document_name,identity_document_mime_type")
    .eq("id", applicationId)
    .maybeSingle();
  if (applicationError) return json({ error: "Could not load identity document" }, 500);
  if (!application?.identity_document_path) return json({ error: "No identity document is attached to this application." }, 404);

  const allowedTypes = new Set(["image/jpeg", "image/png", "application/pdf"]);
  if (!allowedTypes.has(application.identity_document_mime_type)) {
    return json({ error: "This document type cannot be previewed." }, 415);
  }

  const { data, error } = await db.storage
    .from("identity-documents")
    .createSignedUrl(application.identity_document_path, 120);
  if (error || !data?.signedUrl) return json({ error: "Could not create a secure document link" }, 500);

  return json({
    url: data.signedUrl,
    name: application.identity_document_name || "Identity document",
    mimeType: application.identity_document_mime_type,
    expiresIn: 120,
  });
});
