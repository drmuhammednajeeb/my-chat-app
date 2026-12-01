import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const source = read("../modules/message-timeline-presentation.js");
const worker = read("../service-worker.js");
const contracts = JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory = JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function load(state, document) {
  const context = vm.createContext({ console });
  vm.runInContext(source, context, { filename: "message-timeline-presentation.js" });
  return context.BizmindMessageTimelinePresentation.create({ state, document });
}
class Classes {
  constructor(...names){this.names=new Set(names)}
  contains(name){return this.names.has(name)}
  add(...names){names.forEach(name=>this.names.add(name))}
}
function node(className="",dataset={}) {
  const classes=new Classes(...className.split(" ").filter(Boolean));
  const result={classList:classes,dataset,textContent:"",innerHTML:"",children:[],append(...items){this.children.push(...items)},querySelector(){return null}};
  Object.defineProperty(result,"className",{
    get(){return [...classes.names].join(" ")},
    set(value){classes.names=new Set(String(value).split(" ").filter(Boolean))}
  });
  return result;
}
function makeDocument(){return {createElement:()=>node()}}
function area(children) {
  return {
    children:[...children],
    querySelectorAll(selector){assert.equal(selector,":scope > .message");return this.children.filter(item=>item.classList.contains("message"))},
    replaceChildren(...items){this.children=[...items]}
  };
}

test("timeline presentation is registered, loaded after dependencies and precached",()=>{
  assert.match(html,/function renderMessageStatus\(m,bubble\)\{return getMessageTimelinePresentation\(\)\.renderMessageStatus\(m,bubble\)\}/);
  assert.match(html,/function reconcileMessageTimeline\(area\)\{return getMessageTimelinePresentation\(\)\.reconcileMessageTimeline\(area\)\}/);
  assert.ok(html.indexOf("./modules/message-timeline-presentation.js")>html.indexOf("./modules/conversation-composer-view.js"));
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-timeline-presentation.js"&&item.dependencyMode==="injected"));
  assert.ok(inventory.modules.includes("message-timeline-presentation.js"));
  assert.match(worker,/new URL\("\.\/modules\/message-timeline-presentation\.js", base\)\.href/);
});

test("timeline sorts messages chronologically and uses message id as deterministic tie-breaker",()=>{
  const view=load({},makeDocument());
  const late=node("message",{createdAt:"2026-12-02T10:00:00Z",messageId:"m3",day:"الثلاثاء"});
  const tieB=node("message",{createdAt:"2026-12-01T10:00:00Z",messageId:"b",day:"الاثنين"});
  const tieA=node("message",{createdAt:"2026-12-01T10:00:00Z",messageId:"a",day:"الاثنين"});
  const host=node("welcome");
  const target=area([late,tieB,host,tieA]);
  view.reconcileMessageTimeline(target);
  const ids=target.children.filter(item=>item.classList.contains("message")).map(item=>item.dataset.messageId);
  assert.deepEqual(ids,["a","b","m3"]);
  assert.equal(target.children[0],host);
});

test("timeline inserts one day divider per day and reuses existing dividers",()=>{
  const view=load({},makeDocument());
  const oldDivider=node("day-divider",{day:"الاثنين"});oldDivider.textContent="الاثنين";
  const first=node("message",{createdAt:"2026-12-01T09:00:00Z",messageId:"1",day:"الاثنين"});
  const second=node("message",{createdAt:"2026-12-01T11:00:00Z",messageId:"2",day:"الاثنين"});
  const third=node("message",{createdAt:"2026-12-02T08:00:00Z",messageId:"3",day:"الثلاثاء"});
  const target=area([third,oldDivider,second,first]);
  view.reconcileMessageTimeline(target);
  const dividers=target.children.filter(item=>item.classList.contains("day-divider"));
  assert.equal(dividers.length,2);
  assert.equal(dividers[0],oldDivider);
  assert.deepEqual(dividers.map(item=>item.dataset.day),["الاثنين","الثلاثاء"]);
});

test("timeline reconciliation is idempotent and preserves fixed non-message nodes",()=>{
  const view=load({},makeDocument());
  const fixed=node("welcome"),message=node("message",{createdAt:"2026-12-01T10:00:00Z",messageId:"1",day:"الاثنين"});
  const target=area([fixed,message]);
  view.reconcileMessageTimeline(target);
  const afterFirst=[...target.children];
  view.reconcileMessageTimeline(target);
  assert.deepEqual(target.children,afterFirst);
  assert.equal(target.children[0],fixed);
});

test("message status omits status for other senders and deleted messages",()=>{
  const view=load({user:{id:"me"},active:{members:[]}},makeDocument());
  const bubble=node();
  view.renderMessageStatus({id:"m",sender_id:"other",created_at:"2026-12-01T10:00:00Z"},bubble);
  view.renderMessageStatus({id:"d",sender_id:"me",deleted_at:"2026-12-01T10:01:00Z"},bubble);
  assert.equal(bubble.children.length,0);
});

test("message status reports sent, delivered and read states for a direct conversation",()=>{
  const members=[
    {user_id:"me"},
    {user_id:"peer",last_delivered_at:null,last_read_at:null}
  ];
  const state={user:{id:"me"},active:{members}};
  const view=load(state,makeDocument());
  const sent=node(),delivered=node(),read=node();
  view.renderMessageStatus({sender_id:"me",created_at:"2026-12-01T10:00:00Z"},sent);
  assert.match(sent.children[0].innerHTML,/تم الإرسال/);
  members[1].last_delivered_at="2026-12-01T10:02:00Z";members[1].last_read_at=null;
  view.renderMessageStatus({sender_id:"me",created_at:"2026-12-01T10:00:00Z"},delivered);
  assert.match(delivered.children[0].innerHTML,/تم التسليم/);
  members[1].last_read_at="2026-12-01T10:03:00Z";
  view.renderMessageStatus({sender_id:"me",created_at:"2026-12-01T10:00:00Z"},read);
  assert.match(read.children[0].innerHTML,/مقروءة/);
});

test("group status exposes read and delivery counts without exceeding member count",()=>{
  const state={user:{id:"me"},active:{members:[
    {user_id:"me"},
    {user_id:"a",last_delivered_at:"2026-12-01T10:02:00Z",last_read_at:"2026-12-01T10:03:00Z"},
    {user_id:"b",last_delivered_at:"2026-12-01T10:02:00Z"}
  ]}};
  const view=load(state,makeDocument()),bubble=node();
  view.renderMessageStatus({sender_id:"me",created_at:"2026-12-01T10:00:00Z"},bubble);
  assert.equal(bubble.children[0].textContent,"قُرئت 1/2 · وصلت 2/2");
});

test("factory rejects missing injected dependencies",()=>{
  const context=vm.createContext({console});
  vm.runInContext(source,context);
  assert.throws(()=>context.BizmindMessageTimelinePresentation.create({state:{}}),/requires state and document/);
});
