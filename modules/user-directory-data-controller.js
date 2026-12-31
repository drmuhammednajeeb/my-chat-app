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
    const getOnlineUserIds = typeof deps?.getOnlineUserIds === 'function' ? deps.getOnlineUserIds : () => root.BizmindUserDirectoryViewController?.getOnlineUserIds?.() || new Set();
    const getDirectoryCriteria = typeof deps?.getDirectoryCriteria === 'function' ? deps.getDirectoryCriteria : () => root.BizmindListPaneStateController?.getDirectoryCriteria?.() || { search: '', filter: 'all' };
    // Directory result rows and pagination are private to this domain owner.
    let users = [], offset = 0, hasMore = false, loading = false, requestId = 0;
    if (!state || !directoryService || typeof directoryService.searchDirectoryPage !== 'function' || typeof $ !== 'function') throw new TypeError('UserDirectoryDataController requires state, directoryService and $');
    function reset() {
      requestId++;
      users = []; offset = 0; hasMore = false; loading = false;
      const button = $('loadMoreUsers');
      if (button) { button.disabled = false; button.classList.add('hidden'); button.textContent = 'عرض المزيد من المستخدمين'; }
    }
    function getSnapshot() { return Object.freeze({ users: users.map(item => Object.freeze({ ...item })), offset, hasMore, loading }); }
    function mergeProfile(profile) {
      if (!profile || !profile.id) return false;
      let changed = false;
      users = users.map(item => {
        if (item.id !== profile.id) return item;
        changed = true;
        return { ...item, ...profile };
      });
      return changed;
    }
    async function loadDirectory(resetPage = true) {
      if (!state.user || (!resetPage && loading)) return;
      const diagnostics = typeof window !== 'undefined' ? window.BizmindDiagnostics : null;
      const diagnosticStage = diagnostics?.beginStage?.('user_directory_search', { category: 'navigation', operation: 'directory-search', component: 'user-directory' });
      const userId = state.user.id;
      if (resetPage) { offset = 0; users = []; hasMore = false; requestId++; }
      const requestToken = requestId;
      loading = true;
      $('loadMoreUsers').disabled = true;
      $('loadMoreUsers').textContent = 'جارٍ تحميل المستخدمين…';
      if (resetPage) showListSkeleton($('directoryList'), 5);
      const from = offset, to = from + 49;
      const started = performanceRef.now();
      let data = null, error = null;
      try {
        const criteria = getDirectoryCriteria() || { search: '', filter: 'all' };
        ({ data, error } = await directoryService.searchDirectoryPage({
          userId, search: criteria.search || '', filter: criteria.filter || 'all',
          onlineIds: getOnlineUserIds(), from, to
        }));
      } catch (caught) { error = caught; }
      recordPerf('directory_query', performanceRef.now() - started, { success: !error, rows: data?.length || 0 });
      if (requestToken !== requestId) { diagnostics?.completeStage?.(diagnosticStage); return; }
      if (state.user?.id !== userId) { loading = false; diagnostics?.completeStage?.(diagnosticStage); return; }
      loading = false;
      if (error) {
        diagnostics?.failStage?.(diagnosticStage, error, { category: 'navigation', operation: 'directory-search' });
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
      users = resetPage ? page : users.concat(page);
      offset += page.length;
      hasMore = page.length === 50;
      renderDirectory();
      $('loadMoreUsers').classList.toggle('hidden', !hasMore || state.sidebarView !== 'users');
      $('loadMoreUsers').disabled = false;
      $('loadMoreUsers').textContent = 'عرض المزيد من المستخدمين';
      diagnostics?.completeStage?.(diagnosticStage);
    }
    return Object.freeze({ loadDirectory, reset, mergeProfile, getSnapshot });
  }
  const api = Object.freeze({ create, normalizeDirectoryDigits, normalizeDirectorySearch, directoryMembershipDigits, formatDirectoryMembershipNumber, buildDirectoryQuery });
  root.BizmindUserDirectoryData = api;
  // The inline application script owns state and UI; this controller owns directory data operations.
  const directoryService = root.BizmindUserDirectoryServiceInstance;
  if (root.document && typeof state !== 'undefined' && directoryService && typeof $ === 'function' && typeof renderDirectory === 'function') {
    root.BizmindUserDirectoryDataController = create({ state, directoryService, $, showListSkeleton, renderDirectory, recordPerf, performance, document, console,
      getDirectoryCriteria: () => root.BizmindListPaneStateController?.getDirectoryCriteria?.() || { search: '', filter: 'all' } });
  }
})(typeof window !== 'undefined' ? window : globalThis);
