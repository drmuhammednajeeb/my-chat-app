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
    let activeListId = null, workspaceCategory = 'all', workspaceActiveLabelId = null;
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
          activeListId, workspaceCategory,
          workspaceActiveLabelId };
      }
      if (section === 'groups') return { query: '', activeListId: null };
      return { query: '' };
    }

    for (const section of SECTIONS) snapshots.set(section, initialSnapshot(section));

    function capture(section) {
      const search = section === 'users' ? $('directorySearchInput') : $('search');
      const query = search ? String(search.value || '') : '';
      if (section === 'users') {
        return { query, directorySearch: directorySearch || normalizeDirectorySearch(query),
          directoryFilter };
      }
      if (section === 'team') return { query: '', teamSearch: teamSearchStateController.getQuery(), teamQuery: $('teamGroupSearch')?.value || teamSearchStateController.getQuery() };
      if (section === 'chats') {
        return { query, conversationFilter,
          activeListId, workspaceCategory,
          workspaceActiveLabelId };
      }
      if (section === 'groups') return { query, activeListId };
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
      const search = section === 'users' ? $('directorySearchInput') : $('search');
      if (search) search.value = snapshot.query || '';
      if (section !== 'chats') {
        workspaceCategory = 'all';
        workspaceActiveLabelId = null;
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
        activeListId = snapshot.activeListId || null;
        workspaceCategory = snapshot.workspaceCategory || 'all';
        workspaceActiveLabelId = snapshot.workspaceActiveLabelId || null;
        setPressed('.chat-filter', 'filter', conversationFilter);
        setPressed('[data-workspace-category]', 'workspaceCategory', workspaceCategory);
      } else if (section === 'groups') {
        activeListId = snapshot.activeListId || null;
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

    function getConversationCriteria() {
      return Object.freeze({ conversationFilter, activeListId, workspaceCategory, workspaceActiveLabelId });
    }

    function setConversationCriteria(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
      const section = normalizeSection(state.sidebarView);
      const allowed = {
        chats: new Set(['conversationFilter', 'activeListId', 'workspaceCategory', 'workspaceActiveLabelId']),
        groups: new Set(['activeListId'])
      };
      const entries = Object.entries(patch);
      if (!entries.length || entries.some(([key]) => !allowed[section]?.has(key))) return false;
      for (const [key, value] of entries) {
        if (key === 'conversationFilter' && !['all', 'unread', 'favorites', 'groups', 'archived'].includes(value)) return false;
        if (key === 'activeListId' && value !== null && (typeof value !== 'string' || !value.trim())) return false;
        if (key === 'workspaceCategory' && !['all', 'personal', 'work'].includes(value)) return false;
        if (key === 'workspaceActiveLabelId' && value !== null && (typeof value !== 'string' || !value.trim())) return false;
      }
      for (const [key, value] of entries) {
        if (key === 'conversationFilter') conversationFilter = value;
        else if (key === 'activeListId') activeListId = value;
        else if (key === 'workspaceCategory') workspaceCategory = value;
        else if (key === 'workspaceActiveLabelId') workspaceActiveLabelId = value;
      }
      updateSnapshot(section);
      return true;
    }

    function setFilter(key, value) {
      if (normalizeSection(state.sidebarView) === 'users' && key === 'directoryFilter') {
        cancelDirectorySearch();
        directoryFilter = value || 'all';
        updateSnapshot('users');
        return true;
      }
      return setConversationCriteria({ [key]: value });
    }

    function handleSearchInput() {
      const section = normalizeSection(state.sidebarView);
      const search = section === 'users' ? $('directorySearchInput') : $('search');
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
      const section = normalizeSection(state.sidebarView);
      const search = section === 'users' ? $('directorySearchInput') : $('search');
      if (!search) return false;
      search.value = '';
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
      directorySearch = '';
      directoryFilter = 'all';
      teamSearchStateController.reset();
      conversationFilter = 'all';
      activeListId = null;
      workspaceCategory = 'all';
      workspaceActiveLabelId = null;
      const search = $('search');
      const directorySearchInput = $('directorySearchInput');
      if (search) search.value = '';
      if (directorySearchInput) directorySearchInput.value = '';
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

    return Object.freeze({ activate, setFilter, setConversationCriteria, getConversationCriteria, handleSearchInput, handleTeamSearchInput, handleSearchKeydown, snapshot, getDirectoryCriteria, getConversationFilter: () => conversationFilter, reset });
  }

  root.BizmindListPaneState = Object.freeze({ create, sections: SECTIONS });
})(typeof window !== 'undefined' ? window : globalThis);
