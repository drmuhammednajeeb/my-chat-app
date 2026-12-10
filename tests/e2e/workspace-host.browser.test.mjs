import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const controllerSource = await readFile(new URL('../../modules/workspace-host-controller.js', import.meta.url), 'utf8');
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function newPage({ teamAuthorized = true } = {}) {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html>
    <html lang="ar" dir="rtl"><body>
      <nav role="tablist" aria-label="التنقل الرئيسي">
        <button role="tab" id="chatsTab" type="button" aria-controls="chat" aria-selected="true">المحادثات</button>
        <button role="tab" id="groupsTab" type="button" aria-controls="chat" aria-selected="false">المجموعات</button>
        <button role="tab" id="channelsTab" type="button" aria-controls="chat" aria-selected="false">القنوات</button>
        <button role="tab" id="usersTab" type="button" aria-controls="chat" aria-selected="false">دليل المستخدمين</button>
        <button role="tab" id="statusTab" type="button" aria-controls="statusPage" aria-selected="false">الحالة</button>
        <button role="tab" id="teamTab" type="button" aria-controls="teamDashboard" aria-selected="false">إدارة الفريق</button>
      </nav>
      <main id="chat" data-active-section="chats" data-active-workspace="conversation"></main>
      <section id="statusPage" aria-label="مساحة الحالة" aria-hidden="true"></section>
      <section id="teamDashboard" aria-label="لوحة إدارة الفريق" aria-hidden="true"></section>
    </body></html>`);
  await page.addScriptTag({ content: controllerSource });
  await page.evaluate(authorized => {
    const controller = window.BizmindWorkspaceHost.create({
      document,
      isAuthorized: section => section !== 'team' || authorized
    });
    const tabs = {
      chats: 'chatsTab', groups: 'groupsTab', channels: 'channelsTab',
      users: 'usersTab', status: 'statusTab', team: 'teamTab'
    };
    for (const [section, id] of Object.entries(tabs)) {
      document.getElementById(id).addEventListener('click', () => {
        if (!controller.activate(section)) return;
        for (const [name, tabId] of Object.entries(tabs)) {
          document.getElementById(tabId).setAttribute('aria-selected', String(name === section));
        }
      });
    }
    window.__workspace = controller;
  }, teamAuthorized);
  return page;
}

test('browser: navigation resolves each section to its declared workspace and updates selected tab state', async () => {
  const page = await newPage();
  try {
    const result = await page.evaluate(() => {
      const cases = [
        ['chats', 'conversation'], ['groups', 'conversation'],
        ['channels', 'channels'], ['users', 'directory']
      ];
      const observed = [];
      for (const [section, workspace] of cases) {
        document.getElementById(section + 'Tab').click();
        const snapshot = window.__workspace.getSnapshot();
        observed.push({
          section: snapshot.section,
          workspace: snapshot.workspace,
          rootSection: document.getElementById('chat').dataset.activeSection,
          rootWorkspace: document.getElementById('chat').dataset.activeWorkspace,
          selectedTab: document.getElementById(section + 'Tab').getAttribute('aria-selected')
        });
        if (snapshot.workspace !== workspace) throw new Error('Unexpected workspace for ' + section);
      }
      return observed;
    });
    assert.deepEqual(result.map(item => [item.section, item.workspace, item.rootSection, item.rootWorkspace, item.selectedTab]), [
      ['chats', 'conversation', 'chats', 'conversation', 'true'],
      ['groups', 'conversation', 'groups', 'conversation', 'true'],
      ['channels', 'channels', 'channels', 'channels', 'true'],
      ['users', 'directory', 'users', 'directory', 'true']
    ]);
  } finally { await page.close(); }
});

test('browser: status and team surfaces are mutually exclusive and expose accessible names', async () => {
  const page = await newPage();
  try {
    const result = await page.evaluate(() => {
      document.getElementById('statusTab').click();
      const status = {
        hidden: document.getElementById('statusPage').getAttribute('aria-hidden'),
        teamHidden: document.getElementById('teamDashboard').getAttribute('aria-hidden'),
        label: document.getElementById('statusPage').getAttribute('aria-label')
      };
      document.getElementById('teamTab').click();
      return {
        status,
        team: {
          hidden: document.getElementById('teamDashboard').getAttribute('aria-hidden'),
          statusHidden: document.getElementById('statusPage').getAttribute('aria-hidden'),
          label: document.getElementById('teamDashboard').getAttribute('aria-label')
        },
        selected: document.getElementById('teamTab').getAttribute('aria-selected')
      };
    });
    assert.deepEqual(result, {
      status: { hidden: 'false', teamHidden: 'true', label: 'مساحة الحالة' },
      team: { hidden: 'false', statusHidden: 'true', label: 'لوحة إدارة الفريق' },
      selected: 'true'
    });
  } finally { await page.close(); }
});

test('browser: unauthorized team and unknown section attempts preserve the current workspace and selected tab', async () => {
  const page = await newPage({ teamAuthorized: false });
  try {
    const result = await page.evaluate(() => {
      document.getElementById('channelsTab').click();
      const before = { ...window.__workspace.getSnapshot() };
      const teamAccepted = window.__workspace.activate('team');
      const unknownAccepted = window.__workspace.activate('not-a-section');
      return {
        teamAccepted, unknownAccepted,
        before,
        after: { ...window.__workspace.getSnapshot() },
        rootWorkspace: document.getElementById('chat').dataset.activeWorkspace,
        selectedChannel: document.getElementById('channelsTab').getAttribute('aria-selected'),
        teamHidden: document.getElementById('teamDashboard').getAttribute('aria-hidden')
      };
    });
    assert.equal(result.teamAccepted, false);
    assert.equal(result.unknownAccepted, false);
    assert.deepEqual(result.after, result.before);
    assert.equal(result.rootWorkspace, 'channels');
    assert.equal(result.selectedChannel, 'true');
    assert.equal(result.teamHidden, 'true');
  } finally { await page.close(); }
});
