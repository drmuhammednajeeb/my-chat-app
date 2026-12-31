import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const cssPaths = ['../../modules/app-shell.css','../../modules/responsive-layout.css','../../styles/theme-tokens.css','../../app-overrides.css','../../modules/application-shell.css'];
const [styles, hostSource, templateSource] = await Promise.all([
  Promise.all(cssPaths.map(path => readFile(new URL(path, import.meta.url), 'utf8'))),
  readFile(new URL('../../modules/workspace-host-controller.js', import.meta.url), 'utf8'),
  readFile(new URL('../../index.template.html', import.meta.url), 'utf8')
]);
const fixture = [
'<!doctype html><html lang="ar" dir="rtl" class="light" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>',
'<div id="app" class="app"><header id="appIdentityHeader" class="app-identity-header"><div class="app-identity-brand"><strong>BizmindMakers Chat Pro</strong><span>مساحة تواصلك الذكية</span></div><div class="app-identity-profile"><strong>مستخدم تجريبي</strong></div></header><nav id="appNavigationRail" class="app-navigation-rail" aria-label="التنقل الرئيسي">',
'<div class="sidebar-tabs" role="tablist" aria-label="مساحات التطبيق">',
'<button id="chatsTab" class="sidebar-tab active" type="button" role="tab" aria-label="المحادثات" aria-selected="true">المحادثات</button>',
'<button id="statusTab" class="sidebar-tab" type="button" role="tab" aria-label="الحالة" aria-selected="false">الحالة</button>',
'<button id="groupsTab" class="sidebar-tab" type="button" role="tab" aria-label="المجموعات" aria-selected="false">المجموعات</button>',
'<button id="channelsTab" class="sidebar-tab" type="button" role="tab" aria-label="القنوات" aria-selected="false">القنوات</button>',
'<button id="teamTab" class="sidebar-tab" type="button" role="tab" aria-label="إدارة الفريق" aria-selected="false">الفريق</button></div>',
'<div class="app-rail-actions"><button id="logoutBtn" type="button" aria-label="تسجيل الخروج">خروج</button></div></nav>',
'<aside id="sidebar" class="sidebar"><div class="searchbox"><input id="search" type="search" aria-label="البحث"></div>',
'<div id="conversationList" class="conversation-list"><button class="conversation active" type="button">محادثة تجريبية</button></div></aside>',
'<main id="chat" class="chat"><section id="statusPage" aria-hidden="true" hidden></section><section id="teamDashboard" aria-hidden="true" hidden></section>',
'<header class="chat-head"><button class="mobile-back" type="button" aria-label="العودة">رجوع</button><h1>مساحة العمل</h1></header>',
'<section id="messages" class="messages"><div class="message"><div class="bubble">رسالة اختبارية</div></div></section>',
'<div class="composer-wrap"><div class="composer"><textarea class="field" aria-label="اكتب رسالة"></textarea><button class="send" type="button">إرسال</button></div></div></main></div></body></html>'
].join('');

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function createPage(width, height = 844) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: width <= 760, hasTouch: width <= 760 });
  await page.setContent(fixture);
  for (const css of styles) await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: hostSource });
  await page.evaluate(() => {
    window.workspaceHost = window.BizmindWorkspaceHost.create({
      document,
      isAuthorized: section => section !== 'team' || window.teamAdmin === true
    });
  });
  return page;
}

test('browser: production shell CSS preserves representative RTL fixture geometry across mobile, tablet and desktop viewports', async () => {
  for (const width of [320, 360, 390, 430, 760, 761, 768, 1024, 1280, 1440]) {
    const page = await createPage(width);
    try {
      const layout = await page.evaluate(() => {
        const rect = selector => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
        };
        return {
          viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth },
          direction: getComputedStyle(document.documentElement).direction,
          sidebarDirection: getComputedStyle(document.querySelector('#sidebar')).direction,
          rail: rect('#appNavigationRail'), sidebar: rect('#sidebar'), workspace: rect('#chat'),
          railDisplay: getComputedStyle(document.querySelector('#appNavigationRail')).flexDirection,
          sidebarPosition: getComputedStyle(document.querySelector('#sidebar')).position,
          listOverflow: getComputedStyle(document.querySelector('#conversationList')).overflowY,
          messagesOverflow: getComputedStyle(document.querySelector('#messages')).overflowY
        };
      });
      assert.equal(layout.direction, 'rtl', width + 'px root direction');
      assert.equal(layout.sidebarDirection, 'rtl', width + 'px list pane direction');
      assert.ok(layout.viewport.documentWidth <= width, width + 'px horizontal document overflow: ' + layout.viewport.documentWidth);
      assert.ok(layout.rail.width > 0 && layout.sidebar.width > 0 && layout.workspace.width > 0, width + 'px shell pane collapsed');
      assert.match(layout.listOverflow, /auto|scroll/, width + 'px list pane must own vertical scrolling');
      assert.match(layout.messagesOverflow, /auto|scroll/, width + 'px message timeline must own vertical scrolling');
      if (width <= 760) {
        assert.equal(layout.railDisplay, 'row', width + 'px mobile navigation rail');
        assert.equal(layout.sidebarPosition, 'absolute', width + 'px mobile list pane positioning');
        assert.ok(layout.rail.y >= layout.viewport.height - 66, width + 'px bottom navigation rail must remain in the bottom safe-area region');
        assert.ok(layout.sidebar.bottom <= layout.rail.y + 1, width + 'px list pane must stop above the bottom navigation rail');
      } else {
        assert.equal(layout.railDisplay, 'column', width + 'px desktop navigation rail');
        assert.equal(layout.sidebarPosition, 'static', width + 'px desktop list pane positioning');
        assert.ok(layout.rail.x > layout.sidebar.x && layout.sidebar.x > layout.workspace.x,
          width + 'px RTL pane order must be rail, list, workspace from right to left');
      }
    } finally { await page.close(); }
  }
});

test('browser: keyboard navigation exposes labeled tabs, visible focus and reduced-motion behavior', async () => {
  const page = await createPage(390);
  try {
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => ({
      id: document.activeElement.id,
      visible: document.activeElement.matches(':focus-visible'),
      outline: getComputedStyle(document.activeElement).outlineStyle,
      width: getComputedStyle(document.activeElement).outlineWidth,
      tabLabels: [...document.querySelectorAll('#appNavigationRail [role="tab"]')].map(node => node.getAttribute('aria-label'))
    }));
    assert.equal(focus.id, 'chatsTab');
    assert.equal(focus.visible, true);
    assert.equal(focus.outline, 'solid');
    assert.ok(parseFloat(focus.width) >= 2);
    assert.deepEqual(focus.tabLabels, ['المحادثات', 'الحالة', 'المجموعات', 'القنوات', 'إدارة الفريق']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const transition = await page.locator('#sidebar').evaluate(node => getComputedStyle(node).transitionDuration);
    assert.equal(transition, '0s');
  } finally { await page.close(); }
});

test('browser: workspace visibility and team authorization remain isolated in the browser', async () => {
  const page = await createPage(1024);
  try {
    const result = await page.evaluate(() => {
      const before = window.workspaceHost.getSnapshot();
      const denied = window.workspaceHost.activate('team');
      const afterDenied = window.workspaceHost.getSnapshot();
      window.teamAdmin = true;
      const allowed = window.workspaceHost.activate('team');
      const teamVisible = document.querySelector('#teamDashboard').getAttribute('aria-hidden');
      const statusHidden = document.querySelector('#statusPage').getAttribute('aria-hidden');
      const statusAllowed = window.workspaceHost.activate('status');
      return {
        denied, beforeRevision: before.revision, deniedRevision: afterDenied.revision,
        allowed, teamVisible, statusHidden, statusAllowed,
        teamHiddenAfterStatus: document.querySelector('#teamDashboard').getAttribute('aria-hidden'),
        statusVisible: document.querySelector('#statusPage').getAttribute('aria-hidden')
      };
    });
    assert.equal(result.denied, false);
    assert.equal(result.deniedRevision, result.beforeRevision);
    assert.equal(result.allowed, true);
    assert.equal(result.teamVisible, 'false');
    assert.equal(result.statusHidden, 'true');
    assert.equal(result.statusAllowed, true);
    assert.equal(result.teamHiddenAfterStatus, 'true');
    assert.equal(result.statusVisible, 'false');
  } finally { await page.close(); }
});

test('browser: repeated viewport changes preserve bounded shell geometry without horizontal layout shift', async () => {
  const page = await createPage(390);
  try {
    for (const width of [390, 768, 1280, 360, 1024, 320, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      const metrics = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        appWidth: document.querySelector('#app').getBoundingClientRect().width,
        paneCount: ['#appNavigationRail', '#sidebar', '#chat'].filter(selector => document.querySelector(selector)).length
      }));
      assert.ok(metrics.documentWidth <= width, 'resize to ' + width + 'px introduced horizontal overflow');
      assert.equal(metrics.appWidth, width, 'app shell should track the viewport at ' + width + 'px');
      assert.equal(metrics.paneCount, 3, 'all three shell regions remain mounted at ' + width + 'px');
    }
  } finally { await page.close(); }
});


test('browser: mobile More menu opens, exposes secondary destinations, closes on selection, outside click and Escape', async () => {
 const page = await createPage(390);
 try {
  await page.setContent(fixture);
  await page.addStyleTag({content:styles[4]+'\\n#appIdentityHeader{display:none!important}'});
  await page.evaluate(() => {
   const nav=document.querySelector('#appNavigationRail'),tabs=nav.querySelector('.sidebar-tabs');
   const panel=document.createElement('div');panel.id='mobileMorePanel';panel.className='mobile-more-panel';
   const sections=document.createElement('div');sections.className='mobile-more-sections';sections.setAttribute('role','tablist');
   sections.append(document.querySelector('#channelsTab'),document.querySelector('#teamTab'));
   const actions=nav.querySelector('.app-rail-actions');
   const logout=document.createElement('button');logout.id='logoutBtn';logout.type='button';logout.className='sidebar-tab mobile-more-logout';logout.textContent='تسجيل الخروج';
   const theme=document.createElement('button');theme.id='appThemeToggle';theme.type='button';theme.textContent='المظهر';
   const notifications=document.createElement('button');notifications.id='notificationBell';notifications.type='button';notifications.textContent='الإشعارات';
   actions.prepend(theme,notifications);panel.append(sections,logout,actions);
   const toggle=document.createElement('button');toggle.id='mobileMoreToggle';toggle.type='button';toggle.className='sidebar-tab mobile-more-toggle';toggle.setAttribute('aria-controls','mobileMorePanel');toggle.setAttribute('aria-expanded','false');toggle.textContent='المزيد';
   tabs.append(toggle);nav.append(panel);
  });
  const scriptStart=templateSource.indexOf('const mobileMoreToggle=$(');
  const scriptEnd=templateSource.indexOf("$('browseUsersBtn')",scriptStart);
  assert.ok(scriptStart>=0&&scriptEnd>scriptStart,'production More-menu controller is present in the application template');
  await page.addScriptTag({content:`window.$=id=>document.getElementById(id);window.setSidebarView=section=>{window.lastSidebarView=section};${templateSource.slice(scriptStart,scriptEnd)}document.querySelector('#channelsTab').onclick=()=>window.setSidebarView('channels');`});
  await page.locator('#mobileMoreToggle').click();
  assert.equal(await page.locator('#mobileMoreToggle').getAttribute('aria-expanded'),'true');
  const moreOrder=await page.locator('#mobileMorePanel').locator('button').evaluateAll(nodes=>nodes.map(node=>node.id));
  assert.ok(moreOrder.indexOf('channelsTab')<moreOrder.indexOf('teamTab')&&moreOrder.indexOf('teamTab')<moreOrder.indexOf('logoutBtn'),'More menu order must be Channels, Team, then Logout');
  assert.equal(await page.locator('#mobileMorePanel').isVisible(),true);
  await page.locator('#channelsTab').click();
  assert.equal(await page.locator('#mobileMoreToggle').getAttribute('aria-expanded'),'false');
  await page.locator('#mobileMoreToggle').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#mobileMorePanel').isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'mobileMoreToggle');
  await page.locator('#mobileMoreToggle').click();
  await page.locator('#chatsTab').click();
  assert.equal(await page.locator('#mobileMoreToggle').getAttribute('aria-expanded'),'false');
 } finally { await page.close(); }
});

test('browser: mobile conversation mode hides the global shell and restores it on back', async () => {
 const page=await createPage(390);
 try {
  const start=templateSource.indexOf('function setConversationShellMode(isOpen){');
  const end=templateSource.indexOf('\nasync function performOpenConversation',start);
  assert.ok(start>=0&&end>start,'production shell mode helper exists');
  await page.addScriptTag({content:'window.$=id=>document.getElementById(id);\n'+templateSource.slice(start,end)});
  const home=await page.evaluate(()=>({header:getComputedStyle(document.querySelector('#appIdentityHeader')).display,rail:getComputedStyle(document.querySelector('#appNavigationRail')).display,sidebar:getComputedStyle(document.querySelector('#sidebar')).display,top:document.querySelector('#chat').getBoundingClientRect().top}));
  assert.notEqual(home.header,'none'); assert.notEqual(home.rail,'none'); assert.notEqual(home.sidebar,'none'); assert.ok(home.top>=69);
  await page.evaluate(()=>window.setConversationShellMode(true));
  const active=await page.evaluate(()=>{const chat=document.querySelector('#chat'),r=chat.getBoundingClientRect();return {header:getComputedStyle(document.querySelector('#appIdentityHeader')).display,rail:getComputedStyle(document.querySelector('#appNavigationRail')).display,sidebar:getComputedStyle(document.querySelector('#sidebar')).display,top:r.top,bottom:r.bottom,height:innerHeight,padding:getComputedStyle(chat).paddingBottom}});
  assert.equal(active.header,'none'); assert.equal(active.rail,'none'); assert.equal(active.sidebar,'none'); assert.ok(active.top<=1); assert.ok(Math.abs(active.bottom-active.height)<=1); assert.equal(active.padding,'0px');
  await page.evaluate(()=>window.setConversationShellMode(false));
  const restored=await page.evaluate(()=>({header:getComputedStyle(document.querySelector('#appIdentityHeader')).display,rail:getComputedStyle(document.querySelector('#appNavigationRail')).display,sidebar:getComputedStyle(document.querySelector('#sidebar')).display,top:document.querySelector('#chat').getBoundingClientRect().top,padding:getComputedStyle(document.querySelector('#chat')).paddingBottom}));
  assert.notEqual(restored.header,'none'); assert.notEqual(restored.rail,'none'); assert.notEqual(restored.sidebar,'none'); assert.ok(restored.top>=69); assert.ok(parseFloat(restored.padding)>=64);
 } finally { await page.close(); }
 const desktop=await createPage(1024);
 try {
  const start=templateSource.indexOf('function setConversationShellMode(isOpen){'),end=templateSource.indexOf('\nasync function performOpenConversation',start);
  await desktop.addScriptTag({content:'window.$=id=>document.getElementById(id);\n'+templateSource.slice(start,end)});
  await desktop.evaluate(()=>window.setConversationShellMode(true));
  const layout=await desktop.evaluate(()=>({header:getComputedStyle(document.querySelector('#appIdentityHeader')).display,rail:getComputedStyle(document.querySelector('#appNavigationRail')).display}));
  assert.notEqual(layout.header,'none'); assert.notEqual(layout.rail,'none');
 } finally { await desktop.close(); }
});