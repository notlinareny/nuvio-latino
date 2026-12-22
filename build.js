const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, 'src');
const out = path.join(__dirname, 'providers');
const names = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs.readdirSync(src).filter(d => !d.startsWith('_'));

fs.mkdirSync(out, { recursive: true });

(async () => {
  for (const name of names) {
    const entry = path.join(src, name, 'index.js');
    if (!fs.existsSync(entry)) { console.warn('falta ' + name); continue; }
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      outfile: path.join(out, name + '.js'),
      format: 'cjs',
      platform: 'neutral',
      target: 'es2016',
      minify: process.env.MINIFY === '1',
      logLevel: 'info'
    });
  }
})();