import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../conversation-menu-ux.js', import.meta.url), 'utf8');

test('conversation menu rendering is event-driven and does not install a mutation observer', () => {
  assert.doesNotMatch(source, /MutationObserver/);
  assert.match(source, /function setTextIfChanged\(element, value\)[\s\S]*?element\.textContent !== value[\s\S]*?element\.textContent = value/);
  assert.match(source, /trigger\.addEventListener\('click', \(\) => \{[\s\S]*?apply\(\);/);
});

test('conversation menu updates are reconciled after the existing application updater', () => {
  assert.match(source, /const result = current\.apply\(this, args\);\s*apply\(\);\s*return result;/);
  assert.match(source, /if \(applying\) return;/);
});
