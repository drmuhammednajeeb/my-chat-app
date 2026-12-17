/* Custom conversation-list DOM presentation. Data access and persistence stay in the application. */
(function(root){
 'use strict';
 function create(deps){
  const required=['state','document','$','renderConversations','getConversationCriteria','setConversationCriteria','manageCustomList','toggleConversationInList','createCustomList'];
  for(const key of required){if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Custom lists view requires '+key)}
  const {state,document,$,renderConversations,getConversationCriteria,setConversationCriteria,manageCustomList,toggleConversationInList,createCustomList}=deps;
  const panel=$('customListsPanel'),items=$('customListsItems'),toggle=$('customListsToggle'),current=$('customListsCurrent');
  let menuEventsBound=false;
  function closeMenu(restoreFocus=false){
   if(!items)return;
   items.hidden=true;toggle?.setAttribute('aria-expanded','false');
   if(restoreFocus)toggle?.focus();
  }
  function setActiveList(id){
   setConversationCriteria({activeListId:id});closeMenu();renderLists();renderConversations();
  }
  function bindMenuEvents(){
   if(menuEventsBound||!toggle||!items)return;
   menuEventsBound=true;
   toggle.onclick=event=>{
    event?.stopPropagation?.();
    const opening=items.hidden;
    items.hidden=!opening;toggle.setAttribute('aria-expanded',String(opening));
   };
   document.addEventListener?.('pointerdown',event=>{
    if(!panel?.contains?.(event.target))closeMenu();
   });
   document.addEventListener?.('keydown',event=>{
    if(event.key==='Escape'&&!items.hidden){closeMenu(true)}
   });
  }
  function makeOption(label,id){
   const button=document.createElement('button');button.type='button';button.className='custom-list-menu-option';
   button.setAttribute('role','menuitemradio');button.setAttribute('aria-checked',String(getConversationCriteria()?.activeListId===id));
   button.textContent=label;button.onclick=()=>setActiveList(id);return button;
  }
  function renderLists(){
   if(!panel||!items)return;
   const visible=['chats','groups'].includes(state.sidebarView);
   panel.classList.toggle('hidden',!visible);
   if(!visible){closeMenu();items.replaceChildren();return}
   bindMenuEvents();items.replaceChildren();
   const activeListId=getConversationCriteria()?.activeListId??null;
   const activeList=activeListId==='__favorites__'?'المفضلة':state.customLists.find(list=>list.id===activeListId)?.name||'الكل';
   if(current)current.textContent='قوائمي: '+activeList;
   if(toggle)toggle.setAttribute('aria-label','قوائمي: '+activeList+'، فتح القوائم');
   items.append(makeOption('الكل',null));
   items.append(makeOption('المفضلة','__favorites__'));
   state.customLists.forEach(list=>{
    const row=document.createElement('div');row.className='custom-list-menu-row';row.setAttribute('role','none');
    const button=makeOption(list.name,list.id);button.classList.add('custom-list-menu-select');
    const edit=document.createElement('button');edit.type='button';edit.className='custom-list-menu-edit';edit.textContent='⋯';
    edit.title='إدارة القائمة '+list.name;edit.setAttribute('aria-label','إدارة القائمة '+list.name);edit.setAttribute('role','menuitem');
    edit.onclick=()=>{closeMenu();manageCustomList(list)};
    row.append(button,edit);items.append(row);
   });
  }
  function renderPicker(){
   const body=$('customListBody');if(!body)return;body.replaceChildren();
   if(!state.customLists.length){
    const paragraph=document.createElement('p');paragraph.className='group-management-muted';paragraph.textContent='أنشئ قائمة مخصصة أولاً من قسم «قوائمي» في الشريط الجانبي.';body.append(paragraph);
    const button=document.createElement('button');button.className='group-management-btn primary';button.textContent='إنشاء قائمة';button.onclick=async()=>{await createCustomList();renderPicker()};body.append(button);
   }else{
    const currentItems=state.chatListItems.get(state.active?.id)||new Set();
    state.customLists.forEach(list=>{
     const label=document.createElement('label');label.className='custom-list-option';
     const input=document.createElement('input');input.type='checkbox';input.checked=currentItems.has(list.id);input.onchange=()=>toggleConversationInList(list.id,input.checked);
     const span=document.createElement('span');span.textContent=list.name;label.append(input,span);body.append(label);
    });
    const create=document.createElement('button');create.className='group-management-btn primary';create.textContent='إنشاء قائمة جديدة';create.onclick=async()=>{await createCustomList();renderPicker()};body.append(create);
   }
  }
  return Object.freeze({renderLists,renderPicker,closeMenu});
 }
 root.BizmindCustomListsView=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
