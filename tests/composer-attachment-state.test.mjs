import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const moduleSource=read("../modules/composer-attachment-state.js");
const html=read("../index.html");
const template=read("../index.template.html");
const worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function load(state={attachment:null,voiceDuration:0}){
  const context=vm.createContext({});
  vm.runInContext(moduleSource,context,{filename:"composer-attachment-state.js"});
  return {owner:context.BizmindComposerAttachmentState.create({state}),state};
}

test("composer attachment owner is loaded, precached, and registered in architecture contracts",()=>{
  for(const source of [html,template]){
    assert.match(source,/<script src="\.\/modules\/composer-attachment-state\.js"><\/script>/);
    assert.match(source,/BizmindComposerAttachmentState\.create\(\{state\}\)/);
    assert.match(source,/composerAttachmentState\.getFile\(\)/);
    assert.doesNotMatch(source,/state\.(?:attachment|voiceDuration)\s*=/);
    assert.doesNotMatch(source,/state\.(?:attachment|voiceDuration)(?![\w])/);
  }
  assert.match(worker,/new URL\("\.\/modules\/composer-attachment-state\.js", base\)\.href/);
  assert.ok(contracts.modules.some(item=>item.path==="modules/composer-attachment-state.js"&&item.dependencyMode==="injected"));
  assert.ok(inventory.modules.includes("composer-attachment-state.js"));
});

test("setting a file owns its metadata and increments a stable revision",()=>{
  const {owner,state}=load();
  const file={name:"proof.pdf",size:42};
  const snap=owner.set(file,19);
  assert.equal(owner.getFile(),file);
  assert.equal(owner.getVoiceDuration(),19);
  assert.equal(state.attachment,file);
  assert.equal(state.voiceDuration,19);
  assert.equal(owner.isCurrent(snap),true);
});

test("clearing a draft clears file and voice metadata and invalidates prior snapshots",()=>{
  const {owner,state}=load();
  const first=owner.set({name:"voice.webm"},73);
  assert.equal(owner.clear(),true);
  assert.equal(owner.getFile(),null);
  assert.equal(owner.getVoiceDuration(),0);
  assert.equal(state.attachment,null);
  assert.equal(state.voiceDuration,0);
  assert.equal(owner.isCurrent(first),false);
});

test("an old UI clear action cannot remove a replacement attachment",()=>{
  const {owner}=load();
  const oldFile={name:"old.pdf"},newFile={name:"new.pdf"};
  owner.set(oldFile);
  assert.equal(owner.clear(oldFile),true);
  owner.set(newFile);
  assert.equal(owner.clear(oldFile),false);
  assert.equal(owner.getFile(),newFile);
});

test("a stale send snapshot cannot clear a newly selected attachment",()=>{
  const {owner}=load();
  const first=owner.set({name:"first.pdf"});
  owner.set({name:"second.pdf"});
  assert.equal(owner.clearIfCurrent(first),false);
  assert.equal(owner.getFile().name,"second.pdf");
});

test("factory rejects missing Core state and invalid attachment values",()=>{
  const context=vm.createContext({});
  vm.runInContext(moduleSource,context);
  assert.throws(()=>context.BizmindComposerAttachmentState.create(),/requires Core state/);
  const {owner}=load();
  assert.throws(()=>owner.set("not-a-file"),/File-like object/);
});
