// 🛠 La Gran Vuelta · arma la página a partir de src/ (lo que se edita):
//   src/index.html (la página, con <!--@CSS--> y <!--@JS-->) + src/game.css + src/game.js
//   → index.html (chiquito) + app.css + app.js (comprimidos), con ?v=<huella> para que el navegador baje lo nuevo al publicar.
// Uso:  npm i  (una vez)  ·  node build.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import { transform } from 'esbuild';
const rd = (f) => fs.readFileSync(f, 'utf8'), h = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 10);
const css = (await transform(rd('src/game.css'), { loader: 'css', minify: true })).code;
const js = (await transform(rd('src/game.js'), { loader: 'js', format: 'esm', minify: true, target: 'es2022', charset: 'utf8', legalComments: 'none' })).code;
fs.writeFileSync('app.css', css); fs.writeFileSync('app.js', js);
const vc = h(css), vj = h(js);
const page = rd('src/index.html')
  .replace('<!--@CSS-->', `<link rel="modulepreload" href="app.js?v=${vj}"><link rel="stylesheet" href="app.css?v=${vc}">`)
  .replace('<!--@JS-->', `<script type="module" src="app.js?v=${vj}"></script>`);
if (page.includes('<!--@')) throw new Error('falta un marcador en src/index.html');
fs.writeFileSync('index.html', page);
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`index.html ${kb(page.length)} · app.css ${kb(css.length)} · app.js ${kb(js.length)}`);
