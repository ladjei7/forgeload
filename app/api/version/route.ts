// The release artifact's identity, fixed when it is built (prerendered once, never computed per request): which
// commit it was built from, which deployment, and which Supabase project its client talks to. The CI smoke test
// checks it against the commit it expects and the database that environment must use (isolation).
export const dynamic = 'force-static';

export function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  return Response.json({
    app: 'forgeload',
    commit: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? 'local',
    ref: process.env.VERCEL_GIT_COMMIT_REF ?? null,
    environment: process.env.VERCEL_ENV ?? 'local',
    deployment: process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_URL ?? null,
    supabaseProject: url.replace(/^https?:\/\//, '').split('.')[0] || null,
    builtAt: new Date().toISOString(),
  });
}
