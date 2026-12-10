/* Per-user, per-conversation local draft persistence. Text only; no attachments or message metadata. */
(function(root){
  "use strict";

  const VERSION=1;
  const DEFAULT_PREFIX="bizmindmakers-chat-drafts:v1:";
  const DEFAULT_MAX_LENGTH=50000;

  function create(options){
    const storage=options?.storage||safeLocalStorage();
    const prefix=String(options?.storagePrefix||DEFAULT_PREFIX);
    const maxLength=Math.max(1,Number(options?.maxLength)||DEFAULT_MAX_LENGTH);
    let activeUserId=null;
    let activeConversationId=null;
    let drafts=new Map();

    function safeLocalStorage(){
      try{return root.localStorage||null}catch(_error){return null}
    }
    function normalizeId(value){return value==null?"":String(value).trim()}
    function keyFor(userId){return prefix+encodeURIComponent(normalizeId(userId))}
    function readUser(userId){
      if(!storage||!userId)return new Map();
      try{
        const raw=storage.getItem(keyFor(userId));
        if(!raw)return new Map();
        const parsed=JSON.parse(raw);
        if(!parsed||parsed.version!==VERSION||!parsed.drafts||typeof parsed.drafts!=="object"||Array.isArray(parsed.drafts))return new Map();
        return new Map(Object.entries(parsed.drafts).filter(([id,value])=>
          !!id&&typeof value==="string"&&value.length>0&&value.length<=maxLength
        ));
      }catch(_error){return new Map()}
    }
    function persist(){
      if(!storage||!activeUserId)return false;
      try{
        const payload={version:VERSION,drafts:Object.fromEntries(drafts)};
        storage.setItem(keyFor(activeUserId),JSON.stringify(payload));
        return true;
      }catch(_error){return false}
    }
    function ensureUser(userId){
      const normalized=normalizeId(userId);
      if(!normalized)return false;
      if(activeUserId===normalized)return true;
      activeUserId=normalized;
      activeConversationId=null;
      drafts=readUser(normalized);
      return true;
    }
    function writeDraft(conversationId,value){
      const id=normalizeId(conversationId);
      if(!id)return false;
      const text=String(value??"").slice(0,maxLength);
      if(text.length)drafts.set(id,text);
      else drafts.delete(id);
      persist();
      return true;
    }
    function captureActive(value,enabled=true){
      if(!activeUserId||!activeConversationId||enabled===false)return false;
      return writeDraft(activeConversationId,value);
    }
    function activate(args){
      const userId=normalizeId(args?.userId);
      const conversationId=normalizeId(args?.conversationId);
      if(!userId||!conversationId)return "";
      const shouldCapture=typeof args?.shouldCapture==="function"?args.shouldCapture():args?.shouldCapture!==false;
      if(activeUserId&&activeConversationId&&shouldCapture)writeDraft(activeConversationId,args?.currentValue??"");
      if(!ensureUser(userId))return "";
      activeConversationId=conversationId;
      return drafts.get(conversationId)||"";
    }
    function saveCurrent(value,args){
      const userId=normalizeId(args?.userId),conversationId=normalizeId(args?.conversationId);
      if(!userId||!conversationId||args?.enabled===false)return false;
      if(!ensureUser(userId)||activeConversationId!==conversationId)return false;
      return writeDraft(conversationId,value);
    }
    function deactivate(args){
      const shouldCapture=typeof args?.shouldCapture==="function"?args.shouldCapture():args?.shouldCapture!==false;
      if(activeConversationId&&shouldCapture)writeDraft(activeConversationId,args?.currentValue??"");
      else persist();
      activeConversationId=null;
      return true;
    }
    function clearConversation(args){
      const userId=normalizeId(args?.userId),conversationId=normalizeId(args?.conversationId);
      if(!userId||!conversationId||typeof args?.expectedText!=="string")return false;
      if(!ensureUser(userId))return false;
      if(drafts.get(conversationId)!==args.expectedText)return false;
      drafts.delete(conversationId);
      persist();
      return true;
    }
    function flush(args){
      const shouldCapture=typeof args?.shouldCapture==="function"?args.shouldCapture():args?.shouldCapture!==false;
      if(activeConversationId&&shouldCapture)writeDraft(activeConversationId,args?.currentValue??"");
      return persist();
    }
    function resetUser(args){
      flush(args);
      activeUserId=null;
      activeConversationId=null;
      drafts=new Map();
      return true;
    }
    function getDraft(userId,conversationId){
      if(!ensureUser(userId))return "";
      return drafts.get(normalizeId(conversationId))||"";
    }
    function snapshot(){
      return Object.freeze({userId:activeUserId,conversationId:activeConversationId,drafts:new Map(drafts)});
    }

    return Object.freeze({activate,saveCurrent,deactivate,flush,clearConversation,resetUser,getDraft,snapshot});
  }

  root.BizmindConversationDrafts=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
