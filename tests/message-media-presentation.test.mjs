import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
const html=read("../index.html"),source=read("../modules/message-media-presentation.js"),worker=read("../service-worker.js");
const contracts=JSON.parse(read("../docs/module-dependency-contracts.json")),inventory=JSON.parse(read("../docs/architecture-safety-module-inventory.json"));
function node(tag){return {tag,className:"",textContent:"",attributes:{},children:[],style:{},setAttribute(k,v){this.attributes[k]=v},append(...items){this.children.push(...items)}}}
function load(){const context=vm.createContext({console});vm.runInContext(source,context);return context.BizmindMessageMediaPresentation.create({document:{createElement:node}})}
test("media presentation module is wired, contracted and precached",()=>{assert.match(html,/getMessageMediaPresentation\(\)\.renderMedia/);assert.ok(contracts.modules.some(x=>x.path==="modules/message-media-presentation.js"&&x.dependencyMode==="injected"));assert.ok(inventory.modules.includes("message-media-presentation.js"));assert.match(worker,/message-media-presentation\.js/)});
test("images render lazy and lightbox callback receives source",()=>{const view=load(),bubble=node("bubble"),opened=[];const img=view.renderMedia(bubble,{attachmentType:"image/png",signedUrl:"https://signed/image",onOpenImage:src=>opened.push(src)});assert.equal(img.tag,"img");assert.equal(img.alt,"مرفق");assert.equal(img.loading,"lazy");img.onclick();assert.deepEqual(opened,["https://signed/image"])});
test("video and generic attachment use expected presentation",()=>{const view=load(),bubble=node("bubble");const video=view.renderMedia(bubble,{attachmentType:"video/mp4",signedUrl:"https://signed/video"});assert.equal(video.tag,"video");assert.equal(video.controls,true);assert.equal(video.preload,"metadata");const link=view.renderMedia(bubble,{attachmentType:"application/pdf",signedUrl:"https://signed/file"});assert.equal(link.textContent,"فتح المرفق");assert.equal(link.target,"_blank");assert.equal(link.rel,"noopener noreferrer")});
test("audio remains delegated and missing media inputs are a no-op",()=>{const view=load(),bubble=node("bubble");assert.equal(view.renderMedia(bubble,{attachmentType:"audio/ogg",signedUrl:"https://signed/audio"}),null);assert.equal(view.renderMedia(bubble,{attachmentType:"image/png"}),null)});
test("factory rejects missing document dependency",()=>{const context=vm.createContext({console});vm.runInContext(source,context);assert.throws(()=>context.BizmindMessageMediaPresentation.create({}),/requires document/)});
