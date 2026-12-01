import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html"),source=read("../modules/message-options-presentation.js"),worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json")),inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));
function element(tag){
 const classes=new Set();
 let className="";
 return {tag,get className(){return className},set className(value){className=String(value);classes.clear();className.split(/\s+/).filter(Boolean).forEach(v=>classes.add(v))},textContent:"",attributes:{},children:[],style:{},dataset:{},parentElement:null,disabled:false,
  classList:{add(...x){x.forEach(v=>classes.add(v))},remove(...x){x.forEach(v=>classes.delete(v))},contains(x){return classes.has(x)}},
  append(...items){items.forEach(item=>{item.parentElement=this;this.children.push(item)})},
  addEventListener(type,fn){this["on"+type]=fn},setAttribute(k,v){this.attributes[k]=v},getAttribute(k){return this.attributes[k]??null},
  getBoundingClientRect(){return this.tag==="button"?{left:280,right:320,top:400,bottom:430,width:40,height:30}:{left:0,right:180,top:0,bottom:150,width:180,height:150}}
 };
}
function load(){
 const body=element("body"),document={body,documentElement:{dir:"rtl",clientWidth:360,clientHeight:640},createElement:element};
 const window={innerWidth:360,innerHeight:640};
 const context=vm.createContext({console});vm.runInContext(source,context);
 return {view:context.BizmindMessageOptionsPresentation.create({document,window}),document};
}
test("options presentation module is wired, contracted, inventoried and precached",()=>{
 assert.match(html,/getMessageOptionsPresentation\(\)\.create/);
 assert.ok(contracts.modules.some(x=>x.path==="modules/message-options-presentation.js"&&x.dependencyMode==="injected"));
 assert.ok(inventory.modules.includes("message-options-presentation.js"));
 assert.match(worker,/message-options-presentation\.js/);
 assert.match(worker,/CACHE_VERSION = "v60"/);
});
test("menu builds accessible options using textContent and delegates actions",()=>{
 const {view}=load();let called=0;
 const menu=view.create({items:[{label:"حذف",icon:"ph-trash",onSelect:()=>called++}]});
 assert.equal(menu.trigger.getAttribute?menu.trigger.getAttribute("aria-label"):menu.trigger.attributes["aria-label"],"خيارات الرسالة");
 assert.equal(menu.menu.attributes.role,"menu");
 const option=menu.menu.children[0];assert.equal(option.children[1].textContent,"حذف");
 option.onclick({stopPropagation(){}});
 assert.equal(called,1);assert.ok(menu.menu.classList.contains("hidden"));
});
test("opening refreshes dynamic disabled state, positions menu and closes sibling menus through callback",()=>{
 const {view,document}=load();let before=0,allowed=false;
 const menu=view.create({items:[{label:"تعديل",icon:"ph-pencil-simple",disabled:true,getState:()=>({disabled:!allowed,label:allowed?"تعديل":"انتهت مهلة التعديل"}),onSelect:()=>{}}],onBeforeOpen:()=>before++});
 menu.trigger.onclick({stopPropagation(){}});
 assert.equal(before,1);assert.equal(menu.menu.children[0].disabled,true);
 assert.equal(menu.menu.children[0].children[1].textContent,"انتهت مهلة التعديل");
 assert.equal(menu.menu.parentElement,document.body);
 assert.equal(menu.trigger.attributes["aria-expanded"],"true");
 allowed=true;menu.trigger.onclick({stopPropagation(){}});menu.trigger.onclick({stopPropagation(){}});
 assert.equal(menu.menu.children[0].disabled,false);
 assert.equal(menu.menu.children[0].children[1].textContent,"تعديل");
 assert.equal(before,2);
 assert.equal(typeof menu.menu._closeMenu,"function","reopened menus remain closable by sibling menus");
});
test("menu closes back into its wrapper and missing action callbacks are ignored",()=>{
 const {view}=load();const menu=view.create({items:[{label:"invalid"},{label:"رد",onSelect:()=>{}}]});
 menu.trigger.onclick({stopPropagation(){}});
 assert.equal(menu.menu.parentElement.tag,"body");
 menu.close();
 assert.equal(menu.menu.parentElement,menu.container);
 assert.equal(menu.trigger.attributes["aria-expanded"],"false");
 assert.equal(menu.menu.style.position,"");
});
test("factory rejects missing browser dependencies",()=>{
 const context=vm.createContext({console});vm.runInContext(source,context);
 assert.throws(()=>context.BizmindMessageOptionsPresentation.create({document:{createElement:()=>({})}}),/requires document and window/);
});
