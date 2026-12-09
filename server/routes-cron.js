/* Cloud scheduler. Vercel functions can't keep a timer running, so a Supabase cron job
 * (pg_cron + pg_net) calls this every minute: it sends due workflow steps and retries
 * Supabase uploads. Protected by CRON_SECRET (sent as "Authorization: Bearer …"). */
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { processDueMessages, recoverStuck } from './workflows.js';
import { supabaseCronTick } from './supabase.js';

const r = Router();

const authorized = (req) => {
  const secret = process.env.CRON_SECRET || '';
  const got = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return secret.length >= 16 && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
};

async function tick(req, res) {
  if (!authorized(req)) return res.status(401).json({ error: 'Not authorized' });
  const started = Date.now();
  await recoverStuck(10 * 60000); // steps a timed-out function left half-done
  await processDueMessages();
  const supabase = await supabaseCronTick().catch((e) => ({ error: e.message }));
  res.json({ ok: true, ms: Date.now() - started, supabase });
}

r.get('/cron/tick', tick);
r.post('/cron/tick', tick);

export default r;
