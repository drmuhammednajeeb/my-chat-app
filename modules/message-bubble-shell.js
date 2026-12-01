/* Minimal message DOM shell presentation extracted from the renderer. */
(function(root){
  "use strict";
  function create(dependencies){
    const {state,document}=dependencies||{};
    if(!state||!document||typeof document.createElement!=="function"){
      throw new Error("MessageBubbleShell requires state and document");
    }
    function createMessageShell({message,activeConversation,sender,day}){
      const row=document.createElement("article");
      row.className="message"+(message.sender_id===state.user?.id?" mine":"");
      row.dataset.day=day;row.dataset.messageId=message.id;row.dataset.createdAt=message.created_at;
      const bubble=document.createElement("div");bubble.className="bubble"+(message.deleted_at?" deleted":"");
      if(message.sender_id!==state.user?.id&&(activeConversation?.type==="group"||activeConversation?.type==="channel")){
        const label=document.createElement("div");label.className="sender";label.textContent=sender;row.append(label);
      }
      return Object.freeze({row,bubble});
    }
    return Object.freeze({createMessageShell});
  }
  root.BizmindMessageBubbleShell=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
