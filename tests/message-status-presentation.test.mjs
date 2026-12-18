import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html");
const source=read("../modules/message-status-presentation.js");
const receiptStateSource=read("../modules/conversation-read-state.js");
const worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function element(tag){
  const classes=new Set();
  let className="";
  const node={
    tag,
    children:[],
    parentElement:null,
    textContent:"",
    get className(){return className;},
    set className(value){className=String(value);classes.clear();className.split(" ").filter(Boolean).forEach(name=>classes.add(name));},
    classList:{
      add:function(){Array.from(arguments).forEach(name=>classes.add(name));},
      contains:function(name){return classes.has(name);}
    },
    append:function(){Array.from(arguments).forEach(child=>{child.parentElement=this;this.children.push(child);});},
    querySelector:function(selector){for(const child of this.children){if(selector===".message-status"?child.classList.contains("message-status"):selector===".message-content"&&child.classList.contains("message-content"))return child;const nested=child.querySelector&&child.querySelector(selector);if(nested)return nested;}return null;},
    remove:function(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
  };
  return node;
}
function load(){
  const context=vm.createContext({console});
  vm.runInContext(source,context);
  const document={createElement:element};
  return {view:context.BizmindMessageStatusPresentation.create({document}),document};
}
const message={id:"m1",sender_id:"me",created_at:"2026-11-30T10:00:00.000Z"};
const member=(user_id,last_delivered_at=null,last_read_at=null)=>({user_id,last_delivered_at,last_read_at});
const stamp="2026-11-30T10:01:00.000Z";
function render(members,overrides={}){
  const loaded=load(),bubble=element("div"),content=element("div");
  content.className="message-content";bubble.append(content);
  const status=loaded.view.render({message:{...message,...overrides},bubble,currentUserId:"me",members});
  return {status,bubble,content};
}

test("module is wired, contracted, inventoried and precached",function(){
  assert.match(html,/getMessageStatusPresentation\(\)\.render/);
  assert.match(html,/message-status-presentation\.js/);
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-status-presentation.js"&&item.loadOrder===42&&item.dependencyMode==="injected"));
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-status-presentation.js"&&item.dependsOn.includes("deps.document")));
  assert.ok(inventory.modules.includes("message-status-presentation.js"));
  assert.match(worker,/message-status-presentation\.js/);
  assert.match(worker,/CACHE_VERSION = "v118"/);
});

test("direct-message status preserves sent, delivered and read indicators",function(){
  let result=render([member("other")]);
  assert.equal(result.status.textContent,"");
  assert.equal(result.status.children.map(node=>node.textContent).join(""),"✓تم الإرسال");
  assert.equal(result.status.classList.contains("delivered"),false);
  result=render([member("other",stamp)]);
  assert.equal(result.status.children.map(node=>node.textContent).join(""),"✓✓تم التسليم");
  assert.ok(result.status.classList.contains("delivered"));
  result=render([member("other",stamp,stamp)]);
  assert.equal(result.status.children.map(node=>node.textContent).join(""),"✓✓مقروءة");
  assert.ok(result.status.classList.contains("read"));
});

test("group status reports read and delivery counts without changing receipt data",function(){
  let result=render([member("a",stamp,stamp),member("b",stamp),member("c")]);
  assert.equal(result.status.textContent,"قُرئت 1/3 · وصلت 2/3");
  assert.ok(result.status.classList.contains("group-status"));
  assert.ok(result.status.classList.contains("read"));
  result=render([member("a",stamp),member("b"),member("c")]);
  assert.equal(result.status.textContent,"وصلت 1/3");
  assert.ok(result.status.classList.contains("delivered"));
  result=render([member("a"),member("b")]);
  assert.equal(result.status.textContent,"تم الإرسال");
  assert.equal(result.status.classList.contains("group-status"),false);
});

test("self messages and deleted messages have no outgoing receipt indicator",function(){
  assert.equal(render([member("other")],{sender_id:"other"}).status,null);
  assert.equal(render([member("other")],{deleted_at:stamp}).status,null);
});

test("render is idempotent and keeps the status inside message content",function(){
  const loaded=load(),bubble=element("div"),content=element("div");
  content.className="message-content";bubble.append(content);
  const input={message,bubble,currentUserId:"me",members:[member("other",stamp)]};
  const first=loaded.view.render(input),second=loaded.view.render(input);
  assert.equal(content.children.length,1);
  assert.equal(content.children[0],second);
  assert.notEqual(first,second);
});

test("presentation module has no persistence, authorization or receipt mutation ownership",function(){
  assert.doesNotMatch(source,/supabaseClient|\.from\(|\.update\(|markConversationReceipt|mergeConversationMemberReceipts|authorization/i);
  assert.match(html,/function markConversationReceipt/);
  assert.match(html,/function mergeConversationMemberReceipts/);
});

test("receipt merge keeps the newest delivered and read timestamps",function(){
 const context=vm.createContext({console,Map,Object,Array,Date});vm.runInContext(receiptStateSource,context);
 const merge=context.BizmindConversationReadState.mergeConversationMemberReceipts;
 const older="2026-11-30T10:00:00.000Z",newer="2026-11-30T10:02:00.000Z";
 const result=merge({last_delivered_at:newer,last_read_at:older},{last_delivered_at:older,last_read_at:newer});
 assert.equal(result.last_delivered_at,newer);
 assert.equal(result.last_read_at,newer);
 assert.equal(merge({last_read_at:newer},{last_read_at:null}).last_read_at,newer);
});
