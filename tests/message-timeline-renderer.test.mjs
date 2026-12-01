import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-timeline-renderer.js', import.meta.url), 'utf8');
const sandbox = { Date, Map, Array, String, Object };
vm.runInNewContext(source, sandbox, { filename: 'message-timeline-renderer.js' });

class Node {
  constructor(className = '') { this.className = className; this.dataset = {}; this.textContent = ''; }
  get classList() { return { contains: name => this.className.split(/\s+/).includes(name) }; }
}
class Area {
  constructor(children = []) { this.children = children; this.replaceCalls = 0; }
  querySelectorAll(selector) { assert.equal(selector, ':scope > .message'); return this.children.filter(node => node.classList.contains('message')); }
  replaceChildren(...nodes) { this.replaceCalls += 1; this.children = nodes; }
}
function setup() { return sandbox.BizmindMessageTimelineRenderer.create({ document: { createElement: () => new Node() } }); }
function message(id, at, day) { const n = new Node('message'); n.dataset.messageId = id; n.dataset.createdAt = at; n.dataset.day = day; return n; }
function divider(day) { const n = new Node('day-divider'); n.dataset.day = day; n.textContent = day; return n; }

test('sorts messages chronologically with a stable ID tie-break and groups day dividers', () => {
  const renderer = setup(), later = message('m2','2026-11-10T10:02:00Z','Tue');
  const tieB = message('b','2026-11-10T10:01:00Z','Tue'), tieA = message('a','2026-11-10T10:01:00Z','Tue');
  const next = message('m3','2026-11-11T08:00:00Z','Wed'), oldDivider = divider('Tue');
  const area = new Area([later,oldDivider,tieB,tieA,next]);
  assert.equal(renderer.reconcile(area),true);
  assert.deepEqual(area.children.filter(n=>n.classList.contains('message')).map(n=>n.dataset.messageId),['a','b','m2','m3']);
  const days=area.children.filter(n=>n.classList.contains('day-divider'));
  assert.deepEqual(days.map(n=>n.dataset.day),['Tue','Wed']);
  assert.equal(days[0],oldDivider);
  assert.ok(area.children.indexOf(days[0])<area.children.indexOf(tieA));
  assert.ok(area.children.indexOf(days[1])<area.children.indexOf(next));
});

test('preserves fixed non-message nodes before the grouped message rows', () => {
  const renderer=setup(), status=new Node('welcome'), loader=new Node('messages-history-loader');
  const row=message('m1','2026-11-10T10:00:00Z','Tue'), area=new Area([row,loader,status]);
  renderer.reconcile(area);
  assert.deepEqual(area.children.slice(0,2),[loader,status]);
  assert.equal(area.children.at(-1),row);
});

test('is idempotent and avoids replacing an already-correct timeline', () => {
  const renderer=setup(), day=divider('Tue'), row=message('m1','2026-11-10T10:00:00Z','Tue');
  const area=new Area([day,row]);
  assert.equal(renderer.reconcile(area),false);
  assert.equal(area.replaceCalls,0);
  assert.equal(area.children[0],day);
  assert.equal(area.children[1],row);
});

test('deduplicates day dividers while reusing the first existing divider', () => {
  const renderer=setup(), first=divider('Tue'), duplicate=divider('Tue');
  const area=new Area([first,message('m1','2026-11-10T10:00:00Z','Tue'),duplicate]);
  renderer.reconcile(area);
  assert.equal(area.children.filter(n=>n.classList.contains('day-divider')).length,1);
  assert.equal(area.children[0],first);
  assert.equal(area.children.includes(duplicate),false);
});

test('handles empty timelines and missing areas', () => {
  const renderer=setup(), welcome=new Node('welcome'), area=new Area([welcome,divider('stale')]);
  assert.equal(renderer.reconcile(area),true);
  assert.deepEqual(area.children.map(n=>n.className),['welcome']);
  assert.equal(renderer.reconcile(null),false);
});

test('requires injected document and exposes an immutable narrow facade', () => {
  assert.throws(()=>sandbox.BizmindMessageTimelineRenderer.create({}),/requires document/);
  const renderer=setup();
  assert.equal(Object.isFrozen(renderer),true);
  assert.deepEqual(Object.keys(renderer),['reconcile']);
});
