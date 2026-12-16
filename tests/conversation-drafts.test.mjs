import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source=readFileSync(new URL("../modules/conversation-drafts.js",import.meta.url),"utf8");
function load(storage){
  const context=vm.createContext({console});
  vm.runInContext(source,context,{filename:"conversation-drafts.js"});
  return context.BizmindConversationDrafts.create({storage});
}
function memoryStorage(){
  const values=new Map();
  return {
    values,
    getItem(key){return values.has(key)?values.get(key):null},
    setItem(key,value){values.set(key,String(value))},
    removeItem(key){values.delete(key)}
  };
}

test("drafts remain isolated by conversation when switching back and forth",()=>{
  const drafts=load(memoryStorage());
  assert.equal(drafts.activate({userId:"u1",conversationId:"a",currentValue:""}),"");
  drafts.saveCurrent("draft A",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.activate({userId:"u1",conversationId:"b",currentValue:"draft A"}),"");
  drafts.saveCurrent("draft B",{userId:"u1",conversationId:"b"});
  assert.equal(drafts.activate({userId:"u1",conversationId:"a",currentValue:"draft B"}),"draft A");
  assert.equal(drafts.activate({userId:"u1",conversationId:"b",currentValue:"draft A"}),"draft B");
});

test("drafts survive controller recreation and are scoped to the signed-in user",()=>{
  const storage=memoryStorage();
  const first=load(storage);
  first.activate({userId:"u1",conversationId:"chat-1",currentValue:""});
  first.saveCurrent("private draft",{userId:"u1",conversationId:"chat-1"});
  const second=load(storage);
  assert.equal(second.activate({userId:"u1",conversationId:"chat-1",currentValue:""}),"private draft");
  assert.equal(second.activate({userId:"u2",conversationId:"chat-1",currentValue:""}),"");
  assert.equal(second.activate({userId:"u1",conversationId:"chat-1",currentValue:""}),"private draft");
});

test("activation flushes the previous conversation before restoring the next one",()=>{
  const drafts=load(memoryStorage());
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  assert.equal(drafts.activate({userId:"u1",conversationId:"b",currentValue:"latest A"}),"");
  assert.equal(drafts.activate({userId:"u1",conversationId:"a",currentValue:""}),"latest A");
});

test("editing a sent message is not captured as an unsent draft",()=>{
  const drafts=load(memoryStorage());
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  drafts.saveCurrent("normal draft",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.activate({userId:"u1",conversationId:"b",currentValue:"edited message",shouldCapture:false}),"");
  assert.equal(drafts.activate({userId:"u1",conversationId:"a",currentValue:""}),"normal draft");
});

test("successful send clears only the exact draft snapshot and preserves newer text",()=>{
  const drafts=load(memoryStorage());
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  drafts.saveCurrent("sent text",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.clearConversation({userId:"u1",conversationId:"a",expectedText:"different newer text"}),false);
  assert.equal(drafts.getDraft("u1","a"),"sent text");
  drafts.saveCurrent("new text",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.clearConversation({userId:"u1",conversationId:"a",expectedText:"sent text"}),false);
  assert.equal(drafts.getDraft("u1","a"),"new text");
  assert.equal(drafts.clearConversation({userId:"u1",conversationId:"a",expectedText:"new text"}),true);
  assert.equal(drafts.getDraft("u1","a"),"");
});

test("a send confirmed after switching conversations clears only the sent conversation draft",()=>{
  const drafts=load(memoryStorage());
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  drafts.saveCurrent("sent from A",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.activate({userId:"u1",conversationId:"b",currentValue:"sent from A"}),"");
  drafts.saveCurrent("unsent from B",{userId:"u1",conversationId:"b"});
  assert.equal(drafts.clearConversation({userId:"u1",conversationId:"a",expectedText:"sent from A"}),true);
  assert.equal(drafts.getDraft("u1","a"),"");
  assert.equal(drafts.getDraft("u1","b"),"unsent from B");
});

test("failed sends leave the conversation draft available for retry",()=>{
  const drafts=load(memoryStorage());
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  drafts.saveCurrent("retry this message",{userId:"u1",conversationId:"a"});
  assert.equal(drafts.getDraft("u1","a"),"retry this message");
});

test("deactivation flushes the active text and resetUser clears only in-memory identity",()=>{
  const storage=memoryStorage();
  const drafts=load(storage);
  drafts.activate({userId:"u1",conversationId:"a",currentValue:""});
  drafts.deactivate({currentValue:"saved before leaving"});
  assert.equal(drafts.snapshot().conversationId,null);
  drafts.resetUser();
  assert.equal(drafts.snapshot().userId,null);
  const restored=load(storage);
  assert.equal(restored.activate({userId:"u1",conversationId:"a",currentValue:""}),"saved before leaving");
});

test("storage failures do not break in-memory draft editing",()=>{
  const storage={getItem(){throw new Error("blocked")},setItem(){throw new Error("quota")}};
  const drafts=load(storage);
  assert.equal(drafts.activate({userId:"u1",conversationId:"a",currentValue:""}),"");
  assert.equal(drafts.saveCurrent("memory only",{userId:"u1",conversationId:"a"}),true);
  assert.equal(drafts.getDraft("u1","a"),"memory only");
});

test("draft module is referenced by the application shell, dependency inventory and service worker",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const template=readFileSync(new URL("../index.template.html",import.meta.url),"utf8");
const sessionIdentity=readFileSync(new URL("../modules/session-identity-controller.js",import.meta.url),"utf8");
  const worker=readFileSync(new URL("../service-worker.js",import.meta.url),"utf8");
  const contracts=JSON.parse(readFileSync(new URL("../docs/module-dependency-contracts.json",import.meta.url),"utf8"));
  const inventory=JSON.parse(readFileSync(new URL("../docs/architecture-safety-module-inventory.json",import.meta.url),"utf8"));
  assert.match(html,/\.\/modules\/conversation-drafts\.js/);
  assert.match(template,/\.\/modules\/conversation-drafts\.js/);
  assert.match(template,/activateConversationDraft\(c\.id,userId\)/);
  assert.match(template,/saveCurrent\(\$\('messageInput'\)\.value/);
  assert.match(template,/clearConversation\(\{userId,conversationId,expectedText:draftValue\}\)/);
  assert.match(template,/resetSessionIdentityState\(\)\{return sessionIdentityController\.reset\(\)\}/);
  assert.match(sessionIdentity,/getConversationDraftController\(\)\?\.resetUser\(\{/);
  assert.match(worker,/new URL\("\.\/modules\/conversation-drafts\.js", base\)\.href/);
  assert.ok(contracts.modules.some(item=>item.path==="modules/conversation-drafts.js"&&item.dependencyMode==="injected"));
  assert.ok(inventory.modules.includes("conversation-drafts.js"));
});
