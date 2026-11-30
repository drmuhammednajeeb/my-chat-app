import { spawnSync } from 'node:child_process';
import { routeChangedPaths } from './ci-test-routing.mjs';
const [base, head] = process.argv.slice(2);
if (!base || !head || base === '0000000000000000000000000000000000000000') {
 console.log('Routing unavailable; full root regression suite.');
 process.exit(spawnSync('node',['--test','tests/*.test.mjs'],{stdio:'inherit',shell:true}).status ?? 1);
}
const d=spawnSync('git',['diff','--name-only',base,head],{encoding:'utf8'});
if(d.status!==0) { console.error(d.stderr); process.exit(d.status||1); }
const paths=d.stdout.split(/\\r?\\n/).filter(Boolean); const route=routeChangedPaths(paths);
console.log(JSON.stringify({changedPaths:paths,...route},null,2));
if(route.mode==='docs-only'){ console.log('Documentation-only scope.'); process.exit(0); }
if(route.mode==='full') process.exit(spawnSync('node',['--test','tests/*.test.mjs'],{stdio:'inherit',shell:true}).status??1);
process.exit(spawnSync('node',['--test',...route.tests],{stdio:'inherit'}).status??1);
