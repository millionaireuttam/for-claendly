import express from 'express';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import publicRoutes from './routes-public.js';
import privateRoutes from './routes-private.js';
import accountRoutes from './routes-accounts.js';
import whatsappRoutes, { webhookRouter } from './routes-whatsapp.js';
import { startScheduler } from './workflows.js';
import { startSupabaseSync } from './supabase.js';

const app = express();
// keep the raw body so the WhatsApp webhook signature can be verified
app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { req.rawBody = buf; } }));

app.use('/api/public', publicRoutes);
app.use('/api', webhookRouter); // public: Meta calls it
app.use('/api', privateRoutes);
app.use('/api', accountRoutes);
app.use('/api', whatsappRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built React app in production (npm run build)
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(join(dist, 'index.html')) : next()));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

const argPort = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const port = Number(argPort || process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`Slotly API running on http://localhost:${port}`);
  startScheduler();
  startSupabaseSync();
});
