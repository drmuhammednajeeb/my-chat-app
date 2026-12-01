/* Presentation-only pointer gestures for message bubbles. Reply behavior stays in the application layer. */
(function(root){
  "use strict";
  function create(dependencies){
    const windowRef=dependencies&&dependencies.window;
    if(!windowRef||typeof windowRef.setTimeout!=="function"||typeof windowRef.clearTimeout!=="function"||typeof windowRef.getComputedStyle!=="function"){
      throw new Error("MessageGesturePresentation requires window timers and computed styles");
    }
    function attach(options){
      const config=options||{};
      const row=config.row,message=config.message,onReply=config.onReply;
      const bubble=row&&typeof row.querySelector==="function"?row.querySelector(".bubble"):null;
      if(!bubble||!message||message.deleted_at||typeof onReply!=="function")return ()=>{};
      let start=null,holdTimer=null,longPressFired=false;
      const clearHold=()=>{if(holdTimer!==null){windowRef.clearTimeout(holdTimer);holdTimer=null}};
      const onPointerDown=event=>{
        if(event.target&&typeof event.target.closest==="function"&&event.target.closest("button,a,.reply-quote,.message-menu-wrap"))return;
        clearHold();longPressFired=false;
        start={x:event.clientX,y:event.clientY,id:event.pointerId};
        holdTimer=windowRef.setTimeout(()=>{
          if(!start)return;
          longPressFired=true;start=null;bubble.style.transform="";
          const trigger=row.querySelector(".message-menu-trigger");
          if(trigger&&typeof trigger.click==="function")trigger.click();
        },520);
      };
      const onPointerMove=event=>{
        if(!start||start.id!==event.pointerId)return;
        const dx=event.clientX-start.x,dy=event.clientY-start.y;
        if(Math.abs(dx)>12||Math.abs(dy)>12)clearHold();
        if(Math.abs(dx)>Math.abs(dy)&&Math.abs(dx)<110){
          bubble.style.transform="translateX("+Math.max(-78,Math.min(78,dx*.42))+"px)";
        }
      };
      const onPointerUp=event=>{
        clearHold();
        if(longPressFired){longPressFired=false;start=null;bubble.style.transform="";return}
        if(!start)return;
        const dx=event.clientX-start.x,dy=event.clientY-start.y;
        start=null;bubble.style.transform="";
        const rtl=windowRef.getComputedStyle(windowRef.document.documentElement).direction==="rtl";
        if(Math.abs(dx)>=58&&Math.abs(dx)>Math.abs(dy)*1.25&&(rtl?dx>0:dx<0))onReply(message);
      };
      const onPointerCancel=()=>{clearHold();start=null;bubble.style.transform="";longPressFired=false};
      bubble.addEventListener("pointerdown",onPointerDown);
      bubble.addEventListener("pointermove",onPointerMove);
      bubble.addEventListener("pointerup",onPointerUp);
      bubble.addEventListener("pointercancel",onPointerCancel);
      return function dispose(){
        clearHold();start=null;longPressFired=false;bubble.style.transform="";
        bubble.removeEventListener("pointerdown",onPointerDown);
        bubble.removeEventListener("pointermove",onPointerMove);
        bubble.removeEventListener("pointerup",onPointerUp);
        bubble.removeEventListener("pointercancel",onPointerCancel);
      };
    }
    return Object.freeze({attach:attach});
  }
  root.BizmindMessageGesturePresentation=Object.freeze({create:create});
})(typeof window!=="undefined"?window:globalThis);
