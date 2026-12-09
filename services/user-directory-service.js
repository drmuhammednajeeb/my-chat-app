/* User-directory data service: the only Supabase query boundary for directory search. */
(function (root) {
  'use strict';
  function create(dependencies) {
    const deps = dependencies || {};
    const client = deps.supabaseClient;
    const policy = deps.queryPolicy;
    if (!client || typeof client.from !== 'function') throw new TypeError('UserDirectoryService requires an injected supabaseClient');
    if (!policy || typeof policy.buildDirectoryQuery !== 'function') throw new TypeError('UserDirectoryService requires queryPolicy');
    async function searchDirectoryPage(options) {
      const input = options || {};
      const userId = String(input.userId || '').trim();
      if (!userId) throw new TypeError('searchDirectoryPage requires the authenticated userId');
      const from = Number(input.from), to = Number(input.to);
      if (!Number.isInteger(from) || from < 0 || !Number.isInteger(to) || to < from || to - from > 49) {
        throw new RangeError('searchDirectoryPage requires a valid page range of at most 50 rows');
      }
      const query = policy.buildDirectoryQuery(client, userId, input.search, input.filter, input.onlineIds, from, to);
      if (!query) return { data: [], error: null };
      return await query;
    }
    return Object.freeze({ searchDirectoryPage });
  }
  root.BizmindUserDirectoryService = Object.freeze({ create });
  // Single browser composition point; the raw client remains private to this adapter.
  if (root.document && typeof supabaseClient !== 'undefined' && root.BizmindUserDirectoryQueryPolicy) {
    root.BizmindUserDirectoryServiceInstance = create({ supabaseClient, queryPolicy: root.BizmindUserDirectoryQueryPolicy });
  }
})(typeof window !== 'undefined' ? window : globalThis);
