import { cp, lstat, mkdir, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDeploymentConfig, renderDeploymentConfig } from "./generate-deployment-config.mjs";

const EXCLUDED_TOP_LEVEL = new Set([
  ".git", ".github", ".vercel", "node_modules", "dist", "supabase",
  "database", "docs", "tests", "scripts"
]);

export function resolveVercelDeploymentConfig(env = process.env) {
  const vercelEnvironment = String(env.VERCEL_ENV || "");
  if (vercelEnvironment === "preview") {
    return buildDeploymentConfig({ ...env, BIZMIND_DEPLOYMENT_TARGET: "preview" });
  }
  if (vercelEnvironment === "production") {
    if (env.BIZMIND_VERCEL_STANDBY_APPROVED !== "true") {
      throw new Error("Vercel production deployment is not owner-authorized.");
    }
    if (String(env.VERCEL_GIT_COMMIT_REF || "") !== "main") {
      throw new Error("Vercel production deployments are restricted to the main branch.");
    }
    const deployedSha = String(env.VERCEL_GIT_COMMIT_SHA || "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(deployedSha)) {
      throw new Error("Vercel production deployment requires a valid Git commit SHA.");
    }
    return buildDeploymentConfig({ ...env, BIZMIND_DEPLOYMENT_TARGET: "vercel-standby" });
  }
  throw new Error("Unsupported VERCEL_ENV; only isolated preview or owner-authorized main-branch production builds are allowed.");
}

function shouldCopyStaticFile(source, rootDirectory) {
  const relativePath = relative(rootDirectory, source);
  if (!relativePath) return true;
  const parts = relativePath.split(sep);
  if (EXCLUDED_TOP_LEVEL.has(parts[0])) return false;
  if (parts.some(part => /^\.env(?:\.|$)/.test(part))) return false;
  if (relativePath === "deployment-config.js" || relativePath === "vercel.json" ||
      relativePath === "README.md" || relativePath === ".gitignore" || relativePath === ".gitattributes") return false;
  return true;
}

async function assertSafeOutputPath(rootDirectory, outputDirectory, label) {
  const approvedRoot = resolve(rootDirectory, "dist");
  if (outputDirectory === approvedRoot || !outputDirectory.startsWith(approvedRoot + sep)) {
    throw new Error(label + " output must be contained inside the dedicated dist directory.");
  }

  // Reject existing symlink ancestors before any recursive cleanup can follow them.
  const relativeOutput = relative(approvedRoot, outputDirectory);
  let current = approvedRoot;
  for (const segment of relativeOutput.split(sep).filter(Boolean)) {
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(label + " output path must not traverse symbolic links.");
      if (!info.isDirectory()) throw new Error(label + " output path ancestors must be directories.");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    current = join(current, segment);
  }
  try {
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error(label + " output directory must not be a symbolic link.");
    if (!info.isDirectory()) throw new Error(label + " output path must be a directory.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

export async function buildVercelOutput(options = {}) {
  const env = options.env || process.env;
  const requestedRoot = resolve(options.rootDirectory || process.cwd());
  const rootDirectory = await realpath(requestedRoot);
  if (rootDirectory !== requestedRoot) throw new Error("Vercel source workspace must not be a symbolic link.");
  const outputDirectory = resolve(options.outputDirectory || join(rootDirectory, "dist", "vercel-static"));
  await assertSafeOutputPath(rootDirectory, outputDirectory, "Vercel");

  // Validate before creating output: invalid or missing environment never produces deployable output.
  const config = resolveVercelDeploymentConfig(env);
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(dirname(outputDirectory), { recursive: true });
  await mkdir(outputDirectory, { recursive: true });
  const entries = await readdir(rootDirectory, { withFileTypes: true });
  for (const entry of entries) {
    const source = join(rootDirectory, entry.name);
    if (!shouldCopyStaticFile(source, rootDirectory)) continue;
    await cp(source, join(outputDirectory, entry.name), {
      recursive: true,
      filter: item => shouldCopyStaticFile(item, rootDirectory)
    });
  }
  await writeFile(join(outputDirectory, "deployment-config.js"), renderDeploymentConfig(config), {
    encoding: "utf8",
    mode: 0o644
  });
  return { outputDirectory, target: config.target, supabaseHost: config.expectedSupabaseHost };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const result = await buildVercelOutput();
    process.stdout.write("VERCEL_STATIC_OUTPUT_READY=" + result.target + " host=" + result.supabaseHost + "\n");
  } catch (error) {
    process.stderr.write("VERCEL_STATIC_BUILD_BLOCKED=" + error.message + "\n");
    process.exitCode = 1;
  }
}
