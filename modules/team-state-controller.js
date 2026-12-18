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
    let dashboardRequestGeneration = 0;
    let dashboardLoading = false;
    let mutationGeneration = 0;

    // Keep owner-held state private at both ingress and egress. RPC payloads are
    // JSON-shaped data; recursively copy arrays and plain object fields so a
    // renderer or caller cannot mutate the controller's internal snapshot.
    function cloneSnapshot(value) {
      if (Array.isArray(value)) return value.map(cloneSnapshot);
      if (value && typeof value === 'object') {
        const copy = {};
        for (const [key, item] of Object.entries(value)) copy[key] = cloneSnapshot(item);
        return copy;
      }
      return value;
    }
    function beginDashboardLoad(userId) {
      const token = Object.freeze({ generation: ++dashboardRequestGeneration, userId });
      dashboardLoading = true;
      return token;
    }
    function isCurrentDashboardLoad(token, userId) {
      return !!token && token.generation === dashboardRequestGeneration && token.userId === userId;
    }
    function finishDashboardLoad(token) {
      if (!token || token.generation !== dashboardRequestGeneration) return false;
      dashboardLoading = false;
      return true;
    }
    function isDashboardLoading() { return dashboardLoading; }
    function captureMutationContext(userId, groupId) {
      if (!userId || !groupId || selectedGroupId !== groupId) return null;
      return Object.freeze({ userId, groupId, generation: mutationGeneration });
    }
    function isCurrentMutation(context, userId) {
      return !!context && context.userId === userId && context.generation === mutationGeneration;
    }
    function getDashboard() { return cloneSnapshot(dashboardData); }
    function setDashboard(data) { dashboardData = data && typeof data === 'object' ? cloneSnapshot(data) : {}; admin = true; return getDashboard(); }
    function clearDashboard() { dashboardData = null; admin = false; return true; }
    function isAdmin() { return admin; }
    function getMembers() { return cloneSnapshot(members); }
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
      members = cloneSnapshot(Array.isArray(rows) ? rows : []);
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
    function reset() {
      dashboardRequestGeneration += 1;
      dashboardLoading = false;
      mutationGeneration += 1;
      clearSelection();
      clearDashboard();
      clearMembers();
      return true;
    }
    return Object.freeze({ getSelectedGroupId, selectGroup, clearSelection, reconcileGroups, getDashboard, setDashboard, clearDashboard, isAdmin, beginDashboardLoad, isCurrentDashboardLoad, finishDashboardLoad, isDashboardLoading, captureMutationContext, isCurrentMutation, getMembers, isMembersLoading, getMembersLoadedFor, beginMembersLoad, isCurrentMembersLoad, setMembers, markMembersLoadFailed, finishMembersLoad, clearMembers, reset });
  }
  root.BizmindTeamStateController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
