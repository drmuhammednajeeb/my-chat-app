import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import RealtimeService from "../services/realtime-service.js";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html"), templateHtml = read("../index.template.html"), source = read("../modules/user-directory-view-controller.js");
const worker = read("../service-worker.js"), contracts = JSON.parse(read("../docs/module-dependency-contracts.json"));
function loadApi() { const context = vm.createContext({ console }); vm.runInContext(source, context); return context.BizmindUserDirectoryView; }
function element(tag = "div") {
  const classes = new Set();
  return { tagName:tag.toUpperCase(),children:[],attributes:{},style:{},listeners:{},
    classList:{add(v){classes.add(v)},remove(v){classes.delete(v)},contains(v){return classes.has(v)},toggle(v,f){const n=f===undefined?!classes.has(v):!!f;if(n)classes.add(v);else classes.delete(v);return n}},
    append(...x){this.children.push(...x)},replaceChildren(...x){this.children=[...x]},setAttribute(k,v){this.attributes[k]=String(v)},
    addEventListener(k,f){(this.listeners[k]||=[]).push(f)},dispatch(k,e={}){for(const f of this.listeners[k]||[])f({...e,stopPropagation(){}})},
    querySelector(){return null},textContent:"",innerHTML:"",value:"",disabled:false,hidden:false };
}
function harness() {
  const elements={directoryList:element(),directorySummary:element(),loadMoreUsers:element("button")};
  const state={user:{id:"viewer-1"},sidebarView:"users",directoryUsers:[],directoryLoading:false,directoryHasMore:false};
  let criteria={search:"",filter:"all"};
  const document={createElement:tag=>element(tag),createTextNode:text=>({textContent:text})};
  const warnings=[],opened=[];
  const client={channels:[],removed:[],channel(name,config){const ch={name,config,handlers:{},tracked:[],on(type,filter,fn){this.handlers[type+":"+filter.event]=fn;return this},subscribe(fn){this.statusHandler=fn;return this},presenceState(){return this.presence||{}},async track(value){this.tracked.push(value);return{error:null}}};this.channels.push(ch);return ch},removeChannel(ch){this.removed.push(ch);return Promise.resolve("ok")},auth:{async getSession(){return{data:{session:{access_token:"synthetic-"+state.user.id,user:{id:state.user.id}}},error:null}}},realtime:{async setAuth(){}}};
  const realtimeService=RealtimeService.create({supabaseClient:client});
  const controller=loadApi().create({state,document,supabaseClient:client,realtimeService,$:id=>elements[id],getDirectorySnapshot:()=>({users:state.directoryUsers,loading:state.directoryLoading,hasMore:state.directoryHasMore}),getDirectoryCriteria:()=>criteria,renderAvatar:(target,p)=>{target.profileId=p.id},formatDirectoryMembershipNumber:v=>"FORMATTED-"+v,directoryMembershipDigits:v=>/^\d+$/.test(v)?v:"",openDirectConversation:(p,b)=>opened.push([p,b]),console:{warn:(...a)=>warnings.push(a)}});
  return {controller,state,document,elements,client,realtimeService,opened,warnings,setCriteria:value=>{criteria=value},getDirectoryCriteria:()=>criteria};
}
test("view module is injected, ordered after data controller and registered in architecture contracts",()=>{
  assert.equal(typeof loadApi().create,"function");
  assert.doesNotMatch(source,/state\.(?:onlineUsers|presenceChannel|directorySearch|directoryFilter|directorySearchTimer)/);
  assert.doesNotMatch(source,/state\.(?:directoryUsers|directoryLoading|directoryHasMore)/);
  assert.doesNotMatch(html,/state\.(?:onlineUsers|presenceChannel)/);
  assert.doesNotMatch(templateHtml,/state\.(?:onlineUsers|presenceChannel)/);
  assert.match(source,/UserDirectoryViewController requires state, snapshot, Supabase, realtime, document and selector dependencies/);
  assert.ok(html.indexOf("./modules/user-directory-view-controller.js")>html.indexOf("./modules/user-directory-data-controller.js"));
  assert.match(html,/function renderDirectory\(\)\{return window\.BizmindUserDirectoryViewController\?\.renderDirectory\(\)\}/);
  assert.match(html,/function startPresence\(\)\{return window\.BizmindUserDirectoryViewController\?\.startPresence\(\)\}/);
  assert.match(html,/function stopPresence\(\)\{return window\.BizmindUserDirectoryViewController\?\.stopPresence\(\)\}/);
  assert.equal(contracts.modules.find(x=>x.path==="modules/user-directory-view-controller.js")?.loadOrder,53);
  assert.match(worker,/new URL\("\.\/modules\/user-directory-view-controller\.js", base\)\.href/);
  assert.match(worker,/CACHE_VERSION = "v125"/);
});
test("directory rendering preserves presence ordering and verified membership formatting",async()=>{
  const h=harness();h.state.directoryUsers=[{id:"offline",username:"z-user",display_name:"زيد"},{id:"online",username:"a-user",display_name:"أحمد",membership_number:"971000000001",membership_number_verified:true}];await h.controller.startPresence();const presence=h.client.channels[0];presence.presence={online:[{user_id:"online"}]};presence.handlers["presence:sync"]();h.controller.renderDirectory();
  const [first,second]=h.elements.directoryList.children;
  assert.equal(first.children[1].children[0].textContent,"أحمد");assert.equal(first.children[2].textContent,"متصل الآن");
  assert.equal(first.children[1].children[2].children[2].textContent,"FORMATTED-971000000001");assert.equal(second.children[2].textContent,"غير متصل");
  assert.match(h.elements.directorySummary.textContent,/1 متصل الآن/);
});
test("directory message action delegates to the guarded direct-conversation callback",()=>{
  const h=harness(),profile={id:"member-1",username:"member",display_name:"عضو"};h.state.directoryUsers=[profile];h.controller.renderDirectory();
  const action=h.elements.directoryList.children[0].children[3];action.onclick();assert.equal(h.opened.length,1);assert.equal(h.opened[0][0],profile);assert.equal(h.opened[0][1],action);
});
test("empty directory state distinguishes membership-number and name searches",()=>{
  const h=harness();h.setCriteria({search:"971000000001",filter:"all"});h.controller.renderDirectory();assert.match(h.elements.directoryList.children[0].textContent,/رقم العضوية/);
  h.setCriteria({search:"محمد",filter:"all"});h.controller.renderDirectory();assert.match(h.elements.directoryList.children[0].textContent,/تطابق/);
});
test("presence subscription tracks current user and sync updates online IDs",async()=>{
  const h=harness();assert.equal(await h.controller.startPresence(),true);const ch=h.client.channels[0];assert.equal(ch.name,"online-users");assert.equal(ch.config.config.presence.key,"viewer-1");
  assert.equal(await h.controller.startPresence(),false);await ch.statusHandler("SUBSCRIBED");assert.equal(ch.tracked.length,1);assert.equal(ch.tracked[0].user_id,"viewer-1");
  ch.presence={viewer:[{user_id:"member-1"},{user_id:"member-2"}]};ch.handlers["presence:sync"]();assert.deepEqual([...h.controller.getOnlineUserIds()].sort(),["member-1","member-2"]);
});

test("presence snapshots are defensive and cannot mutate the owner's private Set",async()=>{
  const h=harness();await h.controller.startPresence();const ch=h.client.channels[0];
  ch.presence={member:[{user_id:"member-1"}]};ch.handlers["presence:sync"]();
  const snapshot=h.controller.getOnlineUserIds();snapshot.add("forged-member");snapshot.clear();
  assert.equal(h.controller.isOnline("member-1"),true);
  assert.equal(h.controller.isOnline("forged-member"),false);
  assert.deepEqual([...h.controller.getOnlineUserIds()],["member-1"]);
});

test("presence errors clear online state and refresh online-only view",async()=>{
  const h=harness();h.setCriteria({search:"",filter:"online"});let loads=0;
  const controller=loadApi().create({state:h.state,getDirectorySnapshot:()=>({users:[],loading:false,hasMore:false}),getDirectoryCriteria:h.getDirectoryCriteria,document:h.document,supabaseClient:h.client,realtimeService:h.realtimeService,$:id=>h.elements[id],loadDirectory:()=>loads++});
  await controller.startPresence();const channel=h.client.channels[0];channel.presence={member:[{user_id:"member-1"}]};channel.handlers["presence:sync"]();channel.statusHandler("CHANNEL_ERROR");assert.equal(controller.getOnlineUserIds().size,0);assert.equal(loads,2);
});
test("presence cleanup detaches channel and stale callbacks cannot mutate state",async()=>{
  const h=harness();await h.controller.startPresence();const ch=h.client.channels[0];const stopped=h.controller.stopPresence();assert.equal(typeof stopped.then,"function");await stopped;
  assert.deepEqual(h.client.removed,[ch]);assert.equal(h.controller.getOnlineUserIds().size,0);ch.presence={stale:[{user_id:"stale-user"}]};
  ch.handlers["presence:sync"]();assert.equal(h.controller.getOnlineUserIds().size,0);
});
test("view module owns presentation and presence, not profile query or sign-out authorization",()=>{
  assert.doesNotMatch(source,/\.from\(["']profiles["']\)|\.select\(/);
  assert.match(html,/function loadDirectory\(reset=true\)\{return window\.BizmindUserDirectoryDataController\?\.loadDirectory\(reset\)\}/);
  assert.match(html,/stopPresence/);
  assert.match(html,/diagLog\('auth-signed-out'\)/);
  assert.doesNotMatch(html,/if\(state\.presenceChannel\)\{supabaseClient\.removeChannel/);
});

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

test("presence start coalesces concurrent requests for the same account",async()=>{
  const h=harness(), pending=deferred();let subscriptions=0;
  const channel=h.client.channel("online-users",{config:{presence:{key:"viewer-1"}}});
  const service={subscribe(options){subscriptions++;options.configure(channel);return pending.promise},release:async()=>true};
  const controller=loadApi().create({state:h.state,getDirectorySnapshot:()=>({users:[],loading:false,hasMore:false}),document:h.document,supabaseClient:h.client,realtimeService:service,$:id=>h.elements[id]});
  const first=controller.startPresence(),second=controller.startPresence();
  assert.equal(subscriptions,1);
  pending.resolve({channel,release:async()=>true});
  assert.equal(await first,true);assert.equal(await second,true);
});

test("stopping a pending presence subscription invalidates its late completion",async()=>{
  const h=harness(), pending=deferred(), releases=[];
  const service={subscribe(options){return pending.promise.then(handle=>{options.configure(handle.channel);return handle})},release:async key=>{releases.push(typeof key==="string"?key:key?.key);return true}};
  const controller=loadApi().create({state:h.state,getDirectorySnapshot:()=>({users:[],loading:false,hasMore:false}),document:h.document,supabaseClient:h.client,realtimeService:service,$:id=>h.elements[id]});
  const starting=controller.startPresence();
  await controller.stopPresence();
  const channel=h.client.channel("online-users",{config:{config:{presence:{key:"viewer-1"}}}});
  pending.resolve({key:"presence:viewer-1",channel,release:async()=>true});
  assert.equal(await starting,false);
  assert.equal(controller.getOnlineUserIds().size,0);
  assert.deepEqual(releases,["presence:viewer-1","presence:viewer-1"]);
});

test("presence subscription is replaced when the authenticated account changes",async()=>{
  const h=harness();
  await h.controller.startPresence();
  const oldChannel=h.client.channels[0];
  h.state.user={id:"viewer-2"};
  assert.equal(await h.controller.startPresence(),true);
  const newChannel=h.client.channels[1];
  assert.equal(h.client.removed.includes(oldChannel),true);
  oldChannel.presence={old:[{user_id:"stale-member"}]};
  oldChannel.handlers["presence:sync"]();
  assert.equal(h.controller.getOnlineUserIds().has("stale-member"),false);
  await newChannel.statusHandler("SUBSCRIBED");
  assert.equal(newChannel.tracked[0].user_id,"viewer-2");
  assert.equal(Object.hasOwn(h.state,"presenceChannel"),false);
});

test("presence stop clears online users and stale track completion cannot warn or mutate",async()=>{
  const h=harness(), track=deferred(), warnings=[];
  const channel=h.client.channel("online-users",{config:{config:{presence:{key:"viewer-1"}}}});
  channel.track=()=>track.promise;
  const service={
    async subscribe(options){options.configure(channel);const handle={key:options.key,channel};options.onStatus("SUBSCRIBED",handle);return handle},
    async release(){return true}
  };
  const controller=loadApi().create({state:h.state,getDirectorySnapshot:()=>({users:[],loading:false,hasMore:false}),document:h.document,supabaseClient:h.client,realtimeService:service,$:id=>h.elements[id],console:{warn:(...a)=>warnings.push(a)}});
  await controller.startPresence();
  const stopped=controller.stopPresence();
  track.resolve({error:new Error("late failure")});
  await stopped;
  await Promise.resolve();
  assert.equal(controller.getOnlineUserIds().size,0);
  assert.equal(warnings.length,0);
});
