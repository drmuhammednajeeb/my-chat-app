import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const html=read('../index.html'),source=read('../modules/custom-lists-view.js'),controller=read('../modules/custom-lists-controller.js'),worker=read('../service-worker.js');
const contracts=JSON.parse(read('../docs/module-dependency-contracts.json')),inventory=JSON.parse(read('../docs/architecture-safety-module-inventory.json'));
class Element{
 constructor(){this.children=[];this.parentElement=null;this.textContent='';this.className='';this.type='';this.title='';this.checked=false;this.hidden=false;this.attributes={};this.style={};this.classes=new Set();this.classList={toggle:(name,force)=>{const on=force===undefined?!this.classes.has(name):!!force;if(on)this.classes.add(name);else this.classes.delete(name);return on},contains:name=>this.classes.has(name),add:name=>this.classes.add(name),remove:name=>this.classes.delete(name)}}
 setAttribute(name,value){this.attributes[name]=String(value)}
 focus(){this.focused=true}
 contains(node){return node===this||this.children.some(child=>child.contains?.(node)||child===node)}
 append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node)}}
 replaceChildren(...nodes){this.children=[];this.append(...nodes)}
}
function setup(overrides={}){
 const ids=['customListsPanel','customListsItems','customListsToggle','customListsCurrent','customListBody'];const elements=Object.fromEntries(ids.map(id=>[id,new Element()]));
 const state={sidebarView:'chats',customLists:[],chatListItems:new Map(),active:{id:'c1'},...overrides};
 const criteria={activeListId:overrides.activeListId??null};
 const getConversationCriteria=()=>Object.freeze({...criteria});
 const setConversationCriteria=patch=>{Object.assign(criteria,patch);return true};
 elements.customListsItems.hidden=true;
 const calls={render:0,manage:[],toggle:[],create:0};const sandbox={window:{},document:{createElement:()=>new Element(),addEventListener(){}},Object,Set,Map,Array,String,Number,Promise};
 vm.runInNewContext(source,sandbox);
 const view=sandbox.window.BizmindCustomListsView.create({state,document:sandbox.document,$:id=>elements[id],renderConversations:()=>calls.render++,getConversationCriteria,setConversationCriteria,manageCustomList:x=>calls.manage.push(x),toggleConversationInList:(id,on)=>calls.toggle.push([id,on]),createCustomList:async()=>{calls.create++}});
 return {view,state,elements,calls,criteria};
}
test('view and controller are wired, inventoried, contracted and precached',()=>{
 assert.match(html,/getCustomListsController\(\)\.renderLists\(\)/);assert.match(html,/getCustomListsController\(\)\.openPicker\(\)/);
 assert.match(html,/modules\/custom-lists-view\.js/);assert.match(html,/modules\/custom-lists-controller\.js/);
 assert.match(worker,/custom-lists-view\.js/);assert.match(worker,/custom-lists-controller\.js/);assert.match(worker,/CACHE_VERSION = "v113"/);
 assert.ok(contracts.modules.some(x=>x.path==='modules/custom-lists-view.js'&&x.loadOrder===46&&x.dependencyMode==='injected'));
 assert.ok(contracts.modules.some(x=>x.path==='modules/custom-lists-controller.js'&&x.loadOrder===45&&x.dependencyMode==='injected'));
 assert.ok(inventory.modules.includes('custom-lists-view.js'));assert.ok(inventory.modules.includes('custom-lists-controller.js'));
});
test('sidebar list view preserves all, favorites, selection and manage callbacks',()=>{
 const h=setup({customLists:[{id:'l1',name:'العمل'}]});h.view.renderLists();assert.equal(h.elements.customListsItems.children.length,3);assert.equal(h.elements.customListsCurrent.textContent,'قوائمي: الكل');
 h.elements.customListsItems.children[0].onclick();assert.equal(h.criteria.activeListId,null);assert.equal(h.calls.render,1);
 h.elements.customListsItems.children[1].onclick();assert.equal(h.criteria.activeListId,'__favorites__');assert.equal(h.calls.render,2);
 h.elements.customListsItems.children[2].children[0].onclick();assert.equal(h.criteria.activeListId,'l1');assert.equal(h.calls.render,3);
 h.elements.customListsItems.children[2].children[1].onclick();assert.equal(h.calls.manage[0].id,'l1');
});
test('dropdown opens with accessible state and closes after choosing a list',()=>{
 const h=setup({customLists:[{id:'l1',name:'العمل'}]});h.view.renderLists();
 h.elements.customListsToggle.onclick({stopPropagation(){}});assert.equal(h.elements.customListsItems.hidden,false);assert.equal(h.elements.customListsToggle.attributes['aria-expanded'],'true');
 h.elements.customListsItems.children[2].children[0].onclick();assert.equal(h.elements.customListsItems.hidden,true);assert.equal(h.elements.customListsToggle.attributes['aria-expanded'],'false');assert.equal(h.elements.customListsCurrent.textContent,'قوائمي: العمل');
});
test('sidebar panel hides outside supported views without destroying list state',()=>{
 const h=setup({sidebarView:'directory',customLists:[{id:'l1',name:'العمل'}]});h.view.renderLists();
 assert.equal(h.elements.customListsPanel.classList.contains('hidden'),true);assert.equal(h.elements.customListsItems.children.length,0);assert.equal(h.state.customLists.length,1);
});
test('picker reflects current conversation membership and delegates changes',()=>{
 const h=setup({customLists:[{id:'l1',name:'العمل'},{id:'l2',name:'الفريق'}],chatListItems:new Map([['c1',new Set(['l2'])]])});
 h.view.renderPicker();const options=h.elements.customListBody.children;assert.equal(options.length,3);
 assert.equal(options[0].children[0].checked,false);assert.equal(options[1].children[0].checked,true);
 options[0].children[0].onchange();assert.deepEqual(h.calls.toggle[0],['l1',false]);
});
test('empty picker offers list creation and rerenders after creation',async()=>{
 const h=setup();h.view.renderPicker();assert.equal(h.elements.customListBody.children.length,2);
 await h.elements.customListBody.children[1].onclick();assert.equal(h.calls.create,1);
});
test('view stays presentation-only while the controller owns persistence',()=>{
 assert.doesNotMatch(source,/supabaseClient|\.from\(|\.insert\(|\.delete\(|\.update\(/);
 assert.match(controller,/supabaseClient\.from\('chat_lists'\)/);assert.match(controller,/supabaseClient\.from\('chat_list_items'\)/);
 assert.match(html,/async function loadCustomLists/);assert.match(html,/async function toggleConversationInList/);
});
test('custom list editor remains in-app and deletion explicitly preserves conversations',()=>{
 assert.match(controller,/function ensureEditor\(/);assert.match(controller,/function openEditor\(/);assert.match(controller,/async function confirmDelete\(/);
 assert.doesNotMatch(controller,/\bprompt\s*\(/);assert.doesNotMatch(controller,/\bconfirm\s*\(/);
 assert.match(controller,/custom-list-editor-modal/);assert.match(controller,/لن تُحذف أي محادثة/);
});
