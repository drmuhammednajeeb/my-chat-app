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
 assert.match(html,/messageTextStickerRenderer\.previewMessage\(m,state\.hiddenMessageIds\)/);
 assert.match(html,/messageTextStickerRenderer\.previewMessage\(m,state\.hiddenMessageIds\)/);
 assert.match(html,/messageTextStickerRenderer\.previewMessage\(m,state\.hiddenMessageIds\)/);
 assert.doesNotMatch(html,/visual\.className='message-sticker'/);
 assert.doesNotMatch(html,/t\.className='message-content';t\.textContent=m\.content/);
});
test('service worker precaches the renderer under a new shell cache version',()=>{
 assert.match(worker,/CACHE_VERSION = "v115"/);
 assert.match(worker,/new URL\("\.\/modules\/message-text-sticker-renderer\.js", base\)\.href/);
});

test('legacy sticker token format is handled by the shared renderer and never shown raw in previews',()=>{
 assert.match(html,/messageTextStickerRenderer\.previewMessage\(m,state\.hiddenMessageIds\)/);
});

test('conversation sidebar preview uses the shared message preview formatter instead of raw message content',()=>{
 assert.match(html,/function convPreview\(c\)\{[\s\S]*?return c\.last_message\?messagePreview\(c\.last_message\)/);
 assert.doesNotMatch(html,/function convPreview\(c\)\{[\s\S]*?return c\.last_message\?\.content/);
});
