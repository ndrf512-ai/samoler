// Сборка игры: game/ -> dist/www и android/app/src/main/assets/www
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';

const watch = process.argv.includes('--watch');
const out = 'dist/www';
const android = 'android/app/src/main/assets/www';

function copyStatic() {
  for (const dir of [out, android]) {
    mkdirSync(dir, { recursive: true });
    cpSync('game/index.html', `${dir}/index.html`);
    cpSync('game/style.css', `${dir}/style.css`);
  }
}

const opts = {
  entryPoints: ['game/src/main.js'],
  bundle: true,
  format: 'iife',
  target: ['chrome80'],
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  outfile: `${out}/game.js`,
  legalComments: 'none',
  logLevel: 'info',
};

rmSync(out, { recursive: true, force: true });
copyStatic();
if (watch) {
  const ctx = await esbuild.context({ ...opts, plugins: [{ name: 'copy', setup(b) { b.onEnd(() => { copyStatic(); cpSync(`${out}/game.js`, `${android}/game.js`); }); } }] });
  await ctx.watch();
} else {
  await esbuild.build(opts);
  cpSync(`${out}/game.js`, `${android}/game.js`);
  const size = readFileSync(`${out}/game.js`).length;
  writeFileSync(`${out}/build.txt`, `built ${new Date().toISOString()} size ${size}\n`);
  console.log(`game.js: ${(size / 1024).toFixed(0)} KB`);
}
