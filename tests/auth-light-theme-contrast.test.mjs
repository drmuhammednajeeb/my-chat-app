import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../modules/auth-light.css', import.meta.url), 'utf8');

test('light-theme authentication card defines an isolated semantic dark-surface palette', () => {
  assert.match(css, /html\\.light\\s+#auth\\s+\\.auth-card\\s*\\{/);
  assert.match(css, /--auth-card-text:\\s*#f4f7fb/i);
  assert.match(css, /--auth-card-muted:\\s*#c1cad5/i);
  assert.match(css, /--text:\\s*var\\(--auth-card-text\\)/i);
  assert.match(css, /--muted:\\s*var\\(--auth-card-muted\\)/i);
});

test('light-theme authentication fields retain readable input contrast', () => {
  assert.match(css, /--auth-card-input-text:\\s*#172033/i);
  assert.match(css, /--auth-card-placeholder:\\s*#596579/i);
  assert.match(css, /\\.auth-card\\s+\\.field::placeholder[\\s\\S]*?color:\\s*var\\(--auth-card-placeholder\\)/i);
  assert.match(css, /\\.auth-card\\s+input\\.field[\\s\\S]*?color:\\s*var\\(--auth-card-input-text\\)/i);
});

test('light-theme authentication tabs and recovery links use scoped semantic colors', () => {
  assert.match(css, /--auth-card-tab-text:\\s*#344054/i);
  assert.match(css, /--auth-card-accent:\\s*#35c5a4/i);
  assert.match(css, /\\.auth-card\\s+\\.tabs\\s+button[\\s\\S]*?color:\\s*var\\(--auth-card-tab-text\\)/i);
  assert.match(css, /\\.auth-card\\s+\\.reset-password-link[\\s\\S]*?color:\\s*var\\(--auth-card-accent\\)/i);
});

test('light-theme authentication color declarations do not bypass the local semantic palette', () => {
  const block = css.slice(css.indexOf('/* Light-theme contrast repair'));
  const declarations = [...block.matchAll(/(?:^|[;{])\\s*(?:color|background(?:-color)?|border(?:-[\\w-]+)?-color|outline(?:-color)?|box-shadow|text-shadow|fill|stroke)\\s*:\\s*([^;{}]+)\\s*;/gmi)];
  assert.ok(declarations.every(([, value]) => !/#(?:[0-9a-f]{3,8})\\b|rgba?\\(|hsla?\\(/i.test(value),
    'UI color declarations must reference the scoped semantic tokens');
});
