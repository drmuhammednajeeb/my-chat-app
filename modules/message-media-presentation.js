/* Presentation-only DOM rendering for signed image/video/file attachments. Audio stays with its player owner. */
(function(root){
  "use strict";
  function create(dependencies){
    const {document}=dependencies||{};
    if(!document||typeof document.createElement!=="function"){
      throw new Error("MessageMediaPresentation requires document");
    }
    function renderMedia(bubble,{attachmentType,signedUrl,onOpenImage}={}){
      if(!bubble||!attachmentType||!signedUrl||attachmentType.startsWith("audio/"))return null;
      if(attachmentType.startsWith("image/")){
        const img=document.createElement("img");img.src=signedUrl;img.alt="مرفق";img.loading="lazy";
        if(typeof onOpenImage==="function")img.onclick=()=>onOpenImage(img.src);
        bubble.append(img);return img;
      }
      if(attachmentType.startsWith("video/")){
        const video=document.createElement("video");video.className="message-video";video.controls=true;
        video.preload="metadata";video.playsInline=true;video.src=signedUrl;
        video.setAttribute("aria-label","مرفق فيديو");bubble.append(video);return video;
      }
      const link=document.createElement("a");link.href=signedUrl;link.target="_blank";link.rel="noopener noreferrer";
      link.textContent="فتح المرفق";link.style.color="var(--accent)";bubble.append(link);return link;
    }
    return Object.freeze({renderMedia});
  }
  root.BizmindMessageMediaPresentation=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
