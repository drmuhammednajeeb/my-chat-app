import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html"),source=read("../modules/message-content-presentation.js"),worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json")),inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));
function fakeNode(tag){return {tag,className:"",textContent:"",attributes:{},children:[],setAttribute(k,v){this.attributes[k]=v},append(...nodes){this.children.push(...nodes)}}}
function load(){const context=vm.createContext({console});vm.runInContext(source,context);return context.BizmindMessageContentPresentation.create({document:{createElement:fakeNode},decodeSticker:content=>content.startsWith("sticker:")?content.slice(8):null})}
test("content presentation is wired, contracted and precached",()=>{assert.match(html,/getMessageContentPresentation\(\)\.renderContent/);assert.ok(contracts.modules.some(x=>x.path==="modules/message-content-presentation.js"&&x.dependencyMode==="injected"));assert.ok(inventory.modules.includes("message-content-presentation.js"));assert.match(worker,/message-content-presentation\.js/)});
test("normal message content uses textContent and stable class",()=>{const view=load(),bubble=fakeNode("bubble");const node=view.renderContent(bubble,{content:"<script>alert(1)</script>"});assert.equal(node.className,"message-content");assert.equal(node.textContent,"<script>alert(1)</script>");assert.equal(bubble.children[0],node)});
test("sticker presentation uses accessible visual node",()=>{const view=load(),bubble=fakeNode("bubble");const node=view.renderContent(bubble,{content:"sticker:🙂"});assert.equal(node.className,"message-sticker");assert.equal(node.textContent,"🙂");assert.equal(node.attributes.role,"img");assert.equal(node.attributes["aria-label"],"ملصق")});
test("empty content is a no-op and missing dependencies fail",()=>{assert.equal(load().renderContent(fakeNode("bubble"),{}),null);const context=vm.createContext({console});vm.runInContext(source,context);assert.throws(()=>context.BizmindMessageContentPresentation.create({document:{createElement:fakeNode}}),/requires document and decodeSticker/)});
