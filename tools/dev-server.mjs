// 내 PC 시험용: node tools/dev-server.mjs (APP_PIN=1234, AI_MOCK=1 이면 가짜 인식)
import http from 'node:http'; import fs from 'node:fs/promises'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = process.cwd(); await fs.mkdir('.localdata', { recursive: true }); process.env.APP_PIN ||= '1234';
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.status = c => { res.statusCode = c; return res; };
  res.json = o => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z]/g, '');
      const mod = await import(pathToFileURL(path.join(root, 'api', name + '.js')).href);
      req.query = Object.fromEntries(url.searchParams);
      const c = []; for await (const x of req) c.push(x);
      const raw = Buffer.concat(c).toString('utf8'); req.body = raw ? JSON.parse(raw) : undefined;
      return await mod.default(req, res);
    }
    const f = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
    res.setHeader('Content-Type', f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/plain; charset=utf-8');
    res.end(await fs.readFile(path.join(root, f)));
  } catch (e) { console.error(e); if (!res.headersSent) res.statusCode = e.code === 'ENOENT' ? 404 : 500; res.end(String(e.message)); }
}).listen(+process.env.PORT || 3210, '127.0.0.1', () => console.log('ready'));
