/* Pure message text/sticker content presentation; attachments and metadata remain in the renderer. */
(function(root){
  "use strict";
  function create(dependencies){
    const {document,decodeSticker}=dependencies||{};
    if(!document||typeof document.createElement!=="function"||typeof decodeSticker!=="function"){
      throw new Error("MessageContentPresentation requires document and decodeSticker");
    }
    function renderContent(bubble,message){
      if(!bubble||!message?.content)return null;
      const sticker=decodeSticker(message.content);
      if(sticker){
        const visual=document.createElement("div");
        visual.className="message-sticker";visual.textContent=sticker;
        visual.setAttribute("role","img");visual.setAttribute("aria-label","ملصق");
        bubble.append(visual);return visual;
      }
      const text=document.createElement("div");text.className="message-content";
      text.textContent=message.content;bubble.append(text);return text;
    }
    return Object.freeze({renderContent});
  }
  root.BizmindMessageContentPresentation=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
