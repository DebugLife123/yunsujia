import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const demo = resolve('apps/canvas-demo');
const requireDemo = createRequire(resolve(demo,'package.json'));
if (!existsSync(resolve(demo,'node_modules/.bin/vite'))) {
  const ci = spawnSync(process.execPath,[process.env.npm_execpath,'ci','--prefix',demo],{stdio:'inherit'});
  if (ci.status !== 0) process.exit(1);
}
const { build } = requireDemo('esbuild');
mkdirSync('var/canvas-build',{recursive:true});
await build({entryPoints:[resolve(demo,'server/hosted-routes.ts')],outfile:'var/canvas-build/routes.mjs',bundle:true,platform:'node',format:'esm',target:'node22',define:{'import.meta.env.MODE':'"server"'},logLevel:'warning'});
const vite = resolve(demo,'node_modules/vite/bin/vite.js');
const run = spawnSync(process.execPath,[vite,'build','--mode','hosted','--base','/canvas-workbench/','--outDir',resolve('public/canvas-workbench'),'--emptyOutDir'],{cwd:demo,stdio:'inherit'});
process.exit(run.status ?? 1);
