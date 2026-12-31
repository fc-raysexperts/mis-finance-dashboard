// The browser's side of the "Ex-Modules" tab: reads the saved module figures, and runs the "Refresh" (which the server does in short chunks).
// Same pattern as the other saved tabs: the page only ever reads the saved copy from the server; the nightly run (Vercel cron) keeps it fresh.

const URL_BASE = '/api/liveMetrics?org=exmod';
const wait = (ms) => new Promise(r => setTimeout(r, ms));

export async function peekExMod() {
  const r = await fetch(`${URL_BASE}&mode=peek`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Asks the server to read what is missing or old, chunk by chunk, until it says it is done.
// onProgress({ remaining, processed }) is called after each chunk. Returns { done, errors[], rateLimited, message }.
export async function refreshExModData(onProgress) {
  let stuck = 0;
  for (let round = 0; round < 60; round++) {
    let r, body = {};
    try {
      r = await fetch(`${URL_BASE}&mode=refresh&manual=1`, { cache: 'no-store' });
      body = await r.json().catch(() => ({}));
    } catch (e) {
      return { done: false, errors: [`could not reach the server (${e.message})`] };
    }
    if (body.tokenError) return { done: false, errors: ['the Zoho connection could not be opened'] };
    if (body.problem) return { done: false, errors: [body.problem] };
    if (r.status === 429 || body.rateLimited) return { done: false, rateLimited: true, message: body.message || 'Zoho asked for a pause - try again in a few minutes', errors: body.errors || [] };
    if (!r.ok) return { done: false, errors: [body.error || `HTTP ${r.status}`] };
    if (onProgress) onProgress({ remaining: body.remaining, processed: body.processed || [] });
    if (body.done) return { done: true, skipped: !!body.skipped, errors: body.errors || [] };
    if (body.skipped) { await wait(5000); if (++stuck > 12) return { done: false, errors: ['another refresh is still running - try again in a minute'] }; continue; }   // somebody else's run is in progress
    if (body.errors && body.errors.length && !(body.processed || []).length) return { done: false, errors: body.errors };
    await wait(800);
  }
  return { done: false, errors: ['stopped after many rounds - press Refresh again to continue'] };
}
