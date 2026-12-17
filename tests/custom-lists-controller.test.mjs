import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../modules/custom-lists-controller.js',import.meta.url),'utf8');
function makeController({state,rows={},client,viewCalls={}}={}){
 const runtimeState=state||{user:{id:'u1'},customLists:[],chatListItems:new Map(),active:{id:'c1'}};
 const criteria={activeListId:'missing'};
 const getConversationCriteria=()=>Object.freeze({...criteria});
 const setConversationCriteria=patch=>{Object.assign(criteria,patch);return true};
 const calls={render:0,picker:0,toast:[],...viewCalls};
 const database=client||{from(table){const result={data:rows[table]||[],error:null};const q={select(){return q},eq(){return q},order(){return q},insert(){return q},update(){return q},delete(){return q},upsert(){return q},single(){return Promise.resolve({data:{id:'created',name:'New',sort_order:0},error:null})},then(resolve,reject){return Promise.resolve(result).then(resolve,reject)}};return q}};
 const window={requestAnimationFrame:fn=>fn()};
 const elements={};
 const $=id=>elements[id]||null;
 const sandbox={window,console,Date,Map,Set,Object,Array,String,Promise};
 vm.runInNewContext(source,sandbox);
 const customListsView={create(options){calls.viewOptions=options;return {renderLists(){calls.render++},renderPicker(){calls.picker++}}}};
 const controller=sandbox.window.BizmindCustomListsController.create({state:runtimeState,supabaseClient:database,document:{},window,$,toast:message=>calls.toast.push(message),renderConversations:()=>calls.render++,ensureGroupModal(){},customListsView,getConversationCriteria,setConversationCriteria});
 return {controller,state:runtimeState,calls,database,elements,criteria};
}
test('controller requires explicit dependencies',()=>{
 const sandbox={window:{},console};vm.runInNewContext(source,sandbox);
 assert.throws(()=>sandbox.window.BizmindCustomListsController.create({}),/requires state/);
});
test('loads user lists and maps conversation membership without retaining stale selection',async()=>{
 const h=makeController({rows:{chat_lists:[{id:'l1',name:'Work',sort_order:0}],chat_list_items:[{list_id:'l1',conversation_id:'c1'},{list_id:'l1',conversation_id:'c2'}]}});
 assert.equal(await h.controller.loadLists(),true);
 assert.deepEqual(Array.from(h.state.customLists,x=>x.id),['l1']);
 assert.deepEqual(Array.from(h.state.chatListItems.get('c1')),['l1']);
 assert.equal(h.criteria.activeListId,null);assert.equal(h.calls.render,1);
});
test('does not hydrate data after the authenticated account changes during loading',async()=>{
 let resolveLists,resolveItems;
 const client={from(table){const q={select(){return q},eq(){return q},order(){return q},then(resolve){return new Promise(done=>{if(table==='chat_lists')resolveLists=()=>done(resolve({data:[{id:'foreign',name:'Foreign'}],error:null}));else resolveItems=()=>done(resolve({data:[],error:null}))})}};return q}};
 const state={user:{id:'u1'},customLists:[{id:'existing',name:'Existing'}],chatListItems:new Map(),activeListId:null};
 const h=makeController({state,client});const pending=h.controller.loadLists();
 await Promise.resolve();state.user={id:'u2'};resolveLists();resolveItems();assert.equal(await pending,false);
 assert.equal(state.customLists[0].id,'existing');
});
test('membership updates use the authenticated user and update local state only after success',async()=>{
 const operations=[];
 const client={from(table){let op='select',filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},order(){return q},upsert(row,opts){op='upsert';operations.push({table,op,row,opts});return q},delete(){op='delete';return q},then(resolve){operations.push({table,op,filters});return Promise.resolve({data:null,error:null}).then(resolve)}};return q}};
 const h=makeController({client,rows:{}});h.state.customLists=[{id:'l1',name:'Work'}];
 assert.equal(await h.controller.toggleConversation('l1',true),true);
 assert.equal(h.state.chatListItems.get('c1').has('l1'),true);
 assert.equal(operations[0].row.user_id,'u1');assert.equal(operations[0].opts.onConflict,'user_id,list_id,conversation_id');
 assert.equal(await h.controller.toggleConversation('l1',false),true);
 assert.equal(h.state.chatListItems.get('c1').has('l1'),false);
});
test('membership mutation refuses a list outside the loaded account state',async()=>{
 const h=makeController();assert.equal(await h.controller.toggleConversation('not-owned',true),false);
 assert.deepEqual(h.calls.toast,['القائمة غير متاحة']);
});

function deferredQuery() {
 let resolve;
 const promise=new Promise(done=>{resolve=done});
 const query={select(){return query},eq(){return query},order(){return query},then(onFulfilled,onRejected){return promise.then(onFulfilled,onRejected)}};
 return {query,resolve};
}

function deferredResult() {
 let resolve;
 const promise=new Promise(done=>{resolve=done});
 const query={select(){return query},eq(){return query},order(){return query},upsert(){return query},delete(){return query},then(a,b){return promise.then(a,b)}};
 return {query,resolve};
}
test('the newest same-account list load wins when overlapping requests resolve out of order',async()=>{
 const pending={chat_lists:[],chat_list_items:[]};
 const client={from(table){const request=deferredQuery();pending[table].push(request);return request.query}};
 const state={user:{id:'u1'},customLists:[{id:'initial',name:'Initial'}],chatListItems:new Map(),activeListId:null};
 const h=makeController({state,client});
 const older=h.controller.loadLists();
 const newer=h.controller.loadLists();
 assert.equal(pending.chat_lists.length,2);
 assert.equal(pending.chat_list_items.length,2);

 pending.chat_lists[1].resolve({data:[{id:'newer',name:'Newer',sort_order:0}],error:null});
 pending.chat_list_items[1].resolve({data:[{list_id:'newer-list',conversation_id:'newer-conversation'}],error:null});
 assert.equal(await newer,true);
 assert.deepEqual(Array.from(state.customLists,row=>row.id),['newer']);
 assert.deepEqual(Array.from(state.chatListItems.get('newer-conversation')),['newer-list']);

 pending.chat_lists[0].resolve({data:[{id:'older',name:'Older',sort_order:0}],error:null});
 pending.chat_list_items[0].resolve({data:[{list_id:'older-list',conversation_id:'older-conversation'}],error:null});
 assert.equal(await older,false);
 assert.deepEqual(Array.from(state.customLists,row=>row.id),['newer']);
 assert.equal(state.chatListItems.has('older-conversation'),false);
 assert.equal(h.calls.render,1);
});

test('same-account sign-out and relogin invalidates a pending custom-list snapshot',async()=>{
 let resolveLists,resolveItems;
 const client={from(table){const q={select(){return q},eq(){return q},order(){return q},then(resolve){return new Promise(done=>{if(table==='chat_lists')resolveLists=()=>done(resolve({data:[{id:'late',name:'Late'}],error:null}));else resolveItems=()=>done(resolve({data:[{list_id:'late',conversation_id:'c1'}],error:null}))})}};return q}};
 const state={user:{id:'u1'},customLists:[{id:'keep',name:'Keep'}],chatListItems:new Map([['c1',new Set(['keep'])]]),activeListId:null};
 const h=makeController({state,client}),pending=h.controller.loadLists();
 await Promise.resolve();h.controller.reset();state.user={id:'u1'};resolveLists();resolveItems();
 assert.equal(await pending,false);assert.equal(state.customLists[0].id,'keep');assert.equal(state.chatListItems.get('c1').has('keep'),true);
});
test('late custom-list membership write cannot mutate the relogged session',async()=>{
 const pending=deferredResult(),client={from(){return pending.query}};
 const h=makeController({client});h.state.customLists=[{id:'l1',name:'Work'}];
 const request=h.controller.toggleConversation('l1',true);
 h.controller.reset();h.state.user={id:'u1'};
 pending.resolve({data:null,error:null});
 assert.equal(await request,false);assert.equal(h.state.chatListItems.has('c1'),false);assert.deepEqual(h.calls.toast,[]);
});
test('controller exposes a session reset that invalidates pending operations',()=>{
 const h=makeController();assert.equal(h.controller.reset(),true);assert.equal(typeof h.controller.reset,'function');
});
