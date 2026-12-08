import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source=readFileSync(new URL("../lazy-module-loader.js",import.meta.url),"utf8");
function harness(append){
 const scripts=[];
 const parent={appendChild(script){scripts.push(script);append?.(script,scripts.length);},};
 const window={document:{head:parent,createElement(){return {remove(){this.removed=true;}};}},
  setTimeout,clearTimeout};
 vm.runInNewContext(source,{window,Promise,Map,Object,Error,TypeError,Number,String});
 return {window,scripts,loader:window.BizmindLazyModuleLoader};
}
const publish=window=>{window.BizmindConversationSearch={searchConversationMessages(){return Promise.resolve({status:"ok",messages:[]});}};};

test("public loader facade is immutable",()=>{const h=harness();assert.equal(Object.isFrozen(h.loader),true);});
test("unknown names are rejected without creating a script",async()=>{
 const h=harness();await assert.rejects(h.loader.load("../arbitrary.js"),/Unknown lazy module/);assert.equal(h.scripts.length,0);
});
test("concurrent requests share one in-flight promise and one script",async()=>{
 let release;const h=harness(script=>{release=()=>{publish(h.window);script.onload();};});
 const first=h.loader.load("conversationSearch"),second=h.loader.load("conversationSearch");
 assert.equal(first,second);assert.equal(h.scripts.length,1);release();
 const api=await first;assert.equal(typeof api.searchConversationMessages,"function");
});
test("a load event without the expected facade is rejected and retried",async()=>{
 let count=0;const h=harness(script=>{count++;if(count===2)publish(h.window);queueMicrotask(()=>script.onload());});
 const api=await h.loader.load("conversationSearch");assert.equal(typeof api.searchConversationMessages,"function");assert.equal(count,2);
});
test("network errors retry once and then expose the facade",async()=>{
 let count=0;const h=harness(script=>{count++;queueMicrotask(()=>{if(count===1)script.onerror();else{publish(h.window);script.onload();}});});
 await h.loader.load("conversationSearch");assert.equal(count,2);
});
test("timeouts reject, clear the in-flight entry, and permit a later retry",async()=>{
 let count=0;const h=harness(script=>{count++;if(count===3){publish(h.window);queueMicrotask(()=>script.onload());}});
 await assert.rejects(h.loader.load("conversationSearch",{timeoutMs:5}),/after 2 attempts/);
 const api=await h.loader.load("conversationSearch");assert.equal(typeof api.searchConversationMessages,"function");assert.equal(count,3);
});
test("an already-ready facade avoids network insertion",async()=>{
 const h=harness();publish(h.window);const api=await h.loader.load("conversationSearch");
 assert.equal(typeof api.searchConversationMessages,"function");assert.equal(h.scripts.length,0);
});


test("app updater is allowlisted and resolves only after its start facade is available", async () => {
 let release;
 const h=harness(script=>{release=()=>{h.window.BizmindAppUpdater={start(){return Promise.resolve("started");}};script.onload();};});
 const first=h.loader.load("appUpdater");
 assert.equal(h.scripts.length,1);
 assert.match(h.scripts[0].src,/modules\/app-updater\.js$/);
 release();
 const api=await first;
 assert.equal(typeof api.start,"function");
 assert.equal(await api.start(),"started");
});
