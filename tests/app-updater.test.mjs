import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import updater from '../modules/app-updater.js';

test('compares numeric release components rather than lexical strings', () => {
  assert.equal(updater.compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(updater.compareVersions('2026.11.12.2', '2026.11.12.1'), 1);
  assert.equal(updater.compareVersions('2.0', '2.0.0'), 0);
  assert.equal(updater.compareVersions('1.2.0', '1.2.1'), -1);
});

test('page version and public release metadata stay in sync', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const metadata = JSON.parse(await readFile(new URL('../version.json', import.meta.url), 'utf8'));
  const pageVersion = html.match(/<meta name="app-version" content="([^"]+)">/);
  assert.ok(pageVersion);
  assert.equal(pageVersion[1], metadata.version);
});

test('service worker activation requires explicit user approval', async () => {
  const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.ok(source.includes('event.data.type === "SKIP_WAITING"'));
  assert.ok(!source.includes('await self.skipWaiting();'));
  assert.ok(source.includes('const CACHE_VERSION = "v100";'));
});

test('message render preparation loads before the main application script', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('./modules/message-render-preparation.js') < html.indexOf("'use strict';"));
  assert.ok(html.indexOf('./modules/message-lifecycle.js') < html.indexOf("'use strict';"));
  assert.equal(html.split('./modules/message-render-preparation.js').length - 1, 1);
});

test('waiting service workers do not force an update prompt when release metadata is unchanged', async () => {
  const source = await readFile(new URL('../modules/app-updater.js', import.meta.url), 'utf8');
  assert.ok(source.includes('if (compareVersions(release.version, currentVersion()) > 0) showUpdate(release);'));
  assert.ok(!source.includes('checkLatest().then(release => showUpdate'));
});

test('release metadata exposes a version newer than the previously deployed release', async () => {
  const metadata = JSON.parse(await readFile(new URL('../version.json', import.meta.url), 'utf8'));
  assert.equal(updater.compareVersions(metadata.version, '2026.11.26.3'), 1);
});


test('app updater is loaded through the shared idle lazy-loader boundary', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const loader = await readFile(new URL('../lazy-module-loader.js', import.meta.url), 'utf8');
  const serviceWorker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.equal(html.includes('./modules/app-updater.js'), false, 'updater must not be an eager script');
  assert.match(html, /BizmindLazyModuleLoader\.load\(["']appUpdater["']\)/);
  assert.match(html, /requestIdleCallback\(load,\{timeout:2500\}\)/);
  assert.match(loader, /appUpdater:Object\.freeze/);
  assert.ok(serviceWorker.includes('./modules/app-updater.js'), 'updater must remain precached for offline startup');
});
