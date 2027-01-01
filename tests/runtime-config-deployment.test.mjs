import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildVercelOutput, resolveVercelDeploymentConfig } from "../scripts/build-vercel.mjs";

const publicKey = "sb_publishable_test_key_material_long_enough";
const previewHost = "isolated-preview-project.supabase.co";
const previewEnv = {
  VERCEL_ENV: "preview",
  SUPABASE_URL: "https://" + previewHost,
  SUPABASE_ANON_KEY: publicKey,
  BIZMIND_NONPROD_SUPABASE_HOST: previewHost
};
const productionSha = "a".repeat(40);
const productionEnv = {
  VERCEL_ENV: "production",
  VERCEL_GIT_COMMIT_REF: "main",
  VERCEL_GIT_COMMIT_SHA: productionSha,
  SUPABASE_URL: "https://lvkeohpuucuklagvwpnq.supabase.co",
  SUPABASE_ANON_KEY: publicKey,
  BIZMIND_VERCEL_STANDBY_APPROVED: "true"
};

test("Vercel Preview requires an explicitly allowlisted non-production Supabase project", () => {
  assert.equal(resolveVercelDeploymentConfig(previewEnv).target, "preview");
  assert.throws(() => resolveVercelDeploymentConfig({ VERCEL_ENV: "preview" }), /SUPABASE_URL and SUPABASE_ANON_KEY are required/);
  assert.throws(() => resolveVercelDeploymentConfig({
    ...previewEnv,
    SUPABASE_URL: "https://lvkeohpuucuklagvwpnq.supabase.co",
    BIZMIND_NONPROD_SUPABASE_HOST: "lvkeohpuucuklagvwpnq.supabase.co"
  }), /non-production Supabase allowlist/);
});

test("Vercel Production accepts each owner-authorized main commit without a stale SHA pin", () => {
  assert.throws(() => resolveVercelDeploymentConfig({ ...productionEnv, BIZMIND_VERCEL_STANDBY_APPROVED: "false" }), /owner-authorized/);
  assert.throws(() => resolveVercelDeploymentConfig({ ...productionEnv, VERCEL_GIT_COMMIT_REF: "feature/test" }), /main branch/);
  assert.throws(() => resolveVercelDeploymentConfig({ ...productionEnv, VERCEL_GIT_COMMIT_SHA: "not-a-commit-sha" }), /valid Git commit SHA/);
  assert.equal(resolveVercelDeploymentConfig(productionEnv).target, "vercel-standby");
});

test("Vercel Git deployments are enabled only for main to preserve the Hobby deployment quota", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(config.git.deploymentEnabled, { "*": false, main: true });
  assert.equal(config.ignoreCommand, "node scripts/ignore-vercel-deployment.mjs");
});

test("Vercel CLI ignore gate allows only an owner-authorized main production commit", () => {
  const script = new URL("../scripts/ignore-vercel-deployment.mjs", import.meta.url);
  const baseEnv = {
    PATH: process.env.PATH || "",
    VERCEL_ENV: "production",
    VERCEL_GIT_COMMIT_REF: "main",
    VERCEL_GIT_COMMIT_SHA: productionSha
  };
  const runGate = env => spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...baseEnv, ...env }
  });

  const missingApproval = runGate({});
  assert.equal(missingApproval.status, 0);
  assert.match(missingApproval.stdout, /VERCEL_DEPLOYMENT_SKIPPED/);

  const nonMainBranch = runGate({
    BIZMIND_VERCEL_STANDBY_APPROVED: "true",
    VERCEL_GIT_COMMIT_REF: "feature/test"
  });
  assert.equal(nonMainBranch.status, 0);
  assert.match(nonMainBranch.stdout, /VERCEL_DEPLOYMENT_SKIPPED/);

  const authorizedMainCommit = runGate({ BIZMIND_VERCEL_STANDBY_APPROVED: "true" });
  assert.equal(authorizedMainCommit.status, 1);
  assert.match(authorizedMainCommit.stdout, /VERCEL_DEPLOYMENT_ALLOWED/);
});

test("Vercel development or unknown build contexts fail closed", () => {
  assert.throws(() => resolveVercelDeploymentConfig({ VERCEL_ENV: "development" }), /Unsupported VERCEL_ENV/);
  assert.throws(() => resolveVercelDeploymentConfig({}), /Unsupported VERCEL_ENV/);
});

test("Vercel output replaces the checked-in production config and excludes source-only files", async () => {
  const root = await mkdtemp(join(tmpdir(), "bizmind-vercel-build-"));
  const output = join(root, "dist", "vercel-static");
  try {
    await mkdir(join(root, "modules"), { recursive: true });
    await mkdir(join(root, "supabase", "migrations"), { recursive: true });
    await writeFile(join(root, "index.html"), "<script src='./deployment-config.js'></script>");
    await writeFile(join(root, "deployment-config.js"), "PRODUCTION_CONFIG_SENTINEL");
    await writeFile(join(root, "modules", "runtime-config.js"), "runtime");
    await writeFile(join(root, "supabase", "migrations", "private.sql"), "source-only");
    await writeFile(join(root, ".env"), "must-not-copy");
    const result = await buildVercelOutput({ env: previewEnv, rootDirectory: root, outputDirectory: output });
    const generated = await readFile(join(output, "deployment-config.js"), "utf8");
    assert.equal(result.target, "preview");
    assert.match(generated, /"target":"preview"/);
    assert.ok(generated.includes(previewHost));
    assert.doesNotMatch(generated, /PRODUCTION_CONFIG_SENTINEL/);
    assert.equal(existsSync(join(output, "index.html")), true);
    assert.equal(existsSync(join(output, "modules", "runtime-config.js")), true);
    assert.equal(existsSync(join(output, "supabase")), false);
    assert.equal(existsSync(join(output, ".env")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Vercel build refuses to clean directories outside the dedicated dist root", async () => {
  const root = await mkdtemp(join(tmpdir(), "bizmind-vercel-unsafe-output-"));
  const protectedFile = join(root, "docs", "keep.txt");
  try {
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(protectedFile, "must survive");
    await assert.rejects(
      buildVercelOutput({ env: previewEnv, rootDirectory: root, outputDirectory: join(root, "docs") }),
      /contained inside the dedicated dist directory/
    );
    assert.equal(await readFile(protectedFile, "utf8"), "must survive");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("Vercel build rejects symlinked dist and output ancestors without touching their targets", async () => {
  const root = await mkdtemp(join(tmpdir(), "bizmind-vercel-symlink-output-"));
  const protectedDirectory = join(root, "docs");
  const protectedFile = join(protectedDirectory, "keep.txt");
  try {
    await mkdir(protectedDirectory, { recursive: true });
    await writeFile(protectedFile, "must survive");
    await symlink(protectedDirectory, join(root, "dist"));
    await assert.rejects(
      buildVercelOutput({ env: previewEnv, rootDirectory: root, outputDirectory: join(root, "dist", "vercel-static") }),
      /symbolic links/
    );
    assert.equal(await readFile(protectedFile, "utf8"), "must survive");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Vercel ignore gate skips Preview without isolated credentials and Production without main authorization", async () => {
  const { shouldBuildVercelDeployment } = await import("../scripts/ignore-vercel-deployment.mjs");
  assert.equal(shouldBuildVercelDeployment({ VERCEL_ENV: "preview" }), false);
  assert.equal(shouldBuildVercelDeployment({
    VERCEL_ENV: "preview",
    SUPABASE_URL: "https://isolated-preview-project.supabase.co",
    SUPABASE_ANON_KEY: publicKey,
    BIZMIND_NONPROD_SUPABASE_HOST: "isolated-preview-project.supabase.co"
  }), true);
  assert.equal(shouldBuildVercelDeployment({ ...productionEnv, BIZMIND_VERCEL_STANDBY_APPROVED: "false" }), false);
  assert.equal(shouldBuildVercelDeployment({ ...productionEnv, VERCEL_GIT_COMMIT_REF: "feature/test" }), false);
  assert.equal(shouldBuildVercelDeployment(productionEnv), true);
});
