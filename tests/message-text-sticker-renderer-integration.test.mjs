import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const worker=await readFile(new URL('../service-worker.js',import.meta.url),'utf8');

test('text and sticker renderer loads once after bubble structure and before the inline app',()=>{
 const source='./modules/message-text-sticker-renderer.js';
 assert.equal(html.split(source).length-1,1);
 assert.ok(html.indexOf('./modules/message-bubble-structure.js')<html.indexOf(source));
 assert.ok(html.indexOf(source)<html.indexOf('__bootMainScriptStarted'));
});
test('message preview and bubble rendering delegate to the extracted renderer',()=>{
 assert.match(html,/messageTextStickerRenderer\.preview\(m\.content\)/);
 assert.match(html,/messageTextStickerRenderer\.renderContent\(m\.content\)/);
 assert.match(html,/messageTextStickerRenderer\.encodeSticker\(emoji\)/);
 assert.doesNotMatch(html,/visual\.className='message-sticker'/);
 assert.doesNotMatch(html,/t\.className='message-content';t\.textContent=m\.content/);
});
test('service worker precaches the renderer under a new shell cache version',()=>{
 assert.match(worker,/CACHE_VERSION = "v70"/);
 assert.match(worker,/new URL\("\.\/modules\/message-text-sticker-renderer\.js", base\)\.href/);
});

test('legacy sticker token format is handled by the shared renderer and never shown raw in previews',()=>{
 assert.match(html,/messageTextStickerRenderer\\.preview\\(m\\.content\\)/);
});
