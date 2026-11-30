import test from 'node:test';
import assert from 'node:assert/strict';
import { routeChangedPaths } from '../scripts/ci-test-routing.mjs';

test('documentation-only scope safely routes without runtime suite',()=>{
 assert.equal(routeChangedPaths(['docs/guide.md','README.md']).mode,'docs-only');
});
test('theme-only scope selects theme contracts',()=>{
 const r=routeChangedPaths(['app.css','modules/audio-player.css']);
 assert.equal(r.mode,'theme');
 assert.ok(r.tests.includes('tests/visual-contrast-theme.test.mjs'));
});
test('PWA-only scope selects lifecycle checks',()=>{
 assert.equal(routeChangedPaths(['service-worker.js','manifest.json']).mode,'pwa');
});
test('mixed or unclassified scope falls back to full suite',()=>{
 assert.equal(routeChangedPaths(['modules/auth.js','index.html']).mode,'full');
 assert.equal(routeChangedPaths(['tests/message-lifecycle.test.mjs']).mode,'full');
 assert.equal(routeChangedPaths([]).mode,'full');
});
