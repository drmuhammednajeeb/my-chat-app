import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const HTML_PARTIALS = Object.freeze({
  profileModal: { token: "<!-- @html-partial:profile-modal -->", root: '<div id="profileModal"' },
  groupCreateModal: { token: "<!-- @html-partial:group-create-modal -->", root: '<div id="groupModal"' },
  channelCreateModal: { token: "<!-- @html-partial:channel-create-modal -->", root: '<div id="channelModal"' },
  teamDashboard: { token: "<!-- @html-partial:team-dashboard -->", root: '<section id="teamDashboard"', end: "</section>" },
  notificationsPanel: { token: "<!-- @html-partial:notifications-panel -->", root: '<section id="notificationsPanel"', end: "</section>" },
  chatSearchPanel: { token: "<!-- @html-partial:chat-search-panel -->", root: '<div id="chatSearchPanel"', end: "</div>" },
  pinnedBanner: { token: "<!-- @html-partial:pinned-banner -->", root: '<div id="pinnedBanner"', end: "</div>" },
  diagnosticsPanel: { token: "<!-- @html-partial:diagnostics-panel -->", root: '<aside id="diagnosticsPanel"', end: "</aside>" },
  statusPage: { token: "<!-- @html-partial:status-page -->", root: '<section id="statusPage"', end: "</section>" },
  userDirectoryPanel: { fragments: [
    { name: "filters", token: "<!-- @html-partial:user-directory-panel:filters -->", root: '<nav id="directoryFilters"', end: "</nav>" },
    { name: "results", token: "<!-- @html-partial:user-directory-panel:results -->", root: '<label class="directory-searchbox hidden"', end: "</button>" }
  ] }
});

function countOccurrences(source, token) {
  return source.split(token).length - 1;
}

function replaceExactlyOnce(source, token, replacement, label) {
  const occurrences = countOccurrences(source, token);
  if (occurrences !== 1) throw new Error(label + " must occur exactly once (found " + occurrences + ")");
  const index = source.indexOf(token);
  return source.slice(0, index) + replacement + source.slice(index + token.length);
}

function extractNamedFragments(partial, definition) {
  if (typeof partial !== "string") throw new Error("userDirectoryPanel partial is missing");
  const endMarker = "<!-- @html-fragment:end -->";
  const expectedMarkers = definition.fragments.flatMap(fragment => [
    "<!-- @html-fragment:" + fragment.name + " -->",
    endMarker
  ]);
  for (const fragmentDefinition of definition.fragments) {
    const startMarker = "<!-- @html-fragment:" + fragmentDefinition.name + " -->";
    if (countOccurrences(partial, startMarker) !== 1) {
      throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " start marker must occur exactly once");
    }
  }
  if (countOccurrences(partial, endMarker) !== definition.fragments.length) {
    throw new Error("userDirectoryPanel must contain exactly " + definition.fragments.length + " fragment end markers");
  }

  let markerCursor = 0;
  for (const marker of expectedMarkers) {
    const markerAt = partial.indexOf(marker, markerCursor);
    if (markerAt < 0) {
      throw new Error("userDirectoryPanel fragment markers are missing or out of order");
    }
    markerCursor = markerAt + marker.length;
  }

  let cursor = 0;
  const extracted = new Map();

  for (const fragmentDefinition of definition.fragments) {
    const startMarker = "<!-- @html-fragment:" + fragmentDefinition.name + " -->";
    const startCount = countOccurrences(partial, startMarker);
    if (startCount !== 1) {
      throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " start marker must occur exactly once");
    }
    if (countOccurrences(partial, endMarker) !== definition.fragments.length) {
      throw new Error("userDirectoryPanel must contain exactly " + definition.fragments.length + " fragment end markers");
    }

    const startAt = partial.indexOf(startMarker);
    if (startAt < cursor) {
      throw new Error("userDirectoryPanel fragment markers are out of order");
    }
    const contentStart = startAt + startMarker.length;
    const endAt = partial.indexOf(endMarker, contentStart);
    if (endAt < 0) {
      throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " is missing its end marker");
    }

    let content = partial.slice(contentStart, endAt);
    if (content.startsWith("\r\n")) content = content.slice(2);
    else if (content.startsWith("\n") || content.startsWith("\r")) content = content.slice(1);
    else throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " must start on the line after its marker");
    if (content.endsWith("\r\n")) content = content.slice(0, -2);
    else if (content.endsWith("\n") || content.endsWith("\r")) content = content.slice(0, -1);
    else throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " must end on the line before its marker");

    if (!content.trimStart().startsWith(fragmentDefinition.root) ||
        !content.trimEnd().endsWith(fragmentDefinition.end)) {
      throw new Error("userDirectoryPanel fragment " + fragmentDefinition.name + " has an invalid root boundary");
    }
    extracted.set(fragmentDefinition.name, content);
    cursor = endAt + endMarker.length;
  }

  const allowedMarkers = new Set(expectedMarkers);
  const markerPattern = /<!-- @html-fragment:[^>]+ -->/g;
  for (const match of partial.matchAll(markerPattern)) {
    if (!allowedMarkers.has(match[0])) {
      throw new Error("userDirectoryPanel contains an unknown fragment marker");
    }
  }
  if (countOccurrences(partial, "<!-- @html-fragment:") !== expectedMarkers.length) {
    throw new Error("userDirectoryPanel contains missing or duplicate fragment markers");
  }
  return extracted;
}

export function assembleIndex(template, partials) {
  let output = template;
  for (const [name, definition] of Object.entries(HTML_PARTIALS)) {
    const partial = partials?.[name];
    if (definition.fragments) {
      const fragments = extractNamedFragments(partial, definition);
      for (const fragmentDefinition of definition.fragments) {
        const fragment = fragments.get(fragmentDefinition.name);
        const token = fragmentDefinition.token;
        output = replaceExactlyOnce(
          output,
          token,
          fragment,
          name + " fragment token " + fragmentDefinition.name
        );
      }
      continue;
    }

    const expectedEnd = definition.end || "</div>";
    if (typeof partial !== "string" ||
        !partial.trimStart().startsWith(definition.root) ||
        !partial.trimEnd().endsWith(expectedEnd)) {
      throw new Error(name + " partial is missing or does not preserve its root element");
    }
    output = replaceExactlyOnce(output, definition.token, partial, name + " partial token");
  }

  if (/@html-(?:partial|fragment):/.test(output)) {
    throw new Error("unresolved HTML partial or fragment marker");
  }
  return output;
}

export async function assembleIndexFile(rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const [template, profileModal, groupCreateModal, channelCreateModal, notificationsPanel, chatSearchPanel, pinnedBanner, userDirectoryPanel, teamDashboard, diagnosticsPanel, statusPage] = await Promise.all([
    readFile(join(rootDirectory, "index.template.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "profile-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "group-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "channel-create-modal.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "notifications-panel.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "chat-search-panel.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "pinned-banner.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "user-directory-panel.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "team-dashboard.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "diagnostics-panel.html"), "utf8"),
    readFile(join(rootDirectory, "partials", "status-page.html"), "utf8")
  ]);
  const output = assembleIndex(template, { profileModal, groupCreateModal, channelCreateModal, notificationsPanel, chatSearchPanel, pinnedBanner, userDirectoryPanel, teamDashboard, diagnosticsPanel, statusPage });
  await writeFile(join(rootDirectory, "index.html"), output, "utf8");
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { await assembleIndexFile(); process.stdout.write("HTML_PARTIALS_ASSEMBLED=profile,group-create,channel-create,notifications-panel,chat-search-panel,pinned-banner,user-directory-panel,team-dashboard,diagnostics-panel,status-page\n"); }
  catch (error) { process.stderr.write("HTML_PARTIALS_ASSEMBLY_BLOCKED=" + error.message + "\n"); process.exitCode = 1; }
}
