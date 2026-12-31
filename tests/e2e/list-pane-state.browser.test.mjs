import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const moduleSource = await readFile(new URL('../../modules/list-pane-state-controller.js', import.meta.url), 'utf8');
const teamSearchOwnerSource = await readFile(new URL('../../modules/team-search-state.js', import.meta.url), 'utf8');
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function newPage() {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body>
    <input id="search" type="search">
    <input id="directorySearchInput" type="search">
    <input id="teamGroupSearch" type="search">
    <button class="chat-filter" data-filter="all" aria-pressed="false">All</button>
    <button class="chat-filter" data-filter="unread" aria-pressed="false">Unread</button>
    <button class="directory-filter" data-directory-filter="all" aria-pressed="false">All users</button>
    <button class="directory-filter" data-directory-filter="online" aria-pressed="false">Online</button>
    <button data-workspace-category="all">All workspace</button>
    <button data-workspace-category="work">Work</button>
  </body></html>`);
  await page.addScriptTag({ content: moduleSource });
  await page.addScriptTag({ content: teamSearchOwnerSource });
  await page.evaluate(() => {
    const state = window.__state = {
      sidebarView: 'chats',
    };
    window.__calls = { directory: 0, team: 0, teamGroups: 0, channels: 0, conversations: 0 };
    window.__teamSearchStateController = window.BizmindTeamSearchState.create();
    window.__controller = window.BizmindListPaneState.create({
      state, teamSearchStateController: window.__teamSearchStateController, document, $: id => document.getElementById(id),
      normalizeDirectorySearch: value => String(value).trim().toLocaleLowerCase('ar'),
      loadDirectory: () => { window.__calls.directory += 1; },
      renderTeamDashboard: () => { window.__calls.team += 1; },
      renderTeamGroups: () => { window.__calls.teamGroups += 1; },
      renderMyChannels: () => { window.__calls.channels += 1; },
      renderConversations: () => { window.__calls.conversations += 1; }
    });
    window.__controller.setConversationCriteria({ conversationFilter: 'unread', activeListId: 'chat-list', workspaceCategory: 'work', workspaceActiveLabelId: 'label-1' });
    window.__switchPane = view => {
      window.__controller.activate(view);
      state.sidebarView = view;
    };
  });
  return page;
}

test('browser: chats, groups and channels retain separate search and custom-list context', async () => {
  const page = await newPage();
  try {
    const result = await page.evaluate(() => {
      const state = window.__state, controller = window.__controller;
      const search = document.getElementById('search');
      search.value = 'sales pipeline';
      controller.handleSearchInput();

      window.__switchPane('groups');
      const initialGroupCriteria = controller.getConversationCriteria();
      const groupStartsNeutral = initialGroupCriteria.workspaceCategory === 'all' && initialGroupCriteria.workspaceActiveLabelId === null && document.querySelector('[data-workspace-category="all"]').classList.contains('active');
      search.value = 'regional leaders';
      controller.handleSearchInput();
      controller.setFilter('activeListId', 'group-list');

      window.__switchPane('channels');
      search.value = 'official updates';
      controller.handleSearchInput();

      window.__switchPane('chats');
      const chatCriteria = controller.getConversationCriteria();
      const chats = {
        query: search.value, filter: chatCriteria.conversationFilter, list: chatCriteria.activeListId,
        category: chatCriteria.workspaceCategory, label: chatCriteria.workspaceActiveLabelId
      };
      window.__switchPane('groups');
      const groupCriteria = controller.getConversationCriteria();
      const groups = { query: search.value, list: groupCriteria.activeListId, category: groupCriteria.workspaceCategory };
      window.__switchPane('channels');
      const channels = search.value;
      return { chats, groups, channels, groupStartsNeutral };
    });
    assert.deepEqual(result, {
      chats: { query: 'sales pipeline', filter: 'unread', list: 'chat-list', category: 'work', label: 'label-1' },
      groups: { query: 'regional leaders', list: 'group-list', category: 'all' },
      channels: 'official updates',
      groupStartsNeutral: true
    });
  } finally { await page.close(); }
});

test('browser: directory query and filter are restored while pending debounce is cancelled on navigation', async () => {
  const page = await newPage();
  try {
    const result = await page.evaluate(async () => {
      const state = window.__state, controller = window.__controller;
      const chatSearch = document.getElementById('search');
      const directorySearch = document.getElementById('directorySearchInput');
      chatSearch.value = 'chat context';
      window.__switchPane('users');
      directorySearch.value = '  Member  ';
      controller.handleSearchInput();
      controller.setFilter('directoryFilter', 'online');
      window.__switchPane('chats');
      const preservedChatQuery = chatSearch.value;
      await new Promise(resolve => setTimeout(resolve, 300));
      window.__switchPane('users');
      return {
        query: directorySearch.value, normalized: controller.getDirectoryCriteria().search, filter: controller.getDirectoryCriteria().filter,
        chatQuery: preservedChatQuery,
        activeFilter: document.querySelector('.directory-filter[data-directory-filter="online"]').classList.contains('active'),
        staleLoads: window.__calls.directory
      };
    });
    assert.deepEqual(result, {
      query: '  Member  ', normalized: 'member', filter: 'online', chatQuery: 'chat context', activeFilter: true, staleLoads: 0
    });
  } finally { await page.close(); }
});

test('browser: team search preserves the exact visible query while filtering with normalized state', async () => {
  const page = await newPage();
  try {
    const result = await page.evaluate(() => {
      const state = window.__state, input = document.getElementById('teamGroupSearch');
      window.__switchPane('team');
      input.value = 'Regional Sales';
      window.__controller.handleTeamSearchInput();
      window.__switchPane('status');
      window.__switchPane('team');
      return { visible: input.value, normalized: window.__teamSearchStateController.getQuery(), renders: window.__calls.teamGroups };
    });
    assert.deepEqual(result, { visible: 'Regional Sales', normalized: 'regional sales', renders: 1 });
  } finally { await page.close(); }
});
