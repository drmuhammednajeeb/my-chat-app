/* Isolated presentation adapter for the active conversation composer context. */
(function(root){
  "use strict";

  function create(dependencies){
    const {state,$,messagePreview}=dependencies||{};
    if(!state||typeof $!=="function"||typeof messagePreview!=="function"){
      throw new Error("ConversationComposerView requires state, $, and messagePreview");
    }

    function renderContext(){
      const privateReply=state.privateReplyPending;
      const target=state.editTarget||state.replyTarget||privateReply;
      const box=$("composerContext");
      if(!box)return;
      const label=$("composerContextLabel");
      const text=$("composerContextText");
      const attach=$("attachBtn");
      const send=$("sendBtn");

      if(!target){
        box.classList.add("hidden");
        if(text)text.textContent="";
        if(attach)attach.disabled=false;
        if(send){
          send.title="إرسال";
          send.innerHTML='<i class="ph ph-paper-plane-tilt"></i>';
        }
        return;
      }

      box.classList.remove("hidden");
      if(label)label.textContent=state.editTarget?"تعديل الرسالة":privateReply?"رد خاص من المجموعة":"الرد على الرسالة";
      if(text)text.textContent=privateReply?privateReply.quotedContent:messagePreview(target);
      if(send){
        send.title=state.editTarget?"حفظ التعديل":"إرسال الرد";
        send.innerHTML=state.editTarget?'<i class="ph ph-check"></i>':'<i class="ph ph-paper-plane-tilt"></i>';
      }
    }


    function setReply(message){
      if(!message||message.deleted_at)return false;
      state.editTarget=null;
      state.privateReplyPending=null;
      state.replyTarget=message;
      renderContext();
      return true;
    }
    function setEdit(message){
      if(!message)return false;
      state.replyTarget=null;
      state.privateReplyPending=null;
      state.editTarget=message;
      renderContext();
      return true;
    }
    function clear(){
      state.replyTarget=null;
      state.editTarget=null;
      state.privateReplyPending=null;
      renderContext();
      return true;
    }
    return Object.freeze({renderContext,setReply,setEdit,clear});
  }

  root.BizmindConversationComposerView=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
