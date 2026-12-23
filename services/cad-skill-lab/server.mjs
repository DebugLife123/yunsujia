import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig, SERVICE } from './config.mjs';
import { Lab } from './lab.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
export function validateLocalRequest(req, port) {
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowed.includes(req.headers.host)) throw new Error('仅允许本机访问');
  if (req.headers.origin && !allowed.some(h => req.headers.origin === `http://${h}`)) throw new Error('拒绝跨站请求');
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new Error('拒绝跨站访问');
}
async function body(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new Error('需要 JSON 请求');
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 40 * 1024 * 1024) throw new Error('请求超过 40 MB'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function createServer(config, lab = new Lab(config)) {
  await lab.init();
  const token = randomBytes(32).toString('hex');
  let doctor;
  const server = http.createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
    const json = (status, value) => { res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try {
      const port = server.address()?.port || config.port;
      validateLocalRequest(req, port);
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      if (req.method === 'POST' && req.headers['x-cad-lab-token'] !== token) return json(403, { error: '本地会话令牌失效，请刷新页面' });
      if (req.method === 'GET' && url.pathname === '/api/bootstrap') {
        doctor ||= lab.doctor().then(value => ({ ok: true, value }), e => ({ ok: false, message: config.redact(e.message) }));
        return json(200, { token, skill: 'cad-visual-consistency', version: '1.5.13', skillFiles: config.skillFiles, doctor: await doctor, image: { baseUrl: config.image.baseUrl, model: config.image.model, size: config.image.size, configured: !!(config.image.baseUrl && config.image.model && config.image.key) }, tasks: lab.list() });
      }
      if (url.pathname === '/api/tasks' && req.method === 'GET') return json(200, lab.list());
      if (url.pathname === '/api/tasks' && req.method === 'POST') return json(201, await lab.create(await body(req)));
      const match = /^\/api\/tasks\/([a-f0-9-]{36})(?:\/(start|answer|cancel|artifacts)(?:\/([a-f0-9-]{36}))?)?$/.exec(url.pathname);
      if (match) {
        const [,id,action,asset] = match;
        if (req.method === 'GET' && !action) return json(200, lab.public(lab.get(id)));
        if (req.method === 'GET' && action === 'artifacts' && asset) {
          const bytes = await lab.artifact(id, asset);
          res.writeHead(200, { ...headers, 'Content-Type': 'image/png', 'Content-Disposition': 'inline; filename="birdseye.png"' }); return res.end(bytes);
        }
        if (req.method === 'POST' && action === 'start') { const b = await body(req); if (b.message !== undefined && (typeof b.message !== 'string' || b.message.length > 8000)) throw new Error('补充信息过长'); return json(200, await lab.start(id, b.message)); }
        if (req.method === 'POST' && action === 'answer') return json(200, await lab.answer(id, await body(req)));
        if (req.method === 'POST' && action === 'cancel') return json(200, await lab.cancel(id));
      }
      const assets = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' };
      if (req.method === 'GET' && assets[url.pathname]) {
        const filename = assets[url.pathname];
        res.writeHead(200, { ...headers, 'Content-Type': MIME[path.extname(filename)] }); return res.end(await fs.readFile(path.join(SERVICE, 'public', filename)));
      }
      json(404, { error: '接口不存在' });
    } catch (e) { if (!res.headersSent) json(400, { error: config.redact(e.message || '请求失败') }); else res.end(); }
  });
  server.requestTimeout = 60000;
  return { server, lab };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = await loadConfig();
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('CAD_LAB_PORT 无效');
  const { server, lab } = await createServer(config);
  server.listen(config.port, '127.0.0.1', () => console.log(`CAD Skill 本地实验室：http://127.0.0.1:${config.port} （不连接线上业务数据库）`));
  server.on('error', e => { console.error(config.redact(e.message)); process.exitCode = 1; });
  const close = async () => { server.close(); await lab.close(); process.exit(0); };
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
