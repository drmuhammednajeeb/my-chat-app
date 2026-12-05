/* Account-scoped conversation organization and preference controller. */
(function(root){
 'use strict';
 function create(deps){
  const required=['state','supabaseClient','toast','renderConversations','applyDirectChatTheme','updateConversationMenu','onActiveArchived','isSelfConversation'];
  for(const key of required){if(!deps||deps[key]===undefined||deps[key]===null)throw new Error('Conversation organization controller requires '+key)}
  const {state,supabaseClient,toast,renderConversations,applyDirectChatTheme,updateConversationMenu,onActiveArchived,isSelfConversation}=deps;
  async function loadDirectChatPreferences(requestId=null,expectedUserId=state.user?.id){
   const userId=expectedUserId,isCurrent=()=>requestId===null||(state.conversationsLoadVersion===requestId&&state.user?.id===userId);
   if(!userId||!isCurrent())return;
   const ids=state.conversations.map(c=>c.id);
   if(!ids.length){if(isCurrent())state.chatPrefs=new Map();return}
   const {data,error}=await supabaseClient.from('user_chat_preferences').select('conversation_id,theme,cleared_before,is_shortcut,is_archived').eq('user_id',userId).in('conversation_id',ids);
   if(!isCurrent())return;
   if(error){console.warn('Chat preferences unavailable:',error.message);return}
   state.chatPrefs=new Map((data||[]).map(p=>[p.conversation_id,p]));
  }
  async function saveDirectChatPreference(patch){
   const c=state.active;if(!c||!state.user)return false;
   const current=state.chatPrefs.get(c.id)||{theme:'dark',cleared_before:null,is_shortcut:false,is_archived:false};
   const next={...current,...patch,user_id:state.user.id,conversation_id:c.id,updated_at:new Date().toISOString()};
   const {data,error}=await supabaseClient.from('user_chat_preferences').upsert(next,{onConflict:'user_id,conversation_id'}).select('conversation_id,theme,cleared_before,is_shortcut,is_archived,is_favorite').single();
   if(error){console.error('Saving chat preference failed:',error);toast('تعذر حفظ إعداد المحادثة');return false}
   state.chatPrefs.set(c.id,data);state.activeChatPreference=data;return true;
  }
  async function archiveConversation(conversation,archive=true){
   if(!conversation||!state.user)return false;
   if(isSelfConversation(conversation)){toast('مساحة مراسلة نفسك ثابتة ولا يمكن أرشفتها');return false}
   const current=state.chatPrefs.get(conversation.id)||{theme:'dark',cleared_before:null,is_shortcut:false,is_archived:false};
   const payload={...current,is_archived:!!archive,user_id:state.user.id,conversation_id:conversation.id,updated_at:new Date().toISOString()};
   const {data,error}=await supabaseClient.from('user_chat_preferences').upsert(payload,{onConflict:'user_id,conversation_id'}).select('conversation_id,theme,cleared_before,is_shortcut,is_archived').single();
   if(error){console.error('Archive update failed:',error);toast('تعذرت أرشفة المحادثة');return false}
   state.chatPrefs.set(conversation.id,data);
   if(state.active?.id===conversation.id){state.activeChatPreference=data;if(archive)onActiveArchived(conversation)}
   renderConversations();toast(archive?'تمت أرشفة المحادثة في حسابك فقط':'تمت استعادة المحادثة إلى القائمة');return true;
  }
  async function toggleDirectChatShortcut(){
   const conversation=state.active,userId=state.user?.id;if(!conversation||!userId)return false;
   const pinned=!!(state.pinnedConversationIds?.has(conversation.id)||state.chatPrefs.get(conversation.id)?.is_shortcut);
   try{
    if(pinned){
     if(state.pinnedConversationIds?.has(conversation.id)){
      const {error}=await supabaseClient.from('user_conversation_pins').delete().eq('user_id',userId).eq('conversation_id',conversation.id);
      if(error)throw error;state.pinnedConversationIds.delete(conversation.id);
     }
     if(conversation.type==='direct'&&state.chatPrefs.get(conversation.id)?.is_shortcut){
      if(!await saveDirectChatPreference({is_shortcut:false}))throw new Error('تعذر تحديث الاختصار القديم');
     }
    }else{
     const {error}=await supabaseClient.from('user_conversation_pins').insert({user_id:userId,conversation_id:conversation.id});
     if(error)throw error;state.pinnedConversationIds.add(conversation.id);
    }
    applyDirectChatTheme();renderConversations();toast(pinned?'تم إلغاء تثبيت المحادثة':'تم تثبيت المحادثة في أعلى القائمة');return true;
   }catch(error){console.error('Conversation pin update failed:',error);toast('تعذر تثبيت المحادثة. تحقق من تحديث قاعدة البيانات ثم حاول مجدداً');return false}
  }
  async function loadAllUserConversationSettings(){
   if(!state.user)return;
   const userId=state.user.id,ids=state.conversations.map(c=>c.id);if(!ids.length)return;
   const {data,error}=await supabaseClient.from('user_conversation_settings').select('conversation_id,is_muted,notification_tone,is_favorite').eq('user_id',userId).in('conversation_id',ids);
   if(state.user?.id!==userId)return;
   if(error){console.warn('Conversation notification preferences unavailable:',error.message);return}
   (data||[]).forEach(x=>state.userConversationSettings.set(x.conversation_id,x));
  }
  async function loadUserConversationSettings(conversationId,openToken=state.conversationOpenVersion,expectedUserId=state.user?.id){
   const userId=expectedUserId,isCurrent=()=>!!userId&&state.conversationOpenVersion===openToken&&state.active?.id===conversationId&&state.user?.id===userId;
   if(!userId||!conversationId||!isCurrent())return;
   const {data,error}=await supabaseClient.from('user_conversation_settings').select('is_muted,notification_tone,is_favorite').eq('user_id',userId).eq('conversation_id',conversationId).maybeSingle();
   if(!isCurrent())return;
   if(error){console.warn('Conversation notification settings unavailable:',error.message);return}
   state.userConversationSettings.set(conversationId,data||{is_muted:false,notification_tone:'default',is_favorite:false});
   if(isCurrent())updateConversationMenu();
  }
  async function saveUserConversationSettings(patch){
   const c=state.active;if(!c||!state.user)return false;
   const current=state.userConversationSettings.get(c.id)||{is_muted:false,notification_tone:'default',is_favorite:false};
   const next={...current,...patch,user_id:state.user.id,conversation_id:c.id,updated_at:new Date().toISOString()};
   const {data,error}=await supabaseClient.from('user_conversation_settings').upsert(next,{onConflict:'user_id,conversation_id'}).select('is_muted,notification_tone,is_favorite').single();
   if(error){console.error(error);toast('تعذر حفظ إعداد الإشعارات');return false}
   state.userConversationSettings.set(c.id,data);updateConversationMenu();return true;
  }
  async function toggleFavoriteConversation(){
   const current=!!state.userConversationSettings.get(state.active?.id)?.is_favorite;
   if(await saveUserConversationSettings({is_favorite:!current})){updateConversationMenu();renderConversations();toast(current?'أزيلت من المفضلة':'أضيفت إلى المفضلة');return true}
   return false;
  }
  return Object.freeze({loadDirectChatPreferences,saveDirectChatPreference,archiveConversation,toggleDirectChatShortcut,loadAllUserConversationSettings,loadUserConversationSettings,saveUserConversationSettings,toggleFavoriteConversation});
 }
 root.BizmindConversationOrganization=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
