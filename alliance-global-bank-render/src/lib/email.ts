import { supabase } from '@/lib/supabase';

const RESEND_FUNCTION = 'send-email-alert';
const ADMIN_ALERT_EMAIL = (import.meta.env.VITE_ADMIN_ALERT_EMAIL as string | undefined)?.trim() || '';

export type EmailResult = {
  ok: boolean;
  id?: string;
  status?: 'sent' | 'queued' | 'failed' | 'skipped';
  error?: string;
};

const isValidEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

async function readFunctionError(error: unknown): Promise<string> {
  const candidate = error as { message?: string; context?: { json?: () => Promise<unknown> } };
  if (candidate.context?.json) {
    try {
      const body = await candidate.context.json() as { error?: unknown; code?: unknown };
      return [body.code, body.error].filter(Boolean).join(': ') || candidate.message || 'Email worker unavailable';
    } catch {
      // Fall back to the SDK error message.
    }
  }
  return candidate.message || 'Email worker unavailable';
}

async function normalizeEventKey(eventKey?: string): Promise<string> {
  if (eventKey && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventKey)) {
    return eventKey.toLowerCase();
  }
  if (!eventKey || eventKey.length > 200 || !crypto.subtle) return crypto.randomUUID();

  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventKey.trim())));
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
  // A deterministic, namespaced UUID prevents lifecycle events on one record from colliding.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function queueAlert(to: string, subject: string, message: string, eventKey?: string): Promise<EmailResult> {
  if ((!isValidEmail(to) && to !== '__ADMIN__') || !subject || subject.length > 200 || !message || message.length > 10_000) {
    return { ok: false, status: 'failed', error: 'Invalid email alert details.' };
  }

  const normalizedSubject = subject.trim();
  const normalizedMessage = message.trim();
  const normalizedEventKey = await normalizeEventKey(eventKey);
  const { data, error } = await supabase.from('email_outbox').insert({
    event_key: normalizedEventKey,
    recipient: to,
    subject: normalizedSubject,
    message: normalizedMessage,
    status: 'pending',
    attempts: 0,
  }).select('id').single();

  let queuedId = data?.id as string | undefined;
  let existingStatus: string | undefined;
  if (error?.code === '23505') {
    const { data: existing, error: existingError } = await supabase
      .from('email_outbox')
      .select('id, recipient, subject, message, status')
      .eq('event_key', normalizedEventKey)
      .maybeSingle();
    if (existingError || !existing) {
      return { ok: false, status: 'failed', error: existingError?.message || 'Alert already exists but could not be loaded.' };
    }
    if (existing.recipient !== to || existing.subject !== normalizedSubject || existing.message !== normalizedMessage) {
      // A database trigger may have queued the durable version first. The event
      // key is authoritative; keep that row instead of creating a second alert.
      console.warn('Using the durable alert already queued for this event key.');
    }
    queuedId = existing.id;
    existingStatus = existing.status;
    if (existingStatus === 'sent') return { ok: true, id: queuedId, status: 'sent' };
    if (existingStatus === 'failed') return { ok: false, id: queuedId, status: 'failed', error: 'Alert delivery failed. Retry it from the admin alert queue.' };
  } else if (error || !queuedId) {
    console.warn('Email alert could not be queued:', error?.message || 'Unknown queue error');
    return { ok: false, status: 'failed', error: error?.message || 'Alert queue insert failed.' };
  }

  try {
    const { data: result, error: invokeError } = await supabase.functions.invoke(RESEND_FUNCTION, {
      body: { id: queuedId },
    });
    if (invokeError) throw new Error(await readFunctionError(invokeError));
    if (result?.error) throw new Error(String(result.error));

    const jobResult = Array.isArray(result?.results) ? result.results.find((item: { id?: string }) => item.id === queuedId) : null;
    if (!jobResult) {
      return { ok: true, id: queuedId, status: 'queued', error: 'Alert is saved and waiting for its next retry.' };
    }
    const status = jobResult.status === 'sent' ? 'sent' : jobResult.status === 'failed' ? 'failed' : 'queued';
    return {
      ok: status !== 'failed',
      id: queuedId,
      status,
      error: jobResult.error ? String(jobResult.error) : undefined,
    };
  } catch (workerError) {
    console.warn('Email alert queued; worker unavailable:', workerError instanceof Error ? workerError.message : workerError);
    return { ok: true, id: queuedId, status: 'queued', error: 'Alert is saved in the retry queue.' };
  }
}

export async function notifyEmail(to: string, subject: string, message: string, eventKey?: string): Promise<EmailResult> {
  return queueAlert(to.trim(), subject.trim(), message.trim(), eventKey);
}

export async function notifyAdmin(subject: string, message: string, eventKey?: string): Promise<EmailResult> {
  return queueAlert(ADMIN_ALERT_EMAIL || '__ADMIN__', subject.trim(), message.trim(), eventKey);
}

export async function retryPendingEmailAlerts(retryFailed = false): Promise<EmailResult> {
  try {
    const now = new Date().toISOString();
    const statuses = retryFailed ? ['pending', 'processing', 'failed'] : ['pending', 'processing'];
    const { data: dueAlerts, error: queueError } = await supabase
      .from('email_outbox')
      .select('id')
      .in('status', statuses)
      .lte('next_attempt_at', now)
      .order('next_attempt_at', { ascending: true })
      .limit(10);

    if (queueError) {
      return { ok: false, status: 'queued', error: queueError.message };
    }
    if (!dueAlerts?.length) return { ok: true, status: 'skipped' };

    const requestedIds = dueAlerts.map((alert) => alert.id as string);
    const { data, error } = await supabase.functions.invoke(RESEND_FUNCTION, {
      body: { ids: requestedIds, retryFailed },
    });
    if (error) throw new Error(await readFunctionError(error));
    if (data?.error) throw new Error(String(data.error));

    const results = Array.isArray(data?.results)
      ? data.results as Array<{ id?: string; status?: string; error?: string }>
      : [];
    const sentCount = results.filter((item) => item.status === 'sent').length;
    const queuedCount = results.filter((item) => item.status === 'queued').length;
    const failed = results.find((item) => item.status === 'failed');
    const summary = `${sentCount} sent, ${queuedCount} queued, ${results.length - sentCount - queuedCount} failed.`;

    if (failed) {
      return { ok: false, status: 'failed', id: failed.id, error: `${summary} ${failed.error || ''}`.trim() };
    }
    if (sentCount === requestedIds.length) {
      return { ok: true, status: 'sent', id: requestedIds[0], error: summary };
    }
    return {
      ok: true,
      status: 'queued',
      id: results[0]?.id || requestedIds[0],
      error: results.length < requestedIds.length
        ? `${summary} Some alerts are being processed by another worker.`
        : summary,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Email worker unavailable';
    console.warn('Pending email alerts could not be processed:', message);
    return { ok: false, status: 'queued', error: message };
  }
}

export function emailResultMessage(result: EmailResult | null): string {
  if (!result) return '';
  if (result.status === 'sent') return 'Email alert accepted for delivery.';
  if (result.status === 'queued') return 'Email alert queued for retry.';
  if (result.status === 'skipped') return 'No email alerts are waiting for retry.';
  return 'Activity saved, but the email alert was not accepted for delivery.';
}
