import app from '../../../server/app.js';

// Vercel Node function for /api/advertiser/moderation/* paths.
// The advertiser catch-all does not resolve deeper moderation routes in this Vite project.
export default app;
