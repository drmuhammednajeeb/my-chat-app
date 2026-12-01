import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html");
const moduleSource=read("../modules/message-bubble-shell.js");
const worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function load(state,document){
 const context=vm.createContext({console});
 vm.runInContext(moduleSource,context);
 return context.BizmindMessageBubbleShell.create({state,document});
}
function element(tag){
 const classes=new Set();
 return {tag,classList:{add(...names){names.forEach(x=>classes.add(x))},contains(name){return classes.has(name)}},dataset:{},children:[],append(...items){this.children.push(...items)},set className(value){value.split(" ").filter(Boolean).forEach(x=>classes.add(x))},get className(){return [...classes].join(" ")},textContent:""};
}
function fakeDocument(){return {createElement:element};}

test("shell module is wired once, ordered and precached",()=>{
 assert.match(html,/getMessageBubbleShell\(\)\.createMessageShell/);
 assert.ok(html.includes("./modules/message-bubble-shell.js"));
 assert.ok(contracts.modules.some(x=>x.path==="modules/message-bubble-shell.js"&&x.dependencyMode==="injected"));
 assert.ok(inventory.modules.includes("message-bubble-shell.js"));
 assert.match(worker,/message-bubble-shell\.js/);
});
test("creates stable message and bubble classes and dataset fields",()=>{
 const view=load({user:{id:"u"}},fakeDocument());
 const result=view.createMessageShell({message:{id:"m",sender_id:"u",created_at:"2026-12-01T10:00:00Z"},activeConversation:{type:"direct"},sender:"",day:"الثلاثاء"});
 assert.equal(result.row.tag,"article");assert.match(result.row.className,/message/);assert.match(result.row.className,/mine/);
 assert.equal(result.row.dataset.messageId,"m");assert.equal(result.row.dataset.day,"الثلاثاء");assert.equal(result.row.dataset.createdAt,"2026-12-01T10:00:00Z");
 assert.equal(result.bubble.tag,"div");assert.match(result.bubble.className,/bubble/);
});
test("marks deleted bubble and avoids sender labels in direct conversations",()=>{
 const view=load({user:{id:"u"}},fakeDocument());
 const result=view.createMessageShell({message:{id:"m",sender_id:"u",deleted_at:"x"},activeConversation:{type:"direct"},sender:"",day:""});
 assert.match(result.bubble.className,/deleted/);assert.equal(result.row.children.length,0);
});
test("adds sender label only for other members in groups or channels",()=>{
 const view=load({user:{id:"u"}},fakeDocument());
 const group=view.createMessageShell({message:{id:"g",sender_id:"v"},activeConversation:{type:"group"},sender:"مشارك",day:""});
 assert.equal(group.row.children.length,1);assert.equal(group.row.children[0].textContent,"مشارك");assert.match(group.row.children[0].className,/sender/);
 const direct=view.createMessageShell({message:{id:"d",sender_id:"v"},activeConversation:{type:"direct"},sender:"مشارك",day:""});
 assert.equal(direct.row.children.length,0);
});
test("factory rejects missing dependencies",()=>{
 const context=vm.createContext({console});vm.runInContext(moduleSource,context);
 assert.throws(()=>context.BizmindMessageBubbleShell.create({state:{}}),/requires state and document/);
});
