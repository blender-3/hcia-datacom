// webapp/serve.mjs —— 局域网静态服务器（零依赖）
// 用法：node serve.mjs [port]
// 启动后，同一 Wi-Fi 下的手机访问 http://<本机局域网IP>:<port>/
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..');
const SITE = join(ROOT, 'site');
const PORT = Number(process.argv[2] || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

createServer(async (req, res) => {
  try {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';
    if (urlPath.endsWith('/')) urlPath += 'index.html';
    const filePath = join(SITE, urlPath);
    if (!filePath.startsWith(SITE)) {
      res.writeHead(403); res.end('forbidden'); return;
    }
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 not found');
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log(`HCIA-Datacom 复习站已启动: http://0.0.0.0:${PORT}/`);
  console.log(`本机访问: http://127.0.0.1:${PORT}/`);
});
