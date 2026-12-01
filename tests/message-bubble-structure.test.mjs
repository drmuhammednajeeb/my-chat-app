import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-bubble-structure.js', import.meta.url), 'utf8');
const sandbox = { Object, String };
vm.runInNewContext(source, sandbox, { filename: 'message-bubble-structure.js' });

class Node {
  constructor(tag) { this.tagName=tag; this.className=''; this.dataset={}; this.textContent=''; this.children=[]; }
  append(...nodes) { this.children.push(...nodes); }
}
const documentRef={createElement:tag=>new Node(tag)};
const setup=()=>sandbox.BizmindMessageBubbleStructure.create({document:documentRef});
const message=(id,sender_id,deleted_at=null)=>({id,sender_id,created_at:'2026-12-01T12:00:00Z',deleted_at});

test('creates stable row and bubble structure with injected document',()=>{
 const factory=setup(), result=factory.build({message:message('m1','u1'),currentUserId:'u1',day:'Tue',conversationType:'direct'});
 assert.equal(result.row.tagName,'article');
 assert.equal(result.row.className,'message mine');
 assert.deepEqual(result.row.dataset,{day:'Tue',messageId:'m1',createdAt:'2026-12-01T12:00:00Z'});
 assert.equal(result.bubble.tagName,'div');
 assert.equal(result.bubble.className,'bubble');
 assert.deepEqual(result.row.children,[]);
 assert.ok(Object.isFrozen(result));
});

test('adds sender label only for incoming group/channel messages',()=>{
 const factory=setup(),group=factory.build({message:message('g1','u2'),currentUserId:'u1',day:'Wed',conversationType:'group',senderName:'Sender'});
 assert.equal(group.row.children.length,1);
 assert.equal(group.row.children[0].className,'sender');
 assert.equal(group.row.children[0].textContent,'Sender');
 const direct=factory.build({message:message('d1','u2'),currentUserId:'u1',day:'Wed',conversationType:'direct',senderName:'Sender'});
 assert.equal(direct.row.children.length,0);
 const channel=factory.build({message:message('c1','u2'),currentUserId:'u1',day:'Wed',conversationType:'channel'});
 assert.equal(channel.row.children[0].textContent,'عضو');
});

test('marks deleted bubbles without rendering content and requires message identity',()=>{
 const deleted=setup().build({message:message('m2','u2','2026-12-01'),currentUserId:'u1',day:'Thu',conversationType:'direct'});
 assert.equal(deleted.bubble.className,'bubble deleted');
 assert.throws(()=>setup().build({message:null}),/requires message.id/);
});

test('requires injected document and exposes immutable narrow facade',()=>{
 assert.throws(()=>sandbox.BizmindMessageBubbleStructure.create({}),/requires document/);
 const facade=setup();
 assert.deepEqual(Object.keys(facade),['build']);
 assert.ok(Object.isFrozen(facade));
});
