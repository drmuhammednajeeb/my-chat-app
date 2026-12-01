/* Presentation-only message options menu. Authorization and action ownership remain in the caller. */
(function(root){
  "use strict";
  function create(dependencies){
    const documentRef=dependencies && dependencies.document;
    const windowRef=dependencies && dependencies.window;
    if(!documentRef||typeof documentRef.createElement!=="function"||!windowRef){
      throw new Error("MessageOptionsPresentation requires document and window");
    }
    function createMenu(options){
      const config=options||{};
      const items=Array.isArray(config.items)?config.items:[];
      const onBeforeOpen=config.onBeforeOpen;
      const triggerLabel=config.triggerLabel||"خيارات الرسالة";
      const container=documentRef.createElement("div");
      container.className="message-menu-wrap";
      const trigger=documentRef.createElement("button");
      trigger.type="button";
      trigger.className="message-menu-trigger";
      const triggerIcon=documentRef.createElement("i");
      triggerIcon.className="ph ph-caret-down";
      trigger.append(triggerIcon);
      trigger.setAttribute("aria-label",triggerLabel);
      trigger.setAttribute("aria-haspopup","true");
      trigger.setAttribute("aria-expanded","false");
      const menu=documentRef.createElement("div");
      menu.className="message-options-menu hidden";
      menu.setAttribute("role","menu");
      const close=function(){
        menu.classList.add("hidden");
        trigger.setAttribute("aria-expanded","false");
        if(menu.parentElement===documentRef.body)container.append(menu);
        menu.style.position="";
        menu.style.left="";
        menu.style.top="";
        menu.style.maxHeight="";
        menu.style.zIndex="";
        menu.style.overflowY="";
        menu._closeMenu=null;
      };
      menu._closeMenu=close;
      const optionRecords=[];
      for(const item of items){
        if(!item||typeof item.onSelect!=="function")continue;
        const option=documentRef.createElement("button");
        option.type="button";
        option.className="message-menu-option";
        option.setAttribute("role","menuitem");
        const icon=documentRef.createElement("i");
        icon.className="ph "+String(item.icon||"");
        const label=documentRef.createElement("span");
        label.textContent=String(item.label||"");
        option.append(icon,label);
        option.disabled=!!item.disabled;
        if(item.title)option.title=String(item.title);
        option.addEventListener("click",function(event){
          event.stopPropagation();
          const disabled=option.disabled;
          close();
          if(!disabled)item.onSelect();
        });
        menu.append(option);
        optionRecords.push({item:item,option:option,label:label});
      }
      function refreshOptions(){
        optionRecords.forEach(function(record){
          if(typeof record.item.getState!=="function")return;
          const next=record.item.getState()||{};
          if(Object.prototype.hasOwnProperty.call(next,"disabled"))record.option.disabled=!!next.disabled;
          if(Object.prototype.hasOwnProperty.call(next,"label"))record.label.textContent=String(next.label);
          if(Object.prototype.hasOwnProperty.call(next,"title"))record.option.title=String(next.title||"");
        });
      }
      trigger.addEventListener("click",function(event){
        event.stopPropagation();
        const opening=menu.classList.contains("hidden");
        if(!opening){close();return}
        if(typeof onBeforeOpen==="function")onBeforeOpen({menu:menu,trigger:trigger});
        menu._closeMenu=close;
        refreshOptions();
        menu.classList.remove("hidden");
        documentRef.body.append(menu);
        menu.style.position="fixed";
        menu.style.zIndex="1200";
        menu.style.maxHeight="min(70dvh,520px)";
        menu.style.overflowY="auto";
        const anchor=trigger.getBoundingClientRect();
        const box=menu.getBoundingClientRect();
        const pad=8;
        const width=windowRef.innerWidth||documentRef.documentElement.clientWidth||360;
        const height=windowRef.innerHeight||documentRef.documentElement.clientHeight||640;
        const direction=typeof windowRef.getComputedStyle==="function"
          ?windowRef.getComputedStyle(documentRef.documentElement).direction
          :(documentRef.documentElement.dir||"rtl");
        let left=direction==="rtl"?anchor.right-box.width:anchor.left;
        left=Math.max(pad,Math.min(left,width-box.width-pad));
        let top=anchor.bottom+4;
        if(top+box.height>height-pad)top=anchor.top-box.height-4;
        top=Math.max(pad,Math.min(top,height-box.height-pad));
        menu.style.left=Math.round(left)+"px";
        menu.style.top=Math.round(top)+"px";
        trigger.setAttribute("aria-expanded","true");
      });
      menu.addEventListener("click",function(event){event.stopPropagation();});
      container.append(trigger,menu);
      return Object.freeze({container:container,trigger:trigger,menu:menu,close:close});
    }
    return Object.freeze({create:createMenu});
  }
  root.BizmindMessageOptionsPresentation=Object.freeze({create:create});
})(typeof window!=="undefined"?window:globalThis);
