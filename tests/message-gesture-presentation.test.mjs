import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html");
const source=read("../modules/message-gesture-presentation.js");
const worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function makeTarget(ignored=false){
  return {closest:selector=>ignored&&selector.includes("button")?{}:null};
}
function harness(direction="rtl"){
  let timerId=0;
  const timers=new Map();
  const window={document:{documentElement:{}},getComputedStyle:()=>({direction}),setTimeout:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)};
  const context=vm.createContext({});
  vm.runInContext(source,context);
  const listeners={};
  const bubble={style:{},addEventListener:(name,fn)=>{listeners[name]=fn;},removeEventListener:name=>{delete listeners[name];}};
  let menuClicks=0;
  const trigger={click:()=>menuClicks++};
  const row={querySelector:selector=>selector===".bubble"?bubble:selector===".message-menu-trigger"?trigger:null};
  const message={id:"message-1"};
  let replies=0;
  const dispose=context.BizmindMessageGesturePresentation.create({window}).attach({row,message,onReply:value=>{assert.equal(value,message);replies++;}});
  return {bubble,listeners,timers,window,row,message,get replies(){return replies;},get menuClicks(){return menuClicks;},dispose};
}
const event=(x,y=0,pointerId=1,target=makeTarget())=>({clientX:x,clientY:y,pointerId,target});

test("gesture module is registered, inventoried, loaded and precached",()=>{
  assert.match(html,/getMessageGesturePresentation\(\)\.attach/);
  assert.match(html,/modules\/message-gesture-presentation\.js/);
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-gesture-presentation.js"&&item.loadOrder===30&&item.dependencyMode==="injected"&&item.dependsOn.includes("deps.window")));
  assert.ok(inventory.modules.includes("message-gesture-presentation.js"));
  assert.match(worker,/CACHE_VERSION = "v100"/);
  assert.match(worker,/message-gesture-presentation\.js/);
});

test("RTL swipe right triggers exactly one application reply callback",()=>{
  const h=harness("rtl");
  h.listeners.pointerdown(event(0));
  h.listeners.pointermove(event(70));
  h.listeners.pointerup(event(70));
  assert.equal(h.replies,1);
  assert.equal(h.bubble.style.transform,"");
  assert.equal(h.timers.size,0);
});

test("LTR swipe left triggers reply; wrong direction and vertical motion do not",()=>{
  const ltr=harness("ltr");
  ltr.listeners.pointerdown(event(100));ltr.listeners.pointerup(event(20));
  assert.equal(ltr.replies,1);
  const wrong=harness("ltr");
  wrong.listeners.pointerdown(event(0));wrong.listeners.pointerup(event(80));
  assert.equal(wrong.replies,0);
  const vertical=harness("rtl");
  vertical.listeners.pointerdown(event(0));vertical.listeners.pointerup(event(20,90));
  assert.equal(vertical.replies,0);
});

test("long press opens the existing message menu and suppresses reply",()=>{
  const h=harness();
  h.listeners.pointerdown(event(0));
  const timer=[...h.timers.values()][0];
  assert.equal(timer.ms,520);
  timer.fn();
  h.listeners.pointerup(event(80));
  assert.equal(h.menuClicks,1);
  assert.equal(h.replies,0);
});

test("interactive descendants are excluded and pointer cancellation resets state",()=>{
  const h=harness();
  h.listeners.pointerdown(event(0,0,1,makeTarget(true)));
  assert.equal(h.timers.size,0);
  h.listeners.pointerdown(event(0));
  h.listeners.pointercancel();
  assert.equal(h.bubble.style.transform,"");
  assert.equal(h.timers.size,0);
  assert.equal(h.replies,0);
});

test("movement cancels long press; disposal removes listeners and pending timer",()=>{
  const h=harness();
  h.listeners.pointerdown(event(0));
  h.listeners.pointermove(event(30));
  assert.equal(h.timers.size,0);
  h.dispose();
  assert.deepEqual(Object.keys(h.listeners),[]);
});

test("module has no persistence or authorization ownership",()=>{
  assert.doesNotMatch(source,/supabaseClient|beginReply|canEditMessage|toggleMessagePin|deleteMessage/);
  assert.match(html,/function bindMessageGestures\(row,message\)[\s\S]*getMessageGesturePresentation\(\)\.attach\(\{row,message,onReply:beginReply\}\)/);
});
