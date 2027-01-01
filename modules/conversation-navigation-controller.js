(function (root) {
  'use strict';

  const SECTIONS = Object.freeze(['chats', 'groups', 'channels', 'users', 'status', 'team']);

  function normalizeSidebarView(value) {
    return SECTIONS.includes(value) ? value : 'chats';
  }

  function createState(initialReturnView = null, initialView = 'chats') {
    return { sidebarView: normalizeSidebarView(initialView), sidebarReturnView: initialReturnView ?? null };
  }

  function create(deps) {
    const state = deps.state;
    const navigationState = deps.navigationState || createState(state?.sidebarReturnView, state?.sidebarView);

    function bindCompatibilityState() {
      for (const key of ['sidebarView', 'sidebarReturnView']) {
        const descriptor = Object.getOwnPropertyDescriptor(state, key);
        if (descriptor?.configurable === false) {
          throw new TypeError('ConversationNavigationController requires configurable Core compatibility fields');
        }
        const initialValue = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')
          ? descriptor.value : navigationState[key];
        if (key === 'sidebarView') navigationState.sidebarView = normalizeSidebarView(initialValue);
        else navigationState.sidebarReturnView = initialValue ?? null;
        Object.defineProperty(state, key, {
          configurable: true,
          enumerable: descriptor?.enumerable ?? true,
          get: () => navigationState[key],
          set: value => {
            if (key === 'sidebarView') {
              if (SECTIONS.includes(value)) navigationState.sidebarView = value;
            } else {
              navigationState.sidebarReturnView = value == null ? null : normalizeSidebarView(value);
            }
          }
        });
      }
    }
    bindCompatibilityState();
    const document = deps.document;
    const window = deps.window || root;
    const $ = deps.$;
    const toast = deps.toast || root.BizmindToast || (() => {});
    const showListSkeleton = deps.showListSkeleton || (() => {});
    const isSelfConversation = deps.isSelfConversation || (() => false);
    const convName = deps.convName || (conversation => conversation?.title || 'محادثة');
    const convPreview = deps.convPreview || (() => '');
    const otherMember = deps.otherMember || (() => null);
    const esc = deps.esc || (value => String(value ?? ''));
    const time = deps.time || (() => '');
    const initials = deps.initials || (() => '');
    const openConversation = deps.openConversation || (() => {});
    const closeActiveConversation = deps.closeActiveConversation || ((...args) => window.closeActiveConversation?.(...args) ?? false);
    const archiveConversation = deps.archiveConversation || (() => {});
    const renderDirectory = deps.renderDirectory || (() => {});
    const loadDirectory = deps.loadDirectory || (() => {});
    const getDirectorySnapshot = typeof deps.getDirectorySnapshot === 'function'
      ? deps.getDirectorySnapshot
      : () => root.BizmindUserDirectoryDataController?.getSnapshot?.() || { users: [], loading: false, hasMore: false };
    const renderMyChannels = deps.renderMyChannels || (() => {});
    const renderTeamDashboard = deps.renderTeamDashboard || (() => {});
    const showTeamDashboardSkeleton = deps.showTeamDashboardSkeleton || (() => {});
    const loadTeamDashboard = deps.loadTeamDashboard || (() => {});
    const teamStateController = deps.teamStateController;
    const getConversationCriteria = deps.getConversationCriteria;

    if (!state || !document || typeof $ !== 'function' || typeof getConversationCriteria !== 'function') {
      throw new TypeError('ConversationNavigationController requires state, document, $, and getConversationCriteria');
    }

function renderConversations(section=navigationState.sidebarView==='groups'?'groups':'direct'){
 const q=$('search').value.trim().toLowerCase(),list=$('conversationList');
 const criteria = getConversationCriteria() || {};
 const conversationFilter = criteria.conversationFilter || 'all';
 const activeListId = criteria.activeListId ?? null;
 const workspaceCategory = criteria.workspaceCategory || 'all';
 const workspaceActiveLabelId = criteria.workspaceActiveLabelId ?? null;
 if(state.conversationsLoading&&!state.conversations.length){showListSkeleton(list,6);return}
 list.replaceChildren();
 const selfConversation=state.conversations.find(isSelfConversation);
 const selfPref=selfConversation?(state.chatPrefs.get(selfConversation.id)||{}):{};
 const selfListVisible=!activeListId||(activeListId==='__favorites__'?!!state.userConversationSettings.get(selfConversation?.id)?.is_favorite:!!state.chatListItems.get(selfConversation?.id)?.has(activeListId));
 const selfVisible=section==='direct'&&!!selfConversation&&!selfPref.is_archived&&selfListVisible&&
  ((convName(selfConversation)+' أنا مراسلة نفسك ملاحظاتي '+convPreview(selfConversation)+' '+(state.profile?.username||'')).toLowerCase().includes(q));
 if(selfVisible){
  const selfRow=document.createElement('button');selfRow.type='button';
  selfRow.className='conversation self-conversation-row'+(state.active?.id===selfConversation.id?' active':'');
  selfRow.setAttribute('aria-label','مراسلة نفسك');
  selfRow.innerHTML='<div class="conv-avatar self-chat-avatar"><i class="ph ph-note-pencil"></i></div><div class="conv-copy"><div class="conv-top"><strong>'+esc(state.profile?.display_name||state.profile?.username||'أنا')+' <span class="self-chat-tag">أنا</span></strong><span class="conv-time">'+(selfConversation.last_message?.created_at?time(selfConversation.last_message.created_at):'')+'</span></div><div class="conv-last">'+esc(convPreview(selfConversation)==='ابدأ المحادثة الآن'?'مراسلة نفسك':convPreview(selfConversation))+'</div></div>';
  selfRow.addEventListener('click',()=>openConversation(selfConversation));list.append(selfRow);
 }
 const showGroups=section==='groups'||conversationFilter==='groups';
 const rows=state.conversations.filter(c=>showGroups?c.type==='group'&&!isSelfConversation(c):c.type==='direct').slice().sort((a,b)=>{
  const pinnedA=!!(state.pinnedConversationIds?.has(a.id)||state.chatPrefs.get(a.id)?.is_shortcut);
  const pinnedB=!!(state.pinnedConversationIds?.has(b.id)||state.chatPrefs.get(b.id)?.is_shortcut);
  if(pinnedA!==pinnedB)return Number(pinnedB)-Number(pinnedA);
  const activity=conversation=>Date.parse(conversation.last_message?.created_at||conversation.last_message_at||conversation.created_at||'')||0;
  return activity(b)-activity(a)||String(a.id||'').localeCompare(String(b.id||''));
 }).filter(c=>{
  const pref=state.chatPrefs.get(c.id)||{},archived=!!pref.is_archived;
  if(showGroups&&archived)return false;
  if(!showGroups&&(conversationFilter==='archived'?!archived:archived))return false;
  const matchesSearch=(convName(c)+' '+convPreview(c)+' '+(otherMember(c)?.username||'')).toLowerCase().includes(q);
  if(activeListId==='__favorites__'&&!state.userConversationSettings.get(c.id)?.is_favorite)return false;if(activeListId&&activeListId!=='__favorites__'&&!state.chatListItems.get(c.id)?.has(activeListId))return false;
  const unread=!!(c.last_message&&c.last_message.sender_id!==state.user.id&&c.last_message.created_at&&(!c.last_read_at||new Date(c.last_message.created_at)>new Date(c.last_read_at))&&(!pref.cleared_before||new Date(c.last_message.created_at)>new Date(pref.cleared_before)));
  const isFavorite=!!state.userConversationSettings.get(c.id)?.is_favorite;
  const matchesFilter=showGroups||conversationFilter==='all'||conversationFilter==='archived'||(conversationFilter==='unread'&&unread)||(conversationFilter==='favorites'&&isFavorite);
  const category=state.workspaceClassifications.get(c.id)?.category||null;
  const labels=state.workspaceLabelItems.get(c.id)||new Set();const labelMatch=!workspaceActiveLabelId||labels.has(workspaceActiveLabelId);
  return matchesSearch&&matchesFilter&&(workspaceCategory==='all'||category===workspaceCategory)&&labelMatch;
 });
 if(!rows.length&&!selfVisible){const p=document.createElement('p');p.textContent=section==='groups'?(q?'لا توجد مجموعات تطابق البحث.':'لا توجد مجموعات عمل بعد. أنشئ مجموعة جديدة للبدء.'):conversationFilter==='archived'?'لا توجد محادثات مؤرشفة':q?'لا توجد نتائج':'لا توجد محادثات شخصية بعد';p.style.cssText='text-align:center;color:var(--muted);font-size:12px;padding:30px 8px';list.append(p);return}
 rows.forEach(c=>{
  const pref=state.chatPrefs.get(c.id)||{},archived=!!pref.is_archived;
  const shell=document.createElement('div');shell.className='conversation-swipe-shell'+(archived?' is-archived':'');
  const action=document.createElement('button');action.type='button';action.className='conversation-swipe-action'+(archived?' restore-action':' archive-action');
  action.innerHTML=archived?'<i class="ph ph-archive-restore"></i><span>استعادة</span>':'<i class="ph ph-archive-box"></i><span>أرشفة</span>';
  action.setAttribute('aria-label',archived?'استعادة المحادثة':'أرشفة المحادثة');
  const row=document.createElement('button');row.type='button';
  row.className='conversation swipe-conversation'+(state.active?.id===c.id?' active':'')+(archived?' archived-row':'');
  row.dataset.conversationId=c.id;
  const unread=!!(c.last_message&&c.last_message.sender_id!==state.user.id&&c.last_message.created_at&&(!c.last_read_at||new Date(c.last_message.created_at)>new Date(c.last_read_at))&&(!pref.cleared_before||new Date(c.last_message.created_at)>new Date(pref.cleared_before)));
  row.setAttribute('aria-label',convName(c)+(unread?'، توجد رسالة غير مقروءة':''));
  const person=c.type==='direct'?otherMember(c):null;
  const avatar=person?.avatar_url&&/^https:\/\//i.test(person.avatar_url)?'<img src="'+esc(person.avatar_url)+'" alt="" loading="lazy">':c.type==='group'?'<i class="ph ph-users-three"></i>':c.type==='channel'?'<i class="ph ph-megaphone"></i>':esc(initials(convName(c)));
  row.innerHTML='<div class="conv-avatar">'+avatar+'</div><div class="conv-copy"><div class="conv-top"><strong>'+esc(convName(c))+((state.pinnedConversationIds?.has(c.id)||pref.is_shortcut)?'<i class="ph ph-push-pin conv-shortcut-mark" title="محادثة مثبتة"></i>':'')+(state.userConversationSettings.get(c.id)?.is_favorite?'<i class="ph ph-heart conv-shortcut-mark" title="مفضلة"></i>':'')+(archived?'<i class="ph ph-archive-box conversation-archive-mark" title="مؤرشفة"></i>':'')+'</strong><span class="conv-time">'+(c.last_message?.created_at?time(c.last_message.created_at):'')+(unread?'<i class="unread-dot" title="رسالة غير مقروءة"></i>':'')+'</span></div><div class="conv-last">'+esc(convPreview(c))+'</div></div>';
  bindConversationSwipe(shell,row,action,c,archived,list);
  shell.append(action,row);list.append(shell);
 });
}


function updateConversationPreviewFromMessage(message,render=true){
 if(!message?.id||!message.conversation_id||!message.created_at||message.deleted_at||state.hiddenMessageIds?.has(message.id))return false;
 const conversation=state.conversations.find(item=>item.id===message.conversation_id);
 if(!conversation)return false;
 const previous=conversation.last_message,incomingTime=Date.parse(message.created_at);
 const previousTime=Date.parse(previous?.created_at||conversation.last_message_at||conversation.created_at||'');
 if(!Number.isFinite(incomingTime))return false;
 if(previous?.id===message.id){
  const incomingRevision=Date.parse(message.updated_at||message.created_at),previousRevision=Date.parse(previous.updated_at||previous.created_at);
  if(Number.isFinite(previousRevision)&&incomingRevision<=previousRevision)return false;
 }
 if(previous&&previous.id!==message.id&&(incomingTime<previousTime||(incomingTime===previousTime&&String(message.id)<=String(previous.id))))return false;
 if(!previous&&Number.isFinite(previousTime)&&incomingTime<previousTime)return false;
 conversation.last_message=message;conversation.last_message_at=message.created_at;
 const activity=item=>Date.parse(item.last_message?.created_at||item.last_message_at||item.created_at||'')||0;
 state.conversations.sort((a,b)=>activity(b)-activity(a)||String(a.id||'').localeCompare(String(b.id||'')));
 if(render)renderConversations();
 return true;
}

function bindConversationSwipe(shell,row,action,conversation,archived,list){
 let startX=0,startY=0,tracking=false,suppressClick=false;
 const direction=archived?1:-1;
 const close=()=>{shell.classList.remove('swipe-open');row.style.transform=''};
 action.addEventListener('click',event=>{event.stopPropagation();close();archiveConversation(conversation,!archived)});
 row.addEventListener('pointerdown',event=>{
  if(event.pointerType==='mouse'&&event.button!==0)return;
  startX=event.clientX;startY=event.clientY;tracking=true;row.style.transition='none';
 });
 row.addEventListener('pointermove',event=>{
  if(!tracking)return;
  const dx=event.clientX-startX,dy=event.clientY-startY;
  if(Math.abs(dy)>Math.abs(dx)*1.2&&Math.abs(dy)>8){tracking=false;row.style.transition='';return}
  const offset=Math.max(0,Math.min(88,dx*direction));
  row.style.transform='translateX('+(direction*offset)+'px)';
 });
 row.addEventListener('pointerup',event=>{
  if(!tracking)return;
  tracking=false;row.style.transition='';
  const dx=event.clientX-startX,dy=event.clientY-startY;
  if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.15&&Math.sign(dx)===direction){
   list.querySelectorAll('.conversation-swipe-shell.swipe-open').forEach(item=>{
    if(item!==shell){item.classList.remove('swipe-open');const other=item.querySelector('.swipe-conversation');if(other)other.style.transform=''}
   });
   shell.classList.add('swipe-open');row.style.transform='translateX('+(direction*88)+'px)';suppressClick=true;
  }else if(Math.abs(dx)>16){close();suppressClick=true}
 });
 row.addEventListener('pointercancel',()=>{tracking=false;row.style.transition='';close()});
 row.addEventListener('click',()=>{
  if(suppressClick){suppressClick=false;return}
  if(shell.classList.contains('swipe-open')){close();return}
  openConversation(conversation);
 });
}

function setSidebarView(view){
 if(!SECTIONS.includes(view))return false;
 if(view==='team'&&!teamStateController?.isAdmin?.()){toast('لا تملك صلاحية إدارة الفريق');return}
 // A section switch must first relinquish ownership of the active conversation.
 // The lifecycle controller invalidates pending opens/message loads before clearing the workspace.
 if(state.active && closeActiveConversation({recordHistory:false})===false)return;
 if(view!=='status')window.BizmindStatusWorkspace?.close?.();
 if(view==='users'&&navigationState.sidebarView!=='users'){
  navigationState.sidebarReturnView=navigationState.sidebarView;
 }
 if (window.BizmindWorkspaceHostController && !window.BizmindWorkspaceHostController.activate(view)) return;
    window.BizmindListPaneStateController?.activate(view);
 navigationState.sidebarView=view;const users=view==='users',channels=view==='channels',groups=view==='groups',team=view==='team',personal=view==='chats',status=view==='status';
 $('chatsTab').classList.toggle('active',personal);$('statusTab').classList.toggle('active',status);$('groupsTab').classList.toggle('active',groups);$('channelsTab').classList.toggle('active',channels);$('teamTab').classList.toggle('active',team);
 $('chatsTab').setAttribute('aria-selected',String(personal));$('statusTab').setAttribute('aria-selected',String(status));$('groupsTab').setAttribute('aria-selected',String(groups));$('channelsTab').setAttribute('aria-selected',String(channels));$('teamTab').setAttribute('aria-selected',String(team));
 $('chatFilters').classList.toggle('hidden',!personal);$('workspaceInboxTabs').classList.toggle('hidden',!personal);$('directoryFilters').classList.toggle('hidden',!users);$('conversationList').classList.toggle('hidden',!personal&&!groups);
 const directorySnapshot=users?(getDirectorySnapshot()||{}):{};$('directorySearchInput')?.parentElement?.classList.toggle('hidden',!users);$('directoryList').classList.toggle('hidden',!users&&!channels);$('directorySummary').classList.toggle('hidden',!users);$('directoryHelp').classList.toggle('hidden',!users);$('loadMoreUsers').classList.toggle('hidden',!users||directorySnapshot.hasMore!==true);
 $('browseUsersBtn').classList.toggle('hidden',users||team||status);$('directoryBackBtn').classList.toggle('hidden',!users);$('newChat').classList.toggle('hidden',!groups);$('createChannelOpen').classList.toggle('hidden',!channels);$('refreshDirectory').classList.toggle('hidden',!users);
 document.querySelector('.searchbox').classList.toggle('hidden',users||team||status);$('sidebar').classList.toggle('status-sidebar-mode',status);$('chat').classList.toggle('status-mode',status);$('statusPage').setAttribute('aria-hidden',String(!status));
 $('sidebarSectionTitle').textContent=status?'الحالة':users?'دليل المستخدمين':channels?'القنوات الإذاعية':groups?'مجموعات العمل':team?'إدارة الفريق':'المحادثات الشخصية';
 $('search').placeholder=users?'ابحث بالاسم أو اسم المستخدم أو رقم العضوية…':channels?'ابحث في قنواتك…':groups?'ابحث في مجموعات العمل…':team?'ابحث عن مجموعة…':'ابحث في المحادثات الشخصية…';
 $('search').setAttribute('aria-label',users?'البحث في المستخدمين':channels?'البحث في القنوات':groups?'البحث في مجموعات العمل':team?'البحث في المجموعات':'بحث المحادثات الشخصية');
 $('teamDashboard').classList.toggle('hidden',!team);$('chat').classList.toggle('team-mode',team);
 if(status){$('diagnosticsPanel').hidden=true;if(window.innerWidth<=760)$('sidebar').classList.add('closed');window.BizmindStatusWorkspace?.open?.()}
 else if(team){$('diagnosticsPanel').hidden=true;if(window.innerWidth<=760)$('sidebar').classList.add('closed');if(teamStateController?.getDashboard())renderTeamDashboard();else showTeamDashboardSkeleton();if(!teamStateController?.isDashboardLoading?.()&&!teamStateController?.getDashboard())loadTeamDashboard(true)}
 else if(users){const directoryUsers=Array.isArray(directorySnapshot.users)?directorySnapshot.users:[];renderDirectory();if(!directoryUsers.length&&!directorySnapshot.loading)loadDirectory(true)}
 else if(channels){renderMyChannels()}else renderConversations();
 window.BizmindNavigationHistoryController?.record({view:navigationState.sidebarView,userId:state.user?.id||null,conversationId:null,sidebarOpen:!$('sidebar').classList.contains('closed')});
 window.updateNavigationBackButton?.();
}

    function consumeSidebarReturnView(){
      const previous=navigationState.sidebarReturnView;
      navigationState.sidebarReturnView=null;
      return previous;
    }

    function reset() {
      navigationState.sidebarView = 'chats';
      navigationState.sidebarReturnView = null;
      window.BizmindWorkspaceHostController?.activate?.('chats');
      return true;
    }

    return Object.freeze({
      renderConversations, setSidebarView, consumeSidebarReturnView, updateConversationPreviewFromMessage,
      getSidebarView: () => navigationState.sidebarView,
      reset
    });
  }

  const api = Object.freeze({ create, createState });
  root.BizmindConversationNavigation = api;

  // The main inline application script owns state and service operations.
  // This controller is installed only after those declarations have executed.
  if (root.document && typeof state !== 'undefined' && typeof $ === 'function') {
    const navigationState = createState(state.sidebarReturnView, state.sidebarView);
    const controller = create({
      state,
      navigationState,
      document,
      window: root,
      $,
      toast: root.BizmindToast,
      showListSkeleton,
      isSelfConversation,
      convName,
      convPreview,
      otherMember,
      esc,
      time,
      initials,
      openConversation: (...args) => root.openConversation(...args),
      archiveConversation,
      renderDirectory,
      loadDirectory,
      getDirectorySnapshot: () => root.BizmindUserDirectoryDataController?.getSnapshot?.() || { users: [], loading: false },
      renderMyChannels,
      renderTeamDashboard,
      showTeamDashboardSkeleton,
      loadTeamDashboard,
      teamStateController: typeof teamStateController !== 'undefined' ? teamStateController : null,
      // Resolve lazily: the List Pane owner is initialized later in Core bootstrap.
      // Resolve lazily: the List Pane owner is initialized later in Core bootstrap.
      getConversationCriteria: () => root.BizmindListPaneStateController?.getConversationCriteria?.() ?? { conversationFilter: 'all', activeListId: null, workspaceCategory: 'all', workspaceActiveLabelId: null }
    });
    root.BizmindConversationNavigationController = controller;
    root.updateConversationPreviewFromMessage = controller.updateConversationPreviewFromMessage;
    root.syncConversationPreview = controller.updateConversationPreviewFromMessage;
    root.renderConversations = controller.renderConversations;
    root.setSidebarView = controller.setSidebarView;
  }
})(typeof window !== 'undefined' ? window : globalThis);
