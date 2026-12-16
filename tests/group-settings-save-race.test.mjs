import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const ownerSource = await readFile(new URL('../modules/group-settings-state.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const template = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');
function extractFunction(name, input = html) {
  const marker = 'function ' + name + '('; let start = input.indexOf(marker);
  assert.notEqual(start, -1, 'missing function: ' + name);
  if (input.slice(0, start).endsWith('async ')) start -= 6;
  const open = input.indexOf('{', start); let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < input.length; i++) { const ch=input[i], next=input[i+1];
    if(lineComment){if(ch==='\\n')lineComment=false;continue;} if(blockComment){if(ch==='*'&&next==='/'){blockComment=false;i++;}continue;}
    if(quote){if(escaped){escaped=false;continue;}if(ch==='\\\\'){escaped=true;continue;}if(ch===quote)quote=null;continue;}
    if(ch==='/'&&next==='/'){lineComment=true;i++;continue;}if(ch==='/'&&next==='*'){blockComment=true;i++;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){quote=ch;continue;}if(ch==='{')depth++;if(ch==='}'&&--depth===0)return input.slice(start,i+1);
  } throw new Error('unbalanced function: '+name);
}
function harness({pendingResponse,pendingRead}={}) {
  const state={active:{id:'group-a',type:'group'},user:{id:'user-a'},conversationOpenVersion:4,groupSettings:{conversation_id:'group-a',only_admins_can_send:false,disappearing_seconds:0,theme_color:'default'}};
  const ownerContext=vm.createContext({});ownerContext.window=ownerContext;vm.runInContext(ownerSource,ownerContext);const groupSettingsState=ownerContext.BizmindGroupSettingsState.create();
  groupSettingsState.set(state.groupSettings);Object.defineProperty(state,'groupSettings',{get:()=>groupSettingsState.get(),set:value=>{if(value==null)groupSettingsState.clear();else groupSettingsState.set(value)}});
  const payloads=[],calls={theme:0,permission:0,toast:[],errors:[],reads:0};
  const permissions={admin:true};
  let resolveWrite;
  const supabaseClient={from(table){assert.equal(table,'conversation_group_settings');return {upsert(row){payloads.push({...row});this.row=row;return this;},select(){return this;},eq(){return this;},single(){return pendingResponse||Promise.resolve({data:{...this.row},error:null});},maybeSingle(){calls.reads++;return pendingRead||Promise.resolve({data:{...state.groupSettings},error:null});}};}};
  const context=vm.createContext({state,supabaseClient,isGroupAdmin:()=>permissions.admin,applyGroupTheme(){calls.theme++;},updateGroupComposerPermission(){calls.permission++;},toast(message){calls.toast.push(message);},console:{error(error){calls.errors.push(error);},warn(){}},groupSettingsState});
  const save=vm.runInContext('('+extractFunction('saveGroupSettings')+')',context);
  const load=vm.runInContext('('+extractFunction('loadGroupSettings')+')',context);
  return {state,payloads,calls,context,permissions,save,load,groupSettingsState};
}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}

test('a completed save cannot write settings into a different active conversation', async()=>{
 const pending=deferred(),h=harness({pendingResponse:pending.promise});const operation=h.save({theme_color:'blue'});await Promise.resolve();await Promise.resolve();
 assert.equal(h.payloads[0].conversation_id,'group-a');h.state.active={id:'group-b',type:'group'};h.state.conversationOpenVersion=5;h.state.groupSettings={conversation_id:'group-b',theme_color:'rose'};
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});assert.equal(await operation,false);
 assert.deepEqual(h.state.groupSettings,{conversation_id:'group-b',theme_color:'rose'});assert.equal(h.calls.theme,0);assert.equal(h.calls.permission,0);assert.equal(h.calls.toast.includes('تم حفظ إعدادات المجموعة'),false);
});

test('concurrent saves for one group are serialized and the later patch includes the prior committed change',async()=>{
 const h=harness();const first=h.save({theme_color:'blue'}),second=h.save({only_admins_can_send:true});assert.equal(await first,true);assert.equal(await second,true);
 assert.equal(h.payloads.length,2);assert.equal(h.payloads[0].theme_color,'blue');assert.equal(h.payloads[1].theme_color,'blue');assert.equal(h.payloads[1].only_admins_can_send,true);
 assert.equal(h.state.groupSettings.theme_color,'blue');assert.equal(h.state.groupSettings.only_admins_can_send,true);
});

test('a realtime revision invalidates an older pending save response',async()=>{
 const pending=deferred(),h=harness({pendingResponse:pending.promise});const operation=h.save({theme_color:'blue'});await Promise.resolve();await Promise.resolve();
 h.groupSettingsState.invalidate();h.state.groupSettings={conversation_id:'group-a',theme_color:'emerald'};
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});assert.equal(await operation,false);assert.equal(h.state.groupSettings.theme_color,'emerald');assert.equal(h.calls.theme,0);
});

test('group settings load waits for a pending write and rejects invalidated reads',async()=>{
 const h=harness(),pending=deferred();h.groupSettingsState.enqueueSave('group-a',()=>pending.promise);const operation=h.load('group-a',4,'user-a');await Promise.resolve();assert.equal(h.calls.reads,0);pending.resolve(true);assert.equal(await operation,undefined);assert.equal(h.calls.reads,1);assert.equal(h.state.groupSettings.conversation_id,'group-a');
 assert.ok(extractFunction('loadGroupSettings').includes('groupSettingsState.isCurrentLoad(token)'));
});


test('a save response is rejected if the actor loses admin permission while the request is pending',async()=>{
 const pending=deferred(),h=harness({pendingResponse:pending.promise});const operation=h.save({only_admins_can_send:true});await Promise.resolve();await Promise.resolve();
 h.permissions.admin=false;pending.resolve({data:{conversation_id:'group-a',only_admins_can_send:true},error:null});
 assert.equal(await operation,false);assert.equal(h.state.groupSettings.only_admins_can_send,false);assert.equal(h.calls.permission,0);assert.equal(h.calls.toast.includes('تم حفظ إعدادات المجموعة'),false);
});

test('a save response is rejected after the authenticated user session changes',async()=>{
 const pending=deferred(),h=harness({pendingResponse:pending.promise});const operation=h.save({theme_color:'blue'});await Promise.resolve();await Promise.resolve();
 h.state.user={id:'user-b'};h.state.conversationOpenVersion++;
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});
 assert.equal(await operation,false);assert.equal(h.state.groupSettings.theme_color,'default');assert.equal(h.calls.theme,0);
});

test('a settings read cannot apply after the active conversation changes',async()=>{
 const pending=deferred(),h=harness({pendingRead:pending.promise});const operation=h.load('group-a',4,'user-a');await Promise.resolve();
 await Promise.resolve();await Promise.resolve();assert.equal(h.calls.reads,1);h.state.active={id:'group-b',type:'group'};h.state.conversationOpenVersion=5;
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});await operation;
 assert.equal(h.state.groupSettings.conversation_id,'group-a');assert.equal(h.state.groupSettings.theme_color,'default');assert.equal(h.calls.theme,0);
});

test('a realtime update invalidates a pending settings read before it can overwrite the newer value',async()=>{
 const pending=deferred(),h=harness({pendingRead:pending.promise});const operation=h.load('group-a',4,'user-a');await new Promise(resolve=>setTimeout(resolve,0));assert.equal(h.calls.reads,1);
 h.groupSettingsState.set({conversation_id:'group-a',theme_color:'emerald'});
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});await operation;
 assert.equal(h.state.groupSettings.theme_color,'emerald');assert.equal(h.calls.theme,0);
});

test('session reset invalidates a pending save even when the same account signs in again',async()=>{
 const pending=deferred(),h=harness({pendingResponse:pending.promise});const operation=h.save({theme_color:'blue'});await Promise.resolve();await Promise.resolve();
 h.groupSettingsState.reset();h.state.user={id:'user-a'};h.state.conversationOpenVersion++;
 pending.resolve({data:{conversation_id:'group-a',theme_color:'blue'},error:null});
 assert.equal(await operation,false);assert.equal(h.state.groupSettings,null);assert.equal(h.calls.theme,0);
});

test('both HTML sources use identical guarded group-settings functions and invalidate stale reads on realtime updates',()=>{
 for(const source of [html,template]){
  assert.ok(extractFunction('loadGroupSettings',source).includes('groupSettingsState.isCurrentLoad(token)'));
  assert.ok(extractFunction('saveGroupSettings',source).includes('groupSettingsState.isCurrentWrite(token)'));
  const start=source.indexOf('table:\'conversation_group_settings\'');
  assert.ok(source.includes('groupSettingsState.set(p.new);'));
 }
 assert.equal(extractFunction('saveGroupSettings',html),extractFunction('saveGroupSettings',template));
 assert.equal(extractFunction('loadGroupSettings',html),extractFunction('loadGroupSettings',template));
 assert.equal((html.match(/groupSettingsRevision|groupSettingsLoadRequestId|groupSettingsSaveQueues/g)||[]).length,0);
 assert.equal((template.match(/groupSettingsRevision|groupSettingsLoadRequestId|groupSettingsSaveQueues/g)||[]).length,0);
 assert.equal((html.match(/groupSettingsRevision|groupSettingsLoadRequestId|groupSettingsSaveQueues/g)||[]).length,0);
 assert.equal((template.match(/groupSettingsRevision|groupSettingsLoadRequestId|groupSettingsSaveQueues/g)||[]).length,0);
 for(const source of [html,template]){
  assert.ok(source.includes("check.onchange=async()=>{if(!await saveGroupSettings({only_admins_can_send:check.checked})&&isCurrentHistory())await openGroupManagement()}"));
  assert.ok(source.includes("select.onchange=async()=>{if(!await saveGroupSettings({disappearing_seconds:Number(select.value)})&&isCurrentHistory())await openGroupManagement()}"));
  assert.ok(source.includes("else if(isCurrentHistory())await openGroupManagement()"));
 }
});
