import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const HTML_PARTIALS = Object.freeze({
  profileModal: { token: "<!-- @html-partial:profile-modal -->", root: '<div id="profileModal"' },
  groupCreateModal: { token: "<!-- @html-partial:group-create-modal -->", root: '<div id="groupModal"' },
  channelCreateModal: { token: "<!-- @html-partial:channel-create-modal -->", root: '<div id="channelModal"' },
  notificationsPanel: { token: "<!-- @html-partial:notifications-panel -->", root: '<section id="notificationsPanel"', end: "</section>" }
});

export function assembleIndex(template, partials) {
  let output = template;
  for (const [name, definition] of Object.entries(HTML_PARTIALS)) {
    const partial = partials?.[name];
    if (typeof partial !== "string" || !partial.trim().startsWith(definition.root) || !partial.trim().endsWith(definition.end || "</div>")) {
      throw new Error(name + " partial is missing or does not preserve its root element");
    }
    const occurrences = output.split(definition.token).length - 1;
    if (occurrences !== 1) throw new Error(name + " partial token must occur exactly once");
    output = output.replace(definition.token, partial);
  }
  if (/@html-partial:/.test(output)) throw new Error("unresolved HTML partial marker");
  return output;
}

export async function assembleIndexFile(rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const [template, profileModal, groupCreateModal, channelCreateModal, notificationsPanel] = await Promise.all([
    readFile(join(rootDirectory, "index.template.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "profile-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "group-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "channel-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "notifications-panel.html"), "utf8")
  ]);
  const output = assembleIndex(template, { profileModal, groupCreateModal, channelCreateModal, notificationsPanel });
  await writeFile(join(rootDirectory, "index.html"), output, "utf8");
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await assembleIndexFile(); process.stdout.write("HTML_PARTIALS_ASSEMBLED=profile,group-create,channel-create,notifications-panel\n"); }
  catch (error) { process.stderr.write("HTML_PARTIALS_ASSEMBLY_BLOCKED=" + error.message + "\n"); process.exitCode = 1; }
}
