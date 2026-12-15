import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../modules/message-timeline-store.js',import.meta.url),'utf8');
const sandbox={Date,Map,Set,Array,Number,String,Object};sandbox.window=sandbox;vm.runInNewContext(source,sandbox);
const create=sandbox.BizmindMessageTimelineStore.create;
const compare=(a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||String(a.id).localeCompare(String(b.id));
const revisionNewer=(a,b)=>Math.max(...[a.updated_at,a.edited_at,a.deleted_at].map(v=>Date.parse(v||'')).filter(Number.isFinite),Date.parse(a.created_at)||0)>=Math.max(...[b.updated_at,b.edited_at,b.deleted_at].map(v=>Date.parse(v||'')).filter(Number.isFinite),Date.parse(b.created_at)||0);
const row=(id,created_at,extra={})=>({id,conversation_id:'c1',created_at,...extra});
function fixture(messages=[]){const state={active:{id:'c1'},messages};return{state,store:create({state,compare,isRevisionNewer:revisionNewer})};}
test('replace sorts chronologically and deduplicates identifiers',()=>{const h=fixture();const rows=h.store.replace([row('b','2026-01-02'),row('a','2026-01-01'),row('b','2026-01-02',{content:'latest'})]);assert.deepEqual(Array.from(rows,x=>x.id),['a','b']);assert.equal(rows[1].content,'latest');});
test('upsert inserts, accepts newer revisions, and rejects stale revisions',()=>{const h=fixture([row('m1','2026-01-01',{content:'old'})]);assert.equal(h.store.upsert(row('m1','2026-01-01',{content:'new',updated_at:'2026-01-01T00:05:00Z'})),true);assert.equal(h.store.find('m1').content,'new');assert.equal(h.store.upsert(row('m1','2026-01-01',{content:'stale'})),false);assert.equal(h.store.upsert(row('m2','2026-01-02')),true);assert.deepEqual(Array.from(h.state.messages,x=>x.id),['m1','m2']);});
test('upsert and merge reject rows from another active conversation',()=>{const h=fixture();assert.equal(h.store.upsert({...row('x','2026-01-01'),conversation_id:'c2'}),false);assert.deepEqual(Array.from(h.store.merge([row('ok','2026-01-01'),{...row('bad','2026-01-02'),conversation_id:'c2'}]),x=>x.id),['ok']);});
test('merge preserves newer realtime revisions over stale fetch results',()=>{const h=fixture([row('m1','2026-01-01',{content:'realtime',updated_at:'2026-01-01T00:10:00Z'})]);const rows=h.store.merge([row('m1','2026-01-01',{content:'stale'}),row('m2','2026-01-02')]);assert.equal(rows.find(x=>x.id==='m1').content,'realtime');assert.deepEqual(Array.from(rows,x=>x.id),['m1','m2']);});
test('remove and clear are idempotent',()=>{const h=fixture([row('m1','2026-01-01')]);assert.equal(h.store.remove('m1'),true);assert.equal(h.store.remove('m1'),false);h.store.clear();assert.deepEqual(Array.from(h.state.messages),[]);});
test('restore reinstates the exact pre-commit snapshot after a failed render',()=>{
 const h=fixture([row('before','2026-01-01')]);
 const snapshot=h.state.messages;
 h.store.replace([row('after','2026-01-02')]);
 assert.notEqual(h.state.messages,snapshot);
 assert.equal(h.store.restore(snapshot),snapshot);
 assert.equal(h.state.messages,snapshot);
 assert.deepEqual(Array.from(h.state.messages,x=>x.id),['before']);
});
