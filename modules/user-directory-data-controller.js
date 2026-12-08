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
    const policy = deps?.directoryQueryPolicy;
    if (!policy || typeof policy.buildDirectoryQuery !== 'function') throw new TypeError('UserDirectoryDataController requires directoryQueryPolicy');
    const state = deps?.state, client = deps?.supabaseClient, $ = deps?.$;
    const showListSkeleton = deps?.showListSkeleton || (() => {});
    const renderDirectory = deps?.renderDirectory || (() => {});
    const recordPerf = deps?.recordPerf || (() => {});
    const performanceRef = deps?.performance || root.performance;
    const documentRef = deps?.document || root.document;
    const consoleRef = deps?.console || root.console;
    if (!state || !client || typeof $ !== 'function') throw new TypeError('UserDirectoryDataController requires state, supabaseClient and $');
    async function loadDirectory(reset = true) {
      if (!state.user || (!reset && state.directoryLoading)) return;
      if (reset) {
        state.directoryOffset = 0; state.directoryUsers = []; state.directoryHasMore = false; state.directoryRequestId++;
      }
      const requestId = state.directoryRequestId;
      state.directoryLoading = true;
      $('loadMoreUsers').disabled = true;
      $('loadMoreUsers').textContent = 'جارٍ تحميل المستخدمين…';
      if (reset) showListSkeleton($('directoryList'), 5);
      const from = state.directoryOffset, to = from + 49;
      const query = buildDirectoryQuery(client, state.user.id, state.directorySearch, state.directoryFilter, state.onlineUsers, from, to);
      if (!query) {
        if (requestId === state.directoryRequestId) {
          state.directoryLoading = false; state.directoryUsers = []; state.directoryHasMore = false;
          renderDirectory();
          $('loadMoreUsers').disabled = false;
          $('loadMoreUsers').textContent = 'عرض المزيد من المستخدمين';
          $('loadMoreUsers').classList.add('hidden');
        }
        return;
      }
      const started = performanceRef.now();
      let data = null, error = null;
      try { ({ data, error } = await query); } catch (caught) { error = caught; }
      recordPerf('directory_query', performanceRef.now() - started, { success: !error, rows: data?.length || 0 });
      if (requestId !== state.directoryRequestId) return;
      state.directoryLoading = false;
      if (error) {
        consoleRef.error('Directory search failed:', error);
        if (reset) $('directoryList').replaceChildren();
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
      state.directoryUsers = reset ? page : state.directoryUsers.concat(page);
      state.directoryOffset += page.length;
      state.directoryHasMore = page.length === 50;
      renderDirectory();
      $('loadMoreUsers').classList.toggle('hidden', !state.directoryHasMore || state.sidebarView !== 'users');
      $('loadMoreUsers').disabled = false;
      $('loadMoreUsers').textContent = 'عرض المزيد من المستخدمين';
    }
    return Object.freeze({ loadDirectory });
  }
  const api = Object.freeze({ create, normalizeDirectoryDigits, normalizeDirectorySearch, directoryMembershipDigits, formatDirectoryMembershipNumber, buildDirectoryQuery });
  root.BizmindUserDirectoryData = api;
  // The inline application script owns state and UI; this controller owns directory data operations.
  if (root.document && typeof state !== 'undefined' && typeof supabaseClient !== 'undefined' && typeof $ === 'function' && typeof renderDirectory === 'function') {
    root.BizmindUserDirectoryDataController = create({ state, supabaseClient, directoryQueryPolicy: root.BizmindUserDirectoryQueryPolicy, $, showListSkeleton, renderDirectory, recordPerf, performance, document, console });
  }
})(typeof window !== 'undefined' ? window : globalThis);
