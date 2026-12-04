/* Pure user-directory search and membership-number policy. */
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
      .replace(/[^\\p{L}\\p{M}\\p{N}\\s@_-]/gu, ' ')
      .replace(/\\s+/g, ' ').trim().slice(0, 60);
  }

  function directoryMembershipDigits(value) {
    const normalized = normalizeDirectoryDigits(value).trim();
    if (!/^[0-9\\s-]+$/.test(normalized)) return '';
    return normalized.replace(/[\\s-]/g, '');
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
      const nameTerm = term.replace(/^@/, '').replace(/[\\\\%_,()]/g, char => '\\\\' + char);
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

  root.BizmindUserDirectoryQueryPolicy = Object.freeze({
    normalizeDirectoryDigits,
    normalizeDirectorySearch,
    directoryMembershipDigits,
    formatDirectoryMembershipNumber,
    buildDirectoryQuery
  });
})(typeof window !== 'undefined' ? window : globalThis);
