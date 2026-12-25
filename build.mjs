// Bundles everything (code, fonts, styles) into one self-contained index.html.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const font = (name, w) => readFileSync(`node_modules/@fontsource/${name}/files/${name}-latin-${w}-normal.woff2`).toString('base64');
const FONTS = [['Barlow Condensed', 'barlow-condensed', 500], ['Barlow Condensed', 'barlow-condensed', 600], ['Bebas Neue', 'bebas-neue', 400]];

export async function bundle() {
  const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false, legalComments: 'none' });
  const js = r.outputFiles[0].text.replaceAll('</script', '<\\/script');
  const css = FONTS.map(([family, file, w]) => `@font-face{font-family:"${family}";font-weight:${w};src:url(data:font/woff2;base64,${font(file, w)}) format("woff2")}`).join('\n')
    + readFileSync('src/style.css', 'utf8');
  const html = readFileSync('src/template.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
  writeFileSync('index.html', html);
  return html;
}

if (process.argv.includes('--serve')) {
  createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/share.jpg' || path === '/icon.png') { try { const file = readFileSync(path.slice(1)); res.writeHead(200, { 'content-type': path.endsWith('png') ? 'image/png' : 'image/jpeg' }).end(file); } catch { res.writeHead(404).end(); } return; }
    if (path !== '/' && path !== '/index.html') { res.writeHead(404).end(); return; }
    try {
      const html = await bundle();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
    } catch (e) { res.writeHead(500, { 'content-type': 'text/plain' }).end(String(e)); }
  }).listen(5178, '127.0.0.1', () => console.log('http://localhost:5178'));
} else {
  const html = await bundle();
  console.log(`index.html ${(html.length / 1024).toFixed(0)} KB`);
}
