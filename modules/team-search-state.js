/* Private normalized query state for Team group search. */
(function (root) {
  'use strict';
  function create() {
    let query = '';
    function normalize(value) { return String(value ?? '').trim().toLocaleLowerCase('ar'); }
    function getQuery() { return query; }
    function setQuery(value) { query = normalize(value); return query; }
    function reset() { query = ''; return true; }
    return Object.freeze({ getQuery, setQuery, reset });
  }
  root.BizmindTeamSearchState = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
