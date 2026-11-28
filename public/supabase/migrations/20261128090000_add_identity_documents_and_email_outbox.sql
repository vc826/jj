-- Identity documents and durable email delivery queue.

ALTER TABLE account_applications
  ADD COLUMN IF NOT EXISTS identity_document_path text,
  ADD COLUMN IF NOT EXISTS identity_document_name text,
  ADD COLUMN IF NOT EXISTS identity_document_mime_type text,
  ADD COLUMN IF NOT EXISTS identity_document_size integer,
  ADD COLUMN IF NOT EXISTS identity_document_uploaded_at timestamptz;

ALTER TABLE account_applications
  DROP CONSTRAINT IF EXISTS account_applications_identity_mime_check;
ALTER TABLE account_applications
  ADD CONSTRAINT account_applications_identity_mime_check
  CHECK (identity_document_mime_type IS NULL OR identity_document_mime_type IN ('image/jpeg', 'image/png', 'application/pdf'));

ALTER TABLE account_applications
  DROP CONSTRAINT IF EXISTS account_applications_identity_size_check;
ALTER TABLE account_applications
  ADD CONSTRAINT account_applications_identity_size_check
  CHECK (identity_document_size IS NULL OR (identity_document_size > 0 AND identity_document_size <= 5242880));

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'identity-documents',
  'identity-documents',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'application/pdf'];

DROP POLICY IF EXISTS "identity_documents_insert" ON storage.objects;
CREATE POLICY "identity_documents_insert" ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'identity-documents');

-- Signup uses unguessable UUID object names. This limited DELETE policy lets the
-- browser clean up its own upload when the application insert fails.
DROP POLICY IF EXISTS "identity_documents_cleanup" ON storage.objects;
CREATE POLICY "identity_documents_cleanup" ON storage.objects
FOR DELETE TO anon, authenticated
USING (bucket_id = 'identity-documents' AND name LIKE 'applications/%');

-- Prevent concurrent duplicate pending applications while allowing reapplication
-- after a rejection.
CREATE UNIQUE INDEX IF NOT EXISTS account_applications_one_pending_per_email
  ON account_applications (lower(email))
  WHERE status = 'pending';

-- Documents are intentionally not readable by browser clients. A service-role
-- Edge Function verifies the admin password and returns a short-lived signed URL.

CREATE TABLE IF NOT EXISTS email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key uuid NOT NULL UNIQUE,
  recipient text NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  provider_id text,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS email_outbox_due_idx
  ON email_outbox (status, next_attempt_at)
  WHERE status IN ('pending', 'processing');

ALTER TABLE email_outbox ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON email_outbox TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_outbox TO service_role;

DROP POLICY IF EXISTS "email_outbox_insert" ON email_outbox;
CREATE POLICY "email_outbox_insert" ON email_outbox
  FOR INSERT TO anon, authenticated
  WITH CHECK (status = 'pending' AND attempts = 0 AND next_attempt_at <= now());

DROP POLICY IF EXISTS "email_outbox_select" ON email_outbox;
CREATE POLICY "email_outbox_select" ON email_outbox
  FOR SELECT TO anon, authenticated
  USING (true);
