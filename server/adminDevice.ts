import { randomBytes } from 'node:crypto';
import type { Plugin, Connect } from 'vite';

// A restart invalidates remembered devices; the browser retains only an opaque handle.
export function adminDevicePlugin(backend: string): Plugin {
  const entries = new Map<string, { token: string; until: number }>();
  const prefix = '/api/admin-device/';
  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    if (!req.url?.startsWith(prefix)) return next();
    res.setHeader('Cache-Control', 'no-store');
    const end = (status: number, value?: unknown) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(value ? JSON.stringify(value) : undefined); };
    const origin = req.headers.origin;
    if (req.method !== 'POST' || req.headers['x-admin-device'] !== '1' || !origin || !['http://' + req.headers.host, 'https://' + req.headers.host].includes(origin)) return end(403);
    const cookie = (req.headers.cookie || '').match(/(?:^|;\s*)jyz_device=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
    const setCookie = (value: string, age: number) => res.setHeader('Set-Cookie', `jyz_device=${value}; Path=${prefix}; HttpOnly; SameSite=Strict; Max-Age=${age}${origin.startsWith('https:') ? '; Secure' : ''}`);
    const action = req.url.slice(prefix.length);
    if (action === 'forget') { entries.delete(cookie); setCookie('', 0); return end(204); }
    if (action !== 'remember' && action !== 'restore') return end(404);
    const remembered = entries.get(cookie);
    const token = action === 'remember' ? req.headers.authorization?.match(/^Bearer ([\w.-]+)$/)?.[1] : remembered?.token;
    if (!token || (action === 'restore' && (!remembered || remembered.until <= Date.now()))) { entries.delete(cookie); return end(401); }
    try {
      const response = await fetch(new URL('/api/v1/auth/me', backend), { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) { if ([401, 403].includes(response.status)) { entries.delete(cookie); setCookie('', 0); return end(401); } return end(503); }
      const { data: user } = await response.json() as { data?: { role?: string } };
      if (user?.role !== 'PLATFORM_ADMIN') return end(403);
      const exp = Number(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp) * 1000;
      const until = Math.min(exp, action === 'restore' && remembered ? remembered.until : Date.now() + 8 * 3600000);
      const seconds = Math.floor((until - Date.now()) / 1000);
      if (!Number.isFinite(seconds) || seconds <= 0) return end(401);
      if (action === 'restore') return end(200, { user, accessToken: token, expiresInSeconds: seconds });
      for (const [key, entry] of entries) if (entry.until <= Date.now()) entries.delete(key);
      entries.delete(cookie);
      if (entries.size >= 2048) return end(503);
      const key = randomBytes(32).toString('hex');
      entries.set(key, { token, until }); setCookie(key, seconds); return end(204);
    } catch { return end(503); }
  };
  return { name: 'admin-device-session', configureServer(s) { s.middlewares.use(middleware); }, configurePreviewServer(s) { s.middlewares.use(middleware); } };
}
