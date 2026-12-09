import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../modules/auth-light.css', import.meta.url), 'utf8');

test('light-theme authentication card uses a readable dark-surface palette', () => {
  assert.match(css, /html\.light\s+#auth\s+\.auth-card\s*\{/);
  assert.match(css, /--text:\s*#f4f7fb/i);
  assert.match(css, /--muted:\s*#c1cad5/i);
});

test('light-theme authentication fields retain readable input contrast', () => {
  assert.match(css, /html\.light\s+#auth\s+\.auth-card\s+\.field[\s\S]*?color:\s*#172033/i);
  assert.match(css, /\.auth-card\s+\.field::placeholder[\s\S]*?color:\s*#596579/i);
});

test('light-theme authentication tabs and recovery links have explicit foreground colors', () => {
  assert.match(css, /\.auth-card\s+\.tabs\s+button[\s\S]*?color:\s*#344054/i);
  assert.match(css, /\.auth-card\s+\.reset-password-link[\s\S]*?color:\s*#35c5a4/i);
});
