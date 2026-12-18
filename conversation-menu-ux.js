/* Conversation menu UX refactor — 2026-12-19
 * Presentation-only grouping. Existing action IDs, handlers and data flows remain intact.
 */
(function (root) {
  'use strict';
  const GROUPS = [
    { id: 'conversation-menu-context', label: 'المحادثة', items: ['conversationWorkspaceBtn', 'groupInfoBtn'] },
    { id: 'conversation-menu-organize', label: 'الوصول والتنظيم', items: ['directShortcutBtn', 'archiveConversationBtn', 'favoriteConversationBtn', 'starredMessagesBtn', 'addToCustomListBtn'] },
    { id: 'conversation-menu-notifications', label: 'الإشعارات', items: ['muteNotificationsBtn', 'notificationSettingsBtn'] },
    { id: 'conversation-menu-actions', label: 'أدوات المحادثة', items: ['selectMessagesBtn', 'chatSearchBtn'] },
    { id: 'conversation-menu-session', label: 'إجراءات المحادثة', items: ['closeConversationBtn', 'directClearBtn', 'clearConversationBtn', 'leaveGroupBtn'] },
    { id: 'conversation-menu-app', label: 'التطبيق', items: ['installAppBtn', 'refreshBtn', 'debugBtn', 'shareChannelBtn'] }
  ];
  const REDUNDANT_GROUP_SHORTCUTS = ['disappearingBtn', 'groupThemeBtn'];
  let observer = null;
  let applying = false;

  function ensureGroups(menu) {
    if (menu.dataset.organized === 'true') return;
    GROUPS.forEach(group => {
      const section = root.document.createElement('section');
      section.className = 'conversation-menu-section';
      section.id = group.id;
      section.setAttribute('role', 'group');
      section.setAttribute('aria-label', group.label);
      const heading = root.document.createElement('h3');
      heading.className = 'conversation-menu-section-title';
      heading.textContent = group.label;
      section.append(heading);
      group.items.forEach(id => {
        const item = root.document.getElementById(id);
        if (item && item.parentElement === menu) section.append(item);
      });
      if (section.querySelector('button')) menu.append(section);
    });
    menu.dataset.organized = 'true';
  }

  function setTextIfChanged(element, value) {
    if (element && element.textContent !== value) element.textContent = value;
  }

  function apply() {
    if (applying) return;
    const menu = root.document.getElementById('chatHeaderMenu');
    if (!menu) return;
    applying = true;
    try {
      ensureGroups(menu);
      REDUNDANT_GROUP_SHORTCUTS.forEach(id => {
        const item = root.document.getElementById(id);
        if (item) {
          item.classList.add('hidden');
          item.setAttribute('aria-hidden', 'true');
          item.tabIndex = -1;
        }
      });
      const groupInfo = root.document.getElementById('groupInfoBtn');
      if (groupInfo) {
        const label = groupInfo.querySelector('span');
        setTextIfChanged(label, 'معلومات وإعدادات المجموعة');
      }
      const clear = root.document.getElementById('clearConversationBtn');
      if (clear) {
        const label = clear.querySelector('span');
        setTextIfChanged(label, 'مسح سجل المحادثة من طرفي');
        clear.title = 'يمسح السجل من حسابك فقط ولا يحذف رسائل بقية المشاركين';
      }
      const close = root.document.getElementById('closeConversationBtn');
      if (close) {
        const label = close.querySelector('span');
        setTextIfChanged(label, 'إغلاق المحادثة');
        close.title = 'إغلاق العرض الحالي والعودة إلى قائمة المحادثات، دون حذفها';
      }
      const leave = root.document.getElementById('leaveGroupBtn');
      if (leave) leave.title = 'مغادرة المجموعة وإزالتها من محادثاتك';
      GROUPS.forEach(group => {
        const section = root.document.getElementById(group.id);
        if (section) {
          const visible = [...section.querySelectorAll('button')].some(button =>
            !button.classList.contains('hidden') && !button.hasAttribute('hidden'));
          section.hidden = !visible;
        }
      });
    } finally {
      applying = false;
    }
  }

  function install() {
    apply();
    const current = root.updateConversationMenu;
    if (typeof current === 'function' && !current.__conversationMenuUXWrapped) {
      const wrapped = function (...args) {
        const result = current.apply(this, args);
        apply();
        return result;
      };
      wrapped.__conversationMenuUXWrapped = true;
      root.updateConversationMenu = wrapped;
    }
    const menu = root.document.getElementById('chatHeaderMenu');
    if (menu && !observer) {
      observer = new MutationObserver(() => {
        if (!applying) apply();
      });
      // Observe visibility changes only. Watching childList here would observe the
      // textContent writes performed by apply() and could create an observer loop.
      observer.observe(menu, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    const trigger = root.document.getElementById('chatHeaderMenuBtn');
    if (trigger) {
      trigger.setAttribute('aria-controls', 'chatHeaderMenu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.addEventListener('click', () => {
        const expanded = !menu?.classList.contains('hidden');
        trigger.setAttribute('aria-expanded', String(expanded));
      });
    }
    menu?.addEventListener('click', event => {
      if (event.target.closest('button')) {
        const triggerButton = root.document.getElementById('chatHeaderMenuBtn');
        if (triggerButton) triggerButton.setAttribute('aria-expanded', 'false');
      }
    });
  }

  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', install, { once: true });
  else install();
  root.BizmindConversationMenuUX = Object.freeze({ apply, install });
})(window);
