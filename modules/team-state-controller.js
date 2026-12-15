/* Wave 13.5 — team dashboard and selected-group state ownership. */
(function (root) {
  'use strict';
  function create(options = {}) {
    let selectedGroupId = typeof options.initialSelectedGroupId === 'string' ? options.initialSelectedGroupId : '';
    let dashboardData = null;
    let admin = false;
    function getDashboard() { return dashboardData; }
    function setDashboard(data) { dashboardData = data && typeof data === 'object' ? data : {}; admin = true; return dashboardData; }
    function clearDashboard() { dashboardData = null; admin = false; return true; }
    function isAdmin() { return admin; }
    function getSelectedGroupId() { return selectedGroupId; }
    function selectGroup(groupId) { selectedGroupId = typeof groupId === 'string' ? groupId : ''; return selectedGroupId; }
    function clearSelection() { selectedGroupId = ''; return selectedGroupId; }
    function reconcileGroups(groups) {
      if (!Array.isArray(groups) || !groups.some(group => group?.id === selectedGroupId)) clearSelection();
      return selectedGroupId;
    }
    function reset() { clearSelection(); clearDashboard(); return true; }
    return Object.freeze({ getSelectedGroupId, selectGroup, clearSelection, reconcileGroups, getDashboard, setDashboard, clearDashboard, isAdmin, reset });
  }
  root.BizmindTeamStateController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
