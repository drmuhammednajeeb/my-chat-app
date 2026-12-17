(function (root) {
  'use strict';
  // Legacy helpers remain as a compatibility facade; controller internals use injected policy.
  function getLegacyPolicy() {
    const policy = root.BizmindUserDirectoryQueryPolicy;
    if (!policy) throw new Error('UserDirectoryDataController requires an injected directoryQueryPolicy');
    return policy;
  }
  function normalizeDirectoryDigits(value) { return getLegacyPolicy().normalizeDirectoryDigits(value); }
  function normalizeDirectorySearch(value) { return getLegacyPolicy().normalizeDirectorySearch(value); }
  function directoryMembershipDigits(value) { return getLegacyPolicy().directoryMembershipDigits(value); }
  function formatDirectoryMembershipNumber(value) { return getLegacyPolicy().formatDirectoryMembershipNumber(value); }
  function buildDirectoryQuery(...args) { return getLegacyPolicy().buildDirectoryQuery(...args); }
  function create(deps) {
    const state = deps?.state, directoryService = deps?.directoryService, $ = deps?.$;
    const showListSkeleton = deps?.showListSkeleton || (() => {});
    const renderDirectory = deps?.renderDirectory || (() => {});
    const recordPerf = deps?.recordPerf || (() => {});
    const performanceRef = deps?.performance || root.performance;
    const documentRef = deps?.document || root.document;
    const consoleRef = deps?.console || root.console;
    const getOnlineUserIds = typeof deps?.getOnlineUserIds === 'function'
      ? deps.getOnlineUserIds
      : () => root.BizmindUserDirectoryViewController?.getOnlineUserIds?.() || new Set();
    if (!state || !directoryService || typeof directoryService.searchDirectoryPage !== 'function' || typeof $ !== 'function') throw new TypeError('UserDirectoryDataController requires state, directoryService and $');
    function reset() {
      state.directoryRequestId = (Number(state.directoryRequestId) || 0) + 1;
      state.directoryUsers = [];
      state.directoryOffset = 0;
      state.directoryHasMore = false;
      state.directoryLoading = false;
    }
    function mergeProfile(profile) {
      if (!profile || !profile.id) return false;
      const current = Array.isArray(state.directoryUsers) ? state.directoryUsers : [];
      let changed = false;
      state.directoryUsers = current.map(item => {
        if (item.id !== profile.id) return item;
        changed = true;
        return { ...item, ...profile };
      });
      return changed;
    }
    async function loadDirectory(resetPage = true) {
      if (!state.user || (!resetPage && state.directoryLoading)) return;
      const userId = state.user.id;
      if (resetPage) {
        state.directoryOffset = 0; state.directoryUsers = []; state.directoryHasMore = false; state.directoryRequestId++;
      }
      const requestId = state.directoryRequestId;
      state.directoryLoading = true;
      $('loadMoreUsers').disabled = true;
      $('loadMoreUsers').textContent = 'جارٍ تحميل المستخدمين…';
      if (resetPage) showListSkeleton($('directoryList'), 5);
      const from = state.directoryOffset, to = from + 49;
      const started = performanceRef.now();
      let data = null, error = null;
      try {
        ({ data, error } = await directoryService.searchDirectoryPage({
          userId, search: state.directorySearch, filter: state.directoryFilter,
          onlineIds: getOnlineUserIds(), from, to
        }));
      } catch (caught) { error = caught; }
      recordPerf('directory_query', performanceRef.now() - started, { success: !error, rows: data?.length || 0 });
      if (requestId !== state.directoryRequestId) return;
      if (state.user?.id !== userId) { state.directoryLoading = false; return; }
      state.directoryLoading = false;
      if (error) {
        consoleRef.error('Directory search failed:', error);
        if (resetPage) $('directoryList').replaceChildren();
        const box = documentRef.createElement('div');
        box.className = 'directory-empty';
        box.textContent = 'تعذر تنفيذ البحث. تحقق من الاتصال والصلاحيات ثم حاول مجدداً.';
        $('directoryList').append(box);
        $('directorySummary').textContent = 'تعذر تحميل النتائج';
        $('loadMoreUsers').classList.add('hidden');
        $('loadMoreUsers').disabled = false;
        $('loadMoreUsers').textContent = 'عرض المزيد من المستخدمين';
        return;
      }
      const page = data || [];
      state.directoryUsers = resetPage ? page : state.directoryUsers.concat(page);
      state.directoryOffset += page.length;
      state.directoryHasMore = page.length === 50;
      renderDirectory();
      $('loadMoreUsers').classList.toggle('hidden', !state.directoryHasMore || state.sidebarView !== 'users');
      $('loadMoreUsers').disabled = false;
      $('loadMoreUsers').textContent = 'عرض المزيد من المستخدمين';
    }
    return Object.freeze({ loadDirectory, reset, mergeProfile });
  }
  const api = Object.freeze({ create, normalizeDirectoryDigits, normalizeDirectorySearch, directoryMembershipDigits, formatDirectoryMembershipNumber, buildDirectoryQuery });
  root.BizmindUserDirectoryData = api;
  // The inline application script owns state and UI; this controller owns directory data operations.
  const directoryService = root.BizmindUserDirectoryServiceInstance;
  if (root.document && typeof state !== 'undefined' && directoryService && typeof $ === 'function' && typeof renderDirectory === 'function') {
    root.BizmindUserDirectoryDataController = create({ state, directoryService, $, showListSkeleton, renderDirectory, recordPerf, performance, document, console });
  }
})(typeof window !== 'undefined' ? window : globalThis);
