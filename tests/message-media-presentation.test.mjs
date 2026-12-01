import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = path => readFile(new URL(path, import.meta.url), "utf8");
const html = await read("../index.html"), worker = await read("../service-worker.js");
const contracts = JSON.parse(await read("../docs/module-dependency-contracts.json"));
const inventory = JSON.parse(await read("../docs/architecture-safety-module-inventory.json"));
const workflow = await read("../.github/workflows/module-dependency-contracts.yml");
test("media module is loaded once and delegated without moving signed URL ownership",()=>{
 assert.equal(html.split('./modules/message-media-presentation.js').length-1,1);
 assert.match(html,/getMessageMediaPresentation\(\)\.renderMedia\(bubble/);
 assert.match(html,/storage\.from\('chat-media'\)\.createSignedUrl/);
 assert.match(html,/voiceMessagePlayer\.createPlayer/);
});
test("media module is registered in dependency and architecture contracts",()=>{
 assert.ok(contracts.modules.some(x=>x.path==="modules/message-media-presentation.js"&&x.loadOrder===24&&x.dependencyMode==="injected"));
 assert.ok(inventory.modules.includes("message-media-presentation.js"));
});
test("media module is included in service worker precache and test workflow",()=>{
 assert.match(worker,/CACHE_VERSION = "v60"/);
 assert.match(worker,/message-media-presentation\.js/);
 assert.match(workflow,/message-media-presentation\.test\.mjs/);
});
