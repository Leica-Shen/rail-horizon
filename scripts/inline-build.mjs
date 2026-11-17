import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd());
const dist = path.join(root, 'dist');
const htmlPath = path.join(dist, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

const readAsset = (url) => {
  const rel = url.replace(/^\//, '').split('?')[0];
  return fs.readFileSync(path.join(dist, rel), 'utf8');
};

html = html.replace(/<link[^>]+rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => {
  return `<style>\n${readAsset(href)}\n</style>`;
});
html = html.replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
  const js = readAsset(src).replace(/<\/script/gi, '<\\/script');
  return `<script type="module">\n${js}\n</script>`;
});
html = html.replace(/<link[^>]+rel="modulepreload"[^>]*>/g, '');

const out = path.join(root, 'rail-horizon.html');
fs.writeFileSync(out, html);
console.log(`Standalone game written to ${out} (${Math.round(fs.statSync(out).size / 1024)} KB, zero external assets).`);
