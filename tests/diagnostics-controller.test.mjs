import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../modules/diagnostics-controller.js',import.meta.url),'utf8');
const templateSource=await readFile(new URL('../index.template.html',import.meta.url),'utf8');
const assembledSource=await readFile(new URL('../index.html',import.meta.url),'utf8');
class FakeElement{
 constructor(){this.hidden=true;this.listeners={};this.attributes={};this.value='';this.disabled=false;this.readOnly=false;this.children=[];this.className='';this.textContent='';this.onclick=null;this.dataset={};}
 addEventListener(type,fn){(this.listeners[type] ||= []).push(fn)}
 removeEventListener(type,fn){this.listeners[type]=(this.listeners[type]||[]).filter(x=>x!==fn)}
 setAttribute(k,v){this.attributes[k]=v}
 focus(){}
 getBoundingClientRect(){return {x:0,y:0,width:0,height:0}}
 querySelectorAll(){return []}
 contains(){return false}
}
function harness(){
 const els=Object.fromEntries(['diagnosticsPanel','diagnosticsOutput','debugBtn','testComposerFocus','messageInput','messages'].map(k=>[k,new FakeElement()]));
 const document={activeElement:null,visibilityState:'visible',listeners:{},addEventListener(type,fn){(this.listeners[type] ||= []).push(fn)},removeEventListener(type,fn){this.listeners[type]=(this.listeners[type]||[]).filter(x=>x!==fn)},getElementById:id=>els[id]||null,querySelector:selector=>selector==='.composer-wrap'?{contains:target=>target===els.messageInput}:null,elementFromPoint:()=>null};
 const window={listeners:{},addEventListener(type,fn){(this.listeners[type] ||= []).push(fn)},removeEventListener(type,fn){this.listeners[type]=(this.listeners[type]||[]).filter(x=>x!==fn)},MutationObserver:class{observe(){}disconnect(){}},getComputedStyle:()=>({display:'block',visibility:'visible',pointerEvents:'auto',zIndex:'auto'})};
 const renderIndex={size:0};
  const state={active:null,user:null,messages:[],realtimeStatus:'idle',messagePollTimer:null,messagePollBusy:false,messagePollGeneration:0};
 const sandbox={window,document,console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
 vm.runInNewContext(source,sandbox);
 const diagnosticsState=sandbox.window.BizmindDiagnosticsController.createState();
 state.diagnostics=diagnosticsState; // Compatibility alias for existing Core writers.
 const controller=sandbox.window.BizmindDiagnosticsController.create({state,diagnosticsState,document,window,$:id=>els[id],performanceSummary:()=>({}),renderIndex});
 return {controller,state,diagnosticsState,els,document,window};
}
test('event log is capped at 18 and diagnostic updates are hidden-panel guarded',()=>{
 const h=harness();h.controller.init();
 for(let i=0;i<25;i++)h.controller.log('event-'+i,{});
 assert.equal(h.state.diagnostics.events.length,18);
 assert.equal(h.state.diagnostics.events[0].event,'event-7');
 assert.equal(h.els.diagnosticsOutput.textContent,'');
 h.els.diagnosticsPanel.hidden=false;h.controller.update();
 assert.match(h.els.diagnosticsOutput.textContent,/حالة الفحص/);\n assert.doesNotMatch(h.els.diagnosticsOutput.textContent,/activeConversation|\\\"journey\\\"|\\\"errors\\\"/);
 h.controller.dispose();
});
test('controller init is idempotent and dispose removes listeners',()=>{
 const h=harness();assert.equal(h.controller.init(),true);assert.equal(h.controller.init(),false);
 assert.equal((h.document.listeners.pointerdown||[]).length,1);
 h.controller.dispose();assert.equal((h.document.listeners.pointerdown||[]).length,0);
});

test('composer diagnostics never retain literal keys typed into the message field',()=>{
 const h=harness();h.els.diagnosticsPanel.hidden=false;h.controller.init();
 const typedSecret='SecretDraftKey';
 for(const key of typedSecret){
  for(const handler of h.document.listeners.keydown||[])handler({type:'keydown',target:h.els.messageInput,key});
 }
 const serialized=JSON.stringify(h.state.diagnostics.composerInteractions);
 assert.equal(h.state.diagnostics.composerInteractions.length,typedSecret.length);
 assert.doesNotMatch(serialized,/SecretDraftKey/);
 assert.ok(h.state.diagnostics.composerInteractions.every(item=>item.keyCategory==='character-or-other'));
 assert.ok(h.state.diagnostics.composerInteractions.every(item=>!Object.hasOwn(item,'key')),'raw key values must never be retained');
 assert.doesNotMatch(h.els.diagnosticsOutput.textContent,/SecretDraftKey/);
 h.controller.dispose();
});

test('diagnostics state factory creates independent domain state with bounded collections',()=>{
 const sandbox={window:{},document:{},console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
 vm.runInNewContext(source,sandbox);
 const first=sandbox.window.BizmindDiagnosticsController.createState();
 const second=sandbox.window.BizmindDiagnosticsController.createState();
 assert.deepEqual(Array.from(Object.keys(first)).sort(),[
  'composerInteractions','events','lastComposerChange','lastFetchAt','lastFetchCount','lastFetchError',
  'lastHitTest','lastPollAt','lastRealtimeAt','lastRealtimeEvent','lastRealtimeConversationId',
  'lastRealtimeReceivedConversationId','lastRenderAt','lastRenderError'
 ].sort());
 assert.notEqual(first,second);
 assert.notEqual(first.events,second.events);
 assert.notEqual(first.composerInteractions,second.composerInteractions);
});
test('controller writes the injected diagnostics domain while preserving the Core compatibility alias',()=>{
 const h=harness();
 assert.equal(h.state.diagnostics,h.diagnosticsState);
 h.controller.init();
 h.controller.log('ownership-check',{});
 assert.equal(h.diagnosticsState.events.at(-1).event,'ownership-check');
 assert.equal(h.state.diagnostics.events,h.diagnosticsState.events);
 h.controller.dispose();
});
test('controller rejects missing diagnostics-state ownership injection',()=>{
 const h=harness();
 assert.throws(()=>h.window.BizmindDiagnosticsController.create({state:h.state,document:h.document,window:h.window,$:id=>h.els[id],performanceSummary:()=>({})}),/requires diagnosticsState/);
});

test('Core diagnostics mutations are exposed through the diagnostics owner API',()=>{
 const h=harness();
 assert.equal(h.controller.recordRenderSuccess('render-at'),undefined);
 assert.equal(h.diagnosticsState.lastRenderAt,'render-at');
 assert.equal(h.controller.recordRenderFailure(new Error('render-failed')),'render-failed');
 assert.equal(h.diagnosticsState.lastRenderError,'render-failed');
 h.controller.recordPoll('poll-at');
 assert.equal(h.diagnosticsState.lastPollAt,'poll-at');
 h.controller.recordRealtimeReceived('received-conversation');
 assert.equal(h.diagnosticsState.lastRealtimeReceivedConversationId,'received-conversation');
 h.controller.recordRealtimeApplied('realtime-at','active-conversation','INSERT');
 assert.equal(h.diagnosticsState.lastRealtimeAt,'realtime-at');
 assert.equal(h.diagnosticsState.lastRealtimeConversationId,'active-conversation');
 assert.equal(h.diagnosticsState.lastRealtimeEvent,'INSERT');
 assert.equal(h.state.diagnostics,h.diagnosticsState,'legacy alias remains identity-compatible');
});

test('Core routes diagnostics domain mutations through its owner in template and assembled HTML',()=>{
 const directWrite=/state\.diagnostics\.(?:lastRenderAt|lastRenderError|lastPollAt|lastRealtimeReceivedConversationId|lastRealtimeAt|lastRealtimeEvent|lastRealtimeConversationId)\s*=/;
 for(const [name,html] of [['template',templateSource],['assembled',assembledSource]]){
  assert.doesNotMatch(html,directWrite, name+' must not mutate diagnostics-owned fields directly');
  for(const method of ['recordRenderSuccess','recordRenderFailure','recordPoll','recordRealtimeReceived','recordRealtimeApplied']){
   assert.ok(html.includes('diagnosticsController.'+method+'('),name+' must use '+method);
  }
 }
});
