import app from './app.js';
import { startScheduler } from './workflows.js';
import { startSupabaseSync } from './supabase.js';

const argPort = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const port = Number(argPort || process.env.PORT) || 4000;
app.listen(port, async () => {
  console.log(`Slotly API running on http://localhost:${port}`);
  await startScheduler();
  await startSupabaseSync();
});
