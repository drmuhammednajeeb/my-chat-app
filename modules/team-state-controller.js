/* Wave 13.4 — team selected-group identifier ownership. */
(function (root) {
  'use strict';
  function create(options = {}) {
    let selectedGroupId = typeof options.initialSelectedGroupId === 'string' ? options.initialSelectedGroupId : '';
    function getSelectedGroupId() { return selectedGroupId; }
    function selectGroup(groupId) { selectedGroupId = typeof groupId === 'string' ? groupId : ''; return selectedGroupId; }
    function clearSelection() { selectedGroupId = ''; return selectedGroupId; }
    function reconcileGroups(groups) {
      if (!Array.isArray(groups) || !groups.some(group => group?.id === selectedGroupId)) clearSelection();
      return selectedGroupId;
    }
    function reset() { clearSelection(); return true; }
    return Object.freeze({ getSelectedGroupId, selectGroup, clearSelection, reconcileGroups, reset });
  }
  root.BizmindTeamStateController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
