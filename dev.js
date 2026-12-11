// Servidor local: node dev.js (precisa de DATABASE_URL, AUTH_SECRET, ADMIN_KEY)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import handler from './api/index.js';

const PUB = path.resolve('public');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

http.createServer((req, res) => {
  if (req.url.startsWith('/api')) return handler(req, res);
  const url = decodeURIComponent(req.url.split('?')[0]);
  const arq = path.join(PUB, url === '/' ? 'index.html' : url);
  if (!arq.startsWith(PUB) || !fs.existsSync(arq) || fs.statSync(arq).isDirectory()) { res.statusCode = 404; return res.end('não encontrado'); }
  res.setHeader('content-type', TIPOS[path.extname(arq)] || 'application/octet-stream');
  fs.createReadStream(arq).pipe(res);
}).listen(process.env.PORT || 3000);
