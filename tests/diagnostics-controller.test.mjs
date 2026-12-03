import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../modules/diagnostics-controller.js',import.meta.url),'utf8');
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
 const state={diagnostics:{events:[],composerInteractions:[],lastHitTest:null},active:null,user:null,messages:[],messageIds:new Set(),realtimeStatus:'idle',messagePollTimer:null,messagePollBusy:false,messagePollGeneration:0};
 const sandbox={window,document,console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
 vm.runInNewContext(source,sandbox);
 const controller=sandbox.window.BizmindDiagnosticsController.create({state,document,window,$:id=>els[id],performanceSummary:()=>({})});
 return {controller,state,els,document,window};
}
test('event log is capped at 18 and diagnostic updates are hidden-panel guarded',()=>{
 const h=harness();h.controller.init();
 for(let i=0;i<25;i++)h.controller.log('event-'+i,{});
 assert.equal(h.state.diagnostics.events.length,18);
 assert.equal(h.state.diagnostics.events[0].event,'event-7');
 assert.equal(h.els.diagnosticsOutput.textContent,'');
 h.els.diagnosticsPanel.hidden=false;h.controller.update();
 assert.match(h.els.diagnosticsOutput.textContent,/activeConversation/);
 h.controller.dispose();
});
test('controller init is idempotent and dispose removes listeners',()=>{
 const h=harness();assert.equal(h.controller.init(),true);assert.equal(h.controller.init(),false);
 assert.equal((h.document.listeners.pointerdown||[]).length,1);
 h.controller.dispose();assert.equal((h.document.listeners.pointerdown||[]).length,0);
});

test('composer diagnostics never retain literal keys typed into the message field',()=>{
 const h=harness();h.els.diagnosticsPanel.hidden=false;h.controller.init();
 const typedSecret='SensitiveDraftCharacter';
 for(const key of typedSecret){
  for(const handler of h.document.listeners.keydown||[])handler({type:'keydown',target:h.els.messageInput,key});
 }
 const serialized=JSON.stringify(h.state.diagnostics.composerInteractions);
 assert.equal(h.state.diagnostics.composerInteractions.length,typedSecret.length);
 assert.doesNotMatch(serialized,/SensitiveDraftCharacter/);
 assert.ok(h.state.diagnostics.composerInteractions.every(item=>item.keyCategory==='character-or-other'));
 assert.ok(h.state.diagnostics.composerInteractions.every(item=>!Object.hasOwn(item,'key')),'raw key values must never be retained');
 assert.doesNotMatch(h.els.diagnosticsOutput.textContent,/SensitiveDraftCharacter/);
 h.controller.dispose();
});
