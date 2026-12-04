import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const HTML_PARTIALS = Object.freeze({
  profileModal: { token: "<!-- @html-partial:profile-modal -->", root: '<div id="profileModal"' },
  groupCreateModal: { token: "<!-- @html-partial:group-create-modal -->", root: '<div id="groupModal"' },
  channelCreateModal: { token: "<!-- @html-partial:channel-create-modal -->", root: '<div id="channelModal"' },
  notificationsPanel: { token: "<!-- @html-partial:notifications-panel -->", root: '<section id="notificationsPanel"', end: "</section>" },
  userDirectoryPanel: { fragments: [
    { name: "filters", token: "<!-- @html-partial:user-directory-panel:filters -->", root: '<nav id="directoryFilters"', end: "</nav>" },
    { name: "results", token: "<!-- @html-partial:user-directory-panel:results -->", root: '<div id="directoryHelp"', end: "</button>" }
  ] }
});

function extractNamedFragment(partial, name) {
  const start = "<!-- @html-fragment:" + name + " -->";
  const end = "<!-- @html-fragment:end -->";
  if (partial.split(start).length - 1 !== 1) throw new Error("userDirectoryPanel fragment " + name + " must occur exactly once");
  if (partial.split(end).length - 1 !== 2) throw new Error("userDirectoryPanel must contain exactly two fragment end markers");
  const startAt = partial.indexOf(start) + start.length;
  const endAt = partial.indexOf(end, startAt);
  if (endAt < 0) throw new Error("userDirectoryPanel fragment " + name + " is missing its end marker");
  return partial.slice(startAt, endAt).trim();
}

export function assembleIndex(template, partials) {
  let output = template;
  for (const [name, definition] of Object.entries(HTML_PARTIALS)) {
    const partial = partials?.[name];
    if (definition.fragments) {
      if (typeof partial !== "string") throw new Error(name + " partial is missing");
      for (const item of definition.fragments) {
        const fragment = extractNamedFragment(partial, item.name);
        if (!fragment.startsWith(item.root) || !fragment.endsWith(item.end)) throw new Error(name + " fragment " + item.name + " has an invalid root boundary");
        if (output.split(item.token).length - 1 !== 1) throw new Error(name + " fragment token " + item.name + " must occur exactly once");
        output = output.replace(item.token, fragment);
      }
      if (/<!-- @html-fragment:/.test(partial.replace(/<!-- @html-fragment:(?:filters|results|end) -->/g, ""))) throw new Error(name + " contains an unresolved fragment marker");
      continue;
    }
    if (typeof partial !== "string" || !partial.trim().startsWith(definition.root) || !partial.trim().endsWith(definition.end || "</div>")) throw new Error(name + " partial is missing or does not preserve its root element");
    if (output.split(definition.token).length - 1 !== 1) throw new Error(name + " partial token must occur exactly once");
    output = output.replace(definition.token, partial);
  }
  if (/@html-partial:/.test(output)) throw new Error("unresolved HTML partial marker");
  return output;
}

export async function assembleIndexFile(rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const [template, profileModal, groupCreateModal, channelCreateModal, notificationsPanel, userDirectoryPanel] = await Promise.all([
    readFile(join(rootDirectory, "index.template.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "profile-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "group-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "channel-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "notifications-panel.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "user-directory-panel.html"), "utf8")
  ]);
  const output = assembleIndex(template, { profileModal, groupCreateModal, channelCreateModal, notificationsPanel, userDirectoryPanel });
  await writeFile(join(rootDirectory, "index.html"), output, "utf8");
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await assembleIndexFile(); process.stdout.write("HTML_PARTIALS_ASSEMBLED=profile,group-create,channel-create,notifications-panel,user-directory-panel\n"); }
  catch (error) { process.stderr.write("HTML_PARTIALS_ASSEMBLY_BLOCKED=" + error.message + "\n"); process.exitCode = 1; }
}
