export function routeChangedPaths(paths) {
  if (!paths.length) return { mode: 'full', tests: ['tests/*.test.mjs'], reason: 'No changed paths supplied; conservative full suite.' };
  const normalized = paths.map(p => p.replaceAll('\\', '/'));
  const docsOnly = normalized.every(p => p.startsWith('docs/') || p === 'README.md' || p.endsWith('.md'));
  if (docsOnly) return { mode: 'docs-only', tests: [], reason: 'Documentation-only changes; no runtime source changed.' };
  const themeOnly = normalized.every(p => ['app.css','app-overrides.css','membership.css'].includes(p) || (p.startsWith('modules/') && p.endsWith('.css')));
  if (themeOnly) return { mode: 'theme', tests: ['tests/visual-contrast-theme.test.mjs'], reason: 'Styles-only change; run theme contract checks.' };
  const pwaOnly = normalized.every(p => ['service-worker.js','manifest.json','manifest-icons.json'].includes(p) || p.startsWith('icons/') || p.startsWith('tests/service-worker'));
  if (pwaOnly) return { mode: 'pwa', tests: ['tests/service-worker-lifecycle.test.mjs'], reason: 'PWA/service-worker scope; run lifecycle tests.' };
  return { mode: 'full', tests: ['tests/*.test.mjs'], reason: 'Change scope is mixed or not safely mapped; run full root regression suite.' };
}
