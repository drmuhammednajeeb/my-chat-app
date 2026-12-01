/* Presentation-only helpers for message status and chronological timeline layout. */
(function(root){
  "use strict";
  function create(dependencies){
    const {state,document}=dependencies||{};
    if(!state||!document||typeof document.createElement!=="function"){
      throw new Error("MessageTimelinePresentation requires state and document");
    }

    function renderMessageStatus(message,bubble){
      if(message.sender_id!==state.user?.id||message.deleted_at)return;
      const others=(state.active?.members||[]).filter(member=>member.user_id!==state.user.id);
      const delivered=others.filter(member=>member.last_delivered_at&&Date.parse(member.last_delivered_at)>=Date.parse(message.created_at)).length;
      const read=others.filter(member=>member.last_read_at&&Date.parse(member.last_read_at)>=Date.parse(message.created_at)).length;
      const status=document.createElement("span");
      status.className="message-status";
      if(others.length===1){
        if(read){status.classList.add("read");status.innerHTML='<span class="ticks">✓✓</span><span>مقروءة</span>'}
        else if(delivered){status.classList.add("delivered");status.innerHTML='<span class="ticks">✓✓</span><span>تم التسليم</span>'}
        else status.innerHTML='<span class="ticks">✓</span><span>تم الإرسال</span>';
      }else if(others.length>1){
        if(read){status.classList.add("read","group-status");status.textContent="قُرئت "+read+"/"+others.length+(delivered>read?" · وصلت "+delivered+"/"+others.length:"")}
        else if(delivered){status.classList.add("delivered","group-status");status.textContent="وصلت "+delivered+"/"+others.length}
        else status.textContent="تم الإرسال";
      }else status.innerHTML='<span class="ticks">✓</span><span>تم الإرسال</span>';
      (bubble.querySelector(".message-content")||bubble).append(status);
    }

    function reconcileMessageTimeline(area){
      if(!area)return;
      const rows=Array.from(area.querySelectorAll(":scope > .message"));
      rows.sort((a,b)=>{
        const at=Date.parse(a.dataset.createdAt||""),bt=Date.parse(b.dataset.createdAt||"");
        const timeDiff=(Number.isFinite(at)?at:0)-(Number.isFinite(bt)?bt:0);
        if(timeDiff)return timeDiff;
        return String(a.dataset.messageId||"").localeCompare(String(b.dataset.messageId||""));
      });
      const existingDividers=new Map();
      Array.from(area.children).filter(node=>node.classList.contains("day-divider")).forEach(node=>{
        const day=node.dataset.day||node.textContent||"";
        if(!existingDividers.has(day))existingDividers.set(day,node);
      });
      const fixed=Array.from(area.children).filter(node=>!node.classList.contains("message")&&!node.classList.contains("day-divider"));
      const desired=[...fixed];let previousDay=null;
      for(const row of rows){
        const day=row.dataset.day||"";
        if(day!==previousDay){
          let divider=existingDividers.get(day);
          if(!divider){divider=document.createElement("div");divider.className="day-divider";divider.dataset.day=day;divider.textContent=day}
          desired.push(divider);previousDay=day;
        }
        desired.push(row);
      }
      const current=Array.from(area.children);
      if(current.length===desired.length&&current.every((node,index)=>node===desired[index]))return;
      area.replaceChildren(...desired);
    }
    return Object.freeze({renderMessageStatus,reconcileMessageTimeline});
  }
  root.BizmindMessageTimelinePresentation=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
