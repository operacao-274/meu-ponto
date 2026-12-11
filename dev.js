// Servidor local: node dev.js (precisa de DATABASE_URL, AUTH_SECRET, ADMIN_KEY)
import http from 'node:http';import fs from 'node:fs';import handler from './api/index.js';
http.createServer((req,res)=>{if(req.url.startsWith('/api'))return handler(req,res)
 fs.readFile('public/index.html',(e,b)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(b)})}).listen(process.env.PORT||3000);
