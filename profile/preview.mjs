// Builds a local preview of README.md in light and dark at GitHub's README width, and serves it.
// Usage: npm run preview  (then open http://localhost:8080)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const readme = await readFile(join(root, 'README.md'), 'utf8');

// Each column forces one scheme by keeping only the matching <source>/<img>.
const forScheme = scheme => readme
  .replace(/<!--.*?-->/gs, '')
  .replace(/<picture><source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"><img src="([^"]+)"/g,
    (_, dark, light) => `<picture><img src="${scheme === 'dark' ? dark : light}"`);

const page = `<!doctype html><html><head><meta charset="utf-8"><title>Profile cards preview</title>
<style>
body{margin:0;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#ddd}
header{padding:12px 20px;font-size:14px;background:#fff;border-bottom:1px solid #ccc}
.cols{display:flex;flex-wrap:wrap;gap:24px;padding:24px;justify-content:center}
.col{width:838px;padding:24px 32px;border-radius:6px;box-sizing:content-box}
.light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
.col h2{font-size:14px;font-weight:600;margin:0 0 12px;opacity:.6}
.col p{margin:0 0 8px}.col img{max-width:100%;vertical-align:top}.col a{text-decoration:none}
</style></head><body>
<header>Preview at GitHub's README width (838px). Cards loop every few seconds. Tip: turn on "reduce motion" in your OS to check the still version.</header>
<div class="cols"><div class="col light"><h2>Light</h2>${forScheme('light')}</div><div class="col dark"><h2>Dark</h2>${forScheme('dark')}</div></div>
</body></html>`;

await mkdir(join(here, 'data'), { recursive: true });
await writeFile(join(here, 'data', 'preview.html'), page);
console.log('preview: wrote profile/data/preview.html');

if (process.argv.includes('--build-only')) process.exit(0);

const types = { '.html': 'text/html', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT ?? 8080);
createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = url === '/' ? join(here, 'data', 'preview.html') : normalize(join(root, url));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end('not found'); }
}).listen(port, () => console.log(`preview: http://localhost:${port}`));
