/* Custom conversation-list DOM presentation. Data access and persistence stay in the application. */
(function(root){
 'use strict';
 function create(deps){
  const required=['state','document','$','renderConversations','manageCustomList','toggleConversationInList','createCustomList'];
  for(const key of required){if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Custom lists view requires '+key)}
  const {state,document,$,renderConversations,manageCustomList,toggleConversationInList,createCustomList}=deps;
  function renderLists(){
   const panel=$('customListsPanel'),items=$('customListsItems');if(!panel||!items)return;
   const visible=['chats','groups'].includes(state.sidebarView);
   panel.classList.toggle('hidden',!visible);
   if(!visible)return;
   items.replaceChildren();
   const all=document.createElement('button');all.type='button';all.className='custom-list-chip'+(!state.activeListId?' active':'');all.textContent='الكل';all.onclick=()=>{state.activeListId=null;renderLists();renderConversations()};items.append(all);
   const favorites=document.createElement('button');favorites.type='button';favorites.className='custom-list-chip'+(state.activeListId==='__favorites__'?' active':'');favorites.textContent='♥ المفضلة';favorites.onclick=()=>{state.activeListId='__favorites__';renderLists();renderConversations()};items.append(favorites);
   state.customLists.forEach(list=>{
    const wrap=document.createElement('div');wrap.style.display='flex';wrap.style.gap='3px';
    const button=document.createElement('button');button.type='button';button.className='custom-list-chip'+(state.activeListId===list.id?' active':'');button.textContent=list.name;button.onclick=()=>{state.activeListId=list.id;renderLists();renderConversations()};
    const edit=document.createElement('button');edit.type='button';edit.className='custom-list-chip';edit.title='إدارة القائمة';edit.textContent='⋯';edit.onclick=()=>manageCustomList(list);
    wrap.append(button,edit);items.append(wrap);
   });
  }
  function renderPicker(){
   const body=$('customListBody');if(!body)return;body.replaceChildren();
   if(!state.customLists.length){
    const paragraph=document.createElement('p');paragraph.className='group-management-muted';paragraph.textContent='أنشئ قائمة مخصصة أولاً من قسم «قوائمي» في الشريط الجانبي.';body.append(paragraph);
    const button=document.createElement('button');button.className='group-management-btn primary';button.textContent='إنشاء قائمة';button.onclick=async()=>{await createCustomList();renderPicker()};body.append(button);
   }else{
    const current=state.chatListItems.get(state.active?.id)||new Set();
    state.customLists.forEach(list=>{
     const label=document.createElement('label');label.className='custom-list-option';
     const input=document.createElement('input');input.type='checkbox';input.checked=current.has(list.id);input.onchange=()=>toggleConversationInList(list.id,input.checked);
     const span=document.createElement('span');span.textContent=list.name;label.append(input,span);body.append(label);
    });
    const create=document.createElement('button');create.className='group-management-btn primary';create.textContent='إنشاء قائمة جديدة';create.onclick=async()=>{await createCustomList();renderPicker()};body.append(create);
   }
  }
  return Object.freeze({renderLists,renderPicker});
 }
 root.BizmindCustomListsView=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
