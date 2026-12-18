import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../conversation-menu-ux.js', import.meta.url), 'utf8');

test('conversation menu observer does not watch mutations produced by its own rendering', () => {
  assert.match(source, /observer\.observe\(menu, \{ subtree: true, attributes: true, attributeFilter: \['class'\] \}\)/);
  assert.doesNotMatch(source, /observer\.observe\(menu, \{[^}]*childList:\s*true/);
  assert.match(source, /function setTextIfChanged\(element, value\)[\s\S]*?element\.textContent !== value[\s\S]*?element\.textContent = value/);
});

test('conversation menu mutation callback is protected against re-entrant apply calls', () => {
  assert.match(source, /new MutationObserver\(\(\) => \{\s*if \(!applying\) apply\(\);\s*\}\)/);
  assert.match(source, /if \(applying\) return;/);
});
