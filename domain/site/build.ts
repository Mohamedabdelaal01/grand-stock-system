/** Identifies the running build: the deployed commit on Railway, BUILD_ID elsewhere. */
export function buildId(env: NodeJS.ProcessEnv = process.env): string {
  return (env.RAILWAY_GIT_COMMIT_SHA || env.BUILD_ID || "dev").slice(0, 12);
}

export const APP_NAME = "grand-stock";
