export function shouldBuildVercelDeployment(env = process.env) {
  const target = String(env.VERCEL_ENV || "");
  if (target === "preview") {
    return Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.BIZMIND_NONPROD_SUPABASE_HOST);
  }
  if (target === "production") {
    const deployedSha = String(env.VERCEL_GIT_COMMIT_SHA || "").toLowerCase();
    return env.BIZMIND_VERCEL_STANDBY_APPROVED === "true" &&
      env.VERCEL_GIT_COMMIT_REF === "main" &&
      /^[0-9a-f]{40}$/.test(deployedSha);
  }
  return false;
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const shouldBuild = shouldBuildVercelDeployment();
  process.stdout.write(shouldBuild
    ? "VERCEL_DEPLOYMENT_ALLOWED=owner-authorized main commit\n"
    : "VERCEL_DEPLOYMENT_SKIPPED=only an owner-authorized main commit or isolated preview may build\n");
  process.exitCode = shouldBuild ? 1 : 0;
}
