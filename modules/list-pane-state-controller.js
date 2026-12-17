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
    let conversationFilter = 'all';
    let directorySearch = '', directoryFilter = 'all', directorySearchTimer = null;
    function cancelDirectorySearch() { if (directorySearchTimer) cancel(directorySearchTimer); directorySearchTimer = null; }
    function getDirectoryCriteria() { return Object.freeze({ search: directorySearch, filter: directoryFilter }); }

    function initialSnapshot(section) {
      if (section === 'users') {
        return { query: directorySearch, directorySearch, directoryFilter };
      }
      if (section === 'team') {
        return { query: '', teamSearch: teamSearchStateController.getQuery(), teamQuery: $('teamGroupSearch')?.value || teamSearchStateController.getQuery() };
      }
      if (section === 'chats') {
        return { query: '', conversationFilter,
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
        return { query, directorySearch: directorySearch || normalizeDirectorySearch(query),
          directoryFilter };
      }
      if (section === 'team') return { query: '', teamSearch: teamSearchStateController.getQuery(), teamQuery: $('teamGroupSearch')?.value || teamSearchStateController.getQuery() };
      if (section === 'chats') {
        return { query, conversationFilter,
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
        directorySearch = snapshot.directorySearch || '';
        directoryFilter = snapshot.directoryFilter || 'all';
        setPressed('.directory-filter', 'directoryFilter', directoryFilter);
      } else if (section === 'team') {
        teamSearchStateController.setQuery(snapshot.teamSearch || '');
        const teamSearch = $('teamGroupSearch');
        if (teamSearch) teamSearch.value = snapshot.teamQuery ?? teamSearchStateController.getQuery();
      } else if (section === 'chats') {
        conversationFilter = snapshot.conversationFilter || 'all';
        state.activeListId = snapshot.activeListId || null;
        state.workspaceCategory = snapshot.workspaceCategory || 'all';
        state.workspaceActiveLabelId = snapshot.workspaceActiveLabelId || null;
        setPressed('.chat-filter', 'filter', conversationFilter);
        setPressed('[data-workspace-category]', 'workspaceCategory', state.workspaceCategory);
      } else if (section === 'groups') {
        state.activeListId = snapshot.activeListId || null;
      }
    }

    function activate(nextSection) {
      const next = normalizeSection(nextSection);
      const current = normalizeSection(state.sidebarView);
      snapshots.set(current, capture(current));
      if (current === 'users' && next !== 'users') cancelDirectorySearch();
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
      if (section === 'users' && key === 'directoryFilter') { cancelDirectorySearch(); directoryFilter = value || 'all'; }
      else if (section === 'chats' && key === 'conversationFilter') conversationFilter = value || 'all';
      else state[key] = value;
      updateSnapshot(section);
      return true;
    }

    function handleSearchInput() {
      const section = normalizeSection(state.sidebarView);
      const search = $('search');
      const raw = String(search?.value || '');
      if (section === 'users') {
        directorySearch = normalizeDirectorySearch(raw);
        updateSnapshot(section);
        cancelDirectorySearch();
        directorySearchTimer = schedule(() => { directorySearchTimer = null; if (state.sidebarView === 'users') loadDirectory(true); }, 250);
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
        directorySearch = '';
        cancelDirectorySearch();
        updateSnapshot(section);
        loadDirectory(true);
      } else {
        handleSearchInput();
      }
      return true;
    }

    function reset() {
      cancelDirectorySearch();
      state.sidebarView = 'chats';
      directorySearch = '';
      directoryFilter = 'all';
      teamSearchStateController.reset();
      conversationFilter = 'all';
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

    return Object.freeze({ activate, setFilter, handleSearchInput, handleTeamSearchInput, handleSearchKeydown, snapshot, getDirectoryCriteria, getConversationFilter: () => conversationFilter, reset });
  }

  root.BizmindListPaneState = Object.freeze({ create, sections: SECTIONS });
})(typeof window !== 'undefined' ? window : globalThis);
