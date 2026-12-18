/* Older-message pagination lifecycle. Dependencies are injected from the compatibility facade. */
(function(root){
 'use strict';
 async function loadOlderMessages(deps){
 const {state,$,repository:injectedRepository,timelineStore,renderIndex,replyParentCache:injectedReplyParentCache,historyIndex:injectedHistoryIndex,supabaseClient,document,loadMessagePins,loadPrivateReplyContexts,messageReactions,renderMessage,compareMessagesChronologically,rollbackCancelledOlderHistory,reconcileMessageTimeline,toast}=deps;
 const conversationId=state.active?.id,area=$('messages');
 if(!conversationId||state.loadingOlderMessages||!state.hasMoreMessages||!state.messages?.length)return false;
 if(!timelineStore||typeof timelineStore.replace!=='function')throw new TypeError('OlderMessageLoader requires timelineStore');
 const activeRenderIndex=renderIndex||{has:id=>!!state.messageIds?.has?.(id),delete:id=>state.messageIds?.delete?.(id)};
 const replyCache=injectedReplyParentCache||(state.replyMessages||(state.replyMessages=new Map()));
 const replaceMessages=rows=>timelineStore.replace(rows,{conversationId});
 const hardDeletedIds=()=>state.messageHardDeletedIds?.get(conversationId)||new Set();
 const filterDeleted=rows=>(rows||[]).filter(message=>message?.conversation_id===conversationId&&!hardDeletedIds().has(message.id));
 const reconcileHardDeletes=()=>{
  for(const id of hardDeletedIds()){
   timelineStore.remove(id,{conversationId});activeRenderIndex?.delete(id);(injectedHistoryIndex||state.loadedHistoryIds)?.delete(id);replyCache.delete(id);
   const node=Array.from(area.querySelectorAll('.message')).find(item=>item.dataset.messageId===id);if(node)node.remove();
  }
 };
 const repository=injectedRepository||root.BizmindChatMessageRepository?.create({supabaseClient:deps.supabaseClient});
 if(!repository)throw new TypeError('OlderMessageLoader requires a chat message repository');
 const oldest=state.messages[0];if(!oldest?.created_at||!oldest?.id)return false;
 const originalMessages=state.messages.slice(),originalHasMore=state.hasMoreMessages;
 const originalMessageIdSet=new Set(originalMessages.map(message=>message.id));
  state.loadingOlderMessages=true;const requestId=state.messageLoadVersion;state.loadingOlderRequestId=requestId;
 const anchor=Array.from(area.querySelectorAll('.message')).find(node=>node.getBoundingClientRect().bottom>area.getBoundingClientRect().top);
 const anchorId=anchor?.dataset.messageId,anchorTop=anchor?.getBoundingClientRect().top??0;
 const oldTop=area.scrollTop;
 const loader=document.createElement('div');loader.className='messages-history-loader';loader.textContent='جارٍ تحميل الرسائل الأقدم…';area.prepend(loader);
 const originalFirstChild=loader.nextSibling;
 let olderIds=new Set(),renderedHistoryIds=new Set(),requestRowsById=new Map();
 const historyIndex=injectedHistoryIndex||(state.loadedHistoryIds||(state.loadedHistoryIds=new Set()));
 const originalLoadedHistoryIds=typeof historyIndex.snapshot==='function'?historyIndex.snapshot():new Set(historyIndex);
 try{
  const {data,error}=await repository.fetchOlderPage({conversationId,cursor:oldest,clearedBefore:state.activeChatPreference?.cleared_before||null,limit:50});
  if(error)throw error;
  if(requestId!==state.messageLoadVersion||state.active?.id!==conversationId)return false;
  let older=filterDeleted((data||[]).slice().reverse());
  if(!older.length){if((data||[]).length<50)state.hasMoreMessages=false;return false}
  olderIds=new Set(older.map(message=>message.id));
  requestRowsById=new Map(older.map(message=>[message.id,message]));
  const replyIds=[...new Set(older.map(m=>m.reply_to).filter(id=>id&&!state.messages.some(x=>x.id===id)))];
  const replyTask=repository.fetchReplyParents({conversationId,messageIds:replyIds});
  const [, , , replyResult]=await Promise.all([
   loadMessagePins(conversationId,requestId),
   loadPrivateReplyContexts(conversationId,older,requestId),
   messageReactions.load(conversationId,older,requestId),
   replyTask
  ]);
  if(requestId!==state.messageLoadVersion||state.active?.id!==conversationId){rollbackCancelledOlderHistory(state,conversationId,olderIds,renderedHistoryIds,area,requestId,originalMessageIdSet,requestRowsById,originalLoadedHistoryIds);return false;}
  reconcileHardDeletes();
  older=filterDeleted(older);
  olderIds=new Set(older.map(message=>message.id));
  requestRowsById=new Map(older.map(message=>[message.id,message]));
  if(!older.length)return false;
  if(replyResult?.error)console.warn('Older reply metadata unavailable:',replyResult.error.message);
  else (replyResult?.data||[]).filter(parent=>parent.conversation_id===conversationId&&!hardDeletedIds().has(parent.id)).forEach(parent=>replyCache.set(parent.id,parent));
  // Mark the page as retained before yielding to asynchronous rendering. A concurrent
  // reconciliation must treat these in-flight rows as loaded history.
  older.forEach(message=>historyIndex.add(message.id));
  reconcileHardDeletes();
  older=filterDeleted(older);
  const merged=new Map([...older,...filterDeleted(state.messages)].map(message=>[message.id,message]));
  replaceMessages(Array.from(merged.values()).sort((a,b)=>compareMessagesChronologically(a,b)));
  state.hasMoreMessages=older.length===50;
  state.isLoadingMessages=true;state.batchRenderingMessages=true;state.batchRenderingConversationId=conversationId;area.style.overflowAnchor='none';
  const beforeRenderNodes=new Set(Array.from(area.childNodes));
  for(const message of older){
   if(requestId!==state.messageLoadVersion||state.active?.id!==conversationId){rollbackCancelledOlderHistory(state,conversationId,olderIds,renderedHistoryIds,area,requestId,originalMessageIdSet,requestRowsById,originalLoadedHistoryIds);return false;}
   reconcileHardDeletes();
   if(hardDeletedIds().has(message.id))continue;
   if(activeRenderIndex.has(message.id))continue;
   if(!originalMessageIdSet.has(message.id))renderedHistoryIds.add(message.id);
   const rendered=await renderMessage(message,conversationId,requestId);
   if(hardDeletedIds().has(message.id)){reconcileHardDeletes();continue}
   if(!rendered&&!activeRenderIndex.has(message.id))throw new Error('Older message rendering did not complete');
  }
  if(requestId!==state.messageLoadVersion||state.active?.id!==conversationId){rollbackCancelledOlderHistory(state,conversationId,olderIds,renderedHistoryIds,area,requestId,originalMessageIdSet,requestRowsById,originalLoadedHistoryIds);return false;}
  reconcileHardDeletes();
  replaceMessages(filterDeleted(state.messages).sort((a,b)=>compareMessagesChronologically(a,b)));
  for(const id of hardDeletedIds())replyCache.delete(id);
  state.batchRenderingMessages=false;state.batchRenderingConversationId=null;reconcileMessageTimeline(area);
  const addedSet=new Set(Array.from(area.querySelectorAll('.message')).filter(node=>olderIds.has(node.dataset.messageId)&&!beforeRenderNodes.has(node)));
  addedSet.forEach(node=>{const previous=node.previousElementSibling;if(previous?.classList.contains('day-divider')&&!beforeRenderNodes.has(previous))addedSet.add(previous)});
  const addedNodes=Array.from(area.childNodes).filter(node=>addedSet.has(node));
  const fragment=document.createDocumentFragment();addedNodes.forEach(node=>fragment.append(node));
  if(fragment.childNodes.length)area.insertBefore(fragment,originalFirstChild);
  loader.remove();
  const restoredAnchor=anchorId?Array.from(area.querySelectorAll('.message')).find(node=>node.dataset.messageId===anchorId):null;
  if(restoredAnchor)area.scrollTop=oldTop+(restoredAnchor.getBoundingClientRect().top-anchorTop);
  else area.scrollTop=oldTop;
  state.isLoadingMessages=false;area.style.overflowAnchor='';
  return true;
 }catch(error){
  console.error('Older message loading failed:',error);
  if(requestId===state.messageLoadVersion&&state.active?.id===conversationId){
   const rollbackApplied=rollbackCancelledOlderHistory(state,conversationId,olderIds,renderedHistoryIds,area,requestId,originalMessageIdSet,requestRowsById,originalLoadedHistoryIds);
   if(rollbackApplied){
    const hardDeletedIds=state.messageHardDeletedIds?.get(conversationId);
    const restored=new Map(originalMessages.filter(message=>!hardDeletedIds?.has(message.id)).map(message=>[message.id,message]));
    for(const message of state.messages||[]){
     if(!originalMessageIdSet.has(message.id))restored.set(message.id,message);
    }
    replaceMessages(Array.from(restored.values()).sort((a,b)=>compareMessagesChronologically(a,b)));
    state.hasMoreMessages=originalHasMore;
    state.batchRenderingMessages=false;state.batchRenderingConversationId=null;
    state.isLoadingMessages=false;area.style.overflowAnchor='';
    reconcileMessageTimeline(area);
    toast('تعذر تحميل الرسائل الأقدم؛ احتفظنا بالمحادثة الحالية دون فقد الرسائل.');
   }
  }
  return false;
 }finally{
  if(state.loadingOlderRequestId===requestId){
   if(state.batchRenderingMessages&&state.batchRenderingConversationId===conversationId){state.batchRenderingMessages=false;state.batchRenderingConversationId=null;if(state.active?.id===conversationId&&Number(state.messageTimelineCommitVersion)<=requestId&&(!state.messageTimelineRenderOwner||state.messageTimelineRenderOwner===requestId))reconcileMessageTimeline(area)}
   state.loadingOlderMessages=false;state.loadingOlderRequestId=null;
   if(requestId===state.messageLoadVersion&&state.active?.id===conversationId)state.isLoadingMessages=false;
   area.style.overflowAnchor='';
  }
  loader.remove();
 }
}
 root.BizmindOlderHistory=Object.freeze({loadOlderMessages});
})(typeof window!=='undefined'?window:globalThis);
