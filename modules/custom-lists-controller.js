/* Custom conversation-list data and lifecycle controller. */
(function(root){
 'use strict';
 function create(deps){
  const required=['state','supabaseClient','document','window','$','toast','renderConversations','ensureGroupModal','customListsView','getConversationCriteria','setConversationCriteria'];
  for(const key of required){if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Custom lists controller requires '+key)}
  const {state,supabaseClient,document,window,$,toast,renderConversations,ensureGroupModal,customListsView,getConversationCriteria,setConversationCriteria}=deps;
  let editorTarget=null,editorBusy=false,sessionGeneration=0,loadGeneration=0;
  const isCurrent=(userId,generation)=>state.user?.id===userId&&sessionGeneration===generation;
  const view=customListsView.create({state,document,$,renderConversations,getConversationCriteria,setConversationCriteria,manageCustomList:manageList,toggleConversationInList:toggleConversation,createCustomList:createList});

  async function loadLists(){
   const userId=state.user?.id;
   if(!userId){loadGeneration++;return false}
   const requestGeneration=sessionGeneration,requestId=++loadGeneration;
   const ownsLoad=()=>isCurrent(userId,requestGeneration)&&requestId===loadGeneration;
   try{
    const [lists,items]=await Promise.all([
     supabaseClient.from('chat_lists').select('id,name,sort_order').eq('user_id',userId).order('sort_order').order('created_at'),
     supabaseClient.from('chat_list_items').select('list_id,conversation_id').eq('user_id',userId)
    ]);
    if(!ownsLoad())return false;
    if(lists.error)throw lists.error;if(items.error)throw items.error;
    state.customLists=lists.data||[];state.chatListItems=new Map();
    (items.data||[]).forEach(item=>{const set=state.chatListItems.get(item.conversation_id)||new Set();set.add(item.list_id);state.chatListItems.set(item.conversation_id,set)});
    const activeListId=getConversationCriteria()?.activeListId;
    if(activeListId&&activeListId!=='__favorites__'&&!state.customLists.some(item=>item.id===activeListId))setConversationCriteria({activeListId:null});
    view.renderLists();return true;
   }catch(error){if(ownsLoad())console.warn('Custom chat lists could not be loaded:',error?.message||error);return false}
  }
  function renderLists(){return view.renderLists()}
  function ensureEditor(){
   let modal=$('customListEditorModal');if(modal)return modal;
   modal=document.createElement('div');modal.id='customListEditorModal';modal.className='custom-list-editor-modal';modal.setAttribute('aria-hidden','true');
   const dialog=document.createElement('section');dialog.className='custom-list-editor-dialog';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-labelledby','customListEditorTitle');
   const head=document.createElement('header');head.className='custom-list-editor-head';
   const title=document.createElement('h2');title.id='customListEditorTitle';title.textContent='قائمة جديدة';
   const close=document.createElement('button');close.type='button';close.className='iconbtn';close.setAttribute('aria-label','إغلاق');close.textContent='×';close.onclick=closeEditor;
   head.append(title,close);
   const description=document.createElement('p');description.className='custom-list-editor-description';description.textContent='نظّم محادثاتك في قوائم يسهل الوصول إليها.';
   const label=document.createElement('label');label.className='custom-list-editor-label';label.htmlFor='customListEditorName';label.textContent='اسم القائمة';
   const input=document.createElement('input');input.id='customListEditorName';input.type='text';input.maxLength=40;input.autocomplete='off';input.placeholder='مثال: فريق المبيعات';input.className='custom-list-editor-input';input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();saveEditor()}});
   const hint=document.createElement('small');hint.className='custom-list-editor-hint';hint.textContent='حتى 40 حرفاً';
   const error=document.createElement('p');error.id='customListEditorError';error.className='custom-list-editor-error';error.setAttribute('aria-live','polite');
   const actions=document.createElement('div');actions.className='custom-list-editor-actions';
   const remove=document.createElement('button');remove.id='customListEditorDelete';remove.type='button';remove.className='custom-list-editor-delete';remove.textContent='حذف القائمة';remove.hidden=true;remove.onclick=confirmDelete;
   const cancel=document.createElement('button');cancel.type='button';cancel.className='custom-list-editor-cancel';cancel.textContent='إلغاء';cancel.onclick=closeEditor;
   const save=document.createElement('button');save.id='customListEditorSave';save.type='button';save.className='custom-list-editor-save';save.textContent='إنشاء القائمة';save.onclick=saveEditor;
   actions.append(remove,cancel,save);dialog.append(head,description,label,input,hint,error,actions);modal.append(dialog);
   modal.addEventListener('click',event=>{if(event.target===modal)closeEditor()});document.body.append(modal);return modal;
  }
  function closeEditor(){
   const modal=$('customListEditorModal');if(!modal)return;
   modal.classList.remove('open');modal.setAttribute('aria-hidden','true');modal.querySelector('.custom-list-editor-dialog')?.classList.remove('confirm-delete');
   $('customListEditorDelete').dataset.confirm='';$('customListEditorDelete').textContent='حذف القائمة';editorTarget=null;editorBusy=false;
  }
  function openEditor(list){
   if(!state.user)return toast('سجّل الدخول أولاً');
   const modal=ensureEditor(),editing=!!list;editorTarget=list||null;
   $('customListEditorTitle').textContent=editing?'تعديل اسم القائمة':'إنشاء قائمة جديدة';
   $('customListEditorName').value=editing?list.name:'';$('customListEditorName').setAttribute('aria-invalid','false');
   $('customListEditorError').textContent='';$('customListEditorDelete').dataset.confirm='';$('customListEditorDelete').textContent='حذف القائمة';
   modal.querySelector('.custom-list-editor-dialog')?.classList.remove('confirm-delete');$('customListEditorDelete').hidden=!editing;
   $('customListEditorSave').textContent=editing?'حفظ التغييرات':'إنشاء القائمة';
   modal.classList.add('open');modal.setAttribute('aria-hidden','false');
   if(typeof window.requestAnimationFrame==='function')window.requestAnimationFrame(()=>$('customListEditorName').focus());else $('customListEditorName').focus();
  }
  async function saveEditor(){
   if(editorBusy)return false;
   const input=$('customListEditorName'),clean=input.value.trim(),errorNode=$('customListEditorError');
   if(!clean||clean.length>40){errorNode.textContent='يرجى إدخال اسم من 1 إلى 40 حرفاً.';input.setAttribute('aria-invalid','true');input.focus();return false}
   if(state.customLists.some(item=>item.name.trim().toLocaleLowerCase()===clean.toLocaleLowerCase()&&item.id!==editorTarget?.id)){errorNode.textContent='لديك قائمة بهذا الاسم بالفعل.';input.setAttribute('aria-invalid','true');input.focus();return false}
   const userId=state.user?.id,target=editorTarget; if(!userId)return false;
   const requestGeneration=sessionGeneration;
   editorBusy=true;$('customListEditorSave').disabled=true;$('customListEditorDelete').disabled=true;
   try{
    if(target){
     const {data,error}=await supabaseClient.from('chat_lists').update({name:clean,updated_at:new Date().toISOString()}).eq('id',target.id).eq('user_id',userId).select().single();
     if(!isCurrent(userId,requestGeneration))return false;if(error)throw error;Object.assign(target,data);toast('تم تعديل اسم القائمة');
    }else{
     const {data,error}=await supabaseClient.from('chat_lists').insert({user_id:userId,name:clean,sort_order:state.customLists.length}).select('id,name,sort_order').single();
     if(!isCurrent(userId,requestGeneration))return false;if(error)throw error;state.customLists.push(data);toast('تم إنشاء القائمة');
    }
    closeEditor();renderLists();renderConversations();return true;
   }catch(error){if(!isCurrent(userId,requestGeneration))return false;console.error('Custom list save failed:',error);errorNode.textContent=error?.code==='23505'?'لديك قائمة بهذا الاسم بالفعل.':'تعذر حفظ القائمة. تحقق من الاتصال وحاول مجدداً.';return false}
   finally{if(isCurrent(userId,requestGeneration)){editorBusy=false;if($('customListEditorSave'))$('customListEditorSave').disabled=false;if($('customListEditorDelete'))$('customListEditorDelete').disabled=false}}
  }
  async function confirmDelete(){
   const list=editorTarget;if(!list||editorBusy)return false;
   if($('customListEditorDelete').dataset.confirm==='yes')return deleteList(list);
   $('customListEditorDelete').dataset.confirm='yes';$('customListEditorDelete').textContent='تأكيد الحذف';
   $('customListEditorError').textContent='هل تريد حذف قائمة «'+list.name+'»؟ لن تُحذف أي محادثة.';
   $('customListEditorModal').querySelector('.custom-list-editor-dialog').classList.add('confirm-delete');return true;
  }
  async function deleteList(list){
   const userId=state.user?.id;if(!userId)return false;
   const requestGeneration=sessionGeneration;
   editorBusy=true;$('customListEditorDelete').disabled=true;$('customListEditorSave').disabled=true;
   try{
    const {error}=await supabaseClient.from('chat_lists').delete().eq('id',list.id).eq('user_id',userId);
    if(!isCurrent(userId,requestGeneration))return false;if(error)throw error;
    state.customLists=state.customLists.filter(item=>item.id!==list.id);if(getConversationCriteria()?.activeListId===list.id)setConversationCriteria({activeListId:null});
    await loadLists();if(!isCurrent(userId,requestGeneration))return false;closeEditor();renderConversations();toast('تم حذف القائمة دون حذف المحادثات');return true;
   }catch(error){if(!isCurrent(userId,requestGeneration))return false;console.error('Custom list delete failed:',error);$('customListEditorError').textContent='تعذر حذف القائمة. حاول مرة أخرى.';$('customListEditorDelete').dataset.confirm='';$('customListEditorDelete').textContent='حذف القائمة';return false}
   finally{if(isCurrent(userId,requestGeneration)){editorBusy=false;if($('customListEditorDelete'))$('customListEditorDelete').disabled=false;if($('customListEditorSave'))$('customListEditorSave').disabled=false}}
  }
  function createList(){openEditor(null)}
  function manageList(list){openEditor(list)}
  function openPicker(){
   ensureGroupModal();view.renderPicker();
   $('customListModal').classList.add('open');$('customListModal').setAttribute('aria-hidden','false');
  }
  async function toggleConversation(listId,add){
   const conversation=state.active,userId=state.user?.id;if(!conversation||!userId)return false;
   const requestGeneration=sessionGeneration;
   if(!state.customLists.some(item=>item.id===listId)){toast('القائمة غير متاحة');return false}
   let result;
   if(add)result=await supabaseClient.from('chat_list_items').upsert({user_id:userId,list_id:listId,conversation_id:conversation.id},{onConflict:'user_id,list_id,conversation_id'});
   else result=await supabaseClient.from('chat_list_items').delete().eq('user_id',userId).eq('list_id',listId).eq('conversation_id',conversation.id);
   if(!isCurrent(userId,requestGeneration)||state.active?.id!==conversation.id)return false;
   if(result.error){toast('تعذر تحديث القائمة');console.error(result.error);return false}
   const set=state.chatListItems.get(conversation.id)||new Set();if(add)set.add(listId);else set.delete(listId);state.chatListItems.set(conversation.id,set);
   renderConversations();toast(add?'أضيفت المحادثة إلى القائمة':'أزيلت المحادثة من القائمة');return true;
  }
  function reset(){
   sessionGeneration++;loadGeneration++;
   editorTarget=null;editorBusy=false;
   closeEditor();
   return true;
  }
  return Object.freeze({loadLists,renderLists,createList,manageList,openPicker,toggleConversation,closeEditor,reset,renderPicker:()=>view.renderPicker()});
 }
 root.BizmindCustomListsController=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
