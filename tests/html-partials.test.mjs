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
  chatSearchPanel: read("../partials/chat-search-panel.html"),
  pinnedBanner: read("../partials/pinned-banner.html"),
  userDirectoryPanel: read("../partials/user-directory-panel.html"),
  teamDashboard: read("../partials/team-dashboard.html"),
  diagnosticsPanel: read("../partials/diagnostics-panel.html"),
  statusPage: read("../partials/status-page.html")
};

test("all extracted HTML partials assemble to the checked-in entry point byte-for-byte", () => {
  assert.equal(assembleIndex(template, partials), generated);
  assert.ok(generated.indexOf('<div id="pinnedBanner"') > generated.indexOf('<div id="chatSearchPanel"'));
  assert.ok(generated.indexOf('<div id="pinnedBanner"') < generated.indexOf('<aside id="diagnosticsPanel"'));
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
    chatSearchPanel: ["chatSearchPanel","chatSearchInput","chatSearchClose","chatSearchResults"],
    pinnedBanner: ["pinnedBanner","pinnedJump","pinnedText","pinnedUnpin"],
    userDirectoryPanel: ["directoryFilters","directorySearchInput","directoryHelp","directorySummary","directoryList","loadMoreUsers"],
    teamDashboard: ["teamDashboard","teamBackBtn","teamRefreshBtn","teamGeneratedAt","teamKpis","membershipAdminPanel","memberInviteEmails","createMembershipInvitesBtn","downloadMembershipInvitesBtn","membershipInviteResults","refreshMembershipAdminBtn","membershipPendingInvites","membershipMemberCount","membershipMembersList","teamDailyChart","teamMessageTotals","teamGroupSearch","teamGroupsList","teamGroupSelect","teamMemberSearch","teamActivityFilter","teamAddMemberSelect","teamAddMemberBtn","teamMembersList"],
    diagnosticsPanel: ["diagnosticsPanel","testComposerFocus","diagnosticsOutput"],
    statusPage: ["statusPage","statusPagePublish","statusPageBack","statusOwnHeading","statusOwnCard","statusFeedHeading","statusFeed","statusPageMessage"]
  };
  for (const [name, ids] of Object.entries(expected)) {
    const partial = partials[name];
    if (name === "userDirectoryPanel") {
      for (const fragment of HTML_PARTIALS[name].fragments) assert.match(partial, new RegExp("@html-fragment:" + fragment.name));
    } else {
      assert.ok(partial.trim().startsWith(HTML_PARTIALS[name].root));
      if (name === "statusPage") {
        assert.match(partial, /^<section id="statusPage" class="status-page hidden" aria-label="مساحة الحالة" aria-hidden="true" aria-busy="false">/);
        assert.match(partial, /<button id="statusPagePublish" type="button"/);
        assert.match(partial, /<button id="statusPageBack" type="button"/);
      } else if (name === "diagnosticsPanel") {
        assert.match(partial, /^<aside id="diagnosticsPanel" class="diagnostics-panel" hidden aria-live="polite" aria-label="مركز فحص التطبيق">/);
        assert.match(partial, /<button id="testComposerFocus"/);
        assert.match(partial, /<pre id="diagnosticsOutput"[^>]*>/);
      } else if (name === "teamDashboard") {
        assert.match(partial, /aria-label="لوحة إدارة الفريق"/);
      } else if (name === "chatSearchPanel") {
        assert.match(partial, /class="chat-search-panel hidden"/);
        assert.match(partial, /type="search"/);
      } else if (name === "pinnedBanner") {
        assert.match(partial, /^<div id="pinnedBanner" class="pinned-banner hidden" aria-live="polite">/);
        assert.match(partial, /id="pinnedJump"/);
        assert.match(partial, /id="pinnedText"/);
        assert.match(partial, /id="pinnedUnpin"/);
      } else {
        assert.match(partial, /role="dialog"/);
      if (name === "notificationsPanel") assert.match(partial, /aria-modal="false"/); else assert.match(partial, /aria-modal="true"/);
        assert.match(partial, /aria-labelledby=/);
      }
    }
    for (const id of ids) assert.match(partial, new RegExp('\\bid="' + id + '"'));
    if (name === "userDirectoryPanel") {
      assert.match(partial, /<input id="directorySearchInput" type="search"/);
      assert.match(partial, /aria-label="البحث في دليل المستخدمين"/);
      assert.match(partial, /aria-describedby="directoryHelp"/);
    }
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
    const expectedFragment = exactSourceSlice
      .replace(/^\r\n|^[\r\n]/, "")
      .replace(/\r\n$|[\r\n]$/, "");
    const assembled = assembleIndex(template, partials);
    const templatePosition = template.indexOf(fragment.token);
    assert.ok(templatePosition >= 0, "template marker exists");
    assert.ok(assembled.includes(expectedFragment), fragment.name + " fragment retains all content and indentation bytes");
    assert.ok(expectedFragment.startsWith("  "), fragment.name + " original indentation is retained");
    assert.ok(!assembled.includes("\n\n  " + fragment.root.slice(1)), fragment.name + " marker lines do not introduce blank lines");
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
    () => assembleIndex(template, { ...partials, userDirectoryPanel: source.replace(end, "") }),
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
  assert.throws(() => assembleIndex(template, { ...partials, teamDashboard: "<div></div>" }), /preserve its root/);
  assert.throws(() => assembleIndex(template, { ...partials, diagnosticsPanel: "<aside></aside>" }), /preserve its root/);
  assert.throws(() => assembleIndex(template + "<!-- @html-partial:unknown -->", partials), /unresolved HTML partial/);
});

test("assembled entry point contains no unresolved HTML partial markers", () => {
  assert.doesNotMatch(generated, /@html-partial:/);
  for (const id of ["profileModal", "groupModal", "channelModal", "notificationsPanel", "chatSearchPanel", "pinnedBanner", "teamDashboard", "diagnosticsPanel"]) assert.match(generated, new RegExp('id="' + id + '"'));
});
