import express from 'express';
import { paidVidzAuthRouter, paidVidzRouter } from './paidvidz.js';

export const app = express();

app.use(express.json({ limit: '256kb' }));
app.use('/api/auth', paidVidzAuthRouter);
app.use('/api/advertiser', paidVidzRouter);

app.get('/api/health', (_req, res) => {
  const configured = Boolean(process.env.TURSO_URL && process.env.TURSO_AUTH_TOKEN);
  const sessionConfigured = Boolean(process.env.PAIDVIDZ_SESSION_SECRET && process.env.PAIDVIDZ_SESSION_SECRET.length >= 32);
  const moderationConfigured = Boolean(process.env.PAIDVIDZ_MODERATOR_TOKEN && process.env.PAIDVIDZ_MODERATOR_TOKEN.length >= 32);
  res.json({
    ok: true,
    storage: configured ? 'configured' : 'unavailable',
    authentication: sessionConfigured ? 'configured' : 'unavailable',
    moderation: moderationConfigured ? 'configured' : 'unavailable',
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

export default app;
