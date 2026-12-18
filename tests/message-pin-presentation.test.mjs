import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const html=read('../index.html');
const source=read('../modules/message-pin-presentation.js');
const pinStoreSource=read('../modules/message-pin-store.js');
const worker=read('../service-worker.js');
const partial=read('../partials/pinned-banner.html');
const contracts=JSON.parse(read('../docs/module-dependency-contracts.json'));
const inventory=JSON.parse(read('../docs/architecture-safety-module-inventory.json'));

class FakeElement{
  constructor(){
    this.children=[];this.parentElement=null;this.textContent='';this.onclick=null;this.attributes={};
    this.classes=new Set(['hidden']);
    this.classList={
      add:name=>this.classes.add(name),
      remove:name=>this.classes.delete(name),
      contains:name=>this.classes.has(name),
      toggle:(name,force)=>{const next=force===undefined?!this.classes.has(name):Boolean(force);if(next)this.classes.add(name);else this.classes.delete(name);return next;}
    };
  }
  append(...nodes){nodes.forEach(node=>{node.parentElement=this;this.children.push(node);});}
  prepend(node){node.parentElement=this;this.children.unshift(node);}
  querySelector(selector){for(const node of this.children){if(selector==='.bubble'?node.className==='bubble':selector==='.message-pinned-mark'?node.className==='message-pinned-mark':false)return node;const nested=node.querySelector?.(selector);if(nested)return nested;}return null;}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
}
function harness(overrides={}){
  const ids=['pinnedBanner','pinnedText','pinnedUnpin','pinnedJump'];
  const elements=Object.fromEntries(ids.map(id=>[id,new FakeElement()]));
  const state={
    user:{id:'me'},active:{id:'conversation-1',members:[]},activeChatPreference:null,
    messages:[],replyMessages:new Map(),isTeamAdmin:false,
    ...overrides
  };
  const document={createElement:()=>new FakeElement()};
  const calls={jump:[],unpin:[]};
  const sandbox={window:{},document:{querySelectorAll:()=>[]},console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
  vm.runInNewContext(pinStoreSource,sandbox);
  vm.runInNewContext(source,sandbox);
  const pinStore=sandbox.window.BizmindMessagePinStore.create();
  const view=sandbox.window.BizmindMessagePinPresentation.create({
    state,pinStore,document,$:id=>elements[id],messagePreview:message=>message?.content||'رسالة غير متاحة',
    jumpToMessage:id=>calls.jump.push(id),toggleMessagePin:message=>calls.unpin.push(message)
  });
  return {view,state,pinStore,elements,document,calls};
}

test('module is wired, contracted, inventoried and precached',()=>{
  assert.match(html,/getMessagePinPresentation\(\)\.renderBanner\(\)/);
  assert.match(html,/getMessagePinPresentation\(\)\.renderMessageMark\(row,m\)/);
  assert.match(html,/message-pin-presentation\.js/);
  assert.ok(contracts.modules.some(item=>item.path==='modules/message-pin-presentation.js'&&item.loadOrder===47&&item.dependencyMode==='injected'&&item.dependsOn.includes('deps.pinStore')));
  assert.ok(inventory.modules.includes('message-pin-presentation.js'));
  assert.match(worker,/message-pin-presentation\.js/);
  assert.ok(html.includes(partial));
  assert.equal((html.match(/id="pinnedBanner"/g)||[]).length,1);
  assert.match(worker,/CACHE_VERSION = "v118"/);
});

test('banner hides when no visible pins remain after the cleared-history cutoff',()=>{
  const h=harness({activeChatPreference:{cleared_before:'2026-11-30T10:00:00.000Z'}});
  h.state.messages=[{id:'m1',created_at:'2026-11-30T09:00:00.000Z',content:'قديم'}];
  h.pinStore.set('m1',{message_id:'m1',pinned_by:'me',pinned_at:'2026-11-30T09:30:00.000Z'});
  h.view.renderBanner();
  assert.ok(h.elements.pinnedBanner.classList.contains('hidden'));
});

test('banner renders newest visible pin and preserves jump/unpin actions',()=>{
  const h=harness();
  h.state.messages=[
    {id:'m1',created_at:'2026-11-30T10:00:00.000Z',content:'الأقدم'},
    {id:'m2',created_at:'2026-11-30T11:00:00.000Z',content:'الأحدث'}
  ];
  h.pinStore.set('m1',{message_id:'m1',pinned_by:'me',pinned_at:'2026-11-30T10:01:00.000Z'});
  h.pinStore.set('m2',{message_id:'m2',pinned_by:'other',pinned_at:'2026-11-30T11:01:00.000Z'});
  h.view.renderBanner();
  assert.equal(h.elements.pinnedText.textContent,'الأحدث');
  assert.equal(h.elements.pinnedBanner.classList.contains('hidden'),false);
  assert.equal(h.elements.pinnedUnpin.classList.contains('hidden'),true);
  h.elements.pinnedJump.onclick();
  h.elements.pinnedUnpin.onclick();
  assert.deepEqual(h.calls.jump,['m2']);
  assert.deepEqual(h.calls.unpin,[h.state.messages[1]]);
});

test('owner, admin and team-admin retain unpin visibility',()=>{
  for(const overrides of [
    {active:{id:'conversation-1',members:[{user_id:'me',role:'owner'}]}},
    {active:{id:'conversation-1',members:[{user_id:'me',role:'admin'}]}},
    {isTeamAdmin:true}
  ]){
    const h=harness(overrides);
    h.state.messages=[{id:'m1',created_at:'2026-11-30T10:00:00.000Z',content:'مثبتة'}];
    h.pinStore.set('m1',{message_id:'m1',pinned_by:'other',pinned_at:'2026-11-30T10:01:00.000Z'});
    h.view.renderBanner();
    assert.equal(h.elements.pinnedUnpin.classList.contains('hidden'),false);
  }
});

test('message pin mark is idempotent and excludes deleted or unpinned messages',()=>{
  const h=harness();
  const row=new FakeElement(),bubble=new FakeElement();bubble.className='bubble';row.append(bubble);
  const message={id:'m1'};
  h.pinStore.set('m1',{message_id:'m1'});
  h.view.renderMessageMark(row,message);
  h.view.renderMessageMark(row,message);
  assert.equal(bubble.children.length,1);
  assert.equal(bubble.children[0].textContent,'📌 رسالة مثبتة');
  h.pinStore.clear();
  h.view.renderMessageMark(row,message);
  assert.equal(bubble.children.length,0);
  h.pinStore.set('m1',{message_id:'m1'});
  h.view.renderMessageMark(row,{...message,deleted_at:'2026-11-30T12:00:00.000Z'});
  assert.equal(bubble.children.length,0);
});

test('presentation module owns no persistence, authorization or pin mutations',()=>{
  assert.doesNotMatch(source,/supabaseClient|\.from\(|\.insert\(|\.delete\(|\.update\(/);
  assert.match(html,/async function loadMessagePins/);
  assert.match(html,/async function toggleMessagePin/);
  assert.match(html,/function handlePinRealtime/);
});

test('pin banner does not resolve a reply-parent cache entry fenced by a hard-delete tombstone', () => {
  const context = vm.createContext({ window: {}, document: { createElement() {} } });
  vm.runInContext(pinStoreSource, context);
  vm.runInContext(source, context);
  const pinStore=context.window.BizmindMessagePinStore.create();
  const seen = [];
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, { textContent: '', classList: { add() {}, remove() {}, toggle() {} }, onclick: null });
    return elements.get(id);
  };
  const state = { active: { id: 'c1', members: [] }, user: { id: 'u1' }, messages: [],
    replyMessages: new Map([['m1', { id: 'm1', content: 'stale parent' }]]),
    messageHardDeletedIds: new Map([['c1', new Set(['m1'])]]),
  };
  pinStore.set('m1',{ message_id: 'm1', pinned_at: '2026-12-01T00:00:00Z', pinned_by: 'u1' });
  const api = context.window.BizmindMessagePinPresentation.create({ state, pinStore, document: context.document, $, messagePreview: message => { seen.push(message); return message?.content || 'غير متاح'; }, jumpToMessage() {}, toggleMessagePin() {} });
  api.renderBanner();
  assert.equal(seen[0], null);
});


test("locally hidden messages are excluded from the pinned banner and pin marks",()=>{
  const h=harness({hiddenMessageIds:new Set(["m-hidden"])});
  h.state.messages=[{id:"m-hidden",created_at:"2026-11-30T10:00:00.000Z",content:"محتوى مخفي"}];
  h.pinStore.set("m-hidden",{message_id:"m-hidden",pinned_by:"me",pinned_at:"2026-11-30T10:01:00.000Z"});
  h.view.renderBanner();
  assert.ok(h.elements.pinnedBanner.classList.contains("hidden"));
  const row=new FakeElement(),bubble=new FakeElement();bubble.className="bubble";row.append(bubble);
  h.view.renderMessageMark(row,{id:"m-hidden"});
  assert.equal(bubble.children.length,0);
});

test('presentation requires the private pin owner and never falls back to shared state',()=>{
  const fakeDocument={querySelectorAll:()=>[]};
  const sandbox={window:{},document:fakeDocument,console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
  vm.runInNewContext(source,sandbox);
  const state={user:{id:'me'},active:{id:'c1',members:[]},messages:[],pinnedMessages:new Map()};
  assert.throws(()=>sandbox.window.BizmindMessagePinPresentation.create({
    state,document:fakeDocument,$:()=>new FakeElement(),messagePreview:()=>'',jumpToMessage:()=>{},toggleMessagePin:()=>{}
  }),/pinStore/);
});
