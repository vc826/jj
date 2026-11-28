const workerUrl = (process.env.SUPABASE_EMAIL_WORKER_URL || '').trim();

if (!workerUrl) {
  console.error('SUPABASE_EMAIL_WORKER_URL is required.');
  process.exit(1);
}

try {
  const url = new URL(workerUrl);
  if (url.protocol !== 'https:') throw new Error('The worker URL must use HTTPS.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Invalid worker URL.');
  process.exit(1);
}

try {
  const response = await fetch(workerUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true) {
    throw new Error(result.error || `Worker returned HTTP ${response.status}.`);
  }
  console.log(`Email worker processed ${Number(result.processed) || 0} alert(s).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Email worker failed.');
  process.exit(1);
}
