import app from '../../server/app.js';

// Vercel Node function for nested /api/auth/* paths.
// The root api/[...path].ts entrypoint only handles a single path segment
// in this non-Next.js Vite project, so auth routes need their own directory.
export default app;
