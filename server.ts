import app from './server/app.js';

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`PaidVidz API listening on port ${port}`);
  console.log(`Shared Turso: ${process.env.TURSO_URL ? 'configured' : 'not configured (fail-closed)'}`);
});
