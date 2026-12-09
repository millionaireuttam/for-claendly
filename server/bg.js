/* Work that should finish after the response is sent (sending a confirmation, syncing to Supabase).
 * On Vercel the function is kept alive until it is done (waitUntil); locally it just runs. */
import { waitUntil } from '@vercel/functions';

export function background(task, label = 'background') {
  const p = Promise.resolve().then(task).catch((e) => console.warn(`[${label}]`, e?.message || e));
  try { waitUntil(p); } catch { /* not on Vercel */ }
  return p;
}
