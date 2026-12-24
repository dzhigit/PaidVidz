import app from '../server/app.js';

// Vercel Node function catch-all for /api/*; the frontend is served by Vite's
// static output while the same Express router powers local development.
export default app;
