/* The Express app (all /api routes). index.js runs it as the local server; api/index.js runs it on Vercel. */
import express from 'express';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import publicRoutes from './routes-public.js';
import privateRoutes from './routes-private.js';
import accountRoutes from './routes-accounts.js';
import paymentRoutes from './routes-payments.js';
import cronRoutes from './routes-cron.js';
import whatsappRoutes, { webhookRouter } from './routes-whatsapp.js';

const app = express();
if (process.env.VERCEL) app.set('trust proxy', true); // real client IPs for the login log
// keep the raw body so the WhatsApp webhook signature can be verified
app.use(express.json({ limit: '1mb', verify: (req, res, buf) => { req.rawBody = buf; } }));

app.use('/api/public', publicRoutes);
app.use('/api', webhookRouter); // public: Meta calls it
app.use('/api', cronRoutes);    // public, but needs CRON_SECRET
app.use('/api', privateRoutes);
app.use('/api', accountRoutes);
app.use('/api', paymentRoutes);
app.use('/api', whatsappRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built React app (local server; on Vercel the CDN serves it)
const dist = process.env.CLIENT_DIST || join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(join(dist, 'index.html')) : next()));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

export default app;
