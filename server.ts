import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paidVidzRouter } from './server/paidvidz.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.TURSO_URL) {
  throw new Error('TURSO_URL is required. PaidVidz does not start with a local demo database.');
}

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use('/api/advertiser', paidVidzRouter);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, database: 'shared-turso' });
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
  // API-only mode when the web application has not been built yet.
}

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`PaidVidz server listening on port ${port}`);
  console.log('Database: shared Turso');
});
