import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assembleIndex, HTML_PARTIALS } from "../scripts/assemble-html.mjs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const template = read("../index.template.html"), generated = read("../index.html");
const partials = {
  profileModal: read("../partials/profile-modal.html"),
  groupCreateModal: read("../partials/group-create-modal.html"),
  channelCreateModal: read("../partials/channel-create-modal.html"),
  notificationsPanel: read("../partials/notifications-panel.html"),
  userDirectoryPanel: read("../partials/user-directory-panel.html")
};

test("all extracted HTML partials assemble to the checked-in entry point byte-for-byte", () => {
  assert.equal(assembleIndex(template, partials), generated);
  for (const id of ["directoryFilters", "directoryHelp", "directorySummary", "directoryList", "loadMoreUsers"]) {
    assert.equal((generated.match(new RegExp('id="' + id + '"', "g")) || []).length, 1, id + " must exist exactly once");
  }
});

test("each extracted partial preserves its root or named fragment boundaries and stable identifiers", () => {
  const expected = {
    profileModal: ["profileModal","profileModalTitle","profileModalSubtitle","profileModalClose","profileModalAvatar","profilePhotoBtn","profilePhotoStatus","profilePhotoApprove","profilePhotoCancel","profileDisplayName","profileUsername","profileBio","profileSaveBtn","profileModalCancel","profileReadOnlyNote"],
    groupCreateModal: ["groupModal","groupModalTitle","closeGroupModal","groupNameInput","groupMemberSearch","groupSelectedMembers","groupMemberResults","groupMemberCount","cancelGroupCreation","createGroupBtn"],
    channelCreateModal: ["channelModal","channelModalTitle","closeChannelModal","channelNameInput","channelDescriptionInput","cancelChannelCreation","createChannelBtn"],
    notificationsPanel: ["notificationsPanel","notificationsTitle","notificationUnreadTab","notificationAllTab","markAllNotificationsRead","closeNotifications","notificationList"],
    userDirectoryPanel: ["directoryFilters","directoryHelp","directorySummary","directoryList","loadMoreUsers"]
  };
  for (const [name, ids] of Object.entries(expected)) {
    const partial = partials[name];
    if (name === "userDirectoryPanel") {
      for (const fragment of HTML_PARTIALS[name].fragments) assert.match(partial, new RegExp("@html-fragment:" + fragment.name));
    } else {
      assert.ok(partial.trim().startsWith(HTML_PARTIALS[name].root));
      assert.match(partial, /role="dialog"/);
      if (name === "notificationsPanel") assert.match(partial, /aria-modal="false"/); else assert.match(partial, /aria-modal="true"/);
      assert.match(partial, /aria-labelledby=/);
    }
    for (const id of ids) assert.match(partial, new RegExp('\\bid="' + id + '"'));
  }
});

test("named fragment extraction preserves every boundary newline and indentation byte", () => {
  const definition = HTML_PARTIALS.userDirectoryPanel;
  const source = partials.userDirectoryPanel;
  for (const fragment of definition.fragments) {
    const start = "<!-- @html-fragment:" + fragment.name + " -->";
    const end = "<!-- @html-fragment:end -->";
    const from = source.indexOf(start) + start.length;
    const to = source.indexOf(end, from);
    const exactSourceSlice = source.slice(from, to);
    const assembled = assembleIndex(template, partials);
    const token = fragment.token;
    const templatePosition = template.indexOf(token);
    const nextMarker = definition.fragments.find(item => item.name !== fragment.name)?.token;
    assert.ok(templatePosition >= 0, "template marker exists");
    assert.ok(assembled.includes(exactSourceSlice), fragment.name + " fragment retains exact whitespace");
    assert.ok(exactSourceSlice.startsWith("\\n"), fragment.name + " leading newline is retained");
    assert.ok(exactSourceSlice.endsWith("\\n"), fragment.name + " trailing newline is retained");
  }
});

test("named fragment parser rejects missing, duplicate, reordered, and unknown markers", () => {
  const source = partials.userDirectoryPanel;
  const startFilters = "<!-- @html-fragment:filters -->";
  const startResults = "<!-- @html-fragment:results -->";
  const end = "<!-- @html-fragment:end -->";

  assert.throws(
    () => assembleIndex(template, { ...partials, userDirectoryPanel: source.replace(startFilters, "") }),
    /start marker must occur exactly once/
  );
  assert.throws(
    () => assembleIndex(template, { ...partials, userDirectoryPanel: source.replace(startResults, startResults + startResults) }),
    /start marker must occur exactly once/
  );
  assert.throws(
    () => assembleIndex(template, { ...partials, userDirectoryPanel: source.replace(end, "<!-- @html-fragment:unknown -->" + end) }),
    /exactly 2 fragment end markers/
  );
  const reordered = source.replace(startFilters, "__FILTERS__").replace(startResults, startFilters).replace("__FILTERS__", startResults);
  assert.throws(
    () => assembleIndex(template, { ...partials, userDirectoryPanel: reordered }),
    /out of order/
  );
  assert.throws(
    () => assembleIndex(template, { ...partials, userDirectoryPanel: source + "<!-- @html-fragment:unexpected -->" }),
    /unknown fragment marker/
  );
});

test("assembler rejects missing, duplicate, malformed, and unresolved partial markers", () => {
  assert.throws(() => assembleIndex(template.replace(HTML_PARTIALS.groupCreateModal.token, ""), partials), /exactly once/);
  assert.throws(() => assembleIndex(template.replace(HTML_PARTIALS.channelCreateModal.token, HTML_PARTIALS.channelCreateModal.token + HTML_PARTIALS.channelCreateModal.token), partials), /exactly once/);
  assert.throws(() => assembleIndex(template, { ...partials, groupCreateModal: "<section></section>" }), /preserve its root/);
  assert.throws(() => assembleIndex(template + "<!-- @html-partial:unknown -->", partials), /unresolved HTML partial/);
});

test("assembled entry point contains no unresolved HTML partial markers", () => {
  assert.doesNotMatch(generated, /@html-partial:/);
  for (const id of ["profileModal", "groupModal", "channelModal", "notificationsPanel"]) assert.match(generated, new RegExp('id="' + id + '"'));
});
