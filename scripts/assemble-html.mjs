import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
export const PROFILE_MODAL_PARTIAL_TOKEN = "<!-- @html-partial:profile-modal -->";
export function assembleIndex(template, profileModal) {
  const occurrences = template.split(PROFILE_MODAL_PARTIAL_TOKEN).length - 1;
  if (occurrences !== 1) throw new Error("index template must contain exactly one profile-modal partial token");
  if (!profileModal.trim().startsWith('<div id="profileModal"') || !profileModal.trim().endsWith("</div>")) throw new Error("profile-modal partial must preserve the profileModal root element");
  return template.replace(PROFILE_MODAL_PARTIAL_TOKEN, profileModal);
}
export async function assembleIndexFile(rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const [template, profileModal] = await Promise.all([readFile(join(rootDirectory, "index.template.html"), "utf8"), readFile(join(rootDirectory, "partials", "profile-modal.html"), "utf8")]);
  const output = assembleIndex(template, profileModal);
  await writeFile(join(rootDirectory, "index.html"), output, "utf8");
  return output;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await assembleIndexFile(); process.stdout.write("HTML_PARTIALS_ASSEMBLED=profile-modal\\n"); }
  catch (error) { process.stderr.write("HTML_PARTIALS_ASSEMBLY_BLOCKED=" + error.message + "\\n"); process.exitCode = 1; }
}
