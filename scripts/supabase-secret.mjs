// Creates the shared secret that lets this Slotly server call the `slotly-auth`
// Supabase Edge Function, saves it in .env (SUPABASE_FUNCTION_SECRET) if it isn't
// there yet, and prints the SHA-256 hash to put into the function before deploying.
//   node scripts/supabase-secret.mjs
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const envPath = new URL('../.env', import.meta.url);
let env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
let secret = env.match(/^SUPABASE_FUNCTION_SECRET=(.+)$/m)?.[1]?.trim();
if (!secret) {
  secret = randomBytes(32).toString('base64url');
  if (/^SUPABASE_FUNCTION_SECRET=\s*$/m.test(env)) env = env.replace(/^SUPABASE_FUNCTION_SECRET=\s*$/m, `SUPABASE_FUNCTION_SECRET=${secret}`);
  else env += `${env.endsWith('\n') || !env ? '' : '\n'}SUPABASE_FUNCTION_SECRET=${secret}\n`;
  writeFileSync(envPath, env);
  console.log('Saved a new SUPABASE_FUNCTION_SECRET in .env');
}
console.log(`SHA-256 for SECRET_SHA256 in supabase/functions/slotly-auth/index.ts:\n${createHash('sha256').update(secret).digest('hex')}`);
