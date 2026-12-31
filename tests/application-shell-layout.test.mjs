import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const template = read("../index.template.html");
const html = read("../index.html");
const shellCss = read("../modules/application-shell.css");
const backupModule = read("../modules/backup-restore.js");
const ids = ["appIdentityHeader","appNavigationRail","chatsTab","statusTab","groupsTab","channelsTab","teamTab","appThemeToggle","myAvatar","avatarInput","myName","myHandle","notificationBell","notificationBadge","logoutBtn","sidebar","chat"];
test("application shell exposes one navigation rail, one list pane and one workspace in RTL order", () => {
 assert.match(template, /<html lang="ar" dir="rtl">/);
 assert.match(template, /<nav id="appNavigationRail" class="app-navigation-rail"/);
 assert.match(template, /<aside id="sidebar" class="sidebar">/);
 assert.match(template, /<main id="chat" class="chat">/);
 assert.ok(template.indexOf('id="appNavigationRail"') < template.indexOf('id="sidebar"'));
 assert.ok(template.indexOf('id="sidebar"') < template.indexOf('id="chat"'));
 assert.doesNotMatch(template.slice(template.indexOf('<aside id="sidebar"'), template.indexOf('<main id="chat"')), /class="sidebar-tabs"/);
});
test("navigation and account controls retain one stable DOM identity across header and rail", () => {
 for (const id of ids) {
  assert.equal((template.match(new RegExp('id="' + id + '"', "g")) || []).length, 1, id + " must occur once in template");
  assert.equal((html.match(new RegExp('id="' + id + '"', "g")) || []).length, 1, id + " must occur once in generated entry point");
 }
 for (const id of ["chatsTab","statusTab","groupsTab","channelsTab","teamTab"]) {
  const pos=template.indexOf('id="'+id+'"'),start=template.indexOf('id="appNavigationRail"'),end=template.indexOf("</nav>",start);
  assert.ok(pos>start&&pos<end,id+" remains inside the navigation rail");
 }
});
test("rail controls remain accessible and mobile layout respects safe areas and reduced motion", () => {
 for (const [id,label] of [["chatsTab","المحادثات"],["statusTab","الحالة"],["groupsTab","المجموعات"],["channelsTab","القنوات"],["teamTab","إدارة الفريق"]]) {
  const start=template.indexOf('id="'+id+'"'),end=template.indexOf("</button>",start),button=template.slice(start,end);
  assert.ok(button.includes('aria-label="'+label+'"'),id+" accessible label");
  assert.ok(button.includes('title="'+label+'"'),id+" tooltip");
 }
 assert.match(shellCss,/#app\.app\{display:grid;grid-template-columns:76px 340px minmax\(0,1fr\)/);
 assert.match(shellCss,/@media\(max-width:760px\)/);
 assert.match(shellCss,/height:calc\(64px \+ env\(safe-area-inset-bottom\)\)/);
 assert.match(shellCss,/#sidebar\.sidebar\.closed\{transform:translateX\(105%\)\}/);
 assert.match(shellCss,/prefers-reduced-motion:reduce/);
});

test("backup and restore entry mounts inside the persistent identity header profile actions", () => {
 assert.ok(backupModule.includes("'#appIdentityHeader .profile'"));
 assert.ok(backupModule.includes("logout?.parentElement===profileActions"));
 assert.ok(backupModule.includes("else profileActions.append(button)"));
});


test("mobile navigation keeps three primary destinations and relocates secondary tabs into More while profile remains in the identity header", () => {
 const rail=template.slice(template.indexOf('<nav id="appNavigationRail"'),template.indexOf('</nav>',template.indexOf('<nav id="appNavigationRail"')));
 const more=rail.slice(rail.indexOf('id="mobileMorePanel"'));
 assert.match(rail,/id="mobileMoreToggle"[^>]*aria-controls="mobileMorePanel"[^>]*aria-expanded="false"/);
 for(const id of ["chatsTab","statusTab","groupsTab","mobileMoreToggle"]) assert.ok(rail.indexOf('id="'+id+'"')<rail.indexOf('id="mobileMorePanel"'),id+" belongs to the primary mobile rail");
 for(const id of ["channelsTab","teamTab"]) assert.ok(more.includes('id="'+id+'"'),id+" belongs to the More panel");
 assert.ok(!more.includes('id="appThemeToggle"'),"theme control is no longer inside the More panel");
 assert.equal((template.match(/id="mobileMoreToggle"/g)||[]).length,1);
 assert.equal((html.match(/id="mobileMoreToggle"/g)||[]).length,1);
 assert.match(template,/id="mobileMorePanel" class="mobile-more-panel"/);
 assert.match(shellCss,/#mobileMorePanel\{display:contents\}/);
 assert.match(shellCss,/#mobileMorePanel\.is-open\{display:flex\}/);
 assert.match(shellCss,/#mobileMorePanel \.app-rail-label\{position:static!important/);
});

test("persistent identity header is visible on desktop and mobile and owns the live account profile", () => {
 assert.match(template, /<header id="appIdentityHeader" class="app-identity-header"/);
 assert.match(template, /BizmindMakers Chat Pro/);
 assert.match(template, /مساحة تواصلك الذكية/);
 for(const id of ["myAvatar","avatarInput","myName","myHandle","notificationBell","notificationBadge","appThemeToggle"]) {
  assert.equal((template.match(new RegExp('id="'+id+'"',"g"))||[]).length,1,id+" remains unique in identity header");
  const pos=template.indexOf('id="'+id+'"');
  assert.ok(pos>template.indexOf('id="appIdentityHeader"')&&pos<template.indexOf("</header>",template.indexOf('id="appIdentityHeader"')),id+" is inside persistent identity header");
 }
 assert.equal((template.match(/id="logoutBtn"/g)||[]).length,1,"logout remains a unique control");
 const moreStart=template.indexOf('id="mobileMorePanel"');
 const teamEnd=template.indexOf("</button>",template.indexOf('id="teamTab"'));
 const logoutPos=template.indexOf('id="logoutBtn"');
 assert.ok(logoutPos>teamEnd&&logoutPos<template.indexOf("</nav>",moreStart),"logout is placed after Team inside More");
 assert.ok(!template.slice(template.indexOf('<header id="appIdentityHeader"'),template.indexOf("</header>",template.indexOf('<header id="appIdentityHeader"'))).includes('id="logoutBtn"'),"logout is no longer in the identity header");
 assert.match(shellCss,/\.app-identity-header/);
 assert.match(shellCss,/grid-template-rows:78px minmax\(0,1fr\)/);
 assert.match(shellCss,/grid-template-rows:70px minmax\(0,1fr\)/);
 assert.match(shellCss,/@media\(max-width:760px\)/);
});

test("conversation filters use one compact dropdown on desktop and mobile while retaining existing filter event contracts", () => {
 for (const source of [template, html]) {
  assert.match(source, /id="conversationFiltersToggle"[^>]*aria-haspopup="true"/);
  assert.match(source, /id="conversationFiltersMenu"[^>]*role="group"/);
  assert.match(source, /data-filter-reset="true"/);
  for (const category of ["personal","work"]) assert.ok(source.includes('data-filter-category="'+category+'"'));
  for (const filter of ["unread","favorites","groups","archived"]) assert.ok(source.includes('data-filter-status="'+filter+'"'));
  assert.match(source, /id="workspaceInboxTabs" class="workspace-inbox-tabs filter-source-controls hidden"/);
  assert.match(source, /id="chatFilters" class="chat-filters filter-source-controls hidden"/);
  assert.match(source, /conversationFiltersMenu\.addEventListener\('click'/);
  assert.match(source, /option\.dataset\.filterReset==='true'/);
  assert.match(source, /data-filter-category/);
  assert.match(source, /data-filter-status/);
 }
 const overrides=read("../app-overrides.css");
 assert.match(overrides, /\.conversation-filters-toggle/);
 assert.match(overrides, /\.conversation-filters-menu\[hidden\]\{display:none!important\}/);
 assert.match(overrides, /@media\(max-width:760px\)/);
 assert.match(overrides, /\.conversation-filters-menu\{position:absolute/);
});

test("profile avatar has no camera overlay, theme stays in header and logout moves to More", () => {
 for(const source of [template,html]){
  const profile=source.slice(source.indexOf('<div class="profile app-identity-profile">'),source.indexOf("</header>",source.indexOf('id="appIdentityHeader"')));
  assert.ok(profile.includes('id="appThemeToggle"'));
  assert.ok(!profile.includes('id="logoutBtn"'));
  assert.match(profile,/id="appThemeToggle"[^>]*aria-label="[^"]+"/);
 }
 const overrides=read("../app-overrides.css");
 assert.doesNotMatch(overrides,/profile-avatar-edit:after|كاميرا/);
 assert.match(shellCss,/\.app-identity-profile #appThemeToggle\{[^}]*width:38px;[^}]*height:38px;/s);
});


test('mobile conversation shell contract follows the active conversation lifecycle', () => {
 for (const source of [template, html]) {
  assert.match(source, /function setConversationShellMode\(isOpen\)/);
  assert.match(source, /setConversationShellMode\(true\)/);
  assert.match(source, /setConversationShellMode\(false\)/);
 }
 assert.match(shellCss, /#app\.app\.is-conversation-open/);
 assert.match(shellCss, /#app\.app\.is-conversation-open>#appNavigationRail/);
 assert.match(shellCss, /#app\.app\.is-conversation-open>#sidebar/);
});
