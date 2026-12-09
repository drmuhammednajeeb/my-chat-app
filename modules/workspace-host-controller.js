(function (root) {
  'use strict';

  const WORKSPACE_BY_SECTION = Object.freeze({
    chats: 'conversation',
    groups: 'conversation',
    channels: 'conversation',
    users: 'directory',
    status: 'status',
    team: 'team'
  });

  function create(deps) {
    const document = deps.document;
    const isAuthorized = deps.isAuthorized || (() => true);
    if (!document || typeof document.getElementById !== 'function') {
      throw new TypeError('WorkspaceHostController requires document.getElementById');
    }

    let activeSection = 'chats';
    let activeWorkspace = 'conversation';
    let revision = 0;

    function activate(section) {
      const workspace = WORKSPACE_BY_SECTION[section];
      if (!workspace || !isAuthorized(section)) return false;

      const chat = document.getElementById('chat');
      const status = document.getElementById('statusPage');
      const team = document.getElementById('teamDashboard');

      activeSection = section;
      activeWorkspace = workspace;
      revision += 1;

      if (chat) {
        chat.dataset.activeSection = section;
        chat.dataset.activeWorkspace = workspace;
      }
      if (status) {
        status.dataset.workspaceSurface = 'status';
        status.setAttribute('aria-hidden', String(workspace !== 'status'));
      }
      if (team) {
        team.dataset.workspaceSurface = 'team';
        team.setAttribute('aria-hidden', String(workspace !== 'team'));
      }
      return true;
    }

    function getSnapshot() {
      return Object.freeze({ section: activeSection, workspace: activeWorkspace, revision });
    }

    return Object.freeze({ activate, getSnapshot });
  }

  root.BizmindWorkspaceHost = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
