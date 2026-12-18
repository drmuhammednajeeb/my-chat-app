/* Presentation-only delivery and read receipt indicators for message bubbles. */
(function(root){
  "use strict";
  function latestReceiptTimestamp(current,incoming){
    const currentTime=Date.parse(current||''),incomingTime=Date.parse(incoming||'');
    if(!Number.isFinite(incomingTime))return Number.isFinite(currentTime)?current:null;
    return !Number.isFinite(currentTime)||incomingTime>=currentTime?incoming:current;
  }
  function mergeConversationMemberReceipts(current,incoming){
    return {
      ...(current||{}),...(incoming||{}),
      last_delivered_at:latestReceiptTimestamp(current?.last_delivered_at,incoming?.last_delivered_at),
      last_read_at:latestReceiptTimestamp(current?.last_read_at,incoming?.last_read_at)
    };
  }
  function create(dependencies){
    const documentRef=dependencies&&dependencies.document;
    if(!documentRef||typeof documentRef.createElement!=="function"){
      throw new Error("MessageStatusPresentation requires document");
    }
    function render(options){
      const input=options||{};
      const message=input.message,bubble=input.bubble,currentUserId=input.currentUserId;
      const members=Array.isArray(input.members)?input.members:[];
      if(!bubble||typeof bubble.append!=="function")return null;
      const existing=typeof bubble.querySelector==="function"?bubble.querySelector(".message-status"):null;
      if(existing&&typeof existing.remove==="function")existing.remove();
      if(!message||!currentUserId||message.sender_id!==currentUserId||message.deleted_at)return null;

      const others=members.filter(member=>member&&member.user_id!==currentUserId);
      const createdAt=Date.parse(message.created_at||"");
      const delivered=others.filter(member=>member.last_delivered_at&&Date.parse(member.last_delivered_at)>=createdAt).length;
      const read=others.filter(member=>member.last_read_at&&Date.parse(member.last_read_at)>=createdAt).length;
      const status=documentRef.createElement("span");
      status.className="message-status";

      function setSingleState(kind,label,ticks){
        if(kind)status.classList.add(kind);
        if(ticks){
          const tickNode=documentRef.createElement("span");
          tickNode.className="ticks";
          tickNode.textContent=ticks;
          const labelNode=documentRef.createElement("span");
          labelNode.textContent=label;
          status.append(tickNode,labelNode);
        }else status.textContent=label;
      }

      if(others.length===1){
        if(read)setSingleState("read","مقروءة","✓✓");
        else if(delivered)setSingleState("delivered","تم التسليم","✓✓");
        else setSingleState("","تم الإرسال","✓");
      }else if(others.length>1){
        if(read){
          status.classList.add("read","group-status");
          status.textContent="قُرئت "+read+"/"+others.length+(delivered>read?" · وصلت "+delivered+"/"+others.length:"");
        }else if(delivered){
          status.classList.add("delivered","group-status");
          status.textContent="وصلت "+delivered+"/"+others.length;
        }else status.textContent="تم الإرسال";
      }else setSingleState("","تم الإرسال","✓");

      (typeof bubble.querySelector==="function"&&bubble.querySelector(".message-content")||bubble).append(status);
      return status;
    }
    return Object.freeze({render:render});
  }
  root.BizmindMessageStatusPresentation=Object.freeze({create:create,mergeConversationMemberReceipts:mergeConversationMemberReceipts});
})(typeof window!=="undefined"?window:globalThis);
