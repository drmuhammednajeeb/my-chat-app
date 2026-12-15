/* Wave 13.5 — team dashboard and selected-group ownership. */
(function (root) {
  'use strict';
  function create(options = {}) {
    let selectedGroupId = typeof options.initialSelectedGroupId === 'string' ? options.initialSelectedGroupId : '';
    let dashboardData = null;
    let admin = false;
    let members = [];
    let membersLoading = false;
    let membersLoadedFor = '';
    let membersRequestId = 0;
    function getDashboard() { return dashboardData; }
    function setDashboard(data) { dashboardData = data && typeof data === 'object' ? data : {}; admin = true; return dashboardData; }
    function clearDashboard() { dashboardData = null; admin = false; return true; }
    function isAdmin() { return admin; }
    function getMembers() { return members; }
    function isMembersLoading() { return membersLoading; }
    function getMembersLoadedFor() { return membersLoadedFor; }
    function beginMembersLoad(userId, groupId) {
      const token = Object.freeze({ requestId: ++membersRequestId, userId, groupId });
      if (membersLoadedFor !== groupId) { members = []; membersLoadedFor = ''; }
      membersLoading = true;
      return token;
    }
    function isCurrentMembersLoad(token, userId, groupId) {
      return !!token && token.requestId === membersRequestId
        && token.userId === userId && token.groupId === groupId;
    }
    function setMembers(token, userId, groupId, rows) {
      if (!isCurrentMembersLoad(token, userId, groupId)) return false;
      members = Array.isArray(rows) ? rows : [];
      membersLoadedFor = groupId;
      membersLoading = false;
      return true;
    }
    function markMembersLoadFailed(token, userId, groupId) {
      if (!isCurrentMembersLoad(token, userId, groupId)) return false;
      membersLoadedFor = groupId;
      membersLoading = false;
      return true;
    }
    function finishMembersLoad(token) {
      if (!token || token.requestId !== membersRequestId) return false;
      membersLoading = false;
      return true;
    }
    function clearMembers() {
      membersRequestId += 1;
      members = [];
      membersLoadedFor = '';
      membersLoading = false;
      return true;
    }
    function getSelectedGroupId() { return selectedGroupId; }
    function selectGroup(groupId) {
      const nextGroupId = typeof groupId === 'string' ? groupId : '';
      if (nextGroupId !== selectedGroupId) { selectedGroupId = nextGroupId; clearMembers(); }
      return selectedGroupId;
    }
    function clearSelection() {
      if (selectedGroupId) clearMembers();
      selectedGroupId = '';
      return selectedGroupId;
    }
    function reconcileGroups(groups) {
      if (!Array.isArray(groups) || !groups.some(group => group?.id === selectedGroupId)) clearSelection();
      return selectedGroupId;
    }
    function reset() { clearSelection(); clearDashboard(); clearMembers(); return true; }
    return Object.freeze({ getSelectedGroupId, selectGroup, clearSelection, reconcileGroups, getDashboard, setDashboard, clearDashboard, isAdmin, getMembers, isMembersLoading, getMembersLoadedFor, beginMembersLoad, isCurrentMembersLoad, setMembers, markMembersLoadFailed, finishMembersLoad, clearMembers, reset });
  }
  root.BizmindTeamStateController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
