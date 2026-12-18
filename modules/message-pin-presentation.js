/* Message pin DOM presentation. Pin persistence and realtime ownership remain in the application. */
(function(root){
  'use strict';

  function create(deps){
    const required=['state','pinStore','document','
    for(const key of required){
      if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Message pin presentation requires '+key);
    }
    const {state,pinStore,document,$,messagePreview,jumpToMessage,toggleMessagePin}=deps;
    const replyParentCache=deps.replyParentCache;

    function findMessage(messageId){
      if(state.messageHardDeletedIds?.get(state.active?.id)?.has(messageId))return null;
      return state.messages.find(message=>message.id===messageId)||replyParentCache?.get?.(messageId)||state.replyMessages?.get?.(messageId);
    }

    function renderBanner(){
      const box=$('pinnedBanner');
      if(!box)return;
      const cutoff=state.activeChatPreference?.cleared_before;
      const pins=pinStore.values().filter(pin=>{
        if(state.hiddenMessageIds?.has(pin.message_id))return false;
        const message=findMessage(pin.message_id);
        return !cutoff||(message?.created_at&&new Date(message.created_at)>new Date(cutoff));
      }).sort((a,b)=>new Date(b.pinned_at)-new Date(a.pinned_at));
      const latest=pins[0];
      if(!latest){box.classList.add('hidden');return}
      const message=findMessage(latest.message_id);
      box.classList.remove('hidden');
      $('pinnedText').textContent=messagePreview(message);
      const role=(state.active?.members||[]).find(member=>member.user_id===state.user?.id)?.role;
      $('pinnedUnpin').classList.toggle('hidden',latest.pinned_by!==state.user?.id&&!['owner','admin'].includes(role)&&!state.isTeamAdmin);
      $('pinnedJump').onclick=()=>jumpToMessage(latest.message_id);
      $('pinnedUnpin').onclick=()=>toggleMessagePin(message||{id:latest.message_id,conversation_id:state.active?.id});
    }

    function renderMessageMark(row,message){
      row.querySelector('.message-pinned-mark')?.remove();
      if(!pinStore.has(message.id)||message.deleted_at||state.hiddenMessageIds?.has(message.id))return;
      const mark=document.createElement('div');
      mark.className='message-pinned-mark';
      mark.textContent='📌 رسالة مثبتة';
      row.querySelector('.bubble')?.prepend(mark);
    }

    return Object.freeze({renderBanner,renderMessageMark});
  }

  root.BizmindMessagePinPresentation=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
,'messagePreview','jumpToMessage','toggleMessagePin'];
    for(const key of required){
      if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Message pin presentation requires '+key);
    }
    const {state,document,$,messagePreview,jumpToMessage,toggleMessagePin}=deps;
    const replyParentCache=deps.replyParentCache;

    function findMessage(messageId){
      if(state.messageHardDeletedIds?.get(state.active?.id)?.has(messageId))return null;
      return state.messages.find(message=>message.id===messageId)||replyParentCache?.get?.(messageId)||state.replyMessages?.get?.(messageId);
    }

    function renderBanner(){
      const box=$('pinnedBanner');
      if(!box)return;
      const cutoff=state.activeChatPreference?.cleared_before;
      const pins=[...state.pinnedMessages.values()].filter(pin=>{
        if(state.hiddenMessageIds?.has(pin.message_id))return false;
        const message=findMessage(pin.message_id);
        return !cutoff||(message?.created_at&&new Date(message.created_at)>new Date(cutoff));
      }).sort((a,b)=>new Date(b.pinned_at)-new Date(a.pinned_at));
      const latest=pins[0];
      if(!latest){box.classList.add('hidden');return}
      const message=findMessage(latest.message_id);
      box.classList.remove('hidden');
      $('pinnedText').textContent=messagePreview(message);
      const role=(state.active?.members||[]).find(member=>member.user_id===state.user?.id)?.role;
      $('pinnedUnpin').classList.toggle('hidden',latest.pinned_by!==state.user?.id&&!['owner','admin'].includes(role)&&!state.isTeamAdmin);
      $('pinnedJump').onclick=()=>jumpToMessage(latest.message_id);
      $('pinnedUnpin').onclick=()=>toggleMessagePin(message||{id:latest.message_id,conversation_id:state.active?.id});
    }

    function renderMessageMark(row,message){
      row.querySelector('.message-pinned-mark')?.remove();
      if(!state.pinnedMessages.has(message.id)||message.deleted_at||state.hiddenMessageIds?.has(message.id))return;
      const mark=document.createElement('div');
      mark.className='message-pinned-mark';
      mark.textContent='📌 رسالة مثبتة';
      row.querySelector('.bubble')?.prepend(mark);
    }

    return Object.freeze({renderBanner,renderMessageMark});
  }

  root.BizmindMessagePinPresentation=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
