#!/usr/bin/env node
// Full UI-to-Supabase E2E against the disposable local stack only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { isCloudSupabaseUrl, isProductionSupabaseUrl } from './supabase-network-boundary.mjs';
import { runBackupRestoreBrowserE2E } from './backup-restore-browser-e2e.mjs';
import { runMessageSendChaosE2E } from './message-send-chaos-browser-e2e.mjs';
import { runConcurrencyRecoveryChaosE2E } from './concurrency-recovery-chaos-browser-e2e.mjs';
import { runBrowserRestartRecoveryE2E } from './browser-restart-recovery-chaos-e2e.mjs';
import { runRealtimeNetworkPartitionChaosE2E } from './realtime-network-partition-chaos-e2e.mjs';
import { runSoakMemoryLeakBrowserE2E } from './soak-memory-leak-browser-e2e.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const baseUrl = process.env.LOCAL_SUPABASE_URL;
const anonKey = process.env.LOCAL_SUPABASE_ANON_KEY;
const password = process.env.LOCAL_SYNTHETIC_AUTH_PASSWORD;
let users;
try { users = JSON.parse(process.env.LOCAL_SYNTHETIC_AUTH_USERS_JSON || '{}'); }
catch { throw new Error('Invalid synthetic user identity map.'); }

function requireValue(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' is required.');
  return value.trim();
}
const expectedApiPort = process.env.LOCAL_SUPABASE_EXPECTED_API_PORT || '54321';
const expectedDbPort = process.env.LOCAL_SUPABASE_EXPECTED_DB_PORT || '54322';
const api = new URL(requireValue(baseUrl, 'LOCAL_SUPABASE_URL'));
const apiHost = api.hostname.replace(/^\[|\]$/g, '').toLowerCase();
if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(apiHost)
  || api.port !== expectedApiPort || api.pathname !== '/' || api.username || api.password || api.search || api.hash) {
  throw new Error('Refusing non-local E2E API target.');
}
requireValue(anonKey, 'LOCAL_SUPABASE_ANON_KEY');
requireValue(password, 'LOCAL_SYNTHETIC_AUTH_PASSWORD');
const rawDb = requireValue(process.env.LOCAL_SUPABASE_DB_URL, 'LOCAL_SUPABASE_DB_URL');
const db = new URL(rawDb);
if (!['postgres:', 'postgresql:'].includes(db.protocol)
  || !['127.0.0.1', 'localhost', '::1'].includes(db.hostname.replace(/^\[|\]$/g, '').toLowerCase())
  || db.port !== expectedDbPort || db.username !== 'postgres' || db.pathname !== '/postgres'
  || db.search || db.hash) throw new Error('Refusing non-local realtime diagnostic database target.');
const publicationCheck = spawnSync('psql', [
  '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1',
  '--command', "SELECT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='chat_messages')::text || '|' || (SELECT pubinsert::text FROM pg_publication WHERE pubname='supabase_realtime');",
  rawDb
], { encoding: 'utf8', env: { PATH: process.env.PATH || '', PGCONNECT_TIMEOUT: '5' } });
if (publicationCheck.error || publicationCheck.status !== 0 || publicationCheck.stdout.trim() !== 'true|true') {
  throw new Error('chat_messages is not enabled for INSERT publication in local Supabase: ' + (publicationCheck.stderr || publicationCheck.stdout || publicationCheck.error?.message || 'unknown error'));
}
console.log('REALTIME_PUBLICATION_CHAT_MESSAGES=true');
for (const key of ['direct_a', 'direct_b']) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(users[key] || '')) {
    throw new Error('Missing synthetic E2E identity: ' + key);
  }
}

async function apiCall(pathname, { method = 'GET', token = null, body } = {}) {
  const response = await fetch(new URL(pathname, api.origin), {
    method,
    headers: {
      apikey: anonKey,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000)
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error('Local Supabase API ' + pathname + ' failed (' + response.status + '): ' + String(text).slice(0, 500));
  return data;
}
async function authenticate(email) {
  const result = await apiCall('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password }
  });
  if (!result?.access_token) throw new Error('Synthetic account authentication returned no access token.');
  return result.access_token;
}

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'], ['.woff2', 'font/woff2']
]);
const server = createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method || '')) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const target = path.resolve(ROOT, relative);
    if (!target.startsWith(ROOT + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    const info = await stat(target);
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': mime.get(path.extname(target).toLowerCase()) || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(target).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
const appUrl = 'http://127.0.0.1:' + address.port + '/';
let browser;
const productionRequests = [];
const cloudSupabaseRequests = [];
const pageErrors = [];
const browserConsoleErrors = [];
const browserNetworkErrors = [];

async function createUserPage(email, { storageState = null, viewport = { width: 1365, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', ...(storageState ? { storageState } : {}) });
  const recordBlockedCloudTarget = value => {
    if (!isCloudSupabaseUrl(value)) return false;
    cloudSupabaseRequests.push(value);
    if (isProductionSupabaseUrl(value)) productionRequests.push(value);
    return true;
  };
  // Route HTTP before it reaches the network stack; cloud Supabase is never contacted.
  await context.route('**/*', async route => {
    if (recordBlockedCloudTarget(route.request().url())) {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  // Block Realtime/WebSocket handshakes before they can reach any hosted Supabase project.
  context.routeWebSocket(url => recordBlockedCloudTarget(url.toString()), () => {
    // Deliberately do not connectToServer(): the cloud socket is fully intercepted.
  });
  await context.addInitScript(({ url, anonKey, expectedApiPort }) => {
    window.__BIZMIND_LOCAL_SUPABASE_TEST_CONFIG__ = { url, anonKey, expectedApiPort };
  }, { url: api.origin, anonKey, expectedApiPort });
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.stack || error.message));
  page.on('console', message => { if (message.type() === 'error') browserConsoleErrors.push(message.text()); });
  page.on('response', response => {
    if (response.status() >= 400 && /\\/realtime\\//i.test(response.url())) {
      const entry = { status: response.status(), url: response.url() };
      response.text().then(body => browserNetworkErrors.push({ ...entry, body: String(body).slice(0, 1200) }))
        .catch(() => browserNetworkErrors.push(entry));
    }
  });
  await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await page.waitForFunction(() => {
      const visible = element => !!element && getComputedStyle(element).display !== 'none'
        && getComputedStyle(element).visibility !== 'hidden' && element.getClientRects().length > 0;
      return visible(document.getElementById('auth')) || visible(document.getElementById('app'))
        || !document.documentElement.classList.contains('auth-booting');
    }, null, { timeout: 20000 });
  } catch (error) {
    const startup = await page.evaluate(() => ({
      url: location.href,
      title: document.title,
      bootClass: document.documentElement.className,
      bootStatus: document.getElementById('bootStatus')?.textContent || null,
      auth: (() => { const element = document.getElementById('auth'); return element ? {
        className: element.className, display: getComputedStyle(element).display,
        visibility: getComputedStyle(element).visibility, rects: element.getClientRects().length
      } : null; })(),
      app: (() => { const element = document.getElementById('app'); return element ? {
        className: element.className, display: getComputedStyle(element).display,
        visibility: getComputedStyle(element).visibility, rects: element.getClientRects().length
      } : null; })(),
      authError: document.getElementById('authError')?.textContent || null,
      scripts: Array.from(document.scripts).map(script => ({ src: script.src || null, readyState: script.readyState || null })),
      localStorageKeys: Object.keys(localStorage)
    })).catch(() => ({ evaluation: 'unavailable' }));
    throw new Error('Application did not reach a visible unauthenticated or authenticated state: '
      + JSON.stringify({ startup, pageErrors, browserConsoleErrors: browserConsoleErrors.slice(-30), cause: error.message }));
  }
  const authVisible = await page.locator('#auth').isVisible();
  const appVisible = await page.locator('#app').isVisible();
  if (storageState && (!appVisible || authVisible)) {
    const recovery = await page.evaluate(() => ({ url: location.href, bootClass: document.documentElement.className, authClass: document.getElementById('auth')?.className || null, appClass: document.getElementById('app')?.className || null, authError: document.getElementById('authError')?.textContent || null, bootStatus: document.getElementById('bootStatus')?.textContent || null, localStorageKeys: Object.keys(localStorage) })).catch(error => ({ evaluationError: error.message }));
    throw new Error('Persisted authenticated browser session did not recover after process restart: ' + JSON.stringify({ authVisible, appVisible, recovery, pageErrors, browserConsoleErrors: browserConsoleErrors.slice(-20) }));
  }
  if (!storageState && !authVisible && appVisible) {
    const startup = await page.evaluate(() => ({
      bootClass: document.documentElement.className,
      userPresent: typeof state !== 'undefined' && !!state.user?.id,
      authError: document.getElementById('authError')?.textContent || null
    })).catch(() => ({ evaluation: 'unavailable' }));
    throw new Error('Synthetic browser context unexpectedly restored an authenticated app session: '
      + JSON.stringify({ startup, pageErrors, browserConsoleErrors: browserConsoleErrors.slice(-30) }));
  }
  if (!storageState && !authVisible) {
    const startup = await page.evaluate(() => ({
      bootClass: document.documentElement.className,
      bootStatus: document.getElementById('bootStatus')?.textContent || null,
      authClass: document.getElementById('auth')?.className || null,
      appClass: document.getElementById('app')?.className || null,
      authError: document.getElementById('authError')?.textContent || null
    })).catch(() => ({ evaluation: 'unavailable' }));
    throw new Error('Authentication screen did not become visible after startup: '
      + JSON.stringify({ startup, pageErrors, browserConsoleErrors: browserConsoleErrors.slice(-30) }));
  }
  if (!storageState) {
    await page.locator('#email').click();
    await page.locator('#email').pressSequentially(email);
    assert.equal(await page.locator('#email').inputValue(), email,
      'The real keyboard must enter text into the authentication email field.');
    await page.locator('#password').click();
    await page.locator('#password').pressSequentially(password);
    assert.equal(await page.locator('#password').inputValue(), password,
      'The real keyboard must enter text into the authentication password field.');
    await page.locator('#authSubmit').click();
    await page.locator('#app:not(.hidden)').waitFor({ state: 'visible', timeout: 45000 });
    await page.locator('#auth').waitFor({ state: 'hidden', timeout: 10000 });
  } else {
    await page.locator('#app:not(.hidden)').waitFor({ state: 'visible', timeout: 45000 });
    await page.locator('#auth').waitFor({ state: 'hidden', timeout: 10000 });
  }
  return { context, page };
}

async function assertApplicationShellLayout(page, mode) {
  const metrics = await page.evaluate(() => {
    const app = document.getElementById('app');
    const header = document.getElementById('appIdentityHeader');
    const rail = document.getElementById('appNavigationRail');
    const sidebar = document.getElementById('sidebar');
    const chat = document.getElementById('chat');
    const rect = element => {
      const value = element.getBoundingClientRect();
      return { left: value.left, right: value.right, top: value.top, bottom: value.bottom, width: value.width, height: value.height };
    };
    const railStyle = rail ? getComputedStyle(rail) : null;
    const headerStyle = header ? getComputedStyle(header) : null;
    return {
      appVisible: !!app && getComputedStyle(app).display !== 'none' && app.getClientRects().length > 0,
      headerVisible: !!header && getComputedStyle(header).display !== 'none' && header.getClientRects().length > 0,
      railVisible: !!rail && getComputedStyle(rail).display !== 'none' && rail.getClientRects().length > 0,
      sidebarVisible: !!sidebar && getComputedStyle(sidebar).display !== 'none' && sidebar.getClientRects().length > 0,
      chatVisible: !!chat && getComputedStyle(chat).display !== 'none' && chat.getClientRects().length > 0,
      railDirection: railStyle?.flexDirection || null,
      railPosition: railStyle?.position || null,
      header: header ? rect(header) : null,
      headerGridRow: headerStyle?.gridRow || null,
      rail: rail ? rect(rail) : null,
      sidebar: sidebar ? rect(sidebar) : null,
      chat: chat ? rect(chat) : null,
      app: app ? rect(app) : null,
      appDisplay: app ? getComputedStyle(app).display : null,
      appGridTemplateColumns: app ? getComputedStyle(app).gridTemplateColumns : null,
      appGridTemplateRows: app ? getComputedStyle(app).gridTemplateRows : null,
      chatPaddingBottom: chat ? parseFloat(getComputedStyle(chat).paddingBottom) : 0,
      navigationControlsInsideRail: ['chatsTab','statusTab','groupsTab','channelsTab','teamTab']
        .every(id => rail?.contains(document.getElementById(id))),
      accountControlsInsideHeader: ['myAvatar','avatarInput','myName','myHandle','notificationBell','notificationBadge','appThemeToggle']
        .every(id => header?.contains(document.getElementById(id))),
      logoutControlInsideMore: !!rail?.querySelector('#mobileMorePanel')?.contains(document.getElementById('logoutBtn')),
      logoutFollowsTeamInMore: (() => { const more=rail?.querySelector('#mobileMorePanel'),team=document.getElementById('teamTab'),logout=document.getElementById('logoutBtn'); return !!more&&!!team&&!!logout&&more.contains(team)&&more.contains(logout)&&!!(team.compareDocumentPosition(logout)&Node.DOCUMENT_POSITION_FOLLOWING); })(),
      listDoesNotOwnNavigation: !!rail && !!sidebar && rail.contains(document.getElementById('chatsTab'))
        && !sidebar.contains(document.getElementById('chatsTab'))
    };
  });
  assert.equal(metrics.appDisplay, 'grid', 'Application Shell must retain its explicit grid formatting context: ' + JSON.stringify({ display: metrics.appDisplay, columns: metrics.appGridTemplateColumns }));
  for (const key of ['appVisible','headerVisible','railVisible','sidebarVisible','chatVisible','navigationControlsInsideRail','accountControlsInsideHeader','logoutControlInsideMore','logoutFollowsTeamInMore','listDoesNotOwnNavigation']) {
    assert.equal(metrics[key], true, 'Application Shell ' + mode + ': ' + key);
  }
  if (mode === 'desktop') {
    assert.ok(Math.abs(metrics.header.height - 78) <= 1, 'Desktop identity header height must be 78px: ' + metrics.header.height);
    assert.equal(metrics.railDirection, 'column', 'Desktop navigation rail must be vertical.');
    assert.ok(Math.abs(metrics.rail.width - 76) <= 1, 'Desktop rail width must be 76px: ' + metrics.rail.width);
    assert.ok(Math.abs(metrics.sidebar.width - 340) <= 1, 'Desktop list pane width must be 340px: ' + metrics.sidebar.width);
    assert.ok(metrics.rail.left >= metrics.sidebar.right - 1, 'RTL rail must be right of the list pane.');
    assert.ok(metrics.sidebar.left >= metrics.chat.right - 1, 'RTL list pane must be right of the workspace.');
    console.log('BROWSER_E2E_APPLICATION_SHELL_DESKTOP=PASSED');
  } else {
    assert.ok(Math.abs(metrics.header.height - 70) <= 1, 'Mobile identity header height must be 70px: ' + metrics.header.height);
    assert.ok(metrics.sidebar.top >= metrics.header.bottom - 1, 'Mobile list pane must begin below the persistent identity header.');
    assert.equal(metrics.railPosition, 'absolute', 'Mobile navigation rail must be anchored to the application shell.');
    assert.equal(metrics.railDirection, 'row', 'Mobile navigation rail must be horizontal.');
    assert.ok(Math.abs(metrics.rail.bottom - metrics.app.bottom) <= 2, 'Mobile rail must align with the bottom safe-area edge.');
    assert.ok(metrics.sidebar.bottom <= metrics.rail.top + 1, 'Mobile list pane must stop above the bottom navigation: ' + JSON.stringify({ sidebar: metrics.sidebar, rail: metrics.rail }));
    assert.ok(metrics.chatPaddingBottom >= 64, 'Mobile workspace must reserve room for the bottom navigation.');
    console.log('BROWSER_E2E_APPLICATION_SHELL_MOBILE=PASSED');
  }
}

async function openDirectChat(page, otherName) {
  // Close the real group-management dialog before interacting with the sidebar.
  const groupManagementModal = page.locator('#groupManagementModal.open');
  if (await groupManagementModal.count()) {
    await page.locator('#groupManagementClose').click();
    await page.locator('#groupManagementModal').waitFor({ state: 'hidden', timeout: 10000 });
  }
  // The group acceptance path leaves the sidebar on Groups; direct chats live in Chats.
  const chatsTab = page.locator('#chatsTab');
  await chatsTab.waitFor({ state: 'visible', timeout: 15000 });
  await chatsTab.click();
  const row = page.locator('#conversationList button.conversation.swipe-conversation').filter({ hasText: otherName }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  await row.click();
  try {
    await page.waitForFunction(() => { const input = document.getElementById('messageInput'); return !!input && !input.disabled && input.getClientRects().length > 0; }, null, { timeout: 30000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      url: location.href, title: document.getElementById('chatTitle')?.textContent,
      connection: document.getElementById('connectionState')?.textContent,
      input: { exists: !!document.getElementById('messageInput'), disabled: document.getElementById('messageInput')?.disabled },
      active: typeof state !== 'undefined' ? state.active?.id : null,
      hiddenReady: typeof state !== 'undefined' ? state.hiddenMessageIdsReady : null,
      diagnostics: typeof state !== 'undefined' ? { fetchError: state.diagnostics?.lastFetchError, fetchAt: state.diagnostics?.lastFetchAt, renderError: state.diagnostics?.lastRenderError, events: state.diagnostics?.events?.slice(-12) } : null,
      visibleText: document.body.innerText.slice(-1800)
    })).catch(() => ({ evaluation: 'unavailable' }));
    throw new Error('Composer did not become ready after opening ' + otherName + ': ' + JSON.stringify({ diagnostic, pageErrors, browserConsoleErrors: browserConsoleErrors.slice(-20), cause: error.message }));
  }
  await page.locator('#chatTitle').getByText(otherName, { exact: false }).waitFor({ state: 'visible', timeout: 15000 }).catch(async () => {
    const title = await page.locator('#chatTitle').textContent();
    if (!title?.includes(otherName)) throw new Error('Opened chat title does not match expected peer: ' + title);
  });
  try {
    await page.waitForFunction(
      () => document.getElementById('connectionState')?.textContent?.trim() === 'متصل',
      null,
      { timeout: 30000 }
    );
  } catch (error) {
    const connection = await page.locator('#connectionState').textContent().catch(() => 'missing');
    const diagnostic = await page.evaluate(async () => {
      const channel = typeof state !== 'undefined' ? state.channel : null;
      const typing = typeof state !== 'undefined' ? state.typingChannel : null;
      return {
        realtimeStatus: typeof state !== 'undefined' ? state.realtimeStatus : null,
        realtimeAuth: await (async () => { const client = eval('supabaseClient'); const result = await client.auth.getSession(); return { sessionUserId: result.data?.session?.user?.id || null, sessionHasToken: !!result.data?.session?.access_token, realtimeHasToken: !!client.realtime?.accessTokenValue }; })(),
        appChannel: channel ? { topic: channel.topic, state: channel.state, private: channel.params?.config?.private, joined: channel.isJoined?.() } : null,
        typingChannel: typing ? { topic: typing.topic, state: typing.state, private: typing.params?.config?.private, joined: typing.isJoined?.() } : null,
        diagnostics: typeof state !== 'undefined' ? state.diagnostics?.events?.slice(-20) : null
      };
    }).catch(() => ({ evaluation: 'unavailable' }));
    throw new Error('Supabase Realtime did not reach SUBSCRIBED state; ' + JSON.stringify({ connection, diagnostic, browserConsoleErrors: browserConsoleErrors.slice(-30), browserNetworkErrors: browserNetworkErrors.slice(-30), pageErrors: pageErrors.slice(-10), cause: error.message }));
  }
}

async function openGroupChat(page, conversationId, title) {
  // Groups are rendered in their own navigation section, not in the default Chats list.
  const groupsTab = page.locator('#groupsTab');
  await groupsTab.waitFor({ state: 'visible', timeout: 15000 });
  await groupsTab.click();
  const row = page.locator('#conversationList button.conversation.swipe-conversation')
    .filter({ hasText: title }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  await row.click();
  await page.waitForFunction(
    expected => eval('state.active?.id') === expected,
    conversationId,
    { timeout: 30000 }
  );
  await page.locator('#messageInput').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(
    () => eval('state.groupSettings') !== null
      && eval('state.active?.type') === 'group'
      && !document.querySelector('#messageInput').disabled,
    { timeout: 30000 }
  );
}

try {
  console.log('BROWSER_E2E_STEP=prepare a direct conversation using the authenticated local RPC');
  const tokenA = await authenticate('direct-a@bizmindmakers.test');
  const tokenB = await authenticate('direct-b@bizmindmakers.test');
  const conversation = await apiCall('/rest/v1/rpc/get_or_create_direct_conversation', {
    method: 'POST',
    token: tokenA,
    body: { p_other_user_id: users.direct_b }
  });
  if (typeof conversation !== 'string' || !/^[0-9a-f-]{36}$/i.test(conversation)) {
    throw new Error('Direct conversation RPC returned an invalid conversation ID.');
  }

  browser = await chromium.launch({ headless: true, args: ['--js-flags=--expose-gc'] });
  console.log('BROWSER_E2E_STEP=authenticate both synthetic users through the actual UI');
  const accountA = await createUserPage('direct-a@bizmindmakers.test');
  const accountB = await createUserPage('direct-b@bizmindmakers.test');
  try {
    console.log('BROWSER_E2E_STEP=validate the desktop three-pane Application Shell');
    await assertApplicationShellLayout(accountA.page, 'desktop');
    console.log('BROWSER_E2E_STEP=validate the mobile bottom Navigation Rail using the same synthetic account');
    const mobileAccountA = await createUserPage('direct-a@bizmindmakers.test', {
      storageState: await accountA.context.storageState(),
      viewport: { width: 390, height: 844 }
    });
    try { await assertApplicationShellLayout(mobileAccountA.page, 'mobile'); }
    finally { await mobileAccountA.context.close(); }
    console.log('BROWSER_E2E_STEP=open the same private conversation in both browser sessions');
    await Promise.all([
      openDirectChat(accountA.page, 'Direct Test B'),
      openDirectChat(accountB.page, 'Direct Test A')
    ]);

    console.log('BROWSER_E2E_STEP=compare native keyboard insertion across input types');
    await accountA.page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'keyboard-probe-controls';
      host.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;background:white;padding:8px';
      host.innerHTML = '<input id="keyboardProbeText" type="text"><input id="keyboardProbeSearch" type="search"><input id="keyboardProbeSearchMode" type="search" inputmode="search" autocomplete="off" maxlength="60"><input id="keyboardProbeTextMode" type="text" inputmode="search" autocomplete="off" maxlength="60">';
      document.body.append(host);
    });
    const nativeTextProbe = accountA.page.locator('#keyboardProbeText');
    await nativeTextProbe.click();
    await nativeTextProbe.pressSequentially('NativeTextProbe');
    const nativeSearchProbe = accountA.page.locator('#keyboardProbeSearch');
    await nativeSearchProbe.click();
    await nativeSearchProbe.pressSequentially('NativeSearchProbe');
    const nativeSearchModeProbe = accountA.page.locator('#keyboardProbeSearchMode');
    await nativeSearchModeProbe.click();
    await nativeSearchModeProbe.pressSequentially('NativeSearchModeProbe');
    const nativeTextModeProbe = accountA.page.locator('#keyboardProbeTextMode');
    await nativeTextModeProbe.click();
    await nativeTextModeProbe.pressSequentially('NativeTextModeProbe');
    const nativeInputComparison = await accountA.page.evaluate(() => ({
      text: document.querySelector('#keyboardProbeText')?.value,
      search: document.querySelector('#keyboardProbeSearch')?.value,
      searchMode: document.querySelector('#keyboardProbeSearchMode')?.value,
      textMode: document.querySelector('#keyboardProbeTextMode')?.value,
      userAgent: navigator.userAgent
    }));
    console.log('BROWSER_E2E_NATIVE_INPUT_COMPARISON=' + JSON.stringify(nativeInputComparison));
    assert.equal(nativeInputComparison.text, 'NativeTextProbe',
      'A plain text input must accept native Chromium keyboard text.');
    assert.equal(nativeInputComparison.search, 'NativeSearchProbe',
      'A native search input must accept native Chromium keyboard text.');
    assert.equal(nativeInputComparison.searchMode, 'NativeSearchModeProbe',
      'A search input with inputmode=search must accept native Chromium keyboard text.');
    assert.equal(nativeInputComparison.textMode, 'NativeTextModeProbe',
      'A text input with inputmode=search must accept native Chromium keyboard text.');
    await accountA.page.locator('#keyboard-probe-controls').evaluate(element => element.remove());

    console.log('BROWSER_E2E_STEP=verify keyboard text entry in the user directory search');
    await accountA.page.locator('#browseUsersBtn').click();
    const directorySearch = accountA.page.locator('#directorySearchInput');
    await directorySearch.waitFor({ state: 'visible', timeout: 15000 });
    await directorySearch.click();
    await accountA.page.evaluate(() => {
      const original = document.querySelector('#directorySearchInput');
      const cloneLabel = original.parentElement.cloneNode(true);
      cloneLabel.classList.remove('hidden');
      cloneLabel.htmlFor = 'directorySearchClone';
      const clone = cloneLabel.querySelector('input');
      clone.id = 'directorySearchClone';
      clone.value = '';
      document.body.append(cloneLabel);
    });
    const directoryClone = accountA.page.locator('#directorySearchClone');
    await directoryClone.click();
    await directoryClone.pressSequentially('DirectoryCloneProbe');
    const directoryCloneValue = await directoryClone.inputValue();
    console.log('BROWSER_E2E_DIRECTORY_CLONE_PROBE=' + JSON.stringify({ value: directoryCloneValue }));
    await directorySearch.evaluate(input => {
      input.__keyboardProbeParent = input.parentElement;
      document.body.append(input);
    });
    await directorySearch.click();
    await directorySearch.pressSequentially('MovedOriginalProbe');
    const movedOriginalValue = await directorySearch.inputValue();
    console.log('BROWSER_E2E_DIRECTORY_MOVED_ORIGINAL_PROBE=' + JSON.stringify({ value: movedOriginalValue }));
    await directorySearch.evaluate(input => {
      input.__keyboardProbeParent?.append(input);
      delete input.__keyboardProbeParent;
      input.value = '';
    });
    await directorySearch.click();
    await accountA.page.evaluate(() => {
      const input = document.querySelector('#directorySearchInput');
      window.__keyboardProbe = [];
      for (const type of ['focusin', 'keydown', 'keypress', 'beforeinput', 'input', 'keyup', 'focusout']) {
        document.addEventListener(type, event => {
          if (event.target !== input) return;
          window.__keyboardProbe.push({
            type, key: event.key || null, inputType: event.inputType || null,
            defaultPrevented: event.defaultPrevented, valueLength: input.value.length,
            activeElement: document.activeElement?.id || document.activeElement?.tagName || null
          });
        }, true);
      }
    });
    const directoryFocusBeforeTyping = await accountA.page.evaluate(() => {
      const input = document.querySelector('#directorySearchInput');
      const style = getComputedStyle(input);
      return {
        activeElement: document.activeElement?.id || document.activeElement?.tagName || null,
        focused: document.activeElement === input, disabled: input.disabled, readOnly: input.readOnly,
        parentHidden: input.parentElement?.classList.contains('hidden'),
        pointerEvents: style.pointerEvents, visibility: style.visibility, display: style.display,
        value: input.value
      };
    });
    await directorySearch.pressSequentially('KeyboardProbe');
    const directoryKeyboardProbe = await accountA.page.evaluate(() => ({
      value: document.querySelector('#directorySearchInput')?.value ?? null,
      events: window.__keyboardProbe || []
    }));
    console.log('BROWSER_E2E_DIRECTORY_KEYBOARD_DIAGNOSTIC=' + JSON.stringify({
      before: directoryFocusBeforeTyping, after: directoryKeyboardProbe
    }));
    assert.equal(directoryKeyboardProbe.value, 'KeyboardProbe',
      'The real keyboard must enter text into the user-directory search field.');
    await directorySearch.pressSequentially('بحث١٢٣');
    assert.equal(await directorySearch.inputValue(), 'KeyboardProbeبحث١٢٣',
      'The directory search must accept Arabic letters and Arabic-Indic digits.');
    await directorySearch.press('Backspace');
    assert.equal(await directorySearch.inputValue(), 'KeyboardProbeبحث١٢',
      'Backspace must delete text in the directory search.');
    await directorySearch.press('Escape');
    assert.equal(await directorySearch.inputValue(), '',
      'Escape must clear the directory search without cancelling ordinary typing.');

    console.log("BROWSER_E2E_STEP=search the real user directory and open the selected user's conversation");
    await directorySearch.pressSequentially('Direct Test B');
    const directoryPeer = accountA.page.locator('#directoryList .directory-user').filter({ hasText: 'Direct Test B' });
    await directoryPeer.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await directoryPeer.count(), 1,
      'Searching the live directory must return the expected synthetic peer exactly once.');
    assert.ok((await directoryPeer.textContent())?.includes('@direct_b'),
      'The directory result must identify the expected peer handle.');
    const directoryMessageButton = directoryPeer.locator('button.directory-message-btn');
    await directoryMessageButton.waitFor({ state: 'visible', timeout: 10000 });
    await directoryMessageButton.click();
    await accountA.page.waitForFunction(
      expected => eval('state.active?.id') === expected
        && !!document.getElementById('messageInput')
        && !document.getElementById('messageInput').disabled,
      conversation,
      { timeout: 45000 }
    );
    assert.ok((await accountA.page.locator('#chatTitle').textContent())?.includes('Direct Test B'),
      'Selecting a directory result must open the matching direct conversation.');
    await accountA.page.waitForFunction(
      () => document.getElementById('connectionState')?.textContent?.trim() === 'متصل',
      null,
      { timeout: 30000 }
    );
    console.log('BROWSER_E2E_DIRECTORY_SEARCH_RESULTS=PASSED');
    console.log('BROWSER_E2E_DIRECTORY_OPEN_CONVERSATION=PASSED');
    await accountA.page.locator('#chatsTab').click();
    console.log('BROWSER_E2E_KEYBOARD_TEXT_ENTRY=PASSED');

    console.log('BROWSER_E2E_STEP=provision a two-user group with an owner and ordinary member');
    const groupSettingsConversation = randomUUID();
    const groupSettingsTitle = 'Group Settings E2E ' + groupSettingsConversation.slice(0, 8);
    const provisionGroupSettings = spawnSync('psql', [
      '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1',
      '--set=conversation_id=' + groupSettingsConversation,
      '--set=owner_id=' + users.direct_a,
      '--set=member_id=' + users.direct_b,
      rawDb
    ], {
      encoding: 'utf8',
      input: `
        INSERT INTO public.conversations (id, type, title, created_by)
        VALUES (:'conversation_id'::uuid, 'group', '${groupSettingsTitle}', :'owner_id'::uuid);
        INSERT INTO public.conversation_members (conversation_id, user_id, role)
        VALUES
          (:'conversation_id'::uuid, :'owner_id'::uuid, 'owner'),
          (:'conversation_id'::uuid, :'member_id'::uuid, 'member');
        SELECT count(*) FROM public.conversation_group_settings
        WHERE conversation_id = :'conversation_id'::uuid;
      `,
      env: { PATH: process.env.PATH || '', PGCONNECT_TIMEOUT: '5' }
    });
    if (provisionGroupSettings.error || provisionGroupSettings.status !== 0) {
      throw new Error('Could not provision group settings acceptance fixture in disposable local Supabase: '
        + (provisionGroupSettings.stderr || provisionGroupSettings.error?.message || 'unknown error'));
    }
    assert.equal(provisionGroupSettings.stdout.trim(), '1',
      'The conversation creation trigger must create exactly one default group settings row.');
    await Promise.all([
      accountA.page.evaluate(async () => { await loadConversations(); }),
      accountB.page.evaluate(async () => { await loadConversations(); })
    ]);
    await Promise.all([
      openGroupChat(accountA.page, groupSettingsConversation, groupSettingsTitle),
      openGroupChat(accountB.page, groupSettingsConversation, groupSettingsTitle)
    ]);
    assert.equal(await accountA.page.locator('#messageInput').isDisabled(), false,
      'The owner must be able to send before enabling admin-only mode.');
    assert.equal(await accountB.page.locator('#messageInput').isDisabled(), false,
      'The ordinary member must be able to send before enabling admin-only mode.');

    console.log('BROWSER_E2E_STEP=owner enables admin-only group messaging through the real UI');
    await accountA.page.locator('#chatHeaderMenuBtn').click();
    await accountA.page.locator('#groupInfoBtn').click();
    const ownerGroupToggle = accountA.page.locator('#groupManagementBody input[type="checkbox"]').first();
    await ownerGroupToggle.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await ownerGroupToggle.isDisabled(), false, 'The group owner must be allowed to edit group settings.');
    await ownerGroupToggle.check();
    await accountA.page.waitForFunction(
      async id => {
        const result = await eval('supabaseClient').from('conversation_group_settings')
          .select('only_admins_can_send').eq('conversation_id', id).single();
        return !result.error && result.data?.only_admins_can_send === true;
      },
      groupSettingsConversation,
      { timeout: 20000 }
    );

    console.log('BROWSER_E2E_STEP=ordinary member receives group settings over authenticated Realtime');
    await accountB.page.waitForFunction(
      () => eval('state.groupSettings?.only_admins_can_send') === true
        && document.getElementById('messageInput')?.disabled === true,
      null,
      { timeout: 30000 }
    );
    await accountB.page.locator('#chatHeaderMenuBtn').click();
    await accountB.page.locator('#groupInfoBtn').click();
    const memberGroupToggle = accountB.page.locator('#groupManagementBody input[type="checkbox"]').first();
    await memberGroupToggle.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await memberGroupToggle.isDisabled(), true,
      'The ordinary member must not be offered an enabled group-settings control.');
    console.log('BROWSER_E2E_GROUP_SETTINGS_REALTIME=PASSED');
    console.log('BROWSER_E2E_GROUP_MEMBER_COMPOSER_LOCK=PASSED');

    console.log('BROWSER_E2E_STEP=ordinary member attempts a direct unauthorized settings update');
    const unauthorizedSettingsResponse = await fetch(
      new URL('/rest/v1/conversation_group_settings?conversation_id=eq.' + groupSettingsConversation, api.origin),
      {
        method: 'PATCH',
        headers: {
          apikey: anonKey,
          Authorization: 'Bearer ' + tokenB,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({ only_admins_can_send: false, updated_by: users.direct_b })
      }
    );
    const unauthorizedSettingsText = await unauthorizedSettingsResponse.text();
    let unauthorizedSettingsRows = [];
    try { unauthorizedSettingsRows = unauthorizedSettingsText ? JSON.parse(unauthorizedSettingsText) : []; }
    catch { throw new Error('Unauthorized group settings update returned an unreadable response.'); }
    const rejectedByPolicy = [401, 403].includes(unauthorizedSettingsResponse.status)
      || (unauthorizedSettingsResponse.ok && Array.isArray(unauthorizedSettingsRows) && unauthorizedSettingsRows.length === 0);
    assert.equal(rejectedByPolicy, true,
      'RLS must reject or affect zero rows for an ordinary member attempting to update group settings.');
    const ownerVerifiedSettings = await apiCall(
      '/rest/v1/conversation_group_settings?select=only_admins_can_send,updated_by&conversation_id=eq.' + groupSettingsConversation,
      { token: tokenA }
    );
    assert.equal(ownerVerifiedSettings.length, 1);
    assert.equal(ownerVerifiedSettings[0].only_admins_can_send, true,
      'The unauthorized member request must not revert or alter the owner-saved setting.');
    assert.equal(ownerVerifiedSettings[0].updated_by, users.direct_a,
      'The unauthorized member request must not change the recorded settings actor.');
    console.log('BROWSER_E2E_GROUP_SETTINGS_RLS_DENIAL=PASSED');

    console.log('BROWSER_E2E_STEP=return both sessions to the original direct conversation');
    await Promise.all([
      openDirectChat(accountA.page, 'Direct Test B'),
      openDirectChat(accountB.page, 'Direct Test A')
    ]);

    console.log('BROWSER_E2E_STEP=attach an unfiltered authenticated Realtime diagnostic observer');
    await accountB.page.evaluate(() => {
      window.__BIZMIND_E2E_REALTIME_OBSERVER__ = { status: 'CONNECTING', event: null };
      const client = eval('supabaseClient');
      window.__BIZMIND_E2E_REALTIME_CHANNEL__ = client.channel('e2e-observer-' + crypto.randomUUID())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, payload => {
          window.__BIZMIND_E2E_REALTIME_OBSERVER__.event = {
            id: payload.new?.id || null,
            conversationId: payload.new?.conversation_id || null
          };
        })
        .subscribe(status => { window.__BIZMIND_E2E_REALTIME_OBSERVER__.status = status; });
    });
    await accountB.page.waitForFunction(
      () => window.__BIZMIND_E2E_REALTIME_OBSERVER__?.status === 'SUBSCRIBED',
      null,
      { timeout: 20000 }
    );
    await accountB.page.evaluate(conversationId => {
      const client = eval('supabaseClient');
      const filter = 'conversation_id=eq.' + conversationId;
      window.__BIZMIND_E2E_FILTERED_OBSERVER__ = { status: 'CONNECTING', event: null, filter };
      window.__BIZMIND_E2E_FILTERED_CHANNEL__ = client.channel('e2e-filtered-observer-' + crypto.randomUUID())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter }, payload => {
          window.__BIZMIND_E2E_FILTERED_OBSERVER__.event = {
            id: payload.new?.id || null,
            conversationId: payload.new?.conversation_id || null
          };
        })
        .subscribe(status => { window.__BIZMIND_E2E_FILTERED_OBSERVER__.status = status; });
    }, conversation);
    await accountB.page.waitForFunction(
      () => window.__BIZMIND_E2E_FILTERED_OBSERVER__?.status === 'SUBSCRIBED',
      null,
      { timeout: 20000 }
    );

    console.log('BROWSER_E2E_STEP=inject message send, ambiguous commit and storage upload failures');
    await runMessageSendChaosE2E({ page: accountA.page, conversationId: conversation });

    const message = 'Local staging E2E ' + Date.now() + ' ' + Math.random().toString(36).slice(2, 10);
    console.log('BROWSER_E2E_STEP=send a message from account A through the real composer');
    await accountA.page.locator('#messageInput').click();
    await accountA.page.locator('#messageInput').pressSequentially(message);
    assert.equal(await accountA.page.locator('#messageInput').inputValue(), message,
      'The real keyboard must enter text into the message composer.');
    await accountA.page.locator('#sendBtn').click();
    await accountA.page.locator('#messages .message').filter({ hasText: message }).waitFor({ state: 'visible', timeout: 20000 });

    console.log('BROWSER_E2E_STEP=verify account B receives the message in its browser session');
    const receivedMessage = accountB.page.locator('#messages .message').filter({ hasText: message });
    await receivedMessage.waitFor({ state: 'visible', timeout: 45000 });
    assert.equal(await receivedMessage.count(), 1, 'Account B must render the incoming message exactly once.');
    const realtime = await accountB.page.evaluate(() => ({
      appChannel: (() => { const channel = eval('state.channel'); return { topic: channel?.topic || null, state: channel?.state || null, private: channel?.params?.config?.private === true, joined: typeof channel?.isJoined === 'function' ? channel.isJoined() : null, bindings: Array.isArray(channel?.bindings) ? channel.bindings.map(binding => ({ type: binding.type, event: binding.filter?.event, schema: binding.filter?.schema, table: binding.filter?.table, filter: binding.filter?.filter })) : null }; })(),
      typingChannel: (() => { const channel = eval('state.typingChannel'); return { topic: channel?.topic || null, state: channel?.state || null, private: channel?.params?.config?.private === true, joined: typeof channel?.isJoined === 'function' ? channel.isJoined() : null }; })(),
      status: eval('state.realtimeStatus'),
      lastEvent: eval('state.diagnostics.lastRealtimeEvent'),
      lastRealtimeConversation: eval('state.diagnostics.lastRealtimeConversationId'),
      activeConversation: eval('state.active?.id'),
      observer: window.__BIZMIND_E2E_REALTIME_OBSERVER__,
      filteredObserver: window.__BIZMIND_E2E_FILTERED_OBSERVER__
    }));
    console.log('BROWSER_E2E_APP_CHANNEL_DIAGNOSTICS=' + JSON.stringify(realtime.appChannel));
    console.log('BROWSER_E2E_OBSERVER_DIAGNOSTICS=' + JSON.stringify({ observer: realtime.observer, filteredObserver: realtime.filteredObserver, appStatus: realtime.status, appLastEvent: realtime.lastEvent }));
    assert.equal(realtime.status, 'SUBSCRIBED', 'Account B must be subscribed to Supabase Realtime.');
    assert.equal(realtime.appChannel?.private, true, 'Application conversation channel must be authorized as a private Realtime channel.');
    assert.equal(realtime.typingChannel?.private, true, 'Typing channel must be private.');
    assert.equal(realtime.typingChannel?.state, 'joined', 'Typing private channel must join successfully for a conversation member.');
    assert.equal(realtime.activeConversation, conversation, 'Account B must have the expected conversation active.');
    assert.equal(realtime.observer?.status, 'SUBSCRIBED', 'Independent Realtime observer must be subscribed.');
    assert.equal(realtime.observer?.event?.conversationId, conversation, 'Unfiltered Realtime observer must receive the test insert.');
    assert.equal(realtime.filteredObserver?.status, 'SUBSCRIBED', 'Independent filtered Realtime observer must be subscribed.');
    assert.equal(realtime.filteredObserver?.event?.conversationId, conversation, 'Independent UUID-filtered observer must receive the test insert.');
    assert.equal(realtime.lastEvent, 'INSERT', 'Application channel must receive the message through Realtime, not only polling.');
    assert.equal(realtime.lastRealtimeConversation, conversation, 'Application Realtime handler must record only its active conversation.');
    const typingSend = await accountB.page.evaluate(async () => {
      const channel = eval('state.typingChannel');
      const result = await channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: eval('state.user.id'), name: 'E2E', is_typing: true } });
      return result === 'ok' || result?.status === 'ok';
    });
    assert.equal(typingSend, true, 'A verified conversation member must be allowed to broadcast on the private typing topic.');

    console.log('BROWSER_E2E_STEP=verify conversation search lazy-loads only after explicit UI interaction');
    const searchWasPreloaded = await accountB.page.evaluate(
      () => typeof window.BizmindConversationSearch !== 'undefined'
    );
    assert.equal(searchWasPreloaded, false,
      'Conversation search module must not be present before the user opens search.');
    // Search lives inside the chat header overflow menu; open that menu before
    // interacting with its search action so the test follows the real UI path.
    await accountB.page.locator('#chatHeaderMenuBtn').click();
    await accountB.page.locator('#chatSearchBtn').waitFor({ state: 'visible' });
    await accountB.page.locator('#chatSearchBtn').click();
    await accountB.page.locator('#chatSearchPanel').waitFor({ state: 'visible' });
    await accountB.page.locator('#chatSearchInput').click();
    await accountB.page.locator('#chatSearchInput').pressSequentially(message);
    assert.equal(await accountB.page.locator('#chatSearchInput').inputValue(), message,
      'The real keyboard must enter text into the active-conversation search field.');
    const searchResult = accountB.page.locator('#chatSearchResults .chat-search-result')
      .filter({ hasText: message });
    await searchResult.waitFor({ state: 'visible', timeout: 20000 });
    assert.equal(await searchResult.count(), 1,
      'The actual conversation search UI must render the matching persisted message exactly once.');
    const searchWasLoadedOnDemand = await accountB.page.evaluate(() => ({
      facadeReady: typeof window.BizmindConversationSearch?.searchConversationMessages === 'function',
      loaderAvailable: typeof window.BizmindLazyModuleLoader?.load === 'function'
    }));
    assert.equal(searchWasLoadedOnDemand.loaderAvailable, true,
      'The lazy loader must remain available to the application.');
    assert.equal(searchWasLoadedOnDemand.facadeReady, true,
      'The search facade must be ready after the UI interaction completes.');
    console.log('BROWSER_E2E_LAZY_SEARCH_NOT_PRELOADED=PASSED');
    console.log('BROWSER_E2E_LAZY_SEARCH_UI_RESULT=PASSED');

    console.log('BROWSER_E2E_STEP=prove cross-conversation event isolation for a user in two conversations');
    const secondConversation = randomUUID();
    const provisionSecondConversation = spawnSync('psql', [
      '--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1',
      '--set=conversation_id=' + secondConversation,
      '--set=user_id=' + users.direct_b,
      rawDb
    ], {
      encoding: 'utf8',
      input: `
        INSERT INTO public.conversations (id, type, title, created_by)
        VALUES (:'conversation_id'::uuid, 'group', 'Realtime Isolation E2E', :'user_id'::uuid);
        INSERT INTO public.conversation_members (conversation_id, user_id, role)
        VALUES (:'conversation_id'::uuid, :'user_id'::uuid, 'owner');
      `,
      env: { PATH: process.env.PATH || '', PGCONNECT_TIMEOUT: '5' }
    });
    if (provisionSecondConversation.error || provisionSecondConversation.status !== 0) {
      throw new Error('Could not provision the isolated second conversation in disposable local Supabase: '
        + (provisionSecondConversation.stderr || provisionSecondConversation.error?.message || 'unknown error'));
    }
    const foreignMessage = 'Foreign conversation isolation ' + Date.now() + ' ' + Math.random().toString(36).slice(2, 10);
    await accountB.page.evaluate(value => { window.__BIZMIND_E2E_FOREIGN_MESSAGE__ = value; }, foreignMessage);
    await apiCall('/rest/v1/chat_messages', {
      method: 'POST',
      token: tokenB,
      body: { conversation_id: secondConversation, sender_id: users.direct_b, content: foreignMessage }
    });
    await accountB.page.waitForFunction(
      expected => window.__BIZMIND_E2E_REALTIME_OBSERVER__?.event?.conversationId === expected,
      secondConversation,
      { timeout: 20000 }
    );
    await accountB.page.waitForFunction(
      expected => eval('state.diagnostics.lastRealtimeReceivedConversationId') === expected,
      secondConversation,
      { timeout: 20000 }
    );
    const isolation = await accountB.page.evaluate(() => ({
      appReceivedConversation: eval('state.diagnostics.lastRealtimeReceivedConversationId'),
      appConversation: eval('state.diagnostics.lastRealtimeConversationId'),
      activeConversation: eval('state.active?.id'),
      foreignMessageVisible: document.querySelector('#messages')?.innerText.includes(window.__BIZMIND_E2E_FOREIGN_MESSAGE__ || '__not_set__') || false
    }));
    assert.equal(isolation.appReceivedConversation, secondConversation, 'The application channel itself must receive the foreign conversation INSERT.');
    assert.equal(isolation.activeConversation, conversation, 'Account B must remain in the original active conversation.');
    assert.equal(isolation.appConversation, conversation, 'Foreign conversation CDC events must not enter the active app handler.');
    assert.equal(isolation.foreignMessageVisible, false, 'A message from another conversation must never render in the active chat.');

    console.log('BROWSER_E2E_STEP=run phase 3 concurrency and reload recovery stress suite');
    const phase3Recovery = await runConcurrencyRecoveryChaosE2E({
      page: accountB.page,
      apiCall,
      accessToken: tokenA,
      senderId: users.direct_a,
      conversationId: conversation,
      reopenChat: async () => {
        await accountB.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await accountB.page.locator('#app:not(.hidden)').waitFor({ state: 'visible', timeout: 45000 });
        await openDirectChat(accountB.page, 'Direct Test A');
      }
    });

    console.log('BROWSER_E2E_STEP=reattach Realtime diagnostic observers after phase 3 page reload');
    await accountB.page.evaluate(conversationId => {
      const client = eval('supabaseClient');
      window.__BIZMIND_E2E_REALTIME_OBSERVER__ = { status: 'CONNECTING', event: null };
      window.__BIZMIND_E2E_REALTIME_CHANNEL__ = client.channel('e2e-observer-' + crypto.randomUUID())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, payload => {
          window.__BIZMIND_E2E_REALTIME_OBSERVER__.event = {
            id: payload.new?.id || null,
            conversationId: payload.new?.conversation_id || null
          };
        })
        .subscribe(status => { window.__BIZMIND_E2E_REALTIME_OBSERVER__.status = status; });
      const filter = 'conversation_id=eq.' + conversationId;
      window.__BIZMIND_E2E_FILTERED_OBSERVER__ = { status: 'CONNECTING', event: null, filter };
      window.__BIZMIND_E2E_FILTERED_CHANNEL__ = client.channel('e2e-filtered-observer-' + crypto.randomUUID())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter }, payload => {
          window.__BIZMIND_E2E_FILTERED_OBSERVER__.event = {
            id: payload.new?.id || null,
            conversationId: payload.new?.conversation_id || null
          };
        })
        .subscribe(status => { window.__BIZMIND_E2E_FILTERED_OBSERVER__.status = status; });
    }, conversation);
    await accountB.page.waitForFunction(
      () => window.__BIZMIND_E2E_REALTIME_OBSERVER__?.status === 'SUBSCRIBED'
        && window.__BIZMIND_E2E_FILTERED_OBSERVER__?.status === 'SUBSCRIBED',
      null,
      { timeout: 20000 }
    );

    console.log('BROWSER_E2E_STEP=run phase 5 Realtime network partition and reconnect recovery chaos suite');
    await runRealtimeNetworkPartitionChaosE2E({
      page: accountB.page,
      apiCall,
      accessToken: tokenA,
      senderId: users.direct_a,
      conversationId: conversation
    });

    console.log('BROWSER_E2E_STEP=run phase 6 one-thousand-message soak and heap leak detection');
    await runSoakMemoryLeakBrowserE2E({
      page: accountB.page,
      apiCall,
      accessToken: tokenA,
      senderId: users.direct_a,
      conversationId: conversation
    });

    console.log('BROWSER_E2E_STEP=reload account B and verify paginated durable message history');
    await accountB.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await accountB.page.locator('#app:not(.hidden)').waitFor({ state: 'visible', timeout: 45000 });
    await openDirectChat(accountB.page, 'Direct Test A');

    // The production loader intentionally fetches the newest 50 rows on initial load.
    // After a 1,000-message soak, the original pre-soak message is older than that
    // window: verify its durable DB row independently, and verify the newest row
    // from the persisted window is actually rendered after reload.
    const originalMessageQuery = new URLSearchParams({
      select: 'id,content,conversation_id',
      conversation_id: 'eq.' + conversation,
      content: 'eq.' + message
    });
    const originalPersistedRows = await apiCall(
      '/rest/v1/chat_messages?' + originalMessageQuery.toString(),
      { token: tokenA }
    );
    assert.equal(originalPersistedRows.length, 1,
      'The original pre-soak message must remain persisted exactly once after reload.');

    const latestMessageQuery = new URLSearchParams({
      select: 'id,content,conversation_id',
      conversation_id: 'eq.' + conversation,
      order: 'created_at.desc,id.desc',
      limit: '1'
    });
    const [latestPersistedMessage] = await apiCall(
      '/rest/v1/chat_messages?' + latestMessageQuery.toString(),
      { token: tokenA }
    );
    assert.ok(latestPersistedMessage?.content,
      'The latest persisted conversation message must be available after reload.');
    const reloadedLatestMessage = accountB.page.locator('#messages .message')
      .filter({ hasText: latestPersistedMessage.content });
    await reloadedLatestMessage.waitFor({ state: 'visible', timeout: 20000 });
    assert.equal(await reloadedLatestMessage.count(), 1,
      'Reloaded newest-message window must render its latest persisted message exactly once.');
    console.log('BROWSER_E2E_PAGINATED_HISTORY_RECOVERY=PASSED');
    console.log('BROWSER_E2E_ORIGINAL_MESSAGE_DURABILITY=PASSED');

    console.log('BROWSER_E2E_STEP=exercise encrypted backup and real restore against disposable local Supabase');
    await runBackupRestoreBrowserE2E({ accountA, accountB, userA: users.direct_a, userB: users.direct_b, conversationId: conversation });

    console.log('BROWSER_E2E_STEP=verify session and message recovery after a full browser process restart');
    const accountBStorageState = await accountB.context.storageState();
    await accountA.context.close();
    await accountB.context.close();
    await browser.close();
    browser = await chromium.launch({ headless: true });
    const restartedAccountB = await createUserPage('direct-b@bizmindmakers.test', { storageState: accountBStorageState });
    accountB.context = restartedAccountB.context;
    accountB.page = restartedAccountB.page;
    await openDirectChat(accountB.page, 'Direct Test A');
    await runBrowserRestartRecoveryE2E({
      page: accountB.page,
      conversationId: conversation,
      expectedPrefix: phase3Recovery.prefix
    });

    console.log('BROWSER_E2E_STEP=log out and prove the authenticated session cannot be restored');
    await restartedAccountB.page.locator('#logoutBtn').click();
    await restartedAccountB.page.locator('#auth').waitFor({ state: 'visible', timeout: 30000 });
    await restartedAccountB.page.locator('#app').waitFor({ state: 'hidden', timeout: 15000 });
    await restartedAccountB.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await restartedAccountB.page.locator('#auth').waitFor({ state: 'visible', timeout: 30000 });
    await restartedAccountB.page.locator('#app').waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(await restartedAccountB.page.locator('#authSubmit').isVisible(), true,
      'After logout and a further reload, the browser must remain on the login screen.');
    console.log('BROWSER_E2E_LOGOUT=PASSED');
    console.log('BROWSER_E2E_LOGOUT_SESSION_NOT_RESTORED=PASSED');

    assert.deepEqual(cloudSupabaseRequests, [], 'The browser attempted to reach a hosted Supabase endpoint; the request was blocked.');
    assert.deepEqual(productionRequests, [], 'The browser attempted to contact the production Supabase project.');
    assert.deepEqual(pageErrors, [], 'The browser raised an uncaught JavaScript exception.');
    console.log('BROWSER_E2E_RESULT=PASSED');
    console.log('BROWSER_E2E_ACCOUNTS=2');
    console.log('BROWSER_E2E_MESSAGE_PERSISTENCE=PASSED');
    console.log('BROWSER_E2E_CROSS_SESSION_DELIVERY=PASSED');
    console.log('BROWSER_E2E_PRODUCTION_REQUESTS=0');
    console.log('BROWSER_E2E_CLOUD_SUPABASE_REQUESTS=0');
  } finally {
    await accountA.context.close();
    await accountB.context.close();
  }
} catch (error) {
  console.error(error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
