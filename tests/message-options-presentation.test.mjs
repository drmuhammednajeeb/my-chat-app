import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html");
const source=read("../modules/message-options-presentation.js");
const worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function element(tag){
  const classes=new Set();
  let className="";
  return {
    tag:tag,
    get className(){return className;},
    set className(value){className=String(value);classes.clear();className.split(/\s+/).filter(Boolean).forEach(value=>classes.add(value));},
    textContent:"",
    attributes:{},
    children:[],
    style:{},
    dataset:{},
    parentElement:null,
    disabled:false,
    classList:{
      add:function(){Array.from(arguments).forEach(value=>classes.add(value));},
      remove:function(){Array.from(arguments).forEach(value=>classes.delete(value));},
      contains:function(value){return classes.has(value);}
    },
    append:function(){Array.from(arguments).forEach(item=>{item.parentElement=this;this.children.push(item);});},
    addEventListener:function(type,handler){this["on"+type]=handler;},
    setAttribute:function(name,value){this.attributes[name]=String(value);},
    getAttribute:function(name){return this.attributes[name]===undefined?null:this.attributes[name];},
    getBoundingClientRect:function(){return this.tag==="button"
      ?{left:280,right:320,top:400,bottom:430,width:40,height:30}
      :{left:0,right:180,top:0,bottom:150,width:180,height:150};}
  };
}
function load(){
  const body=element("body");
  const document={body:body,documentElement:{dir:"rtl",clientWidth:360,clientHeight:640},createElement:element};
  const window={innerWidth:360,innerHeight:640,getComputedStyle:function(){return {direction:"rtl"};}};
  const context=vm.createContext({console:console});
  vm.runInContext(source,context);
  return {view:context.BizmindMessageOptionsPresentation.create({document:document,window:window}),document:document};
}

test("message options module is wired, contracted, inventoried and precached",function(){
  assert.match(html,/getMessageOptionsPresentation\(\)\.create/);
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-options-presentation.js"&&item.loadOrder===29&&item.dependencyMode==="injected"));
  assert.ok(contracts.modules.some(item=>item.path==="modules/message-options-presentation.js"&&item.dependsOn.includes("deps.document")&&item.dependsOn.includes("deps.window")));
  assert.ok(inventory.modules.includes("message-options-presentation.js"));
  assert.match(worker,/message-options-presentation\.js/);
  assert.match(worker,/CACHE_VERSION = "v101"/);
});

test("menu builds accessible options with textContent and delegates callbacks",function(){
  const loaded=load();
  let selected=0;
  const menu=loaded.view.create({items:[{label:"حذف",icon:"ph-trash",onSelect:function(){selected++;}}]});
  assert.equal(menu.trigger.getAttribute("aria-label"),"خيارات الرسالة");
  assert.equal(menu.trigger.getAttribute("aria-haspopup"),"true");
  assert.equal(menu.menu.getAttribute("role"),"menu");
  const option=menu.menu.children[0];
  assert.equal(option.getAttribute("role"),"menuitem");
  assert.equal(option.children[1].textContent,"حذف");
  assert.doesNotMatch(source,/innerHTML/);
  option.onclick({stopPropagation:function(){}});
  assert.equal(selected,1);
  assert.ok(menu.menu.classList.contains("hidden"));
});

test("opening refreshes dynamic presentation state and positions the menu",function(){
  const loaded=load();
  let beforeOpen=0,allowed=false;
  const menu=loaded.view.create({items:[{
    label:"تعديل",icon:"ph-pencil-simple",disabled:true,
    getState:function(){return {disabled:!allowed,label:allowed?"تعديل":"انتهت مهلة التعديل"};},
    onSelect:function(){}
  }],onBeforeOpen:function(){beforeOpen++;}});
  menu.trigger.onclick({stopPropagation:function(){}});
  assert.equal(beforeOpen,1);
  assert.equal(menu.menu.children[0].disabled,true);
  assert.equal(menu.menu.children[0].children[1].textContent,"انتهت مهلة التعديل");
  assert.equal(menu.menu.parentElement,loaded.document.body);
  assert.equal(menu.trigger.getAttribute("aria-expanded"),"true");
  assert.equal(menu.menu.style.position,"fixed");
  allowed=true;
  menu.trigger.onclick({stopPropagation:function(){}});
  menu.trigger.onclick({stopPropagation:function(){}});
  assert.equal(menu.menu.children[0].disabled,false);
  assert.equal(menu.menu.children[0].children[1].textContent,"تعديل");
  assert.equal(beforeOpen,2);
  assert.equal(typeof menu.menu._closeMenu,"function");
});

test("menu closes back into its wrapper and ignores items without callbacks",function(){
  const loaded=load();
  const menu=loaded.view.create({items:[{label:"غير صالح"},{label:"رد",onSelect:function(){}}]});
  assert.equal(menu.menu.children.length,1);
  menu.trigger.onclick({stopPropagation:function(){}});
  assert.equal(menu.menu.parentElement.tag,"body");
  menu.close();
  assert.equal(menu.menu.parentElement,menu.container);
  assert.equal(menu.trigger.getAttribute("aria-expanded"),"false");
  assert.equal(menu.menu.style.position,"");
  assert.equal(menu.menu.style.zIndex,"");
});

test("factory rejects missing browser dependencies",function(){
  const context=vm.createContext({console:console});
  vm.runInContext(source,context);
  assert.throws(function(){context.BizmindMessageOptionsPresentation.create({document:{createElement:function(){}}});},/requires document and window/);
});

test("application retains action and eligibility ownership outside the presentation module",function(){
  ["toggleMessageStar","beginReply","toggleMessagePin","canUnpin","canEditMessage","beginEditMessage","deleteMessage","replyPrivatelyToGroupMessage","openMessageEditHistory"].forEach(function(token){
    assert.ok(html.includes(token),token+" must remain in the application layer");
  });
  assert.doesNotMatch(source,/supabaseClient|toggleMessageStar|toggleMessagePin|canEditMessage|deleteMessage|replyPrivatelyToGroupMessage|openMessageEditHistory/);
});
