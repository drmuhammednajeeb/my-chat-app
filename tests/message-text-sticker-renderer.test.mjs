import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-text-sticker-renderer.js', import.meta.url), 'utf8');
const sandbox = { Object, String, TypeError, Event: class { constructor(type, options) { this.type = type; this.options = options; } } };
vm.runInNewContext(source, sandbox, { filename: 'message-text-sticker-renderer.js' });

class Node {
  constructor(tag) { this.tagName=tag; this.className=''; this.textContent=''; this.attributes={}; }
  setAttribute(name, value) { this.attributes[name]=value; }
}
const documentRef={createElement:tag=>new Node(tag)};
const setup=()=>sandbox.BizmindMessageTextStickerRenderer.create({document:documentRef});

test('exposes a frozen narrow API and immutable supported sticker catalog',()=>{
 const renderer=setup();
 assert.ok(Object.isFrozen(renderer));
 assert.ok(Object.isFrozen(renderer.stickers));
 assert.deepEqual(Object.keys(renderer),['stickers','encodeSticker','decodeSticker','sanitizeComposerValue','restoreComposerValue','sanitizeComposerInput','setComposerSticker','getComposerContent','clearComposerSticker','previewMessage','renderContent','preview']);
 assert.equal(renderer.stickers.length,24);
});
test('encodes and decodes only supported sticker tokens',()=>{
 const renderer=setup();
 assert.equal(renderer.encodeSticker('❤️'),'[[bizmind-sticker:❤️]]');
 assert.equal(renderer.decodeSticker('[[bizmind-sticker:❤️]]'),'❤️');
 assert.equal(renderer.decodeSticker('[[bizmind-sticker:unknown]]'),null);
 assert.equal(renderer.decodeSticker('prefix [[bizmind-sticker:❤️]]'),null);
 assert.equal(renderer.encodeSticker('unknown'),null);
});
test('renders stickers as accessible text nodes without HTML interpretation',()=>{
 const node=setup().renderContent('[[bizmind-sticker:🎉]]');
 assert.equal(node.className,'message-sticker');
 assert.equal(node.textContent,'🎉');
 assert.deepEqual(node.attributes,{role:'img','aria-label':'ملصق'});
});
test('renders ordinary content as textContent and preserves hostile markup literally',()=>{
 const node=setup().renderContent('<img src=x onerror=alert(1)>');
 assert.equal(node.className,'message-content');
 assert.equal(node.textContent,'<img src=x onerror=alert(1)>');
 assert.equal(node.attributes && Object.keys(node.attributes).length,0);
});
test('empty content is omitted and sticker previews remain consistent',()=>{
 const renderer=setup();
 assert.equal(renderer.renderContent(''),null);
 assert.equal(renderer.preview('[[bizmind-sticker:🔥]]'),'ملصق 🔥');
 assert.equal(renderer.preview('رسالة نصية'),null);
});
test('requires an injected document',()=>{
 assert.throws(()=>sandbox.BizmindMessageTextStickerRenderer.create({}),/requires document/);
});

test('decodes legacy sticker tokens used by earlier application versions',()=>{
 const renderer=setup();
 assert.equal(renderer.decodeSticker('[[😎:bizmind-sticker]]'),'😎');
 assert.equal(renderer.preview('[[😎:bizmind-sticker]]'),'ملصق 😎');
 const node=renderer.renderContent('[[😎:bizmind-sticker]]');
 assert.equal(node.className,'message-sticker');assert.equal(node.textContent,'😎');
});
test('never leaks malformed sticker markup into conversation previews',()=>{
 const renderer=setup();
 assert.equal(renderer.preview('[[unknown:bizmind-sticker]]'),'[ملصق]');
 assert.equal(renderer.renderContent('[[unknown:bizmind-sticker]]').textContent,'[ملصق]');
});


test('composer helpers keep internal sticker tokens out of the editable value', () => {
 const renderer=setup();
 const input={value:'',dataset:{}};
 renderer.restoreComposerValue(input,'[[bizmind-sticker:❤️]]');
 assert.equal(input.value,'❤️');
 assert.equal(input.dataset.bizmindStickerEmoji,'❤️');
 assert.equal(renderer.getComposerContent(input),'[[bizmind-sticker:❤️]]');
 input.value='ordinary text';
 renderer.sanitizeComposerInput(input);
 assert.equal(input.dataset.bizmindStickerEmoji,undefined);
 assert.equal(renderer.getComposerContent(input),'ordinary text');
 renderer.clearComposerSticker(input);
 assert.equal(input.dataset.bizmindStickerEmoji,undefined);
});

test('message previews hide deleted and hidden content and format stickers consistently',()=>{
 const renderer=setup();
 assert.equal(renderer.previewMessage(null,new Set()),'رسالة غير متاحة');
 assert.equal(renderer.previewMessage({id:'m1',content:'secret'},new Set(['m1'])),'رسالة مخفية لديك');
 assert.equal(renderer.previewMessage({id:'m1',deleted_at:'2026-12-18T00:00:00Z'},new Set()),'تم حذف هذه الرسالة');
 assert.equal(renderer.previewMessage({id:'m1',content:'[[bizmind-sticker:🔥]]'},new Set()),'ملصق 🔥');
 assert.equal(renderer.previewMessage({id:'m1',content:'hello'},new Set()),'hello');
});


test('composer sticker selection sets only the emoji and dispatches input', () => {
 const renderer=setup();
 const input={value:'',dataset:{},dispatchEvent(event){this.lastEvent=event;return true}};
 assert.equal(renderer.setComposerSticker(input,'❤️'),true);
 assert.equal(input.value,'❤️');
 assert.equal(input.dataset.bizmindStickerEmoji,'❤️');
 assert.equal(input.lastEvent.type,'input');
 assert.equal(input.lastEvent.options.bubbles,true);
 assert.equal(renderer.getComposerContent(input),'[[bizmind-sticker:❤️]]');
 assert.equal(renderer.setComposerSticker(input,'not-supported'),false);
});

test('defines the message preview helper exactly once', () => {
 assert.equal((source.match(/function previewMessage\s*\(/g) || []).length, 1);
});


test('plain-text previews truncate by Unicode code points to match server-side quote previews', () => {
 const renderer=setup();
 const content='😀'.repeat(181);
 assert.equal(renderer.previewMessage({id:'long-emoji',content},new Set()),'😀'.repeat(180));
 assert.equal(Array.from(renderer.previewMessage({id:'long-emoji',content},new Set())).length,180);
});
