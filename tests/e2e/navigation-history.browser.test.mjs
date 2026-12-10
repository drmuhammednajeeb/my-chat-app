import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const source = await readFile(new URL('../../modules/navigation-history-controller.js', import.meta.url), 'utf8');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test('browser: unified back restores the previous conversation and section snapshot', async () => {
 const page = await browser.newPage();
 try {
  await page.setContent('<button id="back" type="button">رجوع</button><main id="view"></main>');
  await page.addScriptTag({ content: source });
  await page.evaluate(() => {
   window.route = { view: 'chats', conversationId: null, sidebarOpen: true };
   window.navigation = window.BizmindNavigationHistory.create({
    window,
    getSnapshot: () => window.route,
    restoreSnapshot: async snapshot => {
     window.route = { ...snapshot };
     document.querySelector('#view').textContent = snapshot.view + ':' + (snapshot.conversationId || 'list');
     return true;
    }
   });
   window.navigation.start(window.route);
   window.route = { view: 'groups', conversationId: null, sidebarOpen: true };
   window.navigation.record(window.route);
   window.route = { view: 'groups', conversationId: 'conversation-42', sidebarOpen: false };
   window.navigation.record(window.route);
   document.querySelector('#back').addEventListener('click', () => window.navigation.back());
  });
  await page.locator('#back').click();
  await page.waitForFunction(() => window.route.conversationId === null);
  assert.equal(await page.locator('#view').textContent(), 'groups:list');
  await page.goBack();
  await page.waitForFunction(() => window.route.view === 'chats');
  assert.equal(await page.locator('#view').textContent(), 'chats:list');
 } finally { await page.close(); }
});

test('browser: refused back transition restores the current history entry', async () => {
 const page = await browser.newPage();
 try {
  await page.setContent('<button id="back" type="button">رجوع</button>');
  await page.addScriptTag({ content: source });
  await page.evaluate(() => {
   window.route = { view: 'chats', conversationId: null };
   window.navigation = window.BizmindNavigationHistory.create({
    window,
    getSnapshot: () => window.route,
    restoreSnapshot: async () => false
   });
   window.navigation.start(window.route);
   window.route = { view: 'chats', conversationId: 'recording-conversation' };
   window.navigation.record(window.route);
   document.querySelector('#back').addEventListener('click', () => window.navigation.back());
  });
  await page.locator('#back').click();
  await page.waitForFunction(() => history.state?.__bizmindNavigation?.snapshot?.conversationId === 'recording-conversation'
    && history.state.__bizmindNavigation.index > 0);
  assert.equal(await page.evaluate(() => history.state.__bizmindNavigation.snapshot.conversationId), 'recording-conversation');
 } finally { await page.close(); }
});
