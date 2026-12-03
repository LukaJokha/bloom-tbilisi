import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8'};
const assets = {};
function collect(directory) {
  for (const file of fs.readdirSync(directory, {withFileTypes:true})) {
    if (['server','.openai'].includes(file.name)) continue;
    const absolute = path.join(directory, file.name);
    if (file.isDirectory()) collect(absolute);
    else {
      const relative = '/' + path.relative(dist, absolute).replaceAll('\\','/');
      if (['/catalog-data.js','/catalog.json'].includes(relative)) continue;
      let bytes = fs.readFileSync(absolute);
      if (relative === '/index.html') {
        let html = bytes.toString('utf8');
        for (const filename of ['app.js', 'styles.css']) {
          const hash = createHash('sha256').update(fs.readFileSync(path.join(dist, filename))).digest('hex').slice(0,12);
          html = html.replaceAll('"' + filename + '"', '"' + filename + '?v=' + hash + '"');
        }
        bytes = Buffer.from(html);
      }
      assets[relative] = {type:types[path.extname(file.name)] || 'application/octet-stream', body:bytes.toString('base64')};
    }
  }
}
collect(dist);
const catalog = JSON.parse(fs.readFileSync(path.join(dist, 'catalog.json'),'utf8'));
let source = fs.readFileSync(path.join(root, 'worker/index.mjs'),'utf8');
source = source.replace('/* EMBEDDED_ASSETS */ {}', JSON.stringify(assets)).replace('/* SEED_CATALOG */ {}', JSON.stringify(catalog));
fs.mkdirSync(path.join(dist, 'server'),{recursive:true});
fs.writeFileSync(path.join(dist, 'server/index.js'), source);
fs.mkdirSync(path.join(dist, '.openai'),{recursive:true});
fs.copyFileSync(path.join(root,'.openai/hosting.json'),path.join(dist,'.openai/hosting.json'));
console.log(`Worker built: ${Object.keys(assets).length} embedded assets, ${catalog.products.length} products, ${(Buffer.byteLength(source)/1e6).toFixed(1)} MB.`);
