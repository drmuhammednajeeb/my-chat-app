/* Wave 13.3 — section-owned List Pane search and filter state. */
(function (root) {
  'use strict';

  const SECTIONS = Object.freeze(['chats', 'groups', 'channels', 'users', 'status', 'team']);

  function normalizeSection(value) {
    return SECTIONS.includes(value) ? value : 'chats';
  }

  function create(deps) {
    const required = ['state', 'document', '$', 'normalizeDirectorySearch', 'loadDirectory',
      'renderTeamDashboard', 'renderTeamGroups', 'renderMyChannels', 'renderConversations', 'teamSearchStateController'];
    for (const key of required) {
      if (!deps || deps[key] === undefined || deps[key] === null) {
        throw new TypeError('ListPaneStateController requires ' + key);
      }
    }

    const { state, document, $, normalizeDirectorySearch, loadDirectory,
      renderTeamDashboard, renderTeamGroups, renderMyChannels, renderConversations, teamSearchStateController } = deps;
    const schedule = deps.setTimeout || setTimeout;
    const cancel = deps.clearTimeout || clearTimeout;
    const snapshots = new Map();

    function initialSnapshot(section) {
      if (section === 'users') {
        return { query: state.directorySearch || '', directorySearch: state.directorySearch || '',
          directoryFilter: state.directoryFilter || 'all' };
      }
      if (section === 'team') {
        return { query: '', teamSearch: teamSearchStateController.getQuery(), teamQuery: $('teamGroupSearch')?.value || teamSearchStateController.getQuery() };
      }
      if (section === 'chats') {
        return { query: '', conversationFilter: state.conversationFilter || 'all',
          activeListId: state.activeListId || null, workspaceCategory: state.workspaceCategory || 'all',
          workspaceActiveLabelId: state.workspaceActiveLabelId || null };
      }
      if (section === 'groups') return { query: '', activeListId: null };
      return { query: '' };
    }

    for (const section of SECTIONS) snapshots.set(section, initialSnapshot(section));

    function capture(section) {
      const search = $('search');
      const query = search ? String(search.value || '') : '';
      if (section === 'users') {
        return { query, directorySearch: state.directorySearch || normalizeDirectorySearch(query),
          directoryFilter: state.directoryFilter || 'all' };
      }
      if (section === 'team') return { query: '', teamSearch: teamSearchStateController.getQuery(), teamQuery: $('teamGroupSearch')?.value || teamSearchStateController.getQuery() };
      if (section === 'chats') {
        return { query, conversationFilter: state.conversationFilter || 'all',
          activeListId: state.activeListId || null, workspaceCategory: state.workspaceCategory || 'all',
          workspaceActiveLabelId: state.workspaceActiveLabelId || null };
      }
      if (section === 'groups') return { query, activeListId: state.activeListId || null };
      return { query };
    }

    function setPressed(selector, attribute, value) {
      document.querySelectorAll(selector).forEach(button => {
        const active = button.dataset[attribute] === value;
        button.classList.toggle('active', active);
        if (button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', String(active));
      });
    }

    function restore(section) {
      const snapshot = snapshots.get(section) || initialSnapshot(section);
      const search = $('search');
      if (search) search.value = snapshot.query || '';
      if (section !== 'chats') {
        state.workspaceCategory = 'all';
        state.workspaceActiveLabelId = null;
        setPressed('[data-workspace-category]', 'workspaceCategory', 'all');
      }

      if (section === 'users') {
        state.directorySearch = snapshot.directorySearch || '';
        state.directoryFilter = snapshot.directoryFilter || 'all';
        setPressed('.directory-filter', 'directoryFilter', state.directoryFilter);
      } else if (section === 'team') {
        teamSearchStateController.setQuery(snapshot.teamSearch || '');
        const teamSearch = $('teamGroupSearch');
        if (teamSearch) teamSearch.value = snapshot.teamQuery ?? teamSearchStateController.getQuery();
      } else if (section === 'chats') {
        state.conversationFilter = snapshot.conversationFilter || 'all';
        state.activeListId = snapshot.activeListId || null;
        state.workspaceCategory = snapshot.workspaceCategory || 'all';
        state.workspaceActiveLabelId = snapshot.workspaceActiveLabelId || null;
        setPressed('.chat-filter', 'filter', state.conversationFilter);
        setPressed('[data-workspace-category]', 'workspaceCategory', state.workspaceCategory);
      } else if (section === 'groups') {
        state.activeListId = snapshot.activeListId || null;
      }
    }

    function activate(nextSection) {
      const next = normalizeSection(nextSection);
      const current = normalizeSection(state.sidebarView);
      snapshots.set(current, capture(current));
      if (current === 'users' && next !== 'users' && state.directorySearchTimer) {
        cancel(state.directorySearchTimer);
        state.directorySearchTimer = null;
      }
      restore(next);
      return Object.freeze({ previous: current, current: next });
    }

    function updateSnapshot(section) {
      snapshots.set(normalizeSection(section), capture(normalizeSection(section)));
    }

    function setFilter(key, value) {
      const allowed = {
        chats: new Set(['conversationFilter', 'activeListId', 'workspaceCategory', 'workspaceActiveLabelId']),
        groups: new Set(['activeListId']),
        users: new Set(['directoryFilter'])
      };
      const section = normalizeSection(state.sidebarView);
      if (!allowed[section]?.has(key)) return false;
      if (section === 'users' && key === 'directoryFilter' && state.directorySearchTimer) {
        cancel(state.directorySearchTimer);
        state.directorySearchTimer = null;
      }
      state[key] = value;
      updateSnapshot(section);
      return true;
    }

    function handleSearchInput() {
      const section = normalizeSection(state.sidebarView);
      const search = $('search');
      const raw = String(search?.value || '');
      if (section === 'users') {
        state.directorySearch = normalizeDirectorySearch(raw);
        updateSnapshot(section);
        if (state.directorySearchTimer) cancel(state.directorySearchTimer);
        state.directorySearchTimer = schedule(() => {
          state.directorySearchTimer = null;
          if (state.sidebarView === 'users') loadDirectory(true);
        }, 250);
      } else if (section === 'team') {
        teamSearchStateController.setQuery(raw);
        updateSnapshot(section);
        renderTeamDashboard();
      } else if (section === 'channels') {
        updateSnapshot(section);
        renderMyChannels();
      } else if (section === 'chats' || section === 'groups') {
        updateSnapshot(section);
        renderConversations();
      } else {
        updateSnapshot(section);
      }
    }

    function handleTeamSearchInput() {
      const teamSearch = $('teamGroupSearch');
      if (!teamSearch) return false;
      teamSearchStateController.setQuery(teamSearch.value);
      updateSnapshot('team');
      renderTeamGroups();
      return true;
    }

    function handleSearchKeydown(event) {
      if (event?.key !== 'Escape') return false;
      const search = $('search');
      if (!search) return false;
      search.value = '';
      const section = normalizeSection(state.sidebarView);
      if (section === 'users') {
        state.directorySearch = '';
        if (state.directorySearchTimer) cancel(state.directorySearchTimer);
        state.directorySearchTimer = null;
        updateSnapshot(section);
        loadDirectory(true);
      } else {
        handleSearchInput();
      }
      return true;
    }

    function reset() {
      if (state.directorySearchTimer) cancel(state.directorySearchTimer);
      state.directorySearchTimer = null;
      state.sidebarView = 'chats';
      state.directorySearch = '';
      state.directoryFilter = 'all';
      teamSearchStateController.reset();
      state.conversationFilter = 'all';
      state.activeListId = null;
      state.workspaceCategory = 'all';
      state.workspaceActiveLabelId = null;
      const search = $('search');
      if (search) search.value = '';
      const teamSearch = $('teamGroupSearch');
      if (teamSearch) teamSearch.value = '';
      setPressed('.chat-filter', 'filter', 'all');
      setPressed('.directory-filter', 'directoryFilter', 'all');
      setPressed('[data-workspace-category]', 'workspaceCategory', 'all');
      snapshots.clear();
      for (const section of SECTIONS) snapshots.set(section, initialSnapshot(section));
      return true;
    }

    function snapshot(section) {
      const value = snapshots.get(normalizeSection(section));
      return value ? Object.freeze({ ...value }) : null;
    }

    return Object.freeze({ activate, setFilter, handleSearchInput, handleTeamSearchInput, handleSearchKeydown, snapshot, reset });
  }

  root.BizmindListPaneState = Object.freeze({ create, sections: SECTIONS });
})(typeof window !== 'undefined' ? window : globalThis);
