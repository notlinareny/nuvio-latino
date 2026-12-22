const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, 'src');
const out = path.join(__dirname, 'providers');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const minify = process.argv.includes('--min') || process.env.MINIFY === '1';
const names = args.length ? args : fs.readdirSync(src).filter((d) => !d.startsWith('_'));

fs.mkdirSync(out, { recursive: true });

(async () => {
  for (const name of names) {
    const entry = path.join(src, name, 'index.js');
    if (!fs.existsSync(entry)) {
      console.warn('falta ' + name);
      continue;
    }
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      outfile: path.join(out, name + '.js'),
      format: 'cjs',
      platform: 'browser',
      target: 'es2016',
      minify,
      logLevel: 'info'
    });
  }
})();
