import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
const here=path.dirname(fileURLToPath(import.meta.url));
const source=fs.readFileSync(path.join(here,"../modules/user-directory-data-controller.js"),"utf8");
const templateSource=fs.readFileSync(path.join(here,"../index.template.html"),"utf8");
const assembledSource=fs.readFileSync(path.join(here,"../index.html"),"utf8");
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done});return{promise,resolve}}
function harness(searchDirectoryPage,getOnlineUserIds=()=>new Set(["online-member"])){
 const elements={loadMoreUsers:{disabled:false,textContent:"",classList:{add(){},toggle(){}}},directoryList:{replaceChildren(){},append(){}},directorySummary:{textContent:""}};
 const state={user:{id:"account-A"},sidebarView:"users"};
 const window={},sandbox={window,console,Date,Set,Map,Array,Number,String,Object,JSON,Math,Promise};
 vm.runInNewContext(source,sandbox,{filename:"user-directory-data-controller.js"});
 const controller=window.BizmindUserDirectoryData.create({state,getDirectoryCriteria:()=>({search:"",filter:"all"}),getOnlineUserIds,directoryService:{searchDirectoryPage},$:id=>elements[id],showListSkeleton(){},renderDirectory(){},recordPerf(){},performance:{now:()=>0},document:{createElement:()=>({className:"",textContent:""})},console:{error(){}}});
 return{state,controller};
}
test("sign-out reset invalidates an in-flight directory response and clears private rows",async()=>{
 const pending=deferred(),{controller}=harness(()=>pending.promise),loading=controller.loadDirectory(true);
 assert.equal(controller.getSnapshot().loading,true);controller.reset();
 assert.equal(controller.getSnapshot().users.length,0);assert.equal(controller.getSnapshot().loading,false);
 pending.resolve({data:[{id:"stale-account-A-row"}],error:null});await loading;
 assert.equal(controller.getSnapshot().users.length,0);assert.equal(controller.getSnapshot().loading,false);
});
test("directory response is discarded when authenticated account changes",async()=>{
 const pending=deferred(),{state,controller}=harness(()=>pending.promise),loading=controller.loadDirectory(true);
 state.user={id:"account-B"};pending.resolve({data:[{id:"account-A-private-row"}],error:null});await loading;
 assert.equal(controller.getSnapshot().users.length,0);assert.equal(controller.getSnapshot().loading,false);
});
test("profile merges update only matching rows inside the directory owner",async()=>{
 const {controller}=harness(async()=>({data:[{id:"member-1",display_name:"Old name",username:"member"},{id:"member-2",display_name:"Keep unchanged"}],error:null}));
 await controller.loadDirectory(true);assert.equal(controller.mergeProfile({id:"member-1",display_name:"Updated name"}),true);
 const rows=controller.getSnapshot().users;assert.equal(rows.length,2);assert.equal(rows[0].display_name,"Updated name");assert.equal(rows[0].username,"member");assert.equal(rows[1].display_name,"Keep unchanged");
 assert.equal(controller.mergeProfile({id:"unknown-member"}),false);assert.equal(controller.mergeProfile(null),false);
});
test("directory state is private and snapshots return defensive row copies",async()=>{
 const {state,controller}=harness(async()=>({data:[{id:"private"}],error:null}));await controller.loadDirectory(true);
 const snapshot=controller.getSnapshot();assert.equal(Object.hasOwn(state,"directoryUsers"),false);assert.equal(Object.hasOwn(state,"directoryLoading"),false);
 assert.throws(()=>{snapshot.users[0].id="tampered";},TypeError);snapshot.users.push({id:"injected"});
 assert.equal(controller.getSnapshot().users[0].id,"private");assert.equal(controller.getSnapshot().users.length,1);
});
test("Core profile realtime handlers do not write directory data directly",()=>{
 for(const [name,html] of [["template",templateSource],["assembled",assembledSource]]){
  assert.doesNotMatch(html,/state[.]directory(?:Users|Loading|RequestId|Offset|HasMore|Search|Filter|SearchTimer)[ ]*=/,name+" must not write directory data directly");
  assert.doesNotMatch(html,/directorySearch:[ ]*["\x27]|directoryFilter:[ ]*["\x27]|directorySearchTimer:/,name+" must not initialize List Pane directory criteria in Core");
  assert.match(html,/BizmindUserDirectoryDataController[?][.]mergeProfile[(]updated[)]/,name+" must use the directory owner");
 }
});
test("directory queries use the defensive presence snapshot provider",async()=>{
 let received=null;const source=new Set(["online-member"]);
 const {controller}=harness(async args=>{received=args.onlineIds;return{data:[],error:null}},()=>new Set(source));
 await controller.loadDirectory(true);assert.ok(received instanceof Set);assert.deepEqual([...received],["online-member"]);
 received.add("forged-member");assert.deepEqual([...source],["online-member"]);
});
