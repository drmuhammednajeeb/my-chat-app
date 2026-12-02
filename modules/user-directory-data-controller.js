(function (root) {
  'use strict';
  function normalizeDirectoryDigits(value) {
    return String(value ?? '').replace(/[٠-٩۰-۹]/g, char => {
      const code = char.charCodeAt(0);
      return String(code >= 0x660 && code <= 0x669 ? code - 0x660 : code - 0x6f0);
    });
  }
  function normalizeDirectorySearch(value) {
    return normalizeDirectoryDigits(value).toLocaleLowerCase('ar')
      .replace(/[^\p{L}\p{M}\p{N}\s@_-]/gu, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 60);
  }
  function directoryMembershipDigits(value) {
    const normalized = normalizeDirectoryDigits(value).trim();
    if (!/^[0-9\s-]+$/.test(normalized)) return '';
    return normalized.replace(/[\s-]/g, '');
  }
  function formatDirectoryMembershipNumber(value) {
    const digits = directoryMembershipDigits(String(value ?? ''));
    return /^971[0-9]{9}$/.test(digits)
      ? digits.replace(/^(971)([0-9]{3})([0-9]{3})([0-9]{3})$/, '$1-$2-$3-$4')
      : String(value || '');
  }
  function buildDirectoryQuery(client, userId, search, filter, onlineIds, from, to) {
    const term = normalizeDirectorySearch(search);
    let query = client.from('profiles')
      .select('id,username,display_name,avatar_url,membership_number,membership_number_verified')
      .neq('id', userId);
    const membershipDigits = directoryMembershipDigits(term);
    if (membershipDigits) {
      query = query.eq('membership_number_verified', true);
      query = membershipDigits.length === 12
        ? query.eq('membership_number', membershipDigits)
        : query.ilike('membership_number', membershipDigits + '%');
    } else if (term) {
      const nameTerm = term.replace(/^@/, '').replace(/[\\%_,()]/g, char => '\\' + char);
      if (!nameTerm) return null;
      query = query.or('display_name.ilike.%' + nameTerm + '%,username.ilike.%' + nameTerm + '%');
    }
    if (filter === 'online') {
      const ids = Array.from(onlineIds || []);
      if (!ids.length) return null;
      query = query.in('id', ids);
    }
    return query.order('display_name', { ascending: true }).order('id', { ascending: true }).range(from, to);
  }
  function create(deps) {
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
    root.BizmindUserDirectoryDataController = create({ state, supabaseClient, $, showListSkeleton, renderDirectory, recordPerf, performance, document, console });
  }
})(typeof window !== 'undefined' ? window : globalThis);
