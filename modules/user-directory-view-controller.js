(function (root) {
  'use strict';
  function create(deps) {
    const state = deps?.state, documentRef = deps?.document || root.document;
    const supabaseClient = deps?.supabaseClient, realtimeService = deps?.realtimeService, $ = deps?.$ || (id => documentRef?.getElementById(id));
    const renderAvatar = deps?.renderAvatar || (() => {});
    const formatDirectoryMembershipNumber = deps?.formatDirectoryMembershipNumber || (value => String(value || ''));
    const directoryMembershipDigits = deps?.directoryMembershipDigits || (() => '');
    const openDirectConversation = deps?.openDirectConversation || (() => {});
    const consoleRef = deps?.console || root.console || { warn() {} };
    const getDirectorySnapshot = deps?.getDirectorySnapshot;
    if (!state || !documentRef || !supabaseClient || !realtimeService ||
        typeof $ !== 'function' || typeof getDirectorySnapshot !== 'function') {
      throw new TypeError('UserDirectoryViewController requires state, snapshot, Supabase, realtime, document and selector dependencies');
    }

    function renderDirectory() {
      const list = $('directoryList'); if (!list) return;
      const directory = getDirectorySnapshot();
      if (directory.loading && !directory.users.length) { if (typeof deps?.showListSkeleton === 'function') deps.showListSkeleton(list, 5); return; }
      list.replaceChildren();
      const rows = directory.users.slice(), onlineUsers = getOnlineUserIds();
      const onlineCount = rows.filter(profile => onlineUsers.has(profile.id)).length;
      const filterLabel = state.directoryFilter === 'online' ? ' · المتصلون فقط' : '', summary = $('directorySummary');
      if (summary) summary.textContent = (directory.hasMore ? 'عرض ' + rows.length + ' نتيجة' : ' ' + rows.length + ' نتيجة') + filterLabel + ' · ' + onlineCount + ' متصل الآن';
      rows.sort((a, b) => Number(onlineUsers.has(b.id)) - Number(onlineUsers.has(a.id)) || (a.display_name || a.username || '').localeCompare(b.display_name || b.username || '', 'ar'));
      if (!rows.length) {
        const empty = documentRef.createElement('div'); empty.className = 'directory-empty';
        empty.textContent = state.directorySearch
          ? (directoryMembershipDigits(state.directorySearch) ? 'لا يوجد عضو برقم العضوية المدخل. تأكد من الرقم الرسمي المعتمد.' : 'لا توجد حسابات تطابق «' + state.directorySearch + '».')
          : (state.directoryFilter === 'online' ? 'لا يوجد مستخدمون متصلون الآن.' : 'لا يوجد مستخدمون آخرون حتى الآن.');
        list.append(empty); return;
      }
      rows.forEach(profile => {
        const isOnline = onlineUsers.has(profile.id), row = documentRef.createElement('article');
        row.className = 'directory-user' + (isOnline ? ' is-online' : '');
        const avatar = documentRef.createElement('div'); renderAvatar(avatar, profile);
        const dot = documentRef.createElement('span'); dot.className = 'directory-presence' + (isOnline ? ' online' : '');
        dot.setAttribute('aria-label', isOnline ? 'متصل الآن' : 'غير متصل'); avatar.append(dot);
        const copy = documentRef.createElement('div'); copy.className = 'directory-copy';
        const name = documentRef.createElement('strong'); name.className = 'directory-name'; name.textContent = profile.display_name || profile.username || 'مستخدم';
        const handle = documentRef.createElement('small'); handle.className = 'directory-handle'; handle.textContent = '@' + (profile.username || 'user');
        copy.append(name, handle);
        if (profile.membership_number_verified && profile.membership_number) {
          const membership = documentRef.createElement('span'); membership.className = 'directory-membership';
          const verified = documentRef.createElement('i'); verified.className = 'ph ph-seal-check'; verified.setAttribute('aria-hidden', 'true');
          const number = documentRef.createElement('bdi'); number.dir = 'ltr'; number.textContent = formatDirectoryMembershipNumber(profile.membership_number);
          membership.append(verified, documentRef.createTextNode('عضوية موثقة · '), number); copy.append(membership);
        }
        const status = documentRef.createElement('span'); status.className = 'directory-status' + (isOnline ? ' online' : '');
        status.textContent = isOnline ? 'متصل الآن' : 'غير متصل';
        const action = documentRef.createElement('button'); action.type = 'button'; action.className = 'directory-message-btn';
        action.innerHTML = '<i class="ph ph-chat-circle-text" aria-hidden="true"></i><span>مراسلة</span>';
        action.setAttribute('aria-label', 'بدء محادثة مع ' + (profile.display_name || profile.username || 'المستخدم'));
        action.onclick = () => openDirectConversation(profile, action);
        row.append(avatar, copy, status, action); list.append(row);
      });
    }
    let presenceUserId = null, presenceStartUserId = null, presenceChannel = null;
    let onlineUserIds = new Set();
    let presenceGeneration = 0, presenceStartPromise = null, presenceStartPromiseGeneration = 0;
    function getOnlineUserIds() { return new Set(onlineUserIds); }
    function isOnline(userId) { return onlineUserIds.has(userId); }
    function renderPresence() {
      if (state.sidebarView !== 'users') return;
      if (state.directoryFilter === 'online') deps?.loadDirectory?.(true);
      else renderDirectory();
    }
    async function startPresence() {
      const userId = state.user?.id;
      if (!userId) return false;
      if (presenceUserId === userId && presenceChannel) return false;
      if (presenceStartPromise && presenceStartUserId === userId
          && presenceStartPromiseGeneration === presenceGeneration) return presenceStartPromise;

      if (presenceUserId || presenceChannel || (presenceStartUserId && presenceStartUserId !== userId)) {
        await stopPresence();
        if (state.user?.id !== userId) return false;
      }

      const generation = ++presenceGeneration;
      presenceStartUserId = userId;
      let channel = null;
      const isCurrent = () => presenceChannel === channel && state.user?.id === userId
        && generation === presenceGeneration && channel !== null;
      const startPromise = (async () => {
        const handle = await realtimeService.subscribe({
          key: 'presence:' + userId, topic: 'online-users', userId,
          channelConfig: { config: { presence: { key: userId } } },
          configure: nextChannel => {
            channel = nextChannel;
            if (generation === presenceGeneration && state.user?.id === userId) presenceChannel = channel;
            channel.on('presence', { event: 'sync' }, () => {
              if (!isCurrent()) return;
              const presence = channel.presenceState(), ids = new Set();
              Object.values(presence || {}).flat().forEach(item => { if (item?.user_id) ids.add(item.user_id); });
              onlineUserIds = ids; renderPresence();
            });
            return channel;
          },
          onStatus: async status => {
            if (!isCurrent()) return;
            if (status === 'SUBSCRIBED') {
              try {
                const { error } = await channel.track({ user_id: userId, online_at: new Date().toISOString() });
                if (!isCurrent()) return;
                if (error) consoleRef.warn('Presence tracking unavailable:', error);
              } catch (error) { if (isCurrent()) consoleRef.warn('Presence tracking unavailable:', error); }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              if (!isCurrent()) return;
              onlineUserIds = new Set(); renderPresence();
            }
          }
        });
        if (!handle || !isCurrent()) {
          if (handle) await realtimeService.release(handle);
          if (generation === presenceGeneration && presenceChannel === channel) presenceChannel = null;
          return false;
        }
        presenceUserId = userId;
        return true;
      })();
      presenceStartPromise = startPromise;
      presenceStartPromiseGeneration = generation;
      try { return await startPromise; }
      finally {
        if (presenceStartPromise === startPromise) {
          presenceStartPromise = null;
          presenceStartPromiseGeneration = 0;
          if (presenceStartUserId === userId) presenceStartUserId = null;
        }
      }
    }
    async function stopPresence() {
      const userId = presenceUserId || presenceStartUserId || state.user?.id;
      ++presenceGeneration;
      presenceUserId = null;
      presenceStartUserId = null;
      presenceChannel = null;
      onlineUserIds = new Set();
      renderPresence();
      if (!userId) return false;
      return realtimeService.release('presence:' + userId);
    }
    return Object.freeze({ renderDirectory, startPresence, stopPresence, getOnlineUserIds, isOnline });
  }
  const api = Object.freeze({ create }); root.BizmindUserDirectoryView = api;
  // The main application owns state and services; this module owns directory presentation and presence.
  if (root.document && typeof state !== 'undefined' && typeof supabaseClient !== 'undefined' && typeof $ === 'function') {
    root.BizmindUserDirectoryViewController = create({ state, supabaseClient, realtimeService, document, $, renderAvatar, formatDirectoryMembershipNumber, directoryMembershipDigits, openDirectConversation, showListSkeleton, loadDirectory, getDirectorySnapshot: () => root.BizmindUserDirectoryDataController?.getSnapshot?.() || { users: [], loading: false, hasMore: false }, console });
  }
})(typeof window !== 'undefined' ? window : globalThis);
);
    function renderDirectory() {
      const list = $('directoryList'); if (!list) return;
      const directory = getDirectorySnapshot();
      if (directory.loading && !directory.users.length) { if (typeof deps?.showListSkeleton === 'function') deps.showListSkeleton(list, 5); return; }
      list.replaceChildren();
      const rows = directory.users.slice(), onlineUsers = getOnlineUserIds();
      const onlineCount = rows.filter(profile => onlineUsers.has(profile.id)).length;
      const filterLabel = state.directoryFilter === 'online' ? ' · المتصلون فقط' : '', summary = $('directorySummary');
      if (summary) summary.textContent = (directory.hasMore ? 'عرض ' + rows.length + ' نتيجة' : ' ' + rows.length + ' نتيجة') + filterLabel + ' · ' + onlineCount + ' متصل الآن';
      rows.sort((a, b) => Number(onlineUsers.has(b.id)) - Number(onlineUsers.has(a.id)) || (a.display_name || a.username || '').localeCompare(b.display_name || b.username || '', 'ar'));
      if (!rows.length) {
        const empty = documentRef.createElement('div'); empty.className = 'directory-empty';
        empty.textContent = state.directorySearch
          ? (directoryMembershipDigits(state.directorySearch) ? 'لا يوجد عضو برقم العضوية المدخل. تأكد من الرقم الرسمي المعتمد.' : 'لا توجد حسابات تطابق «' + state.directorySearch + '».')
          : (state.directoryFilter === 'online' ? 'لا يوجد مستخدمون متصلون الآن.' : 'لا يوجد مستخدمون آخرون حتى الآن.');
        list.append(empty); return;
      }
      rows.forEach(profile => {
        const isOnline = onlineUsers.has(profile.id), row = documentRef.createElement('article');
        row.className = 'directory-user' + (isOnline ? ' is-online' : '');
        const avatar = documentRef.createElement('div'); renderAvatar(avatar, profile);
        const dot = documentRef.createElement('span'); dot.className = 'directory-presence' + (isOnline ? ' online' : '');
        dot.setAttribute('aria-label', isOnline ? 'متصل الآن' : 'غير متصل'); avatar.append(dot);
        const copy = documentRef.createElement('div'); copy.className = 'directory-copy';
        const name = documentRef.createElement('strong'); name.className = 'directory-name'; name.textContent = profile.display_name || profile.username || 'مستخدم';
        const handle = documentRef.createElement('small'); handle.className = 'directory-handle'; handle.textContent = '@' + (profile.username || 'user');
        copy.append(name, handle);
        if (profile.membership_number_verified && profile.membership_number) {
          const membership = documentRef.createElement('span'); membership.className = 'directory-membership';
          const verified = documentRef.createElement('i'); verified.className = 'ph ph-seal-check'; verified.setAttribute('aria-hidden', 'true');
          const number = documentRef.createElement('bdi'); number.dir = 'ltr'; number.textContent = formatDirectoryMembershipNumber(profile.membership_number);
          membership.append(verified, documentRef.createTextNode('عضوية موثقة · '), number); copy.append(membership);
        }
        const status = documentRef.createElement('span'); status.className = 'directory-status' + (isOnline ? ' online' : '');
        status.textContent = isOnline ? 'متصل الآن' : 'غير متصل';
        const action = documentRef.createElement('button'); action.type = 'button'; action.className = 'directory-message-btn';
        action.innerHTML = '<i class="ph ph-chat-circle-text" aria-hidden="true"></i><span>مراسلة</span>';
        action.setAttribute('aria-label', 'بدء محادثة مع ' + (profile.display_name || profile.username || 'المستخدم'));
        action.onclick = () => openDirectConversation(profile, action);
        row.append(avatar, copy, status, action); list.append(row);
      });
    }
    let presenceUserId = null, presenceStartUserId = null, presenceChannel = null;
    let onlineUserIds = new Set();
    let presenceGeneration = 0, presenceStartPromise = null, presenceStartPromiseGeneration = 0;
    function getOnlineUserIds() { return new Set(onlineUserIds); }
    function isOnline(userId) { return onlineUserIds.has(userId); }
    function renderPresence() {
      if (state.sidebarView !== 'users') return;
      if (state.directoryFilter === 'online') deps?.loadDirectory?.(true);
      else renderDirectory();
    }
    async function startPresence() {
      const userId = state.user?.id;
      if (!userId) return false;
      if (presenceUserId === userId && presenceChannel) return false;
      if (presenceStartPromise && presenceStartUserId === userId
          && presenceStartPromiseGeneration === presenceGeneration) return presenceStartPromise;

      if (presenceUserId || presenceChannel || (presenceStartUserId && presenceStartUserId !== userId)) {
        await stopPresence();
        if (state.user?.id !== userId) return false;
      }

      const generation = ++presenceGeneration;
      presenceStartUserId = userId;
      let channel = null;
      const isCurrent = () => presenceChannel === channel && state.user?.id === userId
        && generation === presenceGeneration && channel !== null;
      const startPromise = (async () => {
        const handle = await realtimeService.subscribe({
          key: 'presence:' + userId, topic: 'online-users', userId,
          channelConfig: { config: { presence: { key: userId } } },
          configure: nextChannel => {
            channel = nextChannel;
            if (generation === presenceGeneration && state.user?.id === userId) presenceChannel = channel;
            channel.on('presence', { event: 'sync' }, () => {
              if (!isCurrent()) return;
              const presence = channel.presenceState(), ids = new Set();
              Object.values(presence || {}).flat().forEach(item => { if (item?.user_id) ids.add(item.user_id); });
              onlineUserIds = ids; renderPresence();
            });
            return channel;
          },
          onStatus: async status => {
            if (!isCurrent()) return;
            if (status === 'SUBSCRIBED') {
              try {
                const { error } = await channel.track({ user_id: userId, online_at: new Date().toISOString() });
                if (!isCurrent()) return;
                if (error) consoleRef.warn('Presence tracking unavailable:', error);
              } catch (error) { if (isCurrent()) consoleRef.warn('Presence tracking unavailable:', error); }
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
              if (!isCurrent()) return;
              onlineUserIds = new Set(); renderPresence();
            }
          }
        });
        if (!handle || !isCurrent()) {
          if (handle) await realtimeService.release(handle);
          if (generation === presenceGeneration && presenceChannel === channel) presenceChannel = null;
          return false;
        }
        presenceUserId = userId;
        return true;
      })();
      presenceStartPromise = startPromise;
      presenceStartPromiseGeneration = generation;
      try { return await startPromise; }
      finally {
        if (presenceStartPromise === startPromise) {
          presenceStartPromise = null;
          presenceStartPromiseGeneration = 0;
          if (presenceStartUserId === userId) presenceStartUserId = null;
        }
      }
    }
    async function stopPresence() {
      const userId = presenceUserId || presenceStartUserId || state.user?.id;
      ++presenceGeneration;
      presenceUserId = null;
      presenceStartUserId = null;
      presenceChannel = null;
      onlineUserIds = new Set();
      renderPresence();
      if (!userId) return false;
      return realtimeService.release('presence:' + userId);
    }
    return Object.freeze({ renderDirectory, startPresence, stopPresence, getOnlineUserIds, isOnline });
  }
  const api = Object.freeze({ create }); root.BizmindUserDirectoryView = api;
  // The main application owns state and services; this module owns directory presentation and presence.
  if (root.document && typeof state !== 'undefined' && typeof supabaseClient !== 'undefined' && typeof $ === 'function') {
    root.BizmindUserDirectoryViewController = create({ state, supabaseClient, realtimeService, document, $, renderAvatar, formatDirectoryMembershipNumber, directoryMembershipDigits, openDirectConversation, showListSkeleton, loadDirectory, getDirectorySnapshot: () => root.BizmindUserDirectoryDataController?.getSnapshot?.() || { users: [], loading: false, hasMore: false }, console });
  }
})(typeof window !== 'undefined' ? window : globalThis);
