(function (root) {
  'use strict';

  const ICONS = Object.freeze({
    message: 'ph-chat-circle-text',
    mention: 'ph-at',
    reply: 'ph-arrow-bend-up-left',
    group_invite: 'ph-users-three',
    admin_change: 'ph-shield-check'
  });

  function create(options) {
    const deps = options || {};
    const state = deps.state;
    const supabaseClient = deps.supabaseClient;
    const realtimeService = deps.realtimeService;
    const doc = deps.document;
    const $ = deps.$ || (id => doc && doc.getElementById(id));
    const toast = deps.toast || (() => {});
    const openConversation = deps.openConversation || (async () => {});
    const loadConversations = deps.loadConversations || (async () => {});
    const jumpToMessage = deps.jumpToMessage || (async () => {});
    const isMessagesNearBottom = deps.isMessagesNearBottom || (() => false);
    const playNotificationTone = deps.playNotificationTone || (() => {});
    const maxItems = Math.max(1, Number(deps.maxItems) || 60);
    let channel = null;
    let channelUserId = null;
    let channelKey = null;
    let disposed = false;
    let generation = 0;
    let realtimeRevision = 0;
    let initialized = false;
    const listeners = [];

    if (!state || !supabaseClient || !realtimeService || !doc) {
      throw new TypeError('NotificationsController requires state, supabaseClient, realtimeService and document');
    }

    function listen(element, eventName, handler) {
      if (!element) return;
      element.addEventListener(eventName, handler);
      listeners.push([element, eventName, handler]);
    }

    function notificationIcon(type) {
      return ICONS[type] || 'ph-bell';
    }

    function renderBadge() {
      const badge = $('notificationBadge');
      const count = Number(state.notificationUnread || 0);
      if (badge) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.classList.toggle('hidden', count === 0);
      }
      const markAll = $('markAllNotificationsRead');
      if (markAll) markAll.disabled = count === 0;
      const bell = $('notificationBell');
      if (bell) bell.setAttribute('aria-label', count ? 'مركز الإشعارات، ' + count + ' غير مقروء' : 'مركز الإشعارات');
    }

    function render() {
      const list = $('notificationList');
      if (!list) return;
      list.replaceChildren();
      const unreadTab = $('notificationUnreadTab');
      const allTab = $('notificationAllTab');
      if (unreadTab) {
        unreadTab.setAttribute('aria-pressed', String(state.notificationFilter === 'unread'));
        unreadTab.style.background = state.notificationFilter === 'unread' ? '#d9fdd3' : '#f0f2f5';
        unreadTab.style.color = state.notificationFilter === 'unread' ? '#075e54' : '#54656f';
      }
      if (allTab) {
        allTab.setAttribute('aria-pressed', String(state.notificationFilter === 'all'));
        allTab.style.background = state.notificationFilter === 'all' ? '#d9fdd3' : '#f0f2f5';
        allTab.style.color = state.notificationFilter === 'all' ? '#075e54' : '#54656f';
      }
      const items = Array.isArray(state.notifications) ? state.notifications : [];
      const visible = state.notificationFilter === 'unread' ? items.filter(item => !item.read_at) : items;
      if (!visible.length) {
        const empty = doc.createElement('div');
        empty.className = 'notification-empty';
        empty.textContent = state.notificationFilter === 'unread'
          ? 'لا توجد إشعارات غير مقروءة. ستظهر هنا الإشعارات الجديدة.'
          : 'لا توجد إشعارات حتى الآن.';
        list.append(empty);
        renderBadge();
        return;
      }
      visible.forEach(item => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'notification-item' + (!item.read_at ? ' unread' : '');
        const icon = doc.createElement('span');
        icon.className = 'notification-icon';
        const glyph = doc.createElement('i');
        glyph.className = 'ph ' + notificationIcon(item.notification_type);
        icon.append(glyph);
        const copy = doc.createElement('span');
        copy.className = 'notification-copy';
        const title = doc.createElement('strong');
        title.textContent = item.title || 'إشعار جديد';
        const body = doc.createElement('span');
        body.textContent = item.body || '';
        const date = doc.createElement('time');
        if (item.created_at) date.dateTime = item.created_at;
        date.textContent = item.created_at
          ? new Date(item.created_at).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' })
          : '';
        copy.append(title, body, date);
        button.append(icon, copy);
        if (!item.read_at) {
          const dot = doc.createElement('span');
          dot.className = 'notification-unread-dot';
          dot.setAttribute('aria-label', 'غير مقروء');
          button.append(dot);
        }
        button.addEventListener('click', () => { void open(item); });
        list.append(button);
      });
      renderBadge();
    }

    async function load() {
      if (disposed || !state.user || state.notificationLoading) return false;
      state.notificationLoading = true;
      const userId = state.user.id;
      const requestGeneration = generation;
      const revisionAtStart = realtimeRevision;
      try {
        const [rows, countResult] = await Promise.all([
          supabaseClient.from('user_notifications')
            .select('id,recipient_id,actor_id,conversation_id,message_id,notification_type,title,body,created_at,read_at')
            .eq('recipient_id', userId).order('created_at', { ascending: false }).limit(maxItems),
          supabaseClient.from('user_notifications')
            .select('id', { count: 'exact', head: true })
            .eq('recipient_id', userId).is('read_at', null)
        ]);
        if (rows.error) throw rows.error;
        if (countResult.error) throw countResult.error;
        if (disposed || requestGeneration !== generation || state.user?.id !== userId) return false;
        const merged = new Map((rows.data || []).map(item => [item.id, item]));
        (state.notifications || []).forEach(item => {
          if (!merged.has(item.id)) merged.set(item.id, item);
        });
        state.notifications = Array.from(merged.values())
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, maxItems);
        // A realtime event arriving during the count query wins over the older snapshot.
        if (revisionAtStart === realtimeRevision) state.notificationUnread = countResult.count || 0;
        render();
        return true;
      } catch (error) {
        if (!disposed && requestGeneration === generation) {
          console.warn('Notification loading failed:', error?.message || error);
          const list = $('notificationList');
          if (list) {
            list.replaceChildren();
            const empty = doc.createElement('div');
            empty.className = 'notification-empty';
            empty.textContent = 'تعذر تحميل الإشعارات. تحقق من الاتصال ثم أعد المحاولة.';
            list.append(empty);
          }
        }
        return false;
      } finally {
        if (requestGeneration === generation) state.notificationLoading = false;
      }
    }

    async function subscribe() {
      if (disposed || !state.user || !state.user.id) return false;
      const userId = state.user.id;
      const requestGeneration = generation;
      if (channel && state.notificationChannel === channel && channelUserId === userId && channelKey) return true;
      await unsubscribe();
      if (disposed || requestGeneration !== generation || state.user?.id !== userId) return false;
      const handle = await realtimeService.subscribe({
        key: 'notifications:' + userId,
        topic: 'user-notifications:' + userId,
        userId,
        generation: requestGeneration,
        configure: nextChannel => nextChannel
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_notifications' }, payload => {
            if (disposed || requestGeneration !== generation || state.user?.id !== userId) return;
            const item = payload.new;
            if (!item || item.recipient_id !== userId) return;
            realtimeRevision++;
            const alreadyKnown = (state.notifications || []).some(existing => existing.id === item.id);
            if (!alreadyKnown) {
              state.notifications.unshift(item);
              if (!item.read_at) state.notificationUnread = Number(state.notificationUnread || 0) + 1;
            }
            state.notifications = state.notifications.slice(0, maxItems);
            render();
            const viewing = state.active?.id === item.conversation_id &&
              doc.visibilityState === 'visible' && isMessagesNearBottom();
            if (viewing && !item.read_at) {
              void markRead(item.id).catch(error => console.warn('Auto-read notification failed:', error?.message || error));
            } else {
              const prefs = state.userConversationSettings?.get(item.conversation_id) || {};
              const panel = $('notificationsPanel');
              if (!prefs.is_muted && panel?.classList.contains('hidden')) {
                playNotificationTone(prefs.notification_tone || 'default');
                toast(item.title || 'لديك إشعار جديد');
              }
            }
          })
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'user_notifications' }, payload => {
            if (disposed || requestGeneration !== generation || state.user?.id !== userId) return;
            const item = payload.new;
            if (!item || item.recipient_id !== userId) return;
            realtimeRevision++;
            const current = (state.notifications || []).find(row => row.id === item.id);
            if (current) {
              if (!current.read_at && item.read_at) state.notificationUnread = Math.max(0, Number(state.notificationUnread || 0) - 1);
              else if (current.read_at && !item.read_at) state.notificationUnread = Number(state.notificationUnread || 0) + 1;
              Object.assign(current, item);
            }
            render();
          }),
        onStatus: status => {
          if (disposed || requestGeneration !== generation || state.user?.id !== userId) return;
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.warn('Notification realtime status:', status);
          }
        }
      });
      if (!handle) return false;
      if (disposed || requestGeneration !== generation || state.user?.id !== userId) {
        await realtimeService.release(handle);
        return false;
      }
      channel = handle.channel;
      channelUserId = userId;
      channelKey = handle.key;
      state.notificationChannel = channel;
      return true;
    }

    function unsubscribe() {
      const key = channelKey || (channelUserId ? 'notifications:' + channelUserId : null);
      channel = null;
      channelUserId = null;
      channelKey = null;
      state.notificationChannel = null;
      return key ? realtimeService.release(key) : Promise.resolve(false);
    }

    function isCurrentUserRequest(userId, requestGeneration) {
      return !disposed && requestGeneration === generation && state.user?.id === userId;
    }

    async function markRead(id) {
      if (disposed || !state.user) return false;
      const item = (state.notifications || []).find(row => row.id === id);
      if (!item || item.read_at) return true;
      const userId = state.user.id, requestGeneration = generation;
      const stamp = new Date().toISOString();
      const { error } = await supabaseClient.from('user_notifications')
        .update({ read_at: stamp }).eq('id', id).eq('recipient_id', userId);
      if (!isCurrentUserRequest(userId, requestGeneration)) return false;
      if (error) {
        console.warn('Mark notification read failed:', error.message);
        return false;
      }
      item.read_at = stamp;
      state.notificationUnread = Math.max(0, Number(state.notificationUnread || 0) - 1);
      realtimeRevision++;
      render();
      return true;
    }

    async function markAllRead() {
      if (disposed || !state.user || !state.notificationUnread) return false;
      const button = $('markAllNotificationsRead');
      if (button) button.disabled = true;
      const userId = state.user.id, requestGeneration = generation;
      const stamp = new Date().toISOString();
      try {
        const { error } = await supabaseClient.from('user_notifications')
          .update({ read_at: stamp }).eq('recipient_id', userId).is('read_at', null);
        if (!isCurrentUserRequest(userId, requestGeneration)) return false;
        if (error) throw error;
        (state.notifications || []).forEach(item => { if (!item.read_at) item.read_at = stamp; });
        state.notificationUnread = 0;
        realtimeRevision++;
        render();
        toast('تم تحديد الإشعارات كمقروءة');
        return true;
      } catch (error) {
        if (!isCurrentUserRequest(userId, requestGeneration)) return false;
        console.error('Mark all notifications read failed:', error);
        toast('تعذر تحديث حالة الإشعارات. حاول مرة أخرى');
        renderBadge();
        return false;
      } finally {
        if (button && isCurrentUserRequest(userId, requestGeneration)) button.disabled = false;
      }
    }

    async function open(item) {
      if (disposed || !item || !state.user) return;
      const userId = state.user.id, requestGeneration = generation;
      await markRead(item.id);
      if (!isCurrentUserRequest(userId, requestGeneration)) return;
      const panel = $('notificationsPanel');
      if (panel) panel.classList.add('hidden');
      const bell = $('notificationBell');
      if (bell) bell.setAttribute('aria-expanded', 'false');
      if (!item.conversation_id) return;
      let conversation = (state.conversations || []).find(row => row.id === item.conversation_id);
      if (!conversation) {
        await loadConversations();
        if (!isCurrentUserRequest(userId, requestGeneration)) return;
        conversation = (state.conversations || []).find(row => row.id === item.conversation_id);
      }
      if (!isCurrentUserRequest(userId, requestGeneration)) return;
      if (!conversation) {
        toast('لم تعد تملك عضوية هذه المحادثة');
        return;
      }
      await openConversation(conversation);
      if (!isCurrentUserRequest(userId, requestGeneration)) return;
      if (item.message_id) await jumpToMessage(item.message_id);
    }

    function closePanel() {
      const panel = $('notificationsPanel');
      if (panel) panel.classList.add('hidden');
      const bell = $('notificationBell');
      if (bell) bell.setAttribute('aria-expanded', 'false');
    }

    function init() {
      if (disposed) return false;
      if (initialized) return true;
      initialized = true;
      listen($('notificationBell'), 'click', async () => {
        const panel = $('notificationsPanel');
        if (!panel) return;
        const opening = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !opening);
        const bell = $('notificationBell');
        if (bell) bell.setAttribute('aria-expanded', String(opening));
        if (opening) await load();
      });
      listen($('closeNotifications'), 'click', closePanel);
      listen($('markAllNotificationsRead'), 'click', () => { void markAllRead(); });
      listen($('notificationUnreadTab'), 'click', () => { state.notificationFilter = 'unread'; render(); });
      listen($('notificationAllTab'), 'click', () => { state.notificationFilter = 'all'; render(); });
      listen(doc, 'keydown', event => {
        if (event.key === 'Escape' && !$('notificationsPanel')?.classList.contains('hidden')) closePanel();
      });
      renderBadge();
      return true;
    }

    function reset() {
      if (disposed) return Promise.resolve(false);
      generation++;
      realtimeRevision++;
      const cleanup = unsubscribe();
      state.notificationLoading = false;
      return cleanup;
    }

    function dispose() {
      if (disposed) return Promise.resolve(false);
      disposed = true;
      generation++;
      listeners.splice(0).forEach(([element, eventName, handler]) => {
        element.removeEventListener(eventName, handler);
      });
      const cleanup = unsubscribe();
      state.notificationLoading = false;
      initialized = false;
      return cleanup;
    }

    return Object.freeze({
      init, load, subscribe, unsubscribe, reset, render, renderBadge,
      markRead, markAllRead, open, closePanel, dispose,
      getChannel: () => channel
    });
  }

  root.BizmindNotificationsController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
