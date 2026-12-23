import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paidVidzAuthRouter, paidVidzRouter } from './server/paidvidz.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '256kb' }));
app.use('/api/auth', paidVidzAuthRouter);
app.use('/api/advertiser', paidVidzRouter);

app.get('/api/health', (_req, res) => {
  const configured = Boolean(process.env.TURSO_URL && process.env.TURSO_AUTH_TOKEN);
  const sessionConfigured = Boolean(process.env.PAIDVIDZ_SESSION_SECRET && process.env.PAIDVIDZ_SESSION_SECRET.length >= 32);
  res.json({
    ok: true,
    storage: configured ? 'configured' : 'unavailable',
    authentication: sessionConfigured ? 'configured' : 'unavailable',
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

const distDir = path.join(__dirname, 'dist');
try {
  await fs.access(distDir);
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} catch {
  // API-only mode when the frontend has not been built yet.
}

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`PaidVidz server listening on port ${port}`);
  console.log(`Shared Turso: ${process.env.TURSO_URL ? 'configured' : 'not configured (fail-closed)'}`);
});
