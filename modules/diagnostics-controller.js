/* Diagnostics UI/controller. Keeps existing state and output contracts; no message content is captured. */
(function(global){
 'use strict';
 function classifyKey(key){
  if(key==='Enter')return 'enter';
  if(key==='Escape')return 'escape';
  if(['Shift','Control','Alt','Meta'].includes(key))return 'modifier';
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab','Backspace','Delete'].includes(key))return 'navigation';
  return 'character-or-other';
 }
 function createState(){
  return {events:[],lastFetchAt:null,lastFetchCount:null,lastFetchError:null,lastRenderError:null,lastRenderAt:null,lastPollAt:null,lastRealtimeAt:null,lastRealtimeEvent:null,lastRealtimeReceivedConversationId:null,lastRealtimeConversationId:null,lastComposerChange:null,composerInteractions:[],lastHitTest:null};
 }
 function create({state,diagnosticsState,document,window,$,performanceSummary,renderIndex,diagnosticsService}){
  if(!diagnosticsState)throw new TypeError('DiagnosticsController requires diagnosticsState');
  let initialized=false,observer=null,disposed=false,unsubscribeDiagnostics=null;
  const listeners=[];
  function listen(target,type,handler,options){target?.addEventListener(type,handler,options);listeners.push(()=>target?.removeEventListener(type,handler,options))}
  function updateDiagnostics(){
   const panel=$('diagnosticsPanel');if(!panel||panel.hidden||disposed)return;
   const input=$('messageInput'),wrap=document.querySelector('.composer-wrap'),rect=input?.getBoundingClientRect();let hit=null;
   if(rect&&rect.width&&rect.height){const el=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);hit=el?{tag:el.tagName,id:el.id||'',className:typeof el.className==='string'?el.className:'',isComposer:!!wrap?.contains(el)}:null}
   diagnosticsState.lastHitTest={inputRect:rect?{x:Math.round(rect.x),y:Math.round(rect.y),width:Math.round(rect.width),height:Math.round(rect.height)}:null,hit,computed:input?{display:window.getComputedStyle(input).display,visibility:window.getComputedStyle(input).visibility,pointerEvents:window.getComputedStyle(input).pointerEvents,zIndex:window.getComputedStyle(input).zIndex}:null};
   const active=state.active?.id||'none';
   const out={activeConversation:active==='none'?'none':active.slice(0,8)+'…',userSession:!!state.user,loadedMessages:state.messages?.length||0,renderedMessageNodes:$('messages')?.querySelectorAll('.message').length||0,messageIds:renderIndex?.size||0,composer:{disabled:!!input?.disabled,readOnly:!!input?.readOnly,valueLength:input?.value?.length||0,focused:document.activeElement===input},composerHitTest:diagnosticsState.lastHitTest,composerInteractions:diagnosticsState.composerInteractions,realtime:{status:state.realtimeStatus,lastEvent:diagnosticsState.lastRealtimeEvent,at:diagnosticsState.lastRealtimeAt},polling:{active:!!state.messagePollTimer,busy:state.messagePollBusy,generation:state.messagePollGeneration,lastAt:diagnosticsState.lastPollAt},fetch:{at:diagnosticsState.lastFetchAt,count:diagnosticsState.lastFetchCount,error:diagnosticsState.lastFetchError},render:{at:diagnosticsState.lastRenderAt,error:diagnosticsState.lastRenderError},lastComposerChange:diagnosticsState.lastComposerChange,performance:performanceSummary(),events:diagnosticsState.events,errors:diagnosticsService?.getSnapshot?.(30)||[]};
   const output=$('diagnosticsOutput');if(output)output.textContent=JSON.stringify(out,null,2);
  }
  function log(event,details={}){if(disposed)return;const d=diagnosticsState;d.events.push({at:new Date().toLocaleTimeString('en-GB'),event,details});if(d.events.length>18)d.events.shift();updateDiagnostics()}
  function recordComposerInteraction(event){if($('diagnosticsPanel')?.hidden||disposed)return;const wrap=document.querySelector('.composer-wrap'),target=event.target;if(!wrap?.contains(target))return;const item={event:event.type,target:target?.id||target?.tagName||'unknown',at:new Date().toLocaleTimeString('en-GB'),activeElement:document.activeElement?.id||document.activeElement?.tagName||'unknown',keyCategory:event.type==='keydown'?classifyKey(event.key):undefined};diagnosticsState.composerInteractions.push(item);if(diagnosticsState.composerInteractions.length>20)diagnosticsState.composerInteractions.shift();updateDiagnostics()}
  function recordRenderSuccess(at){diagnosticsState.lastRenderAt=at}
  function recordRenderFailure(error){diagnosticsState.lastRenderError=String(error?.message||error||'unknown');diagnosticsService?.capture?.(error,{category:'ui',operation:'message-render',sourceFunction:'renderMessage'});return diagnosticsState.lastRenderError}
  function recordPoll(at){diagnosticsState.lastPollAt=at}
  function recordRealtimeReceived(conversationId){diagnosticsState.lastRealtimeReceivedConversationId=conversationId||null}
  function recordRealtimeApplied(at,conversationId,event='INSERT'){diagnosticsState.lastRealtimeAt=at;diagnosticsState.lastRealtimeEvent=event;diagnosticsState.lastRealtimeConversationId=conversationId||null}
  function init(){if(initialized||disposed)return false;initialized=true;
   unsubscribeDiagnostics=diagnosticsService?.subscribe?.(()=>updateDiagnostics())||null;
   updateDiagnostics();
   const debug=$('debugBtn');if(debug)debug.onclick=()=>{const panel=$('diagnosticsPanel'),show=panel.hidden;panel.hidden=!show;debug.setAttribute('aria-expanded',String(show));updateDiagnostics()};
   const test=$('testComposerFocus');if(test)test.onclick=()=>{const input=$('messageInput');if(!input)return;input.focus();log('composer-focus-test',{focused:document.activeElement===input,disabled:input.disabled,readOnly:input.readOnly})};
   ['pointerdown','click','focusin','focusout','keydown','input'].forEach(type=>listen(document,type,recordComposerInteraction,true));
   const input=$('messageInput');if(input){listen(input,'focus',()=>log('composer-focus'));listen(input,'input',()=>{if(!$('diagnosticsPanel')?.hidden)log('composer-input',{length:input.value.length})},{capture:true});
    observer=new window.MutationObserver(()=>{if(disposed)return;diagnosticsState.lastComposerChange={at:new Date().toLocaleTimeString('en-GB'),disabled:input.disabled,readOnly:input.readOnly};log('composer-attributes-changed',diagnosticsState.lastComposerChange)});observer.observe(input,{attributes:true,attributeFilter:['disabled','readonly']});}
   listen(window,'error',e=>{diagnosticsState.lastRenderError='JS: '+(e.message||'unknown');log('window-error',{message:e.message,source:e.filename,line:e.lineno})});
   listen(window,'unhandledrejection',e=>{diagnosticsState.lastRenderError='Promise: '+String(e.reason?.message||e.reason||'unknown');log('unhandled-rejection',{message:diagnosticsState.lastRenderError})});
   return true;
  }
  function dispose(){if(disposed)return;disposed=true;unsubscribeDiagnostics?.();unsubscribeDiagnostics=null;observer?.disconnect();observer=null;listeners.splice(0).forEach(fn=>{try{fn()}catch(_){}});if($('debugBtn'))$('debugBtn').onclick=null;if($('testComposerFocus'))$('testComposerFocus').onclick=null}
  return {init,log,update: updateDiagnostics,dispose,recordRenderSuccess,recordRenderFailure,recordPoll,recordRealtimeReceived,recordRealtimeApplied};
 }
 global.BizmindDiagnosticsController={create,createState};
})(window);
